import data from "./compaction-context.json";

const TYPE = "omp-lite.compaction-context";
const text = message => typeof message.content === "string" ? message.content : message.content.filter(block => block.type === "text").map(block => block.text).join("\n");

export default function compactionContext(pi) {
	let orch;
	pi.events?.on("rqw-orch:mode", value => { orch = value; });
	function delivery(content, ctx) {
		if (!orch || orch.id !== ctx.sessionManager.getSessionId()) return content;
		const hint = data.archive.replaceAll("{session}", orch.id);
		return content.replace(hint, data.orch).replaceAll(data.cut, data.orchCut);
	}
	pi.on("session.compacting", () => ({ prompt: data.prompt, context: data.fidelity }));
	pi.on("session_compact", async (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		const branch = ctx.sessionManager.getBranch(), messages = branch.slice(branch.findLastIndex(entry => entry.type === "reset_boundary") + 1).filter(entry => entry.type === "message").map(entry => entry.message);
		// A run still calling tools takes the record at its next step; any other state keeps it in the session file for the next prompt.
		const working = !ctx.isIdle() && messages.findLast(message => message.role === "assistant")?.content.some(block => block.type === "toolCall");
		const prompts = [];
		let left = data.budget;
		for (const message of messages.filter(message => message.role === "user" && message.attribution !== "agent" && !message.synthetic).reverse()) {
			const full = text(message).trim(), half = data.messageLimit / 2, part = full.length > data.messageLimit ? full.slice(0, half) + data.cut + full.slice(-half) : full;
			if (part.length > left) break;
			left -= part.length;
			prompts.push(`[${prompts.length + 1}] ${part}`);
		}
		const git = await pi.exec("git", ["status", "--short"], { timeout: 5000 }).catch(() => ({ code: 1 }));
		const lines = git.code ? [data.noGit] : git.stdout.trimEnd().split("\n");
		const fill = { session: ctx.sessionManager.getSessionId(), messages: prompts.join("\n\n"), git: lines.slice(0, data.gitLines).join("\n") + (lines.length > data.gitLines ? data.more : "") || data.clean };
		const content = data.context.replace("{history}", data.archive).replace(/\{(session|messages|git)\}/g, (_match, key) => fill[key]);
		if (working) return pi.sendMessage({ customType: TYPE, content: delivery(content, ctx), display: false }, { deliverAs: "aside" });
		pi.appendEntry(TYPE, content);
	});
	// The kept record goes out once, with the first prompt after its compaction: in this process or after any resume.
	// A message sent from session_switch is lost: OMP replaces the agent's messages after that event.
	pi.on("before_agent_start", (_event, ctx) => {
		const branch = ctx.sessionManager.getBranch(), at = branch.findLastIndex(entry => entry.type === "compaction" || entry.type === "reset_boundary"), tail = branch[at]?.type === "compaction" ? branch.slice(at) : [];
		const kept = tail.findLast(entry => entry.type === "custom" && entry.customType === TYPE);
		if (kept && !tail.some(entry => entry.type === "custom_message" && entry.customType === TYPE)) return { message: { customType: TYPE, content: delivery(kept.data, ctx), display: false, attribution: "agent" } };
	});
}
