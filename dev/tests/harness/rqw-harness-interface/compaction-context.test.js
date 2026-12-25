import { expect, mock, test } from "bun:test";
import data from "../../../../src/modules/rqw-harness-interface/compaction-context.json";

mock.module("@oh-my-pi/pi-coding-agent/session/messages", () => ({ operatorTitleText: message => message.attribution === "user" ? message.details?.prompt ?? message.content : undefined }));
const { default: compactionContext } = await import("../../../../src/modules/rqw-harness-interface/compaction-context.js");

const TYPE = "omp-lite.compaction-context";
const entry = (at, message) => ({ type: "message", timestamp: new Date(at).toISOString(), message: { timestamp: at, ...message } });
const user = (at, content, attribution = "user") => entry(at, { role: "user", content, attribution });
const agent = (at, text) => entry(at, { role: "assistant", content: [{ type: "text", text }, { type: "toolCall" }] });
const compaction = (at, id) => ({ type: "compaction", id, timestamp: new Date(at).toISOString() });
const summary = timestamp => ({ role: "compactionSummary", timestamp });
const long = () => [agent(1, "a".repeat(70000)), agent(2, "b"), user(3, "да"), compaction(8, "c1")];

function setup(branch, options = {}) {
	const { kind = "main", execute = async () => ({ details: { async: { jobId: "job" } } }) } = options;
	const handlers = {}, notes = [], spawned = [], cancelled = [], ended = [];
	const task = { execute: (_id, input) => { spawned.push(input); return execute(); } };
	const session = { getToolByName: () => task, getGoalModeState: () => options.goal };
	compactionContext({
		pi: { AgentRegistry: { global: () => ({ get: () => ({ session }) }) } },
		on: (name, fn) => handlers[name] = fn,
		appendEntry: (customType, value) => branch.push({ type: "custom", customType, data: value }),
	});
	const ctx = { agent: { id: "Main", kind }, isIdle: () => Boolean(options.idle), abort: () => ended.push("turn"), getAsyncJobSnapshot: () => options.jobs, cancelAsyncJob: id => cancelled.push(id), ui: { notify: text => notes.push(text) }, sessionManager: { getSessionId: () => "sid-1", getBranch: () => [...branch] } };
	return { handlers, notes, spawned, cancelled, ended, send: messages => handlers.context({ messages }, ctx)?.messages, end: event => handlers.agent_end(event, ctx) };
}

