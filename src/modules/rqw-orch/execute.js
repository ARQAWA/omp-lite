import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { accessSync, constants, linkSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { requireThat } from "./protocol.js";

function snapshot(root, path) {
	const parts = path.split("/");
	requireThat(!/[\\:\x00-\x1f]/.test(path) && parts.every(part => part && part !== "." && part !== ".."), `Invalid project path: ${path}`);
	let full = root;
	for (const part of parts.slice(0, -1)) {
		full = join(full, part);
		requireThat(lstatSync(full).isDirectory(), `Not a project directory: ${path}`);
	}
	full = join(full, parts.at(-1));
	accessSync(dirname(full), constants.W_OK);
	const stat = lstatSync(full, { throwIfNoEntry: false });
	if (!stat) return { full, path, hash: null };
	requireThat(stat.isFile() && stat.nlink === 1, `Not an ordinary unlinked file: ${path}`);
	accessSync(full, constants.W_OK);
	const bytes = readFileSync(full);
	requireThat(isUtf8(bytes) && !bytes.includes(0), `Not UTF-8 text: ${path}`);
	return { full, path, hash: createHash("sha256").update(bytes).digest("hex"), mode: stat.mode & 0o777, text: bytes.toString() };
}

export async function authorize(ctx, input, sdk, signal) {
	const root = realpathSync.native(ctx.cwd);
	const targets = input.files.map((path, index) => ({ id: String(index + 1), ...snapshot(root, path) }));
	const keys = targets.map(({ full }) => process.platform === "linux" ? full : full.normalize().toLowerCase());
	requireThat(new Set(keys).size === targets.length, "Duplicate targets.");
	const list = [];
	for (const target of targets) {
		target.prompts = sdk.permission(target);
		if (target.hash !== null) await sdk.editable(target);
		list.push(`${target.hash === null ? "create" : "edit"} ${JSON.stringify(target.path)}`, ...target.prompts);
	}
	const approved = await ctx.ui.confirm("Apply text edits?", [root, ...list, JSON.stringify(input.decision)].join("\n"), { signal });
	requireThat(approved, "Changes not approved.");
	return { root, targets };
}

function stage(sdk, file, changes) {
	if (file.hash === null) {
		requireThat(changes.length === 1 && changes[0].old_string === "", `Expected full new file: ${file.path}`);
		return changes[0].new_string;
	}
	const ending = sdk.detectLineEnding(file.text);
	let text = sdk.normalizeToLF(file.text);
	for (const { old_string, new_string } of changes) {
		const result = sdk.applyReplace(text, { old_string, new_string });
		requireThat(!result.error, `${file.path}: ${result.error}`);
		text = result.content;
	}
	return sdk.restoreLineEndings(text, ending);
}

export function apply(order, sdk, changes) {
	const { root, targets } = order.files;
	const byId = new Map(targets.map(file => [file.id, file]));
	const grouped = new Map();
	for (const change of changes) {
		const file = byId.get(change.id);
		requireThat(file && typeof change.new_string === "string" && !change.new_string.includes("\0"), "Invalid change or file ID.");
		if (!grouped.has(file)) grouped.set(file, []);
		grouped.get(file).push(change);
	}
	requireThat(grouped.size, "No edits proposed.");
	const progress = order.changes = { applied: [], remaining: [...grouped.keys()].map(file => file.path) };
	function recheck(file) {
		order.check();
		const current = snapshot(root, file.path);
		requireThat(current.hash === file.hash && current.mode === file.mode, `Target changed: ${file.path}`);
		requireThat(sdk.permission(file).every(note => file.prompts.includes(note)), `New approval required: ${file.path}`);
	}
	const drafts = [];
	for (const [file, edits] of grouped) {
		recheck(file);
		drafts.push({ file, text: stage(sdk, file, edits) });
	}
	for (const { file, text } of drafts) {
		recheck(file);
		// Recheck after the slow write/fsync, immediately before publication.
		const staged = join(dirname(file.full), `.orch-${crypto.randomUUID()}.tmp`);
		sdk.writeFileAtomicallySync(staged, text, file.mode ?? (0o666 & ~process.umask()));
		try {
			recheck(file);
			if (file.hash === null) linkSync(staged, file.full);
			else renameSync(staged, file.full);
			progress.unverified = progress.remaining.shift();
		} finally { rmSync(staged, { force: true }); }
		requireThat(snapshot(root, file.path).text === text, `Verification failed: ${file.path}`);
		progress.applied.push(file.path);
		delete progress.unverified;
	}
}
