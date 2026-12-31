import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { next, replace, start, takeOrder, work } from "../../../../../src/modules/rqw-skills/skills/tribunal/panel.js";

const root = mkdtempSync(join(tmpdir(), "panel-test-"));
const folders = [root];
afterAll(() => folders.forEach(dir => rmSync(dir, { recursive: true, force: true })));
afterEach(() => ["read", "write", "tool", "print"].forEach(name => delete globalThis[name]));

// Transcript entries as OMP writes them; each chains to the one before.
const at = second => `2026-12-22T10:00:${String(second).padStart(2, "0")}.000Z`;
const chain = (...entries) => entries.map((entry, i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : null, timestamp: at(i), ...entry }));
const message = (role, content, extra) => ({ type: "message", message: { role, content, ...extra } });
const user = (text, extra) => message("user", [{ type: "text", text }], { attribution: "user", ...extra });
const reply = (text, ...calls) => message("assistant", [{ type: "text", text }, ...calls]);
const call = (id, name, args = {}) => ({ type: "toolCall", id, name, arguments: args });
const result = (toolCallId, text) => message("toolResult", [{ type: "text", text }], { toolCallId });
const custom = (customType, extra) => ({ type: "custom_message", customType, attribution: "user", ...extra });

// Fakes of the OMP eval globals. `answers`: what each task agent replied.
function omp({ session = "", refused = () => false, answers = {}, agy = "yes" } = {}) {
	const seen = { agy: [], tasks: [], sent: {}, printed: [] };
	globalThis.print = text => seen.printed.push(text);
	globalThis.write = async (path, text) => { seen.sent[path] = text; };
	globalThis.read = async path => answers[path] ?? readFileSync(path, "utf8");
	globalThis.tool = {
		bash: async ({ command }) => {
			if (command.includes("PI_SESSION_FILE")) return { text: `${session}\n\n\n[took 1.2s]` };
			if (command.startsWith("agy login")) return { text: `${agy}\n` };
			seen.agy.push(command);
			return { text: "", details: { backgroundJobs: [{ id: "proc://1" }] } };
		},
		task: async ({ tasks: [task] }) => {
			seen.tasks.push(task);
			// Both names of the error mark in turn: the current OMP and the older one on the VDI.
			if (refused(task.model)) return { [seen.tasks.length % 2 ? "hasError" : "isError"]: true, text: "unknown model", details: { progress: [{ id: "refused" }] } };
			return { text: "", details: { progress: [{ id: `${task.name}-x` }] } };
		},
	};
	return seen;
}

const save = (file, entries) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, entries.map(entry => `${JSON.stringify(entry)}\n`).join(""));
	return file;
};
const orderOf = async (name, entries, fields = {}) => {
	omp({ session: save(join(root, name, "S.jsonl"), entries) });
	return (await takeOrder(fields)).split("\n\n");
};

test("the order keeps the replies the owner answered, his asks, skills, messages from another client and prompts sent from /btw", async () => {
	const entries = chain(
		user("Сделай аудит"),
		reply("СПИСОК 1-5"),
		reply("читаю логи", call("b", "bash")),
		result("b", "вывод bash"),
		reply("запускаю? да / нет"),
		custom("collab-prompt", { content: [{ type: "text", text: "да, только пункты 1-3" }] }),
		reply("вот варианты", call("q", "ask", { question: "какой?" })),
		result("q", "User answers: A"),
		user("[continue]", { synthetic: true }),
		custom("skill-prompt", { details: { name: "lplan", args: "другое" } }),
		custom("btw-inject", { content: "и проверь сборку" }),
		reply("я всё сделал"),
	);
	const parts = [
		`=== owner, ${at(0)}\nСделай аудит`,
		`=== assistant, ${at(1)}\nСПИСОК 1-5`,
		`=== assistant, ${at(4)}\nзапускаю? да / нет`,
		`=== owner, ${at(5)}\nда, только пункты 1-3`,
		`=== assistant, ${at(6)}\nвот варианты`,
		`=== ask, ${at(7)}\n{"question":"какой?"}\nUser answers: A`,
		`=== owner, ${at(9)}\n/skill:lplan другое`,
		`=== owner, ${at(10)}, sent from /btw, maybe in a side answer's words: no direct permission to pay\nи проверь сборку`,
	];
	expect(await orderOf("whole", entries)).toEqual(parts);
	expect(await orderOf("from", entries, { from: "ДА, только  пункты" })).toEqual(parts.slice(2));
	await expect(orderOf("none", entries, { from: "нет таких слов" })).rejects.toThrow("Сделай аудит");
});

