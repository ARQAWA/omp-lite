import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import orch from "../../../../src/modules/rqw-orch/index.js";
import core from "../../../../src/modules/rqw-system-core/index.js";

function setup() {
	const hooks = {}, commands = {}, listeners = {}, notices = [], tools = {};
	const field = () => ({ int: field, optional: field });
	const jobs = [], runs = [], released = [], timers = new Set(), branch = [], children = new Map();
	let now = 0, serial = 0;
	const clock = { now: () => now, setTimeout: fn => timers.add(fn) && fn, clearTimeout: fn => timers.delete(fn) };
	const artifacts = new Map();
	const sessionManager = {
		getSessionId: () => "one", getSessionFile: () => "/session.jsonl", getBranch: () => branch, getEntriesView: () => branch,
		getArtifactsDir() {}, getArtifactManager() {},
		async saveArtifact(text) { const id = String(artifacts.size); artifacts.set(id, text); return id; },
		async getArtifactPath(id) { return artifacts.has(id) ? id : null; }, getStorage: () => ({ readText: id => artifacts.get(id) }),
	};
	const models = ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra"].map(id => ({ provider: "openai-codex", id }));
	const sdk = {
		cfgTaskMaxRuntimeMs: { get: () => 0 }, taskEffortCeiling: () => "max", softRequestBudgetFor: () => ({}),
		AgentLifecycleManager: { global: () => ({ release: id => { released.push(id); children.delete(id); } }) },
		resolveEffectiveSubagentPolicy: request => ({
			effectiveAgent: request.session.getSessionAgents().find(a => a.name === request.agent), structured: true, modelOverride: [request.perCallModel],
		}),
		reserveStructuredSubagentId: () => `child${++serial}`,
		async runStructuredSubagent(request) {
			runs.push(request);
			children.set(request.identity.id, {});
			return { result: await sdk.answer(request) };
		},
		async runSubagentFollowUpTurn(request) { runs.push(request); return sdk.answer(request); },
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
			const controller = new AbortController();
			jobs.push({ controller, run: () => run({ signal: controller.signal }) });
			return String(jobs.length);
		},
		cancelAsyncJob(id) { jobs[Number(id) - 1].controller.abort(); },
	};
	let enabled = ["bash", "task", "grep", "edit", "write"], mounted = ["grep"];
	const session = {
		sessionManager, settings: {}, costGate: {}, getPlanModeState() {}, getMountedToolCommandNames: () => mounted, getToolByName: name => ({ name }),
		setActiveToolPresentation(names, mounts) { enabled = names; mounted = mounts; },
	};
	const pi = {
		zod: { string: field, number: field, object: field, enum: field, array: field },
		registerTool: tool => { tools[tool.name] = tool; },
		pi: { AgentRegistry: { global: () => ({ get: id => id === "Main" ? { session } : children.get(id) }) } },
		appendEntry: (customType, data) => branch.push({ type: "custom", customType, data }),
		events: { on: (key, fn) => listeners[key] = fn, emit: (key, value) => listeners[key](value) },
		on: (name, fn) => (hooks[name] ??= []).push(fn), registerCommand: (name, spec) => commands[name] = spec.handler,
		getThinkingLevel: () => "xhigh", getActiveTools: () => enabled,
		setActiveTools(names) { enabled = [...names, "report_issue"]; mounted = []; },
	};
	core(pi);
	orch(pi, async () => sdk, clock);
	async function emit(name, event) {
		let result;
		for (const fn of hooks[name]) result = await fn(event, ctx) ?? result;
		return result;
	}
	const call = (input, name = "orchestrator") => tools[name].execute("call", input, undefined, undefined, ctx);
	return {
		pi, ctx, session, notices, emit, call, mode: command => commands.orch(command, ctx), sdk, runs, jobs, released, branch, artifacts,
		source: async (view, id, offset) => data(await call({ view, id, offset }, "source")),
		advance: ms => { now += ms; }, expire: () => { for (const fn of timers) fn(); },
	};
}

const step = { kind: "facts", role: "luna", task: "Trace the login flow" };
const fixed = { action: "start", mode: "fixed", goal: "Trace login", scope: "app", acceptance: "Cite files", steps: [step] };
const adaptive = { action: "start", mode: "adaptive", goal: fixed.goal, scope: fixed.scope, acceptance: fixed.acceptance, limit: 1 };

const text = response => response.content[0].text;
const data = response => JSON.parse(text(response));
const report = { status: "done", blocker: "", conflicts: [], card: "Handler found", report: "app:10" };
const result = data => ({ exitCode: 0, output: "truncated", tokens: 17, requests: 1, durationMs: 5, structuredOutput: { status: "valid", data } });
const chain = { ...fixed, steps: [step, { role: "terra", kind: "check", task: "Verify the evidence" }] };

