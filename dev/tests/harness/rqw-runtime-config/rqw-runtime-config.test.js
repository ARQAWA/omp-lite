import { expect, test } from "bun:test";
import runtimeConfig from "../../../../src/modules/rqw-runtime-config/index.js";

const config = Bun.YAML.parse(await Bun.file(new URL("../../../../src/modules/rqw-runtime-config/config.yml", import.meta.url)).text());

test("subagents share one list of four models, and OMP never nudges a finished turn about todo", () => {
	expect(config.modelRoles.task).toBe("anthropic/claude-sonnet-5-6:high, openai-codex/gpt-6.1-terra:xhigh, google-ai-ultra/gemini-helium:high, opencode-go/deepseek-v4.1-flash:high");
	expect(config.todo.remindersMax).toBe(0);
});

test("cache warming does not force compaction", () => {
	expect(config.providers.cacheWarmingStrategy).toBe("keepalive");
});

test("streamed text and tool arguments appear without artificial pacing", () => {
	expect(config.display.smoothStreaming).toBe(false);
});

test("the removed scrollback setting stays absent", () => {
	expect(config.tui).not.toHaveProperty("completeScrollback");
});

test("computer, wait snapshots, and unlimited subagent runtime are configured", () => {
	expect(config.computer.enabled).toBe(true);
	expect(config.wait.idleTimeout).toBe("15m");
	expect(config.task.maxRuntimeMs).toBe(0);
	expect(config.task.softRequestBudget).toBe(0);
});

test("compaction tries remote then soft and opens Haiku's 1M window", () => {
	expect(config.compaction).toMatchObject({ idleEnabled: false, reserveTokens: 32768, summaryMaxTokens: 32768 });
	expect(config.compaction.methodOrder).toEqual(["remote", "soft", "shake", "handoff", "snapcompact"]);
	expect(config.compaction.modelThresholds["anthropic/claude-haiku-5-5"]).toBe("f400000");
});

test("Sonnet 5.6 xhigh is the default model and unrelated roles and providers stay configured", () => {
	expect(config.modelRoles.default).toBe("anthropic/claude-sonnet-5-6:xhigh");
	expect(config.enabledModels[0]).toBe("anthropic/claude-sonnet-5-6");
	for (const name of ["anthropic", "google-ai-ultra", "openai-codex", "opencode-go"]) expect(config.disabledProviders).not.toContain(name);
	expect(config.disabledProviders).toContain("kiro");
	expect(config.disabledProviders).not.toContain("google-gemini-cli");
	for (const name of ["claude", "claude-md", "claude-plugins"]) expect(config.disabledProviders).toContain(name);
	for (const name of ["coralbricks-subscription", "openrouter", "zai"]) expect(config.disabledProviders).toContain(name);
});

const model = (provider, id, contextWindow = 200000) => ({ provider, id, contextWindow });

async function session(models, operator = [], live = [], configOverlay = {}, loggedIn = models.map(m => m.provider)) {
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
	const providers = new Set(loggedIn), accounts = new Set();
	const registry = {
		getAvailableForProviders: allowed => models.filter(m => providers.has(m.provider) && allowed.has(m.provider)),
		subscribeMirror: fn => { listener = fn; return { unsubscribe: () => { listener = undefined; } }; },
		authStorage: { credentials: { onGeneration: fn => { accounts.add(fn); return () => { accounts.delete(fn); }; } } },
	};
	const credentialsChanged = () => { for (const fn of accounts) fn(1); };
	await runtimeConfig({ on: (name, fn) => { hooks[name] = fn; }, pi: { settings: scope } }, modules);
	hooks.session_start({}, { agent: { kind: "main" }, modelRegistry: registry });
	return { scope, discover: () => listener(), shutdown: () => { hooks.session_shutdown(); return listener; },
		login: provider => { providers.add(provider); credentialsChanged(); },
		logout: provider => { providers.delete(provider); credentialsChanged(); },
		restrict: async (ids, overridden = false) => {
			if (overridden) scope.allow = runtime = ids;
			else live = ids;
			settingsChanged();
		} };
}

