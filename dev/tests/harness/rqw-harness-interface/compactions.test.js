import { expect, test } from "bun:test";
import compactions from "../../../../src/modules/rqw-harness-interface/compactions.js";

test("main TUI shows the compaction count and the full ID of the current session", () => {
	const handlers = {}, painted = [], shown = []; let entries = [{ type: "compaction" }, { type: "message" }], id = "01234567-89ab-7cde-8f01-23456789abcd";
	compactions({ on: (name, fn) => handlers[name] = fn });
	const setWidget = (_key, factory) => shown.push(factory({}, { style: (_name, text) => text }).render(200).join("\n"));
	const ctx = { mode: "tui", hasUI: true, agent: { kind: "main" }, sessionManager: { getEntries: () => entries, getSessionId: () => id }, ui: { setStatus: (...args) => painted.push(args), setWidget } };
	handlers.session_start({}, ctx); entries.push({ type: "compaction" }); handlers.session_compact();
	entries = []; id = "11234567-89ab-7cde-8f01-23456789abcd"; handlers.session_switch({}, ctx);
	entries.push({ type: "compaction" }); id = "21234567-89ab-7cde-8f01-23456789abcd"; handlers.session_branch({}, ctx);
	expect(painted).toEqual([["40-cmp", "cmp 1"], ["40-cmp", "cmp 2"], ["40-cmp", "cmp 0"], ["40-cmp", "cmp 1"]]);
	expect(shown).toHaveLength(3);
	for (const index of [0, 1, 2]) expect(shown[index]).toContain(`${index}1234567-89ab-7cde-8f01-23456789abcd`);
	for (const override of [{ mode: "print" }, { hasUI: false }, { agent: { kind: "sub" } }]) { handlers.session_switch({}, { ...ctx, ...override }); handlers.session_compact(); }
	expect(painted).toHaveLength(4); expect(shown).toHaveLength(3);
});
