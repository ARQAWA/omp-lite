const HINTS = ["второе мнение", "консилиум", "в конце приёмка", "трибунал", "освежи память"];

// One row when both fit, else the hints go under the ID and drop whole from the end.
function rows(id, width) {
	if (width <= id.length) return [];
	const hints = HINTS.filter((_, at) => HINTS.slice(0, at + 1).join("|").length + 2 <= width).join("|");
	const free = width - id.length - 2;
	if (hints.length + 2 <= free) return [` ${id}${hints.padStart(free)} `];
	return [` ${id}`, ` ${hints}`];
}

export default function compactions(pi) {
	let live;
	const paint = () => {
		if (live) live.ui.setStatus("40-cmp", `cmp ${live.sessionManager.getEntries().filter(entry => entry.type === "compaction").length}`);
	};
	const attach = (_event, ctx) => {
		live = ctx.mode === "tui" && ctx.hasUI && ctx.agent.kind === "main" ? ctx : undefined;
		paint();
		if (live) {
			const id = live.sessionManager.getSessionId();
			live.ui.setWidget("session-id", (_ui, theme) => ({ render: width => rows(id, width).map(row => theme.style("faint", row)) }), { placement: "belowEditor" });
		}
	};
	for (const event of ["session_start", "session_switch", "session_branch"]) pi.on(event, attach);
	pi.on("session_compact", paint);
	pi.on("session_shutdown", () => { live = undefined; });
}
