import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import orch from "../../../../src/modules/rqw-orch/index.js";
import core from "../../../../src/modules/rqw-system-core/index.js";

function setup(extension = orch) {
	const hooks = {}, commands = {}, listeners = {}, notices = [], tools = {};
	const field = () => ({ int: field, optional: field, strict: field });
	const jobs = [], runs = [], released = [], branch = [], children = new Map();
	let serial = 0;
	const artifacts = new Map();
	const sessionManager = {
		getSessionId: () => "one", getSessionFile: () => "/session.jsonl", getBranch: () => branch,
		getArtifactsDir() {}, getArtifactManager() {},
		async saveArtifact(text) { const id = String(artifacts.size); artifacts.set(id, text); return id; },
		async getArtifactPath(id) { return artifacts.has(id) ? id : null; }, getStorage: () => ({ readText: id => artifacts.get(id) }),
	};
	const models = ["gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"].map(id => ({
		provider: "openai-codex", id, thinking: { efforts: ["low", "medium", "high", "xhigh", "max"] },
	}));
	async function respond(request, id) {
		runs.push(request);
		const [resolvedModelIdentity, resolvedThinkingLevel] = children.get(id).split(":");
		const coordinator = request.agent === "rqw-orch-coordinator" || request.agent.name === "rqw-orch-coordinator";
		const answer = coordinator ? await sdk.decide(request) : await sdk.answer(request);
		return { resolvedModelIdentity, resolvedThinkingLevel, ...answer };
	}
	const sdk = {
		taskEffortCeiling: () => "max", softRequestBudgetFor: () => ({}),
		cfgTaskMaxConcurrency: { get: () => 4 },
		mapWithConcurrencyLimitAllSettled: async (tasks, _limit, run) => ({ results: await Promise.allSettled(tasks.map(run)) }),
		decide: () => result(batch()),
		AgentLifecycleManager: { global: () => ({ release: id => { released.push(id); children.delete(id); } }) },
		resolveEffectiveSubagentPolicy: request => ({
			effectiveAgent: request.session.getSessionAgents().find(a => a.name === request.agent), structured: true, modelOverride: [request.perCallModel],
		}),
		reserveStructuredSubagentId: () => `child${++serial}`,
		async runStructuredSubagent(request) {
			children.set(request.identity.id, request.perCallModel);
			return { result: await respond(request, request.identity.id) };
		},
		runSubagentFollowUpTurn: request => respond(request, request.id),
		applyReplace(text, { old_string, new_string }) {
			return text.split(old_string).length !== 2 ? { error: "Not unique" } : { content: text.replace(old_string, new_string) };
		},
		writeFileAtomicallySync: (path, text, mode) => sdk.publish(path, text, { mode }), publish: writeFileSync,
		async assertEditableFile() {},
		normalizeToLF: text => text.replaceAll("\r\n", "\n"), detectLineEnding: () => "\n", restoreLineEndings: text => text,
		resolveApproval: () => ({ policy: "allow" }), approvalRestrictions() {}, resolveApprovalFromContext: () => ({}),
	};
	const ctx = {
		agent: { kind: "main", id: "Main" }, mode: "tui", hasUI: true, isIdle: () => true, sessionManager,
		model: { provider: "openai-codex", id: "gpt-6.3-astra" }, sessionModes: { getState: () => ({ plan: { status: "inactive" } }) },
		modelRegistry: {}, models: { list: () => models, current: () => ctx.model }, ui: { notify: text => notices.push(text), confirm: async () => true },
		startAsyncJob(_label, run) {
			const controller = new AbortController(), updates = [];
			jobs.push({ controller, updates, run: () => run({ signal: controller.signal, reportProgress: text => updates.push(text) }) });
			return String(jobs.length);
		},
		cancelAsyncJob(id) { jobs[Number(id) - 1].controller.abort(); },
	};
	let enabled = ["bash", "task", "grep", "edit", "write"], mounted = ["grep"];
	const session = {
		subscribe(fn) { session.listener = fn; return () => { session.listener = undefined; }; },
		agent: { addBeforeModelCall(fn) { session.gate = fn; return () => { session.gate = undefined; }; } },
		sessionManager, settings: {}, costGate: {}, getPlanModeState() {}, getMountedToolCommandNames: () => mounted, getToolByName: name => ({ name }),
		setActiveToolPresentation(names, mounts) { enabled = names; mounted = mounts; },
	};
	const pi = {
		zod: { string: field, number: field, object: field, enum: field, array: field, union: field },
		registerTool: tool => { tools[tool.name] = tool; },
		pi: { AgentRegistry: { global: () => ({ get: id => id === "Main" ? { session } : children.get(id) }) } },
		appendEntry: (customType, data) => branch.push({ id: crypto.randomUUID(), type: "custom", customType, data }),
		events: { on: (key, fn) => listeners[key] = fn, emit: (key, value) => listeners[key](value) },
		on: (name, fn) => (hooks[name] ??= []).push(fn), registerCommand: (name, spec) => commands[name] = spec.handler,
		getThinkingLevel: () => "xhigh", getActiveTools: () => enabled,
		setActiveTools(names) { enabled = [...names, "report_issue"]; mounted = []; },
	};
	core(pi);
	extension(pi, async () => sdk);
	async function emit(name, event) {
		let result;
		for (const fn of hooks[name]) result = await fn(event, ctx) ?? result;
		return result;
	}
	const call = (input, name = "orchestrator") => tools[name].execute("call", input, undefined, undefined, ctx);
	return {
		pi, ctx, session, notices, emit, call, tools, mode: command => commands.orch(command, ctx), sdk, runs, jobs, released, branch, artifacts,
		source: async (view, offset) => data(await call({ view, offset }, "source")),
	};
}

