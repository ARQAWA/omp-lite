// Live probes of the installed harness on the cheap models of contract.json. bun probe.js [slug ...] [tui].
// The judge reads OMP requests (tap.js) and, for edits, JSON tool events. Report: $OMP_UP/probe.md. Exit 1 on FAIL.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { contract, HERE, modelsOf, read, run, systemText, TMP, wire } from "./lib.js";

const wanted = process.argv.slice(2), want = slug => !wanted.length || wanted.includes(slug);
const agentDir = `${process.env.HOME}/.omp/agent`;
const ymlCfg = `${agentDir}/config.yml`, yamlCfg = `${agentDir}/config.yaml`;
const config = Bun.YAML.parse(read(existsSync(ymlCfg) || !existsSync(yamlCfg) ? ymlCfg : yamlCfg));
const PATCH = `@@:open a.txt
@@:find
beta
@@:rep
BETA
@@:find
gamma
@@:rep
GAMMA
@@:open b.txt
@@:find
one
@@:rep
ONE
@@:find
three
@@:rep
THREE
@@:find
NOT_PRESENT_7319
@@:rep
BAD`;
const PATCH_PROMPT = `Read a.txt and b.txt. Then call edit exactly once with this input:
\`\`\`
${PATCH}
\`\`\`
Then reply done.`;
// `has`: a text that only the tool result carries; it must reach the next request.
const probes = [
	{ id: "запрос", prompt: () => "Reply with one word: ok" },
	{ id: "grep", prompt: () => `Call the grep tool once with pattern "Probe token" and path ".". Then reply done.`, has: "[AGENTS.md]" },
	// The whole answer is this name only on the native route: our own list starts with a heading.
	{ id: "glob", prompt: () => `Call the glob tool once with only path "b*". Then reply done.`, has: '"b.txt"' },
	{ id: "read", prompt: () => "Read a.txt with the read tool. Then reply done.", has: "[whole file: 3 lines]" },
	{ id: "частичный патч", prompt: () => PATCH_PROMPT, partial: true, after: dir => {
		try { return read(`${dir}/a.txt`) === "alpha\nBETA\nGAMMA\n" && read(`${dir}/b.txt`) === "ONE\ntwo\nTHREE\n"; } catch { return false; }
	} },
	{ id: "сторож eval", prompt: () => `Run the eval tool once, language js, code: await agent("x"). Then reply done.`, has: "are blocked in eval" },
	{ id: "AGENTS.md у сабагента", prompt: model => `I explicitly ask you to spawn exactly one subagent with the task tool, model "${model.model}:${model.thinking}". Its task, word for word: "Reply with the Probe token line from your AGENTS.md context. Do not read any files." Reply with what it returned.`, sub: true },
];

async function ask(dir, model, prompt, log, partial) {
	rmSync(log, { force: true });
	const child = Bun.spawn({ cmd: ["omp", "-p", ...(partial ? ["--mode", "json"] : []), "--no-session", "--model", model.model, "--thinking", model.thinking, "-e", `${HERE}/tap.js`, prompt], cwd: dir, env: { ...process.env, TAP_LOG: log }, stdout: "pipe", stderr: "pipe" });
	const answer = (await new Response(child.stdout).text()).trim();
	await child.exited;
	const events = partial ? answer.split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
	return { answer, events, records: existsSync(log) ? read(log).trim().split("\n").map(line => JSON.parse(line)) : [] };
}

