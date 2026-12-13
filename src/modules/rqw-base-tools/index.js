// RQW Base Tools: Cursor-style file tools over OMP, texts and guards.
// Marked workaround: the OMP engine and internal helper modules are imported from an
// extension. OMP has no standard way for it; the guard checks these exports.
// The native tool classes come from the public `pi.pi` barrel.

import { isUtf8 } from "node:buffer";
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import reference from "./rqw-base-tools.reference.json";
import texts from "./rqw-base-tools.texts.json";

const TIMEOUT_MS = 30000, MAX_FILE_BYTES = 4 * 1024 * 1024;
const NATIVES = "@oh-my-pi/pi-natives", OMP = "@oh-my-pi/pi-coding-agent/", TUI = "@oh-my-pi/pi-coding-agent/tools/output-meta-format";
// OMP resolves its own packages for an extension only when the specifier is written out.
const MODULES = {
	[NATIVES]: () => import("@oh-my-pi/pi-natives"),
	[TUI]: () => import("@oh-my-pi/pi-coding-agent/tools/output-meta-format"),
	[`${OMP}config/registry`]: () => import("@oh-my-pi/pi-coding-agent/config/registry"),
	[`${OMP}tools/approval-cache`]: () => import("@oh-my-pi/pi-coding-agent/tools/approval-cache"),
	[`${OMP}tools/approval-targets`]: () => import("@oh-my-pi/pi-coding-agent/tools/approval-targets"),
};
const slashes = path => path.replace(/\\/g, "/");
const rel = (root, path) => slashes(relative(root, resolve(root, path)));
// The file the engine works on: links resolved as far as the path exists.
const real = path => {
	try { return realpathSync.native(path); } catch {}
	const up = dirname(path);
	return up === path ? path : join(real(up), basename(path));
};
const answer = (text, isError) => ({ content: [{ type: "text", text }], details: undefined, ...(isError && { isError }) });
// Caught errors go to the OMP log (~/.omp/logs): the turn goes on, the trace stays.
let warn = () => {};
const settings = async (pi, load, keys) => {
	try {
		const { lookup } = await load(`${OMP}config/registry`);
		return Object.fromEntries(keys.map(key => [key, lookup(key)?.get(pi.pi.settings)]));
	} catch (error) { warn("settings read", error); }
};

// ---- Cursor-style file tools ----

const SPECIAL = /\.(?:zip|jar|apk|whl|vsix|tar|tgz|gz|bz2|xz|zst|7z|rar|iso|cab|cpio|rpm|deb|ar|lzh|arj|asar|db|sqlite3?|pdf|docx?|xlsx?|pptx?|ipynb|png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif|ico|svgz?|mp4|m4v|mov|webm|mkv|avi)$/i;
const nativeGlobPattern = (pattern, directory) => (!directory ? /^www\.|[;:]/i : /^(?:[a-z][a-z0-9+.-]*:\/\/|local:\/)|[\\/]local:\/\/(?=[^/]|$)/i).test(pattern);
const absolute = (cwd, path) => resolve(cwd, (path || ".").replace(/^~(?=\/|$)/, homedir()));
// An existing literal wins over selector, list and mask syntax.
const nativeAddress = path => path != null && (typeof path !== "string" || /^[a-z][a-z0-9+.-]*:\/\//i.test(path) || SPECIAL.test(path));
function localStat(path, cwd, bigint = false) {
	if (nativeAddress(path)) return;
	try {
		const info = statSync(absolute(cwd, path), { bigint, throwIfNoEntry: false });
		if (info?.isFile() || info?.isDirectory()) return info;
	} catch {}
}

const stamp = path => statSync(path, { bigint: true, throwIfNoEntry: false });
const unchanged = (a, b) => b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const nativeGrep = args => args?.case !== undefined || args?.skip !== undefined;
// The captured native tool already adds its notice; the outer OMP wrapper adds it again.
const delegated = async (ctx, params, signal, onUpdate, load) => {
	const result = await ctx.invokeTool(params, { signal, onUpdate }), meta = result.details?.meta;
	if (!meta) return result;
	const { stripOutputNotice } = await load(TUI), content = [...result.content], at = content.findLastIndex(block => block.type === "text");
	if (at >= 0) content[at] = { ...content[at], text: stripOutputNotice(content[at].text, meta) };
	return { ...result, content };
};
const integer = (value, min = 0) => value === undefined || (Number.isSafeInteger(value) && value >= min);

async function lineCount(path, bytes, length, signal) {
	let lines = 0, last;
	for await (const chunk of bytes ? [bytes] : createReadStream(path, { end: length - 1, signal })) {
		for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, at + 1)) lines++;
		last = chunk.at(-1);
	}
	return lines + Number(last !== 10);
}

