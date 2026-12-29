import { expect, test } from "bun:test";
import runtimeConfig from "../../../../src/modules/rqw-runtime-config/index.js";

const model = (provider, id, contextWindow = 200000) => ({ provider, id, contextWindow });

async function session(models, operator = [], live = [], configOverlay = {}, loggedIn = models.map(m => m.provider)) {
	const hooks = {};
	const layer = perCallModelAllow => ({ task: { perCallModelAllow } });
	let settingsChanged, runtime;
	const scope = {
		overrides: 0,
		roles: { web: "openai-codex/gpt-6-luna" },
		mirrorState: () => ({ global: { ...layer(operator), enabledModels: ["opencode-go/deepseek-v4.1-flash"] }, project: layer(live), configOverlay, overrides: layer(runtime) }),
		onLayersChange: listener => { settingsChanged = listener; return () => { if (settingsChanged === listener) settingsChanged = undefined; }; },
		overrideModelRoles: roles => Object.assign(scope.roles, roles),
	};
	// OMP tells its listeners about every override, ours too. Past 50 the fake stops: an endless loop must fail, not hang.
	const changed = () => { if (++scope.overrides < 50) settingsChanged?.(); };
	const setting = key => ({ override: (scope, value) => { scope[key] = value; changed(); } });
	const modules = [
		{ cfgEnabledModels: setting("enabled") },
		{ cfgCompactionModelThresholds: setting("thresholds") },
		{ cfgTaskPerCallModelAllow: { override: (scope, value) => { scope.allow = runtime = value; changed(); } } },
	];
	let listener;
	const providers = new Set(loggedIn), accounts = new Set();
	const registry = {
		getAvailableForProviders: allowed => models.filter(m => providers.has(m.provider) && allowed.has(m.provider)),
		subscribeMirror: fn => { listener = fn; return { unsubscribe: () => { if (listener === fn) listener = undefined; } }; },
		authStorage: { credentials: { onGeneration: fn => { accounts.add(fn); return () => accounts.delete(fn); } } },
	};
	const credentialsChanged = () => { for (const fn of accounts) fn(1); };
	const start = async () => {
		await runtimeConfig({ on: (name, fn) => { hooks[name] = fn; }, pi: { settings: scope } }, modules);
		hooks.session_start({}, { agent: { kind: "main" }, modelRegistry: registry });
	};
	await start();
	return { scope, start, shutdown: () => hooks.session_shutdown(), discover: () => listener(),
		login: provider => { providers.add(provider); credentialsChanged(); },
		logout: provider => { providers.delete(provider); credentialsChanged(); },
		restrict: async ids => {
			live = ids;
			settingsChanged();
		},
		// A restriction set for this session only.
		overrideAllow: async ids => {
			runtime = ids;
			settingsChanged();
		} };
}

test("the live catalog updates both model lists and compaction thresholds", async () => {
	const sonnet = "anthropic/claude-sonnet-5-6", google = "google-ai-ultra/gemini-4-neon", astra = "openai-codex/gpt-6.3-astra";
	const models = [model("anthropic", "claude-sonnet-5-6"), model("anthropic", "claude-sonnet-5-5", 900000), model("google-ai-ultra", "gemini-4-neon", 1048576), model("openai-codex", "gpt-6.3-astra", 499999)];
	const { scope, discover } = await session(models);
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
	expect(scope.roles.web).toBe("openai-codex/gpt-6-luna");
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

test("OpenCode Go keeps only its configured models as the catalog updates", async () => {
	const enabled = ["opencode-go/deepseek-v4.1-flash"];
	for (const overlay of [{}, { enabledModels: ["opencode-go/new-model"] }]) {
		const models = [...enabled.map(id => model("opencode-go", id.slice("opencode-go/".length))), model("opencode-go", "hungerg-free", 1000000)];
		const { scope, discover } = await session(models, [], [], overlay);
		expect(scope.enabled).toEqual(overlay.enabledModels ? ["rqw/no-model"] : enabled);
		models.push(model("opencode-go", "new-model"));
		discover();
		const expected = overlay.enabledModels ?? enabled;
		expect(scope.enabled).toEqual(expected);
		expect(scope.roles.perCall.split(", ")).toEqual(expected);
		expect(scope.allow).toEqual(expected);
		expect(scope.thresholds).toEqual({ "opencode-go/hungerg-free": "f400000" });
	}
});

test("Haiku and Luna stay in the picker and never reach subagents", async () => {
	const { scope } = await session([model("anthropic", "claude-sonnet-5-6"), model("anthropic", "claude-haiku-5-5"), model("openai-codex", "gpt-6-luna")]);
	expect(scope.enabled).toHaveLength(3);
	expect(scope.allow).toEqual(["anthropic/claude-sonnet-5-6"]);
});

test("our own overrides do not start the update again", async () => {
	const { scope } = await session([model("anthropic", "claude-sonnet-5-6")]);
	await Bun.sleep(0);
	expect(scope.overrides).toBe(3);
});

test("operator, project and session per-call allowlists all narrow the catalog", async () => {
	const models = [model("anthropic", "claude-sonnet-5-6"), model("openai-codex", "gpt-6.1-terra"), model("openai-codex", "gpt-6.2-sol")];
	const { scope, restrict, overrideAllow } = await session(models, ["anthropic/claude-sonnet-5-6", " openai-codex/gpt-6.1-terra "], ["openai-codex/gpt-6.1-terra ", "openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["openai-codex/gpt-6.1-terra"]);
	await restrict(["openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["rqw/no-model"]);
	await restrict([]);
	expect(scope.allow).toEqual(["anthropic/claude-sonnet-5-6", "openai-codex/gpt-6.1-terra"]);
	await overrideAllow(["openai-codex/gpt-6.1-terra", "openai-codex/gpt-6.2-sol"]);
	expect(scope.allow).toEqual(["openai-codex/gpt-6.1-terra"]);
});

test("after extension reload a new model reaches subagents while the session allowlist stays", async () => {
	const sonnet = "anthropic/claude-sonnet-5-6", sol = "openai-codex/gpt-6.2-sol", astra = "openai-codex/gpt-6.3-astra";
	for (const limit of [undefined, [sonnet]]) {
		const models = [model("anthropic", "claude-sonnet-5-6"), model("openai-codex", "gpt-6.2-sol")];
		const { scope, overrideAllow, shutdown, start } = await session(models);
		if (limit) {
			await overrideAllow(limit);
			await Promise.resolve();
		}
		shutdown();
		models.push(model("openai-codex", "gpt-6.3-astra"));
		await start();
		expect(scope.allow).toEqual(limit ? [sonnet] : [sonnet, sol, astra]);
	}
});
