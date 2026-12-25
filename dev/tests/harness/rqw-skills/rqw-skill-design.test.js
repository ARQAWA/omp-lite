import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildBlindCatalog, checkSkill, collectNeighbors, fitReport, parseTraceEvents, RUNNERS, runEvalSuite, runWorker, selectBaselineCases, stageEvalSkills, verdict } from "../../../../src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js";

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

test.each([
	["src/modules/rqw-skills/skills/rqw-skill-design", "dev/tests/harness/rqw-skills/evals.json"],
	["src/modules/rqw-skills/skills/inline-procedure", "dev/tests/harness/rqw-skills/inline-procedure/evals.json"],
	["src/modules/rqw-skills/skills/lplan", "dev/tests/harness/rqw-skills/lplan/evals.json"],
	["src/modules/rqw-skills/skills/tribunal", "dev/tests/harness/rqw-skills/tribunal/evals.json"],
	["src/modules/rqw-skills/skills/council", "dev/tests/harness/rqw-skills/council/evals.json"],
	["src/modules/rqw-skills/skills/continue", "dev/tests/harness/rqw-skills/continue/evals.json"],
	["src/modules/rqw-skills/skills/dev-manifest", "dev/tests/harness/rqw-skills/dev-manifest/evals.json"],
	["src/modules/rqw-skills/skills/test-principles", "dev/tests/harness/rqw-skills/test-principles/evals.json"],
	["dev/agents/omp-upgrade", "dev/agents/omp-upgrade/evals/evals.json"],
])("%s passes the script's check", (skill, evals) => {
	expect(checkSkill(join(repoDir, skill, "SKILL.md"), evals && JSON.parse(read(join(repoDir, evals))))).toEqual([]);
});

test("one list of cheap eval models, named in the same order by SKILL.md", () => {
	expect(RUNNERS.map(runner => `${runner.bin} ${runner.model}`)).toEqual([
		"omp anthropic/claude-sonnet-5-6:medium",
		"omp openai-codex/gpt-6.1-terra:medium",
		"agy gemini-helium-medium",
		"omp opencode-go/deepseek-v4.1-flash:medium",
	]);
	const skill = read(join(repoDir, "src/modules/rqw-skills/skills/rqw-skill-design/SKILL.md"));
	const named = RUNNERS.map(runner => skill.indexOf(`\`${runner.model}\``));
	expect(named.every((at, i) => at > (named[i - 1] ?? -1))).toBe(true);
});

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

test("every run prints the size, past 7200 growth or a new skill only warns, and a wrong --old is an error", () => {
	const repo = join(root, "thin/repo"), outside = join(root, "thin/outside/demo/SKILL.md");
	const sized = chars => md("demo", "x".repeat(chars - md("demo", "").length));
	commit(repo, { "grow/demo/SKILL.md": sized(8500), "small/demo/SKILL.md": sized(100), "fat/demo/SKILL.md": sized(21_000), "was/demo/SKILL.md": sized(8500) });
	put(repo, { "grow/demo/SKILL.md": sized(8600), "small/demo/SKILL.md": sized(7000), "fat/demo/SKILL.md": sized(20_500), "now/demo/SKILL.md": sized(8600) });
	put(root, { "thin/outside/demo/SKILL.md": sized(8600) });
	const check = (path, ...args) => {
		const run = Bun.spawnSync([process.execPath, join(repoDir, "src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js"), path, ...args]);
		return [run.exitCode, (run.stdout.toString() + run.stderr.toString()).trim()];
	};
	const skill = folder => join(repo, folder, "demo/SKILL.md");
	const split = [0, "check: ok\nsplit: 8500 -> 8600"];
	expect([check(skill("grow")), check(skill("now"), "--old=HEAD:was/demo")]).toEqual([split, split]);
	expect(check(skill("small"))).toEqual([0, "check: ok\nsize: 100 -> 7000"]);
	expect(check(skill("fat"))).toEqual([1, expect.stringContaining("size: up to 500 lines and 20000 chars, now 20500")]);
	expect(check(outside)).toEqual([0, "check: ok\nsplit: новый скилл, 8600"]);
	put(root, { "thin/outside/demo/SKILL.md": sized(100) });
	expect(check(outside)).toEqual([0, "check: ok\nстарой версии нет, size: 100"]);
	expect(check(skill("grow"), "--old=HEAD:gone")).toEqual([1, expect.stringContaining("no skill at --old=HEAD:gone")]);
	put(root, { "thin/outside/demo/SKILL.md": sized(20_001) });
	expect(check(outside)).toEqual([1, expect.stringContaining("size: up to 500 lines and 20000 chars, now 20001")]);
});

