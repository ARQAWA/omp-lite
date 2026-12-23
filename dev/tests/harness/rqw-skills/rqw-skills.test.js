import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = `${import.meta.dir}/../../../../src/modules/rqw-skills`;
const skillDir = `${dir}/skills/rqw-skill-design`;
const skillPath = `${skillDir}/SKILL.md`;
const refFiles = [
	"best-practices.md",
	"specification.md",
	"evaluating-skills.md",
	"optimizing-descriptions.md",
	"using-scripts.md",
];

test("rqw-skill-design SKILL.md obeys agentskills.io limits and stays offline", async () => {
	const raw = await Bun.file(skillPath).text();
	const front = Bun.YAML.parse(raw.split("---")[1]);
	expect(front.name).toBe("rqw-skill-design");
	expect(front.description).toContain("analyzing");
	expect(front.description).toContain("анализ скилла");
	expect(front.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
	expect(front.name.length).toBeLessThanOrEqual(64);
	expect(typeof front.description).toBe("string");
	expect(
		front.description.startsWith("Use this skill when") ||
			front.description.startsWith("Используй этот скилл, когда"),
	).toBe(true);
	expect(front.description.length).toBeLessThanOrEqual(1024);
	expect(raw.trimEnd().split("\n").length).toBeLessThanOrEqual(145);
	expect(raw).not.toMatch(/https?:\/\//);
	expect(raw).toContain("## Gotchas");
	expect(raw).toContain("Analyze (read-only)");
	expect(raw).toContain("Create");
	expect(raw).toContain("Edit / Optimize");
});

test("lazy-load reference map line ranges match actual verbatim reference files", async () => {
	const raw = await Bun.file(skillPath).text();
	for (const name of refFiles) {
		const refText = await Bun.file(`${skillDir}/references/${name}`).text();
		expect(refText.length).toBeGreaterThan(5000);
		expect(refText).not.toContain("Documentation Index");
		expect(refText).not.toContain("theme={null}");
		expect(raw).toContain(`references/${name}:`);
	}
	const rows = [...raw.matchAll(/`references\/([^:`]+):(\d+)-(\d+)`/g)];
	expect(rows.length).toBeGreaterThanOrEqual(10);
	for (const [, name, s, e] of rows) {
		const lines = (await Bun.file(`${skillDir}/references/${name}`).text()).split("\n");
		const start = Number(s);
		const end = Number(e);
		expect(start).toBeGreaterThanOrEqual(1);
		expect(end).toBeLessThanOrEqual(lines.length);
		expect(start).toBeLessThanOrEqual(end);
		expect(lines[start - 1].startsWith("## ")).toBe(true);
	}
});

test("inline-procedure is visible for process explanations", async () => {
	const raw = await Bun.file(`${dir}/skills/inline-procedure/SKILL.md`).text();
	const front = Bun.YAML.parse(raw.split("---")[1]);
	expect(front.name).toBe("inline-procedure");
	expect(front.hide).not.toBe(true);
	expect(front.description).toStartWith("Используй этот скилл, когда");
	expect(front.description.length).toBeLessThanOrEqual(1024);
	expect(raw).toContain("```text\n▸");
});

test("lplan SKILL.md and render.js obey contract", async () => {
	const lplanDir = `${dir}/skills/lplan`;
	const raw = await Bun.file(`${lplanDir}/SKILL.md`).text();
	const front = Bun.YAML.parse(raw.split("---")[1]);
	expect(front.name).toBe("lplan");
	expect(front.description).toContain("прожарь задачу");
	expect(raw).not.toContain("reminder.md");
	const tmp = mkdtempSync(join(tmpdir(), "lplan-test-"));
	try {
		const out = join(tmp, "lplan-test-round-1.html");
		const payload = JSON.stringify({
			round: 1,
			task: "**тест**",
			context: "контекст",
			proposals: [
				{ problem: "беда {{SOLUTION}}", proposal: "первый", solution: "как будет", title: "почему?", rationale: "причина", alternatives: [{ option: "вариант А", good: "плюс А", passed: "минус А" }, { option: "вариант Б", good: "плюс Б", passed: "минус Б" }] },
				{ problem: "ещё беда", proposal: "второй", solution: "как станет", title: "зачем?", rationale: "основа", alternatives: [{ option: "вариант В", good: "плюс В", passed: "минус В" }] },
			],
		});
		const render = () => Bun.spawnSync(["bun", `${lplanDir}/scripts/render.js`, "test"], { stdin: new TextEncoder().encode(payload), env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
		const run = render();
		expect(run.exitCode).toBe(0);
		const html = readFileSync(out, "utf8");
		expect(run.stdout.toString().trim()).toBe(`${pathToFileURL(out).href}\n1. первый\n2. второй`);
		expect(html.match(/<section class="proposal"/g)).toHaveLength(2);
		for (const text of ["<title>тест</title>", "<h1><strong>тест</strong></h1>", "беда {{SOLUTION}}", "как будет", "ещё беда", "как станет", "вариант Б", "плюс Б", "минус Б", "вариант В"]) expect(html).toContain(text);
		expect(html).not.toContain("<details");
		for (const button of ["назад", "дальше"]) expect(html).toContain(`>${button}</button>`);
		expect(render().stdout.toString()).toStartWith(`${pathToFileURL(join(tmp, "lplan-test-round-1-2.html")).href}\n`);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("the module holds only markdown texts, the review gate, the consensus script, the lplan renderer and the eval runner", async () => {
	const skills = new Bun.Glob("*").scan({ cwd: `${dir}/skills`, onlyFiles: false });
	expect((await Array.fromAsync(skills)).sort()).toEqual(["blindreview", "consensus", "council", "inline-procedure", "lplan", "rqw-skill-design"]);
	expect((await Array.fromAsync(new Bun.Glob("**").scan(dir))).filter(file => !file.endsWith(".md")).sort()).toEqual([
		"skills/blindreview/gate.js",
		"skills/consensus/consensus.js",
		"skills/lplan/fallback-render.html",
		"skills/lplan/scripts/render.js",
		"skills/rqw-skill-design/scripts/run.js",
	]);
});
