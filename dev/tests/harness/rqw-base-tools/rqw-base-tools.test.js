import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../../../../src/modules/rqw-base-tools/index.js";
import reference from "../../../../src/modules/rqw-base-tools/rqw-base-tools.reference.json";
import texts from "../../../../src/modules/rqw-base-tools/rqw-base-tools.texts.json";

const engine = (paths = [], calls = []) => ({
	calls,
	glob: async options => (calls.push(options), { matches: paths.map(path => ({ path })) }),
	grep: async () => ({ matches: [] }),
});
// One fake of OMP: the engine and the settings registry.
function setup(natives = engine(), current = reference.settings, cwd = "/repo") {
	const handlers = {}, tools = [], seen = [];
	const field = () => ({ optional: field, nullable: field, int: field, min: field, max: field, positive: field });
	const Base = name => class {
		description = natives.descriptions?.[name] ?? reference.tools[name].description;
		parameters = { toJsonSchema: () => natives.schemas?.[name] ?? (natives.fields?.[name] ? { properties: Object.fromEntries(natives.fields[name].map(key => [key, {}])) } : reference.tools[name].schema) };
	};
	plugin(
		{ zod: { string: field, boolean: field, number: field, enum: field, union: field, object: field }, pi: { settings: current, ReadTool: Base("read"), GrepTool: Base("grep"), GlobTool: Base("glob") }, logger: { warn() {} }, on: (name, fn) => (handlers[name] = fn), registerTool: tool => tools.push(tool) },
		async name => name.endsWith("pi-natives") ? { FileType: { File: 1 }, ...natives }
			: name.endsWith("registry") ? { lookup: key => ({ get: all => all[key] }) }
			: name.endsWith("tools/output-meta-format") ? { stripOutputNotice: text => text }
			: name.endsWith("payload-scope") ? natives.requireOnePlace ? { requireOnePlace: natives.requireOnePlace } : Promise.reject(new Error("no such module"))
			: name.endsWith("pi-utils") ? { untilAborted: (_signal, promise) => promise }
			: {},
	);
	const ctx = { cwd, ui: { notify: message => seen.push(message) }, sessionManager: { getSessionId: () => "one", getCwd: () => cwd } };
	return { handlers, tools, seen, ctx };
}
const tmp = async run => {
	const dir = realpathSync(await mkdtemp(join(tmpdir(), "rqw-base-tools-")));
	try { await run(dir); } finally { await rm(dir, { recursive: true }); }
};

// ---- texts and guard ----

// A request with the native tools of the reference, in the flat (Claude) form.
const payload = () => ({
	messages: [{ role: "assistant", content: [{ type: "tool_use", name: "read", input: { path: "." } }] }],
	tools: Object.entries(reference.tools).map(([name, { description, fields }]) => ({ name, description, input_schema: { properties: Object.fromEntries(fields.map(field => [field, {}])) } })),
});
const tool = (body, name) => body.tools.find(entry => entry.name === name);

