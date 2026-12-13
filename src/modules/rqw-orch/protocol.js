import profiles from "./profiles.json";

const workers = Object.keys(profiles.workers), coordinators = Object.keys(profiles.coordinators);
const kinds = ["facts", "check", "execute"];
export function schemas(z) {
	const text = z.string().optional();
	const step = z.object({ role: z.enum(workers), kind: z.enum(kinds), task: z.string() });
	return {
		orchestrator: z.object({
			action: z.enum(["start", "reply", "adapt", "stop"]), id: text, message: text,
			goal: text, scope: text, acceptance: text, mode: z.enum(["fixed", "adaptive"]).optional(),
			steps: z.array(step).optional(), limit: z.number().int().optional(), coordinator: z.enum(coordinators).optional(),
			decision: text, files: z.array(z.string()).optional(),
		}),
		source: z.object({ view: z.enum(["chat", "dialog", "status", "report"]), id: text, offset: z.number().int().optional() }),
	};
}

const string = { type: "string" }, list = items => ({ type: "array", items });
const record = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const report = { status: { enum: ["done", "blocked"] }, card: string, conflicts: list(string), blocker: string, report: string };
export const outputs = {
	worker: record(report),
	execute: record({ ...report, changes: list(record({ id: string, old_string: string, new_string: string })) }),
	coordinator: record({
		action: { enum: ["next", "done", "blocked"] }, message: string, refs: list(string),
		role: { enum: [...workers, ""] }, kind: { enum: ["facts", "check", ""] }, task: string,
	}),
};

export function requireThat(ok, reason) {
	if (!ok) throw new Error(reason);
}
export const filled = value => typeof value === "string" && value.trim().length > 0;
export function worker(step, execute = false) {
	requireThat(step && Object.hasOwn(profiles.workers, step.role) && filled(step.task) && kinds.includes(step.kind), "Invalid assignment: need role, task and kind.");
	requireThat(execute || step.kind !== "execute", "Only Astra may start a separate fixed execute order.");
	const profile = profiles.workers[step.role];
	requireThat(profile.levels.includes(profile.effort), `Unsupported effort for ${step.role}.`);
	return `${profile.model}:${profile.effort}`;
}

function fields(input, allowed) {
	for (const key of Object.keys(input)) requireThat(allowed.includes(key), `Unexpected field: ${key}`);
}

export function validate(input, order) {
	const { action, id, mode, steps, decision, files, message, limit, coordinator = "astra" } = input;
	if (action === "start") {
		requireThat(!order?.running, "One order is already running.");
		requireThat([input.goal, input.scope, input.acceptance].every(filled), "Specify goal, scope and acceptance.");
		requireThat(mode === "fixed" || mode === "adaptive", "Specify fixed or adaptive.");
	} else {
		requireThat(order && order.id === id && !order.closed, "No such open order.");
		if (action === "stop") return fields(input, ["action", "id"]);
		requireThat(!order.execute && !order.pending, "No continuation for this order.");
		if (action === "reply") {
			requireThat(filled(message), "Missing clarification.");
			if (order.mode === "fixed" || order.running) return fields(input, ["action", "id", "message"]);
		} else requireThat(action === "adapt" && order.mode === "fixed", "Only fixed research can switch to adaptive.");
	}
	const start = ["action", "mode", "goal", "scope", "acceptance"];
	if (mode === "fixed") {
		requireThat(Array.isArray(steps) && steps.length, "Specify fixed steps.");
		const execute = steps.length === 1 && steps[0]?.kind === "execute";
		fields(input, [...start, "steps", ...(execute ? ["decision", "files"] : [])]);
		if (execute) requireThat(filled(decision) && Array.isArray(files) && files.length && files.every(filled), "Specify the decision and files.");
		for (const step of steps) {
			worker(step, execute);
			fields(step, ["role", "kind", "task"]);
		}
		return { execute };
	}
	const allowed = action === "start" ? start : ["action", "id", "message"];
	fields(input, [...allowed, "limit", ...(action === "reply" ? [] : ["coordinator"])]);
	requireThat(Number.isSafeInteger(limit) && limit > 0 && limit < Number.MAX_SAFE_INTEGER, "Adaptive rounds require a positive worker limit.");
	requireThat(Object.hasOwn(profiles.coordinators, coordinator), "Unknown coordinator.");
	return { coordinator: action === "reply" ? order.coordinator : profiles.coordinators[coordinator], limit };
}
