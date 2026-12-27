// Gates of consistency: the harness of a checkout against the OMP version its INSTALL.md names.
// bun verify.js [--repo <checkout>] [--runtime] [--no-tests]. `--runtime`: the installed harness and OMP too. Exit 1 on any FAIL.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { arg, check, composer, contract, json, leaves, read, release, report, run, runAsync, settingOf, settingsOfAsync, TMP } from "./lib.js";

const roleDrift = (want = {}, got = {}) => Object.entries(want ?? {}).some(([k, v]) => JSON.stringify(got?.[k]) !== JSON.stringify(v));

/** Settings our fragments set whose installed value differs from the staged one; personal keys of the machine are not compared. */
const runtimeDrift = (config, list, live) => [...new Set(leaves(config).map(([path]) => settingOf(list, path)?.id))]
	.filter(id => (id === "modelRoles" ? roleDrift(list[id]?.value, live[id]?.value) : JSON.stringify(live[id]?.value) !== JSON.stringify(list[id]?.value)));

const repo = resolve(arg("--repo", process.cwd())), flag = name => process.argv.includes(name);
const version = read(`${repo}/INSTALL.md`).match(/omp\/(\d+\.\d+\.\d+)/)[1];
const { rows, bin, config, list, manifest } = await check(version, repo), row = (id, ok, detail = "") => rows.push({ id, ok: Boolean(ok), detail: ok ? "" : String(detail) });

// One version everywhere. A version of another product has another major number.
const major = text => Number(text.split(".")[0]);
const stamps = run(["git", "-C", repo, "grep", "-n", "-E", "[0-9]+\\.[0-9]+\\.[0-9]+", "--", ...contract.stamps]).out.split("\n")
	.flatMap(line => [...line.matchAll(/(?<![\d.])\d+\.\d+\.\d+(?![\d.])/g)].map(found => ({ at: line.split(":").slice(0, 2).join(":"), found: found[0] })))
	.filter(stamp => !stamp.at.startsWith(`${contract.pin}:`) && Math.abs(major(stamp.found) - major(version)) <= 1 && stamp.found !== version);
row(`версия ${version} одна во всех местах`, !stamps.length, stamps.slice(0, 12).map(stamp => `${stamp.at} ${stamp.found}`).join("; "));

const pin = json(`${repo}/${contract.pin}`), exe = release(pin.version)["omp-windows-x64.exe"];
row(`пин omp.exe равен релизу ${pin.version}`, pin.assets.omp.url === exe.url && pin.assets.omp.sha256 === exe.sha256 && pin.assets.omp.size === exe.size, JSON.stringify(exe));
// Without dots, as in pinDiffs: the stamp gate above allows only the current version.
const pinned = pin.version.replaceAll(".", "_");
row(`сторож версии знает пин ${pin.version}`, read(`${repo}/${contract.guard.code}`).includes(`"${pinned}"`));

// The composer run waits on timers of a real TUI, the suite and the runtime settings do not: they go side by side.
const home = `${process.env.HOME}/.omp/agent`;
const [composerRow, tests, live, pinCheck] = await Promise.all([
	composer(bin, repo),
	flag("--no-tests") ? undefined : runAsync(["bun", "test", "dev/tests"], { cwd: repo, timeout: 600_000 }),
	flag("--runtime") ? settingsOfAsync("omp", home) : undefined,
	pin.version !== version ? check(pin.version, repo, { skipSource: true }) : undefined,
]);
rows.push(composerRow);
let known = [];
if (pinCheck) {
	// Exact row ids an older pin is known to fail.
	const list = new Set(contract.pinDiffs[pinned]), bad = pinCheck.rows.filter(r => !r.ok).map(r => r.id);
	known = bad.filter(id => list.has(id));
	const fresh = bad.filter(id => !list.has(id));
	row(`совместимость харнеса с пином ${pin.version}`, !fresh.length, fresh.join("; "));
}
if (tests) row("bun test dev/tests", tests.code === 0, (tests.err || tests.out).trim().split("\n").slice(-4).join(" | "));

if (flag("--runtime")) {
	row(`стоит omp/${version}`, run(["omp", "--version"]).out.trim() === `omp/${version}`);
	const differs = manifest.files.filter(({ from, to }) => !/stt\.windows\.json|keybindings\.yml/.test(to) && (!existsSync(`${home}/${to}`) || !readFileSync(`${repo}/${from}`).equals(readFileSync(`${home}/${to}`)))).map(file => file.to);
	row("файлы рантайма равны репозиторию", !differs.length, differs.join(", "));
	const left = manifest.remove.filter(path => existsSync(`${home}/${path}`));
	row("удалённых путей в рантайме нет", !left.length, left.join(", "));
	// Effective values of the installed config against the staged one (the list of check).
	const drift = runtimeDrift(config, list, live);
	row("настройки рантайма равны фрагментам", !drift.length, drift.join(", "));
}

mkdirSync(TMP, { recursive: true });
const code = rows.some(r => !r.ok) ? 1 : 0;
writeFileSync(`${TMP}/${flag("--runtime") ? "verify-runtime.json" : "verify.json"}`, JSON.stringify({ version, repo, code, passed: rows.filter(r => r.ok).length, total: rows.length, rows }, null, 2));

console.log(report(`ворота, OMP ${version}, ${repo}`, rows));
if (composerRow.ok) console.log(`- PASS ${composerRow.id}`);
if (known.length) console.log(`- известные отличия пина ${pin.version}, ${known.length}: ${known.join("; ")}`);
// Only an upgrade reads this folder later, and it names its own in OMP_UP.
if (!process.env.OMP_UP) rmSync(TMP, { recursive: true, force: true });
process.exit(code);