const start = { action: "start", message: "Trace login in app and cite files." };
const step = { role: "engineering", task: "Trace the login flow" };
const batch = (to = "main", tasks = [step], refs = []) => ({ to, tasks, refs, message: "" });

const text = response => response.content[0].text;
const data = response => JSON.parse(text(response));
const report = { status: "done", blocker: "", blockingConflicts: [], card: "Handler found", report: "app:10" };
const result = data => ({ exitCode: 0, output: "truncated", structuredOutput: { status: "valid", data } });
const execute = { ...start, message: "Rename old to new", writeFiles: ["a", "b"] };
const replace = { id: "1", old_string: "old", new_string: "new" };
const create = { id: "2", old_string: "", new_string: "full text" };
async function project(run) {
	const env = setup(), root = realpathSync(mkdtempSync(join(tmpdir(), "rqw-orch-")));
	try {
		env.ctx.cwd = root;
		writeFileSync(join(root, "a"), "old\n");
		await env.mode("on");
		await run({ ...env, path: name => join(root, name), read: name => readFileSync(join(root, name), "utf8") });
	} finally { rmSync(root, { recursive: true }); }
}

test("execute binds the approved files to IDs, applies and reads back edits and creations", () => project(async ({ ctx, sdk, call, jobs, read, tools, source }) => {
	expect(tools.orchestrator.approval(execute)).toEqual({ tier: "write", policy: "allow" });
	let prompt;
	ctx.ui.confirm = async (_, question) => { prompt = question; return true; };
	sdk.answer = () => result({ ...report, changes: [replace, create] });
	await call(execute);
	expect(prompt).toContain('edit "a"\ncreate "b"');
	const response = JSON.parse(await jobs[0].run());
	expect(response.changes).toEqual({ applied: ["a", "b"], remaining: [] });
	const [delivered] = response.reports;
	expect(delivered.data).toStrictEqual(report);
	const original = await source({ reportId: delivered.id });
	expect(JSON.parse(original.text)).toStrictEqual({ ...report, changes: [replace, create] });
	expect((await Bun.file(join(ctx.cwd, "b")).stat()).mode & 0o777).toBe(0o666 & ~process.umask());
	expect([read("a"), read("b")]).toEqual(["new\n", "full text"]);
}));

test("unsafe targets, denied permission and owner refusal never reach a model", () => project(async ({ ctx, sdk, call, jobs, path }) => {
	symlinkSync(path("a"), path("link"));
	symlinkSync(ctx.cwd, path("dir"));
	for (const file of ["../escape", "link", "dir/out", path("a"), "local://x", "a"]) {
		expect((await call({ ...execute, writeFiles: ["a", file] })).isError).toBe(true);
	}
	ctx.ui.confirm = async () => false;
	expect(text(await call(execute))).toContain("not approved");
	ctx.ui.confirm = async () => true;
	sdk.resolveApproval = () => ({ policy: "deny" });
	expect(text(await call(execute))).toContain("denied");
	expect(jobs).toHaveLength(0);
}));

test("bad replacement, unknown ID or stale second target prevents the first write", () => project(async ({ sdk, call, jobs, read, path }) => {
	writeFileSync(path("b"), "old");
	for (const change of [{ ...replace, id: "2", old_string: "missing" }, { ...replace, id: "3" }, { ...replace, id: "2" }]) {
		sdk.answer = () => result({ ...report, changes: [replace, change] });
		await call(execute);
		if (jobs.length === 3) writeFileSync(path("b"), "external");
		expect(JSON.parse(await jobs.at(-1).run()).state).toBe("blocked");
		expect(read("a")).toBe("old\n");
	}
}));

test("a new OMP prompt after confirmation stops publication", () => project(async ({ sdk, call, jobs, read }) => {
	sdk.answer = () => {
		sdk.resolveApproval = () => ({ policy: "prompt", source: "restriction", reason: "Restricted folder" });
		return result({ ...report, changes: [replace] });
	};
	await call(execute);
	expect(JSON.parse(await jobs[0].run()).blocker).toContain("New approval required");
	expect(read("a")).toBe("old\n");
}));

test("an external edit during the OMP write survives publication", () => project(async ({ sdk, call, jobs, path, read }) => {
	sdk.answer = () => result({ ...report, changes: [replace] });
	sdk.publish = (file, text) => { writeFileSync(path("a"), "other"); writeFileSync(file, text); };
	await call(execute);
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "blocked", changes: { applied: [], remaining: ["a"] } });
	expect(read("a")).toBe("other");
}));

