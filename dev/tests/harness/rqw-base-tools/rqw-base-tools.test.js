import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../../../../src/modules/rqw-base-tools/index.js";
import reference from "../../../../src/modules/rqw-base-tools/rqw-base-tools.reference.json";
import texts from "../../../../src/modules/rqw-base-tools/rqw-base-tools.texts.json";

const yml = Bun.YAML.parse(await Bun.file(new URL("../../../../src/modules/rqw-base-tools/rqw-base-tools.yml", import.meta.url)).text());

const engine = (paths = [], calls = []) => ({
	calls,
	glob: async options => (calls.push(options), { matches: paths.map(path => ({ path })) }),
	grep: async () => ({ matches: [] }),
});
// One fake of OMP: the engine, the settings registry, the approval keys.
function setup(natives = engine(), current = reference.settings, cwd = "/repo") {
	const handlers = {}, tools = [], seen = [], logs = [];
	const field = (doc = {}) => ({
		doc, optional: () => field(doc), nullable: () => field(doc), int: () => field({ ...doc, type: "integer" }),
		min: n => field({ ...doc, minimum: n }), max: n => field({ ...doc, maximum: n }), positive: () => field({ ...doc, exclusiveMinimum: 0 }),
	});
	const Base = name => class {
		description = natives.descriptions?.[name] ?? reference.tools[name].description;
		parameters = { toJsonSchema: () => natives.schemas?.[name] ?? (natives.fields?.[name] ? { properties: Object.fromEntries(natives.fields[name].map(key => [key, {}])) } : reference.tools[name].schema) };
		approval = args => String(args?.path).includes("ssh://") ? "exec" : "read";
		approvalCacheTargets = args => [`${name} ${args?.path ?? "."}`];
	};
	plugin(
		{ zod: { string: () => field({ type: "string" }), boolean: () => field({ type: "boolean" }), number: () => field({ type: "number" }), enum: field, union: items => field({ anyOf: items.map(item => item.doc) }), object: shape => ({ ...shape, toJsonSchema: () => ({ properties: Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, value.doc])) }) }) }, pi: { settings: current, ReadTool: Base("read"), GrepTool: Base("grep"), GlobTool: Base("glob") }, logger: { warn: (...entry) => logs.push(entry) }, on: (name, fn) => (handlers[name] = fn), registerTool: tool => tools.push(tool) },
		async name => name.endsWith("pi-natives") ? { FileType: { File: 1 }, ...natives }
			: name.endsWith("registry") ? { lookup: key => ({ get: all => all[key] }) }
			: name.endsWith("tools/output-meta-format") ? { stripOutputNotice: (text, meta) => meta.notice && text.endsWith(meta.notice) ? text.slice(0, -meta.notice.length) : text }
			: { approvalDirectoryKey: dir => `${dir}/`, approvalTreeSearchKey: key => `tree ${key}`, approvalCacheKeyForPath: path => path },
	);
	const ctx = { cwd, model: { provider: "anthropic", id: "sonnet" }, agent: { kind: "main" }, ui: { notify: message => seen.push(message) }, sessionManager: { getSessionId: () => "one", getCwd: () => cwd } };
	return { handlers, tools, seen, logs, ctx };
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

test("orchestration leaves the first ordinary native check pending", async () => {
	const { handlers, ctx, seen } = setup();
	const tools = ["orchestrator", "source", "report_issue"].map(name => ({ name, description: name }));
	await handlers.before_provider_request({ payload: { tools } }, ctx);
	expect(seen).toEqual([]);
	const body = payload();
	body.tools.splice(body.tools.indexOf(tool(body, "read")), 1);
	await handlers.before_provider_request({ payload: body }, ctx);
	expect(seen).toContain("rqw-base-tools: native read is missing");
});
// The remaining native texts. The three wrapped tools keep their own descriptions.
const ours = Object.entries(reference.tools).map(([name, { description }]) => texts.native[name] === undefined ? description : [].concat(texts.native[name])
	.map(part => typeof part === "string" ? part : description.slice(description.indexOf(part.native))).join(""));

test("the other native descriptions become ours; schemas and messages stay", async () => {
	const { handlers, ctx, seen, tools } = setup(), body = payload(), before = JSON.stringify([body.messages, body.tools.map(entry => entry.input_schema)]);
	for (const entry of body.tools) entry.name = `_${entry.name}`;
	expect(await handlers.before_provider_request({ payload: body }, ctx)).toBe(body);
	expect(body.tools.map(entry => entry.description)).toEqual(ours);
	expect(JSON.stringify([body.messages, body.tools.map(entry => entry.input_schema)])).toBe(before);
	expect(tool(body, "_bash").input_schema.properties.notify).toEqual({});
	expect(tool(body, "_bash").description).toContain("Read local://0.log for full output");
	expect(tools.find(entry => entry.name === "read").description).toContain("For Use :N- to continue, put :N- after the bare path.");
	expect(seen).toEqual([]);
	expect(tool(body, "_edit").description).toBe(reference.tools.edit.description);
	expect(handlers.tool_call).toBeUndefined();
});

