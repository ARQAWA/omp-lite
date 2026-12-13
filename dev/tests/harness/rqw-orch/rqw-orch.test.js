import { expect, test } from "bun:test";
import orch from "../../../../src/modules/rqw-orch/index.js";
import core from "../../../../src/modules/rqw-system-core/index.js";

function setup() {
	const hooks = {}, commands = {}, listeners = {}, notices = [], tools = {};
	const field = () => ({ int: field, optional: field });
	const sessionManager = { getSessionId: () => "one", getSessionFile: () => "/session.jsonl" };
	const ctx = {
		agent: { kind: "main", id: "Main" }, mode: "tui", hasUI: true, isIdle: () => true, sessionManager,
		model: { provider: "openai-codex", id: "gpt-6.3-astra" }, sessionModes: { getState: () => ({ plan: { status: "inactive" } }) },
		ui: { notify: text => notices.push(text) }, startAsyncJob() {}, cancelAsyncJob() {},
	};
	let enabled = ["bash", "task", "grep"], mounted = ["grep"];
	const session = {
		sessionManager, getMountedToolCommandNames: () => mounted,
		setActiveToolPresentation(names, mounts) { enabled = names; mounted = mounts; },
	};
	const pi = {
		zod: { string: field, number: field, object: field, enum: field, array: field },
		registerTool: tool => { tools[tool.name] = tool; },
		pi: { AgentRegistry: { global: () => ({ get: () => ({ session }) }) } },
		events: { on: (key, fn) => listeners[key] = fn, emit: (key, value) => listeners[key](value) },
		on: (name, fn) => (hooks[name] ??= []).push(fn), registerCommand: (name, spec) => commands[name] = spec.handler,
		getThinkingLevel: () => "xhigh", getActiveTools: () => enabled,
		setActiveTools(names) { enabled = [...names, "report_issue"]; mounted = []; },
	};
	core(pi);
	orch(pi);
	async function emit(name, event) {
		let result;
		for (const fn of hooks[name]) result = await fn(event, ctx) ?? result;
		return result;
	}
	const call = (input, name = "orchestrator") => tools[name].execute("call", input, undefined, undefined, ctx);
	return { pi, ctx, session, notices, emit, call, mode: command => commands.orch(command, ctx) };
}

const step = { kind: "facts", role: "luna", task: "Trace the login flow" };
const fixed = { action: "start", mode: "fixed", goal: "Trace login", scope: "app", acceptance: "Cite files", steps: [step] };
const adaptive = { action: "start", mode: "adaptive", goal: fixed.goal, scope: fixed.scope, acceptance: fixed.acceptance, limit: 1 };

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
