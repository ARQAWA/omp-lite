import { requireThat, validateBatch } from "./protocol.js";
import { apply } from "./execute.js";

export async function work(order, sdk, previousFailure) {
	const { profiles, files, journal } = order;
	const ownerApprovedFiles = files?.targets.map(({ id, path, hash }) => ({ id, path, operation: hash === null ? "create" : "edit" }));
	const kind = files ? "execute" : "worker";
	let evidence;
	while (true) {
		order.check();
		const pending = order.pending;
		const currentMessage = pending?.message ?? order.messages.at(-1);
		const previousMessages = pending ? [...order.messages] : order.messages.slice(0, -1);
		const fresh = !order.coordinatorId;
		let decision;
		try {
			decision = await sdk.run(order, order.coordinator, {
				delegate: fresh || pending || !evidence ? { currentMessage, previousMessages: fresh ? previousMessages : undefined, kind, ownerApprovedFiles } : undefined,
				workerProfiles: fresh ? profiles.workers : undefined, progressAtReply: order.progressAtReply,
				reportIds: evidence ? undefined : order.reports.map(r => r.id), evidence, previousFailure,
			});
		} catch (error) {
			order.error = `Dispatcher failed before assigning any worker in this step: ${error.message}`;
			return;
		}
		validateBatch(decision, order);
		const originals = await journal.evidence(order, decision.refs, evidence);
		previousFailure = undefined;
		evidence = undefined;
		if (pending) {
			order.messages.push(pending.message);
			order.pending = order.progressAtReply = undefined;
		}
		const { to, tasks, message } = decision;
		const requests = new Map();
		for (const { role } of tasks) {
			if (!requests.has(role)) requests.set(role, sdk.preflight(profiles.workers[role], kind));
		}
		await Promise.all(requests.values());
		order.check();
		if (order.pending) {
			requireThat(!files, "Clarification invalidated approval.");
			continue;
		}
		if (to === "blocked") { order.blocker = message; return; }
		if (to === "ask") { order.question = message; return; }
		const errors = [];
		let completed = originals;
		if (tasks.length) {
			const { results } = await sdk.parallel(tasks, async step => {
				const request = await requests.get(step.role);
				const data = await sdk.run(order, request, {
					previousMessages, currentMessage, kind, ownerApprovedFiles, ...step, assignedProfile: request.perCallModel, evidence: originals,
				});
				return journal.save(order, step, data);
			}, order.signal);
			order.check();
			completed = results.filter(r => r.status === "fulfilled").map(r => r.value);
			for (const r of results) if (r.status === "rejected") errors.push("Worker failed: " + r.reason.message);
		}
		const reasons = order.reports.filter(r => r.blocker && completed.some(c => c.id === r.id)).map(r => r.blocker);
		if (errors.length || reasons.length || files || (to === "main" && !order.pending)) {
			order.outgoing = completed;
			if (errors.length || reasons.length) order.blocker = [...reasons, ...errors].join("; ");
			else if (files) {
				requireThat(!order.pending, "Clarification invalidated approval.");
				const { changes, ...report } = completed[0].data;
				apply(order, sdk, changes);
				order.outgoing = [{ ...completed[0], data: report }];
			}
			return;
		}
		evidence = completed;
	}
}
