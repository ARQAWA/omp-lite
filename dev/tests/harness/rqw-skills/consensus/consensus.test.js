import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, discuss, replace } from "../../../../../src/modules/rqw-skills/skills/consensus/consensus.js";

const skillDir = `${import.meta.dir}/../../../../../src/modules/rqw-skills/skills/consensus`;
const root = mkdtempSync(join(tmpdir(), "consensus-test-"));
const folders = [root];
afterAll(() => folders.forEach(dir => rmSync(dir, { recursive: true, force: true })));
afterEach(() => ["write", "tool", "print"].forEach(name => delete globalThis[name]));

const session = join(root, "S.jsonl");
const message = { role: "user", content: "сделай A", attribution: "user" };
writeFileSync(session, `${JSON.stringify({ id: "e0", parentId: null, timestamp: "T", type: "message", message })}\n`);

const own = "anthropic/claude-sonnet-5-6";
const opus = "anthropic/claude-opus-5-6:xhigh";
const astra = "openai-codex/gpt-6.3-astra:high";
const neon = "gemini-4-neon-xhigh";
const fields = { own, repo: "/repo", base: "abc", scope: "all", work: "git" };

// Fakes of the OMP eval globals around a real transcript and a real run folder.
function omp({ file = session, refused } = {}) {
	const seen = { agy: [], tasks: [], sent: {}, printed: [] };
	globalThis.print = text => seen.printed.push(text);
	globalThis.write = async (path, text) => { seen.sent[path] = text; };
	globalThis.tool = {
		bash: async ({ command }) => {
			if (command.includes("PI_SESSION_FILE")) return { text: `${file}\n` };
			seen.agy.push(command);
			return { text: "" };
		},
		task: async ({ tasks: [task] }) => {
			seen.tasks.push(task);
			if (task.model === refused) return { hasError: true, text: `Task ${task.name} failed preflight` };
			return { text: "", details: { progress: [{ id: `${task.name}-2` }] } };
		},
	};
	return seen;
}
async function run(models, options, extra) {
	const seen = omp(options);
	await check({ models, ...fields, ...extra });
	const folder = seen.printed.find(line => line.startsWith("run: ")).slice(5);
	folders.push(folder);
	return { ...seen, folder, read: name => readFileSync(join(folder, name), "utf8") };
}

test("all members get one identical task with the whole order, and two runs share no file", async () => {
	const { agy, tasks, folder, read, printed } = await run([opus, neon, astra]);
	const ask = `Read ${folder}/task.md to the end and do exactly what it says.`;
	expect(tasks.map(({ name, model, task }) => [name, model, task])).toEqual([["Member1", opus, ask], ["Member3", astra, ask]]);
	expect(agy.length).toBe(1);
	for (const part of ["cd '/repo'", `--model ${neon} `, `-p='${ask}'`, `'${folder}/Member2-1.md'`]) expect(agy[0]).toContain(part);
	expect(printed.slice(1)).toEqual([
		`Member1: ${opus}, answer in agent://Member1-2`,
		`Member2: ${neon}, answer in ${folder}/Member2-1.md`,
		`Member3: ${astra}, answer in agent://Member3-2`,
	]);
	expect(read("order.md")).toBe("=== owner, T\nсделай A");
	expect(read("task.md")).toStartWith(`session: ${session}\norder: ${folder}/order.md\nrepo: /repo\nbase: abc\nscope: all\nwork: git\n\n`);
	expect((await run([opus])).folder).not.toBe(folder);
});

test("the task carries the manifesto of the blind reviewer", async () => {
	const task = (await run([opus])).read("task.md");
	for (const part of ["Narrow, head-on", "Zero overengineering", "Skip 5-15% cases silently", "Ready-made first"]) expect(task).toContain(part);
	expect(task).not.toMatch(/\{\{|part map|R<n>/);
});

test("the council starts by the same script on its own task: the question, the plan, the manifesto", async () => {
	const { read } = await run([opus, neon], {}, { rules: `${skillDir}/../council/member.md`, question: "как лучше?", about: "/repo/PLAN.md" });
	const task = read("task.md");
	for (const part of ["question: как лучше?\nabout: /repo/PLAN.md\n", "Narrow, head-on", "Your own answer first", "not built yet"]) expect(task).toContain(part);
	expect(task).not.toMatch(/\{\{|rules: |finished work/);
});

test("agy cannot write: its file tools are denied and its shell stays in the sandbox", async () => {
	const { agy: [command] } = await run([neon]);
	expect(command).toContain(" --sandbox ");
	const settings = JSON.parse(command.match(/--settings '(.*?)'/)[1]);
	expect(settings.toolPermission).toBe("proceed-in-sandbox");
	expect(settings.permissions.deny).toEqual(["write_file(*)"]);
	expect(command).not.toMatch(/skip-permissions|always-proceed|--print-timeout/);
});

test("a refused model gives its place to the lead's own at the same level, the others start as named", async () => {
	const { tasks, printed } = await run([opus, astra], { refused: astra });
	expect(tasks.map(({ name, model }) => `${name} ${model}`).sort()).toEqual([`Member1 ${opus}`, `Member2 ${own}:high`, `Member2 ${astra}`]);
	expect(printed).toContain("Task Member2 failed preflight");
	expect(printed.at(-1)).toBe(`Member2: ${own}:high, answer in agent://Member2-2`);
});

test("the consensus round goes to the same members, and a failed one is replaced with the same question", async () => {
	const { folder, read } = await run([opus, neon]);
	writeFileSync(`${folder}/Member2-1.json`, JSON.stringify({ conversation_id: "c-1" }));
	const { agy, tasks, sent, printed } = omp();
	await discuss({ run: folder, list: `${folder}/round-2.md` });
	const { ask } = JSON.parse(read("state.json"));
	expect(ask).toContain(`${folder}/round-2.md`);
	expect(sent).toEqual({ "agent://Member1-2": ask });
	expect(agy.length).toBe(1);
	for (const part of [" --conversation c-1 ", `-p='${ask}'`, " --sandbox ", `'${folder}/Member2-2.md'`]) expect(agy[0]).toContain(part);
	expect(ask).not.toContain("'");
	await replace({ run: folder, name: "Member2" });
	expect(tasks.map(({ name, model, task }) => [name, model, task])).toEqual([["Member2", `${own}:xhigh`, ask]]);
	expect(printed.at(-1)).toBe(`Member2: ${own}:xhigh, answer in agent://Member2-2`);
});

test("without a saved session the lead types the order", async () => {
	const { read } = await run([opus], { file: "" }, { order: "owner: сделай X" });
	expect(read("order.md")).toBe("owner: сделай X");
	expect(read("task.md")).toStartWith("session: none\n");
});

test("the skill keeps its rules: no opinion of the lead, no authors, no voting, fixes only by order", async () => {
	const skill = await Bun.file(`${skillDir}/SKILL.md`).text();
	const front = Bun.YAML.parse(skill.split("---")[1]);
	expect([front.name, front.hide]).toEqual(["consensus", undefined]);
	for (const part of ["консенсус", "трибунал", "независимая проверка", "blindreview", "lplan"]) expect(front.description).toContain(part);
	for (const part of [
		"no summary, claims, or opinion of yours",
		"no deadline, silence is not a failure",
		"The owner approved this swap in advance",
		"Never write who or how many found it",
		"No voting",
		"Fix only when the owner's words order fixes",
	]) expect(skill).toContain(part);
	expect(skill.length).toBeLessThan(6000);
});
