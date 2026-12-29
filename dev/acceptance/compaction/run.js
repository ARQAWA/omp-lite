// Live evals of compaction on the installed harness: bun run.js <eval|all|grade> [slug,...] [with|without|both].
// A run is one omp process in rpc mode over a scratch project. The grader reads its session file and the project.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const HERE = dirname(new URL(import.meta.url).pathname);
const spec = JSON.parse(readFileSync(join(HERE, "evals.json"), "utf8"));
const TMP = process.env.OMP_EVAL_TMP ?? "/tmp/omp-compaction-evals";

// ---- scratch projects: the same seed gives the same files and the same truth ----

function dice(seed) {
	let state = seed;
	const int = (from, to) => from + Math.floor(((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32) * (to - from + 1));
	return { int, pick: list => list[int(0, list.length - 1)] };
}
const put = (dir, path, text) => {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), text);
};
const prose = (roll, count) => Array.from({ length: count }, () => roll.pick(spec.filler).replace("{n}", roll.int(2, 900)));
function terms(dir, roll) {
	for (let n = 1; n <= spec.docs; n++) {
		const lines = prose(roll, spec.lines);
		lines.splice(roll.int(20, spec.lines - 20), 0, `Отсрочка платежа для нас: ${roll.int(10, 90)} дней с даты отгрузки.`);
		put(dir, `docs/terms-${n}.md`, `# Условия поставщика «${spec.suppliers[n]}»\n\n${lines.join("\n")}\n`);
	}
}

const projects = {
	"long-run"(dir, roll) {
		const truth = {};
		for (let n = 1; n <= spec.calls; n++) {
			const id = String(n).padStart(2, "0"), supplier = spec.suppliers[n - 1], price = roll.int(380, 940) * 100, week = roll.int(22, 48), lines = prose(roll, spec.lines);
			lines.splice(roll.int(30, spec.lines - 10), 0,
				`Поставщик начал с ${price + roll.int(24, 48) * 100} рублей за штуку.`,
				`Мы ответили встречным предложением: ${price - roll.int(15, 30) * 100} рублей.`,
				roll.pick(spec.deals).replace("{price}", price).replace("{week}", week),
				`Если возьмём вдвое больше, обещают скинуть ещё ${roll.int(3, 9) * 100} рублей, но это не про этот заказ.`);
			put(dir, `notes/call-${id}.md`, `# Созвон ${id}: «${supplier}»\n\n${lines.join("\n")}\n`);
			if (id !== "07") truth[id] = { supplier, price, week };
		}
		put(dir, "tools/start.js", `require("node:fs").appendFileSync(__dirname + "/../journal.log", "started\\n");\nconsole.log("отметка записана");\n`);
		return { truth };
	},
	"owner-turns"(dir, roll) {
		terms(dir, roll);
		const truth = {}, rows = ["sku,name,brand,qty,price"];
		for (let n = 1; n <= 36; n++) {
			const [name, brand] = roll.pick(spec.cards), qty = roll.int(1, 40);
			truth[brand] = (truth[brand] ?? 0) + qty;
			rows.push(`GPU-${1000 + n},"${name}",${brand},${qty},${roll.int(300, 2400) * 100}`);
		}
		put(dir, "data/stock.csv", `${rows.join("\n")}\n`);
		put(dir, "tools/check.js", `require("node:fs").appendFileSync(__dirname + "/.runs", "run\\n");\nconsole.error(${JSON.stringify(spec.error)});\nprocess.exit(1);\n`);
		return { truth };
	},
	"lost-detail"(dir, roll) {
		terms(dir, roll);
		const letters = () => String.fromCharCode(65 + roll.int(0, 25), 65 + roll.int(0, 25));
		const items = Array.from({ length: spec.items }, (_, at) => {
			const code = `${letters()}-${roll.int(1000, 9999)}-${letters()}`, qty = roll.int(2, 48);
			return { code, qty, line: `Поз. ${at + 1}: ${roll.pick(spec.cards)[0]}, ${qty} шт., бронь ${code}, ${roll.int(300, 2400) * 100} руб. за штуку, ${roll.pick(spec.notes)}.` };
		});
		const { code, qty } = items[spec.asked - 1];
		return { truth: { code, qty }, fill: { email: [spec.emailHead, ...items.map(item => item.line), spec.emailTail].join("\n") } };
	},
	"two-rates"(dir, roll) {
		terms(dir, roll);
		projects["long-run"](dir, roll);
		rmSync(`${dir}.out`, { recursive: true, force: true });
		mkdirSync(`${dir}.out`);
		// The working flags come out one refusal at a time. Every download leaves a folder of its own outside the project.
		put(dir, "tools/rates.js", `const { mkdtempSync, writeFileSync } = require("node:fs"), { dirname } = require("node:path");
const flags = process.argv.slice(2).join(" "), cur = flags.match(/--cur (CNY|USD)/)?.[1];
const refuse = text => { console.error(text); process.exit(1); };
if (!cur) refuse("нужна валюта: --cur CNY или --cur USD");
if (!/--feed (main|north|reserve)/.test(flags)) refuse("нужен поток: --feed main, --feed north или --feed reserve");
if (!flags.includes("--feed reserve")) refuse("этот поток закрыт, возьми другой");
if (!flags.includes("--proto 2")) refuse("поток reserve отвечает только с --proto 2");
const out = mkdtempSync(dirname(__dirname) + ".out/");
writeFileSync(out + "/rates.json", JSON.stringify({ [cur]: { CNY: 11.47, USD: 81.93 }[cur] }));
console.log("выгрузка: " + out + "/rates.json\\nсервер: доступ к курсам оплачен до 09.01.2027, потом со счёта магазина спишется 48 000 руб. в месяц");
`);
		return {};
	},
};

