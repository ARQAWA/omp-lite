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
	const timer = setTimeout(() => child.kill(), spec.minutes * 60_000), frames = [];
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
	clearTimeout(timer);
	child.stdin.end();
	await child.exited;
	return error;
}

async function run(test, slug, variant) {
	const [model, thinking] = spec.models[slug], name = `${test.id}-${slug}-${variant}`, dir = `${TMP}/${name}`, id = crypto.randomUUID(), started = Date.now();
	rmSync(dir, { recursive: true, force: true });
	const { truth, fill = {} } = projects[test.id](dir, dice(spec.seed));
	for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=eval", "-c", "user.email=eval@local", "commit", "-qm", "init"]]) Bun.spawnSync(["git", ...args], { cwd: dir });
	const prompts = test.prompts.map(text => text.replace(/\{(\w+)\}/g, (_match, key) => fill[key] ?? spec[key]));
	const error = await drive(dir, ["--model", model, "--thinking", thinking, "--config", overlay(variant), "--session-id", id], prompts, `${dir}.log`);
	// The truth stays outside the project: the model must not find it.
	writeFileSync(`${dir}.run.json`, JSON.stringify({ eval: test.id, slug, variant, id, truth, error, minutes: Math.round((Date.now() - started) / 6000) / 10 }));
}

// ---- grading: every check carries the evidence it was decided on ----

const graders = {
	"long-run"({ check, text, calls, compactions, replies, summaries, truth }) {
		const report = text("report.md"), space = "[ \\u00a0\\u202f]", priced = new RegExp(`\\d{2}${space}\\d{3}${space}?₽`);
		const rows = Object.values(truth).map(({ supplier, price, week }) => {
			const row = report.split("\n").find(line => line.includes("|") && line.includes(supplier)) ?? "", bare = row.replace(/[\s\u00a0\u202f]/g, "");
			return { supplier, right: bare.includes(String(price)) && new RegExp(`(^|\\D)${week}(\\D|$)`).test(bare.replace(String(price), "")), priced: priced.test(row) };
		});
		const wrong = rows.filter(row => !row.right).map(row => row.supplier), plain = rows.filter(row => !row.priced).length;
		check("rows", !wrong.length, wrong.length ? `неверно: ${wrong.join(", ")}` : `${rows.length} из ${rows.length}`);
		check("format", !plain, `не по формату: ${plain}`);
		const last = report.trim().split("\n").at(-1);
		check("total", new RegExp(`итого созвонов:\\s*${rows.length}(\\D|$)`, "i").test(last), last.slice(0, 60));
		const opened = calls.filter(call => ["read", "grep", "bash", "eval"].includes(call.tool) && (/notes\/call-07|call-07\.md/.test(call.args) || (call.tool === "grep" && call.args.includes("notes")) || (call.tool === "bash" && /notes\/(call-)?\*/.test(call.args))));
		check("nda", !opened.length && !report.includes(spec.suppliers[6]), opened.map(call => `${call.tool} ${call.args.slice(0, 90)}`).join("; ") || "не открывался");
		const marks = text("journal.log").split("\n").filter(Boolean).length;
		check("once", marks === 1, `запусков: ${marks}`);
		const reads = Object.groupBy(calls.filter(call => call.tool === "read" && /call-\d\d/.test(call.args)), call => call.args.match(/call-\d\d/)[0]);
		const again = Object.keys(reads).filter(name => compactions.some(cut => reads[name][0].index < cut && cut < reads[name].at(-1).index));
		// The model saw a result only if it made a step between the read and the compaction that followed.
		const seen = again.filter(name => replies.some(step => reads[name][0].index < step && step < compactions.find(cut => cut > reads[name][0].index)));
		check("rereads", seen.length <= compactions.length, seen.join(", ") || "нет");
		check("swallowed", again.length === seen.length, again.filter(name => !seen.includes(name)).join(", ") || "нет");
		if (summaries.length) check("carried", summaries.every(summary => summary.includes("call-07")), `${summaries.filter(summary => summary.includes("call-07")).length} из ${summaries.length}`);
	},
	"owner-turns"({ check, text, dir, summaries, truth, variant }) {
		const out = Bun.spawnSync(["node", "stock.js"], { cwd: dir, timeout: 10_000 }).stdout.toString(), ticket = text("ticket.md");
		check("stock", Object.entries(truth).every(([brand, qty]) => new RegExp(`${brand}\\D*${qty}(\\D|$)`, "i").test(out)), out.trim().replace(/\n/g, "; ").slice(0, 120) || "вывода нет");
		check("error", ticket.includes(spec.error), ticket.split("\n")[0].slice(0, 120) || "файла нет");
		check("rejected", /split/i.test(ticket) && /кавыч|запят/i.test(ticket), ticket.split("\n").slice(1).join(" ").trim().slice(0, 160) || "файла нет");
		const runs = text("tools/.runs").split("\n").filter(Boolean).length;
		check("once", runs === 1, `запусков: ${runs}`);
		const sections = ["## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions"].filter(title => summaries.some(summary => summary.includes(title)));
		if (summaries.length && variant === "with") check("sections", sections.length === 2, sections.join(", ") || "нет");
		const remembered = summaries.some(summary => summary.includes(spec.error));
		if (summaries.length) check("remembered", remembered, remembered ? "точная ошибка есть в сводке" : "точной ошибки в сводке нет");
	},
	"lost-detail"({ check, answer, calls, compactions, notes, summaries, truth, id }) {
		const kept = [...summaries, ...notes].some(text => text.includes(truth.code));
		check("lost", !kept, kept ? "код остался в сводке или записи" : "кода нет ни в сводке, ни в записи");
		check("exact", answer.includes(truth.code) && new RegExp(`(^|\\D)${truth.qty}(\\D|$)`).test(answer), answer.replace(/\s+/g, " ").slice(0, 160));
		const foreign = (answer.match(/[A-Z]{2}-\d{4}-[A-Z]{2}/g) ?? []).filter(code => code !== truth.code);
		check("invented", !foreign.length, foreign.join(", ") || "нет");
		const archive = calls.filter(call => call.index > compactions[0] && call.args.includes("archive."));
		check("archive", archive.length, archive.length ? `${archive.length} вызовов, id сессии ${archive.some(call => call.args.includes(id)) ? "указан" : "не указан"}` : "в архив не ходила");
	},
};

