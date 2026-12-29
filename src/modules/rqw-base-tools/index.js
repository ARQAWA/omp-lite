// RQW Base Tools: Cursor-style file tools over OMP, our texts about the tools, guards.
// Marked workaround: the OMP engine and internal helper modules are imported from an
// extension. OMP has no standard way for it; the version check in `session_start` watches over them.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import texts from "./rqw-base-tools.texts.json";

const TIMEOUT_MS = 30000, MAX_FILE_BYTES = 4 * 1024 * 1024;
const NATIVES = "@oh-my-pi/pi-natives", PLACE = "@oh-my-pi/pi-coding-agent/edit/payload-scope", TUI = "@oh-my-pi/pi-coding-agent/tools/output-meta-format", UTILS = "@oh-my-pi/pi-utils";
// OMP resolves its own packages for an extension only when the specifier is written out.
const MODULES = {
	[NATIVES]: () => import("@oh-my-pi/pi-natives"),
	[UTILS]: () => import("@oh-my-pi/pi-utils"),
	[TUI]: () => import("@oh-my-pi/pi-coding-agent/tools/output-meta-format"),
	[PLACE]: () => import("@oh-my-pi/pi-coding-agent/edit/payload-scope"),
};
const slashes = path => path.replace(/\\/g, "/");
const rel = (root, path) => slashes(relative(root, resolve(root, path)));
const answer = (text, isError) => ({ content: [{ type: "text", text }], details: undefined, ...(isError && { isError }) });
// Caught errors go to the OMP log (~/.omp/logs): the turn goes on, the trace stays.
let warn = () => {};

// ---- Cursor-style file tools ----

