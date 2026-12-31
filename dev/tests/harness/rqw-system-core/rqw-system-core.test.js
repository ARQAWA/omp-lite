import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import "../messages.js";
const { default: core } = await import("../../../../src/modules/rqw-system-core/index.js");

const hooks = {};
core({ on: (name, handler) => (hooks[name] = handler) });

test("the reminder ends every message of the owner for the main agent only, other messages stay", () => {
	const text = { type: "text", text: "hi" }, image = { type: "image", data: "x" };
	const assistant = { role: "assistant", content: "a" };
	// A message typed in the TUI: OMP sends its text from richText, not from content.
	const custom = (customType, details) => ({ role: "custom", customType, attribution: "user", content: "hi", details });
	const body = { bodyRichText: ["body"] }, args = { ...body, argsRichText: ["args"] };
	const event = { messages: [
		{ role: "user", content: [text, image], richText: ["hi"] }, assistant, { role: "user", attribution: "agent", content: "hi" },
		custom("collab-prompt"), custom("btw-inject"), custom("skill-prompt", body), custom("skill-prompt", args),
	] };
	const [typed, answer, plain, remote, draft, skill, withArgs] = hooks.context(event, { agent: { kind: "main" } }).messages;
	const reminder = /^\n\n## Communication\n[\s\S]+\n## Workflow\n/;
	expect(typed.richText).toEqual(["hi", expect.stringMatching(reminder)]);
	expect(typed.content).toEqual([text, image, { type: "text", text: expect.stringContaining("## Workflow") }]);
	expect(answer).toEqual({ role: "assistant", content: "a" });
	for (const message of [plain, remote, draft]) expect(message.content).toBe(`hi${typed.richText[1]}`);
	expect(skill.details.bodyRichText).toEqual(["body", typed.richText[1]]);
	expect(withArgs.details).toEqual({ bodyRichText: ["body"], argsRichText: ["args", typed.richText[1]] });
	expect(args).toEqual({ bodyRichText: ["body"], argsRichText: ["args"] });
	expect(hooks.context(event, { agent: { kind: "sub" } })).toBeUndefined();
});

test("a headless launch gets no chat style: no reminder, no communication block in the main rules", () => {
	const system = readFileSync(new URL("../../../../src/modules/rqw-system-core/rules/rqw-system-core-main.md", import.meta.url), "utf8");
	const send = () => hooks.before_provider_request({ payload: { system } }).system;
	const remind = () => hooks.context({ messages: [{ role: "user", content: "hi" }] }, { agent: { kind: "main" } });
	const before = process.env.HARNESS_MINI_HEADLESS;
	try {
		delete process.env.HARNESS_MINI_HEADLESS;
		expect(send()).toBe(system);
		process.env.HARNESS_MINI_HEADLESS = "1";
		expect(remind()).toBeUndefined();
		expect(send()).not.toMatch(/dyslexia/i);
		expect(send()).toContain("<workflow>");
	} finally {
		if (before === undefined) delete process.env.HARNESS_MINI_HEADLESS;
		else process.env.HARNESS_MINI_HEADLESS = before;
	}
});

test("the OMP critical block leaves every request, the payload itself stays", () => {
	const head = "<critical>\n- Each response MUST advance the task; completion only stopping condition.\n- MUST default to informed action; do not ask for confirmation when tools or repo context can answer.\n";
	const main = `${head}- Before yielding, MUST verify every code change after your last edit: the cheapest checks that cover it, plus each edge case the request names. NEVER run checks while edits are still coming.\n- A reply to a code change MUST name the checks you ran after your last edit, and their results. None? You are not done: run them, then reply.\n</critical>`;
	const sub = `${head}- Changes complete → yield; verification is main agent's job. NEVER run it yourself unless your assignment explicitly instructs it.\n</critical>`;
	const other = "<critical>\nNEVER repeat successful setup.\n</critical>";
	const payload = { system: [{ text: `</project-context>\n\n${main}\n\nappend` }], input: [{ content: [{ text: `ctx\n\n${sub}` }] }], tools: [{ description: other }], n: 1 };
	expect(hooks.before_provider_request({ payload })).toEqual({ system: [{ text: "</project-context>\n\nappend" }], input: [{ content: [{ text: "ctx" }] }], tools: [{ description: other }], n: 1 });
	expect(payload.system[0].text).toContain(main);
});
