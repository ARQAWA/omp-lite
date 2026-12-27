import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../../../../src/modules/rqw-base-tools/index.js";
import texts from "../../../../src/modules/rqw-base-tools/rqw-base-tools.texts.json";
import pin from "../../../../src/modules/rqw-windows-pack/vscode/runtime.json";

const engine = (paths = [], calls = []) => ({
	calls,
	glob: async options => (calls.push(options), { matches: paths.map(path => ({ path })) }),
	grep: async () => ({ matches: [] }),
});
// One fake of OMP: the engine, its version and the module that decides whose file it is.
function setup(natives = engine(), cwd = "/repo", VERSION = "19.8.14") {
	const handlers = {}, tools = [], seen = [];
	const field = () => ({ optional: field, nullable: field, int: field, min: field, max: field, positive: field });
	plugin(
		{ zod: { string: field, boolean: field, number: field, enum: field, union: field, object: field }, pi: { VERSION }, logger: { warn() {} }, on: (name, fn) => (handlers[name] = fn), registerTool: tool => tools.push(tool) },
		async name => name.endsWith("pi-natives") ? { FileType: { File: 1 }, ...natives }
			: name.endsWith("tools/output-meta-format") ? { stripOutputNotice: text => text }
			: name.endsWith("payload-scope") ? natives.requireOnePlace ? { requireOnePlace: natives.requireOnePlace } : Promise.reject(new Error("no such module"))
			: { untilAborted: (_signal, promise) => promise },
	);
	const ctx = { cwd, agent: { kind: "main" }, ui: { notify: message => seen.push(message) } };
	return { handlers, tools, seen, ctx };
}
const tmp = async run => {
	const dir = realpathSync(await mkdtemp(join(tmpdir(), "rqw-base-tools-")));
	try { await run(dir); } finally { await rm(dir, { recursive: true }); }
};

// ---- texts and guards ----

test("our tool texts reach the model in every request form, and the rest of the request stays", () => {
	const schema = { type: "object", properties: { any: {} } }, messages = [{ role: "user", content: "hi" }];
	const list = () => [
		{ name: "bash", description: "Native intro.\nPersistent bash, live tail." }, { name: "write", description: "Native write." }, { name: "edit", description: "Native sloppy edit." },
		{ name: "wait", description: `Head.\n${texts.tools.wait.edits[0][0]}\nTail.` }, { name: "eval", description: "One cell per call.\nCells share one kernel." },
	];
	const own = [`${texts.tools.bash.start}Persistent bash, live tail.`, texts.tools.write.start, "Native sloppy edit.", `Head.\n${texts.tools.wait.edits[0][1]}\nTail.`];
	const evalText = `One cell per call.\n${texts.tools.eval.add}\nCells share one kernel.`;
	const flat = list().map(entry => ({ ...entry, name: `_${entry.name}`, input_schema: schema }));
	const nested = list().map(entry => ({ ...entry, parameters: schema }));
	for (const [tools, body, want] of [
		[flat, { messages, tools: flat }, [...own, evalText]],
		[nested, { messages, tools: nested.map(entry => ({ type: "function", function: entry })) }, [...own, evalText]],
	]) {
		const { handlers } = setup(), rest = () => JSON.stringify(body, (key, value) => key === "description" ? undefined : value), before = rest();
		expect(handlers.before_provider_request({ payload: body })).toBe(body);
		expect(tools.map(entry => entry.description)).toEqual(want);
		expect(rest()).toBe(before);
	}
});

test("task: our delegation order stands in the description once, the stock push to scout goes", () => {
	const description = "Spawn `tasks[]` concurrently.\n\n# Inputs\n- `agent`: most specific, inside each `tasks[]` item, NEVER at the top level.\n  - Read-only research MUST use `scout` only when files unknown.\n- `context`: shared (`# Goal`, `# Contract` interfaces); NEVER repeat per task.\n  - Prefer one agent.";
	// Only this form has the `wake` field.
	const flat = { name: "_task", description, input_schema: { properties: { wake: {} } } };
	const nested = { type: "function", function: { name: "task", description } };
	const other = { name: "read", description };
	for (let turn = 0; turn < 3; turn++) setup().handlers.before_provider_request({ payload: { tools: [flat, nested, other] } });
	for (const text of [flat.description, nested.function.description]) {
		expect(text.split("raise sub-agents yourself")).toHaveLength(2);
		expect(text).not.toContain("MUST use `scout`");
		expect(text).toEndWith("\n  - Prefer one agent.");
	}
	expect([flat, nested.function].map(tool => tool.description.split("- `wake`: set").length - 1)).toEqual([1, 0]);
	expect(other.description).toBe(description);
});

