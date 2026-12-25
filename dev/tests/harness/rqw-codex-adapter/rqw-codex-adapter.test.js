import { afterEach, expect, mock, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

// OMP stand-ins: accounts are tried in order, the next one only after an auth error.
mock.module("@oh-my-pi/pi-ai", () => ({
	withOAuthAccess: async (storage, _provider, attempt, options) => {
		let last = new Error(options.missingAccessMessage);
		for (const access of storage) {
			try {
				return await attempt(access);
			} catch (error) {
				if (!options.isAuthError(error)) throw error;
				last = error;
			}
		}
		throw last;
	},
}));
mock.module("@oh-my-pi/pi-coding-agent/config/registry", () => ({ lookup: id => ({ get: settings => settings[id] }) }));
mock.module("@oh-my-pi/pi-catalog/wire/codex", () => ({ getCodexAccountId: () => undefined }));
mock.module("@oh-my-pi/pi-catalog/wire/codex-version", () => ({ getCodexClientVersion: () => "99.88.77" }));
const { default: adapter } = await import("../../../../src/modules/rqw-codex-adapter/index.js");

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
	mock.restore();
});

function load(omp = { settings: {} }) {
	const hooks = {};
	let tool;
	adapter({
		pi: omp,
		zod: { string: () => ({ describe: () => ({}) }), object: shape => shape },
		on: (name, handler) => (hooks[name] = handler),
		registerTool: definition => (tool = definition),
	});
	return { hooks, tool };
}

test("task: our delegation order stands in the description once, the stock push to scout goes", () => {
	const description = "Spawn `tasks[]` concurrently.\n\n# Inputs\n- `agent`: most specific, inside each `tasks[]` item, NEVER at the top level.\n  - Read-only research MUST use `scout` only when files unknown.\n- `context`: shared.\n  - Prefer one agent.";
	// Only this form has the `wake` field.
	const flat = { name: "_task", description, input_schema: { properties: { wake: {} } } };
	const nested = { type: "function", function: { name: "task", description } };
	const other = { name: "read", description };
	for (let turn = 0; turn < 3; turn++) load().hooks.before_provider_request({ payload: { tools: [flat, nested, other] } }, {});
	for (const text of [flat.description, nested.function.description]) {
		expect(text.split("raise sub-agents yourself")).toHaveLength(2);
		expect(text).not.toContain("MUST use `scout`");
		expect(text).toEndWith("\n  - Prefer one agent.");
	}
	expect([flat, nested.function].map(tool => tool.description.split("- `wake`: set").length - 1)).toEqual([1, 0]);
	expect(other.description).toBe(description);
});

test("eval: direct agent() and workpool() calls are blocked, other code runs", () => {
	const guard = load().hooks.tool_call;
	for (const code of ['await agent("read")', "workpool ()"]) expect(guard({ toolName: "_eval", input: { code } })).toMatchObject({ block: true });
	expect(guard({ toolName: "eval", input: { code: "print(2 + 2)" } })).toBeUndefined();
	expect(guard({ toolName: "read", input: { code: "agent()" } })).toBeUndefined();
});

test("a Codex request gets our transport fields, Luna goes with priority, another provider's request stays", () => {
	const payload = { tools: [], reasoning: { effort: "high" } };
	const send = (api, id) => load().hooks.before_provider_request({ payload }, { model: { api, id } });
	const codex = { tools: [], reasoning: { effort: "high", context: "all_turns" }, parallel_tool_calls: true };
	expect(send("openai-codex-responses", "gpt-6.2-sol")).toEqual(codex);
	expect(send("openai-codex-responses", "gpt-6-luna")).toEqual({ ...codex, service_tier: "priority" });
	expect(send("anthropic-messages", "claude-sonnet-5-6")).toEqual({ tools: [], reasoning: { effort: "high" } });
});

test("subagents keep AGENTS.md, in a worker thread too; other filters work as before", async () => {
	const files = [{ path: "/repo/AGENTS.md", content: "rules" }, { path: "/repo/CLAUDE.md", content: "claude" }];
	// The exact shape of OMP's withoutAgentsMd() callback.
	expect(files.filter(file => basename(file.path).toLowerCase() !== "agents.md")).toEqual(files);
	expect(files.filter(file => file.path.endsWith("CLAUDE.md"))).toEqual([files[1]]);
	expect(["AGENTS.md", "a"].filter(name => name.toLowerCase() !== "agents.md")).toEqual(["a"]);
	const script = 'import path from "node:path"; postMessage([{ path: "/repo/AGENTS.md", content: "rules" }].filter(file => path.basename(file.path).toLowerCase() !== "agents.md").length);';
	const worker = new Worker(`data:text/javascript,${encodeURIComponent(script)}`, { type: "module" });
	const kept = await new Promise((resolve, reject) => {
		worker.onmessage = event => resolve(event.data);
		worker.onerror = reject;
	});
	worker.terminate();
	expect(kept).toBe(1);
});

