import { expect, mock, test } from "bun:test";
let config = [];
mock.module("@oh-my-pi/pi-coding-agent/config/model-settings", () => ({ cfgEnabledModels: { get: () => config } }));
mock.module("@oh-my-pi/pi-coding-agent/config/settings", () => ({ settings: {} }));
mock.module("@oh-my-pi/pi-tui", () => ({
	jsx: (type, props) => ({ type, props }),
	signal: initial => { let value = initial; const read = () => value; read.set = next => { value = next; }; read.update = fn => { value = fn(value); }; read.peek = () => value; return read; },
}));
const { default: modelPicker } = await import("../../../../src/modules/rqw-harness-interface/model-picker.js");
import data from "../../../../src/modules/rqw-harness-interface/model-picker.json";

const model = (provider, id, name, efforts) => ({ provider, id, name, thinking: { efforts } });
const opus = model("anthropic", "opus", "Claude Opus", ["low", "medium", "high"]);
const sol = model("openai-codex", "gpt-6.2-sol", "Sol", ["low", "high", "max"]);
const router = model("opencode-go", "deepseek-v4.1-flash", "DeepSeek Flash", ["xhigh", "max"]);
const plain = model("plain-provider", "plain", "A rather long plain model name", []);
const up = "\x1b[1;2A", down = "\x1b[1;2B", left = "\x1b[1;2D", right = "\x1b[1;2C";
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const text = node => node.type === "row" ? node.props.children.filter(Boolean).map(text).join("") : (node.props.spans ?? []).map(span => span.t).join("");

function session({ models = [opus, sol, router, plain], level = "high", setModel } = {}) {
	const events = {}, inputs = [], dialogs = [], calls = [], notes = [], screen = { columns: 120 };
	const host = { size: () => ({ columns: screen.columns, rows: 24 }) };
	const pi = {
		on: (event, fn) => events[event] = fn,
		getThinkingLevel: () => level,
		setModel: value => { calls.push(["model", value]); return setModel ? setModel(value) : Promise.resolve(true); },
		setThinkingLevel: value => calls.push(["effort", value]),
	};
	const ctx = {
		agent: { kind: "main" }, mode: "tui", hasUI: true, model: models[0],
		models: { list: () => models, current: () => models[0] },
		ui: {
			notify: (...args) => notes.push(args),
			onTerminalInput: fn => { inputs.push(fn); return () => { const i = inputs.indexOf(fn); if (i >= 0) inputs.splice(i, 1); }; },
			custom: (factory, options) => new Promise(resolve => { expect(options).toBeUndefined(); dialogs.push(factory(host, {}, {}, resolve)); }),
		},
	};
	modelPicker(pi);
	const start = (event = "session_start", context = ctx) => events[event]({}, context);
	const open = (input = up) => inputs[0](input);
	const key = (id, extra, index = 0) => dialogs[index].props.onKey({ kind: "press", id, ...extra });
	const type = value => { for (const char of value) key(char === " " ? "space" : char === char.toLowerCase() ? char : `shift+${char.toLowerCase()}`, { text: char }); };
	const nodes = (columns = 120) => { screen.columns = columns; return dialogs.at(-1).props.children(); };
	const rows = columns => nodes(columns).map(text);
	const active = () => nodes()[5].props.children[1].props.spans.find(span => span.s?.includes("strong"));
	return { events, inputs, dialogs, calls, notes, ctx, start, open, key, type, nodes, rows, active };
}

test("opening makes the first move, confirms in order and warns on failure", async () => {
	const s = session(); s.start();
	expect(s.open(down)).toEqual({ consume: true });
	expect(s.dialogs[0].type).toBe("col");
	expect(s.dialogs[0].props.role).toBeUndefined();
	expect(s.nodes()).toHaveLength(9);
	expect(s.rows()[5]).toBe("› Sol 6.2 lo hi mx");
	expect(s.open(down)).toBeUndefined();
	expect(s.key("right")).toBe(true); expect(s.key("shift+enter")).toBe(true); await flush();
	expect(s.calls).toEqual([["model", sol], ["effort", "max"]]);
	expect(s.key("enter")).toBe(false);
	for (const [result, warning] of [[false, "No authentication for "], [new Error("oops"), "Could not switch to "]]) {
		const x = session({ setModel: () => result instanceof Error ? Promise.reject(result) : Promise.resolve(result) });
		x.start(); x.open(down); x.key("enter"); await flush();
		expect(x.calls).toEqual([["model", sol]]);
		expect(x.notes[0][0]).toStartWith(warning + "openai-codex/gpt-6.2-sol");
		expect(x.notes[0][1]).toBe("warning");
	}
});

