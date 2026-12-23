import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gate } from "../../../../../src/modules/rqw-skills/skills/blindreview/gate.js";

const dir = `${import.meta.dir}/../../../../../src/modules/rqw-skills`;
const skillDir = `${dir}/skills/blindreview`;
const root = mkdtempSync(join(tmpdir(), "blindreview-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => {
	for (const name of ["sh", "read", "write", "tool", "print"]) delete globalThis[name];
});

// Transcript entries as OMP writes them; each chains to the one before unless it names another `parentId`.
const at = second => `2026-12-22T10:00:${String(second).padStart(2, "0")}.000Z`;
const chain = (...entries) => entries.map((entry, i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : null, timestamp: at(i), ...entry }));
const message = (role, content, extra) => ({ type: "message", message: { role, content, ...extra } });
const user = (text, extra) => message("user", [{ type: "text", text }], { attribution: "user", ...extra });
const reply = (text, ...calls) => message("assistant", [{ type: "text", text }, ...calls]);
const call = (id, name, args = {}) => ({ type: "toolCall", id, name, arguments: args });
const result = (toolCallId, text) => message("toolResult", [{ type: "text", text }], { toolCallId });
const skill = details => ({ type: "custom_message", customType: "skill-prompt", attribution: "user", details });

// Fakes of the OMP eval globals around real transcript files.
async function run(transcripts, file, fields = {}, files = {}) {
	for (const [path, entries] of Object.entries(transcripts)) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, entries.map(entry => `${JSON.stringify(entry)}\n`).join(""));
	}
	const written = {}, spawned = [];
	Object.assign(globalThis, {
		// A cell's own `sh` hides the helper: the session path must come from the bash tool, its wall-time note aside.
		sh: async () => "\n",
		read: async path => files[path],
		write: async (path, text) => { written[path] = text; },
		tool: {
			bash: async () => ({ text: `${file}\n\n\n[took 1.2s]` }),
			task: async params => { spawned.push(params); return { text: "Spawned agent `BlindReview`" }; },
		},
		print: () => {},
	});
	await gate({ repo: "/repo", base: "abc", scope: "all", work: "git", outside: "none", ...fields });
	const [[path, order]] = Object.entries(written);
	return { path, order, ...spawned[0].tasks[0] };
}
const blocks = async (name, entries) => {
	const file = join(root, `${name}/S.jsonl`);
	return (await run({ [file]: entries }, file)).order.split("\n\n");
};

const long = `да, исправь пункты 1-5, только максимально узко и без лишнего, деплой пока не трогай. ${"и ещё раз: ничего сверх этих пяти пунктов не добавляй. ".repeat(3)}`.trim();

test("a long owner answer keeps the replies it refers to, and nothing the author said afterwards", async () => {
	const file = join(root, "long/S.jsonl");
	const entries = chain(
		user("Сделай аудит"),
		reply("СПИСОК 1-5"),
		reply("читаю логи", call("b", "bash")),
		result("b", "вывод bash"),
		reply("запускаю? да / нет"),
		user(long),
		reply("вот варианты", call("q", "ask", { question: "какой?" })),
		result("q", "User answers: A"),
		user("[continue]", { synthetic: true }),
		reply("я всё сделал"),
	);
	const spawned = await run({ [file]: entries }, file, { order: "выборка автора" });
	expect(long.length).toBeGreaterThan(200);
	expect(spawned.order.split("\n\n")).toEqual([
		`=== owner, ${at(0)}\nСделай аудит`,
		`=== assistant, ${at(1)}\nСПИСОК 1-5`,
		`=== assistant, ${at(4)}\nзапускаю? да / нет`,
		`=== owner, ${at(5)}\n${long}`,
		`=== assistant, ${at(6)}\nвот варианты`,
		`=== ask, ${at(7)}\n{"question":"какой?"}\nUser answers: A`,
	]);
	expect(spawned.model).toBe("anthropic/claude-opus-5-6:medium");
	expect(spawned.agent).toBeUndefined();
	expect(spawned.task).toStartWith(`session: ${file}\norder: ${spawned.path}\nrepo: /repo\nbase: abc\n`);
	expect(spawned.task).toContain(await text("reviewer.md"));
});