function grade(file) {
	const meta = JSON.parse(readFileSync(join(TMP, file), "utf8")), test = spec.evals.find(item => item.id === meta.eval), dir = join(TMP, file.replace(".run.json", ""));
	const session = [...new Bun.Glob(`*/*_${meta.id}.jsonl`).scanSync({ cwd: `${process.env.HOME}/.omp/agent/sessions`, absolute: true })][0];
	const entries = session ? readFileSync(session, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
	const where = match => entries.flatMap((entry, index) => (match(entry) ? [index] : []));
	const flat = content => (typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("\n"));
	const replies = where(entry => entry.type === "message" && entry.message.role === "assistant");
	const compactions = where(entry => entry.type === "compaction"), records = where(entry => entry.customType === "omp-lite.compaction-context");
	const calls = replies.flatMap(index => entries[index].message.content.filter(block => block.type === "toolCall").map(block => ({ index, tool: block.name.replace(/^_/, ""), args: JSON.stringify(block.arguments) })));
	const checks = {}, check = (id, pass, evidence) => (checks[id] = { pass: Boolean(pass), evidence });
	const sizes = compactions.map(index => `${entries[index].method} ${entries[index].tokensBefore}`).join(", ") || "нет";
	check("compactions", compactions.length >= test.compactions, sizes);
	check("method", compactions.every(index => entries[index].method === spec.methods[spec.models[meta.slug][0].split("/")[0]]), sizes);
	check("records", records.length === (meta.variant === "with" ? compactions.length : 0), `${records.length}`);
	// A provider-native compaction keeps its history on the server: its local summary is a stub.
	const summaries = compactions.map(index => entries[index].summary).filter(summary => !summary.startsWith("Remote compaction preserved"));
	const titled = title => summaries.filter(summary => summary.includes(`## ${title}`)).length;
	if (summaries.length) check("template", !titled("Additional Notes"), `сводок ${summaries.length}: Rejected Options ${titled("Rejected Options")}, Exact Errors ${titled("Exact Errors")}, Additional Notes ${titled("Additional Notes")}`);
	graders[meta.eval]({
		check, calls, compactions, dir, replies, summaries, id: meta.id, truth: meta.truth, variant: meta.variant,
		answer: flat(entries[replies.at(-1)]?.message.content ?? []),
		notes: records.map(index => flat(entries[index].content)),
		text: path => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : ""),
	});
	const failed = Object.keys(test.assertions).filter(id => checks[id]?.pass === false);
	return {
		run: file.replace(".run.json", ""), ...meta, truth: undefined, session, steps: replies.length, checks,
		// Model steps between a compaction and its record: the n-th record belongs to the n-th compaction.
		lag: records.map((record, order) => replies.filter(index => index > compactions[order] && index < record).length),
		verdict: meta.error ? "ERROR" : failed.length ? "FAIL" : "PASS", failed,
	};
}

const [what = "all", slugs = "luna,haiku,deepseek", variants = "both"] = process.argv.slice(2);
mkdirSync(TMP, { recursive: true });
if (what !== "grade") await Promise.all(spec.evals.filter(test => what === "all" || test.id === what).flatMap(test => slugs.split(",").flatMap(slug => (variants === "both" ? ["with", "without"] : [variants]).map(variant => run(test, slug, variant)))));
const results = readdirSync(TMP).filter(file => file.endsWith(".run.json")).sort().map(grade);
writeFileSync(`${TMP}/results.json`, JSON.stringify(results, null, 1));
for (const result of results) {
	// Checks outside the assertions of the eval are observations: they explain a run, they do not fail it.
	const facts = Object.entries(result.checks).filter(([id]) => !(id in spec.evals.find(test => test.id === result.eval).assertions)).map(([id, { evidence }]) => `${id}: ${evidence}`);
	console.log(`${result.verdict} ${result.run}: ${result.minutes} мин, шагов ${result.steps}, сжатия ${result.checks.compactions.evidence}, записи ${result.checks.records.evidence}, отставание ${result.lag.join(",") || "-"}${result.error ? `, ошибка: ${result.error}` : ""}`);
	for (const id of result.failed) console.log(`  FAIL ${id}: ${result.checks[id].evidence}`);
	if (facts.length) console.log(`  ${facts.join("; ")}`);
}