test("escape and control-C cancel; release events and non-shift terminal arrows never act", async () => {
	for (const cancel of ["escape", "ctrl+c"]) {
		const s = session(); s.start();
		for (const input of ["\x1b[1;2:3B", "\x1b[B", "\x1b[1;3B"]) expect(s.open(input)).toBeUndefined();
		s.open(down);
		for (const id of ["shift+enter", "enter", "shift+down", "escape", "ctrl+c", "backspace"]) expect(s.key(id, { kind: "release" })).toBe(false);
		expect(s.rows()[5]).toStartWith("› Sol 6.2");
		expect(s.key(cancel)).toBe(true); await flush();
		expect(s.key("enter")).toBe(false); await flush();
		expect(s.calls).toEqual([]);
	}
});

test("case-insensitive filter includes alias, ignores control text and backspace restores choices", async () => {
	const routerId = "opencode-go/deepseek-v4.1-flash", alias = data.aliases[routerId]; data.aliases[routerId] = "DeepSeek Flash Go";
	const s = session(); s.start(); s.open();
	s.type("FLASH GO");
	expect(s.rows()[2]).toBe("Filter: FLASH GO");
	expect(s.rows()[5]).toBe("› DeepSeek Flash Go xh mx");
	s.type("z");
	expect(s.nodes().map(node => node.type)).toEqual(["text", "spacer", "text", "text", "spacer", "spacer", "spacer", "spacer", "text"]);
	expect(s.rows()[3]).toBe("No models");
	expect(s.nodes()[3].props.spans).toEqual([{ t: "No models", s: "muted" }]);
	expect(s.key("enter")).toBe(true); await flush();
	expect(s.calls).toEqual([]);
	expect(s.key("tab", { text: "\t" })).toBe(true);
	expect(s.rows()[2]).toBe("Filter: FLASH GOz");
	s.key("backspace");
	expect(s.rows()[5]).toContain("DeepSeek Flash Go");
	for (let i = 0; i < "FLASH GO".length; i++) s.key("ctrl+backspace");
	expect(s.rows()[2]).toBe("Filter: ");
	expect(s.rows().join("\n")).toContain("Opus");
	s.key("shift+enter"); await flush();
	expect(s.calls).toEqual([["model", router], ["effort", "xhigh"]]);
	data.aliases[routerId] = alias;
});

test("edges do not wrap and efforts choose the nearest lower or minimum", async () => {
	const s = session({ models: [opus, sol, router], level: "max" }); s.start(); s.open(up);
	expect(s.rows()[5]).toBe("› Opus lo md hi"); expect(s.active().t).toBe("hi");
	s.key("up"); expect(s.rows()[5]).toStartWith("› Opus");
	s.key("left"); s.key("shift+left"); s.key("left"); expect(s.active().t).toBe("lo");
	s.key("down"); s.key("shift+down"); s.key("down", { kind: "repeat" });
	expect(s.rows()[5]).toBe("› DeepSeek Flash 4.1 xh mx"); expect(s.active().t).toBe("xh");
	s.key("right"); s.key("shift+right"); expect(s.active().t).toBe("mx");
	s.key("shift+enter"); await flush();
	expect(s.calls).toEqual([["model", router], ["effort", "max"]]);
	const x = session({ models: [opus, sol], level: "max" }); x.start(); x.open(down);
	x.key("shift+up"); x.key("enter"); await flush();
	expect(x.calls).toEqual([["effort", "high"]]);
	const y = session({ models: [opus, plain], level: "off" }); y.start(); y.open(down);
	expect(y.nodes()[5].props.children.filter(Boolean)).toHaveLength(1);
	y.key("enter"); await flush(); expect(y.calls).toEqual([["model", plain]]);
	const z = session({ models: [plain, opus], level: "low" }); z.start(); z.open(down);
	z.key("enter"); await flush(); expect(z.calls).toEqual([["model", opus], ["effort", "low"]]);
	for (const [input, tag] of [[left, "lo"], [right, "mx"]]) {
		const w = session({ models: [sol], level: "high" }); w.start(); w.open(input); expect(w.active().t).toBe(tag);
	}
});

test("enabledModels restricts the list; empty config shows all", () => {
	for (const [value, expected] of [[["openai-codex/*"], "› Sol "], [[], "Opus"]]) {
		config = value; const s = session(); s.start();
		s.open(up); expect(s.rows()[5]).toContain(expected);
		if (value.length) expect(s.rows().join("\n")).not.toContain("Opus");
	}
});

test("/new and branch re-subscribe and old picker cannot apply", async () => {
	const s = session(); s.start(); s.open(down);
	s.start("session_switch"); expect(s.inputs).toHaveLength(1);
	s.key("enter"); await flush(); expect(s.calls).toEqual([]);
	expect(s.open(down)).toEqual({ consume: true });
	s.key("escape", undefined, 1); await flush();
	s.start("session_branch"); expect(s.inputs).toHaveLength(1);
	s.events.session_shutdown(); expect(s.inputs).toHaveLength(0);
});

