import blockedModels from "./blocked-models.json";

const providers = new Set(["anthropic", "google-ai-ultra", "openai-codex", "opencode-go"]);
const blocked = new Set(blockedModels);
const sonnet = "anthropic/claude-sonnet-5-6";

export default async function runtimeConfig(pi, modules) {
	const [{ cfgEnabledModels }, { cfgCompactionModelThresholds }, { cfgTaskPerCallModelAllow }] = modules ?? await Promise.all([
		import("@oh-my-pi/pi-coding-agent/config/model-settings"),
		import("@oh-my-pi/pi-coding-agent/session/context-settings"),
		import("@oh-my-pi/pi-coding-agent/task/settings"),
	]);
	let unsubscribe;
	pi.on("session_start", (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		const scope = pi.pi.settings;
		const allow = layer => layer.task?.perCallModelAllow;
		let runtimeAllow, applied, previous;
		const registry = ctx.modelRegistry;
		const update = () => {
			const { global, project, configOverlay, overrides } = scope.mirrorState();
			const goModels = configOverlay.enabledModels ?? global.enabledModels ?? [];
			const entries = new Set(), thresholds = {};
			for (const model of registry.getAvailableForProviders(providers)) {
				const id = `${model.provider}/${model.id}`;
				if (/[,\s*?]/.test(id)) continue;
				// Models outside the picker can still be chosen by name, so they get the threshold too.
				if (model.contextWindow >= 500000) thresholds[id] = "f400000";
				if (blocked.has(id) || (model.provider === "opencode-go" && !goModels.includes(id))) continue;
				entries.add(id);
			}
			const ids = [...entries].sort((a, b) => a === sonnet ? -1 : b === sonnet ? 1 : a.localeCompare(b));
			const current = allow(overrides);
			if (!Bun.deepEquals(current, applied)) runtimeAllow = current;
			const operator = allow(configOverlay) ?? allow(global);
			const live = allow(configOverlay) ?? allow(project) ?? operator;
			// The owner's ban: Haiku and Luna stay in the picker, never in subagents.
			const perCall = ids.filter(id => !/haiku|luna/i.test(id) && [operator, live, runtimeAllow].every(list => !list?.length || list.some(entry => entry.trim() === id)));
			applied = perCall.length ? perCall : ["rqw/no-model"];
			if (Bun.deepEquals(previous, [ids, thresholds]) && Bun.deepEquals(current, applied)) return;
			previous = [ids, thresholds];
			// Empty arrays mean unrestricted in OMP.
			cfgEnabledModels.override(scope, ids.length ? ids : ["rqw/no-model"]);
			cfgTaskPerCallModelAllow.override(scope, applied);
			scope.overrideModelRoles({ perCall: (ids.length ? ids : ["rqw/no-model"]).join(", ") });
			cfgCompactionModelThresholds.override(scope, thresholds);
		};
		unsubscribe?.();
		const catalog = registry.subscribeMirror(update);
		const stopSettings = scope.onLayersChange(() => queueMicrotask(update));
		// /login and /logout change credentials, not the catalog, so the mirror stays silent.
		const stopAuth = registry.authStorage.credentials.onGeneration(update);
		unsubscribe = () => {
			catalog.unsubscribe();
			stopSettings();
			stopAuth();
			// OMP keeps the overrides over /reload; the next instance must not take our list for the session's own limit.
			cfgTaskPerCallModelAllow.override(scope, runtimeAllow);
		};
		update();
	});
	pi.on("session_shutdown", () => unsubscribe?.());
}