test("with another builtins list: the nested form is rewritten once", async () => {
	const { handlers, ctx, seen } = setup(), flat = payload();
	tool(flat, "bash").description = tool(flat, "bash").description.replace(/(ahead of PATH: ).*/, "$1awk");
	const body = { tools: flat.tools.map(entry => ({ type: "function", function: entry })) };
	await handlers.before_provider_request({ payload: body }, ctx);
	const once = JSON.stringify(body);
	expect(flat.tools.map(entry => entry.description)).toEqual(ours.map(text => text.replace(/(ahead of PATH: ).*/, "$1awk")));
	await handlers.before_provider_request({ payload: body }, ctx);
	expect(JSON.stringify(body)).toBe(once);
	expect(seen).toEqual([]);
});

test("a native text without its marker is kept whole, and a second pass adds nothing", async () => {
	const { handlers, ctx } = setup(), body = payload();
	tool(body, "bash").description = "new native text";
	await handlers.before_provider_request({ payload: body }, ctx);
	await handlers.before_provider_request({ payload: body }, ctx);
	expect(tool(body, "bash").description).toBe(ours[Object.keys(reference.tools).indexOf("bash")].split("Persistent bash")[0] + "new native text");
});

test("the Google, Bedrock and string-schema forms are rewritten; empty descriptions of the inline catalog are left alone", async () => {
	const { handlers, ctx, seen } = setup(), inline = payload();
	const send = (body, id) => handlers.before_provider_request({ payload: body }, { ...ctx, sessionManager: { getSessionId: () => id } });
	const forms = [
		[schema => ({ parametersJsonSchema: schema }), list => ({ request: { tools: [{ functionDeclarations: list }] } })],
		[schema => ({ inputSchema: { json: schema } }), list => ({ toolConfig: { tools: list.map(toolSpec => ({ toolSpec })) } })],
		[schema => ({ jsonSchemaString: JSON.stringify(schema) }), tools => ({ tools })],
	];
	for (const [shape, wrap] of forms) {
		const list = payload().tools.map(({ input_schema, ...entry }) => ({ ...entry, ...shape(input_schema) }));
		await send(wrap(list), wrap);
		expect(list.map(entry => entry.description)).toEqual(ours);
	}
	// Bedrock drops the empty description.
	inline.tools.forEach((entry, at) => at ? (entry.description = "") : delete entry.description);
	await send(inline, "inline");
	expect([inline.tools.map(entry => entry.description), seen]).toEqual([[undefined, ...Array(5).fill("")], []]);
});

test("eval guidance keeps the adapter's tools-array scope and wire forms", async () => {
	const { handlers, ctx } = setup();
	const guidance = "Use JavaScript (Bun) by default.\nFor project file reading and searching, use the read, grep and glob tools. Use eval for computation, not as a substitute for those tools.";
	const description = "One cell per call. Subagents have separate kernels.\nCells share one kernel.";
	const make = name => ({ name, description, parameters: { type: "object" } });
	const flat = make("eval"), nested = make("_eval"), deep = make("eval"), other = make("read");
	const declaration = make("eval"), spec = make("eval"), outside = make("eval"), empty = { name: "eval", description: "" };
	const filtered = { name: "eval", description: "One cell per call.\nCells share one kernel." };
	const body = { tools: [flat, { function: nested }, other, { functionDeclarations: [declaration] }, { toolSpec: spec }, empty, filtered], request: { extra: { tools: [deep] } }, functions: [outside] };
	await handlers.before_provider_request({ payload: body }, ctx);
	for (const tool of [flat, nested, deep]) {
		expect(tool.description).toBe(`One cell per call. Subagents have separate kernels.\n${guidance}\nCells share one kernel.`);
		expect(tool.parameters).toEqual({ type: "object" });
	}
	for (const tool of [other, declaration, spec, outside]) expect(tool.description).toBe(description);
	expect(filtered.description).toBe(`One cell per call.\n${guidance}\nCells share one kernel.`);
	expect(empty.description).toBe(`\n${guidance}`);
	const once = JSON.stringify(body);
	await handlers.before_provider_request({ payload: body }, ctx);
	expect(JSON.stringify(body)).toBe(once);
	const root = [make("eval")];
	await handlers.before_provider_request({ payload: root }, ctx);
	expect(root[0].description).toBe(description);
});

