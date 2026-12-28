import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildBlindCatalog, checkSkill, collectNeighbors, fitReport, runEvalSuite, stageEvalSkills } from "../../../../src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js";

const repoDir = join(import.meta.dir, "../../../..");
const root = mkdtempSync(join(tmpdir(), "skill-design-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const read = file => readFileSync(file, "utf8");
const put = (dir, files) => {
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, file)), { recursive: true });
		writeFileSync(join(dir, file), text);
	}
};
const commit = (dir, files) => {
	put(dir, files);
	for (const args of [["init", "-q"], ["add", "."], ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "c"]]) Bun.spawnSync(["git", "-C", dir, ...args]);
};
const md = (name, body, extra = "") => `---\nname: ${name}\ndescription: ${name} desc\n${extra}---\n${body}\n`;
const ndjson = rows => rows.map(row => JSON.stringify(row)).join("\n");
const text = value => ({ type: "text", text: value });
const toolCall = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const omp = (...messages) => ndjson(messages.map(message => ({ type: "message_end", message })));
const assistant = (...content) => ({ role: "assistant", content });

test("checkSkill catches a case without id, a missing input and a bad range, and skips other skills' references", () => {
	const dir = join(root, "check/demo");
	put(dir, {
		"SKILL.md": md("demo", "`references/a.md:1-2` `references/a.md:3-2` `skill://demo/references/gone.md` `skill://other/references/x.md` `../other/references/x.md` `dev/x/references/y.md`"),
		"references/a.md": "1\n2\n",
	});
	const item = { prompt: "p", expected_output: "o", should_trigger: true, files: [], assertions: ["a", "b"] };
	const evals = [{ ...item, files: ["no.txt"] }, { ...item, id: "two" }, { ...item, id: "miss", should_trigger: false }];
	expect(checkSkill(join(dir, "SKILL.md"), { skill_name: "demo", evals })).toEqual([
		"references/a.md:3-2: no such file or lines",
		"skill://demo/references/gone.md: no such file or lines",
		"eval undefined: kebab id, prompt, should_trigger, files, expected_output, 2-4 assertions",
		"eval undefined: no file no.txt",
	]);
	expect(checkSkill(join(dir, "SKILL.md"), { skill_name: "demo", evals: [{ ...item, id: "one" }, { ...item, id: "two" }] })).toContain("evals: at least 2 should_trigger and 1 near-miss");
});