test("our tool texts reach the model in every request form, and the rest of the request stays", async () => {
	const schema = { type: "object", properties: { any: {} } }, messages = [{ role: "user", content: "hi" }];
	const list = () => [
		{ name: "bash", description: "Native intro.\nPersistent bash, live tail." }, { name: "write", description: "Native write." }, { name: "edit", description: "Native sloppy edit." },
		{ name: "wait", description: `Head.\n${texts.wait[0]}\nTail.` }, { name: "eval", description: "One cell per call.\nCells share one kernel." },
	];
	const own = [texts.native.bash.slice(0, 3).join("") + "Persistent bash, live tail.", texts.native.write, "Native sloppy edit.", `Head.\n${texts.wait[1]}\nTail.`];
	const evalText = `One cell per call.\n${texts.eval.add}\nCells share one kernel.`;
	const flat = list().map(entry => ({ ...entry, name: `_${entry.name}`, input_schema: schema }));
	const nested = list().map(entry => ({ ...entry, parameters: schema }));
	for (const [tools, body, want] of [
		[flat, { messages, tools: flat }, [...own, evalText]],
		[nested, { messages, tools: nested.map(entry => ({ type: "function", function: entry })) }, [...own, evalText]],
	]) {
		const { handlers, ctx } = setup(), rest = () => JSON.stringify(body, (key, value) => key === "description" ? undefined : value), before = rest();
		expect(await handlers.before_provider_request({ payload: body }, ctx)).toBe(body);
		expect(tools.map(entry => entry.description)).toEqual(want);
		expect(rest()).toBe(before);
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
	const { tools, ctx } = setup(natives, undefined, dir), grep = tools.find(t => t.name === "grep");
	const run = async args => (await grep.execute("x", args, undefined, undefined, ctx)).content[0].text;
	const first = await run({ path: "hot.txt", pattern: "hit", head_limit: 60, "-C": 1, "-i": true, type: "txt", glob: "*.txt" });
	expect(first).toContain("[hot.txt]\n  1-intro\n  2:hit 1\n");
	expect(first).toContain("\n  61:hit 60\n  62-hit 61\n[Showing 60 ");
	expect(first).toContain("Use offset=60 ");
	expect(calls[0]).toMatchObject({ pattern: "hit", contextBefore: 1, contextAfter: 1, ignoreCase: true, type: "txt", glob: "*.txt", hidden: true, gitignore: true });
	const second = await run({ path: "hot.txt", pattern: "hit", offset: 60, head_limit: 10, "-A": 1 });
	expect(second).toContain("[hot.txt]\n  62:hit 61\n");
	expect(second).toContain("\n  71:hit 70\n  72-hit 71\n[");
	expect(calls[1]).toMatchObject({ contextBefore: 0, contextAfter: 1 });
	expect(second).toContain("Use offset=70 ");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "count" })).toContain("\nhot.txt:80\n");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "files_with_matches", multiline: true, gitignore: false })).toContain("\nhot.txt\n");
	expect(calls[3]).toMatchObject({ pattern: "(?s)hit", multiline: true, gitignore: false });
	expect(await run({ path: "hot.txt", pattern: "(" })).toContain("[Invalid regex (unclosed group); searched as literal text]");
	ctx.invokeTool = async args => ({ content: [{ type: "text", text: JSON.stringify(args) }] });
	expect(await run({ path: "skill://test:1-2", pattern: "x", case: false })).toBe('{"path":"skill://test:1-2","pattern":"x","case":false}');
	expect(await run({ path: "hot.txt", pattern: "x", skip: 1 })).toBe('{"path":"hot.txt","pattern":"x","skip":1}');
	expect(await run({ path: "a.txt;b.txt", pattern: "x" })).toBe('{"path":"a.txt;b.txt","pattern":"x"}');
	expect(await run({ path: "skill://test", pattern: "x", head_limit: 2 })).toContain("does not support head_limit");
}));

