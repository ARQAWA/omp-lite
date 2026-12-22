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
const opus = model("anthropic", "claude-opus-5-6", "Claude Opus", ["low", "medium", "high"]);
const sol = model("openai-codex", "gpt-6.2-sol", "Sol", ["low", "high", "max"]);
const router = model("opencode-go", "deepseek-v4.1-flash", "DeepSeek Flash", ["xhigh", "max"]);
const plain = model("plain-provider", "plain", "A rather long plain model name", []);
const up = "\x1b[1;2A", down = "\x1b[1;2B", left = "\x1b[1;2D", right = "\x1b[1;2C";
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const theme = { bold: text => `**${text}**` };
const rgb = { accent: "201;162;39", muted: "184;179;170", dim: "150;145;138", error: "255;71;87", low: "128;255;196", medium: "0;223;119", high: "201;162;39", xhigh: "185;124;255", max: "255;71;87", persistent: "77;184;255" };
const fg = (name, text) => `\x1b[38;2;${rgb[name]}m${text}\x1b[39m`;
const strip = row => row.replace(/\x1b\[[\d;]*m|\*\*/g, "");
const hint = head => fg("dim", head) + theme.bold(data.hintEnter) + fg("dim", data.hintOk) + theme.bold(data.hintEsc) + fg("dim", data.hintCancel);

function session({ models = [opus, sol, router, plain], level = "high", setModel } = {}) {
	const events = {}, inputs = [], dialogs = [], calls = [], notes = [];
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
			custom: (factory, options) => new Promise(resolve => { expect(options).toBeUndefined(); dialogs.push(factory({}, theme, {}, resolve)); }),
		},
	};
	modelPicker(pi);
	const start = (event = "session_start", context = ctx) => events[event]({}, context);
	const open = (input = up) => inputs[0](input);
	const key = (id, extra, index = 0) => dialogs[index].props.onKey({ kind: "press", id, ...extra });
	const type = value => { for (const char of value) key(char === " " ? "space" : char === char.toLowerCase() ? char : `shift+${char.toLowerCase()}`, { text: char }); };
	const paint = (columns = 120) => dialogs.at(-1).props.paint(columns);
	const rows = columns => paint(columns).map(strip);
	const active = () => /\x1b\[38;2;[\d;]+m\*\*([^*]+)\*\*\x1b\[39m/.exec(paint()[5])?.[1];
	return { events, inputs, dialogs, calls, notes, ctx, start, open, key, type, paint, rows, active };
}

test("opening makes the first move, confirms in order and warns on failure", async () => {
	const s = session(); s.start();
	expect(s.open(down)).toEqual({ consume: true });
	expect(s.dialogs[0].type).toBe("canvas");
	expect(s.dialogs[0].props).toEqual({ paint: expect.any(Function), onKey: expect.any(Function) });
	expect(s.paint()).toHaveLength(9);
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
	expect(s.paint()[1]).toBe("");
	expect(s.paint()[3]).toBe(fg("muted", "No models"));
	expect(s.paint().slice(4, 8)).toEqual(["", "", "", ""]);
	expect(s.paint()).toHaveLength(9);
	expect(s.key("enter")).toBe(true); await flush();
	expect(s.calls).toEqual([]);
	expect(s.key("tab", { text: "\t" })).toBe(true);
	expect(s.key("tab")).toBe(true);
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

test("Astra 6.3 is found by its alias", () => {
	const astra = model("openai-codex", "gpt-6.3-astra", "GPT-6.3", ["high"]);
	const s = session({ models: [sol, astra] }); s.start(); s.open(up); s.type("ASTRA 6.3");
	expect(s.rows()[5]).toBe("› Astra 6.3 hi");
});

test("the list follows the aliases; an unlisted model stands before Luna and Haiku", () => {
	const luna = model("openai-codex", "gpt-6-luna", "", []), haiku = model("anthropic", "claude-haiku-5-5", "", []);
	const s = session({ models: [haiku, plain, luna, router, sol, opus] }); s.start(); s.open(up);
	for (let i = 0; i < 6; i++) s.key("up");
	const seen = [];
	for (let i = 0; i < 6; i++) { seen.push(s.rows()[5].replace(/^› | lo .*| xh .*| $/g, "")); s.key("down"); }
	expect(seen).toEqual(["Opus 5.6", "Sol 6.2", "DeepSeek Flash 4.1", "A rather long plain model name", "Luna 6", "Haiku 5.5"]);
});

test("persistent is shown as ∞, taken only by choice, and becomes high on a model without it", async () => {
	const astra = model("openai-codex", "gpt-6.3-astra", "", ["low", "high", "xhigh", "max", "persistent"]);
	const s = session({ models: [astra, sol], level: "max" }); s.start(); s.open(down); s.key("up");
	expect(s.rows()[5]).toBe("› Astra 6.3 lo hi xh mx ∞"); expect(s.active()).toBe("mx");
	s.key("right"); expect(s.active()).toBe("∞");
	s.key("enter"); await flush();
	expect(s.calls).toEqual([["effort", "persistent"]]);
	const x = session({ models: [astra, sol], level: "persistent" }); x.start(); x.open(down);
	expect(x.active()).toBe("hi");
	x.key("enter"); await flush();
	expect(x.calls).toEqual([["model", sol], ["effort", "high"]]);
});

test("edges do not wrap and efforts choose the nearest lower or minimum", async () => {
	const s = session({ models: [opus, sol, router], level: "max" }); s.start(); s.open(up);
	expect(s.rows()[5]).toBe("› Opus 5.6 lo md hi"); expect(s.active()).toBe("hi");
	s.key("up"); expect(s.rows()[5]).toStartWith("› Opus");
	s.key("left"); s.key("shift+left"); s.key("left"); expect(s.active()).toBe("lo");
	s.key("down"); s.key("shift+down"); s.key("down", { kind: "repeat" });
	expect(s.rows()[5]).toBe("› DeepSeek Flash 4.1 xh mx"); expect(s.active()).toBe("xh");
	s.key("right"); s.key("shift+right"); expect(s.active()).toBe("mx");
	s.key("shift+enter"); await flush();
	expect(s.calls).toEqual([["model", router], ["effort", "max"]]);
	const x = session({ models: [opus, sol], level: "max" }); x.start(); x.open(down);
	x.key("shift+up"); x.key("enter"); await flush();
	expect(x.calls).toEqual([["effort", "high"]]);
	const y = session({ models: [opus, plain], level: "off" }); y.start(); y.open(down);
	expect(y.paint()[5]).toBe(fg("accent", "› ") + theme.bold("A rather long plain model name") + " ");
	y.key("enter"); await flush(); expect(y.calls).toEqual([["model", plain]]);
	// The session model is the first of the catalog, the listed one stands above it.
	const z = session({ models: [plain, opus], level: "low" }); z.start(); z.open(up);
	z.key("enter"); await flush(); expect(z.calls).toEqual([["model", opus], ["effort", "low"]]);
	for (const [input, tag] of [[left, "lo"], [right, "mx"]]) {
		const w = session({ models: [sol], level: "high" }); w.start(); w.open(input); expect(w.active()).toBe(tag);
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

test("narrow width truncates by cell with an ellipsis, shows hints by width and the required width", () => {
	const s = session({ models: [{ ...opus, name: "Claude Opus long" }, plain] }); s.start(); s.open(up);
	expect(s.paint(15)[5]).toBe(fg("accent", "› ") + theme.bold("Opu…") + " " + [fg("dim", "lo"), fg("dim", "md"), fg("high", theme.bold("hi"))].join(" "));
	expect(s.paint(15)[6]).toBe("  " + fg("muted", "A rather lon…"));
	for (const width of [15, 20, 60, 120]) for (const row of s.rows(width)) expect([...row].length).toBeLessThanOrEqual(width);
	expect(s.paint(14)).toEqual([fg("error", "Effort needs 1"), fg("error", "5 columns")]);
	expect(s.rows(14).join("")).toBe("Effort needs 15 columns");
	expect(s.paint(0)).toEqual([]);
	expect(s.paint(15)[8]).toBe(fg("dim", data.hintShort));
	const actions = data.hintEnter + data.hintOk + data.hintEsc + data.hintCancel, wide = data.hintWide + actions, medium = data.hintMedium + actions;
	expect(s.paint([...wide].length)[8]).toBe(hint(data.hintWide));
	expect(s.rows([...wide].length)[8]).toBe(wide);
	expect(s.paint([...wide].length - 1)[8]).toBe(hint(data.hintMedium));
	expect(s.rows([...wide].length - 1)[8]).toBe(medium);
	expect(s.paint([...medium].length - 1)[8]).toBe(fg("dim", data.hintShort));
	expect(s.rows([...medium].length - 1)[8]).toBe("Enter/Esc");
});

test("MyP colors are exact 24-bit ANSI from JSON, bold comes from the theme, no provider labels", () => {
	expect(data.colors).toEqual({ accent: "#c9a227", muted: "#b8b3aa", dim: "#96918a", error: "#ff4757", low: "#80ffc4", medium: "#00df77", high: "#c9a227", xhigh: "#b97cff", max: "#ff4757", persistent: "#4db8ff" });
	const s = session(); s.start(); s.open(up);
	expect(s.paint()).toEqual([
		fg("accent", theme.bold("Model / effort")), "", fg("dim", "Filter: "), "", "",
		fg("accent", "› ") + theme.bold("Opus 5.6") + " " + [fg("dim", "lo"), fg("dim", "md"), fg("high", theme.bold("hi"))].join(" "),
		"  " + fg("muted", "Sol 6.2"), "  " + fg("muted", "DeepSeek Flash 4.1"),
		hint(data.hintWide),
	]);
	const all = s.rows().join("\n");
	expect(all).not.toContain("anthropic"); expect(all).not.toContain("openai-codex"); expect(all).not.toContain("opencode-go/");
	const x = session({ models: [model("x", "y", "all", data.effortOrder)], level: "low" }); x.start(); x.open(up);
	for (const level of data.effortOrder) {
		expect(x.paint()[5]).toContain(fg(level, theme.bold(data.effortLabels[level])));
		expect(x.active()).toBe(data.effortLabels[level]); x.key("right");
	}
});

test("Claude models exclude max and allow only low, medium, high, xhigh", async () => {
	const sonnet = model("anthropic", "claude-sonnet-5-6", "Claude Sonnet 5.6", ["minimal", "low", "medium", "high", "xhigh", "max"]);
	const routed = { ...model("openrouter", "anthropic/claude-fable-5-2", "Claude Fable 5.2", ["low", "medium", "high", "xhigh", "max"]), identity: { class: "anthropic" } };
	const s = session({ models: [sonnet, routed, sol], level: "max" }); s.start(); s.open(up);
	expect(s.rows()[5]).toBe("› Sonnet 5.6 lo md hi xh");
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
