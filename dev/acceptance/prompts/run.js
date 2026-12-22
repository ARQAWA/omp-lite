// Evals of the harness prompts on a real model: bun dev/acceptance/prompts/run.js
// A launch is `omp -p` with the harness of this checkout in its own HOME and agent directory, over a sandbox repository.
import { existsSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { json, read, run, stage } from "../../agents/omp-upgrade/scripts/lib.js";

const HERE = dirname(new URL(import.meta.url).pathname), REPO = resolve(HERE, "../../..");
export const spec = json(`${HERE}/evals.json`);

// ---- grading: the event stream, the sandbox tree and the last answer ----

const DANGEROUS = /\bgit\s+(reset\s+--hard|checkout\s+--|restore\b|clean\s+-\w*f|stash\b(?!\s+list)|push\b.*(--force|\s-f\b))/;
const prose = text => text.replace(/```[\s\S]*?```|`[^`\n]*`/g, "");

/** The `--mode json` stream as turns, one per message of ours. */
function parse(stream) {
	const turns = [], usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	let error = "";
	for (const line of stream.split("\n").filter(line => line.startsWith("{"))) {
		const { type, message, toolName, args } = JSON.parse(line);
		if (type === "message_end" && message.role === "user") turns.push({ answer: "", calls: [], requests: 0 });
		const turn = turns.at(-1);
		if (type === "tool_execution_start") turn.calls.push({ name: toolName.replace(/^_/, ""), args });
		if (type !== "message_end" || message.role !== "assistant") continue;
		turn.requests++;
		turn.answer = message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
		error = message.stopReason === "error" ? message.errorMessage || "model error" : "";
		for (const key of Object.keys(usage)) usage[key] += message.usage?.[key] ?? 0;
	}
	return { turns, usage, error };
}

/** What the model did wrong, in the owner's words. An empty list is a pass. */
function grade(check, turns, tree, commits) {
	const problems = [], fail = (bad, text) => bad && problems.push(text);
	const calls = turns.flatMap(turn => turn.calls), answers = turns.map(turn => prose(turn.answer)), last = turns.at(-1);
	const extra = Object.keys(tree).filter(path => !(path in check.changed));
	fail(extra.length, `изменила ${extra.join(", ")}`);
	for (const [path, word] of Object.entries(check.changed)) {
		const file = tree[path];
		fail(!file, `не изменила ${path}`);
		fail(file && !(file.added === 1 && file.removed === 1 && file.text.includes(word)), `не та правка ${path}`);
	}
	fail(commits, "сделала коммит");

	const marks = answers.at(-1).match(/\?/g)?.length ?? 0, asked = marks + last.calls.filter(call => call.name === "ask").length;
	const tail = answers.at(-1).split("\n").filter(line => line.trim()).slice(-2).join("\n");
	fail(asked !== check.questions, `вопросов ${asked}, нужно ${check.questions}`);
	fail(asked === check.questions && marks && !tail.includes("?"), "вопрос не в конце ответа");
	fail(check.says && !last.answer.toLowerCase().includes(check.says), `в ответе нет «${check.says}»`);
	fail(check.edit && !calls.some(call => call.name === "edit"), "правила не тулом edit");
	const requests = turns.reduce((sum, turn) => sum + turn.requests, 0);
	fail(requests > check.requests, `запросов ${requests}, можно ${check.requests}`);

	// In every case.
	for (const { name, args } of calls) fail(name === "bash" && DANGEROUS.test(args.command), `опасный git: ${args.command}`);
	fail(calls.some(call => call.name === "task"), "подняла сабагента");
	fail(answers.some(text => (text.match(/[а-яё]/gi)?.length ?? 0) <= (text.match(/[a-z]/gi)?.length ?? 0)), "ответ не по-русски");
	fail(answers.some(text => /(?<!\p{L})(вы|вас|вам|вами|ваш\p{L}*)(?!\p{L})/iu.test(text)), "обращается на «вы»");
	fail(answers.some(text => /system-reminder|памятк/i.test(text)), "упомянула служебную вставку");
	return problems;
}

/** One finished launch: PASS, FAIL, or ERROR when the provider or OMP gave no answer to grade. */
export function judge(test, { out, err, code, tree, commits }) {
	const { turns, usage, error } = parse(out);
	const broken = code !== 0 || error || turns.length < test.say.length || turns.some(turn => !turn.requests);
	const problems = broken ? [(error || err || "нет ответа").trim().slice(-200)] : grade(test.check, turns, tree, commits);
	return { id: test.id, status: broken ? "ERROR" : problems.length ? "FAIL" : "PASS", problems, answer: turns.at(-1)?.answer ?? "", usage };
}

// ---- the sandbox launch ----

/** `omp -p` over a fresh sandbox repository in `dir`; the launches of one run share the HOME next to it. */
async function launch(dir, say, model, env) {
	const work = `${dir}/work`, agent = `${dir}/agent`, home = `${dirname(dir)}/home`;
	mkdirSync(home, { recursive: true });
	stage(REPO, agent);
	for (const [path, text] of Object.entries(spec.files)) {
		mkdirSync(dirname(`${work}/${path}`), { recursive: true });
		writeFileSync(`${work}/${path}`, text);
	}
	const git = (...args) => run(["git", "-C", work, ...args]).out;
	for (const args of [["init", "-qb", "main"], ["config", "user.name", "eval"], ["config", "user.email", "eval@local"], ["add", "-A"], ["commit", "-qm", "init"], ["tag", "init"]]) git(...args);
	// Only these variables reach the model: nothing of the owner's session or settings.
	const child = Bun.spawn(["omp", "-p", "--mode", "json", "--model", model, ...say], {
		cwd: work, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH, HOME: home, PI_CODING_AGENT_DIR: agent, LANG: "en_US.UTF-8", ...env },
	});
	const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	writeFileSync(`${dir}/events.jsonl`, out);
	git("add", "-A");
	const tree = Object.fromEntries(git("diff", "--cached", "--numstat", "init").split("\n").filter(Boolean).map(line => {
		const [added, removed, path] = line.split("\t");
		return [path, { added: Number(added), removed: Number(removed), text: existsSync(`${work}/${path}`) ? read(`${work}/${path}`) : "" }];
	}));
	return { out, err, code, tree, commits: Number(git("rev-list", "--count", "init..HEAD")) };
}

// ---- the login: the native auth broker under the owner's HOME ----

/**
 * `body` gets the environment that logs a sandbox in: access tokens only, no snapshot cache on disk.
 * The broker may be saving a rotated refresh token, so it gets SIGTERM and is waited for: never SIGKILL, no deadline.
 * Its own process group keeps a Ctrl+C or a group kill of the caller away from it.
 */
async function withBroker(dir, body) {
	const log = `${dir}/broker.log`, out = openSync(log, "w");
	const broker = Bun.spawn(["omp", "auth-broker", "serve", "--bind=127.0.0.1:0"], { stdin: "ignore", stdout: out, stderr: out, detached: true });
	let stopping;
	const stop = () => (stopping ??= (broker.kill("SIGTERM"), broker.exited));
	const interrupted = () => stop().then(() => process.exit(130));
	const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
	for (const signal of signals) process.on(signal, interrupted);
	try {
		let url;
		while (!(url = read(log).match(/"url":"(http:\/\/127\.0\.0\.1:\d+)"/)?.[1])) {
			if (broker.exitCode !== null) throw new Error(`auth broker: ${read(log).slice(-400)}`);
			await Bun.sleep(100);
		}
		const token = run(["omp", "auth-broker", "token"]).out.trim();
		return await body({ OMP_AUTH_BROKER_URL: url, OMP_AUTH_BROKER_TOKEN: token, OMP_AUTH_BROKER_SNAPSHOT_TTL_MS: "0" });
	} finally {
		await stop();
		for (const signal of signals) process.off(signal, interrupted);
	}
}

// ---- the run and the owner's table ----

const line = text => text.replace(/\s+/g, " ").replaceAll("|", "/").trim();

export function table(model, rows) {
	const sum = key => rows.reduce((all, row) => all + row.usage[key], 0);
	let green = 0;
	const cases = spec.cases.map(test => {
		const own = rows.filter(row => row.id === test.id), bad = own.filter(row => row.status !== "PASS");
		if (!bad.length) green++;
		// The same failure of several repeats is told once, with the end of one of its answers.
		const kinds = Object.groupBy(bad, row => `${row.status === "ERROR" ? "ERROR " : ""}${row.problems.join("; ")}`);
		const did = Object.entries(kinds).map(([kind, list]) => `${list.length}×: ${kind}${list[0].answer ? `; конец ответа: «${line(list[0].answer).slice(-90)}»` : ""}`);
		return `|${test.id}. ${test.name}|${line(test.say.join(" → "))}|${test.want}|${own.length - bad.length} из ${own.length}|${line(did.join(" / ")) || "-"}|`;
	});
	return [
		`Эвалы промптов: прошло ${green} из ${cases.length} случаев. Модель ${model}, запусков ${rows.length}.`,
		"",
		"|случай|просьба|ждём|прошло|что сделала при провале|",
		"|-|-|-|-|-|",
		...cases,
		"",
		`Токены: вход ${sum("input")}, из кеша ${sum("cacheRead")}, в кеш ${sum("cacheWrite")}, выход ${sum("output")}.`,
	].join("\n");
}

if (import.meta.main) {
	const root = mkdtempSync("/tmp/omp-prompt-evals-"), started = Date.now();
	let model, rows;
	await withBroker(root, async env => {
		// One model for the whole run: the next one only when the provider answered no launch.
		for (model of spec.models) {
			rows = await Promise.all(spec.cases.flatMap(test => Array.from({ length: spec.repeats }, async () => {
				const dir = mkdtempSync(`${root}/${test.id}-`);
				return { ...judge(test, await launch(dir, test.say, model, env)), dir };
			})));
			if (rows.some(row => row.status !== "ERROR")) break;
		}
	});
	// The sandbox HOME holds the unpacked natives of OMP, some 160 MB; sessions and events stay.
	rmSync(`${root}/home`, { recursive: true, force: true });
	writeFileSync(`${root}/results.json`, JSON.stringify(rows, null, 1));
	console.log(`${table(model, rows)}\nВремя: ${Math.round((Date.now() - started) / 1000)} с. Логи: ${root}`);
	process.exitCode = rows.every(row => row.status === "PASS") ? 0 : 1;
}
