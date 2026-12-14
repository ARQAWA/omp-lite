import prompts from "./prompts.json";
import { outputs, requireThat } from "./protocol.js";

const definition = (role, tools) => ({
	name: `rqw-orch-${role}`, description: role, source: "user", systemPrompt: prompts[role],
	tools, memory: false, readSummarize: false, structured: true,
});
const agents = [definition("worker", ["read", "grep", "glob", "yield"]), definition("coordinator", ["yield"])];

// OMP 19.5.1 workaround: the extension API does not expose the structured task runner.
export function connect(pi, ctx, live, sdk) {
	const { settings, sessionManager: manager, costGate } = live;
	const methods = [sdk.runStructuredSubagent, sdk.resolveEffectiveSubagentPolicy, sdk.reserveStructuredSubagentId,
		sdk.mapWithConcurrencyLimitAllSettled, sdk.cfgTaskMaxConcurrency?.get,
		sdk.runSubagentFollowUpTurn, sdk.softRequestBudgetFor, sdk.taskEffortCeiling,
		sdk.AgentLifecycleManager?.global, sdk.applyReplace, sdk.writeFileAtomicallySync, manager.saveArtifact, manager.getArtifactPath,
		sdk.detectLineEnding, sdk.normalizeToLF, sdk.restoreLineEndings, sdk.resolveApproval, sdk.resolveApprovalFromContext,
		sdk.approvalRestrictions, sdk.assertEditableFile, live.getToolByName, live.getPlanModeState,
		manager.getBranch, manager.getStorage?.().readText, manager.getArtifactsDir,
		manager.getArtifactManager, ctx.models?.list, pi.appendEntry, ctx.ui.confirm];
	requireThat(settings && costGate && ctx.modelRegistry && methods.every(method => typeof method === "function"), "Required OMP 19.5.1 capabilities missing.");
	const session = {
		cwd: ctx.cwd, settings, costGate, sessionManager: manager, modelRegistry: ctx.modelRegistry, authStorage: ctx.modelRegistry.authStorage,
		getSessionId: () => manager.getSessionId(), getSessionFile: () => manager.getSessionFile(),
		getArtifactsDir: () => manager.getArtifactsDir(), getArtifactManager: () => manager.getArtifactManager(),
		getAgentId: () => ctx.agent.id, getAgentSession: () => live, getActiveModel: () => live.model,
		getPlanModeState: () => live.getPlanModeState(), agentOutputManager: live.agentOutputManager,
		getSessionAgents: () => agents, getSessionSpawns: () => agents.map(agent => agent.name).join(","),
		preparedExtensions: live.preparedExtensions, hasUI: false, taskDepth: 0, restrictToolNames: true,
		enableMCP: false, enableIrc: false, enableLsp: false,
		async emitBeforeSubagentSpawn(event, signal) {
			const result = await live.extensionRunner?.emitBeforeSubagentSpawn(event, signal);
			if (result?.model !== undefined) return { block: true, reason: "Cannot replace an explicit orchestration profile." };
			return result;
		},
	};
	async function preflight(selector, role) {
		requireThat(typeof selector === "string" && /^openai-codex\/[^/:\s]+:(low|medium|high|xhigh|max)$/.test(selector), `Invalid ${role} selector: ${selector}`);
		const coordinating = role === "coordinator", agent = agents[Number(coordinating)];
		const request = {
			session, invocationKind: "task", agent: agent.name, perCallModel: selector, assignment: role,
			outputSchema: outputs[role], schemaMode: "strict", keepAlive: coordinating, enableIrc: false, enableLsp: false,
		};
		const policy = await sdk.resolveEffectiveSubagentPolicy(request);
		requireThat(policy.effectiveAgent === agent && policy.structured && policy.modelOverride?.[0] === selector, "Conflicting OMP agent or policy.");
		const [id, level] = selector.split(":"), model = ctx.models.list().find(m => `${m.provider}/${m.id}` === id);
		requireThat(model, `Unavailable profile: ${selector}`);
		requireThat(model.thinking?.efforts?.includes(level), `Unsupported effort: ${selector}`);
		const ceiling = sdk.taskEffortCeiling(settings), max = typeof ceiling === "function" ? ceiling(model) : ceiling;
		const levels = ["minimal", "low", "medium", "high", "xhigh", "max"];
		requireThat(!max || levels.indexOf(level) <= levels.indexOf(max), `Effort exceeds OMP limit: ${selector}`);
		return request;
	}
	async function release(id) {
		const ref = pi.pi.AgentRegistry.global().get(id);
		if (ref) await sdk.AgentLifecycleManager.global().release(id, ref, { tombstone: true });
	}
	async function run(order, request, payload) {
		const { assignment: role, perCallModel: selector } = request;
		const assignment = JSON.stringify(payload);
		order.check();
		const follow = role === "coordinator" && order.coordinatorId;
		const id = follow || await sdk.reserveStructuredSubagentId(session, { label: role });
		order.check();
		const common = { signal: order.signal, maxRuntimeMs: 0, outputSchema: request.outputSchema };
		if (role === "coordinator") order.coordinatorId = id;
		else common.onProgress = order.onProgress;
		let result;
		try {
			if (follow) {
				result = await sdk.runSubagentFollowUpTurn({ ...common, id, agent: agents[1], message: assignment,
					outputSchemaMode: "strict", outputSchemaSource: "caller", ...sdk.softRequestBudgetFor(request.agent, settings) });
			} else {
				const response = await sdk.runStructuredSubagent({ ...request, ...common, assignment, identity: { id } });
				result = response.result;
			}
		} finally {
			if (order.closed) await release(id);
			else if (role === "coordinator" && !pi.pi.AgentRegistry.global().get(id)) order.coordinatorId = undefined;
		}
		order.check();
		requireThat(result.exitCode === 0 && !result.error && !result.aborted, result.error || result.abortReason || "Subagent failed.");
		const actual = `${result.resolvedModelIdentity}:${result.resolvedThinkingLevel}`;
		requireThat(!result.resolvedModelIsFallback && actual === selector, `Expected ${selector}, received ${actual}.`);
		requireThat(result.structuredOutput?.status === "valid" && result.structuredOutput.data, "Invalid structured report.");
		return result.structuredOutput.data;
	}
	const enabled = pi.getActiveTools();
	function permission(file) {
		const { approvalMode, userPolicies } = sdk.resolveApprovalFromContext({ settings });
		const prompts = [];
		for (const name of file.hash === null ? ["write"] : ["edit", "write"]) {
			const tool = live.getToolByName(name);
			requireThat(tool && enabled.includes(name), `${name} unavailable.`);
			const policy = sdk.resolveApproval(tool, { path: file.full }, approvalMode, userPolicies, undefined, sdk.approvalRestrictions(settings, ctx.cwd));
			requireThat(policy.policy !== "deny", `OMP denied ${name}: ${file.path}`);
			if (policy.policy === "prompt") prompts.push(`${name} (${policy.source}): ${policy.reason ?? file.path}`);
		}
		return prompts;
	}
	const editable = file => sdk.assertEditableFile(file.full, file.path, settings);
	const parallel = (tasks, run, signal) => sdk.mapWithConcurrencyLimitAllSettled(tasks, sdk.cfgTaskMaxConcurrency.get(settings), run, signal);
	return { ...sdk, run, preflight, parallel, release, permission, editable };
}