test("a right trigger is not a pass without reading the skill, and a near-miss must stay idle", () => {
	const res = (trigger, path) => ({ trigger, tools: path ? [{ name: "read", params: { path } }] : [], readBeforeTrigger: false });
	const hit = { should_trigger: true }, miss = { should_trigger: false };
	expect([
		verdict(hit, res("demo"), "demo", ""),
		verdict(hit, res("demo", "/t/cat/demo/SKILL.md:1-9"), "demo", ""),
		verdict(hit, res("demo", "C:\\t\\cat\\demo\\SKILL.md"), "demo", ""),
		verdict(miss, res("NONE"), "demo", ""),
		verdict(miss, res("NONE", "x"), "demo", ""),
		verdict(miss, res("NONE"), "demo", "+edit"),
		verdict(miss, res("demo"), "demo", ""),
		verdict(hit, res(null, "/t/cat/demo/SKILL.md"), "demo", "", true),
		verdict(hit, res(null), "demo", "", true),
	]).toEqual(["FAIL", "trigger ok", "trigger ok", "PASS", "FAIL", "FAIL", "FAIL", "opened", "FAIL"]);
});

test("traces keep tool errors, read TRIGGER through markdown and forget a retried request", () => {
	for (const line of ["**TRIGGER: demo**", "`TRIGGER: demo`", "TRIGGER: `demo`."]) expect(parseTraceEvents(omp(assistant(text(line))), "omp").trigger).toBe("demo");
	const trace = parseTraceEvents(omp(
		{ role: "assistant", content: [], stopReason: "error", errorMessage: "529 overloaded" },
		assistant(text("TRIGGER: demo"), toolCall("1", "read", { path: "x" })),
		{ role: "toolResult", toolCallId: "1", isError: true, content: [text("no such\nfile")] },
	), "omp");
	expect([trace.status, trace.error, trace.tools[0].error]).toEqual(["SUCCESS", "", "no such file"]);
	const step = fields => ({ event: "step_update", step_update: fields });
	const tool = (state, extra) => step({ step_type: "tool", state, step_index: 3, tool_name: "read_file", tool_info: { parameters: { Path: "/tmp/cat/demo/SKILL.md" }, ...extra } });
	const agy = parseTraceEvents(ndjson([
		step({ step_type: "agent_response", text_delta: "TRIGGER: de" }),
		step({ step_type: "agent_response", text_delta: "mo" }),
		tool("ACTIVE"),
		tool("ERROR", { error: { message: "file does not exist" } }),
		step({ step_type: "agent_response", text_delta: "done" }),
		{ event: "result", result: { status: "SUCCESS", response: "ok" } },
	]), "agy");
	expect([agy.trigger, agy.fullText, agy.readBeforeTrigger, agy.tools[0].error]).toEqual(["demo", "TRIGGER: demo\ndone", false, "file does not exist"]);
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

test("the old skill comes from a ref, a moved folder or a saved file, and a wrong --old is an error", () => {
	const repo = join(root, "old/repo"), saved = join(root, "old/saved.md");
	commit(repo, { "was/demo/SKILL.md": md("demo", "FIRST") });
	rmSync(join(repo, "was"), { recursive: true });
	commit(repo, { "skills/demo/SKILL.md": md("demo", "SECOND") });
	put(repo, { "skills/demo/SKILL.md": md("demo", "THIRD") });
	put(root, { "old/saved.md": md("demo", "SAVED"), "old/copy/SKILL.md": md("demo", "COPIED"), "old/copy/evals.json": "answers" });
	const target = join(repo, "skills/demo/SKILL.md");
	const old = (from, stage) => read(stageEvalSkills(repo, target, join(root, "old", stage), join(root, "none"), from).oldSkillPath).match(/[A-Z]{3,}/)[0];
	put(repo, { "skills/demo/added.md": "new file" });
	expect([old(undefined, "a"), old("HEAD~1:was/demo", "b"), old(saved, "c"), old(join(root, "old/copy"), "e")]).toEqual(["SECOND", "FIRST", "SAVED", "COPIED"]);
	// A saved folder is the old skill as it was: nothing of the new one is mixed in.
	expect(["added.md", "evals.json"].some(file => existsSync(join(root, "old/e/old/demo", file)))).toBe(false);
	expect(() => old("HEAD~1", "d")).toThrow("no skill at --old=HEAD~1");
	// A folder committed without `SKILL.md` holds no old skill.
	commit(repo, { "skills/fresh/README.md": "notes" });
	put(repo, { "skills/fresh/SKILL.md": md("fresh", "body") });
	expect(stageEvalSkills(repo, join(repo, "skills/fresh/SKILL.md"), join(root, "old/f"), join(root, "none")).oldSkillPath).toBeNull();
});

test("the baseline is the first positive case with files, a named one or all positive ones", () => {
	const evals = [{ id: "a", should_trigger: true, files: [] }, { id: "b", should_trigger: true, files: ["x"] }, { id: "c", should_trigger: false, files: [] }];
	expect([undefined, "a", "all"].map(choice => selectBaselineCases(evals, choice).map(item => item.id))).toEqual([["b"], ["a"], ["a", "b"]]);
	expect(() => selectBaselineCases(evals, "c")).toThrow("no positive eval case c");
});

test("workers run without deadlines and BUN_BE_BUN, with a 3 minute ticker", async () => {
	let tid = 0;
	const spawn = spyOn(Bun, "spawn").mockImplementation(() => ({ pid: 101, stdout: "", stderr: "", exited: Promise.resolve(0) }));
	const set = spyOn(globalThis, "setInterval").mockImplementation(() => ++tid);
	const clear = spyOn(globalThis, "clearInterval").mockImplementation(() => {});
	const err = spyOn(console, "error").mockImplementation(() => {});
	process.env.BUN_BE_BUN = "1";
	try {
		for (const runner of RUNNERS.slice(1, 3)) {
			const result = runWorker(runner, "p", "/tmp/box/work", `c-${runner.bin}`);
			set.mock.calls.at(-1)[0]();
			await result;
		}
		const options = spawn.mock.calls.map(([o]) => o);
		expect(options.map(o => o.cmd[0])).toEqual(["omp", "agy"]);
		expect(options[0].cmd).toContain("openai-codex/gpt-6.1-terra:medium");
		expect(options[1].cmd).not.toContain("--print-timeout");
		expect(options[1].cmd).toContain(`--gemini_dir=${join("/tmp/box", "gemini")}`);
		expect(options.every(o => !("timeout" in o) && o.env.BUN_BE_BUN === undefined)).toBe(true);
		expect(set.mock.calls.map(c => c[1])).toEqual([180_000, 180_000]);
		expect(err.mock.calls.flat()).toEqual(["[skill-eval] running case=c-omp pid=101", "[skill-eval] running case=c-agy pid=101"]);
		expect(clear.mock.calls.flat()).toEqual([1, 2]);
	} finally {
		delete process.env.BUN_BE_BUN;
		[spawn, set, clear, err].forEach(spy => spy.mockRestore());
	}
});

test("a batch with no provider moves to the next model; the report keeps full replies, tool errors and file changes", async () => {
	const repo = join(root, "suite/repo");
	commit(repo, { "skills/demo/SKILL.md": md("demo", "body"), "in/data.txt": "before\n" });
	const item = (id, extra) => ({ id, prompt: id, should_trigger: true, files: [], expected_output: "o", assertions: ["a", "b"], ...extra });
	const spec = { skill_name: "demo", evals: [item("works", { files: ["in/data.txt"] }), item("stops"), item("miss", { should_trigger: false })] };
	const boxes = [];
	const reply = (cwd, prompt) => {
		if (prompt.includes("Stop immediately")) return omp(assistant(text("TRIGGER: NONE")));
		if (!prompt.includes("request:\nworks") || !prompt.startsWith("Available")) return omp(assistant(text("TRIGGER: demo")));
		put(cwd, { "in/data.txt": "after\n", "out.json": "{" });
		const skill = prompt.match(/path: (\S+demo\/SKILL\.md)/)[1];
		return omp(
			assistant(text("TRIGGER: demo"), toolCall("1", "read", { path: skill }), toolCall("2", "bash", { command: "false" })),
			{ role: "toolResult", toolCallId: "2", isError: true, content: [text("exit 1")] },
			assistant(text("x".repeat(900) + "END")),
		);
	};
	const which = spyOn(Bun, "which").mockImplementation(bin => bin === "omp" ? "/bin/omp" : null);
	const spawn = spyOn(Bun, "spawn").mockImplementation(({ cmd, cwd }) => {
		boxes.push(cwd);
		const down = cmd.includes("anthropic/claude-sonnet-5-6:medium");
		return { pid: 1, stdout: down ? "" : reply(cwd, cmd.at(-1)), stderr: down ? "No API key found for anthropic." : "", exited: Promise.resolve(down ? 1 : 0) };
	});
	try {
		const { ok, report } = await runEvalSuite(spec, join(repo, "skills/demo/SKILL.md"), { homeSkillsDir: join(root, "none") });
		expect(ok).toBe(false);
		expect(spawn).toHaveBeenCalledTimes(8);
		expect(report.split("\n")[0]).toBe("worker: omp openai-codex/gpt-6.1-terra:medium");
		expect(report.match(/^## .*/gm)).toEqual([
			"## works | TRIGGER demo | trigger ok",
			"## stops | TRIGGER demo | FAIL",
			"## miss | TRIGGER NONE | PASS",
			"## baseline old_skill works | TRIGGER demo | baseline",
		]);
		for (const part of ['- read {"path":"/cat/demo/SKILL.md"}', "-> ERROR exit 1", "unparsable out.json", "A2. b", "x".repeat(900) + "END", "-before\n+after"]) expect(report).toContain(part);
		expect(report).not.toContain(tmpdir());
		expect(boxes.some(dir => existsSync(dir))).toBe(false);
	} finally {
		[which, spawn].forEach(spy => spy.mockRestore());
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
