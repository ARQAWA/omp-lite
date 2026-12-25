import { expect, mock, test } from "bun:test";

const { default: core, REMINDER } = await import("../../../../src/modules/rqw-system-core/index.js");

const read = path => Bun.file(new URL(`../../../../src/modules/rqw-system-core/${path}`, import.meta.url)).text();
const system = await read("SYSTEM.md");
const rule = async name => {
	const [, head, body] = (await read(`rules/${name}.md`)).match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
	return { meta: Bun.YAML.parse(head), body };
};
const main = await rule("rqw-system-core-main");
const sub = await rule("rqw-system-core-subagent");
// OMP 19.8.8 capability/rule.ts ruleAppliesToAgent.
const applies = (pattern, name) => pattern === name || new Bun.Glob(pattern).match(name);

function run(messages, kind) {
	let handler;
	core({ on: (name, fn) => name === "context" && (handler = fn) });
	return handler({ messages }, { agent: { kind } });
}

test("the reminder is the unchanged text of both blocks", () => {
	expect(REMINDER).toBe(`## Communication

The user has dyslexia. Short sentences: at most 8 words. Paragraphs: at most 4 sentences. Bold main ideas. Short steps, clear words. Simple Russian, address the user as «ты». Numbered lists for many items, one line each. Prefer lowercase. Avoid special typographic characters. This overrides all other communication rules.

Be as brief as the task allows. Brevity is for the answer only: read as much code as \`<context_gathering>\` orders.

Mixed or unclear message (a change plus a question, research, or report, unless <control_words> call it one order): do only the read-only part, change nothing, then ask one yes/no question about the change.

## Workflow

Do all that was ordered and nothing beyond it. Follow exact instructions exactly. What the user banned or limited in this session holds until his newer word lifts it, over any skill, project rule or other model's advice.
Go narrow, short, simple, head-on. Before you write, ask in this order:
1. Does something that exists already do it? Use it.
2. Can a small change to what exists do it? Make that change.
3. Only then write new, in the fewest lines: code, tests and solutions alike.
No extras, no overengineering, no guesses. Never do or offer unordered work. Only if it seems critical: ask the owner first.
The **Reminder** line of <control_words> is ordered: decide on it under every «делаю?» and at the end of every finished report. He declined a check in this task: no line.`);
});

test("main: the reminder ends every user message, other messages stay", () => {
	const assistant = { role: "assistant", content: "a" };
	const image = { type: "image", data: "x" };
	const { messages } = run([{ role: "user", content: "hi" }, assistant, { role: "user", content: [image] }], "main");
	expect(messages[0].content).toBe(`hi\n\n${REMINDER}`);
	expect(messages[1]).toBe(assistant);
	expect(messages[2].content).toEqual([image, { type: "text", text: REMINDER }]);
});

test("richText: the reminder also goes to the TUI projection, sub and plain stay", () => {
	const image = { type: "image", data: "x" };
	const user = { role: "user", content: [{ type: "text", text: "hi" }, image], richText: ["hi"] };
	const { messages } = run([user], "main");
	expect(messages[0].richText).toEqual(["hi", `\n\n${REMINDER}`]);
	expect(messages[0].content).toEqual([{ type: "text", text: "hi" }, image, { type: "text", text: REMINDER }]);
	expect("richText" in run([{ role: "user", content: "hi" }], "main").messages[0]).toBe(false);
	expect(run([user], "sub")).toBeUndefined();
	const once = JSON.stringify(run([user], "main").messages[0]);
	expect(JSON.stringify(run([user], "main").messages[0])).toBe(once);
});

test("subagents get nothing", () => {
	expect(run([{ role: "user", content: "hi" }], "sub")).toBeUndefined();
});

test("the OMP critical block leaves every request, the payload itself stays", () => {
	let handler;
	core({ on: (name, fn) => name === "before_provider_request" && (handler = fn) });
	const head = "<critical>\n- Each response MUST advance the task; completion only stopping condition.\n- MUST default to informed action; do not ask for confirmation when tools or repo context can answer.\n";
	const main = `${head}- Before yielding, MUST verify every code change after your last edit: the cheapest checks that cover it, plus each edge case the request names. NEVER run checks while edits are still coming.\n- A reply to a code change MUST name the checks you ran after your last edit, and their results. None? You are not done: run them, then reply.\n</critical>`;
	const sub = `${head}- Changes complete → yield; verification is main agent's job. NEVER run it yourself unless your assignment explicitly instructs it.\n</critical>`;
	const other = "<critical>\nNEVER repeat successful setup.\n</critical>";
	const payload = { system: [{ text: `</project-context>\n\n${main}\n\nappend` }], input: [{ content: [{ text: `ctx\n\n${sub}` }] }], tools: [{ description: other }], n: 1 };
	expect(handler({ payload })).toEqual({ system: [{ text: "</project-context>\n\nappend" }], input: [{ content: [{ text: "ctx" }] }], tools: [{ description: other }], n: 1 });
	expect(payload.system[0].text).toContain(main);
});

test("threads are off", () => {
	expect(process.env.PI_ANTHROPIC_MESSAGE_THREADS).toBe("0");
});

test("SYSTEM.md has no communication blocks", () => {
	for (const tag of ["<special_user_requests>", "<mixed_requests>", "<working_with_the_user>"]) expect(system).not.toContain(tag);
	for (const part of ["<general>", "<context_gathering>", "</action_limits>\n\n<editing_constraints>", "</editing_constraints>\n\n<main_goal>"]) expect(system).toContain(part);
});

test("SYSTEM.md forbids agent deadlines and premature restarts", () => {
	expect(system).toContain("without deadlines at any layer");
	expect(system).toContain("repeat automatic status and output checks at long intervals");
	expect(system).toContain("Timers only wake the check");
	expect(system).toContain("Only the main agent decides when to intervene, never on elapsed time or silence alone");
	expect(system).toContain("where supported");
});

test("rules: always applied, main rule only for main, subagent note for every subagent", () => {
	expect(main.meta).toEqual({ alwaysApply: true, agents: "main" });
	expect(sub.meta).toEqual({ alwaysApply: true, agents: "!{main,omp-lite-reader,omp-lite-left}" });
	expect(main.body).toStartWith("<special_user_requests>");
	for (const part of ["<communication>", "dyslexia", "simple Russian", "address them as \"ты\"", "8 words", "4 sentences", "Bold key points", "lowercase", "short numbered steps", "Keep replies brief", "<workflow>", "exact order", "everything requested", "existing solutions", "smallest change", "minimal new code and tests", "Never guess or offer extras", "Ask before critical additions", "Never infer consent from it", "<control_words>", "agent: \"omp-lite-left\"", "One order, not a mixed message", "Never end a turn with a list of steps", "is not yet an order to change anything"]) expect(main.body).toContain(part);
	expect(main.body).not.toContain("make reasonable assumptions");
	expect(sub.body).not.toContain("<communication>");
	expect(sub.body).not.toContain("<workflow>");
	expect(sub.body).toStartWith("You are an agent in a team of agents.");
	expect(applies(main.meta.agents, "main")).toBe(true);
	for (const name of ["main", "omp-lite-reader", "omp-lite-left"]) expect(applies(sub.meta.agents, name)).toBe(false);
	for (const name of ["task", "sonic", "scout", "sub"]) {
		expect(applies(main.meta.agents, name)).toBe(false);
		expect(applies(sub.meta.agents, name)).toBe(true);
	}
});
