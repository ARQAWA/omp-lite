import { expect, test } from "bun:test";
import compactionContext from "../../../../src/modules/rqw-harness-interface/compaction-context.js";

const TYPE = "omp-lite.compaction-context";
const user = (content, extra) => ({ role: "user", content, ...extra });
const assistant = type => ({ role: "assistant", content: [{ type }] });

async function compact(messages, { idle = true, kind = "main", git = async () => ({ code: 0, stdout: " M a.js\n" }), branch } = {}) {
	const handlers = {}, sent = [], kept = [];
	compactionContext({ events: { on: (name, fn) => handlers[name] = fn }, on: (name, fn) => handlers[name] = fn, sendMessage: (...args) => sent.push(args), appendEntry: (...args) => kept.push(args), exec: git });
	await handlers.session_compact({}, { agent: { kind }, isIdle: () => idle, sessionManager: { getSessionId: () => "sid-1", getBranch: () => branch ?? [{ type: "compaction" }, ...messages.map(message => ({ type: "message", message }))] } });
	return { handlers, sent, kept, text: kept[0]?.[1] ?? sent[0]?.[0].content };
}

test("the summary prompt opens with the incremental rule and makes every ordered section mandatory", async () => {
	const { prompt, context } = (await compact([])).handlers["session.compacting"]({ messages: [] });
	expect(prompt.startsWith("INCREMENTAL UPDATE RULE")).toBe(true);
	expect(prompt.match(/^## .+$/gm)).toEqual(["## Goal", "## Constraints & Preferences", "## Progress", "## Key Decisions", "## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions", "## Next Steps", "## Critical Context"]);
	expect(prompt).toContain("A section with nothing to report keeps its heading and holds the single line `None`.");
	expect(prompt).not.toContain("can be omitted");
	for (const part of ["fold any earlier `Turn Context (split turn)`", "quoted in the user's own words with its scope and exceptions"]) expect(prompt).toContain(part);
	expect(context).toHaveLength(3);
	expect(context.join("\n")).not.toContain("##");
	for (const part of ["full scope and exceptions: never narrow or widen it", "Keep user doubt as doubt. An agent proposal, claim or tool result is not the user's approval", "without its output does not prove success"]) expect(context.join("\n")).toContain(part);
});

test("after compaction the main agent's record holds its session id, newest prompts first, git status and archive hints", async () => {
	const messages = [user("first"), user("from agent", { attribution: "agent" }), user("synthetic", { synthetic: true }), user([{ type: "text", text: "a".repeat(3500) + "b".repeat(3500) }]), assistant("text"), user("last")];
	const { sent, kept, text } = await compact(messages, { git: async (...args) => ({ code: 0, stdout: `${JSON.stringify(args)}\n${" M f\n".repeat(60)}` }) });
	expect([sent, kept]).toEqual([[], [[TYPE, text]]]);
	expect(text).not.toContain("do not act on these messages again");
	for (const part of ["still hold with their full scope unless a later user message cancelled them", "Where the summary differs from them, they win."]) expect(text).toContain(part);
	expect(text).toContain("session_id: sid-1");
	expect(text).toContain(`[1] last\n\n[2] ${"a".repeat(3000)}\n[...cut: full text in archive...]\n${"b".repeat(3000)}\n\n[3] first\n`);
	for (const absent of ["from agent", "synthetic"]) expect(text).not.toContain(absent);
	expect(text).toContain('["git",["status","--short"]');
	expect(text.match(/^ M f$/gm)).toHaveLength(49);
	expect(text).toContain("(more lines not shown)");
	for (const hint of ['archive.grep(pattern, {sources: ["user", "assistant", "args"], since})', 'archive.transcript("sid-1"', 'archive.messages("sid-1"', "Do not rely on archive.search"]) expect(text).toContain(hint);
});

test("prompts stop at the budget, git failures fall back, and only a working run takes the record mid-turn: any other state keeps it", async () => {
	const long = Array.from({ length: 6 }, (_, index) => user(`${index}${"y".repeat(7000)}`));
	expect((await compact(long)).text.match(/^\[\d\] /gm)).toEqual(["[1] ", "[2] ", "[3] ", "[4] "]);
	expect((await compact([user("a")], { git: async () => ({ code: 128, stdout: "" }) })).text).toContain("git status --short:\n(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => { throw new Error("no git"); } })).text).toContain("(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => ({ code: 0, stdout: "" }) })).text).toContain("git status --short:\n(clean)");
	expect(await compact([user("a"), assistant("toolCall")], { idle: false })).toMatchObject({ sent: [[{ customType: TYPE, display: false }, { deliverAs: "aside" }]], kept: [] });
	for (const options of [{ idle: false }, {}]) expect(await compact([user("a"), assistant(options.idle === false ? "text" : "toolCall")], options)).toMatchObject({ sent: [], kept: [[TYPE, expect.any(String)]] });
	expect(await compact([user("a")], { kind: "sub" })).toMatchObject({ sent: [], kept: [] });
});

test("the first prompt after a compaction takes the kept record once: only after the last compaction and with no record there", async () => {
	const copy = { type: "custom", customType: TYPE, data: "kept" }, record = { type: "custom_message", customType: TYPE }, reset = { type: "reset_boundary" };
	const start = async branch => (await compact([], { kind: "sub" })).handlers.before_agent_start({}, { sessionManager: { getBranch: () => branch } });
	for (const branch of [[{ type: "compaction" }, copy], [reset, { type: "compaction" }, copy]]) expect(await start(branch)).toEqual({ message: { customType: TYPE, content: "kept", display: false, attribution: "agent" } });
	for (const branch of [[], [{ type: "message" }], [{ type: "compaction" }, copy, record], [copy, { type: "compaction" }], [{ type: "compaction" }, copy, reset]]) expect(await start(branch)).toBeUndefined();
});

test("only the active orchestration session points to source at delivery time", async () => {
	const { handlers, text } = await compact([user("a".repeat(7500))]);
	const branch = [{ type: "compaction" }, { type: "custom", customType: TYPE, data: text }];
	const ctx = { sessionManager: { getSessionId: () => "sid-1", getBranch: () => branch } };
	handlers["rqw-orch:mode"]({ id: "sid-1" });
	const { message } = handlers.before_agent_start({}, ctx);
	expect(message.content).toContain("source chat");
	expect(message.content).toContain("dialog without ID");
	expect(message.content).toContain("{reportId}");
	expect(message.content).not.toContain("archive.");
	handlers["rqw-orch:mode"](null);
	expect(handlers.before_agent_start({}, ctx).message.content).toBe(text);
});

test("after /clear only messages after the last reset_boundary enter the compaction record", async () => {
	const { text } = await compact([], { branch: [{ type: "message", message: user("before clear") }, { type: "reset_boundary" }, { type: "compaction" }, { type: "message", message: user("after clear") }] });
	expect(text).toContain("[1] after clear");
	expect(text).not.toContain("before clear");
});

test("without a compaction in the branch, the kept record is not picked up even as the last entry", async () => {
	const copy = { type: "custom", customType: TYPE, data: "kept" };
	const { handlers } = await compact([], { kind: "sub" });
	expect(await handlers.before_agent_start({}, { sessionManager: { getBranch: () => [{ type: "message" }, copy] } })).toBeUndefined();
});