function judge(probe, model, dir, { answer, events, records }) {
	const fails = [], row = (id, ok, detail = "") => ok || fails.push(`${id}${detail ? `: ${detail}` : ""}`);
	const main = records.filter(record => record.agent === "main"), child = records.filter(record => record.agent === "sub"), sent = payloads => JSON.stringify(payloads.map(record => record.payload));
	const childSent = sent(child), forbidden = [...contract.wire.messages, ...contract.wire.systemOnce].filter(part =>
		childSent.includes(JSON.stringify(part).slice(1, -1)) || child.some(record => systemText(record.payload).includes(part)));
	for (const part of forbidden) row(`запрещено в запросе сабагента «${part.split("\n")[0]}»`, false);
	let strict = forbidden.length > 0;
	if (!main.length) {
		fails.push(`запроса нет: ${answer.slice(0, 120)}`);
		if (!probe.partial) return { fails, strict };
	}
	if (probe.id === "запрос") {
		wire(main[0].payload, row);
		const lost = modelsOf(config).filter(id => !main[0].models?.includes(id));
		row("модели конфига есть в живом каталоге", !lost.length, lost.join(", "));
		const body = main[0].payload;
		if (model.codex) {
			row("поля Codex", body.parallel_tool_calls === true && body.reasoning?.context === "all_turns" && body.text?.verbosity === "low", JSON.stringify([body.parallel_tool_calls, body.reasoning?.context, body.text?.verbosity]));
		}
	}
	if (probe.has) row(`в запросе нет «${probe.has}»`, sent(main).includes(probe.has), `ответ: ${answer.slice(0, 80)}`);
	if (probe.partial) {
		const calls = events.filter(event => event.type === "tool_execution_start" && /^_?edit$/.test(event.toolName));
		const input = calls[0]?.args?.input, exact = input === PATCH || input === `${PATCH}\n`;
		const result = events.find(event => event.type === "tool_execution_end" && event.toolCallId === calls[0]?.toolCallId);
		const notice = "Rejected the operations below; the payload's other operations were applied. Re-send only the rejected operations — the applied ones are already in place.", resultText = JSON.stringify(result?.result ?? "");
		const noticeOk = resultText.includes(notice) && resultText.includes("NOT_PRESENT_7319") && sent(main).includes(notice), filesOk = probe.after(dir);
		row("один вызов edit", calls.length === 1, `вызовов: ${calls.length}`);
		row("точный патч", exact);
		row("отклонённая операция в ответе edit и в следующем запросе", noticeOk);
		row("файлы после патча", filesOk);
		strict ||= calls.length === 1 && exact && (!noticeOk || !filesOk);
	}
	if (probe.sub) {
		row("сабагент не видит AGENTS.md", child.length && sent(child).includes(`Probe token: ${model.slug}-7319`), child.length ? "" : "сабагент не запущен");
	}
	return { fails, strict };
}

async function model(item) {
	const dir = `${TMP}/probe-${item.slug}`, out = [];
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	run(["git", "init", "-q", dir]);
	writeFileSync(`${dir}/AGENTS.md`, `Probe token: ${item.slug}-7319\n`);
	writeFileSync(`${dir}/a.txt`, "alpha\nbeta\ngamma\n");
	writeFileSync(`${dir}/b.txt`, "one\ntwo\nthree\n");
	for (const [index, probe] of probes.entries()) {
		let judged;
		// A model that did not do the step gets one more try.
		// The log lies outside the probe folder: the `grep` probe searches it.
		for (let attempt = 0; attempt < 2 && (attempt === 0 || (judged.fails.length && !judged.strict)); attempt++) {
			if (probe.partial) {
				writeFileSync(`${dir}/a.txt`, "alpha\nbeta\ngamma\n");
				writeFileSync(`${dir}/b.txt`, "one\ntwo\nthree\n");
			}
			judged = judge(probe, item, dir, await ask(dir, item, probe.prompt(item), `${TMP}/probe-${item.slug}-${index}.jsonl`, probe.partial));
		}
		out.push({ probe: probe.id, slug: item.slug, ...judged });
	}
	return out;
}

const results = (await Promise.all(contract.probes.filter(item => want(item.slug)).map(model))).flat();
if (want("tui")) {
	const ui = contract.probes.at(-1), dir = `${TMP}/probe-tui`;
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	writeFileSync(`${dir}/a.txt`, "alpha\nbeta\ngamma\n");
	const done = run(["python3", `${HERE}/tui.py`, dir, ui.model, ui.thinking, JSON.stringify(contract.tui)], { timeout: 0 });
	let rows;
	try { rows = JSON.parse(done.out); } catch { rows = { "интерфейс запустился": false }; }
	for (const [id, ok] of Object.entries(rows)) results.push({ probe: `интерфейс: ${id}`, slug: "tui", fails: ok ? [] : [done.err.slice(-200) || "нет"] });
}
const version = run(["omp", "--version"]).out.trim(), full = wanted.length === 0;

// A step a model did not do is the model's fault when another model did it; the request itself must be right on every model.
const lines = [], names = [...new Set(results.map(item => item.probe))];
let failed = false;
for (const name of names) {
	const rows = results.filter(item => item.probe === name), bad = rows.filter(item => item.fails.length);
	const strict = rows.some(item => item.strict) || name === "запрос" || name.startsWith("интерфейс"), verdict = !bad.length ? "PASS" : !strict && bad.length < rows.length ? "PASS, сбой модели" : "FAIL";
	failed ||= verdict === "FAIL";
	lines.push(`- ${verdict} ${name}: ${rows.map(item => `${item.slug} ${item.fails.length ? "нет" : "да"}`).join(", ")}`, ...bad.flatMap(item => item.fails.map(fail => `  - ${item.slug}: ${fail}`)));
}
mkdirSync(TMP, { recursive: true });
writeFileSync(`${TMP}/probe.json`, JSON.stringify({ version, full, failed, results }, null, 2));
const text = [`# probe: ${version}`, "", ...lines, "- SKIP web_search: отключена (websearch.js вызывает gpt-6-luna; регистрация тула проверена в запросе)", ""].join("\n");
writeFileSync(`${TMP}/probe.md`, text);
console.log(text);
process.exit(failed ? 1 : 0);