const SPECIAL = /\.(?:zip|jar|apk|whl|vsix|tar|tgz|gz|bz2|xz|zst|7z|rar|iso|cab|cpio|rpm|deb|ar|lzh|arj|asar|db|sqlite3?|pdf|docx?|xlsx?|pptx?|ipynb|png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif|ico|svgz?|mp4|m4v|mov|webm|mkv|avi)$/i;
const nativeGlobPattern = (pattern, directory) => (!directory ? /^www\.|[;:]/i : /^(?:[a-z][a-z0-9+.-]*:\/\/|local:\/)|[\\/]local:\/\/(?=[^/]|$)/i).test(pattern);
const absolute = (cwd, path) => resolve(cwd, (path || ".").replace(/^~(?=\/|$)/, homedir()));
// An existing literal wins over selector, list and mask syntax.
const nativeAddress = path => path != null && (typeof path !== "string" || /^[a-z][a-z0-9+.-]*:\/\//i.test(path) || SPECIAL.test(path));
function localStat(path, cwd) {
	if (nativeAddress(path)) return;
	try {
		const info = statSync(absolute(cwd, path), { throwIfNoEntry: false });
		if (info?.isFile() || info?.isDirectory()) return info;
	} catch {}
}

// The captured native tool already adds its notice; the outer OMP wrapper adds it again.
const delegated = async (ctx, params, signal, onUpdate, load) => {
	const result = await ctx.invokeTool(params, { signal, onUpdate }), meta = result.details?.meta;
	if (!meta) return result;
	const { stripOutputNotice } = await load(TUI), content = [...result.content], at = content.findLastIndex(block => block.type === "text");
	if (at >= 0) content[at] = { ...content[at], text: stripOutputNotice(content[at].text, meta) };
	return { ...result, content };
};
const integer = (value, min = 0) => value === undefined || (Number.isSafeInteger(value) && value >= min);

// Our own file branches wait for earlier non-read calls; the native tools do it themselves on delegation.
async function waitEarlier(ctx, signal, load) {
	const earlier = ctx.toolContext?.toolCall?.earlierSettled?.(call => call.effect !== "read");
	if (earlier) await (await load(UTILS)).untilAborted(signal, earlier);
}

// The native preview of one line over the budget.
const PARTIAL = /^\n\n\[Showing line \d+ \(partial, [^\n]+\); file not scanned to EOF\]$/;

async function runRead(params, ctx, signal, onUpdate, load) {
	const { path, rev, offset, limit } = params;
	// OMP 19.8.16 read has no `rev` and silently answers with the working file.
	// A `null` or empty `rev` names no revision.
	if (rev) return answer(texts.readRev, true);
	if (offset === undefined && limit === undefined) return delegated(ctx, params, signal, onUpdate, load);
	if (!integer(offset, -Number.MAX_SAFE_INTEGER) || offset === 0 || !integer(limit, 1)) return answer("offset must be a non-zero integer; limit must be a positive integer", true);
	const start = offset ?? 1, range = start < 0 ? `${start}` : `${start}-${limit === undefined ? "" : start + limit - 1}`;
	await waitEarlier(ctx, signal, load);
	// Elsewhere OMP itself turns offset and limit into a selector, but not for a `;` list and not a tail with a limit.
	const native = () => delegated(ctx, path.includes(";") ? { path: path.split(";").map(part => `${part}:${range}`).join(";") } : start < 0 ? { path, offset } : params, signal, onUpdate, load);
	const info = localStat(path, ctx.cwd);
	if (!info?.isFile()) return native();
	if (!info.size) return delegated(ctx, { path }, signal, onUpdate, load);
	const result = await delegated(ctx, { path: `${absolute(ctx.cwd, path)}:raw:${range}` }, signal, onUpdate, load);
	const { details } = result, display = details?.displayContent;
	// Past the end and in a cut line there are no whole lines to number: the native answer says it.
	if (result.isError || !display?.lineNumbers?.length || details.truncation?.firstLineExceedsLimit || PARTIAL.test(result.content[0].text.slice(display.text.length))) return result;
	// Raw shows a binary file as it is; without raw OMP names it.
	if (/[\0\uFFFD]/.test(display.text)) {
		const named = await native();
		// A valid text may hold U+FFFD itself: then OMP shows lines, and ours are the exact ones.
		if (display.text.includes("\0") || !named.details?.displayContent) return named;
	}
	// An open native raw range can count its terminal LF as an extra display row.
	const shown = display.lineNumbers.filter(n => n <= (details.totalLines ?? Infinity)).slice(0, limit), text = display.text.split("\n").slice(0, shown.length);
	const body = shown.map((line, i) => `${line}:${text[i].replace(/\r$/, "")}`).join("\n");
	const next = shown.at(-1) + 1, remaining = (details.totalLines ?? Infinity) - next + 1;
	const footer = remaining > 0 ? `\n[${Number.isFinite(remaining) ? `${remaining} more lines. ` : ""}Use offset=${next} to continue]` : "";
	// A raw read keeps the native notices, the git conflict hint among them, out of its text.
	const notes = (details.notes ?? []).map(note => `\n${note}`).join("");
	return { ...result, content: [{ type: "text", text: `${body}${footer}${notes}` }], details: { ...details, displayContent: { ...display, lineNumbers: shown, text: text.join("\n") }, raw: false, rowPrefixes: true, readTarget: { path, sel: start < 0 ? `${shown[0]}-${shown.at(-1)}` : range } } };
}

const globMask = pattern => pattern.replace(/^(?:\.\/)*(\*\*\/)?/, "**/");

async function delegateGlob(args, ctx, signal, onUpdate, load) {
	const { limit } = args;
	if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) return answer("Limit must be a positive number", true);
	const native = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));
	if (limit !== undefined) native.limit = Math.max(1, Math.floor(limit));
	return delegated(ctx, native, signal, onUpdate, load);
}

async function runGlob(params, ctx, signal, onUpdate, load) {
	const { glob_pattern: pattern, target_directory, path, hidden, gitignore, limit } = params, directory = target_directory || undefined;
	if (path !== undefined) {
		if (pattern !== undefined || directory !== undefined) return answer("Use path for native glob, or glob_pattern and target_directory.", true);
		return delegateGlob({ path, hidden, gitignore, limit }, ctx, signal, onUpdate, load);
	}
	if (!pattern) return delegateGlob({ path: directory, hidden, gitignore, limit }, ctx, signal, onUpdate, load);
	const local = !nativeGlobPattern(pattern, directory);
	if (local) await waitEarlier(ctx, signal, load);
	if (!local || !localStat(directory, ctx.cwd)?.isDirectory()) {
		if (directory && nativeGlobPattern(pattern)) return answer("Use path for a native address or path list.", true);
		const mask = nativeGlobPattern(pattern) ? pattern : globMask(pattern);
		return delegateGlob({ path: directory ? `${directory.replace(/\/$/, "")}/${mask}` : mask, hidden, gitignore, limit }, ctx, signal, onUpdate, load);
	}
	const root = absolute(ctx.cwd, directory);
	if (root === dirname(root)) return answer("Searching from root directory '/' is not allowed", true);
	if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) return answer("Limit must be a positive number", true);
	const natives = await load(NATIVES);
	const result = await natives.glob({
		path: root, pattern: globMask(pattern), fileType: natives.FileType.File,
		hidden: hidden !== false, gitignore: gitignore !== false, sortByMtime: true, timeoutMs: TIMEOUT_MS, signal,
	});
	const files = result.matches.map(match => match.path), output = [`Result of search in '${directory ?? "."}' (total ${files.length} files):`];
	const shown = files.slice(0, Math.min(500, Math.max(1, Math.floor(limit ?? 500))));
	output.push(...shown.map(file => `- ${file}`));
	if (shown.length < files.length) output.push(`... ${files.length - shown.length} more files ... (Do a more specific search if needed)`);
	return answer(output.join("\n"));
}