test("no text names subagents", () => {
	expect(JSON.stringify(texts)).not.toMatch(/scout|subagent|Task \+/i);
});

test("wait: the watcher line of the main agent becomes an offer; a line with another ending stays native", async () => {
	const { handlers, ctx } = setup(), [native, own] = texts.wait, other = native.replace(/- Nothing left[^\n]*/, "- A wait on your own jobs/services returns only once one finishes or a message arrives.");
	const body = { tools: [{ name: "_wait", description: `Wait only when blocked.\n${native}\nNEVER poll.` }, { name: "wait", description: other }] };
	for (let pass = 0; pass < 2; pass++) {
		await handlers.before_provider_request({ payload: body }, ctx);
		expect(body.tools.map(entry => entry.description)).toEqual([`Wait only when blocked.\n${own}\nNEVER poll.`, other]);
	}
});

test("the guard names the first change, once per session, and our text is applied anyway", async () => {
	const prefix = "rqw-base-tools: ";
	const services = "- `o2ctl services add <name> <pid|%job>` adopts a job you intentionally backgrounded. NEVER adopt another tool's self-managed daemon.\n- `o2ctl services list`, `status <name>`, `logs <name> [--lines N]`, `restart <name>`, `stop <name>`, `detach <name>` (unregisters an adopted service without stopping it).\n";
	const cases = [
		[body => (tool(body, "grep").description += " new"), "native grep changed description"],
		[body => (tool(body, "bash").description += " new"), "native bash changed description"],
		[body => (tool(body, "bash").description = tool(body, "bash").description.replace("MCP servers", `${services}MCP servers`) + " new"), "native bash changed description"],
		[body => (tool(body, "bash").description = tool(body, "bash").description.replace("Long-lived services:", `${services}Long-lived services:`)), "native bash changed description"],
		[body => (tool(body, "bash").input_schema.properties.extra = {}), "native bash changed fields"],
		[body => delete tool(body, "bash").input_schema.properties.notify, "native bash changed fields"],
		[body => body.tools.splice(body.tools.indexOf(tool(body, "read")), 1), "native read is missing"],
		[() => {}, "setting edit.mode changed", undefined, { ...reference.settings, "edit.mode": "apply_patch" }],
		[() => {}, "engine grep changed", { ...engine(), grep: undefined }],
		[body => (tool(body, "edit").input_schema.properties = { definition: {}, syntax: {}, type: {} })],
		[body => (tool(body, "bash").description = tool(body, "bash").description.replace("MCP servers", `${services}MCP servers`))],
	];
	for (const [change, want, natives, current] of cases) {
		const { handlers, ctx, seen } = setup(natives, current), send = async session => {
			const body = payload();
			change(body);
			await handlers.before_provider_request({ payload: body }, { ...ctx, sessionManager: { getSessionId: () => session } });
			return body;
		};
		const body = await send("one");
		await send("one");
		expect(seen).toEqual(want ? [prefix + want] : []);
		expect(tool(body, "grep")?.description.startsWith(ours[Object.keys(reference.tools).indexOf("grep")])).toBe(true);
		await send("two");
		expect(seen).toHaveLength(want ? 2 : 0);
	}
});

test("edit in the replace mode is native and gets its own text", async () => {
	const { handlers, ctx, seen } = setup(), body = payload(), { description, fields } = reference.tools.edit.alt[1];
	Object.assign(tool(body, "edit"), { description, input_schema: { properties: Object.fromEntries(fields.map(field => [field, {}])) } });
	await handlers.before_provider_request({ payload: body }, ctx);
	expect([tool(body, "edit").description, seen]).toEqual([texts.native.replace, []]);
});

test("a subagent without a tool is not a change", async () => {
	const { handlers, ctx, seen } = setup(), body = payload();
	body.tools.splice(body.tools.indexOf(tool(body, "edit")), 1);
	await handlers.before_provider_request({ payload: body }, { ...ctx, agent: { kind: "sub" } });
	expect(seen).toEqual([]);
});

