import { requireThat } from "./protocol.js";
import { work } from "./route.js";
import { authorize } from "./execute.js";

export function runtime(ctx, sdk, journal, current) {
	let order, preparing = false, disposed = false;

	async function stop(item) {
		if (!item || item.closed) return;
		item.closed = true;
		item.state = "stopped";
		if (item.running && item.job) ctx.cancelAsyncJob(item.job);
		item.running = false;
		if (item.coordinatorId) await sdk.release(item.coordinatorId);
	}

	function create(input, profiles, coordinator) {
		const item = {
			id: crypto.randomUUID(), profiles, coordinator, messages: [input.message], reports: [], journal,
			summary() {
				return { ...item.result, id: item.id, state: item.state, closed: Boolean(item.closed), progress: item.progress };
			},
			check() {
				requireThat(!disposed && !item.closed && order === item && current(), "Order is no longer active.");
				if (item.running) item.signal?.throwIfAborted();
			},
		};
		return item;
	}

	function schedule(item, files) {
		const runId = crypto.randomUUID(), firstReport = item.reports.length;
		const previousFailure = item.result?.error ?? item.result?.blocker;
		Object.assign(item, {
			runId, files, signal: undefined, running: true, state: "running", progress: {},
			error: undefined, blocker: undefined, question: undefined, changes: undefined, result: undefined, outgoing: [],
		});
		item.job = ctx.startAsyncJob(`orch ${item.id}`, async ({ signal, reportProgress }) => {
			if (item.closed || item.runId !== runId) return "";
			item.signal = signal;
			item.onProgress = ({ id, status, currentTool, streaming }) => {
				if (item.closed || item.runId !== runId || !item.running) return;
				const activity = currentTool ?? streaming?.kind;
				if (status === "running") item.progress[id] = { status, activity, updatedAt: Date.now() };
				else delete item.progress[id];
				void reportProgress(`${id}: ${activity ?? status}`);
			};
			const cancel = () => { void stop(item); };
			signal.addEventListener("abort", cancel, { once: true });
			try {
				item.check();
				await work(item, sdk, previousFailure);
				item.check();
			} catch (error) {
				if (!current()) await stop(item);
				item.blocker = error.message;
			} finally {
				item.onProgress = undefined;
				signal.removeEventListener("abort", cancel);
				item.running = false;
				item.files = undefined;
				item.progress = undefined;
			}
			if (item.closed || order !== item || item.runId !== runId || signal.aborted || !current()) return "";
			if (item.error) item.state = "failed";
			else item.state = item.blocker ? "blocked" : item.question ? "waiting" : "done";
			item.result = {
				id: item.id, state: item.state, message: item.question, error: item.error, blocker: item.blocker, changes: item.changes,
				reports: item.reports.filter((r, i) => ((item.error || item.blocker) && i >= firstReport) || item.outgoing.some(o => o.id === r.id)),
				undelivered: item.pending,
			};
			item.pending = item.progressAtReply = undefined;
			journal.log(item, "orchestrator", item.result);
			const reports = item.outgoing;
			item.outgoing = [];
			if (reports.length === item.result.reports.length) {
				const full = JSON.stringify({ ...item.result, reports });
				if (full.length <= 6000) return full;
			}
			return JSON.stringify(item.result);
		});
		return { id: item.id, state: "running" };
	}

	async function dispatch(input, signal) {
		if (input.action === "stop") {
			await stop(order);
			return { id: input.id, state: "stopped" };
		}
		requireThat(!preparing, "Request rejected. Another request is being prepared; do not restart it.");
		if (order?.running) {
			journal.log(order, "main", input);
			order.pending = input;
			order.progressAtReply = { ...order.progress };
			return { id: order.id, state: "queued", progress: order.progressAtReply };
		}
		preparing = true;
		try {
			const start = input.action === "start";
			const profiles = start ? await Bun.file(new URL("./profiles.json", import.meta.url)).json() : order.profiles;
			const coordinator = start && await sdk.preflight(profiles.dispatcher, "coordinator");
			const files = input.writeFiles && await authorize(ctx, { files: input.writeFiles, decision: input.message }, sdk, signal);
			signal?.throwIfAborted();
			requireThat(!disposed && current(), "Orchestration ended.");
			if (start) {
				if (order) await stop(order);
				signal?.throwIfAborted();
				requireThat(!disposed && current(), "Orchestration ended.");
				order = create(input, profiles, coordinator);
			} else {
				order.check();
				order.messages.push(input.message);
			}
			journal.log(order, "main", input);
			try { return schedule(order, files); }
			catch (error) { await stop(order); throw error; }
		} finally { preparing = false; }
	}
	return {
		get order() { return order; }, dispatch,
		source: input => journal.source(input, order),
		async dispose() { disposed = true; await stop(order); },
	};
}
