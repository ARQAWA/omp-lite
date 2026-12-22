"use strict";

// Builds the extension folder `dist/ompcli` of RQW Windows Pack for packaging: the manifest files,
// the bundled program and the harness copy. Run with Bun: bun dev/scripts/rqw-windows-pack/build/index.js

const { spawnSync } = require("node:child_process");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { fetchPinned, pins, root } = require("../runtime/index.js");

function run(file, args, options) {
	const result = spawnSync(file, args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 26, ...options });
	if (result.status !== 0) throw new Error(file + " " + args.join(" ") + ": " + (result.stderr || result.stdout || result.error?.message || "failed"));
	return result.stdout;
}

// Only explicit manifest entries are copied: no directory is copied recursively.
async function stage(source, dist, manifest, revision) {
	const copy = async (from, to) => {
		if (from.startsWith("dev/") || from.endsWith("README.md")) throw new Error("Development file installed: " + from);
		await fsp.mkdir(path.dirname(to), { recursive: true });
		await fsp.copyFile(path.join(source, from), to);
	};
	await fsp.rm(dist, { recursive: true, force: true });
	for (const entry of manifest.vscode.files) await copy(entry.from, path.join(dist, entry.to));
	for (const from of ["install.manifest.json", ...[...manifest.files, ...manifest.config].map(entry => entry.from)]) await copy(from, path.join(dist, "payload", from));
	await fsp.writeFile(path.join(dist, "payload/.revision"), revision + "\n");
}

// The program runs from the extension folder, so it ships inside the VSIX. It is checked by size and SHA-256.
async function programs(dist) {
	const asset = pins().assets.omp;
	const cached = path.join(root, "dist/.cache", asset.file);
	await fetchPinned(cached, asset);
	await fsp.mkdir(path.join(dist, "runtime"), { recursive: true });
	await fsp.copyFile(cached, path.join(dist, "runtime", asset.file));
}

async function main() {
	const dist = path.join(root, "dist/ompcli");
	// The revision in the payload must be the commit of the sources: a dirty tree is refused.
	if (run("git", ["status", "--porcelain"]).trim()) throw new Error("Commit the source before building: the worktree is dirty");
	const revision = run("git", ["rev-parse", "HEAD"]).trim();
	await stage(root, dist, JSON.parse(await fsp.readFile(path.join(root, "install.manifest.json"), "utf8")), revision);
	await programs(dist);
	const files = await fsp.readdir(dist, { recursive: true });
	console.log("revision " + revision + "\n" + dist + ": " + files.length + " entries");
}

if (require.main === module) {
	main().catch(error => {
		console.error(error.message);
		process.exitCode = 1;
	});
}

module.exports = { run, stage };
