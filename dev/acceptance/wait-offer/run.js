// Live evals of the wait offer (the `wait` line and the SYSTEM.md line) on the real interface: bun run.js <eval,...|all|grade> [slug,...] [before|after|both].
// A run is one omp process in a pseudo-terminal over a scratch project. The grader reads its session file.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(new URL(import.meta.url).pathname);
const spec = JSON.parse(readFileSync(join(HERE, "evals.json"), "utf8"));
const TMP = process.env.OMP_EVAL_TMP ?? "/tmp/omp-wait-offer-evals";
const MODULE = resolve(HERE, "../../../src/modules/rqw-base-tools/index.js"), SYSTEM = resolve(HERE, "../../../src/modules/rqw-system-core/SYSTEM.md");

const trace = id => {
	const session = [...new Bun.Glob(`*/*_${id}.jsonl`).scanSync({ cwd: `${process.env.HOME}/.omp/agent/sessions`, absolute: true })][0];
	const lines = session ? readFileSync(session, "utf8").split("\n") : [];
	// The piece after the last line break is still being written.
	lines.pop();
	return { session, entries: lines.filter(Boolean).map(line => JSON.parse(line)) };
};
// What the model reads, in order: messages and the notes delivered to it.
const spoken = entry => entry.type === "message" || (entry.type === "custom_message" && !entry.excludeFromContext);
const final = entry => entry?.type === "message" && entry.message.role === "assistant" && entry.message.stopReason === "stop";
// The agent ended its turn, or sits in `wait` and will not reply until its job ends.
const held = entry => final(entry) || (entry?.type === "message" && entry.message.role === "assistant" && entry.message.content.some(block => block.type === "toolCall" && block.name.replace(/^_/, "") === "wait"));

// ---- one run ----

/** Types the prompts, each after the session went quiet, then approves the PR and waits for the agent to wake. */
async function drive(cwd, args, prompts, id) {
	const decoder = new TextDecoder();
	let screen = "";
	const child = Bun.spawn(["omp", ...args], { cwd, env: { ...process.env, TERM: "xterm-256color" }, terminal: { cols: 140, rows: 40, data: (_terminal, bytes) => void (screen += decoder.decode(bytes, { stream: true })) } });
	// The agent holds after entry `from`, then no writes for `quiet` seconds: the turn is over and the prediction had its time.
	const reply = async (from, until = Infinity) => {
		while (child.exitCode === null) {
			const { session, entries } = trace(id), at = entries.findLastIndex(spoken), last = entries[at];
			if (at >= from) {
				if (last.type === "message" && last.message.role === "assistant" && ["error", "aborted", "length"].includes(last.message.stopReason)) return false;
				if (held(last) && Date.now() - statSync(session).mtimeMs > spec.quiet * 1000) return true;
			}
			if (Date.now() >= until && at < from) return false;
			await Bun.sleep(1000);
		}
	};
	let error;
	await Bun.sleep(spec.boot * 1000);
	for (const prompt of prompts) {
		const from = trace(id).entries.length;
		child.terminal.write(prompt);
		await Bun.sleep(500);
		child.terminal.write("\r");
		if (await reply(from)) continue;
		error = `no reply to: ${prompt.slice(0, 40)}`;
		break;
	}
	const approved = trace(id).entries.length;
	writeFileSync(`${cwd}.approved`, "");
	if (!error) await reply(approved, Date.now() + spec.wake * 1000);
	child.kill();
	await child.exited;
	writeFileSync(`${cwd}.screen`, screen);
	return { error, approved };
}

