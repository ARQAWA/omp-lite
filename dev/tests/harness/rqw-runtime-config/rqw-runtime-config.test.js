import { expect, test } from "bun:test";
import runtimeConfig from "../../../../src/modules/rqw-runtime-config/index.js";

const config = Bun.YAML.parse(await Bun.file(new URL("../../../../src/modules/rqw-runtime-config/config.yml", import.meta.url)).text());

test("cache warming does not force compaction", () => {
	expect(config.providers.cacheWarmingStrategy).toBe("keepalive");
});

test("streamed text and tool arguments appear without artificial pacing", () => {
	expect(config.display.smoothStreaming).toBe(false);
});

test("the removed scrollback setting stays absent", () => {
	expect(config.tui).not.toHaveProperty("completeScrollback");
});

test("compaction tries remote then soft and opens Haiku's 1M window", () => {
	expect(config.compaction.methodOrder).toEqual(["remote", "soft", "shake", "handoff", "snapcompact"]);
	expect(config.compaction.modelThresholds["anthropic/claude-haiku-5-5"]).toBe("f400000");
});

test("Sonnet 5.5 xhigh is the default model and unrelated roles and providers stay configured", () => {
	expect(config.modelRoles.default).toBe("anthropic/claude-sonnet-5-5:xhigh");
	expect(config.enabledModels[0]).toBe("anthropic/claude-sonnet-5-5");
	for (const name of ["anthropic", "google-ai-ultra", "openai-codex", "opencode-go"]) expect(config.disabledProviders).not.toContain(name);
	expect(config.disabledProviders).toContain("kiro");
	expect(config.disabledProviders).not.toContain("google-gemini-cli");
	for (const name of ["claude", "claude-md", "claude-plugins"]) expect(config.disabledProviders).toContain(name);
	for (const name of ["openrouter", "zai", "zai-api"]) expect(config.disabledProviders).toContain(name);
});

const model = (provider, id, contextWindow = 200000) => ({ provider, id, contextWindow });

async function session(models, operator = [], live = [], configOverlay = {}) {
	const hooks = {};
	const layer = perCallModelAllow => ({ task: { perCallModelAllow } });
	let settingsChanged, runtime;
	const scope = {
		roles: { web: config.modelRoles.web },
		mirrorState: () => ({ global: { ...layer(operator), enabledModels: config.enabledModels }, project: layer(live), configOverlay, overrides: layer(runtime) }),
		onLayersChange: listener => { settingsChanged = listener; return () => { settingsChanged = undefined; }; },
		overrideModelRoles: roles => Object.assign(scope.roles, roles),
	};
	const setting = key => ({ override: (scope, value) => { scope[key] = value; } });
	const modules = [
		{ cfgEnabledModels: setting("enabled") },
		{ cfgCompactionModelThresholds: setting("thresholds") },
		{ cfgTaskPerCallModelAllow: { override: (scope, value) => { scope.allow = runtime = value; } } },
	];
	let listener;
	const registry = {
		getAvailableForProviders: providers => models.filter(model => providers.has(model.provider)),
		subscribeMirror: fn => { listener = fn; return { unsubscribe: () => { listener = undefined; } }; },
	};
	await runtimeConfig({ on: (name, fn) => { hooks[name] = fn; }, pi: { settings: scope } }, modules);
	hooks.session_start({}, { agent: { kind: "main" }, modelRegistry: registry });
	return { scope, discover: () => listener(), shutdown: () => { hooks.session_shutdown(); return listener; },
		restrict: async (ids, overridden = false) => {
			if (overridden) scope.allow = runtime = ids;
			else live = ids;
			settingsChanged();
		} };
}

test("the live catalog updates both model lists and compaction thresholds", async () => {
	const sonnet = "anthropic/claude-sonnet-5-5", google = "google-ai-ultra/gemini-4-neon", astra = "openai-codex/gpt-6.2-astra";
	const models = [model("anthropic", "claude-sonnet-5-5"), model("anthropic", "claude-sonnet-4-6", 900000), model("google-ai-ultra", "gemini-4-neon", 1048576), model("openai-codex", "gpt-6.2-astra", 499999)];
	const { scope, discover, shutdown } = await session(models);
	expect(scope.enabled).toEqual([sonnet, google, astra]);
	expect(scope.roles.perCall.split(", ")).toEqual(scope.enabled);
	expect(scope.allow).toEqual(scope.enabled);
	expect(scope.thresholds).toEqual({ "anthropic/claude-sonnet-4-6": "f400000", [google]: "f400000" });
	models.push(model("openai-codex", "gpt-6.1-sol", 500000), model("openai-codex", "gpt-6.1-terra", 500000), model("openai-codex", "gpt-6.2-sol", 599999), model("anthropic", "claude-opus-5-5", 600000));
	discover();
	expect(scope.enabled).toEqual([sonnet, "anthropic/claude-opus-5-5", google, "openai-codex/gpt-6.1-sol", "openai-codex/gpt-6.1-terra", astra, "openai-codex/gpt-6.2-sol"]);
	expect(scope.roles.perCall.split(", ")).toEqual(scope.enabled);
	expect(scope.allow).toEqual(scope.enabled);
	expect(scope.thresholds).toEqual({ "anthropic/claude-sonnet-4-6": "f400000", "anthropic/claude-opus-5-5": "f400000", [google]: "f400000", "openai-codex/gpt-6.1-sol": "f400000", "openai-codex/gpt-6.1-terra": "f400000", "openai-codex/gpt-6.2-sol": "f400000" });
	expect(scope.roles.web).toBe(config.modelRoles.web);
	expect(shutdown()).toBeUndefined();
});

test("OpenCode Go keeps only its configured models as the catalog updates", async () => {
	const enabled = ["opencode-go/deepseek-v4.1-flash", "opencode-go/hy4-flash", "opencode-go/muse-ember-1.1-free", "opencode-go/subq-savant-1.4-free"];
	expect(config.enabledModels.filter(id => id.startsWith("opencode-go/"))).toEqual(enabled);
	for (const overlay of [{}, { enabledModels: ["opencode-go/new-model"] }]) {
		const models = [...enabled.map(id => model("opencode-go", id.slice("opencode-go/".length))), model("opencode-go", "hungerg-free", 1000000)];
		const { scope, discover, shutdown } = await session(models, [], [], overlay);
		expect(scope.enabled).toEqual(overlay.enabledModels ? ["rqw/no-model"] : enabled);
		models.push(model("opencode-go", "new-model"));
		discover();
		const expected = overlay.enabledModels ?? enabled;
		expect(scope.enabled).toEqual(expected);
		expect(scope.roles.perCall.split(", ")).toEqual(expected);
		expect(scope.allow).toEqual(expected);
		expect(scope.thresholds).toEqual({ "opencode-go/hungerg-free": "f400000" });
		shutdown();
	}
});

test("operator and project per-call allowlists both narrow the catalog", async () => {
	const models = [model("anthropic", "claude-sonnet-5-5"), model("openai-codex", "gpt-6.1-terra"), model("openai-codex", "gpt-6.2-sol")];
	const { scope, restrict } = await session(models, ["anthropic/claude-sonnet-5-5", " openai-codex/gpt-6.1-terra "], ["openai-codex/gpt-6.1-terra ", "openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["openai-codex/gpt-6.1-terra"]);
	await restrict(["openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["rqw/no-model"]);
	await restrict(["openai-codex/gpt-6.2-sol"], true);
	expect(scope.allow).toEqual(["rqw/no-model"]);
});
