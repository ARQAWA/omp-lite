import { expect, test } from "bun:test";
import compactionContext from "../../../../src/modules/rqw-harness-interface/compaction-context.js";

const TYPE = "omp-lite.compaction-context";
const user = (content, extra) => ({ role: "user", content, ...extra });
const assistant = type => ({ role: "assistant", content: [{ type }] });

async function compact(messages, { idle = true, kind = "main", git = async () => ({ code: 0, stdout: " M a.js\n" }) } = {}) {
	const handlers = {}, sent = [], kept = [];
	compactionContext({ on: (name, fn) => handlers[name] = fn, sendMessage: (...args) => sent.push(args), appendEntry: (...args) => kept.push(args), exec: git });
	await handlers.session_compact({}, { agent: { kind }, isIdle: () => idle, sessionManager: { getSessionId: () => "sid-1", getBranch: () => [{ type: "compaction" }, ...messages.map(message => ({ type: "message", message }))] } });
	return { handlers, sent, kept, text: sent[0]?.[0].content };
}

test("the summary prompt opens with the incremental rule and makes every ordered section mandatory", async () => {
	const { prompt } = (await compact([])).handlers["session.compacting"]({ messages: [] });
	expect(prompt.startsWith("INCREMENTAL UPDATE RULE")).toBe(true);
	expect(prompt.match(/^## .+$/gm)).toEqual(["## Goal", "## Constraints & Preferences", "## Progress", "## Key Decisions", "## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions", "## Next Steps", "## Critical Context"]);
	expect(prompt).toContain("A section with nothing to report keeps its heading and holds the single line `None`.");
	expect(prompt).not.toContain("can be omitted");
});

test("after compaction the main agent gets its session id, newest prompts first, git status and archive hints", async () => {
	const messages = [user("first"), user("from agent", { attribution: "agent" }), user("synthetic", { synthetic: true }), user([{ type: "text", text: "a".repeat(3500) + "b".repeat(3500) }]), assistant("text"), user("last")];
	const { sent, kept, text } = await compact(messages, { git: async (...args) => ({ code: 0, stdout: `${JSON.stringify(args)}\n${" M f\n".repeat(60)}` }) });
	expect(sent).toEqual([[{ customType: TYPE, content: text, display: false }, { deliverAs: "nextTurn" }]]);
	expect(kept).toEqual([[TYPE, text]]);
	expect(text).toContain("session_id: sid-1");
	expect(text).toContain(`[1] last\n\n[2] ${"a".repeat(3000)}\n[...cut: full text in archive...]\n${"b".repeat(3000)}\n\n[3] first\n`);
	for (const absent of ["from agent", "synthetic"]) expect(text).not.toContain(absent);
	expect(text).toContain('["git",["status","--short"]');
	expect(text.match(/^ M f$/gm)).toHaveLength(49);
	expect(text).toContain("(more lines not shown)");
	for (const hint of ['archive.grep(pattern, {sources: ["user", "assistant", "args"], since})', 'archive.transcript("sid-1"', 'archive.messages("sid-1"', "Do not rely on archive.search"]) expect(text).toContain(hint);
});

test("prompts stop at the budget, git failures fall back, and only a working run takes the record mid-turn, without a copy", async () => {
	const long = Array.from({ length: 6 }, (_, index) => user(`${index}${"y".repeat(7000)}`));
	expect((await compact(long)).text.match(/^\[\d\] /gm)).toEqual(["[1] ", "[2] ", "[3] ", "[4] "]);
	expect((await compact([user("a")], { git: async () => ({ code: 128, stdout: "" }) })).text).toContain("git status --short:\n(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => { throw new Error("no git"); } })).text).toContain("(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => ({ code: 0, stdout: "" }) })).text).toContain("git status --short:\n(clean)");
	const working = await compact([user("a"), assistant("toolCall")], { idle: false });
	expect([working.sent[0][1], working.kept]).toEqual([{ deliverAs: "aside" }, []]);
	for (const options of [{ idle: false }, {}]) expect((await compact([user("a"), assistant(options.idle === false ? "text" : "toolCall")], options)).sent[0][1]).toEqual({ deliverAs: "nextTurn" });
	expect((await compact([user("a")], { kind: "sub" })).sent).toEqual([]);
});

test("a resumed session takes the copy as its record once: only after the last compaction and with no record there", async () => {
	const copy = { type: "custom", customType: TYPE, data: "kept" }, record = { type: "custom_message", customType: TYPE };
	const resume = async branch => {
		const run = await compact([], { kind: "sub" });
		run.handlers.session_start({}, { sessionManager: { getBranch: () => branch } });
		return run.sent;
	};
	expect(await resume([{ type: "compaction" }, copy])).toEqual([[{ customType: TYPE, content: "kept", display: false }, { deliverAs: "nextTurn" }]]);
	for (const branch of [[], [{ type: "message" }], [{ type: "compaction" }, copy, record], [copy, { type: "compaction" }]]) expect(await resume(branch)).toEqual([]);
});