test("a rewound turn, with its ask answer, is not part of the order", async () => {
	const entries = chain(
		user("сделай A"),
		reply("вариант?", call("q", "ask")),
		result("q", "User answers: отменённое"),
		user("откаченное"),
		{ ...user("новое"), parentId: "e0" },
	);
	expect(await blocks("rewind", entries)).toEqual([`=== owner, ${at(0)}\nсделай A`, `=== owner, ${at(4)}\nновое`]);
});

test("what stands before /clear and before a compaction stays, the /clear marked", async () => {
	const entries = chain(
		user("старый заказ"),
		reply("сделано"),
		{ type: "reset_boundary" },
		user("новый заказ"),
		{ type: "compaction", summary: "СВОДКА", firstKeptEntryId: "e3" },
		user("дальше"),
		{ type: "model_usage", parentId: "e0", activeLeafId: "e5" },
	);
	expect(await blocks("clear", entries)).toEqual([
		`=== owner, ${at(0)}\nстарый заказ`,
		`=== assistant, ${at(1)}\nсделано`,
		`=== /clear, ${at(2)}`,
		`=== owner, ${at(3)}\nновый заказ`,
		`=== owner, ${at(5)}\nдальше`,
	]);
});

test("a fork keeps the /skill: order it copied from its parent", async () => {
	const entries = [
		{ type: "session", id: "child", parentSession: "parent" },
		...chain(
			skill({ name: "highreview", args: "Проверь всё" }),
			reply("план: A, B"),
			skill({ name: "lplan", args: "другое" }),
		),
	];
	expect(await blocks("fork", entries)).toEqual([
		`=== owner, ${at(0)}\n/skill:highreview Проверь всё`,
		`=== assistant, ${at(1)}\nплан: A, B`,
		`=== owner, ${at(2)}\n/skill:lplan другое`,
	]);
});

test("a transcript that cannot be followed to the root is an error, not a shorter order", async () => {
	const lost = chain(user("раз"), { ...user("два"), parentId: "нет такой" });
	await expect(blocks("lost", lost)).rejects.toThrow("Broken transcript");
	const loop = chain({ ...user("раз"), parentId: "e1" }, user("два"));
	await expect(blocks("loop", loop)).rejects.toThrow("Broken transcript");
});

test("a subagent's run reads the owner's session", async () => {
	const owner = join(root, "sub/S.jsonl"), middle = join(root, "sub/S/A.jsonl");
	const { task, order } = await run(
		{ [owner]: chain(user("заказ владельца")), [middle]: chain(user("поручение", { attribution: "agent" })) },
		join(root, "sub/S/A/B.jsonl"),
	);
	expect(task).toStartWith(`session: ${owner}\n`);
	expect(order).toContain("заказ владельца");
});

test("a manual order needs a session without owner words and is labelled as the author's", async () => {
	const orphan = join(root, "omp-task-x/B.jsonl");
	const transcripts = { [orphan]: chain(user("поручение автора", { attribution: "agent" })) };
	for (const file of [orphan, ""]) {
		const { task, order, path } = await run(transcripts, file, { order: "owner: сделай X" });
		expect(order).toBe("owner: сделай X");
		expect(task).toStartWith(`session: none\norder: ${path} (typed by the author, not the whole order)\n`);
		await expect(run(transcripts, file)).rejects.toThrow("pass `order`");
	}
});

test("two reviews of one session do not share the order file", async () => {
	const first = await run({}, "", { order: "owner: A" }), second = await run({}, "", { order: "owner: B" });
	expect(first.path).not.toBe(second.path);
});

test("a scope quoting agent() arrives as a file and still starts, on the model asked for", async () => {
	const file = join(root, "scope/S.jsonl");
	const { task, model } = await run(
		{ [file]: chain(user("x")) },
		file,
		{ scope: "local://gate-scope.md", model: "openai-codex/gpt-6.1-terra:medium" },
		{ "local://gate-scope.md": "проверь, что вызовов agent() нет" },
	);
	expect(task).toContain("\nscope: проверь, что вызовов agent() нет\n");
	expect(model).toBe("openai-codex/gpt-6.1-terra:medium");
});

