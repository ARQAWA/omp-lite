import { requireThat, worker } from "./protocol.js";
import { work } from "./route.js";
import { authorize } from "./execute.js";

const lifetime = 15 * 60 * 1000;

export function runtime(ctx, sdk, journal, current, clock) {
	let order, preparing = false, disposed = false;
	const entries = () => ctx.sessionManager.getEntriesView();
	let baseline = entries().length;

	async function stop(target) {
		if (!target || target.closed) return;
		target.closed = true;
		if (target.running) target.state = "stopped";
		clock.clearTimeout(target.timer);
		target.controller.abort();
		if (target.running && target.job) ctx.cancelAsyncJob(target.job);
		target.running = false;
		if (target.coordinatorId) await sdk.release(target.coordinatorId);
	}
	function create(input, options) {
		const started = clock.now(), controller = new AbortController(), initial = baseline;
		const item = {
			id: crypto.randomUUID(), input, mode: input.mode, ...options, started, controller,
			position: 0, reports: [], usage: [], messages: [], state: "starting", journal,
			summary() {
				let main = 0, astra = 0, team = 0;
				for (const entry of entries().slice(initial)) {
					const assistant = entry.type === "message" && entry.message.role === "assistant";
					if (!assistant && entry.type !== "model_usage") continue;
					const { provider, model, usage } = assistant ? entry.message : entry;
					const tokens = usage.input + usage.output + usage.cacheWrite;
					team += tokens;
					if (provider === "openai-codex" && model === "gpt-6.3-astra") {
						astra += tokens;
						if (assistant) main += tokens;
					}
				}
				for (const call of item.usage) {
					if (call.selector.startsWith("openai-codex/gpt-6.3-astra:")) astra += call.tokens;
					team += call.tokens;
				}
				return {
					id: item.id, mode: item.mode, state: item.state, blocker: item.blocker, message: item.conclusion,
					reports: item.reports, changes: item.changes, closed: Boolean(item.closed), undelivered: item.undelivered,
					metrics: { main, astra, team, calls: item.usage, elapsedMs: (item.finished ?? clock.now()) - started, clarifications: item.messages.length },
				};
			},
			remaining() {
				const left = started + lifetime - clock.now();
				requireThat(left > 0, "Order deadline reached.");
				return left;
			},
			check() {
				requireThat(!disposed && !item.closed && order === item && current(), "Order is no longer active.");
				item.signal?.throwIfAborted();
				item.remaining();
			},
		};
		item.timer = clock.setTimeout(() => {
			if (!item.closed && item.running) ctx.ui.notify(`Order ${item.id}: deadline reached.`, "warning");
			void stop(item);
		}, lifetime);
		return item;
	}
	function schedule(item) {
		item.running = true;
		item.state = "running";
		item.finished = undefined;
		item.undelivered = undefined;
		const runId = crypto.randomUUID();
		item.runId = runId;
		item.job = ctx.startAsyncJob(`orch ${item.id}`, async ({ signal }) => {
			if (item.closed || item.runId !== runId) return "";
			item.signal = AbortSignal.any([signal, item.controller.signal]);
			const cancel = () => { void stop(item); };
			signal.addEventListener("abort", cancel, { once: true });
			try {
				item.check();
				await work(item, sdk);
				item.check();
				item.state = item.blocker ? "blocked" : "done";
			} catch (error) {
				if (!item.closed) {
					item.state = "blocked";
					item.blocker = error.message;
				}
			} finally {
				signal.removeEventListener("abort", cancel);
				item.running = false;
				item.finished = clock.now();
				item.undelivered = item.pending?.input;
				item.pending = undefined;
			}
			if (item.closed || order !== item || item.runId !== runId || signal.aborted || !current()) return "";
			if (item.undelivered && item.finished < item.started + lifetime) {
				journal.log(item, "orchestrator", { undelivered: item.undelivered });
			}
			return JSON.stringify(item.summary());
		});
		return { id: item.id, state: item.state };
	}
	async function dispatch(input, options, signal) {
		if (input.action === "stop") {
			await stop(order);
			return { id: input.id, state: "stopped" };
		}
		requireThat(!preparing, "A request is already being prepared.");
		preparing = true;
		const previous = order;
		try {
			const start = input.action === "start";
			if (!start) order.check();
			const coordinator = options?.coordinator ?? (!start && order.coordinator);
			if (coordinator) await sdk.preflight(coordinator, "coordinator");
			else for (const step of (input.steps ?? order.input.steps ?? [])) {
				await sdk.preflight(worker(step, options?.execute), options?.execute ? "execute" : "worker");
			}
			signal?.throwIfAborted();
			requireThat(!disposed && current(), "Orchestration ended.");
			if (options?.execute) options.files = await authorize(ctx, input, sdk, signal);
			if (start) {
				await stop(previous);
				signal?.throwIfAborted();
				requireThat(!disposed && current(), "Orchestration ended.");
				if (previous) baseline = entries().length;
				order = create(input, options);
				journal.log(order, "main", input);
			} else {
				order.check();
				requireThat(order.mode === "fixed" || order.running || options?.limit, "Provide a new adaptive limit.");
				journal.log(order, "main", input);
				order.pending = { input, options };
				if (order.running) return { id: order.id, state: "queued" };
			}
			try { return schedule(order); }
			catch (error) { await stop(order); throw error; }
		} finally { preparing = false; }
	}
	return {
		get order() { return order; }, dispatch,
		source: input => journal.source(input, order),
		async dispose() { disposed = true; await stop(order); },
	};
}