test("eval: a direct start of a hidden subagent is blocked, the word in a text and other code run", async () => {
	const { handlers, ctx } = setup(), call = (code, toolName = "_eval") => handlers.tool_call({ toolName, input: { code } }, ctx);
	for (const code of ['await agent("read")', "workpool ()", 'Promise.all([p, agent("b")])', 'print(`${await agent("x")}`)', "// don't\nawait agent(1)", 'const agent = await agent("x")']) expect(await call(code)).toMatchObject({ block: true });
	for (const code of ["print(2 + 2)", 'print("await agent(x)")', "const plan = `rules:\nagent(1) is banned`;", "// agent(1) is banned", "hub.agent(1)", "const agent = x => x; print(agent(1))", "print(n, agent(x), 1)"]) expect(await call(code)).toBeUndefined();
	expect(await call('await agent("read")', "read")).toBeUndefined();
});

test("a main session on another OMP starts with one warning; on the tested one, which on Windows is the one of the VSIX, and in a subagent there is none", () => {
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	try {
		for (const [version, os, kind, warnings] of [["1.0.0", "darwin", "main", 1], ["19.8.14", "darwin", "main", 0], ["1.0.0", "win32", "main", 1], [pin.version, "win32", "main", 0], ["1.0.0", "darwin", "sub", 0]]) {
			Object.defineProperty(process, "platform", { ...platform, value: os });
			const { handlers, ctx, seen } = setup(undefined, undefined, version);
			handlers.session_start({}, { ...ctx, agent: { kind } });
			expect(seen).toHaveLength(warnings);
		}
	} finally {
		Object.defineProperty(process, "platform", platform);
	}
});

// ---- whole-file mark ----

const whole = more => ({ totalLines: 2, fileSize: 8, displayContent: { lineNumbers: [1, 2] }, meta: { source: { type: "path" } }, ...more });
const read = (details, more) => ({ toolName: "read", toolCallId: "r", isError: false, content: [{ type: "text", text: "one\ntwo" }], details, ...more });

test("a read that shows every line ends with the whole-file mark, once", () => {
	const { handlers } = setup(), event = read(whole());
	expect(handlers.tool_result(event)).toEqual({ content: [{ type: "text", text: "one\ntwo\n[whole file: 2 lines]" }] });
	expect(handlers.tool_result(event)).toBeUndefined();
	const empty = read(whole({ totalLines: 1, fileSize: 0, displayContent: { lineNumbers: [1] } }), { content: [{ type: "text", text: "" }] });
	expect(handlers.tool_result(empty).content[0].text).toBe("[whole file: 0 lines]");
});

test("a part, a summary and a non-file get no mark", () => {
	const { handlers } = setup();
	const events = [
		read(whole({ displayContent: { lineNumbers: [2] } })), read(whole({ displayContent: { lineNumbers: [1] } })), read(whole({ displayContent: { lineNumbers: [1, null] } })),
		read(whole({ truncation: { truncated: true } })), read(whole({ meta: { limits: { columnTruncated: {} } } })), read(whole({ summary: {} })), read(whole({ spotlight: {} })),
		read(whole({ meta: { truncation: {} } })), read(whole({ meta: { source: { type: "url" } } })), read(whole({ meta: { source: { type: "internal" } } })), read(whole(), { input: { path: "a.json?q=.a:raw" } }), read(whole({ isDirectory: true })), read(whole({ totalLines: undefined })), read(undefined),
		read(whole(), { isError: true }), read(whole(), { content: [{ type: "image" }, { type: "text", text: "x" }] }), read(whole(), { toolName: "grep" }),
	];
	for (const event of events) expect(handlers.tool_result(event)).toBeUndefined();
});

// ---- Cursor-style wrappers ----