test("a hidden skill has only cases that open it, and its workers read it at once, without a catalog", async () => {
	const path = join(root, "hidden/quiet/SKILL.md"), item = { prompt: "p", expected_output: "o", should_trigger: true, files: [], assertions: ["a", "b"] };
	put(root, { "hidden/quiet/SKILL.md": md("quiet", "body", "hide: true\n") });
	const spec = { skill_name: "quiet", evals: [{ ...item, id: "one" }, { ...item, id: "two" }] };
	const miss = { ...item, id: "miss", should_trigger: false };
	expect([checkSkill(path, spec), checkSkill(path, { ...spec, evals: [...spec.evals, miss] })]).toEqual([[], ["evals: at least 2 should_trigger, no near-miss for a hidden skill"]]);

	const which = spyOn(Bun, "which").mockImplementation(bin => bin === "omp" ? "/bin/omp" : null);
	const spawn = spyOn(Bun, "spawn").mockImplementation(({ cmd }) => {
		const skill = cmd.at(-1).match(/^Read (\S+cat\/quiet\/SKILL\.md) first/)?.[1];
		return { pid: 1, stdout: omp(assistant(text("done"), ...(skill ? [toolCall("1", "read", { path: skill })] : []))), stderr: "", exited: Promise.resolve(0) };
	});
	try {
		const { ok, report } = await runEvalSuite(spec, path, { homeSkillsDir: join(root, "none") });
		expect([ok, report.match(/^## .*/gm)]).toEqual([true, ["## one | TRIGGER none | opened", "## two | TRIGGER none | opened", "## baseline without_skill one | TRIGGER none | baseline"]]);
	} finally {
		[which, spawn].forEach(spy => spy.mockRestore());
	}
});

test("every run prints the size; growth past 7200 only warns, a file past 20000 fails", () => {
	const repo = join(root, "thin/repo");
	const sized = chars => md("demo", "x".repeat(chars - md("demo", "").length));
	commit(repo, { "grow/demo/SKILL.md": sized(8500), "small/demo/SKILL.md": sized(100), "fat/demo/SKILL.md": sized(21_000) });
	put(repo, { "grow/demo/SKILL.md": sized(8600), "small/demo/SKILL.md": sized(7000), "fat/demo/SKILL.md": sized(20_500) });
	const check = folder => {
		const run = Bun.spawnSync([process.execPath, join(repoDir, "src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js"), join(repo, folder, "demo/SKILL.md")]);
		return [run.exitCode, run.stdout.toString().trim()];
	};
	expect(check("grow")).toEqual([0, "check: ok\nsplit: 8500 -> 8600"]);
	expect(check("small")).toEqual([0, "check: ok\nsize: 100 -> 7000"]);
	expect(check("fat")).toEqual([1, expect.stringContaining("now 20500")]);
});

test("neighbors come from sibling folders, evals stay hidden and skill:// links point into the copies", () => {
	const repo = join(root, "stage/repo"), home = join(root, "stage/home"), stage = join(root, "stage/out");
	const skill = (body, gate) => ({
		".ai/skills/demo/SKILL.md": md("demo", `${body} skill://demo/references/r.md skill://gate/SKILL.md skill://new-gate/SKILL.md`),
		".ai/skills/demo/references/r.md": body,
		".ai/skills/demo/evals/evals.json": "answers",
		".ai/skills/demo/evals.json": "answers",
		".ai/skills/gate/SKILL.md": md("gate", gate, "hide: true\n"),
	});
	commit(repo, { ...skill("OLD", "OLD_GATE"), ".ai/skills/n1/SKILL.md": md("n1", "N1"), ".ai/skills/n2/SKILL.md": md("n2", "N2") });
	put(repo, { ...skill("NEW", "NEW_GATE"), ".ai/skills/new-gate/SKILL.md": md("new-gate", "UNCOMMITTED", "hide: true\n") });
	put(home, { "demo/SKILL.md": md("demo", "STALE"), "h1/SKILL.md": md("h1", "H1"), "h-hidden/SKILL.md": md("h-hidden", "H", "hide: true\n") });
	const target = join(repo, ".ai/skills/demo/SKILL.md");
	// Four repo neighbors, two visible: hidden ones must not count against the home skills.
	expect(collectNeighbors(target, "demo", home).map(x => x.name).sort()).toEqual(["gate", "h1", "n1", "n2", "new-gate"]);

	const { targetEntry, neighbors, oldSkillPath } = stageEvalSkills(repo, target, stage, home);
	const inNew = read(targetEntry.path), inOld = read(oldSkillPath);
	expect(inNew).toContain(`NEW ${join(stage, "cat/demo")}/references/r.md ${join(stage, "cat/gate")}/SKILL.md ${join(stage, "cat/new-gate")}/SKILL.md`);
	expect(inOld).toContain(`OLD ${join(stage, "old/demo")}/references/r.md ${join(stage, "old/gate")}/SKILL.md ${join(stage, "cat/new-gate")}/SKILL.md`);
	expect([read(join(stage, "cat/gate/SKILL.md")), read(join(stage, "old/gate/SKILL.md"))].map(body => body.match(/(NEW|OLD)_GATE/)[0])).toEqual(["NEW_GATE", "OLD_GATE"]);
	expect(["cat/demo/evals", "old/demo/evals", "cat/demo/evals.json", "old/demo/evals.json"].some(path => existsSync(join(stage, path)))).toBe(false);
	expect(buildBlindCatalog(targetEntry, neighbors, () => 0).some(x => x.hide)).toBe(false);
});

test("a batch with no provider moves to the next model; every case gets its verdict, and the report keeps replies, tool errors and file changes", async () => {
	const repo = join(root, "suite/repo");
	commit(repo, { "skills/demo/SKILL.md": md("demo", "body"), "in/data.txt": "before\n" });
	const item = (id, extra) => ({ id, prompt: id, should_trigger: true, files: [], expected_output: "o", assertions: ["a", "b"], ...extra });
	const spec = { skill_name: "demo", evals: [item("stops"), item("works", { files: ["in/data.txt"] }), item("miss", { should_trigger: false }), item("grabs", { should_trigger: false }), item("edits", { should_trigger: false }), item("early"), item("other"), item("down")] };
	const boxes = [];
	const reply = (cwd, prompt) => {
		const is = id => prompt.includes(`request:\n${id}`), open = () => toolCall("1", "read", { path: prompt.match(/path: (\S+demo\/SKILL\.md)/)[1] });
		if (is("edits")) put(cwd, { "extra.txt": "x" });
		if (is("early")) return omp(assistant(open()), assistant(text("TRIGGER: demo")));
		if (is("other")) return omp(assistant(text("TRIGGER: NONE"), open()));
		if (prompt.includes("Stop immediately")) return omp(assistant(text(prompt.includes("request:\ngrabs") ? "TRIGGER: demo" : "TRIGGER: NONE")));
		if (!prompt.includes("request:\nworks") || !prompt.startsWith("Available")) return omp(assistant(text("TRIGGER: demo")));
		put(cwd, { "in/data.txt": "after\n", "out.json": "{" });
		return omp(
			assistant(text("TRIGGER: demo"), open(), toolCall("2", "bash", { command: "false" })),
			{ role: "toolResult", toolCallId: "2", isError: true, content: [text("exit 1")] },
			assistant(text("x".repeat(900) + "END")),
		);
	};
	const which = spyOn(Bun, "which").mockImplementation(bin => bin === "omp" ? "/bin/omp" : null);
	const spawn = spyOn(Bun, "spawn").mockImplementation(({ cmd, cwd }) => {
		boxes.push(cwd);
		// One case without an answer does not send the whole batch to the next model.
		const down = cmd.includes("anthropic/claude-sonnet-5-6:medium") || cmd.at(-1).includes("request:\ndown");
		return { pid: 1, stdout: down ? "" : reply(cwd, cmd.at(-1)), stderr: down ? "No API key found for anthropic." : "", exited: Promise.resolve(down ? 1 : 0) };
	});
	try {
		const { ok, report } = await runEvalSuite(spec, join(repo, "skills/demo/SKILL.md"), { homeSkillsDir: join(root, "none") });
		expect(ok).toBe(false);
		expect(spawn).toHaveBeenCalledTimes(18);
		expect(report.split("\n")[0]).toBe("worker: omp openai-codex/gpt-6.1-terra:medium");
		expect(report.match(/^## .*/gm)).toEqual([
			"## stops | TRIGGER demo | FAIL",
			"## works | TRIGGER demo | trigger ok",
			"## miss | TRIGGER NONE | PASS",
			"## grabs | TRIGGER demo | FAIL",
			"## edits | TRIGGER NONE | FAIL",
			"## early | TRIGGER demo | FAIL",
			"## other | TRIGGER NONE | FAIL",
			"## down | TRIGGER none | ERROR",
			"## baseline old_skill works | TRIGGER demo | baseline",
		]);
		for (const part of ['- read {"path":"/cat/demo/SKILL.md"}', "-> ERROR exit 1", "unparsable out.json", "A2. b", "x".repeat(900) + "END", "-before\n+after"]) expect(report).toContain(part);
		expect(report).not.toContain(tmpdir());
		expect(boxes.some(dir => existsSync(dir))).toBe(false);
	} finally {
		[which, spawn].forEach(spy => spy.mockRestore());
	}
});

test("evals use the ordered queue unless the project pins a single model", async () => {
	const path = join(root, "queue/quiet/SKILL.md");
	put(root, { "queue/quiet/SKILL.md": md("quiet", "body", "hide: true\n") });
	const spec = { evals: [{ id: "a", prompt: "p", should_trigger: true, files: [], assertions: [] }] };
	const calls = [], custom = "anthropic/claude-opus-5-6";
	const run = model => runEvalSuite(spec, path, { model, homeSkillsDir: join(root, "none") });
	const real = Bun.spawnSync;
	const sync = spyOn(Bun, "spawnSync").mockImplementation((cmd, options) => {
		if (cmd[0] === "agy") return { exitCode: 0 };
		if (cmd[0] === "omp") return { exitCode: 0, stdout: JSON.stringify({ models: [{ selector: custom }] }) };
		return real(cmd, options);
	});
	const which = spyOn(Bun, "which").mockImplementation(bin => `/bin/${bin}`);
	const spawn = spyOn(Bun, "spawn").mockImplementation(({ cmd }) => {
		expect(cmd.join(" ")).not.toMatch(/--(sandbox|gemini_dir|dangerously-skip-permissions|no-skills|no-rules|no-context-files)\b/);
		calls.push(cmd[cmd.indexOf("--model") + 1]);
		return { pid: 1, stdout: "", stderr: "quota", exited: Promise.resolve(1) };
	});
	try {
		await run();
		expect([...new Set(calls)]).toEqual(["gemini-helium-medium", "anthropic/claude-sonnet-5-6:medium", "openai-codex/gpt-6.1-terra:medium", "opencode-go/deepseek-v4.1-flash:high"]);
		calls.length = 0;
		await run(`${custom}:high`);
		expect([...new Set(calls)]).toEqual([`${custom}:high`]);
		await expect(run("anthropic/claude-opus")).rejects.toThrow();
	} finally {
		[sync, which, spawn].forEach(spy => spy.mockRestore());
	}
});

test("a report over the bash output limit keeps every case and saves the full text", () => {
	const short = ["## a", "## b"];
	expect(fitReport("worker", short)).toBe("worker\n\n## a\n\n## b");
	const long = ["a", "b", "c"].map(id => `## ${id}\n${"ы".repeat(20_000)}\nend ${id}`);
	const report = fitReport("worker", long);
	const file = report.match(/full report: (.*)/)[1];
	expect(Buffer.byteLength(report)).toBeLessThan(51_200);
	for (const id of ["a", "b", "c"]) expect([report.includes(`## ${id}`), report.includes(`end ${id}`)]).toEqual([true, true]);
	expect(read(file)).toBe(["worker", ...long].join("\n\n"));
	rmSync(file);
});
