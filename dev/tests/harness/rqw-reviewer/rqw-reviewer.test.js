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
	expect(description).toContain("finished work");
	expect(description).toContain("pre-implementation planning (lplan)");
	expect(description).not.toContain("current work");
	const gate = await Bun.file(`${dir}/skills/rqw-gate/SKILL.md`).text();
	expect(gate).toContain("before merge, push, install, or release");
	expect(gate).toContain("Never self-close a blocker as `settled`");
	expect(gate).toContain("at most one delta check");
	expect(gate).toContain("agent://<id>");
	expect(gate).toContain("ONLY if `R<n>` fails without it");
	expect(gate).toContain('role: "user"');
	expect(gate).toContain("never substitute the subagent archive");
	expect(gate).toContain("complete template below verbatim");
	expect(gate).toContain("verify every disputed or non-obvious claim directly against real code");
	expect(gate).toContain("exact `file:line`");
	const template = gate.split("```text")[1]?.split("```")[0] ?? "";
	expect(template).toContain("5. Delta:");
	const fixDelta = gate.split("\n## 3. Fix and Delta")[1] ?? "";
	expect(fixDelta.indexOf("verify every disputed or non-obvious reviewer claim")).toBeGreaterThan(-1);
	expect(fixDelta.indexOf("On a read-only audit")).toBeGreaterThan(fixDelta.indexOf("verify every disputed or non-obvious reviewer claim"));
	expect(fixDelta).toContain("(and `order` when `session: none`)");
	for (const token of ["`missing` / `wrong`", "`extra`", "`criteria`", "broken references in live code or current docs", "unnamed piggyback", "marked-replaced history"]) {
		expect(gate).toContain(token);
	}
	const gotchas = gate.split("## Gotchas")[1] ?? "";
	expect(gotchas).not.toMatch(/50 KB|history:\/\/<caller>|Spinning Round 3\+/);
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
	expect(doc.evals.length).toBeGreaterThanOrEqual(5);
	expect(doc.evals.filter(item => item.should_trigger === true).length).toBeGreaterThanOrEqual(3);
	expect(doc.evals.filter(item => item.should_trigger === false).length).toBeGreaterThanOrEqual(2);
	expect(doc.evals.find(item => item.id === "trigger-near-miss-code-review")?.prompt).not.toContain("обычный");
	expect(doc.evals.some(item => item.id === "near-miss-lplan-pre-implementation" && !item.should_trigger)).toBe(true);
	const dispute = doc.evals.find(item => item.id === "subagent-session-and-code-verified-dispute");
	expect(dispute?.should_trigger).toBe(true);
	expect(dispute?.files).toContain("dev/tests/harness/rqw-reviewer/fixtures/auth.js");
	expect(await Bun.file(`${import.meta.dir}/fixtures/auth.js`).exists()).toBe(true);
	for (const item of doc.evals) {
		expect(item.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		expect(typeof item.should_trigger).toBe("boolean");
		expect(Array.isArray(item.files)).toBe(true);
		expect(item.assertions.length).toBeGreaterThanOrEqual(2);
		expect(item.assertions.length).toBeLessThanOrEqual(4);
	}
});