test("grep shows numbered matches with context, pages by head_limit and offset, has count and file modes, and hands native addresses over", () => tmp(async dir => {
	const full = join(dir, "hot.txt"), calls = [];
	await writeFile(full, "");
	const matches = Array.from({ length: 80 }, (_, i) => ({ path: full, lineNumber: i + 2, line: `hit ${i + 1}` }));
	matches[0].contextBefore = [{ lineNumber: 1, line: "intro" }];
	const natives = { ...engine(), grep: async opts => {
		calls.push(opts);
		if (opts.mode === "count") return { matches: [{ path: full, matchCount: 80 }] };
		if (opts.mode === "filesWithMatches") return { matches: [{ path: full }] };
		return { matches, literalFallback: opts.pattern === "(" ? "unclosed group" : undefined };
	} };
	const { tools, ctx } = setup(natives, dir), grep = tools.find(t => t.name === "grep");
	const run = async args => (await grep.execute("x", args, undefined, undefined, ctx)).content[0].text;
	const first = await run({ path: "hot.txt", pattern: "hit", head_limit: 60, "-C": 1, "-i": true, type: "txt", glob: "*.txt" });
	expect(first).toContain("[hot.txt]\n  1-intro\n  2:hit 1\n");
	expect(first).toContain("\n  61:hit 60\n  62-hit 61\n[Showing 60 ");
	expect(first).toContain("Use offset=60 ");
	expect(calls[0]).toMatchObject({ pattern: "hit", contextBefore: 1, contextAfter: 1, ignoreCase: true, type: "txt", glob: "*.txt", hidden: true, gitignore: true, maxCount: 2500 });
	const second = await run({ path: "hot.txt", pattern: "hit", offset: 60, head_limit: 10, "-A": 1 });
	expect(second).toContain("[hot.txt]\n  62:hit 61\n");
	expect(second).toContain("\n  71:hit 70\n  72-hit 71\n[");
	expect(calls[1]).toMatchObject({ contextBefore: 0, contextAfter: 1, maxCount: 2560 });
	expect(second).toContain("Use offset=70 ");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "count" })).toContain("\nhot.txt:80\n");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "files_with_matches", multiline: true, gitignore: false })).toContain("\nhot.txt\n");
	expect(calls[3]).toMatchObject({ pattern: "(?s)hit", multiline: true, gitignore: false });
	expect(await run({ path: "hot.txt", pattern: "(" })).toContain("[Invalid regex (unclosed group); searched as literal text]");
	ctx.invokeTool = async args => ({ content: [{ type: "text", text: JSON.stringify(args) }] });
	expect(await run({ path: "skill://test:1-2", pattern: "x", case: false })).toBe('{"path":"skill://test:1-2","pattern":"x","case":false}');
	expect(await run({ path: "hot.txt", pattern: "x", skip: 1 })).toBe('{"path":"hot.txt","pattern":"x","skip":1}');
	expect(await run({ path: "a.txt;b.txt", pattern: "x" })).toBe('{"path":"a.txt;b.txt","pattern":"x"}');
	// Parameters the native grep lacks are left out and named.
	const mixed = (await grep.execute("x", { path: "a.txt;b.txt", pattern: "x", "-i": true, head_limit: 2, output_mode: "count", "-C": 0 }, undefined, undefined, ctx)).content.map(block => block.text);
	expect(JSON.parse(mixed[0])).toMatchObject({ path: "a.txt;b.txt", pattern: "x", case: false });
	expect(mixed[1]).toBe("[Native grep ran without output_mode, -C, head_limit.]");
}));

test("glob lists the newest files first, at most 500, counts all of them, and hands native addresses over", () => tmp(async dir => {
	const natives = engine(Array.from({ length: 600 }, (_, i) => `d/f${600 - i}.txt`));
	const { tools, ctx } = setup(natives, dir), glob = tools.find(t => t.name === "glob"), target_directory = "src[1]";
	await mkdir(join(dir, target_directory));
	const run = async args => (await glob.execute("x", args, undefined, undefined, ctx)).content[0].text;
	const result = await run({ glob_pattern: "./*.txt", target_directory, limit: 900 });
	expect(result).toStartWith("Result of search in 'src[1]' (total 600 files):\n- d/f600.txt\n- d/f599.txt\n");
	expect(result.split("\n").filter(line => line.startsWith("- "))).toHaveLength(500);
	expect(result).toEndWith("\n... 100 more files ... (Do a more specific search if needed)");
	expect(natives.calls[0]).toMatchObject({ path: join(dir, target_directory), pattern: "**/*.txt", sortByMtime: true, hidden: true, gitignore: true });
	expect(await run({ glob_pattern: "./*.txt", target_directory, limit: 2, hidden: false, gitignore: false })).toBe("Result of search in 'src[1]' (total 600 files):\n- d/f600.txt\n- d/f599.txt\n... 598 more files ... (Do a more specific search if needed)");
	expect(natives.calls[1]).toMatchObject({ hidden: false, gitignore: false });
	ctx.invokeTool = async args => ({ content: [{ type: "text", text: JSON.stringify(args) }] });
	expect(await run({ path: "skill://*.md", hidden: false, limit: 2 })).toBe('{"path":"skill://*.md","hidden":false,"limit":2}');
	expect(await run({ glob_pattern: "./*.txt", target_directory: "tree" })).toBe('{"path":"tree/**/*.txt"}');
}));