test("the summary prompt opens with the incremental rule and makes every ordered section mandatory", () => {
	const { prompt, context } = setup([]).handlers["session.compacting"]();
	expect(prompt.startsWith("INCREMENTAL UPDATE RULE")).toBe(true);
	expect(prompt.match(/^## .+$/gm)).toEqual(["## Goal", "## Constraints & Preferences", "## Progress", "## Key Decisions", "## Rejected Options & Failed Attempts", "## Exact Errors & Open Questions", "## Next Steps", "## Critical Context"]);
	expect(prompt).toContain("A section with nothing to report keeps its heading and holds the single line `None`.");
	expect(prompt).not.toContain("can be omitted");
	for (const part of ["fold any earlier `Turn Context (split turn)`", "quoted in the user's own words with its scope and exceptions"]) expect(prompt).toContain(part);
	expect(context).toHaveLength(3);
	expect(context.join("\n")).not.toContain("##");
	for (const part of ["full scope and exceptions: never narrow or widen it", "Keep user doubt as doubt. An agent proposal, claim or tool result is not the user's approval", "without its output does not prove success"]) expect(context.join("\n")).toContain(part);
});

test("the record holds both sides since the last /clear, oldest first: typed skill lines, form answers, long messages cut", () => {
	const answers = [{ question: "Берём?", answer: "Да" }], form = details => entry(6, { role: "toolResult", toolName: "ask", details });
	const skill = { type: "custom_message", attribution: "user", content: "skill body", details: { prompt: "/skill:x go" } };
	const branch = [user(1, "before clear"), { type: "reset_boundary" }, user(2, "first"), user(3, "from agent", "agent"), skill, agent(5, "answer"), form({ answers }), form({ answers, timedOut: true }), form(), user(7, "a".repeat(15000) + "b".repeat(15000)), compaction(8, "c1")];
	const { content } = setup(branch).send([summary(8)])[1];
	expect(content).toContain(`\n<owner>\nfirst\n</owner>\n<owner>\n/skill:x go\n</owner>\n<agent>\nanswer\n</agent>\n<owner>\n${JSON.stringify({ answers })}\n</owner>\n<owner>\n${"a".repeat(10000)}${data.cut}${"b".repeat(10000)}\n</owner>\n`);
	for (const absent of ["before clear", "from agent", "skill body", "{reader}", "{talk}", data.reader]) expect(content).not.toContain(absent);
});

test("past the budget an answered agent text keeps its end, another drops out; past the limit the oldest turns go", () => {
	const record = branch => setup([...branch, compaction(8, "c1")]).send([summary(8)])[1].content;
	const short = record([user(1, "first"), agent(2, "x".repeat(300)), agent(3, "y".repeat(70000)), user(4, "да")]);
	expect(short).toContain(`<agent>\n${data.cut}${"y".repeat(800)}\n</agent>\n<owner>\nда\n</owner>`);
	for (const absent of ["y".repeat(801), "x".repeat(300)]) expect(short).not.toContain(absent);
	const capped = record(Array.from({ length: 6 }, (_, index) => user(1, `${index}${"y".repeat(18999)}`)));
	expect(capped.match(/^\dy/gm)).toEqual(["2y", "3y", "4y", "5y"]);
	expect(capped).toContain(`${data.cut}\n<owner>\n2y`);
});

test("every request carries the same record at the same place, and the session file keeps one copy per compaction", () => {
	const branch = [user(1, "first"), { type: "custom", customType: TYPE, data: "old copy" }, compaction(8, "c1")], { send, notes } = setup(branch);
	const old = [summary(8), { role: "assistant", timestamp: 5 }, { role: "user", timestamp: 7 }], answer = { role: "assistant", timestamp: 9 };
	const requests = [old, [...old, answer], [...old, answer, { role: "user", timestamp: 6 }, { role: "user", timestamp: 10 }]].map(send);
	for (const request of requests) expect([request.findIndex(message => message.customType === TYPE), request[3]]).toEqual([3, requests[0][3]]);
	expect(requests[0][3]).toMatchObject({ role: "custom", display: false, attribution: "agent", timestamp: 8 });
	branch.push(user(11, "later"), compaction(12, "c2"));
	expect(send([summary(12)])[1].content).toContain("later");
	// A model that cannot read the newest compaction gets the older summary and its own record.
	expect(send([summary(8)])[1].content).toBe(requests[0][3].content);
	expect(branch.filter(item => item.customType === TYPE && item.data.compaction).map(item => item.data.compaction)).toEqual(["c1", "c2"]);
	expect(notes).toEqual([1, 2].map(count => data.seen.replace("{owner}", count)));
	for (const request of [setup(branch).send([{ role: "user", timestamp: 9 }]), setup(branch, { kind: "sub" }).send([summary(8)]), setup(branch).send([summary(7)])]) expect(request).toBeUndefined();
});

test("a talk that does not fit raises one reader per compaction, and only a working agent raises it", async () => {
	const branch = long(), options = { idle: true }, { send, spawned, cancelled, notes } = setup(branch, options);
	const { content } = send([summary(8)])[1];
	expect(content).toContain(data.reader);
	expect([branch.length, notes, spawned]).toEqual([4, [], []]);
	options.idle = false;
	for (let step = 0; step < 2; step++) expect(send([summary(8)])[1].content).toBe(content);
	await Bun.sleep(0);
	expect(spawned).toEqual([{ agent: "omp-lite-left", name: "WhatIsLeft", task: data.task.replace("{session}", "sid-1") }]);
	expect([branch.length, notes, cancelled]).toEqual([5, [data.long], []]);
	branch.push(compaction(12, "c2"));
	send([summary(12)]);
	expect([spawned.length, cancelled]).toEqual([2, ["job"]]);
	const fits = setup([user(1, "a"), compaction(8, "c1")]);
	fits.send([summary(8)]);
	expect(fits.spawned).toEqual([]);
	const broken = setup(long(), { execute: async () => { throw new Error("no agent"); } });
	broken.send([summary(8)]);
	await Bun.sleep(0);
	expect(broken.notes).toEqual([data.long, `${data.failed}: Error: no agent`]);
});

test("a finished turn that waits only for the reader ends quietly", async () => {
	const options = {}, { send, end, ended, cancelled } = setup(long(), options);
	send([summary(8)]);
	await Bun.sleep(0);
	const quiet = (running, { pending = [], awaitingAsyncWork = true, ...state } = {}) => {
		const before = ended.length;
		Object.assign(options, { idle: true, goal: undefined, jobs: { running: running.map(id => ({ id })), delivery: { pendingJobIds: pending } } }, state);
		end({ awaitingAsyncWork });
		return ended.length > before;
	};
	expect([quiet(["job"]), quiet([], { pending: ["job"] })]).toEqual([true, true]);
	const open = [quiet(["job", "worker"]), quiet(["job"], { pending: ["worker"] }), quiet(["worker"]), quiet(["job"], { goal: { enabled: true } }), quiet(["job"], { idle: false }), quiet(["job"], { awaitingAsyncWork: false }), quiet(["job"], { jobs: null })];
	expect(open).toEqual(open.map(() => false));
	expect(cancelled).toEqual([]);
	// The turn ended while the task was starting: nothing would hold its report back, so this reader goes.
	const late = {}, slow = setup(long(), late);
	slow.send([summary(8)]);
	late.idle = true;
	await Bun.sleep(0);
	expect(slow.cancelled).toEqual(["job"]);
});
