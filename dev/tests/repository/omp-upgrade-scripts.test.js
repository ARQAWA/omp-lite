import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installRuntime } from "../../agents/omp-upgrade/scripts/install.js";
import { checkArtifacts } from "../../agents/omp-upgrade/scripts/check.js";

const run = (cmd, cwd) => Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
const write = (p, s) => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, s); };

describe("omp-upgrade install.js", () => {
	test("copies files, removes obsolete, backs up config.yml, merges keeping personal keys and YAML format", () => {
		const dir = mkdtempSync(join(tmpdir(), "omp-inst-"));
		try {
			const repo = join(dir, "repo"), home = join(dir, "home");
			write(join(repo, "install.manifest.json"), JSON.stringify({
				version: 1,
				files: [{ from: "src/a.js", to: "extensions/a/index.js" }],
				remove: ["extensions/old/index.js"],
				config: [{ from: "src/cfg.yml" }],
			}));
			write(join(repo, "src/a.js"), "export default 1;\n");
			write(join(repo, "src/cfg.yml"), "modelRoles:\n  default: anthropic/claude-sonnet-5-5:xhigh\n  web: openai-codex/gpt-6-luna\ndisabledProviders:\n  - foo\n");
			write(join(home, "extensions/old/index.js"), "old");
			write(join(home, "extensions/cursor-tools/x.js"), "legacy");
			write(join(home, "config.yml"), "personalKey: keep-me\nmodelRoles:\n  default: google-ai-ultra/gemini-4-neon:xhigh\ndisabledProviders:\n  - bar\n");

			const dry = installRuntime({ repo, home, dryRun: true });
			expect(dry.copied).toEqual(["extensions/a/index.js"]);
			expect(existsSync(join(home, "config.bak"))).toBe(false);
			expect(existsSync(join(home, "extensions/a/index.js"))).toBe(false);

			const res = installRuntime({ repo, home });
			expect(res.copied).toEqual(["extensions/a/index.js"]);
			expect(res.removed).toEqual(["extensions/old/index.js", "extensions/cursor-tools"]);
			expect(existsSync(join(home, "extensions/a/index.js"))).toBe(true);
			expect(existsSync(join(home, "extensions/old"))).toBe(false);
			expect(existsSync(join(home, "extensions/cursor-tools"))).toBe(false);
			expect(existsSync(join(home, "config.bak"))).toBe(true);
			const origBak = readFileSync(join(home, "config.bak"), "utf8");

			const raw = readFileSync(join(home, "config.yml"), "utf8");
			expect(raw.trimStart().startsWith("{")).toBe(false);
			const parsed = Bun.YAML.parse(raw);
			expect(parsed.personalKey).toBe("keep-me");
			expect(parsed.modelRoles.default).toBe("google-ai-ultra/gemini-4-neon:xhigh");
			expect(parsed.modelRoles.web).toBe("openai-codex/gpt-6-luna");
			expect(parsed.disabledProviders).toEqual(["foo"]);

			// Re-running with identical merged config must not overwrite original config.bak
			const again = installRuntime({ repo, home });
			expect(again.backedUp).toBe(false);
			expect(readFileSync(join(home, "config.bak"), "utf8")).toBe(origBak);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("omp-upgrade check.js", () => {
	function mkRepo(dir) {
		const wt = join(dir, "wt"), up = join(dir, "up");
		mkdirSync(wt, { recursive: true });
		mkdirSync(up, { recursive: true });
		run(["git", "init", "-q", "-b", "main"], wt);
		run(["git", "config", "user.email", "t@t"], wt);
		run(["git", "config", "user.name", "t"], wt);
		write(join(wt, "INSTALL.md"), "omp/19.5.1\n");
		write(join(wt, "src/mod.js"), "v1\n");
		write(join(wt, "dev/DECISIONS.md"), "## D-1 — init\n");
		run(["git", "add", "."], wt);
		run(["git", "commit", "-q", "-m", "init"], wt);
		run(["git", "checkout", "-q", "-b", "omp-19-5-2"], wt);
		write(join(wt, "INSTALL.md"), "omp/19.5.2\n");
		write(join(wt, "src/mod.js"), "v2\n");
		write(join(wt, "dev/DECISIONS.md"), "## D-1 — init\n\n## D-2 — OMP 19.5.2\nПроверка: 10 из 10.\n");
		run(["git", "add", "."], wt);
		run(["git", "commit", "-q", "-m", "up"], wt);
		write(join(up, "scan.md"), "# scan: OMP 19.5.1 -> 19.5.2, харнес wt\n\n## сломано на новой версии: 1\n- опора: mod сломана, /tmp/omp-up/d-x.txt\n\n## новое в OMP: 0\n");
		write(join(up, "PLAN.md"), "|строка|решение|класс|файл|\n|---|---|---|---|\n|опора: mod сломана|правка|R1|src/mod.js|\n");
		write(join(up, "verify.md"), "## ворота, OMP 19.5.2, wt: 10 из 10\n");
		write(join(up, "probe.md"), "# probe: omp/19.5.2\n- PASS запрос: sonnet да\n");
		return { wt, up };
	}

	test("passes on consistent artifacts and catches missing scan row, basename collision, runtime.json without --vsix, missing probe.md, dist/, and compound FAIL", () => {
		const dir = mkdtempSync(join(tmpdir(), "omp-chk-"));
		try {
			const { wt, up } = mkRepo(dir);
			expect(checkArtifacts({ repo: wt, up }).every(r => r.ok)).toBe(true);

			// Missing scan row, basename collision (other/mod.js), runtime.json without --vsix, missing probe.md, dist/, compound FAIL
			write(join(wt, "other/mod.js"), "x\n");
			write(join(wt, "src/modules/rqw-windows-pack/vscode/runtime.json"), "{}\n");
			run(["git", "add", "."], wt);
			run(["git", "commit", "-q", "-m", "extra"], wt);
			mkdirSync(join(wt, "dist"));
			write(join(up, "PLAN.md"), "|строка|решение|класс|файл|\n|---|---|---|---|\n|другая строка|правка|R1|src/mod.js|\n");
			write(join(up, "verify.md"), "## ворота, OMP 19.5.2, wt: 9 из 10\n- FAIL запрос: system без critical: найдено 1\n- FAIL настройка foo.bar: действует 1, у нас 2\n- FAIL опора: mod x.js: вторая опора: в x.js нет /re/\n");
			write(join(up, "ROADMAP.md"), "запрос\nнастройка foo.bar\nопора: mod x.js: первая опора\n");
			rmSync(join(up, "probe.md"));

			const rows = checkArtifacts({ repo: wt, up });
			const fails = Object.fromEntries(rows.filter(r => !r.ok).map(r => [r.id, r.detail]));
			expect(fails["каталога dist нет"]).toBeDefined();
			expect(fails["есть verify.md и probe.md"]).toBe("нет probe.md");
			expect(fails["все строки scan.md есть в PLAN.md"]).toContain("опора: mod сломана");
			expect(fails["все файлы диффа названы в PLAN.md"]).toContain("other/mod.js");
			expect(fails["все файлы диффа названы в PLAN.md"]).toContain("runtime.json");
			expect(fails["запись D называет число verify (9 из 10)"]).toBeDefined();
			expect(fails["все FAIL и R2 записаны в ROADMAP.md"]).toContain("запрос: system без critical");
			expect(fails["все FAIL и R2 записаны в ROADMAP.md"]).toContain("опора: mod x.js: вторая опора");
			expect(fails["все FAIL и R2 записаны в ROADMAP.md"]).not.toContain("настройка foo.bar");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("omp-upgrade bump.js", () => {
	test("skips runtime.json and package.json without --vsix, updates both with --vsix", () => {
		const dir = mkdtempSync(join(tmpdir(), "omp-bump-"));
		try {
			const wt = join(dir, "wt"), up = join(dir, "up");
			mkdirSync(wt, { recursive: true });
			mkdirSync(up, { recursive: true });
			run(["git", "init", "-q", "-b", "main"], wt);
			run(["git", "config", "user.email", "t@t"], wt);
			run(["git", "config", "user.name", "t"], wt);
			write(join(wt, "INSTALL.md"), "omp/19.5.1\n");
			write(join(wt, "src/modules/rqw-windows-pack/vscode/runtime.json"), JSON.stringify({
				version: "19.5.1",
				assets: { omp: { url: "https://old/omp.exe", sha256: "oldsha", size: 100, file: "omp.exe" } },
			}, null, 2) + "\n");
			write(join(wt, "src/modules/rqw-windows-pack/vscode/package.json"), JSON.stringify({ version: "0.0.32" }, null, 2) + "\n");
			run(["git", "add", "."], wt);
			run(["git", "commit", "-q", "-m", "init"], wt);
			write(join(up, "release-19.5.3.json"), JSON.stringify({
				assets: [{ name: "omp-windows-x64.exe", browser_download_url: "https://new/omp.exe", size: 222, digest: "sha256:newsha" }],
			}));

			const script = join(import.meta.dir, "../../agents/omp-upgrade/scripts/bump.js");
			const r1 = Bun.spawnSync({ cmd: ["bun", script, "19.5.1", "19.5.2", "--repo", wt], env: { ...process.env, OMP_UP: up }, stdout: "pipe", stderr: "pipe" });
			expect(r1.exitCode).toBe(0);
			expect(readFileSync(join(wt, "INSTALL.md"), "utf8")).toBe("omp/19.5.2\n");
			expect(JSON.parse(readFileSync(join(wt, "src/modules/rqw-windows-pack/vscode/runtime.json"), "utf8")).version).toBe("19.5.1");
			expect(JSON.parse(readFileSync(join(wt, "src/modules/rqw-windows-pack/vscode/package.json"), "utf8")).version).toBe("0.0.32");

			const r2 = Bun.spawnSync({ cmd: ["bun", script, "--vsix", "19.5.2", "19.5.3", "--repo", wt], env: { ...process.env, OMP_UP: up }, stdout: "pipe", stderr: "pipe" });
			expect(r2.exitCode).toBe(0);
			expect(readFileSync(join(wt, "INSTALL.md"), "utf8")).toBe("omp/19.5.3\n");
			const pin = JSON.parse(readFileSync(join(wt, "src/modules/rqw-windows-pack/vscode/runtime.json"), "utf8"));
			expect(pin.version).toBe("19.5.3");
			expect(pin.assets.omp.sha256).toBe("newsha");
			expect(pin.assets.omp.size).toBe(222);
			expect(JSON.parse(readFileSync(join(wt, "src/modules/rqw-windows-pack/vscode/package.json"), "utf8")).version).toBe("0.0.33");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