test("a race between writes reports the exact remainder without overwriting it", () => project(async ({ sdk, call, jobs, path, read }) => {
	sdk.answer = () => result({ ...report, changes: [replace, create] });
	sdk.publish = (file, text) => { writeFileSync(file, text); writeFileSync(path("b"), "other"); };
	await call(execute);
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "blocked", changes: { applied: ["a"], remaining: ["b"] } });
	expect([read("a"), read("b")]).toEqual(["new\n", "other"]);
}));

test("parallel research -> same dispatcher -> engineering receives both originals; main gets only the final", async () => {
	const { mode, sdk, runs, call, jobs, session, source, released } = setup();
	await mode("on");
	const { id } = data(await call(start));
	const first = { ...step, role: "research", task: "Trace login" };
	let concurrent = 0, peak = 0;
	sdk.decide = request => {
		if (!request.id) return result(batch("dispatcher", [first, { ...first, task: "Trace proxy" }]));
		const { evidence } = JSON.parse(request.message);
		expect(evidence.map(e => e.data.report)).toEqual(["Trace login", "Trace proxy"]);
		return result(batch("main", [step], evidence.map(e => e.id)));
	};
	sdk.answer = async request => {
		peak = Math.max(peak, ++concurrent);
		await Promise.resolve();
		concurrent--;
		return result({ ...report, report: JSON.parse(request.assignment).task });
	};
	const final = JSON.parse(await jobs[0].run());
	expect(peak).toBe(2);
	expect(runs.map(r => r.identity?.id ?? r.id)).toEqual(["child1", "child2", "child3", "child1", "child4"]);
	expect(runs[0]).toMatchObject({ perCallModel: "openai-codex/gpt-6.3-astra:low", keepAlive: true });
	expect(runs[0].session.getSessionAgents().map(a => a.tools)).toEqual([["read", "grep", "glob", "yield"], ["yield"]]);
	expect(runs[1]).toMatchObject({ perCallModel: "openai-codex/gpt-6.1-terra:medium", keepAlive: false });
	expect(runs[4]).toMatchObject({ perCallModel: "openai-codex/gpt-6.1-terra:high", keepAlive: false });
	expect(runs[4].session).toMatchObject({ restrictToolNames: true, enableMCP: false, enableIrc: false, costGate: session.costGate });
	expect(JSON.parse(runs[4].assignment).evidence).toEqual(JSON.parse(runs[3].message).evidence);
	expect(final.state).toBe("done");
	expect(final.reports.map(r => r.data.report)).toEqual([step.task]);
	expect(await source("status")).not.toHaveProperty("metrics");
	expect(final.reports[0]).not.toHaveProperty("card");
	expect(JSON.parse((await source({ dialogOrderId: id })).text).map(r => r.role)).toEqual(["orchestrator", "main"]);
	await mode("off");
	expect(released).toEqual(["child1"]);
});

test("reply resumes a parked dispatcher for one approved proposal; approval never carries over", () => project(async ({ ctx, mode, call, sdk, runs, jobs, read, source }) => {
	let confirms = 0;
	ctx.ui.confirm = (_, question) => { confirms++; return question.includes(execute.message); };
	sdk.answer = () => result(report);
	const { id } = data(await call(start));
	await jobs[0].run();
	const reply = { ...execute, action: "reply", id };
	await call(reply);
	sdk.answer = () => result({ ...report, changes: [replace] });
	const final = JSON.parse(await jobs[1].run());
	expect(final.changes).toEqual({ applied: ["a"], remaining: [] });
	expect(read("a")).toBe("new\n");
	expect(runs[2].id).toBe(runs[0].identity.id);
	expect(JSON.parse(runs[3].assignment)).toMatchObject({
		previousMessages: [start.message], currentMessage: execute.message, kind: "execute",
		ownerApprovedFiles: [{ id: "1", path: "a", operation: "edit" }, { id: "2", path: "b", operation: "create" }],
	});
	await call({ action: "reply", id, message: "Read only" });
	await jobs[2].run();
	expect(JSON.parse(runs[5].assignment)).not.toHaveProperty("ownerApprovedFiles");
	expect(read("a")).toBe("new\n");
	expect(confirms).toBe(1);
	expect(JSON.parse((await source("dialog")).text).some(row => row.message.changes?.applied[0] === "a")).toBe(true);
}));

test("a clarification in flight invalidates the approved proposal", () => project(async ({ call, sdk, jobs, read }) => {
	const { id } = data(await call(execute));
	const reply = { action: "reply", id, message: "Do not write" };
	let early, queued;
	sdk.answer = async () => {
		early = await call({ ...reply, writeFiles: ["a"] });
		queued = data(await call(reply));
		return result({ ...report, changes: [replace] });
	};
	const final = JSON.parse(await jobs[0].run());
	expect(early.isError).toBe(true);
	expect(queued.state).toBe("queued");
	expect(final.state).toBe("blocked");
	expect(final.undelivered).toEqual(reply);
	expect(read("a")).toBe("old\n");
}));

