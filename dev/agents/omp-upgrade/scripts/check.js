import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { arg, contract, report, run, TMP } from "./lib.js";

const p = join, has = (d, f) => existsSync(p(d, f));
const rd = (d, f) => (has(d, f) ? readFileSync(p(d, f), "utf8") : null);
const js = (d, f) => { try { return JSON.parse(rd(d, f)); } catch { return null; } };
const sep = l => /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/.test(l);
const git = (d, ...a) => run(["git", "-C", d, ...a]);
const lim = a => a.slice(0, 6).join("; ");
// A version with underscores is the pin of the VSIX in the version guard: bump.js --vsix moves it too.
const verOnly = (d, o, n) => {
	const pick = (s, fn) => (o && n ? d.split("\n").filter(l => l[0] === s && !l.startsWith(s + s + s)).map(fn) : []);
	const m = pick("-", l => l.slice(1).replaceAll(o, n).replace(/\b\d+_\d+_\d+\b/g, n?.replaceAll(".", "_"))), ps = pick("+", l => l.slice(1));
	return m.length && m.length === ps.length && m.every((l, i) => l === ps[i]);
};
function checkArtifacts({ repo = ".", mainRepo = null, up = TMP } = {}) {
	const wt = resolve(repo), dir = resolve(up), rows = [], { pin, extension: ext } = contract;
	const row = (id, ok, d = "") => rows.push({ id, ok: !!ok, detail: ok ? "" : d.trim() });
	for (const d of mainRepo ? [wt, resolve(mainRepo)] : [wt]) {
		const r = git(d, "status", "--short"), t = d === wt ? "wt" : "main";
		row(`git ${t}`, !r.code && !r.out.trim(), r.code ? r.err : r.out);
		row(`dist ${t}`, !has(d, "dist"));
	}
	const scan = js(dir, "scan.json"), verify = js(dir, "verify.json");
	const plan = rd(dir, "PLAN.md"), road = rd(dir, "ROADMAP.md") ?? "";
	row("files", scan && plan && verify);
	const vsix = plan?.match(/^vsix:\s*(yes|no)\b/mi)?.[1]?.toLowerCase();
	if (plan) row("vsix", vsix);
	if (scan && plan) {
		// A `|` inside a cell is written `\|`.
		const pRows = plan.split("\n").filter((l, i, a) => l.trim()[0] === "|" && !sep(l) && !sep(a[i + 1] ?? "")).map(l => l.split(/(?<!\\)\|/).slice(1, -1).map(s => s.trim().replaceAll("\\|", "|"))).filter(c => c.length >= 4);
		const ids = new Set(pRows.map(c => c[0]));
		const miss = ["broken", "regress", "changed", "fresh"].flatMap(k => scan[k] ?? []).filter(id => !ids.has(id.trim()));
		row("scan", !miss.length, lim(miss));
		if (git(wt, "rev-parse", "HEAD").out !== git(wt, "rev-parse", "main").out) {
			const diff = (...a) => git(wt, "diff", "main...HEAD", ...a);
			const dr = diff("--name-only"), files = dr.out.split("\n").filter(Boolean);
			const planned = new Set(pRows.flatMap(c => c[3].split(/[\s,`]+/)));
			const extra = dr.code ? [dr.err] : files.filter(f => f === pin || f === ext ? vsix !== "yes" : !(f === "dev/DECISIONS.md" || planned.has(f) || verOnly(diff("--", f).out, scan.old, scan.neu)));
			row("diff", !dr.code && !extra.length, extra.join(", "));
			if (vsix === "yes") row("vsixFiles", [pin, ext].every(f => files.includes(f)), [pin, ext].filter(f => !files.includes(f)).join(", "));
		}
		const r2 = pRows.filter(c => c[2] === "R2" && !road.includes(c[0])).map(c => c[0]);
		row("R2", !r2.length, lim(r2));
		// The owner answers for every default OMP changed, declared or in effect: the model may not accept one by itself.
		const defaults = pRows.filter(c => /: (по умолчанию|действует) /.test(c[0]) && c[2] !== "R2").map(c => c[0]);
		row("defaults", !defaults.length, lim(defaults));
	}
	const reg = new Set(scan?.regress), rtF = "verify-runtime.json", pF = "probe.json";
	const rt = js(dir, rtF), probe = js(dir, pF), hasRt = has(dir, rtF) || has(dir, pF);
	const vOk = v => {
		if (!v) return [false, "missing"];
		const rs = v.rows ?? [], bad = v.code ? rs.filter(r => !r.ok && (!reg.has(r.id) || !road.includes(r.id))).map(r => r.id) : [];
		return [v.code === 0 || (rs.some(r => !r.ok) && !bad.length), lim(bad)];
	};
	if (verify) row("verify", ...vOk(verify));
	const ver = rd(wt, "INSTALL.md")?.match(/omp\/(\d+\.\d+\.\d+)/)?.[1] ?? scan?.neu;
	const lastD = (rd(wt, "dev/DECISIONS.md") ?? "").split(/(?=^## D-\d+)/m).at(-1) ?? "", dh = lastD.split("\n")[0];
	if (ver) row(`D:${ver}`, lastD.includes(ver), dh);
	if (verify) row("D:count", [verify, rt].some(v => v && lastD.includes(`${v.passed} из ${v.total}`)), dh);
	if (hasRt) row("runtime", ...vOk(rt));
	if (hasRt) row("probe", probe?.full === true && probe?.failed === false);
	return rows;
}
const rows = checkArtifacts({ repo: arg("--repo"), mainRepo: arg("--main"), up: arg("--up") });
console.log(report("check", rows));
process.exit(+rows.some(r => !r.ok));