test("the settings file sets every guarded setting", () => {
	const flat = (node, prefix = "") => Object.entries(node).flatMap(([key, value]) => typeof value === "object" ? flat(value, `${prefix}${key}.`) : [[prefix + key, value]]);
	expect(Object.fromEntries(flat(yml))).toMatchObject(reference.settings);
	expect(yml.tools.intentTracing).toBe(false);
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

test("several ranges that cover the file get the mark: the lines are counted in the file", () => tmp(async dir => {
	await writeFile(join(dir, "a.txt"), "one\rtwo\r\n");
	const ranges = (lineNumbers, path = "a.txt:1,2") => read({ displayContent: { lineNumbers }, meta: { source: { type: "path", value: join(dir, "a.txt") } } }, { input: { path } });
	expect(setup().handlers.tool_result(ranges([1, 2])).content[0].text).toEndWith("[whole file: 2 lines]");
	// A part, and one range that did not reach the end of the file.
	for (const event of [ranges([1]), ranges([1, 2], "a.txt:1-2")]) expect(setup().handlers.tool_result(event)).toBeUndefined();
}));

test("revision ranges do not count lines in the working tree", () => tmp(async dir => {
	await writeFile(join(dir, "a.txt"), "one\ntwo\n");
	const event = read({ displayContent: { lineNumbers: [1, 2] }, meta: { source: { type: "path", value: join(dir, "a.txt") } } }, { input: { path: "a.txt:1,2", rev: "old" } });
	expect(setup().handlers.tool_result(event)).toBeUndefined();
	delete event.input.rev; event.details.rev = "old";
	expect(setup().handlers.tool_result(event)).toBeUndefined();
	event.details.displayContent.lineNumbers = [1, 3]; event.details.totalLines = 3;
	expect(setup().handlers.tool_result(event)).toBeUndefined();
	event.details.displayContent.lineNumbers = [1, 2]; event.details.totalLines = 2;
	expect(setup().handlers.tool_result(event).content[0].text).toEndWith("[whole file: 2 lines]");
}));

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

test("grep pages without a per-file cap and supports modes and context", () => tmp(async dir => {
	const full = join(dir, "hot.txt"), calls = [], rows = Array.from({ length: 80 }, (_, i) => `hit ${i + 1}`);
	await writeFile(full, rows.join("\n") + "\n");
	const natives = { ...engine(), grep: async opts => {
		calls.push(opts);
		if (opts.mode === "count") return { matches: [{ path: full, matchCount: 80 }] };
		if (opts.mode === "filesWithMatches") return { matches: [{ path: full }] };
		return { matches: rows.map((line, i) => ({ path: full, lineNumber: i + 1, line })) };
	} };
	const { tools, ctx } = setup(natives, undefined, dir), grep = tools.find(t => t.name === "grep");
	const run = async args => (await grep.execute("x", args, undefined, undefined, ctx)).content[0].text;
	const first = await run({ path: "hot.txt", pattern: "hit", head_limit: 60, "-C": 1, "-i": true, type: "txt", glob: "*.txt", multiline: true });
	expect(first).toContain("[hot.txt]\n  1:hit 1");
	expect(first).toContain("  60:hit 60");
	expect(first).toContain("Use offset=60");
	expect(calls[0]).toMatchObject({ pattern: "(?s)hit", contextBefore: 1, contextAfter: 1, ignoreCase: true, type: "txt", glob: "*.txt", multiline: true });
	expect(await run({ path: "hot.txt", pattern: "hit", offset: 60, head_limit: 10 })).toContain("[hot.txt]\n  61:hit 61");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "count" })).toContain("hot.txt:80");
	expect(await run({ path: "hot.txt", pattern: "hit", output_mode: "files_with_matches" })).toContain("\nhot.txt\n");
	ctx.invokeTool = async args => ({ content: [{ type: "text", text: JSON.stringify(args) }] });
	expect(await run({ path: "skill://test:1-2", pattern: "x", case: false })).toBe('{"path":"skill://test:1-2","pattern":"x","case":false}');
	expect(await run({ path: "hot.txt;".repeat(32) + "hot.txt", pattern: "x" })).toBe(JSON.stringify({ path: "hot.txt;".repeat(32) + "hot.txt", pattern: "x" }));
	expect(await run({ path: "skill://test", pattern: "x", head_limit: 2 })).toContain("does not support head_limit");
}));

test("multiline grep discloses its window in all modes for files and directories", () => tmp(async dir => {
	const full = join(dir, "large.txt"); await writeFile(full, `hit\n${"x".repeat(4 * 1024 * 1024)}`);
	let found = false, calls = 0;
	const natives = { ...engine(), grep: async () => (calls++, { matches: found ? [{ path: full, lineNumber: 1, line: "hit", matchCount: 1 }] : [], filesSearched: 1 }) };
	const { tools, ctx } = setup(natives, undefined, dir), grep = tools.find(t => t.name === "grep");
	const run = async args => (await grep.execute("x", args, undefined, undefined, ctx)).content[0].text;
	for (const path of ["large.txt", "."]) for (const output_mode of ["content", "count", "files_with_matches"]) for (found of [false, true]) {
		const text = await run({ path, pattern: "hit", multiline: true, output_mode });
		expect(text).toContain("at most the first 4 MiB of each file");
		if (!found) {
			expect(text).toContain("No matches in searched content");
			expect(text).not.toContain("No matches found");
		}
	}
	expect(calls).toBe(12);
	expect(await run({ path: "large.txt", pattern: "hit", multiline: true, offset: 1 })).toContain("No more results in searched content");
	expect(await run({ path: "large.txt", pattern: "hit" })).not.toContain("first 4 MiB");
}));

