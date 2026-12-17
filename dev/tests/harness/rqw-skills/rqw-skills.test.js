import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
	expect(raw).toContain("## File Tree and Lazy-Load Reference Map");
	expect(raw).toContain("## Gotchas");
	expect(raw).toContain("evals/evals.json");
	expect(raw).toContain("Analyze (read-only)");
	expect(raw).toContain("Create");
	expect(raw).toContain("Edit / Optimize");
	expect(raw).toContain("In **Create** and **Edit / Optimize** modes");
	expect(raw).toContain("Bundled script precedence");
	expect(raw).toContain("exact original prompt unchanged");
	expect(raw).toContain("TRIGGER: <skill-name>");
	expect(raw).toContain("TRIGGER: NONE");
	expect(raw).toContain("without_skill");
	expect(raw).toContain("old_skill");
	expect(raw).toContain("/tmp/skill-eval-<run_tag>-<id>");
});

test("lazy-load reference map line ranges match actual verbatim reference files", async () => {
	const raw = await Bun.file(skillPath).text();
	for (const name of refFiles) {
		const refText = await Bun.file(`${skillDir}/references/${name}`).text();
		expect(refText.length).toBeGreaterThan(5000);
		expect(refText).not.toContain("Documentation Index");
		expect(refText).not.toContain("theme={null}");
		expect(raw).toContain(`skill://rqw-skill-design/references/${name}`);
	}
	const rows = [...raw.matchAll(/`skill:\/\/rqw-skill-design\/references\/([^:`]+):(\d+)-(\d+)`/g)];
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

test("evals.json obeys unified schema with regression and near-miss coverage", async () => {
	const doc = await Bun.file(`${import.meta.dir}/evals.json`).json();
	expect(doc.skill_name).toBe("rqw-skill-design");
	expect(Array.isArray(doc.evals)).toBe(true);
	expect(doc.evals.length).toBeGreaterThanOrEqual(3);
	expect(doc.evals.some(item => item.should_trigger === true)).toBe(true);
	expect(doc.evals.some(item => item.should_trigger === false)).toBe(true);
	for (const item of doc.evals) {
		expect(item.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		expect(item.prompt.length).toBeGreaterThan(10);
		expect(typeof item.should_trigger).toBe("boolean");
		expect(Array.isArray(item.files)).toBe(true);
		for (const file of item.files) expect(await Bun.file(`${import.meta.dir}/../../../../${file}`).exists()).toBe(true);
		expect(item.expected_output.length).toBeGreaterThan(10);
		expect(Array.isArray(item.assertions)).toBe(true);
		expect(item.assertions.length).toBeGreaterThanOrEqual(2);
		expect(item.assertions.length).toBeLessThanOrEqual(4);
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

test("lplan SKILL.md, render.js, and evals.json obey contract", async () => {
	const lplanDir = `${dir}/skills/lplan`;
	const raw = await Bun.file(`${lplanDir}/SKILL.md`).text();
	const front = Bun.YAML.parse(raw.split("---")[1]);
	expect(front.name).toBe("lplan");
	expect(front.description).toContain("прожарь задачу");
	expect(raw).not.toContain("reminder.md");
	const doc = await Bun.file(`${import.meta.dir}/lplan/evals.json`).json();
	expect(doc.skill_name).toBe("lplan");
	expect(doc.evals.length).toBeGreaterThanOrEqual(3);
	expect(doc.evals.some(item => item.should_trigger === true)).toBe(true);
	expect(doc.evals.some(item => item.should_trigger === false)).toBe(true);
	for (const item of doc.evals) {
		expect(item.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		expect(item.assertions.length).toBeGreaterThanOrEqual(2);
		expect(item.assertions.length).toBeLessThanOrEqual(4);
	}
	const tmp = mkdtempSync(join(tmpdir(), "lplan-test-"));
	try {
		const out = join(tmp, "round-1.html");
		const payload = JSON.stringify({
			round: 1,
			task: "тест",
			context: "контекст",
			proposals: [
				{ proposal: "первый", title: "почему?", rationale: "причина", alternatives: ["вариант А", "вариант Б"] },
				{ proposal: "второй", title: "зачем?", rationale: "основа", alternatives: ["вариант В"] },
			],
		});
		const run = Bun.spawnSync(["bun", `${lplanDir}/scripts/render.js`, out], { stdin: new TextEncoder().encode(payload) });
		expect(run.exitCode).toBe(0);
		const html = readFileSync(out, "utf8");
		expect(html).toContain('id="p1"');
		expect(html).toContain('id="p2"');
		expect(html).not.toMatch(/<details\b[^>]*\bopen\b/i);
		expect(html).toContain("function openTarget()");
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("the module holds only markdown texts plus lplan renderer", async () => {
	const skills = new Bun.Glob("*").scan({ cwd: `${dir}/skills`, onlyFiles: false });
	expect((await Array.fromAsync(skills)).sort()).toEqual(["blindreview", "inline-procedure", "lplan", "rqw-gate", "rqw-skill-design"]);
	expect((await Array.fromAsync(new Bun.Glob("**").scan(dir))).filter(file => !file.endsWith(".md")).sort()).toEqual([
		"skills/lplan/fallback-render.html",
		"skills/lplan/scripts/render.js",
	]);
});