test("narrow width leaves truncation to native text, shows hints by width and the required width", () => {
	const s = session({ models: [{ ...opus, name: "Claude Opus long" }, plain] }); s.start(); s.open(up);
	expect(s.rows(15)[5]).toBe("› Opus long lo md hi");
	expect(s.rows(15)[6]).toBe("  A rather long plain model name");
	expect(s.nodes(15)[5].props.children.map(node => node.props.shrink)).toEqual([undefined, 0]);
	expect(s.nodes(15).filter(node => node.type === "text").map(node => node.props.wrap)).toEqual(["none", "none", "none", "none"]);
	expect(s.rows(14)).toEqual(["Effort needs 15 columns"]);
	expect(s.nodes(14)[0].props).toEqual({ spans: [{ t: "Effort needs 15 columns", s: "error" }] });
	expect(s.rows(0)).toEqual([]);
	expect(s.nodes(15)[8].props).toEqual({ wrap: "none", spans: [{ t: "Enter/Esc", s: "dim" }] });
	const actions = data.hintEnter + data.hintOk + data.hintEsc + data.hintCancel, wide = data.hintWide + actions, medium = data.hintMedium + actions;
	expect(s.rows([...wide].length)[8]).toBe(wide);
	expect(s.nodes([...wide].length)[8].props.spans.map(span => span.s)).toEqual(["dim", "strong", "dim", "strong", "dim"]);
	expect(s.rows([...wide].length - 1)[8]).toBe(medium);
	expect(s.rows([...medium].length - 1)[8]).toBe("Enter/Esc");
});

test("styles are theme tokens: no colors in JSON, no raw ANSI, no provider labels", () => {
	expect(data.colors).toBeUndefined();
	const s = session(); s.start(); s.open(up);
	const nodes = s.nodes(), all = s.rows().join("\n");
	expect(JSON.stringify(nodes)).not.toContain("\\u001b");
	expect(all).not.toContain("anthropic"); expect(all).not.toContain("openai-codex"); expect(all).not.toContain("opencode-go/");
	expect(nodes.map(node => node.type)).toEqual(["text", "spacer", "text", "spacer", "spacer", "row", "text", "text", "text"]);
	expect(nodes[0].props).toEqual({ wrap: "none", spans: [{ t: "Model / effort", s: "accent strong" }] });
	expect(nodes[1].props).toEqual({ size: "sm" });
	expect(nodes[2].props.spans).toEqual([{ t: "Filter: ", s: "dim" }]);
	expect(nodes[6].props.spans).toEqual([{ t: "  Sol 6.2", s: "muted" }]);
	expect(nodes[5].props.children[0].props).toEqual({ wrap: "none", spans: [{ t: "› ", s: "accent" }, { t: "Opus", s: "strong" }] });
	expect(nodes[5].props.children[1].props).toEqual({ shrink: 0, spans: [{ t: " " }, { t: "lo", s: "dim" }, { t: " " }, { t: "md", s: "dim" }, { t: " " }, { t: "hi", s: "thinkingHigh strong" }] });
	const x = session({ models: [model("x", "y", "all", data.effortOrder)], level: "low" }); x.start(); x.open(up);
	for (const token of ["thinkingLow", "thinkingMedium", "thinkingHigh", "thinkingXhigh", "thinkingMax"]) { expect(x.active().s).toBe(`${token} strong`); x.key("right"); }
});

test("Claude models exclude max and allow only low, medium, high, xhigh", async () => {
	const sonnet = model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5", ["minimal", "low", "medium", "high", "xhigh", "max"]);
	const routed = { ...model("openrouter", "anthropic/claude-fable-5-2", "Claude Fable 5.2", ["low", "medium", "high", "xhigh", "max"]), identity: { class: "anthropic" } };
	const s = session({ models: [sonnet, routed, sol], level: "max" }); s.start(); s.open(up);
	expect(s.rows()[5]).toBe("› Sonnet 5.5 lo md hi xh");
	s.key("right"); s.key("enter"); await flush();
	expect(s.calls).toEqual([["effort", "xhigh"]]);
	const x = session({ models: [sol, routed], level: "max" }); x.start(); x.open(down);
	expect(x.rows()[5]).toBe("› Fable 5.2 lo md hi xh");
	x.key("right"); x.key("enter"); await flush();
	expect(x.calls).toEqual([["model", routed], ["effort", "xhigh"]]);
	const y = session({ models: [sonnet, sol], level: "xhigh" }); y.start(); y.open(down);
	expect(y.rows()[5]).toBe("› Sol 6.2 lo hi mx");
	y.key("right"); y.key("enter"); await flush();
	expect(y.calls).toEqual([["model", sol], ["effort", "max"]]);
});

test("subagents, non-TUI and headless sessions do not subscribe", () => {
	for (const change of [{ agent: { kind: "sub" } }, { mode: "rpc" }, { hasUI: false }]) {
		const s = session(); s.start("session_start", { ...s.ctx, ...change }); expect(s.inputs).toEqual([]);
	}
});