// Native local read ignores cancellation inside its file window; stop waiting on abort.
async function abortable(signal, run) {
	if (!signal) return run();
	signal.throwIfAborted();
	let abort;
	const cancelled = new Promise((_, reject) => {
		abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
	});
	try { return await Promise.race([run(), cancelled]); }
	finally { signal.removeEventListener("abort", abort); }
}

// Our own file branches wait for earlier non-read calls; the native tools do it themselves on delegation.
function waitEarlier(ctx, signal) {
	const earlier = ctx.toolContext?.toolCall?.earlierSettled?.(call => call.effect !== "read");
	return earlier && abortable(signal, () => earlier);
}

async function runRead(params, ctx, signal, onUpdate, load) {
	const { path, rev, offset, limit } = params;
	if (rev !== undefined && (offset !== undefined || limit !== undefined)) return answer("With rev, use a line selector in path instead of offset or limit.", true);
	if (offset === undefined && limit === undefined) return delegated(ctx, params, signal, onUpdate, load);
	if (!integer(offset, -Number.MAX_SAFE_INTEGER) || offset === 0 || !integer(limit, 1)) return answer("offset must be a non-zero integer; limit must be a positive integer", true);
	signal?.throwIfAborted();
	if (typeof ctx.invokeTool !== "function") throw new Error("Native read is unavailable.");
	await waitEarlier(ctx, signal);
	const full = absolute(ctx.cwd, path), info = localStat(path, ctx.cwd, true);
	if (!info?.isFile()) return answer(texts.readRangeTarget, true);
	if (info.size === 0n) return delegated(ctx, { path }, signal, onUpdate, load);
	const length = Number(info.size), small = length <= MAX_FILE_BYTES;
	const bytes = Buffer.from(await Bun.file(full).slice(0, small ? length : 65536).arrayBuffer());
	if (bytes.includes(0) || (small && !isUtf8(bytes))) return answer(texts.readRangeTarget, true);
	const total = offset < 0 ? await lineCount(full, small ? bytes : undefined, length, signal) : undefined;
	const start = offset < 0 ? Math.max(1, total + offset + 1) : offset ?? 1;
	const end = limit === undefined ? "" : Math.min(Number.MAX_SAFE_INTEGER, start + limit - 1);
	const selected = `${full}:raw:${start}-${end}`;
	if (existsSync(selected)) return answer("Read selector conflicts with a literal file.", true);
	const result = await abortable(signal, () => delegated(ctx, { path: selected }, signal, onUpdate, load));
	if (!unchanged(info, stamp(full))) return answer("File changed during read; retry.", true);
	const details = result.details, display = details?.displayContent, block = result.content?.[0];
	const eof = !result.isError && details?.raw && !details.displayContent && block?.type === "text" && /^Line \d+ is beyond end of file \((\d+) lines total\)\./.exec(block.text);
	if (eof) return answer(texts.readPastEnd.replace("{line}", start).replace("{total}", eof[1]));
	if (result.isError || !display?.lineNumbers?.length || block?.type !== "text" || details.truncation?.firstLineExceedsLimit || /^\n\n\[Showing line \d+ \(partial, [^\n]+\); file not scanned to EOF\]$/.test(block.text.slice(display.text.length))) return result;
	if (!details.raw || details.fileSize !== length || details.meta?.source?.type !== "path" || real(details.meta.source.value) !== real(full)) return result;
	// An open native raw range can count its terminal LF as an extra display row.
	const shown = display.lineNumbers.filter(n => n > 0 && n <= (details.totalLines ?? Infinity));
	if (!shown.length) return result;
	const text = display.text.split("\n").slice(0, shown.length);
	const body = shown.map((line, i) => `${line}:${text[i].replace(/\r$/, "")}`).join("\n");
	const next = shown.at(-1) + 1, remaining = (details.totalLines ?? total ?? Infinity) - next + 1;
	const footer = remaining > 0 ? `\n[${Number.isFinite(remaining) ? `${remaining} more lines. ` : ""}Use offset=${next} to continue]` : "";
	return { ...result, content: [{ type: "text", text: `${body}${footer}` }], details: { ...details, displayContent: { ...display, lineNumbers: shown, text: text.join("\n") }, raw: false, rowPrefixes: true } };
}