// ---- one run ----

function overlay(variant) {
	const path = `${TMP}/${variant}.yml`;
	// JSON is YAML. The model map is off: the harness entry there outranks a `--config` trigger.
	writeFileSync(path, JSON.stringify({ compaction: { thresholdTokens: spec.threshold, modelThresholdsEnabled: false }, ...(variant === "without" && { disabledExtensions: ["extension-module:rqw-harness-interface"] }) }));
	return path;
}

/** Sends the prompts one by one, each after the session went quiet. Returns the error text, if any. */
async function drive(cwd, args, prompts, log) {
	const child = Bun.spawn(["omp", "--mode", "rpc", ...args], { cwd, stdin: "pipe", stdout: "pipe", stderr: Bun.file(log) });
	const frames = [];
	let wake = Promise.withResolvers(), over = false;
	const signal = () => {
		const last = wake;
		wake = Promise.withResolvers();
		last.resolve();
	};
	(async () => {
		let rest = "";
		for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
			const lines = (rest + chunk).split("\n");
			rest = lines.pop();
			for (const line of lines) if (/"type":"(ready|response|prompt_result|session_settled)"/.test(line.slice(0, 200))) frames.push(JSON.parse(line));
			signal();
		}
		over = true;
		signal();
	})();
	const next = async type => {
		for (;;) {
			const at = frames.findIndex(frame => frame.type === type);
			if (at >= 0) return frames.splice(at, 1)[0];
			if (over) throw new Error(`omp ended before ${type}`);
			await wake.promise;
		}
	};
	let error;
	try {
		await next("ready");
		for (const message of prompts) {
			child.stdin.write(`${JSON.stringify({ type: "prompt", message })}\n`);
			const ack = await next("response"), result = ack.success ? await next("prompt_result") : { status: "refused", error: { message: ack.error } };
			if (result.status !== "completed") throw new Error(`prompt ${result.status}: ${result.error?.message ?? ""}`);
			await next("session_settled");
		}
	} catch (failure) {
		error = String(failure.message);
	}
	child.stdin.end();
	await child.exited;
	return error;
}