test("glob lists the newest files first, at most 500, counts all of them, and hands native addresses over", () => tmp(async dir => {
	const natives = engine(Array.from({ length: 600 }, (_, i) => `d/f${600 - i}.txt`));
	const { tools, ctx } = setup(natives, undefined, dir), glob = tools.find(t => t.name === "glob"), target_directory = "src[1]";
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

test("read returns exactly the asked lines with their numbers, counts a negative offset from the end, and hands plain paths to the native read", () => tmp(async dir => {
	const path = "a:b.txt", full = join(dir, path), notice = "[Showing line 8 (partial, 1 KB of 10 KB); file not scanned to EOF]", content = `one\ntwo\n\n${notice}\nfive\n`;
	await writeFile(full, content);
	const { tools, ctx } = setup(undefined, undefined, dir), reader = tools.find(t => t.name === "read");
	ctx.invokeTool = async args => {
		const range = /:raw:(\d+)-(\d*)$/.exec(args.path);
		if (!range) return { content: [{ type: "text", text: JSON.stringify(args) }] };
		const start = +range[1], end = range[2] ? +range[2] : 6, numbers = Array.from({ length: end - start + 1 }, (_, i) => i + start);
		const body = content.split("\n").slice(start - 1, end).join("\n");
		return { content: [{ type: "text", text: body }], details: { raw: true, fileSize: content.length, totalLines: 5, displayContent: { text: body, lineNumbers: numbers }, meta: { source: { type: "path", value: full } }, readTarget: { path: full, sel: "raw" } } };
	};
	const run = async args => (await reader.execute("x", args, undefined, undefined, ctx)).content[0].text;
	expect((await reader.execute("x", { path, offset: 0 }, undefined, undefined, ctx)).isError).toBe(true);
	expect(await run({ path, offset: 2, limit: 3 })).toBe(`2:two\n3:\n4:${notice}\n[1 more lines. Use offset=5 to continue]`);
	expect(await run({ path, offset: -2 })).toBe(`4:${notice}\n5:five`);
	expect((await reader.execute("x", { path, offset: 2, limit: 3 }, undefined, undefined, ctx)).details.readTarget).toEqual({ path, sel: "2-4" });
	const eofInvoke = ctx.invokeTool, eofText = "Line 99 is beyond end of file (5 lines total). Use :1- to read from the start, or :5 to read the last line.";
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: eofText }], details: { raw: true } });
	expect(await run({ path, offset: 99 })).toBe("No line 99: the file has 5 lines.");
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: eofText }], details: { raw: true, fileSize: content.length, totalLines: 5, displayContent: { text: eofText, lineNumbers: [1] }, meta: { source: { type: "path", value: full } } } });
	expect(await run({ path, offset: 1, limit: 1 })).toBe(`1:${eofText}\n[4 more lines. Use offset=2 to continue]`);
	ctx.invokeTool = eofInvoke;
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
		const { tools, ctx } = setup(natives, undefined, dir);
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

test("the guard warns once per session when OMP moved a native tool, a setting or the engine, and is silent otherwise", async () => {
	const noBash = body => (body.tools = body.tools.filter(entry => entry.name !== "bash"));
	for (const [natives, warning, change = () => {}, current, agent] of [
		[engine(), undefined],
		// The list of shell builtins follows the platform.
		[engine(), undefined, body => (tool(body, "bash").description = tool(body, "bash").description.replace("PATH: ast-grep, awk", "PATH: awk"))],
		[engine(), "rqw-base-tools: native bash is missing", noBash],
		[engine(), undefined, noBash, undefined, { kind: "sub" }],
		[{ ...engine(), descriptions: { grep: "changed" } }, "rqw-base-tools: native grep changed description"],
		[{ ...engine(), fields: { read: ["path", "new"] } }, "rqw-base-tools: native read changed fields"],
		[{ ...engine(), schemas: { grep: { ...reference.tools.grep.schema, required: [] } } }, "rqw-base-tools: native grep changed schema"],
		[{ ...engine(), FileType: {} }, "rqw-base-tools: engine FileType.File changed"],
		[engine(), "rqw-base-tools: native bash changed description", body => (tool(body, "bash").description += " new")],
		[engine(), "rqw-base-tools: setting edit.mode changed", undefined, { ...reference.settings, "edit.mode": "apply_patch" }],
	]) {
		const { handlers, ctx, seen } = setup(natives, current);
		ctx.agent = agent;
		await handlers.session_start({}, ctx);
		for (let request = 0; request < 2; request++) {
			const body = payload();
			change(body);
			for (const name of ["grep", "glob", "read"]) Object.assign(tool(body, name), { description: texts[name], input_schema: { properties: {} } });
			await handlers.before_provider_request({ payload: body }, ctx);
		}
		expect(seen).toEqual(warning ? [warning] : []);
	}
});

test("a large grep answer is cut to a page, and the named offset continues with the next match", () => tmp(async dir => {
	const full = join(dir, "big.txt");
	await writeFile(full, "");
	const natives = { ...engine(), grep: async () => ({ matches: [...Array.from({ length: 300 }, (_, i) => ({ path: full, lineNumber: i + 1, line: "x".repeat(100) })), { path: full, lineNumber: 301, line: "y".repeat(20000) }] }) };
	const { tools, ctx } = setup(natives, undefined, dir), grep = tools.find(t => t.name === "grep");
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
