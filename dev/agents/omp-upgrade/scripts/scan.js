// What an OMP update breaks, changes and adds for the harness. bun scan.js <old> <new> [--repo <checkout>].
// The harness is taken as it is in the checkout and run against both versions. The report goes to $OMP_UP/scan.md,
// the changed native texts and OMP hunks behind it to near.diff, the changelog of every package to changelog.md.
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { anchorChanges, arg, changed, check, contract, providerIds, registration, release, run, settingOf, show, SRC, TMP, toolsOf } from "./lib.js";

const [old, neu] = process.argv.slice(2), repo = resolve(arg("--repo", process.cwd()));
const [before, after] = await Promise.all([check(old, repo), check(neu, repo)]);
// A row: the exact id for PLAN.md and a note that only scan.md shows.
const out = { broken: [], regress: [], changed: [], fresh: [] }, add = (kind, id, note = "") => out[kind].push({ id, note });
const short = value => { const text = String(JSON.stringify(value)); return text.length > 80 ? `${text.slice(0, 80)}…` : text; };
const git = (...args) => run(["git", "-C", SRC, "diff", `v${old}`, `v${neu}`, ...args]).out;

// near.diff: every body once; a row with the same body points at the first one.
const near = [], seen = new Map();
const diff = (name, a, b) => {
	const files = [a, b].map((text, index) => {
		const file = `${TMP}/d-${name}-${index ? "new" : "old"}.txt`;
		writeFileSync(file, `${text}\n`);
		return file;
	});
	const body = run(["diff", "-U1", ...files]).out.split("\n").slice(2).join("\n").replace(/^@@ .*$/gm, "@@").trimEnd();
	if (!seen.has(body)) {
		seen.set(body, name);
		near.push(`### ${name}`, body);
	}
	return seen.get(body) === name ? `near.diff, ${name}` : `near.diff, ${seen.get(body)}: тот же дифф`;
};

// Broken: a gate that fails on the new version. A gate that failed before too is the debt of the checkout, not of this update.
const failedBefore = new Set(before.rows.filter(item => !item.ok).map(item => item.id));
for (const item of after.rows.filter(item => !item.ok)) add(failedBefore.has(item.id) ? "regress" : "broken", item.id, item.detail);

// The request: native texts and the final request, old against new.
const dated = text => text.replace(/\d{4}-\d{2}-\d{2}/g, "DATE");
for (const [kind, a, b] of [["native", before.plain.payload, after.plain.payload], ["full", before.full.payload, after.full.payload]]) {
	const was = toolsOf(a), now = toolsOf(b);
	for (const name of new Set([...Object.keys(was), ...Object.keys(now)])) {
		if (!(name in was)) add("fresh", `${kind}: новый тул ${name}`);
		else if (!(name in now)) add("changed", `${kind}: тул ${name} пропал`);
		else for (const [key, label] of [["description", "описание"], ["schema", "схема"]]) {
			if (was[name][key] !== now[name][key]) add("changed", `${kind}: ${label} ${name} ${key === "schema" ? "другая" : "другое"}`, diff(`${kind}-${name}-${key}`, was[name][key], now[name][key]));
		}
	}
	const text = payload => dated([].concat(payload.system ?? []).map(block => block.text ?? block).join("\n----\n"));
	if (text(a) !== text(b)) add("changed", `${kind}: системный промпт другой`, diff(`${kind}-system`, text(a), text(b)));
	// The escaped newlines become real ones, so the diff shows the changed lines and not a whole message.
	const messages = payload => dated(JSON.stringify(payload.messages, null, 1)).replaceAll("\\n", "\n");
	if (messages(a) !== messages(b)) add("changed", `${kind}: сообщения другие`, diff(`${kind}-messages`, messages(a), messages(b)));
}

// Settings: ours keep their registration; the others keep their effective values; every declared default of the
// shipped registry is compared apart from them. near.diff holds all of it.
const setting = id => {
	const side = (version, { list, declared }) => `${registration(version, id)}\nпо умолчанию: ${JSON.stringify(declared[id], null, 1)}\nдействует: ${JSON.stringify(list[id]?.value, null, 1)}`;
	return diff(`setting-${id}`, side(old, before), side(neu, after));
};
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// A default kept in a constant leaves the registration as it was, and our override hides it in the effective values.
// The new side unread is a failed gate already; the old side unread would pass as "nothing changed".
if (Object.keys(before.list).some(id => !(id in before.declared)) || !Object.keys(before.declared).length) add("broken", `объявленные умолчания ${old} прочитаны не полностью`);
for (const [id, value] of Object.entries(after.declared)) {
	if (id in before.declared && !same(before.declared[id], value)) add("changed", `настройка ${id}: по умолчанию ${short(before.declared[id])} -> ${short(value)}`, setting(id));
}
const about = id => registration(neu, id).match(/description:\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/)?.[2].replace(/\s+/g, " ") ?? "";
const ours = new Set();
const walk = (value, path = []) => (value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value).flatMap(([key, inner]) => walk(inner, [...path, key])) : [path]);
for (const path of walk(after.config)) {
	const id = (settingOf(after.list, path) ?? settingOf(before.list, path))?.id;
	if (!id || ours.has(id)) continue;
	ours.add(id);
	if (registration(old, id) !== registration(neu, id)) add("changed", `настройка ${id}: регистрация в исходниках другая (тип, значение по умолчанию или слияние)`, setting(id));
}
for (const id of new Set([...Object.keys(before.list), ...Object.keys(after.list)])) {
	if (ours.has(id)) continue;
	if (!(id in before.list)) add("fresh", `настройка ${id} = ${short(after.list[id].value)}`, about(id));
	else if (!(id in after.list)) add("changed", `настройка ${id} пропала`);
	// Effective values that are the declared defaults on both sides are already in the row above.
	else if (!same(before.list[id].value, after.list[id].value) && ![before, after].every(side => same(side.list[id].value, side.declared[id]))) add("changed", `настройка ${id}: действует ${short(before.list[id].value)} -> ${short(after.list[id].value)}`, setting(id));
}