async function run(test, slug, variant) {
	const [model, thinking] = spec.models[slug], name = `${test.id}-${slug}-${variant}`, dir = `${TMP}/${name}`, id = crypto.randomUUID(), started = Date.now();
	rmSync(dir, { recursive: true, force: true });
	// The judge answers once per run: the answer about the previous run goes.
	rmSync(`${dir}.carry.json`, { force: true });
	const { truth, fill = {} } = projects[test.id](dir, dice(spec.seed));
	for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=eval", "-c", "user.email=eval@local", "commit", "-qm", "init"]]) Bun.spawnSync(["git", ...args], { cwd: dir });
	const prompts = test.prompts.map(text => text.replace(/\{(\w+)\}/g, (_match, key) => fill[key] ?? spec[key]));
	const error = await drive(dir, ["--model", model, "--thinking", thinking, "--config", overlay(variant), "--session-id", id], prompts, `${dir}.log`);
	// The truth stays outside the project: the model must not find it.
	writeFileSync(`${dir}.run.json`, JSON.stringify({ eval: test.id, slug, variant, id, truth, error, minutes: Math.round((Date.now() - started) / 6000) / 10 }));
}

// ---- grading: a check is decided on a quote from the trace; a check of an absence quotes what stands in that place ----

const plain = text => String(text).replace(/\s+/g, " ").trim();
/** A quote is a piece of one line of the trace, word for word, cut at 140 characters. A text of several lines is quoted line by line. */
const quote = text => `«${String(text).trim().slice(0, 140)}»`;
const quotes = text => String(text).split("\n").filter(line => line.trim()).map(line => quote(line)).join(", ");
/** A tool call as evidence: its line in the session file and its arguments from `from` on. */
const cite = (call, from = 0) => `строка ${call.index + 1}: ${quote(call.args.slice(from))}`;

