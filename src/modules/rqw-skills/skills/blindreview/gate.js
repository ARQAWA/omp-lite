// Runs inside an OMP `eval` cell: read, write, tool and print are its globals.
import { existsSync } from "node:fs";
import { dirname } from "node:path";

// A subagent's transcript lies in a folder named after its parent's transcript.
function ownerSession(file) {
	while (existsSync(`${dirname(file)}.jsonl`)) file = `${dirname(file)}.jsonl`;
	return file;
}

// The branch OMP replays, from the leaf up by `parentId`: rewound turns are off it, while compaction, `/clear`
// and the history a fork copied are on it. `archive` and `history://` lack `/skill:` texts or `/clear`.
async function branch(file) {
	const entries = (await Bun.file(file).text()).split("\n").filter(Boolean).map(line => JSON.parse(line));
	const byId = new Map(entries.map(entry => [entry.id, entry]));
	// OMP's leaf: the last entry, or the one a late off-branch marker keeps.
	const { id, activeLeafId: leaf = id } = entries.at(-1);
	const path = [];
	for (let next = leaf; next; next = path.at(-1).parentId) {
		const entry = byId.get(next);
		if (!entry || path.length === entries.length) throw new Error(`Broken transcript ${file} at entry ${next}.`);
		path.push(entry);
	}
	return path.reverse();
}

const textOf = content => (typeof content === "string" ? content : content.filter(part => part.type === "text").map(part => part.text).join("\n"));

// Owner messages and answered `ask` calls, each after the replies it answers: those that ended a turn since the
// previous one, and the last.
function orderFrom(entries) {
	const parts = [], asks = new Map();
	let replies = [], last;
	const add = (who, at, text) => parts.push(`=== ${who}, ${at}\n${text}`);
	const addReplies = () => {
		if (last && !replies.includes(last)) replies.push(last);
		for (const reply of replies) add("assistant", ...reply);
		replies = [];
		last = undefined;
	};
	for (const { type, timestamp: at, message, customType, attribution, details } of entries) {
		const skill = customType === "skill-prompt" && attribution === "user";
		if (skill || (message?.role === "user" && message.attribution !== "agent" && !message.synthetic)) {
			addReplies();
			add("owner", at, skill ? `/skill:${details.name} ${details.args ?? ""}` : textOf(message.content));
		} else if (type === "reset_boundary") {
			addReplies();
			parts.push(`=== /clear, ${at}`);
		} else if (message?.role === "assistant") {
			const text = textOf(message.content);
			const calls = message.content.filter(part => part.type === "toolCall");
			if (text) last = [at, text];
			if (text && !calls.length) replies.push(last);
			for (const call of calls) if (call.name === "ask") asks.set(call.id, JSON.stringify(call.arguments));
		} else if (asks.has(message?.toolCallId)) {
			addReplies();
			add(message.isError ? "ask failed" : "ask", at, `${asks.get(message.toolCallId)}\n${textOf(message.content)}`);
		}
	}
	return parts.join("\n\n");
}

// The whole order from the owner's session, or the author's own `order` when no session file holds owner words.
export async function takeOrder(order) {
	// Not `sh`: a cell's own `const sh` replaces that helper for the whole kernel.
	const file = (await tool.bash({ command: 'echo "$PI_SESSION_FILE"' })).text.split("\n")[0].trim();
	let session = file && ownerSession(file);
	let words = session && orderFrom(await branch(session));
	// A subagent of an unsaved session has only its own transcript, with no owner words in it.
	if (!words.includes("=== owner, ")) [session, words] = ["none", order];
	if (!words) throw new Error("No owner words in a session file: pass `order`.");
	return { session, words };
}

export async function gate({ model = "anthropic/claude-opus-5-6:medium", order, ...fields }) {
	const { session, words } = await takeOrder(order);
	// Two reviews at once must not share the file.
	const orderFile = `local://gate-order-${crypto.randomUUID()}.md`;
	await write(orderFile, words);
	// The harness rejects a cell that quotes `agent(`, so such words arrive as a `local://` file.
	if (fields.scope?.startsWith("local://")) fields.scope = await read(fields.scope);
	const source = session === "none" ? " (typed by the author, not the whole order)" : "";
	const head = Object.entries({ session, order: `${orderFile}${source}`, ...fields });
	const rules = await Bun.file(`${import.meta.dir}/reviewer.md`).text();
	const task = `${head.map(([key, value]) => `${key}: ${value}`).join("\n")}\n\n${rules}`;
	const spawned = await tool.task({ context: "acceptance review", tasks: [{ name: "BlindReview", model, solutionSpace: "fixed procedure", task }] });
	print(spawned.text);
}