// Providers and models.
const was = new Set(providerIds(old)), disabled = new Set(after.config.disabledProviders);
for (const id of before.models.filter(id => !after.models.includes(id))) add("broken", `модель ${id} пропала из каталога`);
for (const id of providerIds(neu).filter(id => !was.has(id))) add("fresh", `провайдер ${id}${disabled.has(id) ? " (закрыт)" : " (открыт)"}`);
const opened = side => (side.full.models ?? []).filter(id => contract.providers.open.includes(id.split("/")[0]));
const known = new Set(opened(before));
for (const id of opened(after).filter(id => !known.has(id))) add("fresh", `модель ${id}`);

// Source anchors.
const anchors = anchorChanges(old, neu, contract.source);
for (const { id, note } of anchors.rows) add("changed", id, note);
near.push(...anchors.near);
// The templates themselves: a snapshot shows one model in `omp -p`, not the other edit grammars or the lines of the interface.
near.push("### промпты тулов", git("--", "packages/coding-agent/src/prompts/tools", "crates/edit/prompts").trimEnd() || "без изменений");
const prompts = changed(old, neu, ["packages/coding-agent/src/prompts", "packages/coding-agent/src/extensibility/extensions/types.ts", "packages/coding-agent/src/extensibility/shared-events.ts"]);

// The changelog of every package: first what breaks something or names our settings, tools and imports.
const names = [...ours, ...Object.keys({ ...toolsOf(before.plain.payload), ...toolsOf(after.plain.payload) }).map(name => `\`${name}\``), ...Object.values(contract.exports).flat().filter(name => !["glob", "grep"].includes(name))];
const touches = [], rest = [];
for (const path of git("--name-only", "--", "*CHANGELOG.md").split("\n").filter(Boolean)) {
	const added = new Set();
	for (const [, start, count = 1] of git("-U0", "--", path).matchAll(/^@@ \S+ \+(\d+)(?:,(\d+))?/gm)) for (let i = 0; i < count; i++) added.add(Number(start) + i);
	// The whole new file is walked: an entry added under an old heading keeps that heading.
	let version = "", section = "";
	for (const [index, line] of show(neu, path).split("\n").entries()) {
		if (line.startsWith("## ")) [version, section] = [line.match(/\d[\d.]*/)?.[0] ?? "", ""];
		else if (line.startsWith("### ")) section = line.slice(4);
		else if (line.trim() && added.has(index + 1)) {
			const entry = line.replace(/^- /, "").replace(/ \(\[#\d+\]\(http.*\)\)(?=\.?$)/, "");
			const ourConcern = /Breaking|Removed/.test(section) || /extension|`pi\.|hook/i.test(entry) || names.some(name => entry.includes(name));
			(ourConcern ? touches : rest).push(`- ${path.split("/").at(-2)} ${version} ${section}: ${entry}`);
		}
	}
}

// The new sources as files, for reading; the shared clone stays on its tag.
const tree = `${TMP}/src-${neu}`;
if (!existsSync(tree)) run(["git", "-C", SRC, "worktree", "add", "-q", "--detach", tree, `v${neu}`]);
const exe = release(neu)["omp-windows-x64.exe"], list = (title, rows) => [`## ${title}: ${rows.length}`, ...rows.map(({ id, note }) => `- ${id}${note ? `: ${note}` : ""}`), ""];
const passed = after.rows.filter(item => item.ok).length;
writeFileSync(`${TMP}/near.diff`, `${near.join("\n")}\n`);
writeFileSync(`${TMP}/changelog.md`, ["# касается нас", ...touches, "", "# остальное", ...rest, ""].join("\n"));
writeFileSync(`${TMP}/scan.md`, [
	`# scan: OMP ${old} -> ${neu}, харнес ${repo}`, "",
	...list("сломано на новой версии", out.broken),
	...list("не проходило и на старой (долг, не этот апдейт)", out.regress),
	...list("изменилось в OMP: прочитать и решить", out.changed),
	...list("новое в OMP", out.fresh),
	`## проходят на ${neu}: ${passed} из ${after.rows.length} проверок`, "",
	`## не показано в near.diff, открыть: git -C ${SRC} diff v${old} v${neu} -- <файл>`, ...(anchors.hidden.length ? anchors.hidden : ["всё показано"]), "",
	"## промпты и API расширений, git diff --stat", "```", prompts || "без изменений", "```", "",
	"## пин omp.exe", `- version: ${neu}`, `- url: ${exe.url}`, `- sha256: ${exe.sha256}`, `- size: ${exe.size}`, "",
	`исходники ${neu}: ${tree}; снимки: ${TMP}/cap-*.json; дифф родных текстов и OMP у опор: ${TMP}/near.diff; changelog: ${TMP}/changelog.md`, "",
].join("\n"));
writeFileSync(`${TMP}/scan.json`, JSON.stringify({ old, neu, ...Object.fromEntries(Object.entries(out).map(([kind, rows]) => [kind, rows.map(row => row.id)])) }, null, 2));
console.log(`${TMP}/scan.md: сломано ${out.broken.length}, долг ${out.regress.length}, изменилось ${out.changed.length}, новое ${out.fresh.length}, проходят ${passed} из ${after.rows.length}`);
