import { afterAll, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../messages.js";

const local = mkdtempSync(join(tmpdir(), "team-test-"));
afterAll(() => rmSync(local, { recursive: true, force: true }));
mock.module("@oh-my-pi/pi-coding-agent/internal-urls/local-root", () => ({ resolveLocalRoot: session => join(local, session.getSessionId()) }));
const { default: team } = await import("../../../../src/modules/rqw-harness-interface/team.js");

const TEAM = { workers: ["anthropic/claude-sonnet-5-6"], advisers: [], accepters: ["anthropic/claude-opus-5-6"] };

function open(id) {
	const hooks = {}, sent = [], badges = [];
	let run;
	team({ pi: {}, on: (name, fn) => hooks[name] = fn, registerCommand: (_name, command) => run = command.handler, sendUserMessage: text => sent.push(text) });
	const ctx = { agent: { kind: "main" }, sessionManager: { getSessionId: () => id }, ui: { setStatus: (_key, text) => badges.push(text), formDialog: async () => ({ data: TEAM }) } };
	return { hooks, sent, badges, ctx, run: order => run(order, ctx), text: () => hooks.before_agent_start({}, ctx)?.message.content };
}

test("/team keeps the chosen team for every owner message, over an order and a resume, until /team again", async () => {
	const chat = open("a");
	expect(chat.text()).toBeUndefined();
	await chat.run("почини X");
	expect(chat.sent).toEqual(["почини X"]);
	const resumed = open("a");
	resumed.hooks.session_start({}, resumed.ctx);
	await resumed.run("ещё Y");
	expect(resumed.badges).toEqual(["Team", "Team"]);
	expect(resumed.text()).toContain("Workers: anthropic/claude-sonnet-5-6.");
	expect(resumed.text()).toContain("Advisers: nobody.");
	expect(resumed.text()).toContain("Acceptance: anthropic/claude-opus-5-6.");
	await resumed.run("");
	expect(resumed.badges.at(-1)).toBeUndefined();
	expect(resumed.text()).toBe("Team mode is off.");
});

test("in the mode a worker runs only on a model of the team, judges started from eval on any", async () => {
	const { hooks, ctx, run } = open("b");
	const spawn = (patterns, parentToolCallId = "toolu_1") => hooks.before_subagent_spawn({ patterns, parentToolCallId }, ctx);
	expect(spawn(["anthropic/claude-opus-5-6:high"])).toBeUndefined();
	await run("");
	expect(spawn(["opencode-go/deepseek-v4.1-flash:high", "anthropic/claude-sonnet-5-6:medium"])).toEqual({ model: ["anthropic/claude-sonnet-5-6:medium"] });
	expect(spawn(["anthropic/claude-sonnet-5-6:xhigh"])).toEqual({ model: ["anthropic/claude-sonnet-5-6:xhigh"] });
	expect(spawn(["anthropic/claude-opus-5-6:high"]).block).toBe(true);
	expect(spawn(["anthropic/claude-opus-5-6:high"], "js-task-1")).toBeUndefined();
});

test("in the mode the lead changes no file but temporary ones and URLs like local://; the workers' edits pass", async () => {
	const { hooks, ctx, run } = open("c");
	const call = (toolName, input, kind = "main") => hooks.tool_call({ toolName, input }, { ...ctx, cwd: "/work/app", agent: { kind } });
	const edit = (paths, kind) => call("edit", { paths }, kind);
	const write = (path, kind) => call("write", { path, content: "x" }, kind);
	expect(edit(["src/a.js"])).toBeUndefined();
	await run("");
	expect(edit(["local://PLAN.md", "src/a.js"])?.block).toBe(true);
	expect(write("src/a.js")?.block).toBe(true);
	expect(edit(["../other/src/a.js"])?.block).toBe(true);
	expect(write("file:///work/app/src/a.js")?.block).toBe(true);
	expect(edit(["local://PLAN.md"])).toBeUndefined();
	expect(write("local://team.json")).toBeUndefined();
	expect(write(join(tmpdir(), "task.md"))).toBeUndefined();
	expect(write("/tmp/task.md")).toBeUndefined();
	expect(write("/private/tmp/task.md")).toBeUndefined();
	expect(write("file:///tmp/task.md")).toBeUndefined();
	expect(write("src/a.js", "sub")).toBeUndefined();
});
