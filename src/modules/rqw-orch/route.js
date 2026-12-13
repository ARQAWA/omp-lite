import { filled, requireThat, worker } from "./protocol.js";
import { apply } from "./execute.js";

function brief(order) {
	const { goal, scope, acceptance } = order.input;
	return { goal, scope, acceptance, clarifications: order.messages };
}

async function assign(order, sdk, step, refs) {
	const selector = worker(step, order.execute);
	const evidence = await order.journal.evidence(order, refs);
	const payload = { ...brief(order), ...step, evidence };
	if (order.execute) {
		payload.decision = order.input.decision;
		payload.files = order.files.targets.map(({ id, path, hash }) => ({ id, path, hash }));
	}
	const data = await sdk.run(order, selector, order.execute ? "execute" : "worker", payload);
	await order.journal.save(order, step, data);
	if (order.execute && !order.blocker) apply(order, sdk, data.changes);
}

function consume(order) {
	const { input, options } = order.pending;
	order.pending = undefined;
	if (input.message) order.messages.push(input.message);
	if (options?.coordinator) Object.assign(order, options, { mode: "adaptive" });
	else if (order.mode === "fixed" && order.position === order.input.steps.length) order.position--;
}

async function adaptive(order, sdk) {
	let remaining = order.limit;
	for (let turn = 0; turn <= order.limit; turn++) {
		order.check();
		if (order.pending) consume(order);
		const ids = order.reports.slice(order.delivered ?? 0).map(report => report.id);
		const evidence = await order.journal.evidence(order, ids);
		const payload = { ...brief(order), remaining, evidence };
		const answer = await sdk.run(order, order.coordinator, "coordinator", payload);
		order.delivered = order.reports.length;
		order.journal.log(order, "coordinator", answer);
		const { action, message, role, kind, task, refs } = answer;
		if (action === "blocked") {
			order.blocker = message || "Coordinator blocked.";
			return;
		}
		if (action === "done" && !order.pending) {
			requireThat(filled(message), "Missing coordinator conclusion.");
			order.conclusion = message;
			return;
		}
		requireThat(remaining > 0, "Adaptive limit reached.");
		if (order.pending) continue;
		requireThat(action === "next" && Array.isArray(refs), "Invalid coordinator action.");
		remaining--;
		await assign(order, sdk, { role, kind, task }, refs);
		if (order.blocker) return;
	}
	order.blocker = "Coordinator turn limit reached.";
}

export async function work(order, sdk) {
	order.blocker = undefined;
	order.conclusion = undefined;
	while (!order.blocker) {
		order.check();
		if (order.pending) consume(order);
		if (order.mode === "adaptive") return adaptive(order, sdk);
		const step = order.input.steps[order.position];
		if (!step) return;
		await assign(order, sdk, step, order.reports.slice(-1).map(report => report.id));
		if (!order.blocker) order.position++;
	}
}