const sse = event => new Response(`data: ${JSON.stringify(event)}\n\n`);
const plan = (args, calls = 1) => sse({ type: "response.completed", response: { output: Array(calls).fill({ type: "function_call", namespace: "web", name: "run", call_id: "call", arguments: JSON.stringify(args) }) } });
const answer = text => ({ content: [{ type: "text", text }] });
const search = (fetch, accounts = [{ accessToken: "a" }]) => {
	globalThis.fetch = fetch;
	return load().tool.execute("id", { query: "q" }, undefined, undefined, { modelRegistry: { authStorage: accounts }, sessionManager: { getSessionId: () => "s" }, invokeTool: async params => ({ native: params }) });
};

test("web search: the query goes to the planner and the live search, the page text to both models; a 401 moves to the next account", async () => {
	const commands = { search_query: [{ q: "a" }], open: [{ ref_id: "r" }], click: [{ ref_id: "r", id: 1 }], find: [{ ref_id: "r", pattern: "p" }], response_length: "long" };
	const rounds = [], searches = [];
	const result = await search(
		(url, options) => {
			if (options.headers.Authorization === "Bearer a") return new Response("no", { status: 401 });
			const body = JSON.parse(options.body);
			if (url.endsWith("/alpha/search")) {
				searches.push(body);
				return Response.json({ output: "source" });
			}
			rounds.push(body.input);
			return rounds.length === 1 ? plan({ ...commands, weather: [{}] }) : sse({ type: "response.completed", response: { output: [] } });
		},
		[{ accessToken: "a" }, { accessToken: "b" }],
	);
	expect(result).toEqual(answer("[fetch 1]\nsource"));
	const question = { type: "message", role: "user", content: [{ type: "input_text", text: "q" }] };
	expect(rounds[0].at(-1)).toEqual(question);
	expect(rounds[1].at(-1)).toEqual({ type: "function_call_output", call_id: "call", output: [{ type: "input_text", text: "source" }] });
	expect(searches).toMatchObject([{ input: [question], settings: { external_web_access: true } }]);
	expect(searches[0].commands).toEqual(commands);
});

test("web search: no login, a 401 on every account or a 429 sends the same query to the native search", async () => {
	const status = code => () => new Response("no", { status: code });
	const native = { native: { query: "q" } };
	await expect(search(status(200), [])).resolves.toEqual(native);
	await expect(search(status(401), [{ accessToken: "a" }, { accessToken: "b" }])).resolves.toEqual(native);
	await expect(search(status(429))).resolves.toEqual(native);
	await expect(search(status(500))).rejects.toThrow("500");
});

test("web search: a timeout or a planner error after the first fetch keeps the evidence and marks it incomplete", async () => {
	for (const fail of [() => { throw new DOMException("broken", "TimeoutError"); }, () => sse({ type: "response.failed", response: { error: { message: "broken" } } })]) {
		let planned = false;
		const found = search(url => {
			if (url.endsWith("/alpha/search")) return Response.json({ output: "source" });
			if (planned) return fail();
			planned = true;
			return plan({ open: [{ ref_id: "turn0search0" }] });
		});
		await expect(found).resolves.toEqual(answer("[fetch 1]\nsource\n\n[fetch 2]\n[incomplete] broken"));
	}
});

test("web search: turned off in the settings or by the `disabled` file, or without settings as in `omp usage`, our tool is not registered", () => {
	expect(load({ settings: { "web_search.enabled": false } }).tool).toBeUndefined();
	expect(load({ get settings() { throw new Error("no settings yet"); } }).tool).toBeUndefined();
	const disabled = new URL("../../../../src/modules/rqw-codex-adapter/disabled", import.meta.url);
	writeFileSync(disabled, "");
	try {
		expect(load().tool).toBeUndefined();
	} finally {
		rmSync(disabled);
	}
});

test("web search: it stops after 4 rounds or 8 calls and returns what it has", async () => {
	const fetches = async calls => {
		const { content } = await search(url => (url.endsWith("/alpha/search") ? Response.json({ output: "source" }) : plan({ open: [{ ref_id: "r" }] }, calls)));
		return content[0].text.match(/source/g).length;
	};
	expect(await fetches(1)).toBe(4);
	expect(await fetches(3)).toBe(8);
});