const globMask = pattern => pattern.replace(/^(?:\.\/)*(\*\*\/)?/, "**/");
const globArgs = args => {
	const { path, target_directory: directory, glob_pattern: pattern } = args ?? {};
	if (path !== undefined || !pattern) return { path: path ?? (directory || undefined) };
	const mask = nativeGlobPattern(pattern) ? pattern : globMask(pattern);
	return { path: directory ? `${directory.replace(/\/$/, "")}/${mask}` : mask };
};
const globRoot = ({ path, target_directory: directory, glob_pattern: pattern }, cwd) =>
	path === undefined && pattern && !nativeGlobPattern(pattern, directory) && localStat(directory, cwd)?.isDirectory() ? absolute(cwd, directory || ".") : undefined;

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
	if (!nativeGlobPattern(pattern, directory)) await waitEarlier(ctx, signal);
	const root = globRoot(params, ctx.cwd);
	if (!root) {
		if (directory && nativeGlobPattern(pattern)) return answer("Use path for a native address or path list.", true);
		return delegateGlob({ ...globArgs(params), hidden, gitignore, limit }, ctx, signal, onUpdate, load);
	}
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
	const local = !nativeGrep(params) && !nativeAddress(path);
	if (local) await waitEarlier(ctx, signal);
	const target = local && localStat(path, ctx.cwd);
	if (!target) {
		const extra = Object.keys(params).filter(key => params[key] !== undefined && !["pattern", "path", "case", "gitignore", "skip"].includes(key));
		if (extra.length) return answer(`Native grep does not support ${extra.join(", ")}.`, true);
		return delegated(ctx, params, signal, onUpdate, load);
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
		maxCount: mode === "content" ? Math.max(100000, offset + 1000) : undefined, timeoutMs: TIMEOUT_MS, signal,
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
	if (!taken) output.push(multiline ? total ? "No more results in searched content" : "No matches in searched content" : "No matches found");
	if (offset + taken < total || result.limitReached) output.push(`[Showing ${taken} of at least ${Math.max(total, offset + taken + 1)} matching ${mode === "content" ? "lines" : "files"}. Use offset=${offset + taken} to see more, or narrow the search.]`);
	if (multiline) output.push("Multiline search checks at most the first 4 MiB of each file; matches beyond that window are not shown.");
	if (result.skippedOversized) output.push(`[Skipped ${result.skippedOversized} unreadable large files.]`);
	if (result.binaryMatches?.length) output.push(`[Binary files also match: ${result.binaryMatches.join(", ")}]`);
	output.push("</workspace_result>");
	return answer(output.join("\n"));
}

// ---- texts and guard ----

const canon = name => name.replace(/^_/, "");
// Every wire form: flat, nested `function`, Google `functionDeclarations`, Bedrock `toolSpec`. With inline tool descriptors
// OMP sends no descriptions and keeps the native texts in the system prompt: nothing to check or replace.
const toolsOf = payload => [payload, payload?.tools, payload?.functions, payload?.config?.tools, payload?.request?.tools, payload?.toolConfig?.tools].filter(Array.isArray).flat()
	.flatMap(tool => tool?.functionDeclarations ?? [tool?.function ?? tool?.toolSpec ?? tool]).filter(tool => typeof tool?.name === "string" && tool.description);
// OMP lists its shell builtins in bash (prompts/tools/bash.md): the list follows the platform, not a change.
// OMP 19.5.1 adds these two lines after notify only when the session can manage services.
const SERVICES = "- `o2ctl services add <name> <pid|%job>` adopts a job you intentionally backgrounded. NEVER adopt another tool's self-managed daemon.\n- `o2ctl services list`, `status <name>`, `logs <name> [--lines N]`, `restart <name>`, `stop <name>`, `detach <name>` (unregisters an adopted service without stopping it).\n";
const SERVICE_SECTION = "Long-lived services:\n- Use `name` for a supervised server, `ready` to await startup. No command `timeout`; pty defaults true.\n- ready needs log regex or port (both if given); host defaults localhost, ready.timeout 30s.\n- `notify` (regex) sends each matching output line as a follow-up while the service runs.\n";
const BUILTINS = /^In-process builtins, ahead of PATH: .*$/m;
const native = text => {
	text = String(text).replace(BUILTINS, "");
	return (text.startsWith("Persistent bash") ? text.replace(SERVICE_SECTION + SERVICES, SERVICE_SECTION) : text).trim();
};

