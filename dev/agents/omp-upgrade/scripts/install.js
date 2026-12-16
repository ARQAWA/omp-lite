// Installs the harness from a repo checkout into ~/.omp/agent, keeping personal config keys and YAML format.
// bun install.js [--repo <checkout>] [--home <agentDir>]
import { cpSync, existsSync, mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { arg, copyManifestFiles, isMap, json, merge, read } from "./lib.js";

const LEGACY = ["extensions/cursor-tools", "extensions/codex-web-run", "extensions/pi-voice-stt/src"];

export function installRuntime({ repo = process.cwd(), home = `${process.env.HOME}/.omp/agent` } = {}) {
	const root = resolve(repo), target = resolve(home), manifest = json(join(root, "install.manifest.json"));
	const yml = join(target, "config.yml"), fallback = join(target, manifest.configFallback ?? "config.yaml");
	const configPath = existsSync(yml) || !existsSync(fallback) ? yml : fallback;
	const hadConfig = existsSync(configPath), prevRaw = hadConfig ? read(configPath) : "";
	const existing = hadConfig ? (Bun.YAML.parse(prevRaw) ?? {}) : {};
	const fragments = manifest.config.reduce((acc, part) => merge(acc, Bun.YAML.parse(read(join(root, part.from))) ?? {}), {});
	const merged = merge(existing, fragments);
	if (existing?.modelRoles?.default) merged.modelRoles = { ...(isMap(merged.modelRoles) ? merged.modelRoles : {}), default: existing.modelRoles.default };
	const personalKeys = Object.keys(existing).filter(k => !(k in fragments));
	const nextRaw = `${Bun.YAML.stringify(merged, null, 2).trimEnd()}\n`, backedUp = hadConfig && prevRaw !== nextRaw;

	copyManifestFiles(root, target, manifest);
	const removed = [];
	for (const rel of manifest.remove ?? []) {
		const dst = join(target, rel);
		if (existsSync(dst)) {
			rmSync(dst, { force: true });
			removed.push(rel);
			try { rmdirSync(dirname(dst)); } catch {}
		}
	}
	for (const rel of LEGACY) {
		const dst = join(target, rel);
		if (existsSync(dst)) { rmSync(dst, { recursive: true, force: true }); removed.push(rel); }
	}
	mkdirSync(target, { recursive: true });
	if (backedUp) cpSync(configPath, join(target, "config.bak"));
	writeFileSync(configPath, nextRaw);
	return { copied: manifest.files.map(f => f.to), removed, configPath, backedUp, defaultModel: merged?.modelRoles?.default ?? null, personalKeys };
}

if (import.meta.main) {
	const r = installRuntime({ repo: arg("--repo", process.cwd()), home: arg("--home", `${process.env.HOME}/.omp/agent`) });
	console.log(`installed ${r.copied.length} files, removed=[${r.removed.join(", ") || "none"}], yaml=${r.configPath}, backup=${r.backedUp ? "config.bak" : "none"}, default=${r.defaultModel}, kept=[${r.personalKeys.join(", ") || "none"}]`);
}