test("the local range and glob schemas exclude zero without excluding negative offsets", () => {
	const { tools } = setup(), read = tools.find(tool => tool.name === "read").parameters.toJsonSchema().properties;
	const glob = tools.find(tool => tool.name === "glob").parameters.toJsonSchema().properties;
	expect(read.offset.anyOf).toEqual([{ type: "integer", minimum: -Number.MAX_SAFE_INTEGER, maximum: -1 }, { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }]);
	expect(glob.limit).toEqual({ type: "number", exclusiveMinimum: 0 });
});

test("multiline grep on CRLF renders numbered rows without carriage returns", () => tmp(async dir => {
	const full = join(dir, "crlf.txt"); await writeFile(full, "one\r\ntwo\r\n");
	const natives = { ...engine(), grep: async () => ({ matches: [{ path: full, lineNumber: 1, line: "one\r\ntwo" }] }) };
	const { tools, ctx } = setup(natives, undefined, dir);
	const text = (await tools.find(t => t.name === "grep").execute("x", { path: "crlf.txt", pattern: "one\\ntwo" }, undefined, undefined, ctx)).content[0].text;
	expect(text).toContain("[crlf.txt]\n  1:one\n  2:two");
	expect(text).not.toContain("\r");
}));

test("glob returns a full count above 500 and delegates the native shape", () => tmp(async dir => {
	const files = Array.from({ length: 600 }, (_, i) => `d/f${600 - i}.txt`), natives = engine(files);
	const { tools, ctx, handlers } = setup(natives, undefined, dir), glob = tools.find(t => t.name === "glob"), target_directory = "src[1]";
	await mkdir(join(dir, target_directory));
	await handlers.session_start({}, ctx);
	const run = async args => (await glob.execute("x", args, undefined, undefined, ctx)).content[0].text;
	const result = await run({ glob_pattern: "./*.txt", target_directory, hidden: false, gitignore: false });
	expect(result).toStartWith("Result of search in 'src[1]' (total 600 files):\n- d/f600.txt");
	expect(glob.approvalCacheTargets({ glob_pattern: "README.md", target_directory })).toEqual([`tree ${join(dir, target_directory)}/`]);
	expect(result.split("\n").filter(line => line.startsWith("- "))).toHaveLength(500);
	expect(result).toEndWith("... 100 more files ... (Do a more specific search if needed)");
	expect(await run({ glob_pattern: "./*.txt", target_directory, limit: 900 })).toBe(result);
	expect(natives.calls[0]).toMatchObject({ path: join(dir, target_directory), pattern: "**/*.txt", sortByMtime: true, hidden: false, gitignore: false });
	ctx.invokeTool = async args => {
		expect(Object.values(args).every(value => value !== undefined)).toBe(true);
		if (args.limit !== undefined) expect(Number.isInteger(args.limit) && args.limit >= 1).toBe(true);
		return { content: [{ type: "text", text: JSON.stringify(args) }], details: { fileCount: 1 } };
	};
	expect(await run({ glob_pattern: "./*.txt", target_directory, limit: 2 })).toBe("Result of search in 'src[1]' (total 600 files):\n- d/f600.txt\n- d/f599.txt\n... 598 more files ... (Do a more specific search if needed)");
	for (const [args, native] of [
		[{}, {}],
		[{ path: undefined, hidden: undefined, gitignore: undefined, limit: undefined }, {}],
		[{ path: "skill://*.md" }, { path: "skill://*.md" }],
		[{ target_directory: "tree", limit: 2 }, { path: "tree", limit: 2 }],
		[{ path: "skill://*.md", hidden: false, gitignore: false, limit: 2 }, { path: "skill://*.md", hidden: false, gitignore: false, limit: 2 }],
		[{ path: "skill://*.md", target_directory: "", limit: 10 }, { path: "skill://*.md", limit: 10 }],
		[{ path: "skill://*.md", limit: 250 }, { path: "skill://*.md", limit: 250 }],
		[{ path: "skill://*.md", limit: 1.5 }, { path: "skill://*.md", limit: 1 }],
		[{ path: "skill://*.md", limit: 0.5 }, { path: "skill://*.md", limit: 1 }],
		[{ glob_pattern: "./*.txt", target_directory: "tree", limit: 2 }, { path: "tree/**/*.txt", limit: 2 }],
		[{ glob_pattern: "skill://*.md", limit: 250, hidden: false }, { path: "skill://*.md", hidden: false, limit: 250 }],
	]) {
		expect(await run(args)).toBe(JSON.stringify(native));
	}
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: "No files found matching pattern" }], details: { fileCount: 0 } });
	expect(await run({ path: "skill://*.md", limit: 250 })).toBe("No files found matching pattern");
	expect((await glob.execute("x", { path: "skill://*.md", limit: 0 }, undefined, undefined, ctx)).isError).toBe(true);
	const zero = await glob.execute("x", { glob_pattern: "*.txt", target_directory, limit: 0 }, undefined, undefined, ctx);
	expect(zero.isError).toBe(true);
	const root = await glob.execute("x", { glob_pattern: "*.txt", target_directory: "/" }, undefined, undefined, ctx);
	expect(root.isError).toBe(true);
	expect(root.content[0].text).toBe("Searching from root directory '/' is not allowed");
	expect(natives.calls).toHaveLength(3);
}));