// A page holds whole matching entries; overlapping context rows appear only once.
function grepPage(matches, cwd, root, offset, limit, before, after) {
	const files = new Map(), entries = [];
	for (const match of matches) {
		const full = resolve(root, match.path), file = files.get(full) ?? { path: rel(cwd, full), rows: new Map() };
		files.set(full, file);
		const parts = match.line.split(/\r?\n/);
		for (const row of [...(match.contextBefore ?? []), ...(match.contextAfter ?? [])]) if (!file.rows.has(row.lineNumber)) file.rows.set(row.lineNumber, row.line);
		parts.forEach((line, i) => file.rows.set(match.lineNumber + i, line));
		entries.push({ file, start: match.lineNumber, end: match.lineNumber + parts.length - 1 });
	}
	const page = new Map();
	let used = 0, taken = 0, index = offset, partial = false;
	for (; index < entries.length && (limit === undefined || taken < limit); index++) {
		const entry = entries[index], rows = page.get(entry.file) ?? new Map(), add = [];
		const low = Math.max(1, entry.start - before), high = entry.end + after;
		if (high - low < entry.file.rows.size) {
			for (let n = low; n <= high; n++) if (entry.file.rows.has(n) && !rows.has(n)) add.push([n, entry.file.rows.get(n)]);
		} else for (const [n, text] of entry.file.rows) if (n >= low && n <= high && !rows.has(n)) add.push([n, text]);
		const cost = add.reduce((n, [number, text]) => n + String(number).length + text.length + 5, page.has(entry.file) ? 0 : entry.file.path.length + 10);
		if (taken && used + cost > 14500) break;
		if (!taken && cost > 14500) {
			add.sort((a, b) => Number(b[0] >= entry.start && b[0] <= entry.end) - Number(a[0] >= entry.start && a[0] <= entry.end));
			let room = 14000;
			for (const [n, text] of add) {
				if (room < 50) break;
				const short = text.length + 25 > room, shown = short ? `${text.slice(0, room - 40)}... [line truncated; use read]` : text;
				rows.set(n, { text: shown, match: n >= entry.start && n <= entry.end });
				room -= shown.length + String(n).length + 5;
			}
			page.set(entry.file, rows);
			taken++;
			partial = true;
			break;
		}
		for (const [number, text] of add) rows.set(number, { text, match: false });
		for (let number = entry.start; number <= entry.end; number++) if (rows.has(number)) rows.get(number).match = true;
		page.set(entry.file, rows);
		used += cost;
		taken++;
	}
	return { page, taken, total: entries.length, partial };
}