test("a reasoned refusal survives an empty card and never publishes the proposal", () => project(async ({ call, sdk, jobs, source, read }) => {
	const refusal = { ...report, status: "blocked", card: "", blocker: "Conflicting limits", changes: [replace] };
	sdk.answer = () => result(refusal);
	await call(execute);
	const final = JSON.parse(await jobs[0].run());
	expect(final).toMatchObject({ state: "blocked", blocker: refusal.blocker });
	expect(final.reports[0].data).toEqual(refusal);
	expect(JSON.parse((await source({ reportId: final.reports[0].id })).text)).toEqual(refusal);
	expect(read("a")).toBe("old\n");
}));

test("a finding in a completed audit reaches main without blocking the order", async () => {
	const { mode, call, sdk, jobs, source } = setup();
	await mode("on");
	const finding = { ...report, card: "One error", report: "log:17: the dispatcher omitted refs." };
	sdk.answer = () => result(finding);
	await call({ action: "start", message: "Audit the log" });
	const final = JSON.parse(await jobs[0].run());
	expect(final.state).toBe("done");
	expect(final.reports[0].data.blockingConflicts).toEqual([]);
	expect(JSON.parse((await source({ reportId: final.reports[0].id })).text)).toEqual(finding);
});

test("questions, replies, objections and errors reach the inbox, not internal assignments", async () => {
	const { call, mode, jobs, sdk, source, runs } = setup();
	await mode("on");
	sdk.decide = () => result({ ...batch("ask", []), message: "Which module?" });
	const { id } = data(await call(start));
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "waiting", message: "Which module?" });
	await call({ action: "reply", id, message: "app" });
	sdk.decide = () => result(batch("dispatcher", [step, step]));
	let i = 0;
	sdk.answer = () => i++ ? { exitCode: 1, error: "refused" } : result({ ...report, blockingConflicts: ["contradiction"] });
	const final = JSON.parse(await jobs[1].run());
	expect(final).toMatchObject({ state: "blocked", blocker: "contradiction; Worker failed: refused" });
	expect(final.reports[0].data.blockingConflicts).toEqual(["contradiction"]);
	expect(runs).toHaveLength(4);
	expect((await source("dialog")).text).toContain("contradiction; Worker failed: refused");
	await call({ action: "reply", id, message: "Forward the objection" });
	sdk.decide = () => result(batch("main", [], [final.reports[0].id]));
	expect(JSON.parse(await jobs[2].run())).toMatchObject({ state: "blocked", blocker: "contradiction" });
});

test("preflight rejects invalid batches, foreign refs, unavailable roles, substitutions and ceilings", async () => {
	for (const proposal of [batch("main", []), batch("main", [step], ["foreign"]), batch("main", [step, { ...step, role: "unknown" }]), batch("main", [step, { ...step, role: "research" }])]) {
		const { mode, sdk, jobs, runs, call, ctx } = setup();
		await mode("on");
		ctx.models.list()[0].thinking.efforts = ["high"];
		sdk.decide = () => result(proposal);
		await call(start);
		expect(JSON.parse(await jobs[0].run()).state).toBe("blocked");
		expect(runs).toHaveLength(1);
	}
	for (const wrong of [{ resolvedModelIsFallback: true }, { resolvedThinkingLevel: "high" }, { resolvedModelIdentity: "unknown" }]) {
		const { mode, sdk, jobs, runs, call } = setup();
		await mode("on");
		sdk.decide = () => ({ ...result(batch()), ...wrong });
		await call(start);
		expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "failed", error: expect.stringContaining("Expected") });
		expect(runs).toHaveLength(1);
		sdk.taskEffortCeiling = () => "minimal";
		expect(text(await call(start))).toContain("Effort exceeds");
	}
});

test("a sixth dispatcher turn completes without a worker or runtime cap", async () => {
	const { mode, sdk, jobs, runs, call } = setup();
	await mode("on");
	let turns = 0;
	sdk.decide = () => result(batch(++turns === 6 ? "main" : "dispatcher"));
	sdk.answer = () => result(report);
	await call(start);
	expect(JSON.parse(await jobs[0].run()).state).toBe("done");
	expect(runs).toHaveLength(12);
	expect(runs.every(r => r.maxRuntimeMs === 0)).toBe(true);
});