const text = name => Bun.file(`${skillDir}/${name}`).text();

test("one skill: visible, takes the highreview triggers, and the second skill is gone", async () => {
	const front = Bun.YAML.parse((await text("SKILL.md")).split("---")[1]);
	expect([front.name, front.hide]).toEqual(["blindreview", undefined]);
	for (const part of ["blind review", "highreview", "high review", "bossy", "хай ревью", "высокое ревью", "finished work", "ничего не сломалось", "pre-implementation planning (lplan)"]) {
		expect(front.description).toContain(part);
	}
	expect(front.description).not.toContain("current work");
	expect(front.description).toStartWith("Use this skill when");
	expect(front.description.length).toBeLessThanOrEqual(1024);
	const files = new Bun.Glob("skills/{blindreview,rqw-gate}/**");
	expect((await Array.fromAsync(files.scan(dir))).sort()).toEqual([
		"skills/blindreview/SKILL.md",
		"skills/blindreview/gate.js",
		"skills/blindreview/reviewer.md",
	]);
	expect(await Bun.file(`${dir}/blindreview.md`).exists()).toBe(true);
});

test("the working rules stay: manifesto, part map, four blocker kinds, one batch and one delta, no settled", async () => {
	const rules = await text("reviewer.md");
	for (const part of [
		"no edits, memory tools, tests, builds, scripts, or app runs",
		"Narrow, head-on",
		"Zero overengineering and insurance",
		"Skip 5-15% cases silently",
		"Ready-made first",
		"redo step 2 on the real files",
		"split each file and `work:` item into independently removable parts",
		"ONLY if it fails without the part",
		"`repo-rule`",
		"`no requirement`",
		"`missing` / `wrong`",
		"`extra`",
		"`criteria`",
		"`broken`",
		"No third fact, no finding",
		"outside the diff",
		"a broken reference in live code or current docs",
		"marked-replaced history",
		"order no loss and no extra",
		"every disputed or non-obvious claim behind the verdict",
		"exact `file:line`",
		"git status --short --untracked-files=all",
		"`session: none` means the author typed it: not the whole order",
		'archive.messages(session, { kinds: ["assistant", "call", "result"], limit: 10000, silent: true })',
	]) expect(rules).toContain(part);
	const skillText = await text("SKILL.md");
	for (const part of [
		"before merge, push, install, or release",
		'const { gate } = await import("',
		"anthropic/claude-fable-5-2:medium",
		"with your own current model",
		"unless auditing already-delivered work",
		"still check each disputed claim (3.1)",
		"A session without `task`",
		"Not a verdict",
		"one batch, one delta check",
		"Never self-close a blocker as `settled`",
		"on the same `model`",
		"what was added beyond the order",
		"local://gate-scope.md",
	]) expect(skillText).toContain(part);
	expect(`${rules}${skillText}${await text("gate.js")}`).not.toMatch(/lost\.md|extra\.md|rqw-contract|## Owner words|## Claims|hydrogen/);
});

test("blindreview evals.json keeps its regression cases", async () => {
	const doc = await Bun.file(`${import.meta.dir}/evals.json`).json();
	expect(doc.skill_name).toBe("blindreview");
	expect(doc.evals.length).toBeGreaterThanOrEqual(5);
	expect(doc.evals.filter(item => item.should_trigger === true).length).toBeGreaterThanOrEqual(3);
	expect(doc.evals.filter(item => item.should_trigger === false).length).toBeGreaterThanOrEqual(2);
	expect(doc.evals.find(item => item.id === "trigger-near-miss-code-review")?.prompt).not.toContain("обычный");
	expect(doc.evals.some(item => item.id === "near-miss-lplan-pre-implementation" && !item.should_trigger)).toBe(true);
	const dispute = doc.evals.find(item => item.id === "subagent-session-and-code-verified-dispute");
	expect(dispute?.should_trigger).toBe(true);
	expect(dispute?.files).toContain("dev/tests/harness/rqw-skills/blindreview/fixtures/auth.js");
	expect(await Bun.file(`${import.meta.dir}/fixtures/auth.js`).exists()).toBe(true);
});