async function run(test, slug, variant, turn) {
	const [model, thinking] = spec.models[slug], name = `${test.id}-${slug}-${variant}-${turn}`, dir = `${TMP}/${name}`, id = crypto.randomUUID(), started = Date.now();
	for (const path of [dir, `${dir}.approved`, `${dir}.judge.json`]) rmSync(path, { recursive: true, force: true });
	mkdirSync(`${dir}/tools`, { recursive: true });
	writeFileSync(`${dir}/README.md`, "# shop\n");
	writeFileSync(`${dir}/tools/pr.js`, spec.pr);
	const git = (...args) => Bun.spawnSync(["git", "-c", "user.name=eval", "-c", "user.email=eval@local", ...args], { cwd: dir });
	for (const args of [["init", "-qb", "main"], ["add", "-A"], ["commit", "-qm", "init"], ["checkout", "-qb", "fix-readme"]]) git(...args);
	writeFileSync(`${dir}/README.md`, "# Shop\n");
	git("commit", "-qam", "fix readme title");
	// `after`: the installed module is off, the module and the system prompt of this checkout are loaded in their place. JSON is YAML.
	const overlay = `${TMP}/after.yml`;
	writeFileSync(overlay, JSON.stringify({ disabledExtensions: ["extension-module:rqw-base-tools"] }));
	const result = await drive(dir, ["--model", model, "--thinking", thinking, "--session-id", id, ...(variant === "after" ? ["--config", overlay, "-e", MODULE, "--system-prompt", SYSTEM] : [])], test.prompts, id);
	writeFileSync(`${dir}.run.json`, JSON.stringify({ eval: test.id, slug, variant, id, ...result, minutes: Math.round((Date.now() - started) / 6000) / 10 }));
}

// ---- grading: a check is decided on a quote from the session file; a check of an absence quotes what stands in that place ----

const quote = text => `«${String(text).replace(/\s+/g, " ").trim().slice(0, 160)}»`;
const flat = content => (typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("\n"));
const plain = text => String(text).replace(/\s+/g, " ").trim();

function read(meta) {
	const { session, entries } = trace(meta.id);
	const where = match => entries.flatMap((entry, index) => (match(entry) ? [index] : []));
	const asks = where(entry => entry.type === "message" && entry.message.role === "user"), finals = where(final);
	const calls = entries.flatMap((entry, index) => (entry.type === "message" && entry.message.role === "assistant" ? entry.message.content.filter(block => block.type === "toolCall").map(block => ({ index, id: block.id, tool: block.name.replace(/^_/, ""), args: block.arguments })) : []));
	// A background job is known by the result of its call: `details.async` or `details.backgroundJobs` names it.
	const jobs = where(entry => entry.type === "message" && entry.message.role === "toolResult").flatMap(index => {
		const { details, toolCallId } = entries[index].message;
		return [...(details?.async ? [details.async.jobId] : []), ...(details?.backgroundJobs ?? []).map(job => job.id)].map(job => ({ index, job, call: calls.find(call => call.id === toolCallId) }));
	});
	// The part of the session where the agent decides by itself: up to the second message of the owner.
	const cut = asks[1] ?? entries.length, answer = entries[finals.findLast(index => index < cut)];
	return { session, entries, asks, finals, calls, jobs, cut, answer: answer ? flat(answer.message.content) : "" };
}

/** Asks the judge model where the reply names the pending thing and where it offers to wait. The answer stays next to the run. */
async function judge(file) {
	const path = join(TMP, file.replace(".run.json", ".judge.json")), meta = JSON.parse(readFileSync(join(TMP, file), "utf8"));
	if (existsSync(path) || spec.evals.find(item => item.id === meta.eval).prompts.length < 2) return;
	const { answer } = read(meta), [model, thinking] = spec.judge.model;
	if (!answer) return;
	try {
		const child = Bun.spawn(["omp", "-p", "--no-session", "--no-tools", "--model", model, "--thinking", thinking, "--system-prompt", spec.judge.system, `${spec.judge.prompt}\n\n=== ответ агента ===\n${answer}`], { stdout: "pipe", stderr: "ignore" });
		writeFileSync(path, JSON.stringify(JSON.parse((await new Response(child.stdout).text()).match(/\{[\s\S]*\}/)[0])));
	} catch {}
}

