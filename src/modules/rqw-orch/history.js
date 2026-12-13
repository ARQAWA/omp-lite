import { createHash } from "node:crypto";
import { filled, requireThat } from "./protocol.js";

const digest = text => createHash("sha256").update(text).digest("hex");
const pageSize = 6000;
function page(text, id, offset) {
	requireThat(Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length, "Invalid offset.");
	const end = offset + pageSize;
	return { id, text: text.slice(offset, end), next: end < text.length ? end : null };
}
function chat(entries) {
	const messages = [];
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const { role, synthetic, attribution, content } = entry.message;
		if (role !== "assistant" && !(role === "user" && !synthetic && attribution !== "agent")) continue;
		const text = typeof content === "string" ? content : content.filter(block => block.type === "text").map(block => block.text).join("");
		if (text) messages.push({ role, text });
	}
	return messages;
}

export function history(pi, manager) {
	const session = manager.getSessionId();
	function branch() {
		requireThat(manager.getSessionId() === session, "Session changed.");
		const entries = manager.getBranch();
		return entries.slice(entries.findLastIndex(entry => entry.type === "reset_boundary") + 1);
	}
	const entries = () => branch().filter(entry => entry.type === "custom" && entry.customType === "rqw-orch" && entry.data?.session === session).map(entry => entry.data);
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
		const find = () => entries().find(entry => entry.pointer && entry.message.id === id);
		const entry = find();
		requireThat(entry, "Unknown report on this branch.");
		const text = await read(entry.pointer);
		requireThat(find()?.pointer.digest === entry.pointer.digest, "Branch changed.");
		return text;
	}
	async function save(order, step, data) {
		const { status, card, conflicts, blocker, report } = data;
		requireThat(["done", "blocked"].includes(status) && filled(report) && filled(card) && Array.isArray(conflicts) && typeof blocker === "string", "Incomplete report.");
		const text = JSON.stringify(data);
		const pointer = { artifact: await manager.saveArtifact(text), digest: digest(text) };
		order.check();
		requireThat(pointer.artifact, "Report was not saved.");
		await read(pointer);
		const summary = { id: crypto.randomUUID(), role: step.role, status, card: card.slice(0, 900), conflicts, blocker };
		log(order, "worker", summary, pointer);
		order.reports.push(summary);
		if (status === "blocked" || blocker.trim() || conflicts.length) order.blocker = blocker || conflicts.join("; ") || card;
	}
	async function evidence(order, ids) {
		const reports = [];
		for (const id of ids) {
			requireThat(order.reports.some(report => report.id === id), "Unknown report for this order.");
			reports.push({ id, data: JSON.parse(await original(id)) });
			order.check();
		}
		return reports;
	}
	async function source({ view, id, offset = 0 }, order) {
		if (view === "report") return page(await original(id), id, offset);
		if (view === "chat") return page(JSON.stringify(chat(branch())), undefined, offset);
		if (view === "dialog") {
			const dialog = entries().filter(row => !id || id === row.order).map(({ order, role, message }) => ({ order, role, message }));
			return page(JSON.stringify(dialog), id, offset);
		}
		requireThat(view === "status" && (!id || id === order?.id), "Unknown order or view.");
		if (!order) return { state: "idle" };
		if (order.state === "done") for (const report of order.reports) await original(report.id);
		return order.summary();
	}
	return { log, save, evidence, source };
}
