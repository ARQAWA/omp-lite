import { existsSync } from "node:fs";
import { join } from "node:path";
import { getProviderDefinition } from "@oh-my-pi/pi-ai/registry";
import { resolveLocalRoot } from "@oh-my-pi/pi-coding-agent/internal-urls/local-root";
import { operatorTitleText } from "@oh-my-pi/pi-coding-agent/session/messages";
import data from "./compaction-context.json";

const TYPE = "omp-lite.compaction-context";
const cut = text => text.length > data.messageLimit ? text.slice(0, data.messageLimit / 2) + data.cut + text.slice(-data.messageLimit / 2) : text;
const tail = text => text.length > data.tail ? data.cut + text.slice(-data.tail) : text;

// Both sides of the talk, oldest first. The owner's `/skill:` orders, form answers and messages from another client are his words too.
const talkOf = entries => entries.flatMap(entry => {
	const message = entry.type === "custom_message" ? { ...entry, role: "custom" } : entry.message;
	if (!message) return [];
	if (message.role === "assistant") return { who: "agent", text: message.content.filter(part => part.type === "text").map(part => part.text).join("\n").trim() };
	if (message.toolName !== "ask") return { who: "owner", text: cut(operatorTitleText(message) ?? "") };
	const { answers, notes, timedOut } = message.details ?? {};
	return answers?.length && !timedOut ? { who: "owner", text: cut(JSON.stringify({ answers, notes })) } : [];
}).filter(({ text }) => text);

// The agent's texts share what the owner's words leave of the budget, newest first: those he answered, then the others. Past it an answered one keeps its end, another drops out.
// OMP does not count this record, a bigger one would compact the session every step or two: past the limit the oldest turns go, the rest starts at the owner's words.
function render(talk) {
	const texts = talk.map(({ text }) => text);
	const answered = at => talk[at + 1]?.who !== "agent";
	const agent = [...talk.keys()].filter(at => talk[at].who === "agent").reverse();
	let left = data.budget;
	for (const { who, text } of talk) if (who === "owner") left -= text.length;
	for (const at of [...agent.filter(answered), ...agent.filter(at => !answered(at))]) {
		left -= texts[at].length;
		if (left < 0) texts[at] = answered(at) ? tail(texts[at]) : "";
	}
	const all = talk.flatMap(({ who }, at) => texts[at] ? `<${who}>\n${texts[at]}\n</${who}>` : []).join("\n");
	const from = all.length > data.limit ? all.indexOf("\n<owner>\n", all.length - data.limit) : 0;
	return { whole: !from && talk.every(({ text }, at) => texts[at] === text), text: (from ? data.cut : "") + all.slice(from) };
}

export default function compactionContext(pi) {
	let reader;
	async function read(ctx, compaction) {
		if (reader) ctx.cancelAsyncJob(reader);
		// Crutch, OMP 19.8.14: the extension API cannot call `task`. Files: sdk.ts, registry/agent-registry.ts, session/agent-session.ts, task/index.ts.
		const task = pi.pi.AgentRegistry.global().get(ctx.agent.id)?.session?.getToolByName("task");
		const result = await task?.execute(`left-${compaction}`, { agent: "omp-lite-left", name: "WhatIsLeft", task: data.task.replace("{session}", ctx.sessionManager.getSessionId()) }).catch(error => ({ content: [{ text: String(error) }] }));
		reader = result?.details?.async?.jobId;
		if (reader && ctx.isIdle()) ctx.cancelAsyncJob(reader); // the turn ended while the task was starting
		if (!reader) ctx.ui.notify(`${data.failed}: ${result?.content?.[0]?.text ?? "no task tool"}`, "warning");
	}

	pi.on("session.compacting", () => ({ prompt: data.prompt, context: data.fidelity }));
	// Crutch, OMP 19.8.14: Claude's own compaction (agent/src/compaction/anthropic.ts) drops `onPayload` and skips `before_provider_request`. Without the harness edits it is not the chat's prefix and misses its prompt cache.
	// Not `pi.registerProvider`: its stream takes every Claude request of a subagent in a worker thread to the main thread.
	getProviderDefinition("anthropic").prepareRequest = (model, options) => {
		if (!options.anthropicCompaction) return { model, options };
		const onPayload = (payload, sent) => {
			const agent = pi.pi.AgentRegistry.global().list().find(({ session }) => session?.sessionId === options.sessionId);
			return agent?.session.extensionRunner.emitBeforeProviderRequest(payload, sent, options.signal);
		};
		return { model, options: { ...options, onPayload } };
	};
	// OMP awaits this hook before every request: the record is there from the first step after a compaction and after any resume.
	pi.on("context", ({ messages }, ctx) => {
		const summary = messages.findLast(message => message.role === "compactionSummary");
		if (ctx.agent.kind !== "main" || !summary) return;
		const branch = ctx.sessionManager.getBranch();
		// The compaction this model sees: after a change of model it may not be the newest one.
		const at = branch.findLastIndex(entry => entry.type === "compaction" && Date.parse(entry.timestamp) === summary.timestamp);
		if (at < 0) return;
		const compaction = branch[at].id;
		let content = branch.find(entry => entry.customType === TYPE && entry.data?.compaction === compaction)?.data.content;
		if (!content) {
			const past = branch.slice(0, at), talk = talkOf(past.slice(past.findLastIndex(entry => entry.type === "reset_boundary") + 1));
			const { whole, text } = render(talk);
			const spec = existsSync(join(resolveLocalRoot(ctx.sessionManager), "PLAN.md"));
			content = data.context.replace("{spec}", () => spec ? data.spec : "").replace("{reader}", () => whole ? "" : data.reader).replace("{talk}", () => text);
			// An idle agent (input predictions, a manual /compact) gets the same text; the copy, the screen line and the reader wait for its first working request.
			if (!ctx.isIdle()) {
				pi.appendEntry(TYPE, { compaction, content });
				ctx.ui.notify((whole ? data.seen : data.long).replace("{owner}", talk.filter(({ who }) => who === "owner").length), "info");
				if (!whole) void read(ctx, compaction);
			}
		}
		// One place in every request, side requests too, keeps the prompt cache: before the first message born after the compaction.
		const next = messages.findIndex(message => message.timestamp > summary.timestamp);
		const place = next < 0 ? messages.length : next;
		return { messages: messages.toSpliced(place, 0, { role: "custom", customType: TYPE, content, display: false, attribution: "agent", timestamp: summary.timestamp }) };
	});
	// The owner's Esc in the wait row, done for him: only the reader is left, so the turn ends, the reader goes on, its report lands in context without a turn.
	// Esc also pauses an active /goal: there the report may wake the agent.
	pi.on("agent_end", ({ awaitingAsyncWork }, ctx) => {
		const jobs = ctx.getAsyncJobSnapshot();
		if (!awaitingAsyncWork || !jobs || !ctx.isIdle()) return;
		const left = [...jobs.running.map(job => job.id), ...jobs.delivery.pendingJobIds];
		if (left.length === 1 && left[0] === reader && ctx.sessionModes?.getState().goal.status !== "active") ctx.abort();
	});
}
