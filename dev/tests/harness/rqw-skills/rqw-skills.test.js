import { expect, test } from "bun:test";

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
	expect(raw).toContain("/tmp/skill-eval-<skill-name>-<id>-<run_tag>");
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

test("the module holds markdown texts only", async () => {
	expect((await Array.fromAsync(new Bun.Glob("**").scan(dir))).filter(file => !file.endsWith(".md"))).toEqual([]);
});