test("read honors positive and negative offsets and delegates native targets", () => tmp(async dir => {
	const path = "a:b.txt", full = join(dir, path), notice = "[Showing line 8 (partial, 1 KB of 10 KB); file not scanned to EOF]", content = `one\ntwo\n\n${notice}\nfive\n`;
	await writeFile(full, content);
	const { tools, ctx, handlers } = setup(undefined, undefined, dir), reader = tools.find(t => t.name === "read");
	let partial = false;
	ctx.invokeTool = async args => {
		const range = /:raw:(\d+)-(\d*)$/.exec(args.path);
		if (!range) return { content: [{ type: "text", text: JSON.stringify(args) }] };
		const start = +range[1], end = range[2] ? +range[2] : 6, numbers = Array.from({ length: end - start + 1 }, (_, i) => i + start);
		const body = content.split("\n").slice(start - 1, end).join("\n");
		return { content: [{ type: "text", text: body }], details: { truncation: partial ? { firstLineExceedsLimit: true } : undefined, raw: true, fileSize: content.length, totalLines: 5, displayContent: { text: body, lineNumbers: numbers }, meta: { source: { type: "path", value: full } } } };
	};
	const run = async args => (await reader.execute("x", args, undefined, undefined, ctx)).content[0].text;
	expect((await reader.execute("x", { path, offset: 0 }, undefined, undefined, ctx)).isError).toBe(true);
	expect(await run({ path, offset: 2, limit: 3 })).toStartWith(`2:two\n3:\n4:${notice}`);
	expect(await run({ path, offset: -2 })).toBe(`4:${notice}\n5:five`);
	partial = true;
	expect(await run({ path, offset: 2, limit: 1 })).toBe("two");
	const eofInvoke = ctx.invokeTool, eofText = "Line 99 is beyond end of file (5 lines total). Use :1- to read from the start, or :5 to read the last line.";
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: eofText }], details: { raw: true } });
	expect(await run({ path, offset: 99 })).toBe("No line 99: the file has 5 lines.");
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: eofText }], details: { raw: true, fileSize: content.length, totalLines: 5, displayContent: { text: eofText, lineNumbers: [1] }, meta: { source: { type: "path", value: full } } } });
	expect(await run({ path, offset: 1, limit: 1 })).toBe(`1:${eofText}\n[4 more lines. Use offset=2 to continue]`);
	ctx.invokeTool = eofInvoke;
	expect(await run({ path: "skill://test" })).toBe('{"path":"skill://test"}');
	expect(await run({ path: "a.txt:1-2" })).toBe('{"path":"a.txt:1-2"}');
	await handlers.session_start({}, ctx);
	expect(reader.readsSkillUris).toBe(true);
	expect(reader.approval({ path: "ssh://host/file" })).toBe("exec");
	expect(reader.approvalCacheTargets({ path: "a.txt" })).toEqual(["read a.txt"]);
}));

test("read delegates revisions and rejects offset or limit with rev", () => tmp(async dir => {
	await writeFile(join(dir, "present.txt"), "one\n");
	const { tools, ctx } = setup(undefined, undefined, dir), reader = tools.find(tool => tool.name === "read"), calls = [];
	ctx.invokeTool = async args => (calls.push(args), { content: [{ type: "text", text: "revision" }] });
	for (const path of ["deleted.txt", "deleted.txt:1-3"]) {
		expect((await reader.execute("r", { path, rev: "old" }, undefined, undefined, ctx)).content[0].text).toBe("revision");
	}
	for (const range of [{ offset: 1 }, { limit: 1 }]) {
		expect((await reader.execute("r", { path: "present.txt", rev: "old", ...range }, undefined, undefined, ctx)).isError).toBe(true);
	}
	expect(calls).toEqual([{ path: "deleted.txt", rev: "old" }, { path: "deleted.txt:1-3", rev: "old" }]);
	expect(reader.parameters.toJsonSchema().properties.rev).toEqual({ type: "string" });
}));

