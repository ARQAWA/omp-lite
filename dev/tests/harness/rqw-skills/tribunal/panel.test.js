import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { next, replace, start, takeOrder, work } from "../../../../../src/modules/rqw-skills/skills/tribunal/panel.js";

const skills = `${import.meta.dir}/../../../../../src/modules/rqw-skills/skills`;
const root = mkdtempSync(join(tmpdir(), "panel-test-"));
const folders = [root];
afterAll(() => folders.forEach(dir => rmSync(dir, { recursive: true, force: true })));
afterEach(() => ["read", "write", "tool", "print"].forEach(name => delete globalThis[name]));

// Transcript entries as OMP writes them; each chains to the one before unless it names another `parentId`.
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
			return { text: "" };
		},
		task: async ({ tasks: [task] }) => {
			seen.tasks.push(task);
			if (refused(task.model)) return { hasError: true, text: "unknown model" };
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

test("the order keeps the replies the owner answered, his asks, skills and messages from another client", async () => {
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
	];
	expect(await orderOf("whole", entries)).toEqual(parts);
	expect(await orderOf("from", entries, { from: "ДА, только  пункты" })).toEqual(parts.slice(2));
	await expect(orderOf("none", entries, { from: "нет таких слов" })).rejects.toThrow("Сделай аудит");
});

test("rewound turns are off the order; what stands before /clear and a compaction stays", async () => {
	const rewound = chain(user("сделай A"), reply("вариант?", call("q", "ask")), result("q", "отменённое"), { ...user("новое"), parentId: "e0" });
	expect(await orderOf("rewind", rewound)).toEqual([`=== owner, ${at(0)}\nсделай A`, `=== owner, ${at(3)}\nновое`]);
	const cleared = chain(
		user("старый заказ"),
		{ type: "reset_boundary" },
		user("новый заказ"),
		{ type: "compaction", summary: "СВОДКА", firstKeptEntryId: "e2" },
		user("дальше"),
		{ type: "model_usage", parentId: "e0", activeLeafId: "e4" },
	);
	expect(await orderOf("clear", cleared)).toEqual([
		`=== owner, ${at(0)}\nстарый заказ`,
		`=== /clear, ${at(1)}`,
		`=== owner, ${at(2)}\nновый заказ`,
		`=== owner, ${at(4)}\nдальше`,
	]);
});

test("a transcript that cannot be followed to the root is an error, not a shorter order", async () => {
	await expect(orderOf("lost", chain(user("раз"), { ...user("два"), parentId: "нет такой" }))).rejects.toThrow("Broken transcript");
	await expect(orderOf("loop", chain({ ...user("раз"), parentId: "e1" }, user("два")))).rejects.toThrow("Broken transcript");
});

