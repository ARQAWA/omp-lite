import { expect, test } from "bun:test";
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
		getSessionId: () => "one", getSessionFile: () => "/session.jsonl", getBranch: () => branch, getUsageStatistics: () => ({ input: 0, output: 0, cacheWrite: 0 }),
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
		applyReplace() {}, writeFileAtomically() {},
	};
	const ctx = {
		agent: { kind: "main", id: "Main" }, mode: "tui", hasUI: true, isIdle: () => true, sessionManager,
		model: { provider: "openai-codex", id: "gpt-6.3-astra" }, sessionModes: { getState: () => ({ plan: { status: "inactive" } }) },
		modelRegistry: {}, models: { list: () => models }, ui: { notify: text => notices.push(text), confirm: async () => true },
		startAsyncJob(_label, run) {
			const controller = new AbortController();
			jobs.push({ controller, run: () => run({ signal: controller.signal }) });
			return String(jobs.length);
		},
		cancelAsyncJob(id) { jobs[Number(id) - 1].controller.abort(); },
	};
	let enabled = ["bash", "task", "grep"], mounted = ["grep"];
	const session = {
		sessionManager, settings: {}, costGate: {}, getMountedToolCommandNames: () => mounted,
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
	expect(pi.getActiveTools()).toEqual(["bash", "task", "grep"]);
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
