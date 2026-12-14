import { createHash } from "node:crypto";
import { filled, requireThat } from "./protocol.js";

const digest = text => createHash("sha256").update(text).digest("hex");
const pageSize = 6000;
function page(text, id, offset) {
	requireThat(Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length, "Invalid offset.");
	const end = offset + pageSize;
	return { id, text: text.slice(offset, end), next: end < text.length ? end : null };
}
function recent(entries, view, id, cursor) {
	// Pin the newest entry: source calls themselves extend the live branch.
	const [head, position] = typeof cursor === "string" ? cursor.split(":") : [entries.at(-1)?.id, cursor];
	const start = entries.findLastIndex(entry => entry.id === head);
	requireThat(start >= 0 || !head && !entries.length, "History changed. Read from the beginning.");
	const offset = Number(position);
	let text = "[";
	for (let i = start; i >= 0 && text.length <= offset + pageSize; i--) {
		const entry = entries[i];
		let row;
		if (view === "chat") {
			if (entry.type !== "message") continue;
			const { role, synthetic, attribution } = entry.message;
			if (role !== "assistant" && !(role === "user" && !synthetic && attribution !== "agent")) continue;
			const { content } = entry.message;
			const body = typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("");
			if (!body) continue;
			row = { role, text: body };
		} else {
			const { order, role, message } = entry.data;
			if (id && id !== order) continue;
			// Older sessions stored report IDs and replies separately, before orchestrator logged the result.
			const oldReport = role === "worker" && Array.isArray(message.conflicts);
			const oldReply = role === "coordinator" && ["done", "blocked"].includes(message.action);
			if (role !== "main" && role !== "orchestrator" && !oldReport && !oldReply) continue;
			row = { order, role, message };
		}
		if (text.length > 1) text += ",";
		text += JSON.stringify(row);
	}
	const result = page(text + "]", id, offset);
	if (result.next !== null) result.next = head + ":" + result.next;
	return result;
}

export function history(pi, manager) {
	const session = manager.getSessionId();
	function branch() {
		requireThat(manager.getSessionId() === session, "Session changed.");
		const entries = manager.getBranch();
		return entries.slice(entries.findLastIndex(entry => entry.type === "reset_boundary") + 1);
	}
	const entries = () => branch().filter(entry => entry.type === "custom" && entry.customType === "rqw-orch" && entry.data?.session === session);
	function log(order, role, message, pointer) {
		order.check();
		pi.appendEntry("rqw-orch", { session, order: order.id, role, message, pointer });
	}
	async function read(pointer) {
		const path = await manager.getArtifactPath(pointer.artifact);
		requireThat(path, "Missing report artifact.");
		const text = await manager.getStorage().readText(path);
		requireThat(digest(text) === pointer.digest, "Damaged report artifact.");
		return text;
	}
	async function original(id) {
		const find = () => entries().find(entry => entry.data.pointer && entry.data.message.id === id)?.data;
		const entry = find();
		requireThat(entry, "Unknown report on this branch.");
		const text = await read(entry.pointer);
		requireThat(find()?.pointer.digest === entry.pointer.digest, "Branch changed.");
		return text;
	}
	async function save(order, step, data) {
		const { status, card, blockingConflicts: conflicts, blocker, report } = data;
		requireThat(["done", "blocked"].includes(status) && filled(report) && typeof card === "string" && Array.isArray(conflicts) && typeof blocker === "string", "Incomplete report.");
		const reason = [blocker.trim(), ...conflicts].filter(filled).join("; ");
		requireThat(filled(card) || (status === "blocked" && reason), "Incomplete report.");
		const text = JSON.stringify(data);
		const pointer = { artifact: await manager.saveArtifact(text), digest: digest(text) };
		order.check();
		requireThat(pointer.artifact, "Report was not saved.");
		const blocked = status === "blocked" || reason || conflicts.length;
		const summary = { id: crypto.randomUUID(), role: step.role, status: blocked ? "blocked" : status,
			card: card.slice(0, 900), blocker: blocked ? reason || card : undefined };
		log(order, "worker", summary, pointer);
		order.reports.push(summary);
		return { id: summary.id, role: step.role, data };
	}
	async function evidence(order, ids, current) {
		const reports = [];
		for (const id of ids) {
			const report = order.reports.find(r => r.id === id);
			requireThat(report, "Unknown report for this order.");
			reports.push(current?.find(r => r.id === id) ?? { id, role: report.role, data: JSON.parse(await original(id)) });
			order.check();
		}
		return reports;
	}
	async function source({ view, offset = 0, ...extra }, order) {
		requireThat(!Object.keys(extra).length, "Pass only view and an optional page offset.");
		if (view === "chat") return recent(branch(), view, undefined, offset);
		if (view === "dialog") return recent(entries(), view, undefined, offset);
		if (view && typeof view === "object" && Object.keys(view).length === 1) {
			if (filled(view.reportId)) return page(await original(view.reportId), view.reportId, offset);
			if (filled(view.dialogOrderId)) return recent(entries(), "dialog", view.dialogOrderId, offset);
		}
		requireThat(view === "status", "Use chat, dialog, status, {reportId} or {dialogOrderId} as view.");
		requireThat(offset === 0, "Live status has no pages.");
		if (!order) return { state: "idle" };
		return order.summary();
	}
	return { log, save, evidence, source };
}
