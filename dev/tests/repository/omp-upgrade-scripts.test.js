import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installRuntime } from "../../agents/omp-upgrade/scripts/install.js";
import { checkArtifacts } from "../../agents/omp-upgrade/scripts/check.js";
import { roleDrift, runtimeDrift } from "../../agents/omp-upgrade/scripts/verify.js";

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
	test("verify roleDrift", () => {
		expect(roleDrift({ default: "a/s", web: "o/l" }, { default: "g/n", web: "o/l" })).toBe(false);
		expect(roleDrift({ default: "a/s", web: "o/l" }, { default: "g/n", web: "other" })).toBe(true);
	});
	test("verify runtimeDrift skips the personal keys of the machine", () => {
		const list = { "a.b": { value: 1 }, personal: { value: [] } }, live = b => ({ "a.b": { value: b }, personal: { value: ["mine"] } });
		expect([runtimeDrift({ a: { b: 1 } }, list, live(1)), runtimeDrift({ a: { b: 1 } }, list, live(2))]).toEqual([[], ["a.b"]]);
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
	test("anchorChanges: a long, a vanished, a removed and a moved anchor, with what is not shown", () => {
		const src = join(root, "6s"), file = marks => Array.from({ length: 200 }, (_, i) => marks[i + 1] ?? `line ${i + 1}`).join("\n");
		mkRepo(src, { "long.ts": file({ 50: "START", 150: "END" }), "gone.ts": file({ 1: "GONE" }), "removed.ts": "REMOVED\n", "old.ts": file({ 9: "MOVED" }) });
		git(src, "tag", "v1.0.0");
		["removed.ts", "old.ts"].forEach(path => rm(src, path));
		commit(src, { "long.ts": file({ 50: "START", 100: "middle", 150: "END", 195: "far" }), "gone.ts": file({ 1: "renamed", 150: "far" }), "new.ts": file({ 9: "MOVED", 12: "near" }) });
		git(src, "tag", "v1.0.1");
		const entries = [["long.ts", "START[\\s\\S]*END"], ["gone.ts", "GONE"], ["removed.ts", "REMOVED"], ["old.ts", "MOVED"]].map(([path, has]) => ({ use: path, path, has }));
		const lib = join(import.meta.dir, "../../agents/omp-upgrade/scripts/lib.js");
		const done = run(["bun", "-e", `import { anchorChanges } from ${JSON.stringify(lib)}; console.log(JSON.stringify(anchorChanges("1.0.0", "1.0.1", ${JSON.stringify(entries)})));`], src, { OMP_SRC: src });
		const { rows, hidden } = JSON.parse(done.stdout.toString());
		expect(rows.map(row => row.note)).toEqual([
			"кусков в near.diff: 1; не показано 1 из 2",
			"опоры больше нет, кусков в near.diff: 1; не показано 1 из 2",
			"файла в 1.0.1 нет; не показано 1 из 1",
			"файл переехал в new.ts, кусков в near.diff: 1; не показано 0 из 1",
		]);
		expect(hidden.filter(line => line.startsWith("@@"))).toHaveLength(3);
	});
	test("reference.js: main description, fields and schema follow the snapshots, alt stays", () => {
		const wt = join(root, "7w"), up = join(root, "7u"), ref = "src/modules/rqw-base-tools/rqw-base-tools.reference.json";
		const script = join(import.meta.dir, "../../agents/omp-upgrade/scripts/reference.js");
		const apply = () => (run(["bun", script, "9.0.2", "--repo", wt], wt, { OMP_UP: up }), rj(wt, ref).tools.read);
		put(wt, { [ref]: `{\n\t"tools": {\n\t\t"read": {\n\t\t\t"description": "old",\n\t\t\t"fields": ["path", "rev"],\n\t\t\t"schema": {"type":"object"},\n\t\t\t"alt": [{ "fields": ["x"] }]\n\t\t}\n\t}\n}\n` });
		put(up, { "cap-9.0.2-native.json": { payload: { tools: [{ name: "read", description: "new", input_schema: { properties: { path: {} } } }] } } });
		const read = { description: "new", fields: ["path"], schema: { type: "object" }, alt: [{ fields: ["x"] }] };
		expect(apply()).toEqual(read);
		put(up, { "imp-9.0.2.json": { schemas: { read: { type: "string" } } } });
		expect(apply()).toEqual({ ...read, schema: { type: "string" } });
	});
	test("bump.js", () => {
		const wt = join(root, "3w"), up = join(root, "3u"), sc = join(import.meta.dir, "../../agents/omp-upgrade/scripts/bump.js");
		const b = (...a) => run(["bun", sc, ...a, "--repo", wt], wt, { OMP_UP: up }).exitCode;
		mkRepo(wt, { "INSTALL.md": "omp/9.0.1\n", [pin]: { version: "9.0.1", assets: { omp: { url: "u", sha256: "old", size: 1, file: "omp.exe" } } }, [pkg]: { version: "0.0.32" } });
		put(up, { "release-9.0.3.json": { assets: [{ name: "omp-windows-x64.exe", browser_download_url: "n", size: 2, digest: "sha256:newsha" }] } });
		expect([b("9.0.1", "9.0.2"), rd(wt, "INSTALL.md"), rj(wt, pin).version, rj(wt, pkg).version]).toEqual([0, "omp/9.0.2\n", "9.0.1", "0.0.32"]);
		expect([b("--vsix", "9.0.2", "9.0.3"), rd(wt, "INSTALL.md"), rj(wt, pin).assets.omp.sha256, rj(wt, pkg).version]).toEqual([0, "omp/9.0.3\n", "newsha", "0.0.33"]);
	});
});
