// The guard reference takes the native descriptions, fields and schemas of a version from the snapshots of scan
// ($OMP_UP/cap-<version>-native.json, imp-<version>.json). bun reference.js <version> [--repo <checkout>].
// Only the changed lines of the main forms are rewritten; `alt` is edited by hand.
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { arg, contract, json, native, read, TMP, toolsOf } from "./lib.js";

const version = process.argv[2], file = `${resolve(arg("--repo", process.cwd()))}/${contract.guard.reference}`;
// No imp file: the extension loader refused an import, so there are no schemas to take.
const imp = `${TMP}/imp-${version}.json`, { schemas = {} } = existsSync(imp) ? json(imp) : {};
const tools = toolsOf(json(`${TMP}/cap-${version}-native.json`).payload), reference = json(file).tools;
const lines = read(file).split("\n"), changed = [];
let name;
for (const [index, line] of lines.entries()) {
	name = line.match(/^\t\t"(\w+)": \{$/)?.[1] ?? name;
	const key = line.match(/^\t\t\t"(description|fields|schema)": /)?.[1], tool = tools[name];
	const now = key && tool && { description: tool.description, fields: tool.fields.split(",").filter(Boolean), schema: schemas[name] }[key];
	if (!now) continue;
	const plain = value => (key === "description" ? native(value) : JSON.stringify(value));
	if ([reference[name], ...(reference[name].alt ?? [])].some(form => form[key] && plain(form[key]) === plain(now))) continue;
	const written = key === "fields" ? `[${now.map(field => JSON.stringify(field)).join(", ")}]` : JSON.stringify(now);
	lines[index] = `\t\t\t"${key}": ${written}${line.endsWith(",") ? "," : ""}`;
	changed.push(key === "fields" ? `${name} fields: ${reference[name].fields} -> ${now}` : `${name} ${key}`);
}
writeFileSync(file, lines.join("\n"));
console.log(`эталон: изменены ${changed.join("; ") || "нет"}`);
