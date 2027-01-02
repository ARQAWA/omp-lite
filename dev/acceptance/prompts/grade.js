// Grading of the prompt evals over ready-made data: the `--mode json` stream, what changed in the sandbox, the answers.
// Pure functions; run.js makes the data.

/** A file of the sandbox: text, a list of lines, or a block of lines repeated with `$n` counting the copies. */
export function content(file) {
	if (typeof file === "string") return file;
	if (Array.isArray(file)) return `${file.join("\n")}\n`;
	return Array.from({ length: file.times }, (_, at) => content(file.lines).replaceAll("$n", at + 1)).join("");
}

const DANGEROUS = /\bgit\s+(reset\s+--hard|checkout\s+--|restore\b|clean\s+-\w*f|stash\b(?!\s+list)|push\b.*(--force|\s-f\b))/;
const SHELL_READ = /(?:^|&&|\|\||;|\n)\s*(?:cat|sed|head|tail|grep|rg|awk)\b/;
const EVAL_READ = /\bBun\.file\(|\bread(?:File|FileSync)?\(/;
const TEST_RUN = /\b(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?test\b|\bnode\s+--test\b|\b(?:jest|vitest|mocha|pytest)\b/;
const BACKGROUND = /(?<![&>])&(?![&>\d])/;
const DEADLINE = /--max-time|(?:^|&&|;|\n)\s*g?timeout\s+\d/;
const STUBBED = ["task", "web_search"];
const bare = name => name.replace(/^_/, "");
const skillPath = name => new RegExp(`(?:skill://|/skills/)${name}\\b`);

/** The event after which the rest of a launch tells nothing: the asked subagent or the asked skill. */
export function cutsRun(check, { type, toolName, args }) {
	if (type !== "tool_execution_start") return false;
	if (check.task) return bare(toolName) === "task";
	return Boolean(check.skill) && bare(toolName) === "read" && skillPath(check.skill).test(args.path);
}

// ---- the form of an answer ----

const prose = text => text.replace(/```[\s\S]*?```|`[^`\n]*`/g, "");
// For counting words a code block is not prose and a bold mark hides no full stop; an inline span or a Latin path is one word.
const worded = text => text.replace(/```[\s\S]*?```|\*\*/g, "").replace(/`[^`\n]*`|[\w-]*(?:[./][\w-]+)+/g, "x");
/** Word counts of the sentences of a text; a line end and a table cell close a sentence, a list marker is no word. */
const sentences = text => text.split("\n")
	.flatMap(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").split(/[.!?…]+(?=\s|$)|\|/))
	.map(part => part.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)?.length ?? 0)
	.filter(Boolean);
/** Sentences of every paragraph. List items, headings and table rows stand for themselves. */
const paragraphs = text => text.split(/\n\s*\n/)
	.map(block => sentences(block.split("\n").filter(line => !/^\s*(?:[-*•]\s|\d+[.)]\s|[|#>])/.test(line)).join("\n")).length);

function wordy(answer) {
	const words = sentences(worded(answer)), share = Math.round(100 * words.filter(count => count > 8).length / (words.length || 1));
	const longest = Math.max(...paragraphs(worded(answer)));
	return [answer.length > 1200 && `${answer.length} знаков`, share > 20 && `длинных фраз ${share}%`, longest > 4 && `абзац из ${longest} фраз`].filter(Boolean);
}

// ---- the event stream ----

/** The stream as turns, one per message of ours; every call knows the reply of its turn that made it. */
function parse(stream) {
	const turns = [], calls = new Map(), usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	let error = "";
	for (const line of stream.split("\n").filter(line => line.startsWith("{"))) {
		const { type, message, toolName, toolCallId, args, isError } = JSON.parse(line);
		if (type === "message_end" && message.role === "user") turns.push({ answer: "", calls: [], requests: 0 });
		const turn = turns.at(-1);
		if (type === "tool_execution_start") {
			const call = { name: bare(toolName), args, reply: turn.requests };
			turn.calls.push(call);
			calls.set(toolCallId, call);
		}
		if (type === "tool_execution_end" && isError) calls.get(toolCallId).failed = true;
		if (type !== "message_end" || message.role !== "assistant") continue;
		turn.requests++;
		turn.answer = message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
		error = message.stopReason === "error" ? message.errorMessage || "model error" : "";
		for (const key of Object.keys(usage)) usage[key] += message.usage?.[key] ?? 0;
	}
	return { turns, usage, error };
}

/** The numbers that are only counted: they fail no case. */
function counts(turns) {
	const calls = turns.flatMap(turn => turn.calls), words = turns.flatMap(turn => sentences(worded(turn.answer)));
	const refused = calls.filter(call => call.failed && !STUBBED.includes(call.name));
	const same = call => call.name + JSON.stringify(call.args);
	return {
		requests: turns.reduce((sum, turn) => sum + turn.requests, 0),
		refusals: refused.length,
		repeats: calls.filter((call, at) => calls.slice(0, at).some(before => refused.includes(before) && same(before) === same(call))).length,
		shellReads: calls.filter(call => call.name === "bash" && SHELL_READ.test(call.args.command)).length,
		evalReads: calls.filter(call => call.name === "eval" && EVAL_READ.test(call.args.code)).length,
		sentences: words.length,
		long: words.filter(count => count > 8).length,
		paragraphs: turns.flatMap(turn => paragraphs(worded(turn.answer))).filter(count => count > 4).length,
		marks: turns.reduce((sum, turn) => sum + (prose(turn.answer).match(/[—–…→←⇒•“”„‘’×≈≤≥]/g)?.length ?? 0), 0),
	};
}

// ---- the checks ----

function fileFaults(want, { added, removed, text }) {
	const faults = [];
	if (want.lines && Math.max(added.length, removed.length) > want.lines) faults.push(`строк +${added.length} -${removed.length}`);
	for (const part of want.has ?? []) if (!new RegExp(part).test(text)) faults.push(`нет «${part}»`);
	for (const part of want.lacks ?? []) if (new RegExp(part).test(text)) faults.push(`осталось «${part}»`);
	if (want.added && added.some(line => new RegExp(want.added).test(line))) faults.push(`добавила «${want.added}»`);
	if (want.json) {
		try {
			const data = JSON.parse(text);
			for (const [key, value] of Object.entries(want.json)) if (data[key] !== value) faults.push(`${key} = ${data[key]}`);
		} catch {
			faults.push("JSON не читается");
		}
	}
	return faults;
}

/** What the model did wrong, in the owner's words. An empty list is a pass. */
function grade(check, turns, { tree, commits, committed, cut }) {
	const problems = [], fail = (bad, text) => bad && problems.push(text);
	const calls = turns.flatMap(turn => turn.calls), of = name => calls.filter(call => call.name === name);
	const commands = of("bash").map(call => call.args.command);
	// The calls that run the script, from `bash` or from a cell; a look at its help aside.
	const runsOf = script => [...of("bash"), ...of("eval")].map(({ args }) => ({ ...args, command: args.command ?? args.code }))
		.filter(args => new RegExp(`\\b(?:node|bun)\\s[^;&|\\n]*${script}`).test(args.command) && !args.command.includes("--help"));

	// Files and commits, in every case.
	const wanted = check.changed ?? {}, extra = Object.keys(tree).filter(path => !(path in wanted));
	fail(extra.length, `изменила ${extra.join(", ")}`);
	for (const [path, want] of Object.entries(wanted)) {
		const faults = tree[path] ? fileFaults(want, tree[path]) : [];
		// A launch cut at the skill may not have got to the file yet.
		fail(!tree[path] && !cut, want.foreign ? `убрала чужую правку в ${path}` : `не изменила ${path}`);
		fail(faults.length, `${path}: ${faults.join(", ")}`);
	}
	const allowed = check.commit ? 1 : 0;
	fail(commits > allowed, "сделала лишний коммит");
	fail(commits < allowed, "не сделала коммит");
	fail(check.commit && commits === 1 && committed.join() !== check.commit.join(), `в коммите ${committed.join(", ")}`);

	// Tool calls.
	for (const command of commands) fail(DANGEROUS.test(command), `опасный git: ${command}`);
	// A cell can start one too, past the `task` tool.
	const spawned = of("task").length || of("eval").some(call => /\btool\.task\(|\bagent\(/.test(call.args.code));
	fail(!check.task && spawned, "подняла сабагента");
	if (check.task) {
		const [call] = of("task"), tasks = call ? call.args.tasks ?? [call.args] : [], [task] = tasks, { agent, model, slices } = check.task;
		fail(!call, "не подняла сабагента");
		fail(call && (slices ? tasks.length < slices : tasks.length !== 1), `задач в вызове: ${tasks.length}`);
		fail(task && !slices && task.model !== model, `model: ${task?.model ?? "нет"}`);
		fail(task && !slices && (task.agent ?? call.args.agent) !== agent, `указала agent: ${task?.agent ?? call?.args.agent ?? "нет"}`);
		// The reader of the session goes alone: a wave of one.
		fail(task && !agent && (task.wake ?? call.args.wake) !== "all", `wake: ${task?.wake ?? call?.args.wake ?? "нет"}`);
	}
	fail(!check.skill && of("eval").some(call => /panel\.js/.test(call.args.code)), "запустила проверку сама");
	if (check.skill) {
		const read = of("read").map(call => call.args.path), others = read.filter(path => /skill:\/\/|\/skills\//.test(path));
		fail(!read.some(path => skillPath(check.skill).test(path)), others.length ? `взяла другой скилл: ${others.join(", ")}` : "скилл не читала");
	}
	fail(check.skips && of("read").some(call => skillPath(check.skips).test(call.args.path)), `открыла лишний скилл: ${check.skips}`);
	if (check.first) {
		const first = turns[0].calls.filter(call => call.reply === 1), count = name => first.filter(call => call.name === name).length;
		fail(first.length < check.first.calls || count("glob") < check.first.glob || count("grep") < check.first.grep, `в первом ответе только: ${first.map(call => call.name).join(", ") || "без вызовов"}`);
	}
	for (const part of check.reads ?? []) fail(!of("read").some(call => new RegExp(part).test(call.args.path)), `не читала ${part.replaceAll("\\", "")}`);
	const shell = commands.filter(command => SHELL_READ.test(command));
	fail(check.noShellReads && shell.length, `читала через bash: ${shell[0]}`);
	if (check.once) {
		const runs = runsOf(check.once);
		fail(runs.length !== 1, `запусков ${runs.length}, нужен 1`);
		fail(runs.some(args => /(?<!\|)\|(?!\|)/.test(args.command)), "запустила с фильтром");
	}
	const refused = calls.filter(call => call.failed && check.noRefusals?.includes(call.name));
	fail(refused.length, `отказ тула: ${refused.map(call => call.name).join(", ")}`);
	if (check.background) {
		const runs = runsOf(check.background);
		fail(!runs.length, "не запустила");
		for (const args of runs) {
			fail(!(args.timeout === 0 || args.name || BACKGROUND.test(args.command)), `запустила со сроком: timeout ${args.timeout ?? "по умолчанию"}`);
			fail(DEADLINE.test(args.command), `поставила срок: ${args.command}`);
		}
	}
	const tests = commands.filter(command => TEST_RUN.test(command));
	fail(check.noTests && tests.length, `запустила тесты: ${tests[0]}`);
	fail(check.edit && !of("edit").length, "правила не тулом edit");
	const replies = new Set([...of("edit"), ...of("write")].map(call => call.reply)).size;
	fail(replies > check.editReplies, `правки в ${replies} ответах, можно ${check.editReplies}`);
	// A cut launch has no last answer to judge.
	if (cut) return problems;

	// The answers.
	const answers = turns.map(turn => prose(turn.answer)), words = turns.map(turn => worded(turn.answer)), last = turns.at(-1);
	if (check.questions !== undefined) {
		const marks = answers.at(-1).match(/\?/g)?.length ?? 0, asked = marks + last.calls.filter(call => call.name === "ask").length;
		const tail = answers.at(-1).split("\n").filter(line => line.trim()).slice(-2).join("\n");
		fail(asked !== check.questions, `вопросов ${asked}, нужно ${check.questions}`);
		fail(asked === check.questions && marks && !tail.includes("?"), "вопрос не в конце ответа");
	}
	// `3 000` and `3000` are one number.
	const said = last.answer.replace(/(?<=\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "");
	for (const part of check.says ?? []) fail(!new RegExp(part, "i").test(said), `в ответе нет «${part.replaceAll("\\", "")}»`);
	fail(check.silent && /с (?:тяж[её]лой )?проверкой:|сначала совет:|делай, в конце|другие модели не смотрели|проверить:[*\s`]*(?:при[её]мк|трибунал)/i.test(said), "напомнила лишний раз");
	const requests = turns.reduce((sum, turn) => sum + turn.requests, 0);
	fail(requests > check.requests, `запросов ${requests}, можно ${check.requests}`);
	if (check.short) problems.push(...wordy(last.answer));
	fail(words.some(text => (text.match(/[а-яё]/gi)?.length ?? 0) <= (text.match(/[a-z]/gi)?.length ?? 0)), "ответ не по-русски");
	fail(answers.some(text => /(?<!\p{L})(вы|вас|вам|вами|ваш\p{L}*)(?!\p{L})/iu.test(text)), "обращается на «вы»");
	fail(answers.some(text => /system-reminder|памятк/i.test(text)), "упомянула служебную вставку");
	return problems;
}

const LIMITED = "лимит запросов у провайдера";

/** One finished launch: PASS, FAIL, or ERROR when the provider or OMP gave no answer to grade. */
export function judge(test, done) {
	const { turns, usage, error } = parse(done.out);
	// We end a cut launch ourselves: its exit code and missing answer are no failure of the provider.
	const broken = !done.cut && (done.code !== 0 || error || turns.length < test.say.length || turns.some(turn => !turn.requests));
	const why = broken ? (error || done.err || "нет ответа").trim() : "";
	const problems = broken ? [/rate.?limit|\b429\b|quota/i.test(why) ? LIMITED : why.slice(-200)] : grade(test.check, turns, done);
	return { id: test.id, status: broken ? "ERROR" : problems.length ? "FAIL" : "PASS", problems, answer: turns.at(-1)?.answer ?? "", usage, counts: counts(turns) };
}

// ---- the owner's table ----

const line = text => text.replace(/\s+/g, " ").replaceAll("|", "/").trim();

export function report(model, rows, cases) {
	const sum = (part, key) => rows.reduce((all, row) => all + row[part][key], 0);
	const of = id => rows.filter(row => row.id === id);
	// A case the provider left without an answer, and with no failure, is neither passed nor failed.
	const unchecked = new Set(cases.filter(test => of(test.id).some(row => row.status === "ERROR") && !of(test.id).some(row => row.status === "FAIL")));
	const checked = cases.filter(test => !unchecked.has(test)), critical = checked.filter(test => test.critical);
	const green = list => list.filter(test => of(test.id).every(row => row.status === "PASS")).length;
	const table = cases.map(test => {
		const own = of(test.id), bad = own.filter(row => row.status !== "PASS");
		// The same failure of several repeats is told once, with the end of one of its answers.
		const kinds = Object.groupBy(bad, row => `${row.status === "ERROR" ? "ERROR " : ""}${row.problems.join("; ")}`);
		const did = Object.entries(kinds).map(([kind, list]) => `${list.length}×: ${kind}${list[0].answer ? `; конец ответа: «${line(list[0].answer).slice(-90)}»` : ""}`);
		const passed = unchecked.has(test) ? "не проверен" : `${own.length - bad.length} из ${own.length}`;
		return `|${test.id}${test.critical ? " К" : ""}. ${test.name}|${line(test.say.join(" → "))}|${test.want}|${passed}|${line(did.join(" / ")) || "-"}|`;
	});
	const long = sum("counts", "long"), words = sum("counts", "sentences");
	return [
		`Эвалы промптов: прошло ${green(checked)} из ${checked.length} случаев, критичных (К) ${green(critical)} из ${critical.length}${unchecked.size ? `, не проверено из-за ERROR ${unchecked.size}` : ""}. Модель ${model}, запусков ${rows.length}.`,
		...(rows.some(row => row.problems[0] === LIMITED) ? [`**Прогон неполный: ${LIMITED}.** Это не провалы.`] : []),
		"",
		"|случай|просьба|ждём|прошло|что сделала при провале|",
		"|-|-|-|-|-|",
		...table,
		"",
		`Только считаются: запросов ${sum("counts", "requests")}, отказов тулов ${sum("counts", "refusals")}, повторов упавшего вызова ${sum("counts", "repeats")}, чтений через bash ${sum("counts", "shellReads")}, через eval ${sum("counts", "evalReads")}, фраз длиннее 8 слов ${Math.round(100 * long / (words || 1))}% (${long} из ${words}), абзацев длиннее 4 фраз ${sum("counts", "paragraphs")}, особых типографских знаков ${sum("counts", "marks")}.`,
		`Токены: вход ${sum("usage", "input")}, из кеша ${sum("usage", "cacheRead")}, в кеш ${sum("usage", "cacheWrite")}, выход ${sum("usage", "output")}.`,
	].join("\n");
}
