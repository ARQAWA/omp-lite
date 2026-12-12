import { expect, test } from "bun:test";

const dir = `${import.meta.dir}/../../../../src/modules/rqw-reviewer`;
const front = async file => Bun.YAML.parse((await Bun.file(`${dir}/${file}`).text()).split("---")[1]);

test("rqw-gate sends both reviewer texts to Sonnet High, then to Terra High", async () => {
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	const at = model => gate.indexOf(`model: "${model}"`);
	expect(at("anthropic/claude-sonnet-5-5:high")).toBeGreaterThan(-1);
	expect(at("openai-codex/gpt-6.1-terra:high")).toBeGreaterThan(at("anthropic/claude-sonnet-5-5:high"));
	const archiveCall = 'const rows = await archive.messages(session, { kinds: ["user"], limit: 10000, silent: true })';
	for (const name of ["lost", "extra"]) {
		expect(gate).toContain(`skill://rqw-gate/${name}.md`);
		expect(await Bun.file(`${dir}/skills/rqw-gate/${name}.md`).exists()).toBe(true);
		expect(await Bun.file(`${dir}/skills/rqw-gate/${name}.md`).text()).toContain(archiveCall);
	}
	expect(gate).toContain(archiveCall);
});

test("skills: the entry and the hidden procedure, the retired ones are gone", async () => {
	for (const name of ["blindreview", "rqw-gate"]) {
		const s = await front(`skills/${name}/SKILL.md`);
		expect([s.name, typeof s.description, s.hide]).toEqual([name, "string", name === "rqw-gate" || undefined]);
	}
	expect((await Array.fromAsync(new Bun.Glob("*").scan({ cwd: `${dir}/skills`, onlyFiles: false }))).sort()).toEqual(["blindreview", "rqw-gate"]);
});

test("blindreview takes the highreview triggers and rqw-gate accepts after one clean round", async () => {
	const { description } = await front("skills/blindreview/SKILL.md");
	expect(description.startsWith("Use this skill when")).toBe(true);
	expect(description.length).toBeLessThanOrEqual(1024);
	for (const word of ["highreview", "high review", "bossy", "хай ревью", "высокое ревью"]) expect(description).toContain(word);
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	expect(gate).toContain("One clean round");
	expect(gate).not.toContain("Two clean rounds");
	expect(gate).not.toMatch(/highreview|rqw-contract/);
});

test("rqw-gate enforces pre-delivery gate, hygiene, broad-phrase blocking, and doc/test honesty", async () => {
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	const lost = await Bun.file(`${dir}/skills/rqw-gate/lost.md`).text();
	const extra = await Bun.file(`${dir}/skills/rqw-gate/extra.md`).text();
	expect(gate).toContain("before merge, push, install, or release");
	expect(gate).toContain("scratch files");
	expect(gate).toContain("broken references");
	expect(lost).toContain("contradicts the actual diff or `Work`");
	expect(lost).toContain("broken references");
	expect(extra).toContain("unnamed piggyback");
	expect(extra).toContain("bloated tests");
	expect(extra).toContain("stale/false claims");
	expect(extra).toContain("leftover scratch/temp files");
});

test("the module holds texts only", async () => {
	expect((await Array.fromAsync(new Bun.Glob("**").scan(dir))).filter(file => !file.endsWith(".md"))).toEqual([]);
});