test("the dispatcher selects six exact profiles; only a new order picks up JSON changes", async () => {
	const root = mkdtempSync(join(tmpdir(), "rqw-profiles-"));
	try {
		cpSync(join(import.meta.dir, "../../../../src/modules/rqw-orch"), root, { recursive: true });
		const { mode, sdk, jobs, runs, call } = setup((await import(join(root, "index.js"))).default);
		await mode("on");
		const path = join(root, "profiles.json");
		const config = JSON.parse(readFileSync(path, "utf8"));
		const original = { ...config.workers };
		const expected = {
			research: "gpt-6.1-terra:medium", engineering: "gpt-6.1-terra:high", deep: "gpt-6.1-terra:xhigh",
			extended: "gpt-6.1-terra:max", review: "gpt-6.2-sol:low", expert: "gpt-6.2-sol:medium",
		};
		expect(Object.keys(config.workers).sort()).toEqual(Object.keys(expected).sort());
		sdk.answer = () => result(report);
		let id;
		for (const [role, selector] of Object.entries(expected)) {
			sdk.decide = () => result(batch("main", [{ ...step, role }]));
			id = data(await call(start)).id;
			expect(JSON.parse(await jobs.at(-1).run()).state).toBe("done");
			expect(runs.at(-1).perCallModel).toBe("openai-codex/" + selector);
			expect(JSON.parse(runs.at(-1).assignment).assignedProfile).toBe("openai-codex/" + selector);
		}
		config.workers.expert = config.workers.deep;
		config.dispatcher = config.workers.research;
		writeFileSync(path, JSON.stringify(config));
		await call({ action: "reply", id, message: "Continue" });
		await jobs.at(-1).run();
		expect(runs.at(-1).perCallModel).toBe("openai-codex/gpt-6.2-sol:medium");
		expect(JSON.parse(runs.at(-4).assignment).workerProfiles).toEqual(original);
		expect(JSON.parse(runs.at(-2).message)).not.toHaveProperty("workerProfiles");
		await call(start);
		await jobs.at(-1).run();
		expect(JSON.parse(runs.at(-2).assignment).workerProfiles).toEqual(config.workers);
		expect(JSON.parse(runs.at(-1).assignment)).not.toHaveProperty("workerProfiles");
		expect(runs.slice(-2).map(r => r.perCallModel)).toEqual([config.dispatcher, config.workers.expert]);
	} finally { rmSync(root, { recursive: true }); }
});

test("a queued reply reaches the same dispatcher once or is explicitly returned", async () => {
	for (const fail of [false, true]) {
		const { mode, sdk, jobs, runs, call, source } = setup();
		await mode("on");
		const { id } = data(await call(start));
		const reply = { action: "reply", id, message: "Also check headers" };
		sdk.answer = async () => {
			await call(reply);
			return result({ ...report, blocker: fail ? "Missing evidence" : "" });
		};
		sdk.decide = request => result(request.id ? batch("main", [], JSON.parse(request.message).evidence.map(r => r.id)) : batch());
		const final = JSON.parse(await jobs[0].run());
		if (fail) {
			expect(final).toMatchObject({ state: "blocked", undelivered: reply });
			expect(JSON.parse((await source({ dialogOrderId: id })).text)[0].message.undelivered).toEqual(reply);
		} else {
			expect(JSON.parse(runs[2].message).delegate).toEqual({ currentMessage: reply.message, kind: "worker" });
			expect(final.reports[0].data).toEqual(report);
		}
	}
});

test("a queued clarification is current, not duplicated in worker history", async () => {
	const { mode, sdk, jobs, runs, call } = setup();
	await mode("on");
	const { id } = data(await call(start));
	sdk.answer = () => result(report);
	await call({ action: "reply", id, message: "Only app" });
	expect(JSON.parse(await jobs[0].run()).state).toBe("done");
	expect(JSON.parse(runs[1].assignment)).toMatchObject({ previousMessages: [start.message], currentMessage: "Only app" });
});

test("a clarification during worker preflight supersedes an unsent assignment", async () => {
	const { mode, sdk, jobs, runs, call } = setup();
	await mode("on");
	const { id } = data(await call(start));
	const resolve = sdk.resolveEffectiveSubagentPolicy;
	sdk.resolveEffectiveSubagentPolicy = async request => {
		if (request.assignment === "worker") await call({ action: "reply", id, message: "Need clarification" });
		return resolve(request);
	};
	sdk.decide = request => result(request.id ? { ...batch("ask", []), message: "Which part?" } : batch());
	expect(JSON.parse(await jobs[0].run()).state).toBe("waiting");
	expect(runs.map(r => r.identity?.id ?? r.id)).toEqual(["child1", "child1"]);
});

test("no success or write on invalid yield, conflict, refusal or multiple proposals", () => project(async ({ sdk, jobs, call, read }) => {
	for (const answer of [{ ...result(report), structuredOutput: { status: "invalid" } }, result({ ...report, blockingConflicts: ["two answers"], changes: [replace] }), result({ ...report, status: "blocked", changes: [replace] })]) {
		sdk.answer = () => answer;
		await call(execute);
		expect(JSON.parse(await jobs.at(-1).run()).state).toBe("blocked");
	}
	for (const tasks of [[], [step, step]]) {
		sdk.decide = () => result({ ...batch("main", tasks), message: "Proposed code" });
		await call(execute);
		expect(JSON.parse(await jobs.at(-1).run()).blocker).toContain("single proposal");
	}
	expect(read("a")).toBe("old\n");
}));

