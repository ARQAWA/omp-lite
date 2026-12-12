// Deterministic pre-merge consistency check of upgrade artifacts (0 tokens).
// bun check.js [--repo <worktree>] [--main <mainRepo>] [--up <ompUpDir>] [--help]
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { arg, contract, report, run, TMP } from "./lib.js";

const USAGE = `Usage: bun check.js [--repo <worktree>] [--main <mainRepo>] [--up <ompUpDir>] [--help]
Cross-checks git cleanliness, scan.md -> PLAN.md coverage, diff files against PLAN.md,
latest DECISIONS.md entry against version and verify.md, and FAIL/R2 entries against ROADMAP.md.`;

const norm = s => String(s).replace(/`/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const readOpt = p => (existsSync(p) ? readFileSync(p, "utf8") : null);

function scanBullets(md) {
	const wanted = /^## (сломано|не проходило|изменилось|новое)/;
	const out = [];
	let on = false;
	for (const line of md.split("\n")) {
		if (line.startsWith("## ")) on = wanted.test(line);
		else if (on && line.startsWith("- ")) out.push(line.slice(2).replace(/, \/tmp\/\S+$/, "").trim());
	}
	return out;
}

function onlyVersionSwap(diff, oldVer, newVer) {
	if (!oldVer || !newVer || !diff.trim()) return false;
	const edits = diff.split("\n").filter(l => (l.startsWith("+") || l.startsWith("-")) && !l.startsWith("+++") && !l.startsWith("---"));
	const minus = edits.filter(l => l.startsWith("-")).map(l => l.slice(1).replaceAll(oldVer, newVer));
	const plus = edits.filter(l => l.startsWith("+")).map(l => l.slice(1));
	return minus.length > 0 && minus.length === plus.length && minus.every((l, i) => l === plus[i]);
}

const COMPOUND_FAIL = /^(запрос|эталон сторожа|composer|интерфейс|маркер )/;
function failId(line, isProbe) {
	const raw = line.slice(7).trim();
	if (isProbe) return raw.replace(/:\s+\S+\s+(?:да|нет)(?:,\s+\S+\s+(?:да|нет))*$/, "").trim();
	if (raw.startsWith("опора: ")) return raw.split(": в ")[0].trim();
	const parts = raw.split(": ");
	if (raw.startsWith("импорт ")) return parts.length >= 3 ? parts.slice(0, 2).join(": ") : parts[0];
	return parts.length >= 2 && COMPOUND_FAIL.test(parts[0]) ? parts.slice(0, 2).join(": ") : parts[0];
}

export function checkArtifacts({ repo = process.cwd(), mainRepo = null, up = TMP } = {}) {
	const wt = resolve(repo), dir = resolve(up);
	const rows = [], row = (id, ok, detail = "") => rows.push({ id, ok: Boolean(ok), detail: ok ? "" : String(detail) });

	const wtStatus = run(["git", "-C", wt, "status", "--short"]).out.trim();
	row("worktree чист", !wtStatus, wtStatus.split("\n").slice(0, 6).join("; "));
	if (mainRepo) {
		const mStatus = run(["git", "-C", resolve(mainRepo), "status", "--short"]).out.trim();
		row("основной каталог чист", !mStatus, mStatus.split("\n").slice(0, 6).join("; "));
	}
	row("каталога dist нет", !existsSync(join(wt, "dist")));

	const scan = readOpt(join(dir, "scan.md")), plan = readOpt(join(dir, "PLAN.md"));
	const verify = readOpt(join(dir, "verify.md")), probe = readOpt(join(dir, "probe.md"));
	const roadmap = readOpt(join(dir, "ROADMAP.md"));
	row("есть scan.md и PLAN.md", Boolean(scan && plan), !scan ? "нет scan.md" : "нет PLAN.md");
	row("есть verify.md и probe.md", Boolean(verify && probe), !verify ? "нет verify.md" : "нет probe.md");

	const planNorm = norm(plan ?? "");
	const verPair = scan?.match(/^# scan: OMP (\d+\.\d+\.\d+) -> (\d+\.\d+\.\d+)/m);
	const oldVer = verPair?.[1], newVer = readOpt(join(wt, "INSTALL.md"))?.match(/omp\/(\d+\.\d+\.\d+)/)?.[1] ?? verPair?.[2];

	if (scan && plan) {
		const missing = scanBullets(scan).filter(item => !planNorm.includes(norm(item)));
		row("все строки scan.md есть в PLAN.md", !missing.length, missing.slice(0, 8).join("; "));

		const diffFiles = run(["git", "-C", wt, "diff", "main...HEAD", "--name-only"]).out.trim().split("\n").filter(Boolean);
		const planHasVsix = /(?:^|[\s|(])--vsix(?:$|[\s|),.;])/.test(planNorm) && !/(?:без|не нужен|не требуется)[^|.\n]{0,12}--vsix|--vsix[^|.\n]{0,12}(?:не нужен|не требуется|нет)/.test(planNorm);
		const planHasRef = /reference\.js|эталон/.test(planNorm);
		const extra = diffFiles.filter(file => {
			if (file === "dev/DECISIONS.md") return false;
			if (file === contract.pin || file === contract.extension) return !planHasVsix;
			if (file === contract.guard.reference && planHasRef) return false;
			if (planNorm.includes(norm(file))) return false;
			const fileDiff = run(["git", "-C", wt, "diff", "main...HEAD", "--", file]).out;
			return !onlyVersionSwap(fileDiff, oldVer, newVer);
		});
		row("все файлы диффа названы в PLAN.md", !extra.length, extra.join(", "));
	}

	const decisions = readOpt(join(wt, "dev/DECISIONS.md")) ?? "";
	const lastD = decisions.split(/(?=^## D-\d+)/m).at(-1) ?? "";
	if (newVer) row(`запись D называет версию ${newVer}`, lastD.includes(newVer), lastD.split("\n")[0] ?? "нет D");
	if (verify) {
		const counts = verify.match(/## ворота[^\n]*: (\d+ из \d+)/)?.[1];
		if (counts) row(`запись D называет число verify (${counts})`, lastD.includes(counts), lastD.split("\n")[0] ?? "");
	}

	const vFails = (verify ?? "").split("\n").filter(l => l.startsWith("- FAIL ")).map(l => failId(l, false));
	const pFails = (probe ?? "").split("\n").filter(l => l.startsWith("- FAIL ")).map(l => failId(l, true));
	const r2Rows = (plan ?? "").split("\n").filter(l => /\|\s*R2\s*\|/.test(l)).map(l => l.split("|")[1]?.trim()).filter(Boolean);
	const needed = [...vFails, ...pFails, ...r2Rows];
	if (needed.length) {
		const rmNorm = norm(roadmap ?? "");
		const unlisted = needed.filter(item => !rmNorm.includes(norm(item)));
		row("все FAIL и R2 записаны в ROADMAP.md", !unlisted.length, unlisted.slice(0, 8).join("; "));
	} else {
		row("нет незакрытых FAIL и R2", true);
	}
	return rows;
}

if (import.meta.main) {
	if (process.argv.includes("--help") || process.argv.includes("-h")) {
		console.log(USAGE);
		process.exit(0);
	}
	const rows = checkArtifacts({
		repo: arg("--repo", process.cwd()),
		mainRepo: arg("--main", null),
		up: arg("--up", TMP),
	});
	console.log(report("сверка артефактов", rows));
	process.exit(rows.some(r => !r.ok) ? 1 : 0);
}