/** The first native tool or setting that moved away from the reference. */
function checkReference(tools, current, isChild) {
	const byName = new Map(tools.map(tool => [canon(tool.name), tool]));
	for (const [name, want] of Object.entries(reference.tools)) {
		const tool = byName.get(name);
		// A subagent may run without some tools.
		if (!tool && isChild) continue;
		if (!tool) return `rqw-base-tools: native ${name} is missing`;
		// `alt`: the other native forms, by edit mode and by model.
		const forms = [want, ...(want.alt ?? [])];
		if (!forms.some(form => form.description && native(tool.description) === native(form.description))) return `rqw-base-tools: native ${name} changed description`;
		// Apple and Devin send the schema as a JSON string.
		const schema = tool.parameters ?? tool.input_schema ?? tool.inputSchema?.json ?? tool.inputSchema ?? tool.parametersJsonSchema ?? tool.jsonSchemaString;
		const fields = Object.keys((typeof schema === "string" ? JSON.parse(schema) : schema)?.properties ?? tool.format ?? {}).sort().join();
		if (!forms.some(form => fields === form.fields?.join())) return `rqw-base-tools: native ${name} changed fields`;
		if (tool.nativeSchema && want.schema && JSON.stringify(tool.nativeSchema) !== JSON.stringify(want.schema)) return `rqw-base-tools: native ${name} changed schema`;
	}
	for (const [key, want] of Object.entries(current ? reference.settings : {})) {
		if (current[key] !== want) return `rqw-base-tools: setting ${key} changed`;
	}
}

async function checkEngine(load) {
	try {
		const natives = await load(NATIVES);
		for (const [name, kind] of Object.entries(reference.engine)) {
			if (typeof name.split(".").reduce((value, member) => value?.[member], natives) !== kind) return `rqw-base-tools: engine ${name} changed`;
		}
		const notice = await load(TUI);
		for (const [name, kind] of Object.entries(reference.notice)) if (typeof notice[name] !== kind) return `rqw-base-tools: notice ${name} changed`;
	} catch (error) {
		warn("engine check", error);
		return "rqw-base-tools: engine import failed";
	}
}

function rewrite(tools) {
	// A last part `{ native: marker }` is the live native text from the marker on: OMP's own lines stay OMP's.
	for (const tool of tools) {
		// OMP gives some models `edit` in the replace mode: it has its own text.
		const text = tool.description, name = canon(tool.name) === "edit" && text.includes("old_string") ? "replace" : canon(tool.name);
		if (name === "wait") tool.description = text.replace(...texts.wait);
		if (!Object.hasOwn(texts.native, name)) continue;
		const parts = [].concat(texts.native[name]), marker = parts.at(-1).native;
		const own = parts.filter(part => typeof part === "string").join("");
		// A description that already starts with our text is ours: a second pass changes nothing.
		if (!marker) tool.description = own;
		else if (!text.startsWith(own)) tool.description = own + text.slice(Math.max(text.indexOf(marker), 0));
	}
}

function rewriteEval(node) {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node.tools)) for (const item of node.tools) if (item && typeof item === "object") {
		const tool = item.function && typeof item.function === "object" ? item.function : item;
		if (typeof tool.name !== "string" || canon(tool.name) !== "eval" || typeof tool.description !== "string") continue;
		if (!tool.description.includes(texts.eval.add)) tool.description = tool.description.replace(/\n|$/, `\n${texts.eval.add}$&`);
	}
	for (const value of Object.values(node)) rewriteEval(value);
}

// ---- whole-file mark ----

const marked = new WeakSet();