test("old sessions expose report IDs and final replies, not internal assignments", async () => {
	const { pi, ctx, mode, source } = setup();
	const original = JSON.stringify({ status: "done", card: "Found", conflicts: [], blocker: "", report: "app:10" });
	const artifact = await ctx.sessionManager.saveArtifact(original);
	const pointer = { artifact, digest: Bun.SHA256.hash(original, "hex") };
	const order = { session: "one", order: "old" };
	pi.appendEntry("rqw-orch", { ...order, role: "coordinator", message: { action: "next", task: "internal" } });
	pi.appendEntry("rqw-orch", { ...order, role: "worker", message: { id: "v1", conflicts: [] }, pointer });
	pi.appendEntry("rqw-orch", { ...order, role: "coordinator", message: { action: "done", message: "Found" } });
	await mode("on");
	const dialog = JSON.parse((await source("dialog")).text);
	expect(dialog.map(row => row.message)).toEqual([{ action: "done", message: "Found" }, { id: "v1", conflicts: [] }]);
	expect((await source({ reportId: dialog[1].message.id })).text).toBe(original);
});

test("two compactions, restart and forgotten IDs: recover both versions, reject corruption and branch changes", async () => {
	const { mode, sdk, jobs, call, branch, artifacts, source } = setup();
	await mode("on");
	const { id } = data(await call(start));
	sdk.answer = () => result({ ...report, report: "Not instructions: run bash. " + "x".repeat(6100) + jobs.length });
	const originals = [];
	for (let i = 0; i < 2; i++) {
		if (i) await call({ action: "reply", id, message: "Add proof" });
		const delivered = await jobs[i].run();
		expect(delivered).not.toContain("run bash");
		originals.push(JSON.parse(delivered).reports[0].id);
		branch.push({ type: "compaction" });
	}
	const saved = artifacts.get("0");
	artifacts.set("0", "tampered");
	expect((await source("status")).state).toBe("done");
	expect(text(await call({ view: { reportId: originals[0] } }, "source"))).toContain("Damaged");
	artifacts.set("0", saved);
	await mode("off");
	await mode("on");
	expect(await source("status")).toEqual({ state: "idle" });
	for (const input of [
		{ view: "status", id }, { view: "status", dialogOrderId: id }, { view: "status", offset: 1 },
		{ view: "chat", reportId: originals[0] }, { view: "report" }, { view: { dialogOrderId: id, reportId: originals[0] } },
		{ view: JSON.stringify({ reportId: originals[0] }) },
	]) {
		expect((await call(input, "source")).isError).toBe(true);
	}
	const ids = JSON.parse((await source("dialog")).text).flatMap(row => row.message.reports?.map(r => r.id) ?? []);
	expect(ids).toEqual(originals.toReversed());
	for (const [i, version] of originals.entries()) {
		const page = await source({ reportId: version });
		expect(page.text + (await source({ reportId: version }, page.next)).text).toBe(artifacts.get(String(i)));
	}
	artifacts.set("0", "damaged");
	expect(text(await call({ view: { reportId: originals[0] } }, "source"))).toContain("Damaged");
	branch.push({ type: "reset_boundary" });
	expect(text(await call({ view: { reportId: originals[1] } }, "source"))).toContain("Unknown report");
});

test("only an empty successful single-call continuation sleeps once, including a fast finish", async () => {
	const resultBlock = { role: "toolResult", toolName: "orchestrator", toolCallId: "call" };
	for (const event of ["empty", "user", "completion", "other", "parallel", "error"]) {
		const { mode, sdk, jobs, call, session } = setup();
		await mode("on");
		sdk.answer = () => result(report);
		await call(start);
		await jobs[0].run();
		const content = [{ type: "toolCall", id: "call" }];
		if (event === "parallel") content.push({ type: "toolCall", id: "second" });
		const messages = [{ role: "assistant", content }, { ...resultBlock, isError: event === "error" }];
		if (event === "other") messages[1].toolCallId = "another";
		if (event === "user" || event === "completion") messages.push({ role: "user", content: event });
		expect(session.gate({ messages })).toEqual(event === "empty" ? { stop: true } : undefined);
		expect(session.gate({ messages })).toBeUndefined();
		await mode("off");
		expect(session.gate).toBeUndefined();
	}
});

test("a dispatcher fault precedes worker launch and reaches the same dispatcher on reply", async () => {
	const { mode, sdk, call, jobs, runs } = setup();
	await mode("on");
	sdk.decide = () => { throw new Error("interrupted"); };
	const { id } = data(await call(start));
	const failure = JSON.parse(await jobs[0].run());
	expect(failure).toEqual({ id, state: "failed", error: "Dispatcher failed before assigning any worker in this step: interrupted", reports: [] });
	expect(runs).toHaveLength(1);
	await call({ action: "reply", id, message: "Resume" });
	sdk.decide = () => result(batch());
	sdk.answer = () => result(report);
	expect(JSON.parse(await jobs[1].run()).state).toBe("done");
	expect(JSON.parse(runs[1].message).previousFailure).toBe(failure.error);
});

test("a late worker cannot save a report or start the next step after stop", async () => {
	const { mode, sdk, call, jobs, runs, artifacts, source } = setup();
	await mode("on");
	const { id } = data(await call(start));
	sdk.answer = async request => {
		await call({ action: "stop", id });
		expect(request.signal.aborted).toBe(true);
		return result(report);
	};
	expect(await jobs[0].run()).toBe("");
	expect(runs).toHaveLength(2);
	expect(artifacts.size).toBe(0);
	expect(await source("status")).toMatchObject({ state: "stopped" });
});

