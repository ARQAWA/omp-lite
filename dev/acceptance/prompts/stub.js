// Extension of the sandbox launches: no subagent starts and no search goes out, the model gets the reason.
export default function stub(pi) {
	pi.on("tool_call", event => {
		if (/^_?(task|web_search)$/.test(event.toolName)) return { block: true, reason: "This tool is unavailable in this environment." };
	});
}
