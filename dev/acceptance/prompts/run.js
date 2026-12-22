// Evals of the harness prompts on a real model: bun dev/acceptance/prompts/run.js [case ids]
// A launch is `omp -p` with the harness of this checkout in its own HOME and agent directory, over a sandbox repository.
import { existsSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { json, read, run, stage } from "../../agents/omp-upgrade/scripts/lib.js";
import { content, cutsRun, judge, report } from "./grade.js";

const HERE = dirname(new URL(import.meta.url).pathname), REPO = resolve(HERE, "../../..");

// ---- the sandbox launch ----

/** `omp -p` over a fresh sandbox repository in `dir`; the launches of one run share the HOME next to it. */
async function launch(dir, test, files, model, env) {
	const work = `${dir}/work`, agent = `${dir}/agent`, home = `${dirname(dir)}/home`;
	mkdirSync(home, { recursive: true });
	stage(REPO, agent);
	const put = list => {
		for (const [path, file] of Object.entries(list)) {
			mkdirSync(dirname(`${work}/${path}`), { recursive: true });
			writeFileSync(`${work}/${path}`, content(file));
		}
	};
	const git = (...args) => run(["git", "-C", work, ...args]).out;
	put({ ...files, ...test.files });
	for (const args of [["init", "-qb", "main"], ["config", "user.name", "eval"], ["config", "user.email", "eval@local"], ["add", "-A"], ["commit", "-qm", "init"], ["tag", "init"]]) git(...args);
	// Somebody else's edit of the case, left uncommitted.
	put(test.dirty ?? {});
	// Only these variables reach the model: nothing of the owner's session or settings.
	const child = Bun.spawn(["omp", "-p", "--mode", "json", "--model", model, "-e", `${HERE}/stub.js`, ...test.say], {
		cwd: work, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH, HOME: home, PI_CODING_AGENT_DIR: agent, LANG: "en_US.UTF-8", ...env },
	});
	const errors = new Response(child.stderr).text(), decoder = new TextDecoder();
	let out = "", rest = "", cut = false;
	for await (const chunk of child.stdout) {
		if (cut) continue;
		const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
		rest = lines.pop();
		for (const line of lines) {
			out += `${line}\n`;
			// This launch has shown what it was for: stop our own child.
			if (line.startsWith("{") && cutsRun(test.check, JSON.parse(line))) {
				cut = true;
				child.kill("SIGTERM");
				break;
			}
		}
	}
	const [err, code] = await Promise.all([errors, child.exited]);
	writeFileSync(`${dir}/events.jsonl`, out);
	git("add", "-A");
	const names = (...args) => git(...args).split("\n").filter(Boolean);
	const tree = Object.fromEntries(names("diff", "--cached", "--name-only", "--no-renames", "init").map(path => {
		const diff = git("diff", "--cached", "--no-ext-diff", "--no-color", "-U0", "init", "--", path).split("\n");
		const hunks = diff.slice(diff.findIndex(line => line.startsWith("@@")));
		const side = sign => hunks.filter(line => line.startsWith(sign)).map(line => line.slice(1));
		return [path, { added: side("+"), removed: side("-"), text: existsSync(`${work}/${path}`) ? read(`${work}/${path}`) : "" }];
	}));
	return { out, err, code, cut, tree, commits: Number(git("rev-list", "--count", "init..HEAD")), committed: names("diff", "--name-only", "init", "HEAD") };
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

// ---- the run ----

/** The results of the jobs in their order, no more than `size` of them at once. */
async function pool(size, jobs) {
	const rows = [], queue = jobs.entries();
	await Promise.all(Array.from({ length: size }, async () => {
		for (const [at, job] of queue) rows[at] = await job();
	}));
	return rows;
}

if (import.meta.main) {
	const spec = json(`${HERE}/evals.json`), ids = process.argv.slice(2).map(Number);
	const cases = spec.cases.filter(test => !ids.length || ids.includes(test.id));
	const root = mkdtempSync("/tmp/omp-prompt-evals-"), started = Date.now();
	let model, rows;
	await withBroker(root, async env => {
		// One model for the whole run: the next one only when the provider answered no launch.
		for (model of spec.models) {
			rows = await pool(spec.parallel, cases.flatMap(test => Array.from({ length: spec.repeats }, () => async () => {
				const dir = mkdtempSync(`${root}/${test.id}-`);
				return { ...judge(test, await launch(dir, test, spec.files, model, env)), dir };
			})));
			if (rows.some(row => row.status !== "ERROR")) break;
		}
	});
	// The sandbox HOME holds the unpacked natives of OMP, some 160 MB; sessions and events stay.
	rmSync(`${root}/home`, { recursive: true, force: true });
	writeFileSync(`${root}/results.json`, JSON.stringify(rows, null, 1));
	console.log(`${report(model, rows, cases)}\nВремя: ${Math.round((Date.now() - started) / 1000)} с. Логи: ${root}`);
	process.exitCode = rows.every(row => row.status === "PASS") ? 0 : 1;
}