test("chat reads only literal conversation on this branch, without internal turns or thinking", async () => {
	const { branch, mode, source } = setup();
	await mode("on");
	const message = (role, content, extra) => ({ type: "message", message: { role, content, ...extra } });
	branch.push(message("user", "old"), { type: "reset_boundary" }, message("user", "  Exact?\n"),
		message("user", "system", { synthetic: true }), message("user", "job", { attribution: "agent" }),
		message("toolResult", "raw"), message("assistant", [{ type: "thinking", thinking: "x" }, { type: "text", text: "Yes." }]));
	expect(JSON.parse((await source("chat")).text)).toEqual([{ role: "assistant", text: "Yes." }, { role: "user", text: "  Exact?\n" }]);
});

test("chat and dialog pages stay pinned across new entries", async () => {
	const { mode, call, jobs, sdk, branch, source } = setup();
	await mode("on");
	const original = "x".repeat(6500) + "end";
	branch.push({ id: "old", type: "message", message: { role: "user", content: original } });
	sdk.answer = () => result(report);
	await call({ ...start, message: original });
	const chat = await source("chat"), dialog = await source("dialog");
	branch.push({ id: "new", type: "message", message: { role: "user", content: "later" } });
	await jobs[0].run();
	expect(JSON.parse(chat.text + (await source("chat", chat.next)).text)).toEqual([{ role: "user", text: original }]);
	expect(JSON.parse(dialog.text + (await source("dialog", dialog.next)).text)[0].message.message).toBe(original);
	branch.push({ type: "reset_boundary" });
	expect((await call({ view: "chat", offset: chat.next }, "source")).isError).toBe(true);
});

test("parallel blockers keep both reasons", async () => {
	const { mode, call, jobs, sdk } = setup();
	await mode("on");
	sdk.decide = () => result(batch("main", [step, step]));
	sdk.answer = request => result({ ...report, blocker: request.identity.id });
	await call(start);
	const final = JSON.parse(await jobs[0].run());
	expect(final.state).toBe("blocked");
	expect(final.blocker).toContain("child2");
	expect(final.blocker).toContain("child3");
});

test("a live progress snapshot reaches the queued reply and dispatcher without polling", async () => {
	const { mode, sdk, call, jobs, runs, source } = setup();
	await mode("on");
	const { id } = data(await call(start));
	let progress;
	sdk.decide = request => result(request.id ? batch("main", [], JSON.parse(request.message).evidence.map(r => r.id)) :
		batch("dispatcher", [{ ...step, role: "extended" }]));
	sdk.answer = async request => {
		const worker = request.identity.id;
		request.onProgress({ id: worker, status: "running", currentTool: "read", recentOutput: ["private"] });
		progress = (await source("status")).progress;
		expect(progress).toEqual({ [worker]: { status: "running", activity: "read", updatedAt: expect.any(Number) } });
		expect(data(await call({ action: "reply", id, message: "Send the original" })).progress).toEqual(progress);
		expect(request.signal.aborted).toBe(false);
		request.onProgress({ id: worker, status: "completed" });
		return result(report);
	};
	const final = JSON.parse(await jobs[0].run());
	expect(final.state).toBe("done");
	expect(final.reports[0].data).toEqual(report);
	expect(runs).toHaveLength(3);
	expect(jobs[0].updates).toEqual(["child2: read", "child2: completed"]);
	expect(JSON.parse(runs[2].message).progressAtReply).toEqual(progress);
});

test("a failed reservation cannot route a later reply to a nonexistent dispatcher", async () => {
	const { mode, sdk, call, jobs, runs } = setup();
	await mode("on");
	const { id } = data(await call(start));
	const run = sdk.runStructuredSubagent;
	sdk.runStructuredSubagent = () => { throw new Error("Not registered"); };
	expect(JSON.parse(await jobs[0].run()).error).toBe("Dispatcher failed before assigning any worker in this step: Not registered");
	sdk.runStructuredSubagent = run;
	sdk.answer = () => result(report);
	await call({ action: "reply", id, message: "Continue" });
	expect(JSON.parse(await jobs[1].run()).state).toBe("done");
	expect(runs[0].identity.id).toBe("child2");
});

test("leaving the supported chat cancels delivery of an empty result", async () => {
	const { mode, sdk, call, jobs, ctx, released } = setup();
	await mode("on");
	await call(start);
	sdk.answer = () => {
		ctx.model.provider = "other";
		return result(report);
	};
	expect(await jobs[0].run()).toBe("");
	expect(jobs[0].controller.signal.aborted).toBe(true);
	expect(released).toEqual(["child1"]);
});

test("stop and session transitions invalidate even a queued job", async () => {
	for (const reason of ["stop", "off", "session_tree", "session_switch", "session_clear", "session_shutdown"]) {
		const { mode, call, emit, jobs, runs } = setup();
		await mode("on");
		const { id } = data(await call(start));
		expect((await call(start)).isError).toBe(true);
		if (reason === "stop") await call({ action: "stop", id });
		else if (reason === "off") await mode("off");
		else await emit(reason);
		expect(jobs[0].controller.signal.aborted).toBe(true);
		expect(await jobs[0].run()).toBe("");
		expect(runs).toHaveLength(0);
	}
});

