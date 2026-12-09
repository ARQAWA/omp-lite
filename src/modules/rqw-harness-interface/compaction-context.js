import data from "./compaction-context.json";

const TYPE = "omp-lite.compaction-context";
const text = message => typeof message.content === "string" ? message.content : message.content.filter(block => block.type === "text").map(block => block.text).join("\n");

export default function compactionContext(pi) {
	const send = (content, deliverAs) => pi.sendMessage({ customType: TYPE, content, display: false }, { deliverAs });
	pi.on("session.compacting", () => ({ prompt: data.prompt }));
	pi.on("session_compact", async (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		const messages = ctx.sessionManager.getBranch().filter(entry => entry.type === "message").map(entry => entry.message);
		// A run still calling tools takes the record at its next step; any other state waits for the next prompt and starts no turn.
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
		const content = data.context.replace(/\{(session|messages|git)\}/g, (_match, key) => fill[key]);
		if (working) return send(content, "aside");
		// The record waiting for the next prompt lives in memory: the copy is in the session file now, for a process that ends first.
		pi.appendEntry(TYPE, content);
		send(content, "nextTurn");
	});
	// A resumed session with a copy and no delivered record after its last compaction takes the record now.
	pi.on("session_start", (_event, ctx) => {
		const branch = ctx.sessionManager.getBranch(), tail = branch.slice(branch.findLastIndex(entry => entry.type === "compaction"));
		const copy = tail.findLast(entry => entry.type === "custom" && entry.customType === TYPE);
		if (copy && !tail.some(entry => entry.type === "custom_message" && entry.customType === TYPE)) send(copy.data, "nextTurn");
	});
}
