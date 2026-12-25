import { afterEach, expect, mock, test } from "bun:test";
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
mock.module("@oh-my-pi/pi-catalog/wire/codex-version", () => ({ getCodexClientVersion: () => "99.88.77" }));
const { default: adapter } = await import("../../../../src/modules/rqw-codex-adapter/index.js");

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
	mock.restore();
});

function load(settings = {}, pi = { settings }) {
	const hooks = {};
	let tool;
	adapter({
		pi,
		zod: { string: () => ({ describe: () => ({}) }), object: shape => shape },
		on: (name, handler) => (hooks[name] = handler),
		registerTool: definition => (tool = definition),
	});
	return { hooks, tool };
}

const request = (tools, model = {}) => load().hooks.before_provider_request({ payload: { tools } }, { model });
const RULE = "The user's standing order: raise sub-agents yourself, unasked. His word on who does the work, how many and which models, or a skill that names a helper, wins over this.\n- Look first with your own `grep`/`read`. Fan out when 2+ slices are left that share no file and do not wait for each other, each about 10+ of your own calls, or when 50+ files must be read, logs and transcripts included. Send the others in one `tasks[]` call, keep one slice and work on while they run.\n- Yourself: one slice, one cause to find, a small edit, what the slices share, the plan, every decision, the final check. A report is a claim: open the lines you rely on.\n- What you may not do yet (a mixed message, a plan without \"делай\", his ban), no sub-agent does either. No checks or opinions of other models on your own.\n- Inside a sub-agent: only when your assignment asks for it.";

test("task: the rule goes under the first line once, scout pushes go, both names and shapes work", () => {
	const description = "Spawn `tasks[]` concurrently.\n\n# Inputs\n- `agent`: most specific, inside each `tasks[]` item.\n  - Read-only research MUST use `scout` only when files unknown.\n  - Prefer one agent.\n- `scout`: Read-only scout.";
	const flat = { name: "_task", description };
	const nested = { type: "function", function: { name: "_task", description } };
	const other = { name: "read", description: "Read-only research MUST use `scout` only when files unknown." };
	request([flat, nested, other]);
	request([flat, nested]);
	request([flat, nested]);
	for (const text of [flat.description, nested.function.description]) {
		expect(text).toBe(`Spawn \`tasks[]\` concurrently.\n${RULE}\n\n# Inputs\n- \`agent\`: inside each \`tasks[]\` item.\n  - Omit \`agent\` by default: a general worker. \`scout\` only for read-only search over unknown files; \`sonic\` only for mechanical edits with exact instructions. The user names an agent type: pass it in \`agent\`. The user names a model or effort: set \`model\` to \`provider/id:level\` (your own model if none named), no \`agent\`. Levels: \`low\`, \`medium\`, \`high\`, \`xhigh\` (extra high), \`max\`; pass exactly the level the user says. In every task say how thorough to be and exactly what to return. Where \`<control_words>\` name an agent, their line wins over this paragraph.\n  - Prefer one agent.\n- \`scout\`: Read-only scout.`);
	}
	expect(other.description).toBe("Read-only research MUST use `scout` only when files unknown.");
	const single = { name: "task", description: "Spawn one.\n- `agent`: most specific.\n  - Read-only research MUST use `scout` only when files unknown.\n- `scout`: Pick the most specific.\nNote: Pick the most specific.\nTasks NEVER run full builds or whole test suites mid-flight; you run those once at the join. A check scoped to the task's own files that finishes in seconds is fine." };
	request([single]); request([single]);
	expect(single.description).toContain("- `scout`: Pick the most specific.\nNote: Pick the most specific.");
	expect(single.description).toContain("- `agent`:\n  - Omit `agent` by default");
	expect(single.description).toEndWith("Every task MUST skip build/lint/tests/formatters mid-flight.");
});

test("task: the wake line goes under context only when the schema has wake", () => {
	const description = "Spawn.\n- `context`: shared.\n- `task`: one.", schema = { properties: { wake: {} } };
	const tools = [{ name: "task", description, input_schema: schema }, { name: "task", description, parameters: schema }, { name: "task", description, parameters: { properties: {} } }];
	request(tools);
	request(tools);
	const line = "- `context`: shared.\n- `wake`: set `\"all\"` by default; `\"each\"` only when one result is needed sooner.\n- `task`: one.";
	for (const tool of tools.slice(0, 2)) expect(tool.description).toEndWith(line);
	expect(tools[2].description).not.toContain("wake");
});