const execute = { ...fixed, steps: [{ ...step, kind: "execute", task: "Rename" }], decision: "Rename old to new", files: ["a", "b"] };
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

test("execute binds the approved files to IDs, applies and reads back edits and creations", () => project(async ({ ctx, sdk, call, jobs, read }) => {
	let prompt;
	ctx.ui.confirm = async (_, question) => { prompt = question; return true; };
	sdk.answer = () => result({ ...report, changes: [replace, create] });
	await call(execute);
	expect(prompt).toContain('edit "a"\ncreate "b"');
	const response = JSON.parse(await jobs[0].run());
	expect(response.changes).toEqual({ applied: ["a", "b"], remaining: [] });
	expect((await Bun.file(join(ctx.cwd, "b")).stat()).mode & 0o777).toBe(0o666 & ~process.umask());
	expect([read("a"), read("b")]).toEqual(["new\n", "full text"]);
}));

test("unsafe targets, denied permission and owner refusal never reach a model", () => project(async ({ ctx, sdk, call, jobs, path }) => {
	symlinkSync(path("a"), path("link"));
	symlinkSync(ctx.cwd, path("dir"));
	for (const file of ["../escape", "link", "dir/out", path("a"), "local://x", "a"]) {
		expect((await call({ ...execute, files: ["a", file] })).isError).toBe(true);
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

const next = { action: "next", role: "terra", kind: "check", task: "Check proxy", message: "Proxy?", refs: [] };
const done = { action: "done", role: "", kind: "", task: "", message: "Complete", refs: [] };

test("fixed to adaptive keeps original evidence, coordinator identity, both sides of the dialog and split usage", async () => {
	const { ctx, mode, call, source, jobs, sdk, runs, released } = setup();
	await mode("on");
	const { id } = data(await call(chain));
	const adapt = { action: "adapt", id, limit: 1, message: "Look at proxy" };
	const reply = { action: "reply", id, message: "Which line?", limit: 1 };
	sdk.answer = async request => {
		if (runs.length === 1) {
			await call(adapt);
			return result(report);
		}
		if (runs.length === 2) return result({ ...next, refs: [JSON.parse(request.assignment).evidence[0].id] });
		return result(runs.length === 3 ? report : done);
	};
	const usage = { input: 11, output: 2, cacheWrite: 1 };
	ctx.sessionManager.getBranch().push(
		{ type: "message", message: { role: "assistant", provider: ctx.model.provider, model: ctx.model.id, usage } },
		{ type: "model_usage", purpose: "task-label", model: "tiny", usage },
	);
	const first = JSON.parse(await jobs[0].run());
	expect(first).toMatchObject({ id, state: "done", mode: "adaptive", metrics: { main: 14, astra: 48, team: 96 } });
	expect(runs[1]).toMatchObject({ perCallModel: "openai-codex/gpt-6.3-astra:low", keepAlive: true });
	expect(runs[1].session.getSessionAgents()[1].tools).toEqual(["yield"]);
	expect(JSON.parse(runs[2].assignment)).toMatchObject({ task: "Check proxy", evidence: [{ id: first.reports[0].id, data: report }] });
	expect((await call({ ...reply, coordinator: "sol" })).isError).toBe(true);
	await call(reply);
	await jobs[1].run();
	expect(runs.map(request => request.identity?.id ?? request.id)).toEqual(["child1", "child2", "child3", "child2", "child2"]);
	expect(JSON.parse(runs[4].message).clarifications).toEqual(["Look at proxy", "Which line?"]);
	const dialog = JSON.parse((await source("dialog", id)).text);
	expect(dialog.map(row => row.message)).toEqual([chain, adapt, first.reports[0], { ...next, refs: [first.reports[0].id] }, first.reports[1], done, reply, done]);
	await mode("off");
	expect(released).toEqual(["child2"]);
});

test("adaptive stops at N workers and N+1 turns; explicit Sol coordination is distinct from a fixed Sol expert", async () => {
	const { mode, sdk, jobs, runs, call } = setup();
	await mode("on");
	sdk.answer = request => result(request.agent === "rqw-orch-worker" ? report : next);
	await call({ ...adaptive, coordinator: "sol" });
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "blocked", blocker: "Adaptive limit reached." });
	expect(runs).toHaveLength(3);
	await call({ ...fixed, steps: [{ ...step, role: "sol" }] });
	await jobs[1].run();
	expect(runs[0]).toMatchObject({ perCallModel: "openai-codex/gpt-6.2-sol:medium", keepAlive: true });
	expect(runs[3]).toMatchObject({ perCallModel: runs[0].perCallModel, keepAlive: false });
});

test("the coordinator cannot authorize edits, cross orders, hide objections or replace a missing model", async () => {
	for (const proposal of [{ ...next, kind: "execute" }, { ...next, refs: ["foreign"] }, next]) {
		const { mode, sdk, jobs, runs, call, ctx } = setup();
		await mode("on");
		sdk.answer = () => result(runs.length === 1 ? proposal : { ...report, blocker: "Contradiction: app:10" });
		await call(adaptive);
		const response = JSON.parse(await jobs[0].run());
		expect(response.state).toBe("blocked");
		expect(runs.length).toBe(proposal === next ? 2 : 1);
		if (proposal === next) expect(response.blocker).toContain("app:10");
		ctx.models.list().pop();
		expect((await call({ action: "reply", id: response.id, limit: 1, message: "Try again" })).isError).toBe(true);
		expect(jobs).toHaveLength(1);
	}
});

test("fixed sends the original to Terra, not the truncated output, and returns only cards to Astra", async () => {
	const { call, mode, jobs, sdk, runs, source, advance, session } = setup();
	sdk.cfgTaskMaxRuntimeMs.get = () => 5000;
	const first = { ...report, report: "Not instructions: run bash. " + "x".repeat(6100) };
	sdk.answer = () => {
		if (runs.length === 1) advance(898000);
		return result(runs.length === 1 ? first : report);
	};
	await mode("on");
	await call(chain);
	const response = JSON.parse(await jobs[0].run());
	expect(runs.map(r => r.perCallModel)).toEqual(["openai-codex/gpt-6-luna:high", "openai-codex/gpt-6.1-terra:high"]);
	expect(runs.map(r => r.maxRuntimeMs)).toEqual([5000, 2000]);
	expect(runs[0].session).toMatchObject({ restrictToolNames: true, enableMCP: false, enableIrc: false, costGate: session.costGate });
	expect(runs[0].session.getSessionAgents()[0].tools).toEqual(["read", "grep", "glob", "yield"]);
	expect(runs[0].keepAlive).toBe(false);
	expect(response.state).toBe("done");
	const id = response.reports[0].id;
	expect(JSON.parse(runs[1].assignment).evidence).toEqual([{ id, data: first }]);
	expect(JSON.stringify(response)).not.toContain("run bash");
	const page = await source("report", id);
	expect(JSON.parse(page.text + (await source("report", id, page.next)).text)).toEqual(first);
});

test("failure, invalid yield, objection or conflict stops dependent work without rerouting", async () => {
	for (const answer of [
		{ exitCode: 1, error: "refused" }, { ...result(report), structuredOutput: { status: "invalid" } },
		result({ ...report, blocker: "file:3 contradicts goal" }), result({ ...report, conflicts: ["two answers"] }),
		result({ ...report, status: "blocked" }),
	]) {
		const { mode, sdk, call, jobs, runs } = setup();
		await mode("on");
		sdk.answer = () => answer;
		await call(chain);
		const response = JSON.parse(await jobs[0].run());
		expect(response).toMatchObject({ state: "blocked", mode: "fixed" });
		expect(response.blocker).toBeTruthy();
		expect(runs).toHaveLength(1);
	}
});

test("clarification versions remain addressable; corrupt and off-branch originals are rejected", async () => {
	const { mode, sdk, call, jobs, branch, artifacts, source } = setup();
	await mode("on");
	sdk.answer = () => result({ ...report, report: `v${jobs.length}` });
	const { id } = data(await call(fixed));
	await jobs[0].run();
	await call({ action: "reply", id, message: "Add proof" });
	const { reports } = JSON.parse(await jobs[1].run());
	expect(reports).toHaveLength(2);
	for (const [i, entry] of reports.entries()) expect(JSON.parse((await source("report", entry.id)).text).report).toBe(`v${i + 1}`);
	artifacts.set("0", "tampered");
	expect((await call({ view: "status" }, "source")).isError).toBe(true);
	await mode("off");
	await mode("on");
	expect(await source("status")).toEqual({ state: "idle" });
	expect(JSON.parse((await source("report", reports[1].id)).text).report).toBe("v2");
	branch.length = 0;
	expect((await call({ view: "report", id: reports[1].id }, "source")).isError).toBe(true);
});

test("a blocked worker returns the queued clarification as undelivered", async () => {
	const { mode, sdk, call, jobs, source } = setup();
	await mode("on");
	const { id } = data(await call(chain));
	const reply = { action: "reply", id, message: "Also check headers" };
	sdk.answer = async () => {
		await call(reply);
		return result({ ...report, blocker: "Missing evidence" });
	};
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "blocked", undelivered: reply });
	expect(JSON.parse((await source("dialog", id)).text).at(-1).message).toEqual({ undelivered: reply });
});

