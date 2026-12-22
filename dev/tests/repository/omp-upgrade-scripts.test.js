import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installRuntime } from "../../agents/omp-upgrade/scripts/install.js";
import { checkArtifacts } from "../../agents/omp-upgrade/scripts/check.js";
import { roleDrift } from "../../agents/omp-upgrade/scripts/verify.js";
import { buildBlindCatalog, collectNeighbors, parseTraceEvents, resolveRunnerChain, runWorker, RUNNERS, selectBaselineCase, stageEvalSkills } from "../../acceptance/skills/run.js";

const rd = (d, f) => readFileSync(join(d, f), "utf8"), rj = (d, f) => JSON.parse(rd(d, f));
const rm = (d, f = "") => rmSync(join(d, f), { recursive: true, force: true });
const vs = "src/modules/rqw-windows-pack/vscode", pin = `${vs}/runtime.json`, pkg = `${vs}/package.json`;
const run = (cmd, cwd, env) => Bun.spawnSync({ cmd, cwd, env: { ...process.env, ...env } });
const git = (d, ...a) => run(["git", "-C", d, ...a]);
const put = (d, fs) => Object.entries(fs).forEach(([f, s]) => (mkdirSync(join(d, f, ".."), { recursive: true }), writeFileSync(join(d, f), typeof s === "string" ? s : JSON.stringify(s, null, 2))));
const commit = (wt, fs, msg = "up") => (put(wt, fs), git(wt, "add", "."), git(wt, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", msg));
const mkRepo = (wt, fs) => (run(["git", "init", "-q", "-b", "main", wt]), commit(wt, fs, "init"));
const root = mkdtempSync(join(tmpdir(), "omp-up-"));
afterAll(() => rm(root));

describe("omp-upgrade scripts", () => {
	test("install.js", () => {
		const r = join(root, "1r"), h = join(root, "1h");
		put(h, { "ext/old": "old", "skills/gone/SKILL.md": "gone", "extensions/cursor-tools/x": "legacy", "c.yaml": "personalKey: k\nmodelRoles:\n default: g/n\n" });
		put(r, { "install.manifest.json": { version: 1, configFallback: "c.yaml", files: [{ from: "a.js", to: "a.js" }], remove: ["ext/old", "skills/gone/SKILL.md"], config: [{ from: "c.yml" }] }, "a.js": "1\n", "c.yml": "modelRoles:\n default: a/s\n web: o/l\n" });
		const res = installRuntime({ repo: r, home: h }), cfg = Bun.YAML.parse(rd(h, "c.yaml"));
		expect([res.removed, res.configPath, existsSync(join(h, "config.bak")), existsSync(join(h, "skills/gone")), !rd(h, "c.yaml").trimStart().startsWith("{"), cfg.personalKey, cfg.modelRoles.default, cfg.modelRoles.web, installRuntime({ repo: r, home: h }).backedUp]).toEqual([["ext/old", "skills/gone/SKILL.md", "extensions/cursor-tools"], join(h, "c.yaml"), true, false, true, "k", "g/n", "o/l", false]);
	});
	test("verify roleDrift, omp-upgrade evals schema, and skill eval runner helpers", () => {
		expect(roleDrift({ default: "a/s", web: "o/l" }, { default: "g/n", web: "o/l" })).toBe(false);
		expect(roleDrift({ default: "a/s", web: "o/l" }, { default: "g/n", web: "other" })).toBe(true);
		const ev = rj(join(import.meta.dir, "../.."), "agents/omp-upgrade/evals/evals.json");
		expect([ev.skill_name, ev.evals.length >= 3, ev.evals.every(i => typeof i.id === "string" && typeof i.should_trigger === "boolean" && Array.isArray(i.files) && i.assertions.length >= 2 && i.assertions.length <= 4)]).toEqual(["omp-upgrade", true, true]);
		const chain = resolveRunnerChain("", bin => bin === "omp").map(r => r.id);
		expect(chain).toEqual(["terra", "sonnet"]);
		const agyTrace = parseTraceEvents([
			JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "TRIGGER: lp" } }),
			JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "lan\n" } }),
			JSON.stringify({ event: "step_update", step_update: { step_type: "tool", state: "ACTIVE", tool_name: "view_file", tool_info: { parameters: { AbsolutePath: "/tmp/cat/lplan/SKILL.md" } } } }),
			JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "ok" } }),
		].join("\n"), "agy");
		expect([agyTrace.trigger, agyTrace.readBeforeTrigger, agyTrace.tools.length]).toEqual(["lplan", false, 1]);
		const ompTrace = parseTraceEvents([
			JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "TRIGGER: lplan" }] } }),
			JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "done" }] } }),
		].join("\n"), "omp");
		expect(ompTrace.trigger).toBe("lplan");
		const agyNoNl = parseTraceEvents([
			JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "TRIGGER: lplan" } }),
			JSON.stringify({ event: "step_update", step_update: { step_type: "tool", state: "ACTIVE", tool_name: "read_file", tool_info: { parameters: { Path: "/tmp/x/SKILL.md" } } } }),
			JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "done" } }),
		].join("\n"), "agy");
		expect([agyNoNl.trigger, agyNoNl.readBeforeTrigger]).toEqual(["lplan", false]);
		expect(selectBaselineCase(ev.evals)?.should_trigger).toBe(true);
		expect(buildBlindCatalog({ name: "lplan" }, [{ name: "a" }, { name: "h", hide: true }], () => 0).map(x => x.name)).toEqual(["a", "lplan"]);
	});
	test("skills/run.js isolates target from home copies and stages hidden skills for new and old_skill", () => {
		const repo = join(root, "4r"), home = join(root, "4h"), stage = join(root, "4s");
		const md = (name, body, hide) => `---\nname: ${name}\ndescription: ${name} desc\n${hide ? "hide: true\n" : ""}---\n${body}\n`;
		mkRepo(repo, {
			"src/modules/m/skills/blindreview/SKILL.md": md("blindreview", "OLD Read `skill://rqw-gate/SKILL.md` and `skill://new-gate/SKILL.md`."),
			"src/modules/m/skills/rqw-gate/SKILL.md": md("rqw-gate", "OLD_GATE", true),
			"src/modules/m/skills/n1/SKILL.md": md("n1", "N1"),
			"src/modules/m/skills/n2/SKILL.md": md("n2", "N2"),
		});
		put(repo, {
			"src/modules/m/skills/blindreview/SKILL.md": md("blindreview", "NEW Read `skill://rqw-gate/SKILL.md` and `skill://new-gate/SKILL.md`."),
			"src/modules/m/skills/rqw-gate/SKILL.md": md("rqw-gate", "NEW_GATE", true),
			"src/modules/m/skills/new-gate/SKILL.md": md("new-gate", "UNCOMMITTED_GATE", true),
		});
		put(home, {
			"blindreview/SKILL.md": md("blindreview", "STALE_INSTALLED"),
			"h1/SKILL.md": md("h1", "H1"),
			"h2/SKILL.md": md("h2", "H2"),
			"h3/SKILL.md": md("h3", "H3"),
			"h-hidden/SKILL.md": md("h-hidden", "HOME_HIDDEN", true),
		});
		const target = join(repo, "src/modules/m/skills/blindreview/SKILL.md");
		const found = collectNeighbors(repo, target, "blindreview", home);
		expect(found.map(x => x.name).sort()).toEqual(["h1", "h2", "h3", "n1", "n2", "new-gate", "rqw-gate"]);
		const { targetEntry, neighbors, oldSkillPath } = stageEvalSkills(repo, target, stage, home);
		const newText = readFileSync(targetEntry.path, "utf8"), oldText = readFileSync(oldSkillPath, "utf8");
		expect(newText).toContain("NEW Read");
		expect(newText).not.toContain("STALE_INSTALLED");
		expect(newText).toContain(join(stage, "cat/rqw-gate/SKILL.md"));
		expect(newText).toContain(join(stage, "cat/new-gate/SKILL.md"));
		expect(readFileSync(join(stage, "cat/rqw-gate/SKILL.md"), "utf8")).toContain("NEW_GATE");
		expect(oldText).toContain("OLD Read");
		expect(oldText).toContain(join(stage, "old/rqw-gate/SKILL.md"));
		expect(oldText).toContain(join(stage, "cat/new-gate/SKILL.md"));
		expect(readFileSync(join(stage, "old/rqw-gate/SKILL.md"), "utf8")).toContain("OLD_GATE");
		expect(buildBlindCatalog(targetEntry, neighbors, () => 0).some(x => x.hide)).toBe(false);
	});
	test("check.js", () => {
		const wt = join(root, "2w"), up = join(root, "2u"), chk = () => checkArtifacts({ repo: wt, up });
		const ok = () => expect(chk().every(r => r.ok)).toBe(true);
		const bad = () => Object.fromEntries(chk().filter(r => !r.ok).map(r => [r.id, r.detail]));
		const scan = (broken = [], regress = []) => ({ old: "9.0.1", neu: "9.0.2", broken, regress });
		const ver = (code = 0, rows = [], passed = 1) => ({ code, passed, total: 1, rows });
		const step = (v, r, extra = {}) => put(up, { "PLAN.md": `${v}\n\n|id|d|c|f|\n|--|--|--|--|\n${r}\n`, ...extra });
		const rows = "|m1|f|R1|a.js|\n|d1|d|R2|a.js|";
		mkRepo(wt, { "INSTALL.md": "omp/9.0.1\n", "a.js": "v1\n", "dev/DECISIONS.md": "## D-1\n" });
		git(wt, "checkout", "-qb", "b");
		commit(wt, { "INSTALL.md": "omp/9.0.2\n", "a.js": "v2\n", "dev/DECISIONS.md": "## D-2 9.0.2\n1 из 1\n" });
		step("vsix: no (ok)", rows, { "scan.json": scan(["m1"], ["d1"]), "ROADMAP.md": "d1\nf1\n", "verify.json": ver() });
		ok();
		put(up, { "verify-runtime.json": ver(), "probe.json": { full: true, failed: false } });
		ok();
		step("vsix: yes", rows);
		expect(bad().vsixFiles).toContain("runtime.json");
		commit(wt, { "b.js": "x\n", [pin]: "{}\n" }, "extra");
		mkdirSync(join(wt, "dist"));
		rm(up, "verify-runtime.json");
		step("vsix: no (ok)", `|o|f|R1|a.js, ${pin}|`, { "verify.json": ver(1, [{ id: "f1", ok: false }], 0), "probe.json": { full: false, failed: false } });
		const f = bad();
		expect([f.scan, f.diff, f.verify, "dist wt" in f, "runtime" in f, "probe" in f]).toEqual(["m1; d1", `b.js, ${pin}`, "f1", true, true, true]);
		rm(wt, "dist");
		rm(up, "probe.json");
		git(wt, "checkout", "-q", "main");
		git(wt, "merge", "--ff-only", "-q", "b");
		step("vsix: yes", "|o|f|R1|a.js|", { "scan.json": scan(), "verify.json": ver() });
		ok();
	});
	test("check.js: a row id with a pipe is escaped in the plan", () => {
		const wt = join(root, "5w"), up = join(root, "5u");
		mkRepo(wt, { "a.js": "1\n" });
		put(up, { "scan.json": { old: "9.0.1", neu: "9.0.2", broken: ["a|b"] }, "PLAN.md": "vsix: no\n\n|id|d|c|f|\n|--|--|--|--|\n|a\\|b|d|R1|a.js|\n" });
		expect(checkArtifacts({ repo: wt, up }).find(r => r.id === "scan").ok).toBe(true);
	});
	test("bump.js", () => {
		const wt = join(root, "3w"), up = join(root, "3u"), sc = join(import.meta.dir, "../../agents/omp-upgrade/scripts/bump.js");
		const b = (...a) => run(["bun", sc, ...a, "--repo", wt], wt, { OMP_UP: up }).exitCode;
		mkRepo(wt, { "INSTALL.md": "omp/9.0.1\n", [pin]: { version: "9.0.1", assets: { omp: { url: "u", sha256: "old", size: 1, file: "omp.exe" } } }, [pkg]: { version: "0.0.32" } });
		put(up, { "release-9.0.3.json": { assets: [{ name: "omp-windows-x64.exe", browser_download_url: "n", size: 2, digest: "sha256:newsha" }] } });
		expect([b("9.0.1", "9.0.2"), rd(wt, "INSTALL.md"), rj(wt, pin).version, rj(wt, pkg).version]).toEqual([0, "omp/9.0.2\n", "9.0.1", "0.0.32"]);
		expect([b("--vsix", "9.0.2", "9.0.3"), rd(wt, "INSTALL.md"), rj(wt, pin).assets.omp.sha256, rj(wt, pkg).version]).toEqual([0, "omp/9.0.3\n", "newsha", "0.0.33"]);
	});
	test("skills/run.js runWorker runs agy and omp without deadlines and clears 3m ticker", async () => {
		let tid = 0;
		const spawn = spyOn(Bun, "spawn").mockImplementation(() => ({ pid: 101, stdout: "", stderr: "", exited: Promise.resolve(0) }));
		const set = spyOn(globalThis, "setInterval").mockImplementation(() => ++tid);
		const clear = spyOn(globalThis, "clearInterval").mockImplementation(() => {});
		const err = spyOn(console, "error").mockImplementation(() => {});
		try {
			for (const r of RUNNERS.slice(0, 2)) {
				const result = runWorker(r, "p", "/tmp", `c-${r.id}`);
				set.mock.calls.at(-1)[0]();
				await result;
			}
			const cmds = spawn.mock.calls.map(([o]) => o.cmd);
			expect(cmds.map(c => c[0])).toEqual(["agy", "omp"]);
			expect(cmds[0]).not.toContain("--print-timeout");
			expect(spawn.mock.calls.every(([o]) => !("timeout" in o))).toBe(true);
			expect(set.mock.calls.map(c => c[1])).toEqual([180_000, 180_000]);
			expect(err.mock.calls.flat()).toEqual(["[skill-eval] running case=c-agy pid=101", "[skill-eval] running case=c-terra pid=101"]);
			expect(clear.mock.calls.flat()).toEqual([1, 2]);
		} finally {
			[spawn, set, clear, err].forEach(s => s.mockRestore());
		}
	});
});
