import { worker } from "./protocol.js";

function brief(order) {
	const { goal, scope, acceptance } = order.input;
	return { goal, scope, acceptance, clarifications: order.messages };
}

async function assign(order, sdk, step, refs) {
	const selector = worker(step, order.execute);
	const evidence = await order.journal.evidence(order, refs);
	const data = await sdk.run(order, selector, "worker", { ...brief(order), ...step, evidence });
	await order.journal.save(order, step, data);
}

export async function work(order, sdk) {
	order.blocker = undefined;
	const steps = order.input.steps;
	while (!order.blocker) {
		order.check();
		if (order.pending) {
			const { input } = order.pending;
			order.pending = undefined;
			if (input.message) order.messages.push(input.message);
			if (order.position === steps.length) order.position--;
		}
		const step = steps[order.position];
		if (!step) return;
		await assign(order, sdk, step, order.reports.slice(-1).map(report => report.id));
		if (!order.blocker) order.position++;
	}
}