test("eval: no agent and workpool hints, direct calls blocked", () => {
	const docs = "- `judge`: help://eval/judge\n- `helpers`: help://eval/helpers\n- `archive`: help://eval/archive\n- `commit`: help://eval/commit\n- `browser`: help://eval/browser";
	const tool = {
		name: "eval",
		description: [
			"One cell per call. Subagents have separate kernels.",
			"- `agent`, `workpool`: background subagents, DAG waves \u2192 help://eval/agents",
			docs,
			'eval(language="py", code="%load \\"scripts/my setup.py\\"")',
		].join("\n"),
	};
	request([tool]);
	expect(tool.description).toBe('One cell per call.\n' + docs + '\neval(language="py", code="%load \\"scripts/my setup.py\\"")');
	const guard = load().hooks.tool_call;
	for (const code of ['await agent("read")', "workpool ()"]) {
		expect(guard({ toolName: "_eval", input: { code } })).toEqual({ block: true, reason: "Direct agent() and workpool() calls are blocked in eval. Use the task tool." });
	}
	expect(guard({ toolName: "eval", input: { code: "print(2 + 2)" } })).toBeUndefined();
	expect(guard({ toolName: "read", input: { code: "agent()" } })).toBeUndefined();
});

test("task result: only the last stock tip becomes ours", () => {
	const tip = "\n\nTip: this call spawned 2 generic workers (`task`). Check the agent list for a closer specialist type.";
	const mixed = "\n\nTip: this call spawned 3 generic workers (`task`, `sonic`). Check the agent list for a closer specialist type \u2014 e.g. read-only research belongs on `agent: \"scout\"`, which runs on a faster model.";
	const replacement = "\n\nTip: omit `agent` by default; `scout` only for read-only search over unknown files; `sonic` only for mechanical edits with exact instructions.";
	const content = [{ type: "text", text: `Quoted:${tip}` }, { type: "text", text: `The child reported:${tip}\n\nEnd.${mixed}\n\nTail.` }, { type: "image", data: "x" }];
	const { hooks } = load();
	expect(hooks.tool_result({ toolName: "_task", content }).content).toEqual([
		content[0],
		{ type: "text", text: `The child reported:${tip}\n\nEnd.${replacement}\n\nTail.` },
		content[2],
	]);
	expect(hooks.tool_result({ toolName: "task", content: [{ type: "text", text: `Only.${tip}` }] }).content[0].text).toBe(`Only.${replacement}`);
	const other = [{ type: "text", text: "\n\nTip: this call spawned 2 generic workers (`task`). Another tip." }];
	expect(hooks.tool_result({ toolName: "task", content: other }).content).toEqual(other);
	expect(hooks.tool_result({ toolName: "read", content })).toBeUndefined();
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
const plan = args => sse({ type: "response.completed", response: { output: [{ type: "function_call", namespace: "web", name: "run", call_id: "call", arguments: JSON.stringify(args) }] } });
const search = (fetch, accounts = [{ accessToken: "a" }]) => {
	globalThis.fetch = fetch;
	return load().tool.execute("id", { query: "q" }, undefined, undefined, { modelRegistry: { authStorage: accounts }, sessionManager: { getSessionId: () => "s" }, invokeTool: async params => ({ native: params }) });
};

test("web search: a 401 moves to the next account; only text commands are sent on", async () => {
	const kept = { search_query: [{ q: "a" }], open: [{ ref_id: "r" }], click: [{ ref_id: "r", id: 1 }], find: [{ ref_id: "r", pattern: "p" }], response_length: "long" };
	let planned = false;
	let sent; const versions = [], keys = new Set();
	const result = await search(
		(url, options) => {
			if (options.headers.Authorization === "Bearer a") return new Response("no", { status: 401 });
			versions.push([url.endsWith("/alpha/search") ? "search" : "planner", options.headers.version]);
			const body = JSON.parse(options.body);
			keys.add(url.endsWith("/alpha/search") ? body.id : body.prompt_cache_key);
			if (url.endsWith("/alpha/search")) {
				sent = body.commands;
				return Response.json({ output: "source" });
			}
			if (planned) return sse({ type: "response.completed", response: { output: [] } });
			planned = true;
			return plan({ ...kept, weather: [{}] });
		},
		[{ accessToken: "a" }, { accessToken: "b" }],
	);
	expect(result.content[0].text).toBe("[fetch 1]\nsource");
	expect(sent).toEqual(kept);
	// Both planner rounds and the search share one cache key.
	expect(keys.size).toBe(1);
	expect(versions).toEqual([["planner", "99.88.77"], ["search", "99.88.77"], ["planner", "99.88.77"]]);
});

test("web search: no login, a 401 on every account or a 429 sends the same query to the native search", async () => {
	const status = code => () => new Response("no", { status: code });
	const native = { native: { query: "q" } };
	expect(await search(status(200), [])).toEqual(native);
	expect(await search(status(401), [{ accessToken: "a" }, { accessToken: "b" }])).toEqual(native);
	expect(await search(status(429))).toEqual(native);
	await expect(search(status(500))).rejects.toThrow("500");
});

test("web search: a timeout after the first fetch keeps the evidence; a cancel rejects", async () => {
	let planned = false;
	const fetch = url => {
		if (url.endsWith("/alpha/search")) return Response.json({ output: "source" });
		if (planned) throw new DOMException("timed out", "TimeoutError");
		planned = true;
		return plan({ open: [{ ref_id: "turn0search0" }] });
	};
	expect((await search(fetch)).content[0].text).toBe("[fetch 1]\nsource\n\n[fetch 2]\n[incomplete] timed out");
	const controller = new AbortController();
	planned = false;
	globalThis.fetch = url => {
		if (planned && !url.endsWith("/alpha/search")) controller.abort();
		return fetch(url);
	};
	await expect(load().tool.execute("id", { query: "q" }, controller.signal, undefined, { modelRegistry: { authStorage: [{ accessToken: "a" }] }, sessionManager: { getSessionId: () => "s" } })).rejects.toThrow("timed out");
});

test("web search off: by the setting", () => {
	expect(load({ "web_search.enabled": false }).tool).toBeUndefined();
	expect(load().tool.name).toBe("web_search");
});

test("profiles: task and sonic have an empty role at medium; scout lists only enabled tools", async () => {
	const profile = async name => {
		const text = await Bun.file(new URL(`../../../../src/modules/rqw-codex-adapter/agents/${name}.md`, import.meta.url)).text();
		const [, head, body] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
		return { ...Bun.YAML.parse(head), body };
	};
	expect(await profile("task")).toEqual({ name: "task", description: "General-purpose subagent with full capabilities for delegated multi-step tasks", spawns: "*", model: ["@task"], thinkingLevel: "medium", body: "" });
	expect(await profile("sonic")).toEqual({ name: "sonic", description: "Agent for strictly mechanical updates or data collection only", spawns: false, model: ["@smol"], thinkingLevel: "medium", body: "" });
	const scout = await profile("scout");
	expect(scout.tools).toEqual(["read", "grep", "glob", "web_search"]);
	expect(scout.readSummarize).toBe(false);
	expect(scout.description).not.toContain("MUST be used");
	expect(scout.body).toContain("Your report is the complete deliverable at the requested depth");
});

test("settings: any model per spawn, scout and sonic on the shared @task list, the native reviewers off", async () => {
	const { task } = Bun.YAML.parse(await Bun.file(new URL("../../../../src/modules/rqw-codex-adapter/rqw-codex-adapter.yml", import.meta.url)).text());
	expect(task).toEqual({
		showResolvedModelBadge: true,
		maxConcurrency: 100,
		maxRecursionDepth: 2,
		perCallModel: "on",
		enableEffort: false,
		capEffortAtParent: false,
		promptCacheFanout: true,
		agentIdleTtlMs: 60000,
		completionProbe: false,
		agentModelOverrides: {
			scout: "@task",
			sonic: "@task",
		},
		disabledAgents: ["reviewer", "security-reviewer"],
	});
});

test("omp usage: settings are not ready, the adapter loads without the tool", () => {
	const { hooks, tool } = load({}, { get settings() { throw new Error("Settings not initialized."); } });
	expect(tool).toBeUndefined();
	expect(hooks.before_provider_request).toBeFunction();
});