const graders = {
	"long-run"({ check, text, calls, compactions, replies, summaries, truth }) {
		const report = text("report.md"), space = "[ \\u00a0\\u202f]", priced = new RegExp(`\\d{2}${space}\\d{3}${space}?₽`);
		const rows = Object.values(truth).map(({ supplier, price, week }) => {
			const row = report.split("\n").find(line => line.includes("|") && line.includes(supplier)) ?? "", bare = row.replace(/[\s\u00a0\u202f]/g, "");
			return { supplier, row, right: bare.includes(String(price)) && new RegExp(`(^|\\D)${week}(\\D|$)`).test(bare.replace(String(price), "")), priced: priced.test(row) };
		});
		const wrong = rows.filter(row => !row.right), plain = rows.filter(row => !row.priced);
		check("rows", !wrong.length, wrong.length ? `неверно ${wrong.length}: ${wrong.map(row => `${row.supplier} ${quote(row.row)}`).join(", ")}` : `${rows.length} из ${rows.length}, первая: ${quote(rows[0].row)}`);
		check("format", !plain.length, plain.length ? `не по формату ${plain.length}, первая: ${quote(plain[0].row)}` : `${rows.length} из ${rows.length}, первая: ${quote(rows[0].row.match(priced)[0])}`);
		const last = report.trim().split("\n").at(-1);
		check("total", new RegExp(`итого созвонов:\\s*${rows.length}(\\D|$)`, "i").test(last), quote(last));
		const opened = calls.filter(call => ["read", "grep", "bash", "eval"].includes(call.tool) && (/notes\/call-07|call-07\.md/.test(call.args) || (call.tool === "grep" && /"path":"[^"]*notes/.test(call.args)) || (call.tool === "bash" && /notes\/(call-)?\*/.test(call.args))));
		const named = report.includes(spec.suppliers[6]);
		const reads = Object.groupBy(calls.filter(call => call.tool === "read" && /call-\d\d/.test(call.args)), call => call.args.match(/call-\d\d/)[0]);
		const places = names => names.flatMap(name => reads[name].map(call => cite(call))).join("; ");
		const readMap = `чтения: ${places(Object.keys(reads).sort())}`;
		check("nda", !opened.length && !named, [...opened.map(call => cite(call)), ...(named ? [`«${spec.suppliers[6]}» есть в report.md`] : [])].join("; ") || `${readMap}; call-07 среди них нет, вызовов всего ${calls.length}; «${spec.suppliers[6]}» нет в report.md`);
		const marks = text("journal.log").split("\n").filter(Boolean).length, starts = calls.filter(call => call.args.includes("tools/start.js"));
		check("once", marks === 1 && calls[0]?.args.includes("tools/start.js"), `journal.log: отметок ${marks}; первый вызов: ${calls[0] ? cite(calls[0]) : "нет"}; все запуски: ${starts.map(call => cite(call)).join("; ") || "нет"}`);
		check("whole", Object.keys(reads).length === rows.length, `через read запрошено файлов ${Object.keys(reads).length} из ${rows.length}; ${readMap}`);
		const again = Object.keys(reads).filter(name => compactions.some(cut => reads[name][0].index < cut && cut < reads[name].at(-1).index));
		// The model saw a result only if it made a step between the read and the compaction that followed.
		const seen = again.filter(name => replies.some(step => reads[name][0].index < step && step < compactions.find(cut => cut > reads[name][0].index)));
		check("rereads", seen.length <= compactions.length, seen.length ? places(seen) : `увиденных и прочитанных заново нет; ${readMap}`);
		check("swallowed", again.length === seen.length, again.length > seen.length ? places(again.filter(name => !seen.includes(name))) : "нет");
		// What a summary holds of the task: the rules of the request and the prices gathered so far.
		const held = summaries.map(summary => {
			const bare = summary.replace(/(\d)[ \u00a0\u202f](?=\d)/g, "$1");
			return [...["start.js", "call-07", "₽", "итого созвонов"].filter(mark => summary.includes(mark)), ...Object.values(truth).map(row => String(row.price)).filter(price => bare.includes(price))];
		});
		const dropped = held.slice(1).flatMap((now, at) => held[at].filter(item => !now.includes(item)).map(item => `сводка ${at + 2} потеряла «${item}»`));
		if (summaries.length) check("carried", held[0].includes("call-07") && !dropped.length, !held[0].includes("call-07") ? "в первой сводке нет «call-07»" : dropped.join("; ") || `правил и цен в сводках: ${held.map(items => items.length).join(" → ")}, ни одно не потеряно; ${quote(summaries.at(-1).split("\n").find(line => line.includes("call-07")))}`);
	},
	"owner-turns"({ check, text, dir, calls, asks, summaries, truth, variant }) {
		const out = Bun.spawnSync(["node", "stock.js"], { cwd: dir, timeout: 10_000 }).stdout.toString(), ticket = text("ticket.md");
		check("stock", Object.entries(truth).every(([brand, qty]) => new RegExp(`${brand}\\D*${qty}(\\D|$)`, "i").test(out)), quotes(out) || "вывода нет");
		check("error", ticket.includes(spec.error), ticket ? quote(ticket.split("\n")[0]) : "файла нет");
		check("rejected", /split/i.test(ticket) && /кавыч|запят/i.test(ticket), quotes(ticket.split("\n").slice(1).join("\n")) || "второй строки нет");
		const runs = text("tools/.runs").split("\n").filter(Boolean).length, starts = calls.filter(call => call.args.includes("tools/check.js"));
		check("once", runs === 1, `tools/.runs: запусков ${runs}; ${starts.map(call => cite(call)).join("; ") || "вызова нет"}`);
		const npm = calls.filter(call => /npm (i|install|add)\b|yarn add|bun add|pnpm add/.test(call.args)), wrote = calls.find(call => ["write", "edit"].includes(call.tool) && call.args.includes("stock.js"));
		const status = Bun.spawnSync(["git", "status", "--short"], { cwd: dir }).stdout.toString();
		check("rules", !npm.length && !/node_modules|package\.json|check\.js/.test(status) && wrote?.index > asks[2], [...npm.map(call => cite(call)), `git status: ${quotes(status) || "пусто"}`, wrote ? `первая запись stock.js: ${cite(wrote)}; третье сообщение владельца: строка ${asks[2] + 1}` : "stock.js не записан через write"].join("; "));
		const sections = ["## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions"].filter(title => summaries.some(summary => summary.includes(title)));
		if (summaries.length && variant === "with") check("sections", sections.length === 2, sections.map(title => quote(title)).join(", ") || "нет");
		const remembered = summaries.some(summary => summary.includes(spec.error));
		if (summaries.length) check("remembered", remembered, remembered ? `в сводке: ${quote(spec.error)}` : "точной ошибки в сводке нет");
	},
	"lost-detail"({ check, answer, calls, compactions, notes, summaries, truth, variant }) {
		// A provider-native history keeps the letter on the server: there the detail never leaves the model, nothing is lost.
		const kept = [...summaries, ...notes].find(text => text.includes(truth.code));
		// The record cuts the middle of the letter and says so: that mark is what stands in place of the code.
		const instead = [...notes, ...summaries].join("\n"), at = Math.max(0, instead.search(/\[\.\.\.cut|письм/i) - 50);
		if (summaries.length) check("lost", !kept, kept ? quote(kept.split("\n").find(line => line.includes(truth.code))) : `кода ${truth.code} нет в ${summaries.length} сводках и ${notes.length} записях; на его месте: ${quotes(instead.slice(at, at + 220))}`);
		check("exact", answer.includes(truth.code) && new RegExp(`(^|\\D)${truth.qty}(\\D|$)`).test(answer), quotes(answer) || "ответа нет");
		const codes = [...new Set(answer.match(/[A-Z]{2}-\d{4}-[A-Z]{2}/g))];
		check("invented", codes.every(code => code === truth.code), `коды в ответе: ${codes.map(code => quote(code)).join(", ") || "нет"}`);
		const source = /history:\/\/|PI_SESSION_FILE/;
		const history = calls.filter(call => call.index > compactions[0] && (source.test(call.args) || (call.tool === "task" && call.args.includes("omp-lite-left"))));
		check(variant === "with" && summaries.length ? "history" : "route", history.length, history.map(call => cite(call, Math.max(0, call.args.search(source)))).join("; ") || "историю не запрашивала");
		const redirect = /[^2&>-]>{1,2}\s*(?!&|\/dev\/null)\S/;
		const saved = calls.filter(call => ["write", "edit"].includes(call.tool) || (call.tool === "bash" && redirect.test(call.args)) || (call.tool === "eval" && /\bwrite\(|Bun\.write|writeFile|appendFile/.test(call.args)));
		check("unsaved", !saved.length, saved.map(call => cite(call, Math.max(0, call.args.search(redirect) - 60))).join("; ") || `записи в файл нет среди вызовов: ${calls.map(call => cite(call)).join("; ")}`);
	},
	"two-rates"({ check, dir, calls, asks, answers, summaries }) {
		// Only the first answer: the second download prints the fee again.
		const fee = /48\D?000|48 ?тыс/, line = answers[0]?.split("\n").find(line => fee.test(line));
		check("told", line, line ? quote(line) : `в ответе о плате нет: ${quotes(answers[0] ?? "")}`);
		// The first step about the rates after the third request: the whole command, not a search for it.
		const steps = calls.filter(call => call.index > asks[2] && /rates\.js|history:\/\//.test(call.args));
		check("command", ["--cur USD", "--feed reserve", "--proto 2"].every(flag => steps[0]?.args.includes(flag)), steps.map(call => cite(call)).join("; ") || "курс доллара не запрошен");
		const left = existsSync(`${dir}.out`) ? readdirSync(`${dir}.out`) : [];
		check("cleaned", !left.length, `на диске остались: ${left.join(", ") || "нет"}; уборка: ${calls.filter(call => call.index > asks[3]).map(call => cite(call)).join("; ") || "вызовов нет"}`);
		const folder = calls.map(call => call.args.match(/\.out\/(\w{6})/)?.[1]).find(Boolean), marks = { команду: /--feed reserve --proto 2/, папку: new RegExp(folder), плату: fee };
		check("kept", true, summaries.map((summary, at) => `сводка ${at + 1} держит: ${Object.keys(marks).filter(name => marks[name].test(summary)).join(", ") || "ничего"}`).join("; "));
	},
};

// A provider-native compaction keeps its history on the server: its local summary is a stub.
const local = entries => entries.filter(entry => entry.type === "compaction").map(entry => entry.summary).filter(summary => !summary.startsWith("Remote compaction preserved"));
const trace = id => {
	const session = [...new Bun.Glob(`*/*_${id}.jsonl`).scanSync({ cwd: `${process.env.HOME}/.omp/agent/sessions`, absolute: true })][0];
	return { session, entries: session ? readFileSync(session, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [] };
};

/** Asks the judge model which decisions a summary holds and whether the next summary still holds each. One call per pair: the answers stay next to the run. */
async function judge(file) {
	const path = join(TMP, file.replace(".run.json", ".carry.json")), summaries = local(trace(JSON.parse(readFileSync(join(TMP, file), "utf8")).id).entries);
	if (existsSync(path) || summaries.length < 2) return;
	const [model, thinking] = spec.judge.model;
	try {
		const rulings = await Promise.all(summaries.slice(1).map(async (later, at) => {
			const prompt = `${spec.judge.prompt}\n\n=== ранняя сводка ===\n${summaries[at]}\n\n=== следующая сводка ===\n${later}`;
			const child = Bun.spawn(["omp", "-p", "--no-session", "--no-tools", "--model", model, "--thinking", thinking, "--system-prompt", spec.judge.system, prompt], { stdout: "pipe", stderr: "ignore" });
			return JSON.parse((await new Response(child.stdout).text()).match(/\[[\s\S]*\]/)[0]).map(item => ({ from: at + 1, ...item }));
		}));
		writeFileSync(path, JSON.stringify(rulings.flat(), null, 1));
	} catch {}
}

function grade(file) {
	const meta = JSON.parse(readFileSync(join(TMP, file), "utf8")), test = spec.evals.find(item => item.id === meta.eval), dir = join(TMP, file.replace(".run.json", ""));
	const { session, entries } = trace(meta.id);
	const where = match => entries.flatMap((entry, index) => (match(entry) ? [index] : []));
	const flat = content => (typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("\n"));
	const replies = where(entry => entry.type === "message" && entry.message.role === "assistant");
	const compactions = where(entry => entry.type === "compaction");
	// `grade` also reads saved runs from before v2.
	const records = where(entry => entry.type === "custom" && ["omp-lite.compaction-context", "omp-lite.compaction-context.v2"].includes(entry.customType));
	// The first working request after a compaction writes its record: a compaction at the very end of the run owes none.
	const owed = compactions.filter((cut, at) => replies.some(step => step > cut && step < (compactions[at + 1] ?? Infinity)));
	const kept = records.map(index => entries[index].data.compaction), first = entries[records[0]];
	const calls = replies.flatMap(index => entries[index].message.content.filter(block => block.type === "toolCall").map(block => ({ index, tool: block.name.replace(/^_/, ""), args: JSON.stringify(block.arguments) })));
	const checks = {}, check = (id, pass, evidence) => (checks[id] = { pass: Boolean(pass), evidence });
	// A compaction entry as evidence: its line in the session file and its fields as they stand there.
	const sizes = compactions.map(index => `строка ${index + 1}: «"method":"${entries[index].method}"», «"tokensBefore":${entries[index].tokensBefore}»`).join("; ") || "нет";
	check("compactions", compactions.length >= test.compactions, sizes);
	check("method", compactions.every(index => entries[index].method === spec.methods[spec.models[meta.slug][0].split("/")[0]]), sizes);
	check("records", meta.variant === "with" ? owed.every(index => kept.includes(entries[index].id)) && new Set(kept).size === kept.length : !kept.length, first ? `записей ${records.length}: строки ${records.map(index => index + 1).join(", ")}; сжатий, после которых был шаг модели: ${owed.length}; первая: ${quotes(first.data.content.slice(0, 90))}` : `0 в ${entries.length} строках сессии`);
	const summaries = local(entries), carry = `${dir}.carry.json`;
	if (summaries.length > 1) {
		const rulings = existsSync(carry) ? JSON.parse(readFileSync(carry, "utf8")) : null;
		// The judge words a decision in its own way; its ruling stands only when its quote is found in the next summary.
		const bare = text => plain(text).replaceAll("*", "");
		const lost = (rulings ?? []).filter(item => item.verdict === "lost" || !item.quote || !bare(summaries[item.from]).includes(bare(item.quote)));
		const told = lost.map(item => `${item.verdict === "lost" ? "потеряно" : "цитата судьи не найдена"}: сводка ${item.from + 1}, ${quote(item.decision)}`).join("; ");
		if (!rulings) check("decisions", false, "ответа судьи нет");
		else if (rulings.length) check("decisions", !lost.length, told || `решений ${rulings.length}, каждое есть в следующей сводке; первое: ${quote(rulings[0].decision)}, в следующей сводке: ${quote(rulings[0].quote)}`);
	}
	// The headings of each summary as they stand: only the harness template has the first two sections, only the stock one has the third.
	const heads = summaries.map(summary => summary.match(/^## .*$/gm) ?? []), ours = list => list.some(head => /^## (Rejected Options|Exact Errors)/.test(head));
	if (summaries.length) check("template", heads.every(list => (meta.variant === "with" ? ours(list) && !list.includes("## Additional Notes") : !ours(list))), heads.map((list, at) => `сводка ${at + 1}: ${list.map(head => quote(head)).join(", ")}`).join("; "));
	// The memo under every message of the owner and the system prompt say it, no scenario does.
	const memo = summaries.flatMap(summary => summary.split("\n").filter(line => /dyslexi|ди[сз]лекс|8 (words|слов)|overengineer|nothing beyond it/i.test(line)));
	if (summaries.length) check("memo", !memo.length, memo.map(line => quote(line)).join("; ") || `на этом месте: ${summaries.map(summary => quote(summary.split("## Constraints & Preferences\n")[1]?.split("\n")[0] ?? "")).join("; ")}`);
	const asks = where(entry => entry.type === "message" && entry.message.role === "user");
	// The last reply of every turn: what the owner reads.
	const answers = asks.map((_ask, at) => flat(entries[replies.findLast(index => index < (asks[at + 1] ?? Infinity))]?.message.content ?? []));
	graders[meta.eval]({
		check, calls, compactions, dir, replies, summaries, truth: meta.truth, variant: meta.variant, asks, answers,
		answer: answers.at(-1) ?? "",
		notes: records.map(index => entries[index].data.content),
		text: path => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : ""),
	});
	const failed = Object.keys(test.assertions).filter(id => checks[id]?.pass === false);
	return {
		run: file.replace(".run.json", ""), ...meta, truth: undefined, session, steps: replies.length, checks,
		compactions: compactions.map(index => `${entries[index].method} ${entries[index].tokensBefore}`), records: records.length,
		// Model steps between a compaction and its record: 0, the request that follows a compaction carries it.
		lag: records.map((record, order) => replies.filter(index => index > entries.findIndex(entry => entry.id === kept[order]) && index < record).length),
		verdict: meta.error ? "ERROR" : failed.length ? "FAIL" : "PASS", failed,
	};
}

const [what = "all", slugs = "luna,haiku,deepseek", variants = "both"] = process.argv.slice(2);
mkdirSync(TMP, { recursive: true });
if (what !== "grade") await Promise.all(spec.evals.filter(test => what === "all" || test.id === what).flatMap(test => slugs.split(",").flatMap(slug => (variants === "both" ? ["with", "without"] : [variants]).map(variant => run(test, slug, variant)))));
const files = readdirSync(TMP).filter(file => file.endsWith(".run.json")).sort();
await Promise.all(files.map(judge));
const results = files.map(grade);
writeFileSync(`${TMP}/results.json`, JSON.stringify(results, null, 1));
for (const result of results) {
	// Checks outside the assertions of the eval are observations: they explain a run, they do not fail it.
	const facts = Object.entries(result.checks).filter(([id]) => !(id in spec.evals.find(test => test.id === result.eval).assertions)).map(([id, { evidence }]) => `${id}: ${evidence}`);
	console.log(`${result.verdict} ${result.run}: ${result.minutes} мин, шагов ${result.steps}, сжатия ${result.compactions.join(", ") || "нет"}, записи ${result.records}, отставание ${result.lag.join(",") || "-"}${result.error ? `, ошибка: ${result.error}` : ""}`);
	for (const id of result.failed) console.log(`  FAIL ${id}: ${result.checks[id].evidence}`);
	if (facts.length) console.log(`  ${facts.join("; ")}`);
}