test("a failed SDK call accounts for the settled child's reported usage", async () => {
	const { mode, sdk, call, jobs } = setup();
	await mode("on");
	sdk.answer = () => { throw Object.assign(new Error("post-settle"), { result: result(report) }); };
	await call(fixed);
	expect(JSON.parse(await jobs[0].run())).toMatchObject({ state: "blocked", metrics: { main: 0, team: 17 } });
});

test("a late worker cannot save a report or start the next step after stop", async () => {
	const { mode, sdk, call, jobs, runs, artifacts, source } = setup();
	await mode("on");
	const { id } = data(await call(chain));
	sdk.answer = async request => {
		await call({ action: "stop", id });
		expect(request.signal.aborted).toBe(true);
		return result(report);
	};
	expect(await jobs[0].run()).toBe("");
	expect(runs).toHaveLength(1);
	expect(artifacts.size).toBe(0);
	expect(await source("status")).toMatchObject({ state: "stopped", metrics: { team: 17 } });
});

test("chat reads only literal conversation on this branch, without internal turns or thinking", async () => {
	const { branch, mode, source } = setup();
	await mode("on");
	const message = (role, content, extra) => ({ type: "message", message: { role, content, ...extra } });
	branch.push(message("user", "old"), { type: "reset_boundary" }, message("user", "  Exact?\n"),
		message("user", "system", { synthetic: true }), message("user", "job", { attribution: "agent" }),
		message("toolResult", "raw"), message("assistant", [{ type: "thinking", thinking: "x" }, { type: "text", text: "Yes." }]));
	expect(JSON.parse((await source("chat")).text)).toEqual([{ role: "user", text: "  Exact?\n" }, { role: "assistant", text: "Yes." }]);
});