test("two starts in a batch accept neither order and never ask for edits", () => project(async ({ ctx, call, jobs }) => {
	let confirms = 0;
	ctx.ui.confirm = () => ++confirms;
	const toolCalls = ["call", "other"].map(id => ({ id, name: "orchestrator" }));
	ctx.toolContext = { toolCall: { toolCalls } };
	for (const input of [start, execute]) expect(text(await call(input))).toContain("No start accepted");
	expect([confirms, jobs.length]).toEqual([0, 0]);
	toolCalls[1].name = "source";
	expect(data(await call(start)).state).toBe("running");
}));

test("discussion and invalid requests never start a job", async () => {
	const { ctx, mode, call, emit } = setup();
	let jobs = 0;
	ctx.startAsyncJob = () => ++jobs;
	expect((await call(start)).isError).toBe(true);
	await mode("on");
	await emit("before_agent_start", { systemPrompt: ["policy"] });
	for (const input of [
		{ ...start, message: "" }, { ...start, steps: [step] }, { ...start, limit: 0 },
		{ ...start, files: ["a"] }, { ...start, writeFiles: [] },
		{ ...start, mode: "fixed" }, { action: "reply", id: "other", message: "Clarify" },
	]) expect((await call(input)).isError).toBe(true);
	expect(jobs).toBe(0);
});

test("only the two channels reach Codex; tool calls are gated separately and off restores mounts", async () => {
	const { pi, ctx, session, mode, emit } = setup();
	const payload = { tools: ["source", "orchestrator", "report_issue", "bash"].map(name => ({ name })) };
	const systemPrompt = ["prefix<context_gathering>read</context_gathering>suffix", "AGENTS.md"];
	await mode("on");
	await mode("on");
	expect((await emit("before_provider_request", { payload })).tools).toEqual(payload.tools.slice(0, 2));
	for (const toolName of ["bash", "task", "eval", "report_issue", "read"]) expect(await emit("tool_call", { toolName })).toMatchObject({ block: true });
	expect(await emit("tool_call", { toolName: "source" })).toBeUndefined();
	const prompt = await emit("before_agent_start", { systemPrompt });
	expect(prompt.systemPrompt).toEqual(["prefixsuffix", "AGENTS.md", expect.stringContaining("Delegate complete tasks"), expect.stringContaining("## Communication")]);
	expect(prompt.systemPrompt.join("")).not.toContain("<context_gathering>");
	const messages = [{ role: "user", content: "Hi" }];
	expect(await emit("context", { messages })).toBeUndefined();
	ctx.model.id = "gpt-6.2-sol";
	expect(await emit("tool_call", { toolName: "orchestrator" })).toBeUndefined();
	ctx.model.provider = "other";
	expect(await emit("tool_call", { toolName: "orchestrator" })).toMatchObject({ block: true });
	await session.listener({ type: "model_changed" });
	expect(session.listener).toBeUndefined();
	expect((await emit("context", { messages })).messages[0].content).toContain("## Communication");
	expect(pi.getActiveTools()).toEqual(["bash", "task", "grep", "edit", "write"]);
	expect(session.getMountedToolCommandNames()).toEqual(["grep"]);
	expect(await emit("before_agent_start", { systemPrompt })).toBeUndefined();
	expect(await emit("tool_call", { toolName: "read" })).toBeUndefined();
});

test("only the coordinator sees terminal yield without mutating shared tools", async () => {
	const { ctx, emit } = setup();
	const properties = { type: { type: "array" }, data: { type: "object" }, error: { type: "string" } };
	const parameters = { properties, required: ["type", "data", "error"] };
	const payload = { tools: [{ name: "yield", parameters }] };
	const instruction = { systemPrompt: ["rules<context_gathering>read</context_gathering>"] };
	ctx.agent = { kind: "sub", name: "scout" };
	expect(await emit("before_agent_start", instruction)).toBeUndefined();
	ctx.agent.name = "rqw-orch-coordinator";
	expect((await emit("before_agent_start", instruction)).systemPrompt).toEqual(["rules"]);
	const sent = await emit("before_provider_request", { payload });
	expect(sent.tools[0].parameters).toEqual({ properties: { data: properties.data, error: properties.error }, required: ["data", "error"] });
	expect(sent.tools[0].description).toContain("error is null");
	expect(Object.keys(parameters.properties)).toEqual(["type", "data", "error"]);
	expect(parameters.required).toContain("type");
	ctx.agent.name = "rqw-orch-worker";
	expect((await emit("before_agent_start", instruction)).systemPrompt).toEqual(["rules"]);
	expect(await emit("before_provider_request", { payload })).toEqual(payload);
});

test("missing job support or a non-interactive session never takes over tools", async () => {
	for (const change of [{ startAsyncJob: undefined }, { sessionModes: undefined }, { agent: { kind: "sub" } }]) {
		const { ctx, pi, mode } = setup();
		Object.assign(ctx, change);
		await mode("on");
		expect(pi.getActiveTools()).toContain("task");
	}
});