/** The content with `[whole file: N lines]`, only when the shown lines cover an ordinary text file. */
function wholeFile(event) {
	const details = event.details, shown = details?.displayContent?.lineNumbers;
	if (canon(event.toolName) !== "read" || event.isError || !Array.isArray(shown)) return;
	const meta = details.meta ?? {};
	// Some multi-range reads carry no line count; count the working file only for non-revision reads.
	// Other reads without a count did not reach the end. A large file is not read for this.
	let total = details.totalLines;
	try {
		const file = details.rev === undefined && event.input?.rev === undefined && meta.source?.type === "path" && /:[^:/\\]*,/.test(event.input?.path) && meta.source.value;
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
	let session, keys, builtins;
	pi.on("session_start", async (_event, ctx) => {
		session = ctx.sessionManager;
		keys = { ...(await load(`${OMP}tools/approval-cache`)), ...(await load(`${OMP}tools/approval-targets`)) };
		const toolSession = { get cwd() { return session.getCwd(); }, settings: pi.pi.settings, hasEditTool: true, getSessionSpawns: () => "*" };
		try {
			const { ReadTool, GrepTool, GlobTool } = pi.pi;
			builtins = { read: new ReadTool(toolSession), grep: new GrepTool(toolSession), glob: new GlobTool(toolSession) };
		} catch (error) {
			warn("native tool import", error);
			ctx.ui?.notify?.("rqw-base-tools: native tool import failed", "warning");
		}
	});

	const tier = (name, args) => builtins?.[name]?.approval(args) ?? "exec";
	const targets = (name, args) => builtins?.[name]?.approvalCacheTargets(args);
	const cwd = () => session?.getCwd();
	const tree = root => keys.approvalTreeSearchKey(keys.approvalDirectoryKey(root));
	const grepTarget = args => !nativeGrep(args) && cwd() && localStat(args?.path, cwd());
	pi.registerTool({
		name: "grep", label: "grep", loadMode: "discoverable", strict: false,
		approval: args => grepTarget(args) ? "read" : tier("grep", args),
		approvalCacheTargets: args => {
			const target = grepTarget(args);
			if (!target) return targets("grep", args);
			const root = absolute(cwd(), args?.path);
			return [target.isDirectory() ? tree(root) : keys.approvalCacheKeyForPath(root)];
		},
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
		approval: args => cwd() && globRoot(args ?? {}, cwd()) ? "read" : tier("glob", globArgs(args)),
		approvalCacheTargets: args => {
			const root = cwd() && globRoot(args ?? {}, cwd());
			return root ? [tree(root)] : targets("glob", globArgs(args));
		},
		description: texts.glob,
		parameters: z.object({ glob_pattern: text, target_directory: text, path: text, hidden: flag, gitignore: flag, limit: z.number().positive().optional() }),
		execute: (_id, params, signal, onUpdate, ctx) => runGlob(params, ctx, signal, onUpdate, load),
	});
	pi.registerTool({
		name: "read", label: "read", loadMode: "essential", readsSkillUris: true, strict: false,
		approval: args => tier("read", args), approvalCacheTargets: args => targets("read", args),
		docTopics: () => builtins?.read?.docTopics?.() ?? {},
		description: texts.read,
		parameters: z.object({ path: z.string(), rev: text, offset: z.union([int.min(-Number.MAX_SAFE_INTEGER).max(-1), int.min(1).max(Number.MAX_SAFE_INTEGER)]).optional(), limit: int.min(1).max(Number.MAX_SAFE_INTEGER).optional() }),
		execute: (_id, params, signal, onUpdate, ctx) => runRead(params, ctx, signal, onUpdate, load),
	});

	// Only tool definitions change: messages stay as they are.
	const checked = new Set();
	pi.on("before_provider_request", async (event, ctx) => {
		const tools = toolsOf(event.payload), id = ctx.sessionManager?.getSessionId();
		const narrow = ["orchestrator", "source"].every(name => tools.some(tool => tool.name === name))
			&& tools.every(tool => ["orchestrator", "source", "report_issue"].includes(tool.name));
		if (tools.length && !narrow && !checked.has(id)) {
			checked.add(id);
			const observed = tools.map(tool => {
				const base = builtins?.[canon(tool.name)];
				if (!base) return tool;
				const schema = base.parameters.toJsonSchema();
				return { name: tool.name, description: base.description, nativeSchema: schema, parameters: schema };
			});
			const moved = checkReference(observed, await settings(pi, load, Object.keys(reference.settings)), ctx.agent?.kind === "sub") ?? await checkEngine(load);
			if (moved) ctx.ui?.notify?.(moved, "warning");
		}
		rewrite(tools);
		rewriteEval(event.payload);
		return event.payload;
	});

	pi.on("tool_result", event => {
		const content = wholeFile(event);
		if (content) return { content };
	});
}