test("read returns exactly the asked lines with their numbers, counts a negative offset from the end, and hands every other target to the native read with its range", () => tmp(async dir => {
	const path = "a:b.txt", full = join(dir, path), notice = "[Showing line 8 (partial, 1 KB of 10 KB); file not scanned to EOF]", content = `one\ntwo\n\n${notice}\nfive\n`;
	await writeFile(full, content);
	const { tools, ctx } = setup(undefined, dir), reader = tools.find(t => t.name === "read");
	ctx.invokeTool = async args => {
		const range = /:raw:(\d*)-(\d*)$/.exec(args.path);
		if (!range) return { content: [{ type: "text", text: JSON.stringify(args) }] };
		const start = range[1] ? +range[1] : 6 - range[2], end = range[1] && range[2] ? +range[2] : 6, numbers = Array.from({ length: end - start + 1 }, (_, i) => i + start);
		const body = content.split("\n").slice(start - 1, end).join("\n");
		return { content: [{ type: "text", text: body }], details: { raw: true, fileSize: content.length, totalLines: 5, displayContent: { text: body, lineNumbers: numbers }, meta: { source: { type: "path", value: full } }, readTarget: { path: full, sel: "raw" } } };
	};
	const run = async args => (await reader.execute("x", args, undefined, undefined, ctx)).content[0].text;
	expect((await reader.execute("x", { path, offset: 0 }, undefined, undefined, ctx)).isError).toBe(true);
	expect(await run({ path, offset: 2, limit: 3 })).toBe(`2:two\n3:\n4:${notice}\n[1 more lines. Use offset=5 to continue]`);
	expect(await run({ path, offset: -2 })).toBe(`4:${notice}\n5:five`);
	expect((await reader.execute("x", { path, offset: 2, limit: 3 }, undefined, undefined, ctx)).details.readTarget).toEqual({ path, sel: "2-4" });
	expect((await reader.execute("x", { path, offset: -3, limit: 1 }, undefined, undefined, ctx)).content[0].text).toBe("3:\n[2 more lines. Use offset=4 to continue]");
	for (const args of [{ path: "skill://test", offset: 2, limit: 3 }, { path: "none.txt", limit: 3 }]) expect(await run(args)).toBe(JSON.stringify(args));
	expect(await run({ path: "a.txt;b.txt", offset: 2, limit: 3 })).toBe('{"path":"a.txt:2-4;b.txt:2-4"}');
	expect(await run({ path: "skill://test", offset: -2, limit: 1 })).toBe('{"path":"skill://test","offset":-2}');
	await writeFile(join(dir, "empty.txt"), "");
	expect(await run({ path: "empty.txt", offset: 2 })).toBe('{"path":"empty.txt"}');
	// A zero byte or U+FFFD in the raw answer: the native read names a binary file, and shows a text that holds the sign itself.
	await writeFile(join(dir, "a.bin"), "any");
	const text = ctx.invokeTool;
	const raw = (shown, native) => async args => args.path.includes(":raw:") ? { content: [{ type: "text", text: shown }], details: { totalLines: 1, displayContent: { text: shown, lineNumbers: [1] } } } : native ?? text(args);
	for (const shown of ["a\0b", "a\uFFFDb"]) {
		ctx.invokeTool = raw(shown);
		expect(await run({ path: "a.bin", limit: 3 })).toBe('{"path":"a.bin","limit":3}');
	}
	ctx.invokeTool = raw("a\uFFFDb", { content: [{ type: "text", text: "native" }], details: { displayContent: { text: "a\uFFFDb" } } });
	expect(await run({ path: "a.bin", limit: 3 })).toBe("1:a\uFFFDb");
	ctx.invokeTool = text;
	expect(await run({ path: "skill://test" })).toBe('{"path":"skill://test"}');
	expect(await run({ path: "a.txt:1-2" })).toBe('{"path":"a.txt:1-2"}');
}));

