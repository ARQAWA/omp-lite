// The mechanical edits of an update: version stamps, plus optional omp.exe pin and extension version (+1 patch) with --vsix.
// bun bump.js <old> <new> [--repo <checkout>] [--vsix]. History (dev/DECISIONS.md) is outside contract.stamps and stays.
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { arg, contract, json, read, release, run } from "./lib.js";

const pos = process.argv.slice(2).filter((v, i, a) => !v.startsWith("-") && a[i - 1] !== "--repo");
const [old, neu] = pos, repo = resolve(arg("--repo", process.cwd())), vsix = process.argv.includes("--vsix");
const files = run(["git", "-C", repo, "grep", "-l", "-F", old, "--", ...contract.stamps]).out.trim().split("\n").filter(f => f && f !== contract.pin && f !== contract.extension);
for (const file of files) writeFileSync(`${repo}/${file}`, read(`${repo}/${file}`).replaceAll(old, neu));

if (vsix) {
	const pinPath = `${repo}/${contract.pin}`, cur = json(pinPath), exe = release(neu)["omp-windows-x64.exe"];
	const nextPin = { ...cur, version: neu, assets: { ...cur.assets, omp: { ...cur.assets.omp, url: exe.url, sha256: exe.sha256, size: exe.size } } };
	writeFileSync(pinPath, `${JSON.stringify(nextPin, null, 2)}\n`);
	const guard = `${repo}/${contract.guard.code}`, plain = version => version.replaceAll(".", "_");
	if (existsSync(guard)) writeFileSync(guard, read(guard).replace(plain(cur.version), plain(neu)));
	const pack = `${repo}/${contract.extension}`, version = json(pack).version, next = version.replace(/\d+$/, patch => Number(patch) + 1);
	writeFileSync(pack, read(pack).replace(`"version": "${version}"`, `"version": "${next}"`));
	console.log(`версия ${old} -> ${neu}: ${files.length + 1} файлов; пин ${exe.sha256.slice(0, 12)} ${exe.size}; расширение ${version} -> ${next}`);
} else {
	console.log(`версия ${old} -> ${neu}: ${files.length} файлов; пин и vsix без изменений`);
}
