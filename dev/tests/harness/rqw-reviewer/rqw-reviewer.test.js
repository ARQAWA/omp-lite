import { expect, test } from "bun:test";

const dir = `${import.meta.dir}/../../../../src/modules/rqw-reviewer`;
const front = async file => Bun.YAML.parse((await Bun.file(`${dir}/${file}`).text()).split("---")[1]);

test("rqw-gate uses one reviewer on Sonnet Medium with Terra and Hydrogen Medium fallbacks and archive extraction", async () => {
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	const at = model => gate.indexOf(`model: "${model}"`);
	expect(at("anthropic/claude-sonnet-5-5:medium")).toBeGreaterThan(-1);
	expect(at("openai-codex/gpt-6.1-terra:medium")).toBeGreaterThan(at("anthropic/claude-sonnet-5-5:medium"));
	expect(at("google-ai-ultra/gemini-4-hydrogen:medium")).toBeGreaterThan(at("openai-codex/gpt-6.1-terra:medium"));
	expect(gate).toContain('omit `agent`');
	expect(gate).toContain('const rows = await archive.messages(session, { kinds: ["user", "assistant", "call", "result"], limit: 10000, silent: true })');
	expect(gate).not.toMatch(/lost\.md|extra\.md|highreview|rqw-contract|## Owner words|## Claims/);
	for (const name of ["lost", "extra"]) expect(await Bun.file(`${dir}/skills/rqw-gate/${name}.md`).exists()).toBe(false);
});

test("skills: the entry and the hidden procedure, the retired ones are gone", async () => {
	for (const name of ["blindreview", "rqw-gate"]) {
		const s = await front(`skills/${name}/SKILL.md`);
		expect([s.name, typeof s.description, s.hide]).toEqual([name, "string", name === "rqw-gate" || undefined]);
		expect(s.description.startsWith("Use this skill when")).toBe(true);
		expect(s.description.length).toBeLessThanOrEqual(1024);
	}
	expect((await Array.fromAsync(new Bun.Glob("*").scan({ cwd: `${dir}/skills`, onlyFiles: false }))).sort()).toEqual(["blindreview", "rqw-gate"]);
});

test("blindreview takes the highreview triggers and rqw-gate enforces part coverage and 1+1 delta cap without settled", async () => {
	const { description } = await front("skills/blindreview/SKILL.md");
	for (const word of ["highreview", "high review", "bossy", "хай ревью", "высокое ревью"]) expect(description).toContain(word);
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	expect(gate).toContain("before merge, push, install, or release");
	expect(gate).toContain("Never self-close a blocker as `settled`");
	expect(gate).toContain("at most one delta check");
	expect(gate).toContain("agent://<id>");
	expect(gate).toContain("ONLY if `R<n>` fails without it");
	for (const token of ["`missing` / `wrong`", "`extra`", "`criteria`", "broken references in live code or current docs", "unnamed piggyback", "marked-replaced history"]) {
		expect(gate).toContain(token);
	}
});

test("the module holds only README and the two SKILL.md texts", async () => {
	expect((await Array.fromAsync(new Bun.Glob("**").scan(dir))).sort()).toEqual([
		"README.md",
		"skills/blindreview/SKILL.md",
		"skills/rqw-gate/SKILL.md",
	]);
});

test("rqw-reviewer evals.json obeys unified D-257 schema", async () => {
	const doc = await Bun.file(`${import.meta.dir}/evals.json`).json();
	expect(doc.skill_name).toBe("blindreview");
	expect(doc.evals.length).toBeGreaterThanOrEqual(3);
	expect(doc.evals.some(item => item.should_trigger === true)).toBe(true);
	expect(doc.evals.some(item => item.should_trigger === false)).toBe(true);
	for (const item of doc.evals) {
		expect(item.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		expect(typeof item.should_trigger).toBe("boolean");
		expect(Array.isArray(item.files)).toBe(true);
		expect(item.assertions.length).toBeGreaterThanOrEqual(2);
		expect(item.assertions.length).toBeLessThanOrEqual(4);
	}
});
