import { expect, test } from "bun:test";
import core from "../../../../src/modules/rqw-system-core/index.js";

const hooks = {};
core({ on: (name, handler) => (hooks[name] = handler) });

test("the reminder ends every message of the owner for the main agent only, other messages stay", () => {
	const text = { type: "text", text: "hi" }, image = { type: "image", data: "x" };
	const assistant = { role: "assistant", content: "a" };
	// A message typed in the TUI: OMP sends its text from richText, not from content.
	const event = { messages: [{ role: "user", content: [text, image], richText: ["hi"] }, assistant, { role: "user", content: "hi" }] };
	const [typed, answer, plain] = hooks.context(event, { agent: { kind: "main" } }).messages;
	const reminder = /^\n\n## Communication\n[\s\S]+\n## Workflow\n/;
	expect(typed.richText).toEqual(["hi", expect.stringMatching(reminder)]);
	expect(typed.content).toEqual([text, image, { type: "text", text: expect.stringContaining("## Workflow") }]);
	expect(answer).toEqual({ role: "assistant", content: "a" });
	expect(plain.content).toMatch(/^hi\n\n## Communication\n[\s\S]+\n## Workflow\n/);
	expect(hooks.context(event, { agent: { kind: "sub" } })).toBeUndefined();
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
