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
const strip = row => row.replace(/\x1b\[[\d;]*m|\*\*/g, "");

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
	const start = (event = "session_start") => events[event]?.({}, ctx);
	const open = (input = up) => inputs[0](input);
	const key = (id, extra) => dialogs[0].props.onKey({ kind: "press", id, ...extra });
	const type = value => { for (const char of value) key(char === " " ? "space" : char === char.toLowerCase() ? char : `shift+${char.toLowerCase()}`, { text: char }); };
	const paint = (columns = 120) => dialogs.at(-1).props.paint(columns);
	const rows = columns => paint(columns).map(strip);
	const active = () => /\x1b\[38;2;[\d;]+m\*\*([^*]+)\*\*\x1b\[39m/.exec(paint()[5])?.[1];
	return { events, inputs, dialogs, calls, notes, start, open, key, type, paint, rows, active };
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

test("typing filters the list by alias in any case, backspace restores it, and an empty list applies nothing", async () => {
	const s = session(); s.start(); s.open();
	const alias = data.aliases["opencode-go/deepseek-v4.1-flash"].toUpperCase();
	s.type(alias);
	expect(s.rows()[5]).toEndWith(" xh mx");
	s.type("z");
	expect(s.rows().join("\n")).not.toContain("›");
	s.key("enter"); await flush();
	expect(s.calls).toEqual([]);
	s.key("tab", { text: "\t" });
	s.key("backspace");
	expect(s.rows()[5]).toEndWith(" xh mx");
	for (let i = 0; i < alias.length; i++) s.key("ctrl+backspace");
	expect(s.rows().join("\n")).toContain("Opus");
	s.key("shift+enter"); await flush();
	expect(s.calls).toEqual([["model", router], ["effort", "xhigh"]]);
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
	expect(y.rows()[5]).toBe("› A rather long plain model name ");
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

test("after /new or a branch the picker opens again and the old one cannot apply", async () => {
	for (const event of ["session_switch", "session_branch"]) {
		const s = session(); s.start(); s.open(down);
		s.start(event); expect(s.inputs).toHaveLength(1);
		s.key("enter"); await flush(); expect(s.calls).toEqual([]);
		expect(s.open(down)).toEqual({ consume: true });
		s.events.session_shutdown(); expect(s.inputs).toHaveLength(0);
	}
});