test("a subagent reads the owner's session; without owner words the author types the order", async () => {
	save(join(root, "sub/S.jsonl"), chain(user("заказ владельца")));
	const given = chain(user("поручение", { attribution: "agent" }));
	save(join(root, "sub/S/A.jsonl"), given);
	omp({ session: join(root, "sub/S/A/B.jsonl") });
	expect(await takeOrder({})).toContain("заказ владельца");
	for (const session of [save(join(root, "omp-task-x/B.jsonl"), given), ""]) {
		omp({ session });
		expect(await takeOrder({ order: "owner: сделай X" })).toBe("Typed by the author: judge only what stands here.\n\nowner: сделай X");
		await expect(takeOrder({})).rejects.toThrow("pass `order`");
	}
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

test("nobody comes unnamed; the word sets the level, a named one wins, Carbon stops at high", async () => {
	for (const fields of [{ models: undefined }, { models: [] }, { level: undefined }]) await expect(run(fields)).rejects.toThrow("only those the owner named");
	expect((await run({ level: "xhigh", models: ["anthropic/claude-opus-5-6", "gemini-4-neon", "gemini-4-carbon"] })).models).toEqual(["anthropic/claude-opus-5-6:xhigh", "gemini-4-neon-xhigh", "gemini-4-carbon-high"]);
	const { models, tasks, agy } = await run({ level: "xhigh", models: ["openai-codex/gpt-6.3-astra:medium", "gemini-4-neon:low"], focus: ["безопасность", "don't trust"] });
	expect(models).toEqual(["openai-codex/gpt-6.3-astra:medium", "gemini-4-neon-low"]);
	expect(tasks[0].task).toEndWith("what it says. Focus: безопасность");
	expect(agy[0]).toContain("Focus: don'\\''t trust'");
});

test("a model this computer lacks leaves its place empty; nobody came: the lead's own model, once", async () => {
	const partly = await run({}, { refused: model => model.includes("sol"), agy: "no" });
	expect(partly.printed).toContain("Member2: gemini-4-neon-medium is absent, agy is not installed or not logged in");
	expect(partly.printed).toContain("Member3: openai-codex/gpt-6.1-sol:medium is absent. unknown model");
	expect(partly.printed.at(-1)).toBe("read when all have answered: agent://Member1-x");
	const nobody = await run({ level: "xhigh" }, { refused: model => !model.startsWith(own), agy: "no" });
	expect(nobody.models.at(-1)).toBe(`${own}:xhigh`);
	await expect(replace({ run: nobody.folder })).rejects.toThrow("already asked");
	const named = await run({ models: ["openai-codex/gpt-6.3-astra:low"] }, { refused: model => !model.startsWith(own) });
	expect(named.models.at(-1)).toBe(`${own}:low`);
});

test("agy reads and never writes, on the profile of the run folder alone; the worker writes only its project", async () => {
	const { agy: [command], folder, file } = await run();
	const settings = text => JSON.parse(text.match(/--settings '(.*?)'/)[1]);
	expect(settings(command)).toEqual({ agentMode: "", toolPermission: "proceed-in-sandbox", permissions: { allow: ["read_file(*)", "read_url(*)", "mcp(*)"], deny: ["write_file(*)"] } });
	for (const part of [" --sandbox ", ` --agent omp-lite-reader --gemini_dir '${folder}/gemini' `, " </dev/null "]) expect(command).toContain(part);
	expect(file("gemini/config/agents/omp-lite-reader.md")).toContain("excludeDefaultComponents: true");
	const seen = omp();
	await work({ model: "gemini-4-neon", repo: "/repo", task: "/tmp/task.md" });
	expect(settings(seen.agy[0]).permissions).toEqual({ allow: ["read_file(*)", "write_file(/repo)"] });
	for (const part of [" --sandbox ", "--agent omp-lite-worker ", "--model gemini-4-neon-high "]) expect(seen.agy[0]).toContain(part);
	folders.push(seen.agy[0].match(/--gemini_dir '(.*?)\/gemini'/)[1]);
});

test("the judges see the work with new files, without keys, foreign paths and lock contents, and then only the fixes", async () => {
	const repo = join(root, "repo"), put = (name, text) => writeFileSync(join(repo, name), text);
	mkdirSync(repo);
	put("a.js", "old\n");
	git(repo, "init", "-q");
	git(repo, "add", ".");
	git(repo, "commit", "-qm", "base");
	for (const name of ["a.js", "new.js", ".env", "foreign.js", "bun.lock"]) put(name, `work in ${name}\n`);
	const answers = { "agent://Member1-x": "FINDINGS 2\n1. extra | a.js:1 | x | y", "agent://Member2-x": "CLEAN" };
	const models = ["anthropic/claude-opus-5-6", "openai-codex/gpt-6.1-sol"];
	const { folder, file } = await run({ repo, base: "HEAD", outside: ["foreign.js"], checks: "bun test: 0", models });
	expect(file("diff.patch")).toMatch(/bun\.lock +\|/);
	for (const part of ["-old", "+work in a.js", "+work in new.js"]) expect(file("diff.patch")).toContain(part);
	expect(file("diff.patch")).not.toMatch(/work in (\.env|foreign\.js|bun\.lock)/);
	expect(git(repo, "status", "--short")).toContain("?? new.js");
	expect(file("task.md")).not.toContain("{{");

	put("a.js", "fixed\n");
	const seen = omp({ answers });
	const ask = (...points) => next({ run: folder, points });
	await expect(ask("1.1 взял: никто")).rejects.toThrow("1.2");
	await expect(ask("1.1 взял: ", "1.2 не взял: a.js:1")).rejects.toThrow("1.1");
	await expect(ask("1.1 взял: никто", "1.2 не взял: a.js:1")).rejects.toThrow("had `checks`");
	await next({ run: folder, points: ["1.1 взял: никто", "1.2 не взял: a.js:1"], checks: "bun test: 0 again" });
	expect(Object.keys(seen.sent)).toEqual(["agent://Member1-x"]);
	expect(file("fixes.patch").match(/^[-+]\w.*/gm)).toEqual(["-work in a.js", "+fixed"]);
	for (const part of ["1 взял: никто\n2 не взял: a.js:1", "bun test: 0 again", "+fixed"]) expect(file("points-2-1.md")).toContain(part);
	await next({ run: folder, points: ["1.1 не взял: a.js:1", "1.2 не взял: a.js:1"] });
});

test("an edit of the same length in the second the index was written is in the diff", async () => {
	const repo = join(root, "second"), file = join(repo, "a.js"), second = new Date(1_700_000_000_000);
	const write = text => {
		writeFileSync(file, text);
		utimesSync(file, second, second);
	};
	mkdirSync(repo);
	write("5\n");
	git(repo, "init", "-q");
	// Git compares ctime too, and a test cannot set it.
	git(repo, "config", "core.trustctime", "false");
	git(repo, "add", ".");
	git(repo, "commit", "-qm", "base");
	write("7\n");
	utimesSync(join(repo, ".git/index"), second, second);
	const { file: saved } = await run({ repo, base: "HEAD" });
	expect(saved("diff.patch")).toContain("-5\n+7");
});

test("outside git the old copy is the base", async () => {
	for (const [dir, text] of [["old", "a\n"], ["new", "b\n"]]) {
		mkdirSync(join(root, dir));
		writeFileSync(join(root, dir, "x.md"), text);
	}
	const { file } = await run({ repo: join(root, "new"), base: join(root, "old") });
	expect(file("diff.patch")).toContain("-a\n+b");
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

test("both skills are hidden and start by one script", async () => {
	for (const name of ["tribunal", "council"]) {
		const raw = await Bun.file(`${skills}/${name}/SKILL.md`).text();
		const front = Bun.YAML.parse(raw.split("---")[1]);
		expect([front.name, front.hide]).toEqual([name, true]);
		expect(raw).toContain("/panel.js\")");
	}
});