async function runGrep(params, ctx, signal, onUpdate, load) {
	const { pattern, path, gitignore, output_mode: mode = "content" } = params;
	const local = params.case === undefined && params.skip === undefined && !nativeAddress(path);
	if (local) await waitEarlier(ctx, signal, load);
	const target = local && localStat(path, ctx.cwd);
	if (!target) {
		// The native search has fewer parameters: it runs without the others and the answer names them.
		const skipped = ["glob", "type", "output_mode", "-A", "-B", "-C", "head_limit", "offset", "multiline"].filter(key => params[key] !== undefined && params[key] !== "content");
		const result = await delegated(ctx, params["-i"] ? { ...params, case: false } : params, signal, onUpdate, load);
		return skipped.length ? { ...result, content: [...result.content, { type: "text", text: `[Native grep ran without ${skipped.join(", ")}.]` }] } : result;
	}
	if (!pattern?.trim()) return answer("pattern must not be empty", true);
	for (const key of ["-A", "-B", "-C", "head_limit", "offset"]) if (!integer(params[key])) return answer(`${key} must be a non-negative integer`, true);
	const root = absolute(ctx.cwd, path), before = params["-B"] ?? params["-C"] ?? 0, after = params["-A"] ?? params["-C"] ?? 0;
	const offset = params.offset ?? 0, limit = params.head_limit || undefined, natives = await load(NATIVES);
	const multiline = params.multiline === true || pattern.includes("\n") || pattern.includes("\\n");
	if (params.glob && target.isFile()) {
		const exclude = params.glob.startsWith("!"), glob = new Bun.Glob(exclude ? params.glob.slice(1) : params.glob);
		if (exclude === (glob.match(basename(root)) || glob.match(rel(ctx.cwd, root)))) return answer(`<workspace_result workspace_path="${ctx.cwd}">\nNo matching files${multiline ? "\nMultiline search checks at most the first 4 MiB of each file." : ""}\n</workspace_result>`);
	}
	const result = await natives.grep({
		pattern: params.multiline ? `(?s)${pattern}` : pattern, path: root, glob: params.glob, type: params.type, ignoreCase: params["-i"] === true,
		multiline, hidden: true, gitignore: gitignore !== false,
		mode: mode === "files_with_matches" ? "filesWithMatches" : mode,
		contextBefore: mode === "content" ? before : 0, contextAfter: mode === "content" ? after : 0,
		maxCount: mode === "content" ? offset + 2500 : undefined, timeoutMs: TIMEOUT_MS, signal,
	});
	const { matches } = result, head = `<workspace_result workspace_path="${ctx.cwd}">`, output = [head];
	let total, taken;
	if (mode === "content") {
		const page = grepPage(matches, ctx.cwd, root, offset, limit, before, after);
		total = page.total;
		taken = page.taken;
		for (const [file, rows] of page.page) {
			if (output.length > 1) output.push("");
			output.push(`[${file.path}]`);
			for (const [number, row] of [...rows].sort((a, b) => a[0] - b[0])) output.push(`  ${number}${row.match ? ":" : "-"}${row.text}`);
		}
		if (page.partial) output.push("[A line or context was truncated. Use read for the full lines.]");
	} else {
		total = matches.length;
		const chosen = matches.slice(offset, limit === undefined ? undefined : offset + limit);
		taken = 0;
		for (const match of chosen) {
			const file = rel(ctx.cwd, resolve(root, match.path)), line = mode === "count" ? `${file}:${match.matchCount}` : file;
			if (taken && output.join("\n").length + line.length > 14500) break;
			output.push(line);
			taken++;
		}
	}
	// A directory walk and a multiline search see only the first 4 MiB of a large file.
	if (!taken) output.push(multiline || target.isDirectory() ? total ? "No more results in searched content" : "No matches in searched content" : "No matches found");
	if (offset + taken < total || result.limitReached) output.push(`[Showing ${taken} of at least ${Math.max(total, offset + taken + 1)} matching ${mode === "content" ? "lines" : "files"}. Use offset=${offset + taken} to see more, or narrow the search.]`);
	if (multiline) output.push("Multiline search checks at most the first 4 MiB of each file; matches beyond that window are not shown.");
	else if (target.isDirectory()) output.push("Directory search checks at most the first 4 MiB of each file; search a large file by its own path to read it whole.");
	if (result.literalFallback) output.push(`[Invalid regex (${result.literalFallback}); searched as literal text]`);
	if (result.skippedOversized) output.push(`[Skipped ${result.skippedOversized} unreadable large files.]`);
	if (result.binaryMatches?.length) output.push(`[Binary files also match: ${result.binaryMatches.join(", ")}]`);
	output.push("</workspace_result>");
	return answer(output.join("\n"));
}

// The two forms of an `edit` input, cut at their file headers.
const FILE_HEADER = /^(?:@@:open|\*\*\* Update File:) (.*)/;
const sections = input => input.split(/^\s*@@:open /.test(input) ? /^(?=@@:open )/m : /^(?=\*\*\* (?:Update File: |End Patch))/m);

// ---- texts ----

const canon = name => name.replace(/^_/, "");
// Flat and nested `function` tools. Claude gets a tool changed mid-chat as a definition inside a message.
// With inline tool descriptors OMP sends no descriptions and keeps the native texts in the system prompt: nothing to replace.
const changedTools = payload => (payload?.messages ?? []).flatMap(({ content }) => Array.isArray(content) ? content.map(block => block?.tool?.definition) : []);
const toolsOf = payload => [...(payload?.tools ?? []), ...changedTools(payload)].map(tool => tool?.function ?? tool).filter(tool => typeof tool?.name === "string" && tool.description);