test("read, grep and glob wait for earlier non-read calls via earlierSettled before examining files", () => tmp(async dir => {
	const batch = (...calls) => {
		const gates = calls.map(call => ({ ...call, gate: Promise.withResolvers() }));
		return {
			resolve: index => gates[index].gate.resolve(),
			toolContext: { toolCall: { earlierSettled: matches => {
				const waits = gates.filter(matches).map(item => item.gate.promise);
				return waits.length ? Promise.all(waits).then(() => undefined) : undefined;
			} } },
		};
	};
	for (const effect of ["exec", "write"]) for (const before of [undefined, "", "\0binary", "old\noutdated\n"]) for (const offset of [2, -1]) {
		const path = `file-${effect}-${offset}.txt`, full = join(dir, path), calls = [], run = batch({ name: effect === "write" ? "edit" : "bash", effect }, { name: "read", effect: "read" });
		await rm(full, { force: true });
		if (before !== undefined) await writeFile(full, before);
		const { tools, ctx } = setup(undefined, undefined, dir);
		ctx.toolContext = run.toolContext;
		ctx.invokeTool = async args => {
			calls.push(args.path);
			const range = /:raw:(\d+)-(\d*)$/.exec(args.path);
			const text = await Bun.file(full).text(), start = +range[1], end = +(range[2] || 2), body = text.split("\n").slice(start - 1, end).join("\n");
			return { content: [{ type: "text", text: body }], details: { raw: true, fileSize: text.length, totalLines: 2, displayContent: { text: body, lineNumbers: [start] }, meta: { source: { type: "path", value: full } } } };
		};
		const pending = tools.find(t => t.name === "read").execute("x", { path, offset, limit: 1 }, undefined, undefined, ctx);
		await writeFile(full, "new\nfresh\n");
		run.resolve(0);
		const result = await pending;
		expect(result.isError).toBeUndefined();
		expect(result.content[0].text).toBe(`2:fresh`);
		expect(calls).toEqual([`${full}:raw:2-2`]);
	}
	for (const [name, args] of [["grep", { path: "later.txt", pattern: "hit" }], ["glob", { glob_pattern: "*.txt", target_directory: "." }]]) {
		const order = [], run = batch({ name: "edit", effect: "write" }, { name: "read", effect: "read" });
		const natives = { ...engine(["later.txt"]), grep: async () => (order.push("grep"), { matches: [] }), glob: async () => (order.push("glob"), { matches: [{ path: "later.txt" }] }) };
		const { tools, ctx } = setup(natives, undefined, dir);
		await rm(join(dir, "later.txt"), { force: true });
		ctx.toolContext = run.toolContext;
		const pending = tools.find(t => t.name === name).execute("x", args, undefined, undefined, ctx);
		await Bun.sleep(0);
		expect(order).toEqual([]);
		await writeFile(join(dir, "later.txt"), "hit\n");
		order.push("edit");
		run.resolve(0);
		await pending;
		expect(order).toEqual(["edit", name]);
	}
	// Delegation to the native tools does not wait here: the native tool orders itself.
	const held = batch({ name: "bash", effect: "exec" }), delegatedTo = [];
	for (const [name, args] of [["read", { path: "skill://x" }], ["grep", { pattern: "a", path: "skill://x" }], ["glob", { path: "skill://*.md" }]]) {
		const { tools, ctx } = setup(undefined, undefined, dir);
		ctx.toolContext = held.toolContext;
		ctx.invokeTool = async () => (delegatedTo.push(name), { content: [{ type: "text", text: "native" }] });
		expect((await tools.find(t => t.name === name).execute("x", args, undefined, undefined, ctx)).content[0].text).toBe("native");
	}
	expect(delegatedTo).toEqual(["read", "grep", "glob"]);
	const cancelled = setup(undefined, undefined, dir), abort = new AbortController();
	cancelled.ctx.toolContext = held.toolContext;
	cancelled.ctx.invokeTool = async () => ({ content: [{ type: "text", text: "native" }] });
	const waiting = cancelled.tools.find(tool => tool.name === "read").execute("r", { path: "created.txt", offset: 1 }, abort.signal, undefined, cancelled.ctx);
	abort.abort();
	await expect(waiting).rejects.toBe(abort.signal.reason);
	held.resolve(0);
	await writeFile(join(dir, "created.txt"), "new\nfresh\n");
	const { tools, ctx } = setup(undefined, undefined, dir), reader = tools.find(t => t.name === "read"), controller = new AbortController();
	const reason = new DOMException("cancelled", "AbortError");
	ctx.invokeTool = async () => { controller.abort(reason); throw new Error("cancelled"); };
	await expect(reader.execute("x", { path: "created.txt", offset: 1 }, controller.signal, undefined, ctx)).rejects.toBe(reason);
	ctx.invokeTool = async () => { throw new DOMException("cancelled", "AbortError"); };
	await expect(reader.execute("x", { path: "created.txt", offset: 1 }, undefined, undefined, ctx)).rejects.toThrow("cancelled");
	const late = new AbortController(), lateReason = new DOMException("late", "AbortError");
	ctx.invokeTool = async () => { late.abort(lateReason); return { content: [] }; };
	await expect(reader.execute("x", { path: "created.txt", offset: 1 }, late.signal, undefined, ctx)).rejects.toBe(lateReason);
	ctx.invokeTool = async () => { throw new Error('invokeTool: no native built-in named "read" to delegate to'); };
	await expect(reader.execute("x", { path: "created.txt", offset: 1 }, undefined, undefined, ctx)).rejects.toThrow("invokeTool: no native");
	ctx.invokeTool = undefined;
	await expect(reader.execute("x", { path: "created.txt", offset: 1 }, undefined, undefined, ctx)).rejects.toThrow("Native read is unavailable");
}));