test("the live catalog updates both model lists and compaction thresholds", async () => {
	const sonnet = "anthropic/claude-sonnet-5-6", google = "google-ai-ultra/gemini-4-neon", astra = "openai-codex/gpt-6.3-astra";
	const models = [model("anthropic", "claude-sonnet-5-6"), model("anthropic", "claude-sonnet-5-5", 900000), model("google-ai-ultra", "gemini-4-neon", 1048576), model("openai-codex", "gpt-6.3-astra", 499999)];
	const { scope, discover, shutdown } = await session(models);
	expect(scope.enabled).toEqual([sonnet, google, astra]);
	expect(scope.roles.perCall.split(", ")).toEqual(scope.enabled);
	expect(scope.allow).toEqual(scope.enabled);
	expect(scope.thresholds).toEqual({ "anthropic/claude-sonnet-5-5": "f400000", [google]: "f400000" });
	models.push(model("openai-codex", "gpt-6.1-sol", 500000), model("openai-codex", "gpt-6.1-terra", 500000), model("openai-codex", "gpt-6.2-sol", 599999), model("anthropic", "claude-opus-5-6", 600000));
	discover();
	expect(scope.enabled).toEqual([sonnet, "anthropic/claude-opus-5-6", google, "openai-codex/gpt-6.1-sol", "openai-codex/gpt-6.1-terra", "openai-codex/gpt-6.2-sol", astra]);
	expect(scope.roles.perCall.split(", ")).toEqual(scope.enabled);
	expect(scope.allow).toEqual(scope.enabled);
	expect(scope.thresholds).toEqual({ "anthropic/claude-sonnet-5-5": "f400000", "anthropic/claude-opus-5-6": "f400000", [google]: "f400000", "openai-codex/gpt-6.1-sol": "f400000", "openai-codex/gpt-6.1-terra": "f400000", "openai-codex/gpt-6.2-sol": "f400000" });
	expect(scope.roles.web).toBe(config.modelRoles.web);
	expect(shutdown()).toBeUndefined();
});

test("a login and a logout update both model lists and thresholds without a restart", async () => {
	const sonnet = "anthropic/claude-sonnet-5-6", google = "google-ai-ultra/gemini-4-neon";
	const models = [model("anthropic", "claude-sonnet-5-6"), model("google-ai-ultra", "gemini-4-neon", 1048576)];
	const { scope, login, logout } = await session(models, [], [], {}, ["anthropic"]);
	const expectLists = (enabled, thresholds) => {
		expect(scope.enabled).toEqual(enabled);
		expect(scope.roles.perCall.split(", ")).toEqual(enabled);
		expect(scope.allow).toEqual(enabled);
		expect(scope.thresholds).toEqual(thresholds);
	};
	expectLists([sonnet], {});
	login("google-ai-ultra");
	expectLists([sonnet, google], { [google]: "f400000" });
	logout("google-ai-ultra");
	expectLists([sonnet], {});
});

test("session shutdown stops the login and logout updates", async () => {
	const models = [model("anthropic", "claude-sonnet-5-6"), model("google-ai-ultra", "gemini-4-neon")];
	const { scope, login, shutdown } = await session(models, [], [], {}, ["anthropic"]);
	shutdown();
	login("google-ai-ultra");
	expect(scope.enabled).toEqual(["anthropic/claude-sonnet-5-6"]);
});

test("OpenCode Go keeps only its configured models as the catalog updates", async () => {
	const enabled = ["opencode-go/deepseek-v4.1-flash"];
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

test("Haiku and Luna stay in the picker and never reach subagents", async () => {
	const { scope } = await session([model("anthropic", "claude-sonnet-5-6"), model("anthropic", "claude-haiku-5-5"), model("openai-codex", "gpt-6-luna")]);
	expect(scope.enabled).toHaveLength(3);
	expect(scope.allow).toEqual(["anthropic/claude-sonnet-5-6"]);
});

test("operator and project per-call allowlists both narrow the catalog", async () => {
	const models = [model("anthropic", "claude-sonnet-5-6"), model("openai-codex", "gpt-6.1-terra"), model("openai-codex", "gpt-6.2-sol")];
	const { scope, restrict } = await session(models, ["anthropic/claude-sonnet-5-6", " openai-codex/gpt-6.1-terra "], ["openai-codex/gpt-6.1-terra ", "openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["openai-codex/gpt-6.1-terra"]);
	await restrict(["openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["rqw/no-model"]);
	await restrict(["openai-codex/gpt-6.2-sol"], true);
	expect(scope.allow).toEqual(["rqw/no-model"]);
});
