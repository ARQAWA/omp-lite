import { expect, test } from "bun:test";
import compactions from "../../../../src/modules/rqw-harness-interface/compactions.js";

test("count follows the whole session across events, only in main TUI", () => {
	const handlers = {}, painted = [], widgets = []; let entries = [{ type: "compaction" }, { type: "message" }], id = "01234567-89ab-7cde-8f01-23456789abcd";
	compactions({ on: (name, fn) => handlers[name] = fn });
	const ctx = { mode: "tui", hasUI: true, agent: { kind: "main" }, sessionManager: { getEntries: () => entries, getSessionId: () => id }, ui: { setStatus: (...args) => painted.push(args), setWidget: (...args) => widgets.push(args) } };
	handlers.session_start({}, ctx); entries.push({ type: "compaction" }); handlers.session_compact();
	entries = []; id = "11234567-89ab-7cde-8f01-23456789abcd"; handlers.session_switch({}, ctx);
	entries.push({ type: "compaction" }); id = "21234567-89ab-7cde-8f01-23456789abcd"; handlers.session_branch({}, ctx);
	expect(painted).toEqual([["40-cmp", "cmp 1"], ["40-cmp", "cmp 2"], ["40-cmp", "cmp 0"], ["40-cmp", "cmp 1"]]);
	expect(widgets.map(([key, , options]) => [key, options])).toEqual(Array(3).fill(["session-id", { placement: "belowEditor" }]));
	for (const [index, [, factory]] of widgets.entries()) {
		const text = `session ID: ${index}1234567-89ab-7cde-8f01-23456789abcd`, render = factory().render;
		expect(render(text.length + 5)).toEqual([`   ${text}  `]);
		expect(render(text.length + 2)).toEqual([`${text}  `]);
		expect(render(text.length + 1)).toEqual([`${text} `]);
		expect(render(text.length)).toEqual([]);
	}
	for (const override of [{ mode: "print" }, { hasUI: false }, { agent: { kind: "sub" } }]) { handlers.session_switch({}, { ...ctx, ...override }); handlers.session_compact(); }
	handlers.session_shutdown(); handlers.session_compact(); expect(painted).toHaveLength(4); expect(widgets).toHaveLength(3);
});
