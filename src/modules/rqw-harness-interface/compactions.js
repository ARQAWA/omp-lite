export default function compactions(pi) {
	let live;
	const paint = () => {
		if (live) live.ui.setStatus("40-cmp", `cmp ${live.sessionManager.getEntries().filter(entry => entry.type === "compaction").length}`);
	};
	const attach = (_event, ctx) => {
		live = ctx.mode === "tui" && ctx.hasUI && ctx.agent.kind === "main" ? ctx : undefined;
		paint();
		if (live) {
			const text = `session ID: ${live.sessionManager.getSessionId()}`;
			live.ui.setWidget("session-id", () => ({ render: width => width > text.length ? [(text + (width === text.length + 1 ? " " : "  ")).padStart(width)] : [] }), { placement: "belowEditor" });
		}
	};
	for (const event of ["session_start", "session_switch", "session_branch"]) pi.on(event, attach);
	pi.on("session_compact", paint);
	pi.on("session_shutdown", () => { live = undefined; });
}