test("the guard compares the native implementations, not the replacement descriptions", async () => {
	const globSchema = { type: "object", properties: { path: { type: "string" }, hidden: { type: "boolean" }, gitignore: { type: "boolean" }, limit: { type: "integer", minimum: 1 } } };
	for (const [natives, warning] of [
		[{ ...engine(), schemas: { glob: globSchema } }, undefined],
		[{ ...engine(), schemas: { glob: { ...globSchema, properties: { ...globSchema.properties, limit: { type: "integer", minimum: 1, maximum: 200 } } } } }, "rqw-base-tools: native glob changed schema"],
		[{ ...engine(), schemas: { glob: { ...globSchema, properties: { ...globSchema.properties, limit: { type: "integer", description: "{minimum: 1}" } } } } }, "rqw-base-tools: native glob changed schema"],
		[{ ...engine(), FileType: {} }, "rqw-base-tools: engine FileType.File changed"],
		[{ ...engine(), descriptions: { grep: "changed" } }, "rqw-base-tools: native grep changed description"],
		[{ ...engine(), fields: { read: ["path", "new"] } }, "rqw-base-tools: native read changed fields"],
		[{ ...engine(), schemas: { grep: { ...reference.tools.grep.schema, required: [] } } }, "rqw-base-tools: native grep changed schema"],
	]) {
		const { handlers, ctx, seen } = setup(natives), body = payload();
		await handlers.session_start({}, ctx);
		for (const name of ["grep", "glob", "read"]) Object.assign(tool(body, name), { description: texts[name], input_schema: { properties: {} } });
		await handlers.before_provider_request({ payload: body }, ctx);
		expect(seen).toEqual(warning ? [warning] : []);
	}
});

test("truncated context is reported with numbered rows", () => tmp(async dir => {
	const full = join(dir, "huge.txt"), line = "x".repeat(20000);
	await writeFile(full, `new ${line}\nhit\n`);
	const natives = { ...engine(), grep: async () => ({ matches: [{ path: full, lineNumber: 2, line: "hit", contextBefore: [{ lineNumber: 1, line }] }] }) };
	const { tools, ctx } = setup(natives, undefined, dir), grep = tools.find(t => t.name === "grep");
	const result = (await grep.execute("x", { path: "huge.txt", pattern: "hit", "-B": 1 }, undefined, undefined, ctx)).content[0].text;
	expect(result.length).toBeLessThan(15000);
	expect(result).toContain("[line truncated; use read]");
	expect(result).toContain("[huge.txt]\n  1-");
}));

test("a native notice is handed back once with metadata intact", async () => {
	const { tools, ctx } = setup(), reader = tools.find(t => t.name === "read"), meta = { notice: "\n\n[native notice]" };
	ctx.invokeTool = async () => ({ content: [{ type: "text", text: `native body${meta.notice}` }], details: { meta } });
	const result = await reader.execute("x", { path: "skill://test" }, undefined, undefined, ctx);
	expect(result.content[0].text).toBe("native body");
	expect(result.details.meta).toBe(meta);
});

test("log: a caught error goes to the OMP log and the turn goes on", () => {
	const { handlers, logs } = setup();
	const event = { toolName: "read", toolCallId: "r", input: { path: "gone.ts:1-2,5-9" }, content: [], details: { displayContent: { lineNumbers: [1] }, meta: { source: { type: "path", value: "/nonexistent/gone.ts" } } } };
	expect(handlers.tool_result(event, {})).toBeUndefined();
	expect(logs[0][0]).toBe("rqw-base-tools: whole file count");
	expect(logs[0][1].error).toContain("ENOENT");
});
