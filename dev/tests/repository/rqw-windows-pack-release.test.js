import { expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../../scripts/rqw-windows-pack/build/index.js";
import { release } from "../../scripts/rqw-windows-pack/release/index.js";

const git = (cwd, ...args) => run("git", args, { cwd }).trim();
const write = (file, data) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, data);
};
const commit = (root, file, data) => {
	write(join(root, file), data);
	git(root, "add", "-A");
	git(root, "commit", "-qm", file);
};
const entries = origin => git(origin, "show", "main:dev/DECISIONS.md").split("— выпуск ARQAWA OMPCLI 0.0.2\n").length - 1;

// A real checkout with a local bare origin. The publisher API, `vsce`, the builder, the tests, the token and the clock are replaced.
function setup() {
	const root = mkdtempSync(join(tmpdir(), "rqw-release-"));
	const origin = join(mkdtempSync(join(tmpdir(), "rqw-release-origin-")), "omp.git");
	git(root, "init", "-q", "-b", "main");
	for (const [key, value] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) git(root, "config", key, value);
	write(join(root, ".gitignore"), "dist/\n");
	write(join(root, "INSTALL.md"), "omp/9.0.1\n");
	write(join(root, "dev/DECISIONS.md"), "## D-7 — выпуск ARQAWA OMPCLI 0.0.1\n\n## D-9 — другое\n");
	write(join(root, "install.manifest.json"), JSON.stringify({ vscode: { files: [{ from: "src/runtime.json", to: "runtime.json" }] } }));
	write(join(root, "src/runtime.json"), JSON.stringify({ version: "9.0.1", assets: { omp: { size: 3, sha256: "abc" } } }));
	commit(root, "src/modules/rqw-windows-pack/vscode/package.json", JSON.stringify({ version: "0.0.2" }));
	git(root, "clone", "-q", "--bare", root, origin);
	git(root, "remote", "add", "origin", origin);

	const market = {}, log = { uploads: 0, tests: 0 }, on = {};
	let clock = 0;
	const world = {
		root,
		now: () => clock,
		sleep: async ms => { clock += ms; },
		request: async () => Response.json({ versions: Object.entries(market).map(([version, row]) => ({ version, targetPlatform: "win32-x64", ...row })) }),
		run(file, args, options) {
			if (file === "git" || file === "diff") return run(file, args, options);
			if (file === "bash" && args[2].endsWith("mp_token.py")) return on.token?.() ?? "secret\n";
			if (file === "bash") {
				log.tests++;
				on.tests?.();
				return "5 pass\n";
			}
			if (file === process.execPath) write(join(root, "dist/ompcli/payload/.revision"), git(root, "rev-parse", "HEAD") + "\n");
			else if (file === "unzip") cpSync(join(root, "dist/ompcli"), join(args[3], "extension"), { recursive: true });
			else if (args[2] === "package") write(args.at(-1), "vsix");
			else {
				if (market["0.0.2"]) throw new Error("arqawa.ompcli (win32-x64) v0.0.2 already exists.");
				log.uploads++;
				market["0.0.2"] = { flags: "validated" };
				on.upload?.();
			}
			return "";
		},
	};
	return { root, origin, market, log, on, world, clock: () => clock, start: () => release("«выпускай»", world) };
}

test("one call publishes the tested revision, records it once, pushes and removes dist", async () => {
	const { root, origin, log, start } = setup();
	const tested = git(root, "rev-parse", "HEAD");
	await start();
	const decisions = git(origin, "show", "main:dev/DECISIONS.md");
	for (const part of ["## D-10 — выпуск ARQAWA OMPCLI 0.0.2", "с решениями по D-9.", "**Основание:** «выпускай»", tested, "`bun test dev/tests`: 5 pass", "\"flags\":\"validated\""]) expect(decisions).toContain(part);
	expect([log.uploads, existsSync(join(root, "dist")), git(root, "status", "--porcelain")]).toEqual([1, false, ""]);
	await start();
	expect([log.uploads, log.tests, entries(origin)]).toEqual([1, 1, 1]);
});

test("a commit between the tests and the build stops before the upload", async () => {
	const { root, log, on, start } = setup();
	on.tests = () => commit(root, "other.js", "1");
	await expect(start()).rejects.toThrow("main moved");
	expect([log.uploads, existsSync(join(root, "dist/release.json"))]).toEqual([0, false]);
});

test("a start that died after the upload goes on without a second upload", async () => {
	const { origin, log, on, start } = setup();
	on.upload = () => { throw new Error("killed"); };
	await expect(start()).rejects.toThrow("killed");
	delete on.upload;
	await start();
	expect([log.uploads, log.tests, entries(origin)]).toEqual([1, 1, 1]);
});

test("a version somebody else uploaded is not recorded", async () => {
	const { root, origin, market, start } = setup();
	market["0.0.2"] = { flags: "validated" };
	await expect(start()).rejects.toThrow("from another upload");
	expect([existsSync(join(root, "dist/release.json")), entries(origin)]).toEqual([false, 0]);
});

test("a commit of another process in main is never pushed by the release", async () => {
	const { root, origin, on, log, start } = setup();
	on.upload = () => commit(root, "other.js", "1");
	await expect(start()).rejects.toThrow("main is not equal to origin/main");
	expect([git(origin, "ls-tree", "--name-only", "main", "other.js"), entries(origin)]).toEqual(["", 0]);
	git(root, "push", "-q", "origin", "main");
	await start();
	expect([log.uploads, entries(origin)]).toEqual([1, 1]);
});

test("an expired login while waiting is not a verdict", async () => {
	const { log, on, clock, start } = setup();
	let failures = 3;
	on.token = () => {
		if (log.uploads && failures-- > 0) throw new Error("no token: run az login");
	};
	await start();
	expect(clock()).toBe(3 * 60_000);
});

test("a hung validation stops after 4 hours, keeps dist and waits again on the next start", async () => {
	const { root, market, log, on, clock, start } = setup();
	on.upload = () => { market["0.0.2"] = { flags: "none" }; };
	await expect(start()).rejects.toThrow("no verdict on 0.0.2 in 4 hours (last answer: none)");
	expect([clock(), existsSync(join(root, "dist/release.json"))]).toEqual([4 * 60 * 60_000, true]);
	market["0.0.2"].validationResultMessage = "suspicious file";
	await expect(start()).rejects.toThrow("Marketplace rejected 0.0.2: suspicious file");
	market["0.0.2"] = { flags: "validated" };
	await start();
	expect(log.uploads).toBe(1);
});

test("a failed push is repeated without a second entry", async () => {
	const { origin, log, start } = setup();
	const hook = join(origin, "hooks/pre-receive");
	write(hook, "#!/bin/sh\nexit 1\n");
	chmodSync(hook, 0o755);
	await expect(start()).rejects.toThrow("git push");
	rmSync(hook);
	await start();
	expect([log.uploads, entries(origin)]).toEqual([1, 1]);
});

test("another branch or a pin of another OMP stops before the tests", async () => {
	const { root, log, start } = setup();
	git(root, "checkout", "-q", "-b", "other");
	await expect(start()).rejects.toThrow("release only from main");
	git(root, "checkout", "-q", "main");
	commit(root, "INSTALL.md", "omp/9.0.2\n");
	git(root, "push", "-q", "origin", "main");
	await expect(start()).rejects.toThrow("runtime.json pins omp 9.0.1, the harness is 9.0.2");
	expect([log.tests, log.uploads]).toEqual([0, 0]);
});
