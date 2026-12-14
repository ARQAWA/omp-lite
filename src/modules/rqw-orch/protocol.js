const roles = ["research", "engineering", "deep", "extended", "review", "expert"];
export function schemas(z) {
	const text = z.string().optional();
	return {
		orchestrator: z.object({
			action: z.enum(["start", "reply", "stop"]), id: text, message: text, writeFiles: z.array(z.string()).optional(),
		}).strict(),
		source: z.object({
			view: z.union([
				z.enum(["chat", "dialog", "status"]),
				z.object({ reportId: z.string() }).strict(),
				z.object({ dialogOrderId: z.string() }).strict(),
			]),
			offset: z.union([z.number().int(), z.string()]).optional(),
		}).strict(),
	};
}

const string = { type: "string" }, list = items => ({ type: "array", items });
const record = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const report = { status: { enum: ["done", "blocked"] }, report: string, card: string, blockingConflicts: list(string), blocker: string };
export const outputs = {
	worker: record(report),
	execute: record({ ...report, changes: list(record({ id: string, old_string: string, new_string: string })) }),
	// OMP 19.5.1 withSectionVariants otherwise offers partial tasks and refs as separate yield values.
	coordinator: { anyOf: [record({
		tasks: list(record({ role: { enum: roles }, task: string })),
		to: { enum: ["main", "dispatcher", "ask", "blocked"] }, refs: list(string), message: string,
	})] },
};

export function requireThat(ok, reason) {
	if (!ok) throw new Error(reason);
}
export const filled = value => typeof value === "string" && value.trim().length > 0;

export function validate(input, order) {
	const { action, id, message, writeFiles } = input;
	requireThat(Object.keys(input).every(key => ["action", "id", "message", "writeFiles"].includes(key)), "Use message for reads and writeFiles only for edits.");
	if (action === "start") requireThat(!order?.running && id === undefined, "Start requires an idle session and no ID.");
	else {
		requireThat(order && order.id === id && !order.closed, "No such open order.");
		if (action === "stop") return requireThat(message === undefined && writeFiles === undefined, "Stop takes only an ID.");
		requireThat(action === "reply" && !order.pending, "One clarification can be queued.");
	}
	requireThat(filled(message), "Provide a message.");
	if (writeFiles !== undefined) requireThat(!order?.running && Array.isArray(writeFiles) && writeFiles.length && writeFiles.every(filled), "Edits require an idle order and project paths.");
}

export function validateBatch({ to, tasks, refs, message }, order) {
	requireThat(Array.isArray(tasks) && Array.isArray(refs), "Invalid dispatcher response.");
	if (to === "ask" || to === "blocked") {
		requireThat(!tasks.length && !refs.length && filled(message), "A question or blocker needs a message only.");
		return;
	}
	requireThat(to === "main" || to === "dispatcher", "Invalid recipient.");
	requireThat(!order.files || (tasks.length === 1 && to === "main" && ["engineering", "deep", "extended"].includes(tasks[0].role)), "Edits require a single proposal: one worker in tasks, to=main.");
	requireThat(tasks.length || (to === "main" && refs.length), "A result requires worker evidence.");
	for (const step of tasks) requireThat(roles.includes(step.role) && filled(step.task), "Invalid assignment.");
}
