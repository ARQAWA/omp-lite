// Installs the harness from a repo checkout into ~/.omp/agent, keeping personal config keys and YAML format.
// bun install.js [--repo <checkout>] [--home <agentDir>] [--dry-run] [--help]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { arg } from "./lib.js";

const LEGACY = ["extensions/cursor-tools", "extensions/codex-web-run", "extensions/pi-voice-stt/src"];
const USAGE = `Usage: bun install.js [--repo <checkout>] [--home <agentDir>] [--dry-run] [--help]
Copies manifest files, removes obsolete paths, backs up config.yml to config.bak,
merges manifest config fragments while preserving personal keys, modelRoles.default and YAML format.`;

const isMap = v => Boolean(v && typeof v === "object" && !Array.isArray(v));
const merge = (into, from) => {
	const out = { ...into };
	for (const [k, v] of Object.entries(from)) out[k] = isMap(v) ? merge(isMap(out[k]) ? out[k] : {}, v) : v;
	return out;
};

export function installRuntime({ repo = process.cwd(), home = `${process.env.HOME}/.omp/agent`, dryRun = false } = {}) {
	const root = resolve(repo), target = resolve(home);
	const manifest = JSON.parse(readFileSync(join(root, "install.manifest.json"), "utf8"));
	const copied = [], removed = [];

	for (const { from, to } of manifest.files) {
		const dst = join(target, to);
		if (!dryRun) {
			mkdirSync(dirname(dst), { recursive: true });
			cpSync(join(root, from), dst);
		}
		copied.push(to);
	}

	for (const rel of [...(manifest.remove ?? []), ...LEGACY]) {
		const dst = join(target, rel);
		if (!existsSync(dst)) continue;
		if (!dryRun) {
			rmSync(dst, { recursive: true, force: true });
			const parent = dirname(dst);
			if (parent.startsWith(join(target, "extensions")) && existsSync(parent) && !readdirSync(parent).length) rmdirSync(parent);
		}
		removed.push(rel);
	}

	const yml = join(target, "config.yml"), yaml = join(target, "config.yaml");
	const configPath = existsSync(yml) || !existsSync(yaml) ? yml : yaml;
	const hadConfig = existsSync(configPath);
	const prevRaw = hadConfig ? readFileSync(configPath, "utf8") : "";
	const existing = hadConfig ? (Bun.YAML.parse(prevRaw) ?? {}) : {};
	const fragments = manifest.config.reduce((acc, part) => merge(acc, Bun.YAML.parse(readFileSync(join(root, part.from), "utf8")) ?? {}), {});
	const merged = merge(existing, fragments);
	const prevDefault = existing?.modelRoles?.default;
	if (prevDefault) merged.modelRoles = { ...(isMap(merged.modelRoles) ? merged.modelRoles : {}), default: prevDefault };
	const personalKeys = Object.keys(existing).filter(k => !(k in fragments));
	const nextRaw = `${Bun.YAML.stringify(merged, null, 2).trimEnd()}\n`;
	const backedUp = hadConfig && prevRaw !== nextRaw;

	if (!dryRun) {
		mkdirSync(target, { recursive: true });
		if (backedUp) cpSync(configPath, join(target, "config.bak"));
		writeFileSync(configPath, nextRaw);
	}
	return { copied, removed, configPath, hadConfig, backedUp, defaultModel: merged?.modelRoles?.default ?? null, personalKeys };
}

if (import.meta.main) {
	if (process.argv.includes("--help") || process.argv.includes("-h")) {
		console.log(USAGE);
		process.exit(0);
	}
	const res = installRuntime({
		repo: arg("--repo", process.cwd()),
		home: arg("--home", `${process.env.HOME}/.omp/agent`),
		dryRun: process.argv.includes("--dry-run"),
	});
	const mode = process.argv.includes("--dry-run") ? "dry-run" : "installed";
	console.log(`install (${mode}): ${res.copied.length} files, removed ${res.removed.length}, yaml ${res.configPath}, backup ${res.backedUp ? "config.bak" : res.hadConfig ? "kept" : "none"}, default=${res.defaultModel}, kept keys=${res.personalKeys.length}`);
}
