import prompts from "./prompts.json";
import { requireThat, schemas, validate } from "./protocol.js";
import { connect } from "./sdk.js";
import { runtime } from "./runtime.js";
import { history } from "./history.js";

// Literal specifiers let OMP resolve its own bundled modules in extensions.
async function loadSdk() {
	return Object.assign({}, ...await Promise.all([
		import("@oh-my-pi/pi-coding-agent/task/structured-subagent"),
		import("@oh-my-pi/pi-coding-agent/task/executor"),
		import("@oh-my-pi/pi-coding-agent/task/parallel"),
		import("@oh-my-pi/pi-coding-agent/task/settings"),
		import("@oh-my-pi/pi-coding-agent/registry/agent-lifecycle"),
		import("@oh-my-pi/pi-coding-agent/edit/magic-tools"),
		import("@oh-my-pi/pi-coding-agent/edit/normalize"),
		import("@oh-my-pi/pi-coding-agent/tools/approval"),
		import("@oh-my-pi/pi-coding-agent/tools/auto-generated-guard"),
		import("@oh-my-pi/pi-coding-agent/utils/atomic-file"),
	]));
}

const channels = ["orchestrator", "source"];
const available = ctx => ctx.agent.kind === "main" && ctx.mode === "tui" && ctx.hasUI && ctx.sessionModes &&
	Object.values(ctx.sessionModes.getState()).every(mode => mode.status === "inactive");

const selected = ctx => ctx.models?.current()?.provider === "openai-codex";

export default function orch(pi, load = loadSdk) {
	let active;
	// Only the empty continuation of a single accepted dispatch can sleep.
	function beforeCall({ messages }) {
		const id = active?.pendingCall;
		if (!id) return;
		active.pendingCall = undefined;
		const result = messages.at(-1), request = messages.at(-2);
		if (result?.role !== "toolResult" || result.isError || result.toolCallId !== id || result.toolName !== "orchestrator") return;
		if (request?.role === "assistant" && request.content.filter(block => block.type === "toolCall").length === 1) return { stop: true };
	}
	const current = ctx => active && ctx.agent.kind === "main" && active.id === ctx.sessionManager.getSessionId();

	async function close() {
		if (!active) return;
		const { session, enabled, mounted, engine } = active;
		active.detach();
		active.unsubscribe();
		active = undefined;
		try { await engine.dispose(); }
		finally {
			await session.setActiveToolPresentation(enabled, mounted);
			pi.events.emit("rqw-orch:mode", null);
		}
	}

	const parameters = schemas(pi.zod);
	for (const name of channels) pi.registerTool({
		name, label: name, description: prompts[name], parameters: parameters[name],
		strict: false, loadMode: "essential", defaultInactive: true,
		// authorize asks once for the actual paths, even in yolo mode.
		approval: input => input.writeFiles ? { tier: "write", policy: "allow" } : "read",
		async execute(callId, input, signal, _update, ctx) {
			try {
				requireThat(current(ctx) && available(ctx) && selected(ctx), "Orchestration requires an active Codex chat.");
				signal?.throwIfAborted();
				const { engine } = active;
				if (name === "orchestrator") {
					const batch = ctx.toolContext?.toolCall?.toolCalls;
					if (input.action === "start") requireThat(!batch?.some(call => call.name === name && call.id !== callId),
						"No start accepted. Submit one order including all parallel work.");
					validate(input, engine.order);
				}
				const result = name === "source" ? await engine.source(input) : await engine.dispatch(input, signal);
				requireThat(active?.engine === engine && current(ctx), "Orchestration ended.");
				if (name === "orchestrator" && ["running", "queued"].includes(result.state)) active.pendingCall = callId;
				return { content: [{ type: "text", text: JSON.stringify(result) }] };
			} catch (error) {
				return { isError: true, content: [{ type: "text", text: error.message }] };
			}
		},
	});
	pi.registerCommand("orch", {
		description: "/orch on | off",
		async handler(args, ctx) {
			if (ctx.agent.kind !== "main") return;
			const command = args.trim();
			if (command === "off") await close();
			else if (command !== "on") return ctx.ui.notify("/orch on | off", "warning");
			else if (!active) {
				if (!available(ctx) || !ctx.isIdle() || !selected(ctx)) return ctx.ui.notify("Select Codex in an idle, ordinary interactive session.", "warning");
				const session = pi.pi.AgentRegistry?.global().get(ctx.agent.id)?.session;
				if (session?.sessionManager !== ctx.sessionManager || !session.subscribe || !session.agent?.addBeforeModelCall || !session.getMountedToolCommandNames || !session.setActiveToolPresentation || !ctx.startAsyncJob || !ctx.cancelAsyncJob || !ctx.sessionManager.getSessionFile()) {
					return ctx.ui.notify("Orchestration requires a saved OMP session with jobs and tool controls.", "error");
				}
				const enabled = pi.getActiveTools(), mounted = session.getMountedToolCommandNames();
				let sdk;
				try {
					sdk = connect(pi, ctx, session, await load());
					await pi.setActiveTools(channels);
					if (!channels.every(name => pi.getActiveTools().includes(name))) throw new Error("Orchestration tools unavailable.");
				} catch (error) {
					await session.setActiveToolPresentation(enabled, mounted);
					return ctx.ui.notify(error.message, "error");
				}
				const journal = history(pi, ctx.sessionManager);
				const engine = runtime(ctx, sdk, journal, () => current(ctx) && selected(ctx) && available(ctx));
				const unsubscribe = session.subscribe(event => {
					if (event.type === "model_changed" && !selected(ctx)) return close();
				});
				active = { id: ctx.sessionManager.getSessionId(), session, enabled, mounted, engine, unsubscribe, detach: session.agent.addBeforeModelCall(beforeCall) };
				pi.events.emit("rqw-orch:mode", { id: active.id, role: prompts.main });
			}
			ctx.ui.notify(`Orchestration: ${command}`, "info");
		},
	});
	pi.on("before_provider_request", ({ payload }, ctx) => {
		if (!Array.isArray(payload.tools)) return;
		if (ctx.agent.kind === "sub" && ctx.agent.name === "rqw-orch-coordinator") {
			// Offer a single dispatch, not OMP's incremental yield labels. Keep the native data/error validation.
			const tools = payload.tools.map(tool => {
				if (tool.name !== "yield") return tool;
				const schema = tool.parameters;
				const { type, ...properties } = schema.properties;
				const required = schema.required?.filter(field => field !== "type");
				return { ...tool, description: prompts.yield, parameters: { ...schema, properties, required } };
			});
			return { ...payload, tools };
		}
		if (!current(ctx)) return;
		return { ...payload, tools: payload.tools.filter(tool => channels.includes(tool.name)) };
	});
	pi.on("tool_call", ({ toolName }, ctx) => {
		if (active && ctx.agent.kind === "main" && (!current(ctx) || !selected(ctx) || !channels.includes(toolName))) {
			return { block: true, reason: "Orchestration allows only orchestrator and source in a supported chat." };
		}
	});
	for (const event of ["session_clear", "session_switch", "session_branch", "session_tree", "session_shutdown"]) pi.on(event, close);
	pi.on("mode_changed", (_event, ctx) => { if (active && !available(ctx)) return close(); });
}
