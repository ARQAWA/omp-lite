// Installs the harness from a repo checkout into ~/.omp/agent, keeping personal config keys and YAML format.
// bun install.js [--repo <checkout>] [--home <agentDir>]
import { cpSync, existsSync, mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { arg, copyManifestFiles, fragments, json, merge, read } from "./lib.js";

const LEGACY = ["extensions/cursor-tools", "extensions/codex-web-run", "extensions/pi-voice-stt/src"];
// OMP has no switch for the model catalog on its authors' server, so the hosts file points that name at this machine.
// Both families: macOS still asks DNS for the IPv6 address while the file holds only the IPv4 line.
const CATALOG_LINES = ["127.0.0.1 catalog.stencil.so", "::1 catalog.stencil.so"];

export function installRuntime({ repo = process.cwd(), home = `${process.env.HOME}/.omp/agent` } = {}) {
	const root = resolve(repo), target = resolve(home), manifest = json(join(root, "install.manifest.json"));
	const yml = join(target, "config.yml"), fallback = join(target, "config.yaml");
	const configPath = existsSync(yml) || !existsSync(fallback) ? yml : fallback;
	const hadConfig = existsSync(configPath), prevRaw = hadConfig ? read(configPath) : "";
	const existing = hadConfig ? (Bun.YAML.parse(prevRaw) ?? {}) : {};
	const config = fragments(root, manifest), merged = merge(existing, config);
	const personalKeys = Object.keys(existing).filter(k => !(k in config));
	const nextRaw = `${Bun.YAML.stringify(merged, null, 2).trimEnd()}\n`, backedUp = hadConfig && prevRaw !== nextRaw;
	const keysPath = join(target, "keybindings.yml"), ownKeys = existsSync(keysPath) && Bun.YAML.parse(read(keysPath));

	copyManifestFiles(root, target, manifest);
	if (ownKeys) writeFileSync(keysPath, `${Bun.YAML.stringify(merge(ownKeys, Bun.YAML.parse(read(keysPath))), null, 2).trimEnd()}\n`);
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

export function blockCatalog({ hosts = "/etc/hosts", run = cmd => Bun.spawnSync(cmd, { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exitCode } = {}) {
	const have = read(hosts).split("\n").map(line => line.trim().split(/\s+/).join(" "));
	const missing = CATALOG_LINES.filter(line => !have.includes(line));
	if (!missing.length) return;
	const script = missing.map(line => `echo '${line}' >> ${hosts}`).join(" && ");
	if (run(["sudo", "sh", "-c", script]) !== 0) console.log(`${hosts} не изменён, OMP ходит за списком моделей на сервер авторов. Выполни: sudo sh -c "${script}"`);
}

if (import.meta.main) {
	const r = installRuntime({ repo: arg("--repo", process.cwd()), home: arg("--home", `${process.env.HOME}/.omp/agent`) });
	console.log(`installed ${r.copied.length} files, removed=[${r.removed.join(", ") || "none"}], yaml=${r.configPath}, backup=${r.backedUp ? "config.bak" : "none"}, default=${r.defaultModel}, kept=[${r.personalKeys.join(", ") || "none"}]`);
	if (process.platform !== "win32") blockCatalog();
}
