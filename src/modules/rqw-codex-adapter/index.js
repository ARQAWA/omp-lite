// RQW Codex Adapter, OMP 19.8.16: AGENTS.md for subagents, live Codex web search, Codex transport.
import { existsSync } from "node:fs";
import { withOAuthAccess } from "@oh-my-pi/pi-ai";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import "./agentsmd.js";
import { research } from "./websearch.js";

const PLANNER =
	"You gather web evidence. Call web.run to search or to open pages, read what it returns, and refine the queries until the evidence answers the question. Never answer from memory and never use another tool. When the evidence is sufficient, reply with one short line and no tool call.";
const NO_LOGIN = "No openai-codex ChatGPT login. Run /login openai-codex (a ChatGPT subscription is required).";

export default function rqwCodexAdapter(pi) {
	pi.on("before_provider_request", (event, ctx) => {
		const body = event.payload;
		if (ctx.model?.api !== "openai-codex-responses" || !Array.isArray(body?.tools)) return body;
		return {
			...body,
			parallel_tool_calls: true,
			reasoning: { ...body.reasoning, context: "all_turns" },
			...(/luna/i.test(ctx.model.id) && { service_tier: "priority" }),
		};
	});

	// An empty `disabled` file here brings the built-in web_search back; `web_search.enabled: false` turns search off.
	// `omp usage` loads extensions before the settings: `pi.pi.settings` throws there, and that process needs no tool.
	let off;
	try { off = lookup("web_search.enabled")?.get(pi.pi.settings) === false; } catch { return; }
	if (off || existsSync(new URL("./disabled", import.meta.url))) return;
	pi.registerTool({
		name: "web_search",
		label: "Web Search",
		description: "Search the live web through the ChatGPT Codex backend; returns fetched page text with sources.",
		parameters: pi.zod.object({ query: pi.zod.string().describe("The search query or question.") }),
		approval: "read",
		async execute(_id, { query }, signal, _onUpdate, ctx) {
			// OMP's own retry: the session's account first; a 401 moves to the next account until none is left.
			const found = await withOAuthAccess(ctx.modelRegistry.authStorage, "openai-codex", access => research(query, PLANNER, access, signal), {
				sessionId: ctx.sessionManager.getSessionId(),
				signal,
				isAuthError: error => error?.status === 401,
				missingAccessMessage: NO_LOGIN,
			}).catch(error => {
				// No ChatGPT login, a 401 on every account or a 429: OMP's native web_search walks the `web` chain.
				if (signal?.aborted || !(error.message === NO_LOGIN || [401, 429].includes(error.status))) throw error;
			});
			if (!found) return ctx.invokeTool({ query }, { signal });
			if (!found.length) throw new Error("Codex web.run returned no evidence.");
			return { content: [{ type: "text", text: found.map((text, index) => `[fetch ${index + 1}]\n${text}`).join("\n\n") }] };
		},
	});
}