test("only the owner's words of the branch in force are the order: not an agent's text, a rewound turn or the author's version", async () => {
	const entries = chain(user("Сделай аудит"), reply("готово"), user("rewound"), user("от агента", { attribution: "agent" }), custom("skill-prompt", { attribution: "agent", details: { name: "x" } }), { type: "reset_boundary" }, user("чини"));
	entries[3].parentId = "e1";
	const parts = [`=== owner, ${at(0)}\nСделай аудит`, `=== assistant, ${at(1)}\nготово`, `=== /clear, ${at(5)}`, `=== owner, ${at(6)}\nчини`];
	expect(await orderOf("force", entries, { order: "fake" })).toEqual(parts);
	// A subagent gets the words of its owner's session.
	omp({ session: save(join(root, "force/S/Sub.jsonl"), chain(user("от главного", { attribution: "agent" }))) });
	expect((await takeOrder({})).split("\n\n")).toEqual(parts);
});

const git = (repo, ...args) => Bun.spawnSync(["git", "-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...args]).stdout.toString();
const own = "anthropic/claude-sonnet-5-6";
async function run(fields = {}, options = {}) {
	const seen = omp(options);
	await start({ role: "judge", level: "medium", models: ["anthropic/claude-opus-5-6", "gemini-4-neon", "openai-codex/gpt-6.1-sol"], repo: root, base: "none", order: "owner: сделай X", own, ...fields });
	const folder = seen.printed.find(line => line.startsWith("run: ")).slice(5);
	folders.push(folder);
	const models = [...seen.tasks.map(task => task.model), ...seen.agy.map(command => command.match(/--model (\S+)/)[1])];
	return { ...seen, folder, models, file: name => readFileSync(join(folder, name), "utf8") };
}

test("nobody comes unnamed; the word sets the level, a named one wins", async () => {
	for (const fields of [{ models: undefined }, { models: [] }, { level: undefined }]) await expect(run(fields)).rejects.toThrow("only those the owner named");
	expect((await run({ level: "xhigh", models: ["anthropic/claude-opus-5-6", "gemini-4-neon"] })).models).toEqual(["anthropic/claude-opus-5-6:xhigh", "gemini-4-neon-xhigh"]);
	const { models, tasks, agy } = await run({ level: "xhigh", models: ["openai-codex/gpt-6.3-astra:medium", "gemini-4-neon:low"], focus: ["безопасность", "don't trust"] });
	expect(models).toEqual(["openai-codex/gpt-6.3-astra:medium", "gemini-4-neon-low"]);
	expect(tasks[0].task).toEndWith("what it says. Focus: безопасность");
	expect(agy[0]).toContain("Focus: don'\\''t trust'");
});

test("a new run deletes the runs nobody touched for three days and no younger one", async () => {
	const [old, young] = ["tribunal-test-old", "tribunal-test-young"].map(name => join(tmpdir(), name));
	for (const [dir, days] of [[old, 4], [young, 2]]) {
		mkdirSync(dir, { recursive: true });
		folders.push(dir);
		const touched = new Date(Date.now() - days * 86_400_000);
		utimesSync(dir, touched, touched);
	}
	await run();
	expect([old, young].map(dir => existsSync(dir))).toEqual([false, true]);
});

test("a model this computer lacks leaves its place empty; nobody came: the lead's own model, once", async () => {
	const partly = await run({}, { refused: model => model.includes("sol"), agy: "no" });
	expect(partly.printed).toContain("Member2: gemini-4-neon-medium did not start: agy is not installed or not logged in");
	expect(partly.printed).toContain("Member3: openai-codex/gpt-6.1-sol:medium did not start: unknown model");
	expect(partly.printed.at(-1)).toBe("read when all have answered: agent://Member1-x");
	const nobody = await run({ level: "xhigh" }, { refused: model => !model.startsWith(own), agy: "no" });
	expect(nobody.models.at(-1)).toBe(`${own}:medium`);
	await expect(replace({ run: nobody.folder })).rejects.toThrow("already asked");
	const named = await run({ models: ["openai-codex/gpt-6.3-astra:low"] }, { refused: model => !model.startsWith(own) });
	expect(named.models.at(-1)).toBe(`${own}:low`);
});

test("only confirmed launches leave an answer to wait for", async () => {
	const { printed } = omp();
	const bash = tool.bash;
	tool.bash = args => args.command.endsWith("&") ? { text: "" } : bash(args);
	tool.task = () => ({ text: "" });
	await start({ role: "advisor", level: "medium", models: ["gemini-4-neon", "anthropic/claude-opus-5-6"], repo: root, order: "мнение", own });
	const folder = printed.find(line => line.startsWith("run: ")).slice(5);
	folders.push(folder);
	expect(JSON.parse(readFileSync(join(folder, "state.json"))).members).toEqual({});
	expect(printed.join("\n")).not.toContain("read when all have answered");
});

test("the spec's checker is the first model of the queue that starts and gets a copy of the spec; after an empty answer `replace` brings the next one", async () => {
	const { folder, models, file } = await run({ role: "spec", level: undefined, models: undefined, own: "anthropic/claude-opus-5-6" }, { answers: { "local://PLAN.md": "R1. spec" } });
	expect(models).toEqual(["gemini-helium-high"]);
	expect(file("task.md")).toContain(`spec: ${folder}/spec.md`);
	expect(file("spec.md")).toBe("R1. spec");
	const seen = omp({ refused: model => model.includes("deepseek") });
	for (let empty = 0; empty < 3; empty++) await replace({ run: folder });
	expect(seen.tasks.map(task => task.model)).toEqual(["opencode-go/deepseek-v4.1-flash:high", "openai-codex/gpt-6.1-terra:high", "anthropic/claude-sonnet-5-6:medium", "anthropic/claude-opus-5-6:high"]);
});

test("reviewers and workers use their normal environment in the assigned directory", async () => {
	const { tasks, agy } = await run();
	expect(tasks[0].agent).toBeUndefined();
	const worker = omp();
	await work({ model: "gemini-4-neon", repo: "/repo", task: "/tmp/task.md" });
	folders.push(dirname(worker.printed[0].split("answer in ")[1]));
	for (const [command, dir] of [[agy[0], root], [worker.agy[0], "/repo"]]) {
		expect(command).toContain(`cd '${dir}'`);
		expect(command).not.toMatch(/--(sandbox|settings|agent|gemini_dir|dangerously-skip-permissions)\b/);
	}
});

test("the judges see the work with new files, without foreign paths and lock contents, and then only the fixes of their findings", async () => {
	const repo = join(root, "repo"), put = (name, text) => writeFileSync(join(repo, name), text);
	mkdirSync(repo);
	put("a.js", "old\n");
	git(repo, "init", "-q");
	git(repo, "add", ".");
	git(repo, "commit", "-qm", "base");
	for (const name of ["a.js", "new.js", "foreign.js", "bun.lock"]) put(name, `work in ${name}\n`);
	const models = ["anthropic/claude-opus-5-6", "openai-codex/gpt-6.1-sol"];
	const { folder, file } = await run({ repo, base: "HEAD", outside: ["foreign.js"], models });
	expect(file("diff.patch")).toMatch(/bun\.lock +\|/);
	for (const part of ["-old", "+work in a.js", "+work in new.js"]) expect(file("diff.patch")).toContain(part);
	expect(file("diff.patch")).not.toMatch(/work in (foreign\.js|bun\.lock)/);
	expect(git(repo, "status", "--short")).toContain("?? new.js");
	expect(file("task.md")).not.toContain("{{");

	put("a.js", "fixed\n");
	const { sent } = omp({ answers: { "agent://Member1-x": "FINDINGS 2\n1. extra | a.js:1 | x | y\n2. extra | a.js:1 | x | y", "agent://Member2-x": "CLEAN" } });
	await next({ run: folder, points: ["1.1 взял: никто", "1.2 не взял: a.js:1"], checks: "bun test: 0 again" });
	expect(Object.keys(sent)).toEqual(["agent://Member1-x"]);
	expect(file("fixes.patch").match(/^[-+]\w.*/gm)).toEqual(["-work in a.js", "+fixed"]);
	for (const part of ["1 взял: никто\n2 не взял: a.js:1", "bun test: 0 again", "+fixed"]) expect(file("points-2-1.md")).toContain(part);
});

test("keys reach neither the list nor the patch: in git, in the fixes and between folders", async () => {
	const [before, after] = ["key-old", "key-new"].map(name => join(root, name));
	const names = ["my dir/app.js", ".env", "my dir/.env.local", "my dir/tls.pem", "id.key", "conf/credentials.json"];
	const put = (dir, text) => {
		for (const name of names) {
			mkdirSync(dirname(join(dir, name)), { recursive: true });
			writeFileSync(join(dir, name), `${text} ${name}\n`);
		}
	};
	const seesOnlyTheCode = (patch, text, withStat = true) => {
		if (withStat) expect(patch).toMatch(/my dir\/app\.js +\|/);
		expect(patch).toContain(`+${text} my dir/app.js`);
		expect(patch).not.toMatch(/\.env|\.pem|\.key|credentials/);
	};
	for (const dir of [before, after]) {
		put(dir, "old");
		writeFileSync(join(dir, ".gitignore"), ".env\n");
	}
	git(after, "init", "-q");
	git(after, "add", ".");
	git(after, "commit", "-qm", "base");
	put(after, "new");
	// Staged keys stand in the tree the judges' diff is taken from.
	git(after, "add", "id.key", "my dir/tls.pem");
	const inGit = await run({ repo: after, base: "HEAD", models: ["anthropic/claude-opus-5-6"] });
	seesOnlyTheCode(inGit.file("diff.patch"), "new");

	put(after, "fixed");
	git(after, "add", "id.key", "my dir/tls.pem");
	omp({ answers: { "agent://Member1-x": "FINDINGS 1\n1. extra | a.js:1 | x | y" } });
	await next({ run: inGit.folder, points: ["1.1 взял: никто"] });
	seesOnlyTheCode(inGit.file("fixes.patch"), "fixed", false);
	seesOnlyTheCode(inGit.file("points-2-1.md"), "fixed");

	rmSync(join(after, ".git"), { recursive: true });
	const outside = await run({ repo: after, base: before });
	seesOnlyTheCode(outside.file("diff.patch"), "fixed");
});

test("the second round starts only when every finding is decided and a fix brings its repeated runs", async () => {
	const { folder } = await run({ models: ["anthropic/claude-opus-5-6"], checks: "bun test: 0" });
	omp({ answers: { "agent://Member1-x": "FINDINGS 2\n1. extra | a.js:1 | x | y" } });
	const ask = (...points) => next({ run: folder, points });
	await expect(ask("1.1 взял: никто")).rejects.toThrow("1.2");
	await expect(ask("1.1 взял: ", "1.2 не взял: a.js:1")).rejects.toThrow("1.1");
	await expect(ask("1.1 взял: никто", "1.2 не взял: a.js:1")).rejects.toThrow("had `checks`");
});

test("advisors discuss the open points without the judges' refusals; agy keeps its conversation", async () => {
	const { folder, file } = await run({ role: "advisor", question: "как лучше?", models: ["anthropic/claude-opus-5-6", "gemini-4-neon"] });
	for (const part of ["question: как лучше?", "Narrow, head-on", "about: none"]) expect(file("task.md")).toContain(part);
	writeFileSync(`${folder}/Member2-1.json`, JSON.stringify({ conversation_id: "c-1" }));
	writeFileSync(`${folder}/Member2-1.md`, "1. do: X");
	const seen = omp({ answers: { "agent://Member1-x": "1. do: Y" } });
	await next({ run: folder, points: ["1 X / Y"] });
	expect(file("points-2-2.md")).toBe("1 X / Y");
	expect(Object.keys(seen.sent)).toEqual(["agent://Member1-x"]);
	for (const part of [" --conversation c-1 ", `'${folder}/Member2-2.md'`]) expect(seen.agy[0]).toContain(part);
});
