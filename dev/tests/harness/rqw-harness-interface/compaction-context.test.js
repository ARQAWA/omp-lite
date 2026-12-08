import { expect, test } from "bun:test";
import compactionContext from "../../../../src/modules/rqw-harness-interface/compaction-context.js";

const user = (content, extra) => ({ role: "user", content, ...extra });
const assistant = type => ({ role: "assistant", content: [{ type }] });

async function compact(messages, { idle = true, kind = "main", git = async () => ({ code: 0, stdout: " M a.js\n" }) } = {}) {
	const handlers = {}, sent = [];
	compactionContext({ on: (name, fn) => handlers[name] = fn, sendMessage: (...args) => sent.push(args), exec: git });
	await handlers.session_compact({}, { agent: { kind }, isIdle: () => idle, sessionManager: { getSessionId: () => "sid-1", getBranch: () => [{ type: "compaction" }, ...messages.map(message => ({ type: "message", message }))] } });
	return { handlers, sent, text: sent[0]?.[0].content };
}

test("the summary prompt opens with the incremental rule and keeps the ordered sections", async () => {
	const { prompt } = (await compact([])).handlers["session.compacting"]({ messages: [] });
	expect(prompt.startsWith("INCREMENTAL UPDATE RULE")).toBe(true);
	expect(prompt.match(/^## .+$/gm)).toEqual(["## Goal", "## Constraints & Preferences", "## Progress", "## Key Decisions", "## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions", "## Next Steps", "## Critical Context"]);
});

test("after compaction the main agent gets its session id, newest prompts first, git status and archive hints", async () => {
	const messages = [user("first"), user("from agent", { attribution: "agent" }), user("synthetic", { synthetic: true }), user([{ type: "text", text: "a".repeat(3500) + "b".repeat(3500) }]), assistant("text"), user("last")];
	const { sent, text } = await compact(messages, { git: async (...args) => ({ code: 0, stdout: `${JSON.stringify(args)}\n${" M f\n".repeat(60)}` }) });
	expect(sent).toHaveLength(1);
	expect(sent[0]).toEqual([{ customType: "omp-lite.compaction-context", content: text, display: false }, { deliverAs: "nextTurn" }]);
	expect(text).toContain("session_id: sid-1");
	expect(text).toContain(`[1] last\n\n[2] ${"a".repeat(3000)}\n[...cut: full text in archive...]\n${"b".repeat(3000)}\n\n[3] first\n`);
	for (const absent of ["from agent", "synthetic"]) expect(text).not.toContain(absent);
	expect(text).toContain('["git",["status","--short"],{"timeout":5000}]');
	expect(text.match(/^ M f$/gm)).toHaveLength(49);
	expect(text).toContain("(more lines not shown)");
	for (const hint of ['archive.grep(pattern, {sources: ["user", "assistant", "args"], since})', 'archive.transcript("sid-1"', 'archive.messages("sid-1"', "Do not rely on archive.search"]) expect(text).toContain(hint);
});

test("prompts stop at the budget, git failures fall back, and only a working run takes the record mid-turn", async () => {
	const long = Array.from({ length: 6 }, (_, index) => user(`${index}${"y".repeat(7000)}`));
	expect((await compact(long)).text.match(/^\[\d\] /gm)).toEqual(["[1] ", "[2] ", "[3] ", "[4] "]);
	expect((await compact([user("a")], { git: async () => ({ code: 128, stdout: "" }) })).text).toContain("git status --short:\n(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => { throw new Error("no git"); } })).text).toContain("(unavailable: not a git repository)");
	expect((await compact([user("a")], { git: async () => ({ code: 0, stdout: "" }) })).text).toContain("git status --short:\n(clean)");
	expect((await compact([user("a"), assistant("toolCall")], { idle: false })).sent[0][1]).toEqual({ deliverAs: "aside" });
	for (const options of [{ idle: false }, {}]) expect((await compact([user("a"), assistant(options.idle === false ? "text" : "toolCall")], options)).sent[0][1]).toEqual({ deliverAs: "nextTurn" });
	expect((await compact([user("a")], { kind: "sub" })).sent).toEqual([]);
});