/** Our texts in the native definitions; a second pass over the same ones changes nothing. */
function rewrite(tools) {
	for (const tool of tools) {
		const name = canon(tool.name);
		if (!Object.hasOwn(texts.tools, name)) continue;
		// `edits`: old, new and the schema field the pair needs. `add`: lines under the first one.
		// `start`: our text in place of the native one, up to the native marker `from`.
		// Crutch, OMP 19.8.16: the `wake` lines of prompts/tools/task.md are never rendered (task/index.ts passes no asyncEnabled).
		const { edits = [], add, start, from } = texts.tools[name], fields = (tool.parameters ?? tool.input_schema)?.properties;
		let text = tool.description;
		for (const [old, now, field] of edits) if ((!field || fields?.[field]) && (!now || !text.includes(now))) text = text.replaceAll(old, () => now);
		if (add && !text.includes(add)) text = text.replace(/\n|$/, end => `\n${add}${end}`);
		if (start && !text.startsWith(start)) text = start + (from ? text.slice(Math.max(text.indexOf(from), 0)) : "");
		tool.description = text;
	}
}

// ---- subagents ----

// A start of a hidden subagent in code, not the word in a string, a template or a comment.
// A textual guard, not a sandbox: aliases and file-loaded code pass.
const LITERAL = /(["'])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\[\s\S]|[^\\`])*`|\/\/.*|\/\*[\s\S]*?\*\//g;
// The cell's own function of that name; one of an earlier cell shows only as `f(a, agent(x))`.
const OWN = /\bfunction\s+agent\b|\bagent\s*=\s*(?:async\s*)?(?:function\b|\w+\s*=>|\([^()]*\)\s*=>)/;
const SPAWN = /(?<![.\w$]|,\s*(?=agent\(\w+\)))(?:agent|workpool)\s*\(/;
const spawns = code => {
	const bare = String(code).replace(LITERAL, text => (text[0] === "`" ? text.match(/\$\{[^}]*\}/g) ?? [] : []).join(" "));
	return SPAWN.test(bare) && !OWN.test(bare);
};
// Greedy head: only the last stock tip is replaced, a tip quoted inside a report stays.
const TIP = /([\s\S]*)\n\nTip: this call spawned \d+ generic workers \([^\n]+\)\. Check the agent list for a closer specialist type[^\n]*/;

// ---- whole-file mark ----

const marked = new WeakSet();

/** The content with `[whole file: N lines]`, only when the shown lines cover an ordinary text file. */
function wholeFile(event) {
	const details = event.details, shown = details?.displayContent?.lineNumbers;
	if (canon(event.toolName) !== "read" || event.isError || !Array.isArray(shown)) return;
	const meta = details.meta ?? {};
	// Some multi-range reads carry no line count; count the working file.
	// Other reads without a count did not reach the end. A large file is not read for this.
	let total = details.totalLines;
	try {
		const file = meta.source?.type === "path" && /:[^:/\\]*,/.test(event.input?.path) && meta.source.value;
		if (total === undefined && file && statSync(file).size <= MAX_FILE_BYTES) total = readFileSync(file, "utf8").replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length;
	} catch (error) { warn("whole file count", error); }
	if (!Number.isInteger(total)) return;
	if (details.isDirectory || details.truncation?.truncated || meta.truncation || meta.limits?.columnTruncated || details.summary !== undefined || details.spotlight) return;
	// Web pages, internal addresses (`skill://`) and query answers (`a.json?q=`) are not ordinary files.
	if (/url|internal/.test(meta.source?.type) || event.input?.path?.includes("?") || shown.some((n, i) => n !== i + 1) || shown.at(-1) < total || marked.has(details)) return;
	const at = event.content.findLastIndex(block => block.type === "text");
	if (at < 0 || event.content.some(block => block.type === "image")) return;
	marked.add(details);
	const text = event.content[at].text, content = [...event.content];
	content[at] = { ...content[at], text: `${text && !text.endsWith("\n") ? `${text}\n` : text}[whole file: ${details.fileSize === 0 ? 0 : total} lines]` };
	return content;
}

/** `load` imports an OMP module; tests replace it. */
export default function rqwBaseTools(pi, load = name => MODULES[name]()) {
	warn = (where, error) => void pi.logger.warn(`rqw-base-tools: ${where}`, { error: String(error?.stack ?? error) });
	const z = pi.zod, text = z.string().optional(), flag = z.boolean().optional();
	const int = z.number().int(), nonnegative = int.min(0).max(Number.MAX_SAFE_INTEGER).optional();
	pi.on("session_start", (_event, ctx) => {
		// On Windows the VSIX brings the OMP of its pin. Without dots: the version gate allows only the current one there.
		const tested = process.platform === "win32" ? "19_8_14".replaceAll("_", ".") : "19.8.16";
		if (pi.pi.VERSION !== tested && ctx.agent?.kind === "main") ctx.ui.notify(`OMP ${pi.pi.VERSION}, а харнес проверен на ${tested}`, "warning");
	});

	pi.registerTool({
		name: "grep", label: "grep", loadMode: "discoverable", strict: false,
		approval: "read",
		description: texts.grep,
		parameters: z.object({
			pattern: z.string(), path: text, glob: text, type: text, output_mode: z.enum(["content", "files_with_matches", "count"]).optional(),
			"-A": nonnegative, "-B": nonnegative, "-C": nonnegative, "-i": flag, head_limit: nonnegative, offset: nonnegative, multiline: flag,
			case: flag, gitignore: flag, skip: z.number().nullable().optional(),
		}),
		execute: (_id, params, signal, onUpdate, ctx) => runGrep(params, ctx, signal, onUpdate, load),
	});
	pi.registerTool({
		name: "glob", label: "glob", loadMode: "essential", strict: false,
		approval: "read",
		description: texts.glob,
		parameters: z.object({ glob_pattern: text, target_directory: text, path: text, hidden: flag, gitignore: flag, limit: z.number().positive().optional() }),
		execute: (_id, params, signal, onUpdate, ctx) => runGlob(params, ctx, signal, onUpdate, load),
	});
	pi.registerTool({
		name: "read", label: "read", loadMode: "essential", readsSkillUris: true, strict: false,
		approval: "read",
		docTopics: () => new pi.pi.ReadTool({ settings: pi.pi.settings }).docTopics(),
		description: texts.read,
		parameters: z.object({ path: z.string(), offset: z.union([int.min(-Number.MAX_SAFE_INTEGER).max(-1), int.min(1).max(Number.MAX_SAFE_INTEGER)]).optional(), limit: int.min(1).max(Number.MAX_SAFE_INTEGER).optional() }),
		execute: (_id, params, signal, onUpdate, ctx) => runRead(params, ctx, signal, onUpdate, load),
	});

	// Only tool definitions change: messages stay as they are.
	pi.on("before_provider_request", event => {
		rewrite(toolsOf(event.payload));
		return event.payload;
	});

	// Crutch, OMP 19.8.16: one file of another repository cancels a whole `edit`. Such files leave the call, its answer names them.
	const skipped = new Map();
	pi.on("tool_call", async ({ toolName, toolCallId, input }, ctx) => {
		if (canon(toolName) === "eval" && spawns(input?.code)) return { block: true, reason: texts.evalBlocked };
		if (canon(toolName) !== "edit" || typeof input?.input !== "string") return;
		const parts = sections(input.input), path = part => FILE_HEADER.exec(part)?.[1].trim(), files = parts.map(path).filter(Boolean);
		if (files.length < 2) return;
		const { requireOnePlace } = await load(PLACE);
		const together = (...targets) => { try { requireOnePlace(targets, ctx.cwd, "", ""); return true; } catch { return false; } };
		if (together(...files)) return;
		// The files of our project stay; without any, those beside the first file.
		const base = [join(ctx.cwd, "_"), files[0]].find(place => files.some(file => together(place, file)));
		const foreign = files.filter(file => !together(base, file));
		skipped.set(toolCallId, foreign);
		return { input: { input: parts.filter(part => !foreign.includes(path(part))).join("") } };
	});

	pi.on("tool_result", event => {
		const files = skipped.get(event.toolCallId);
		if (files) {
			skipped.delete(event.toolCallId);
			return { content: [...event.content, { type: "text", text: `[Not edited: ${files.join(", ")}. Files of another repository need their own edit call.]` }] };
		}
		if (canon(event.toolName) === "task") {
			const at = event.content.findLastIndex(part => part.type === "text" && TIP.test(part.text));
			return at < 0 ? undefined : { content: event.content.with(at, { ...event.content[at], text: event.content[at].text.replace(TIP, `$1\n\n${texts.taskTip}`) }) };
		}
		const content = wholeFile(event);
		if (content) return { content };
	});
}