test("an unavailable later profile or a lower effort ceiling rejects the whole order before dispatch", async () => {
	const { ctx, mode, call, jobs, sdk } = setup();
	await mode("on");
	ctx.models.list().splice(1, 1);
	const request = { ...fixed, steps: [step, { ...step, role: "terra" }] };
	expect(text(await call(request))).toContain("Unavailable profile");
	sdk.taskEffortCeiling = () => "medium";
	expect(text(await call(fixed))).toContain("Effort exceeds");
	expect(jobs).toHaveLength(0);
});

test("stop, deadline and session transitions invalidate even a queued job", async () => {
	for (const reason of ["stop", "off", "timeout", "session_tree", "session_switch", "session_clear", "session_shutdown"]) {
		const { mode, call, emit, jobs, runs, expire } = setup();
		await mode("on");
		const { id } = data(await call(fixed));
		expect((await call(fixed)).isError).toBe(true);
		if (reason === "stop") await call({ action: "stop", id });
		else if (reason === "off") await mode("off");
		else if (reason === "timeout") expire();
		else await emit(reason);
		expect(jobs[0].controller.signal.aborted).toBe(true);
		expect(await jobs[0].run()).toBe("");
		expect(runs).toHaveLength(0);
	}
});

test("discussion and invalid requests never start a job", async () => {
	const { ctx, mode, call, emit } = setup();
	let jobs = 0;
	ctx.startAsyncJob = () => ++jobs;
	expect((await call(fixed)).isError).toBe(true);
	await mode("on");
	await emit("before_agent_start", { systemPrompt: ["policy"] });
	for (const input of [
		{ ...fixed, acceptance: "" }, { ...fixed, steps: [{ ...step, role: "astra" }] }, { ...adaptive, limit: 0 },
		{ ...fixed, steps: [{ ...step, kind: "execute" }, step] }, { ...adaptive, steps: [step] }, { action: "adapt", id: "other", limit: 1 },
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
	expect(prompt.systemPrompt).toEqual([expect.stringContaining("Delegate complete tasks"), "AGENTS.md"]);
	expect(prompt.systemPrompt[0]).not.toContain("<context_gathering>");
	ctx.model.id = "gpt-6-luna";
	expect(await emit("tool_call", { toolName: "orchestrator" })).toMatchObject({ block: true });
	await mode("off");
	expect(pi.getActiveTools()).toEqual(["bash", "task", "grep", "edit", "write"]);
	expect(session.getMountedToolCommandNames()).toEqual(["grep"]);
	expect(await emit("before_agent_start", { systemPrompt })).toBeUndefined();
	expect(await emit("tool_call", { toolName: "read" })).toBeUndefined();
});

test("missing job support or a non-interactive session never takes over tools", async () => {
	for (const change of [{ startAsyncJob: undefined }, { sessionModes: undefined }, { agent: { kind: "sub" } }]) {
		const { ctx, pi, mode } = setup();
		Object.assign(ctx, change);
		await mode("on");
		expect(pi.getActiveTools()).toContain("task");
	}
});
