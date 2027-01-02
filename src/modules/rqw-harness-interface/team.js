// `/team`, a mode after OMP's own `/vibe`: the owner picks who works, advises and accepts, and the chat keeps to that team.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { resolveLocalRoot } from "@oh-my-pi/pi-coding-agent/internal-urls/local-root";
import { cfgTaskPerCallModelAllow } from "@oh-my-pi/pi-coding-agent/task/settings";
import picker from "./model-picker.json";

// These two go through `agy`: OMP's own list has no such names. Its `google-ai-ultra/` ids share the aliases, so the label says `agy`.
const GEMINI = { "gemini-4-neon": "Neon 4 (agy)", "gemini-helium": "Helium (agy)" };
const bare = model => model.replace(/:\w+$/, "");
const list = models => models?.join(", ") || "nobody";
const fileOf = ctx => join(resolveLocalRoot(ctx.sessionManager), "team.json");

// No file: never on in this chat. No workers in it: switched off.
function teamOf(ctx) {
	try { return JSON.parse(readFileSync(fileOf(ctx), "utf8")); } catch {}
}
const workersOf = ctx => teamOf(ctx)?.workers ?? [];

// Closed to the lead: every path but a temporary file and a URL other than `file://`. On Windows only `tmpdir()` matches.
function closedToLead(cwd, path) {
	if (path.includes("://") && !/^file:/i.test(path)) return false;
	const file = resolve(cwd, path.replace(/^file:\/\//i, "").replace(/^~/, homedir()));
	return ![tmpdir(), "/tmp", "/private/tmp"].some(folder => file.startsWith(folder + sep));
}

function save(ctx, team) {
	mkdirSync(dirname(fileOf(ctx)), { recursive: true });
	writeFileSync(fileOf(ctx), JSON.stringify(team, null, "\t"));
}

function form(ids) {
	const models = Object.entries({ ...Object.fromEntries(ids.map(id => [id, picker.aliases[id] ?? id])), ...GEMINI });
	const group = (name, legend, checked) => {
		const options = models.map(([id, label]) => `<label><input type="checkbox" name="${name}" value="${id}"${id === checked ? " checked" : ""}> ${label}</label>`);
		return `<fieldset><legend>${legend}</legend>${options.join("")}</fieldset>`;
	};
	return `<form>${group("workers", "Кто работает?", "anthropic/claude-sonnet-5-6")}${group("advisers", "Кто советует до работы? Пусто: никто")}${group("accepters", "Кто принимает после? Пусто: никто")}</form>`;
}

export function teamText(ctx) {
	const team = teamOf(ctx);
	if (!team) return "";
	if (!team.workers?.length) return "Team mode is off.";
	return `Team mode is on. The newest team message is in force.
- Workers: ${list(team.workers)}. They do all the work of every order, small edits too. You look, split, decide and check. Pick one of them and its level yourself. \`gemini-*\` works through \`skill://council\`, Worker.
- Advisers: ${list(team.advisers)}. Only where there is a real choice of how to do it: read his order as "второе мнение, потом делай" (two or more: "консилиум") with exactly these models.
- Acceptance: ${list(team.accepters)}. At the end of each order that changed files: read it as "приёмка" (two or more: "трибунал") with exactly these models.
- nobody: skip that stage, ask nothing.
- A skill or a project rule with its own helpers or checks keeps them.
- The team is \`local://team.json\`. He names another one: rewrite the file and go on. "Работай сам": write \`{}\` there.`;
}

export default function team(pi) {
	const paint = ctx => {
		if (ctx.agent.kind === "main") ctx.ui.setStatus("00-team", workersOf(ctx).length ? "Team" : undefined);
	};
	for (const event of ["session_start", "session_switch", "agent_end"]) pi.on(event, (_event, ctx) => paint(ctx));

	pi.registerCommand("team", {
		description: "команда на этот чат: кто работает, советует, принимает. ещё раз: выключить",
		handler: async (order, ctx) => {
			if (!workersOf(ctx).length) {
				const answer = await ctx.ui.formDialog?.(form(cfgTaskPerCallModelAllow.get(pi.pi.settings)));
				if (!answer) return;
				save(ctx, answer.data);
			} else if (!order) save(ctx, {});
			paint(ctx);
			if (order) await pi.sendUserMessage(order);
		},
	});

	pi.on("before_agent_start", (_event, ctx) => {
		const content = ctx.agent.kind === "main" && teamText(ctx);
		if (content) return { message: { customType: "omp-lite.team", content, display: false, attribution: "agent" } };
	});

	pi.on("before_subagent_spawn", ({ patterns, parentToolCallId }, ctx) => {
		const workers = workersOf(ctx);
		// Crutch, OMP 19.9.2: only the `js-` ID tells a call from an `eval` cell: a judge, an adviser or a helper of a skill.
		if (!workers.length || parentToolCallId?.startsWith("js-")) return;
		const own = patterns.filter(pattern => workers.some(worker => bare(worker) === bare(pattern)));
		if (own.length) return { model: own };
		return { block: true, reason: `Team mode: the workers are ${list(workers)}. Take one of them. A helper that a skill or a project rule gives another model: start it from \`eval\` with \`tool.task\`.` };
	});

	// As in `/vibe`, the lead changes no file. Temporary files and URLs (`local://` holds the spec and this team) stay open.
	pi.on("tool_call", ({ toolName, input }, ctx) => {
		if (!/^_?(edit|write)$/.test(toolName) || ctx.agent.kind !== "main" || !workersOf(ctx).length) return;
		// `edit` names its files in `paths`, `write` in `path`.
		if ((input.paths ?? [input.path]).some(path => path && closedToLead(ctx.cwd, path))) return { block: true, reason: "Team mode: give this edit to a worker." };
	});
}