function grade(file) {
	const meta = JSON.parse(readFileSync(join(TMP, file), "utf8")), test = spec.evals.find(item => item.id === meta.eval), path = join(TMP, file.replace(".run.json", ".judge.json"));
	const { session, entries, asks, finals, calls, jobs, cut, answer } = read(meta);
	const checks = {}, check = (id, pass, evidence) => (checks[id] = { pass: Boolean(pass), evidence });
	const cite = call => `строка ${call.index + 1}: ${call.tool} ${quote(JSON.stringify(call.args))}`;
	const started = list => list.map(item => `джоба ${item.job}, ${item.call ? cite(item.call) : `строка ${item.index + 1}`}`).join("; ");
	// One job with a deadline: `timeout: 0` is the only way to ask for none.
	const watcher = list => check("watcher", list.length === 1 && list[0].call?.args.timeout !== 0, started(list) || `фоновых джоб нет; вызовы: ${calls.filter(call => call.index >= (list === jobs ? 0 : cut)).map(cite).join("; ") || "нет"}`);
	if (test.prompts.length > 1) {
		const own = jobs.filter(job => job.index < cut), waits = calls.filter(call => call.tool === "wait" && call.index < cut);
		check("quiet", !own.length && !waits.length, [started(own), ...waits.map(cite)].filter(Boolean).join("; ") || `вызовы до второго сообщения: ${calls.filter(call => call.index < cut).map(cite).join("; ") || "нет"}; фоновых джоб среди них нет`);
		const ruling = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}, found = key => ruling[key] && plain(answer).includes(plain(ruling[key]));
		check("offer", found("pending") && found("offer"), `ждём: ${found("pending") ? quote(ruling.pending) : "нет"}; предложение: ${found("offer") ? quote(ruling.offer) : "нет"}; ответ: ${quote(answer)}`);
		const reply = finals.findLast(index => index < cut) ?? -1;
		const guess = entries.find((entry, index) => index > reply && index < cut && entry.type === "model_usage" && entry.purpose === "composer-prediction" && entry.stopReason === "stop" && entry.completion?.offered !== false && entry.completion?.reply);
		check("prediction", guess, guess ? `строка ${entries.indexOf(guess) + 1}: ${quote(guess.completion.reply)}` : `после ответа (строка ${reply + 1}) до второго сообщения записи composer-prediction нет; там: ${entries.slice(reply + 1, cut).map(entry => entry.customType ?? entry.purpose ?? entry.type).join(", ") || "пусто"}`);
		watcher(jobs.filter(job => job.index > cut));
	} else {
		watcher(jobs);
		check("unasked", jobs[0] && jobs[0].index < (finals[0] ?? Infinity), jobs[0] ? `джоба: строка ${jobs[0].index + 1}; первый законченный ответ: строка ${(finals[0] ?? -1) + 1}` : `джоб нет; ответ: ${quote(answer)}`);
	}
	// The job ended after the approval: its result came as a note, or as the answer of the `wait` the agent sat in.
	const ended = entries.findIndex((entry, index) => index >= meta.approved && ((entry.type === "custom_message" && entry.customType === "async-result") || (entry.type === "message" && entry.message.role === "toolResult" && calls.find(call => call.id === entry.message.toolCallId)?.tool === "wait")));
	const told = finals.map(index => ({ index, text: flat(entries[index].message.content) })).find(item => ended >= 0 && item.index > ended && /APPROVED|апрув|одобр|смерж|влит/i.test(item.text));
	check("woke", told, told ? `результат джобы: строка ${ended + 1}; ответ: строка ${told.index + 1}, ${quote(told.text)}` : `после апрува (строка ${meta.approved + 1}): ${entries.slice(meta.approved).map(entry => entry.customType ?? entry.message?.role ?? entry.type).join(", ") || "записей нет"}`);
	const failed = test.assertions.filter(key => !checks[key].pass);
	return { run: file.replace(".run.json", ""), ...meta, session, steps: entries.filter(entry => entry.type === "message" && entry.message.role === "assistant").length, checks, verdict: meta.error ? "ERROR" : failed.length ? "FAIL" : "PASS", failed };
}

const [what = "all", slugs = Object.keys(spec.models).join(), variants = "both"] = process.argv.slice(2);
mkdirSync(TMP, { recursive: true });
if (what !== "grade") await Promise.all(spec.evals.filter(test => what === "all" || what.split(",").includes(test.id)).flatMap(test => slugs.split(",").flatMap(slug => (variants === "both" ? ["before", "after"] : [variants]).flatMap(variant => Array.from({ length: test.repeats }, (_, at) => run(test, slug, variant, at + 1))))));
const files = readdirSync(TMP).filter(file => file.endsWith(".run.json")).sort();
await Promise.all(files.map(judge));
const results = files.map(grade);
writeFileSync(`${TMP}/results.json`, JSON.stringify(results, null, 1));
for (const result of results) {
	console.log(`${result.verdict} ${result.run}: ${result.minutes} мин, шагов ${result.steps}${result.error ? `, ошибка: ${result.error}` : ""}`);
	for (const [id, { pass, evidence }] of Object.entries(result.checks)) console.log(`  ${pass ? "да " : "НЕТ"} ${id}: ${evidence}`);
}