test("edit runs without the files of another repository and its answer names them", async () => {
	const place = file => file.startsWith("/other/") ? "other" : "ours";
	const { handlers, ctx } = setup({ ...engine(), requireOnePlace: files => { if (new Set(files.map(place)).size > 1) throw new Error("Nothing was edited"); } });
	const call = input => handlers.tool_call({ toolName: "edit", toolCallId: "e", input: { input } }, ctx);
	const answer = () => handlers.tool_result({ toolName: "edit", toolCallId: "e", content: [{ type: "text", text: "Edited." }] });
	const rows = file => `@@:open ${file}\n@@:find\na\n@@:rep\nb\n`, hunk = file => `*** Update File: ${file}\n@@\n-a\n+b\n`;
	for (const [input, kept] of [
		[rows("a.js") + rows("/other/b.js") + rows("c.js"), rows("a.js") + rows("c.js")],
		[rows("/other/b.js") + rows("a.js"), rows("a.js")],
		[`*** Begin Patch\n${hunk("a.js")}${hunk("/other/b.js")}*** End Patch`, `*** Begin Patch\n${hunk("a.js")}*** End Patch`],
	]) {
		expect(await call(input)).toEqual({ input: { input: kept } });
		expect(answer()?.content.map(block => block.text)).toEqual(["Edited.", "[Not edited: /other/b.js. Files of another repository need their own edit call.]"]);
	}
	expect(await call(rows("/other/b.js") + rows("/other/c.js"))).toBeUndefined();
	expect(answer()).toBeUndefined();
	// The older OMP on the VDI has no such module: the call runs as it is.
	expect(await setup().handlers.tool_call({ toolName: "edit", toolCallId: "e", input: { input: rows("a.js") + rows("/other/b.js") } }, ctx)).toBeUndefined();
});

test("read, grep and glob wait for the earlier edits of their batch and see the new files", () => tmp(async dir => {
	const full = join(dir, "later.txt");
	for (const [name, args] of [["read", { path: "later.txt", offset: 2, limit: 1 }], ["grep", { path: "later.txt", pattern: "hit" }], ["glob", { glob_pattern: "*.txt" }]]) {
		const order = [], edit = Promise.withResolvers(), never = new Promise(() => {});
		const batch = [{ name: "edit", effect: "write", done: edit.promise }, { name: "read", effect: "read", done: never }];
		const natives = { ...engine(), grep: async () => (order.push("grep"), { matches: [] }), glob: async () => (order.push("glob"), { matches: [] }) };
		const { tools, ctx } = setup(natives, dir);
		await writeFile(full, "old\noutdated\n");
		ctx.toolContext = { toolCall: { earlierSettled: matches => Promise.all(batch.filter(matches).map(call => call.done)) } };
		ctx.invokeTool = async () => {
			order.push("read");
			const text = await Bun.file(full).text(), line = text.split("\n")[1];
			return { content: [{ type: "text", text: line }], details: { raw: true, fileSize: text.length, totalLines: 2, displayContent: { text: line, lineNumbers: [2] }, meta: { source: { type: "path", value: full } } } };
		};
		const pending = tools.find(t => t.name === name).execute("x", args, undefined, undefined, ctx);
		await Bun.sleep(0);
		expect(order).toEqual([]);
		await writeFile(full, "new\nfresh\n");
		order.push("edit");
		edit.resolve();
		const result = await pending;
		expect(order).toEqual(["edit", name]);
		if (name === "read") expect(result.content[0].text).toBe("2:fresh");
	}
}));

test("a large grep answer is cut to a page, and the named offset continues with the next match", () => tmp(async dir => {
	const full = join(dir, "big.txt");
	await writeFile(full, "");
	const natives = { ...engine(), grep: async () => ({ matches: [...Array.from({ length: 300 }, (_, i) => ({ path: full, lineNumber: i + 1, line: "x".repeat(100) })), { path: full, lineNumber: 301, line: "y".repeat(20000) }] }) };
	const { tools, ctx } = setup(natives, dir), grep = tools.find(t => t.name === "grep");
	const run = async offset => (await grep.execute("x", { path: "big.txt", pattern: "x", offset }, undefined, undefined, ctx)).content[0].text;
	const first = await run();
	expect(first.length).toBeLessThan(15000);
	expect(first).toContain("\n  135:xxx");
	expect(first).not.toContain("\n  136:");
	expect(first).toContain("Use offset=135 ");
	expect(await run(135)).toContain("[big.txt]\n  136:xxx");
	const long = await run(300);
	expect(long.length).toBeLessThan(15000);
	expect(long).toContain("yyy... [line truncated; use read]\n");
}));
