// Shared steps of scan, verify and probe. Run with bun. Nothing here imports product code: product files are read as data.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const TMP = process.env.OMP_UP ?? "/tmp/omp-up";
export const SRC = process.env.OMP_SRC ?? `${process.env.HOME}/ai-project/omp-src`;
export const HERE = dirname(new URL(import.meta.url).pathname);
export const read = path => readFileSync(path, "utf8");
export const json = path => JSON.parse(read(path));
export const contract = json(`${HERE}/../contract.json`);
export const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);

export function run(cmd, { cwd, env, timeout = 180_000 } = {}) {
	const done = Bun.spawnSync({ cmd, cwd, env: { ...process.env, ...env }, ...(timeout ? { timeout } : {}), stdout: "pipe", stderr: "pipe" });
	return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}
export async function runAsync(cmd, { cwd, env, timeout = 180_000 } = {}) {
	const child = Bun.spawn({ cmd, cwd, env: { ...process.env, ...env }, timeout, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	return { code, out, err };
}

// ---- OMP sources: the shared clone, read by tag, never switched ----

const git = (...args) => run(["git", "-C", SRC, ...args]);
function source(version) {
	if (git("rev-parse", "-q", "--verify", `refs/tags/v${version}`).code) git("fetch", "-q", "--depth", "1", "origin", "tag", `v${version}`);
	if (git("rev-parse", "-q", "--verify", `refs/tags/v${version}`).code) throw new Error(`no tag v${version} in ${SRC}`);
}
// SRC normally stands on the tag of the installed version: a clean checkout is that tag, so its files are read without a git process.
const showCache = new Map(), cleanTag = new Map();
const isCleanCheckout = version => {
	if (!cleanTag.has(version)) cleanTag.set(version, git("rev-parse", "HEAD").out.trim() === git("rev-parse", `v${version}^{commit}`).out.trim() && !git("status", "--porcelain").out.trim());
	return cleanTag.get(version);
};
export function show(version, path) {
	const key = `${version}:${path}`;
	if (!showCache.has(key)) showCache.set(key, isCleanCheckout(version) && existsSync(`${SRC}/${path}`) ? read(`${SRC}/${path}`) : git("show", `v${version}:${path}`).out);
	return showCache.get(key);
}
export const changed = (old, neu, paths) => git("diff", "--stat", `v${old}`, `v${neu}`, "--", ...paths).out.trim();

// ---- what changed around our anchors ----

const NEAR = 40;
const lineAt = (text, at) => text.slice(0, at).split("\n").length;
const anchorLines = (text, has) => {
	const found = text.match(new RegExp(has));
	return found && [lineAt(text, found.index), lineAt(text, found.index + found[0].length)];
};

/**
 * The anchors in the files `old -> neu` changed. `near`: the hunks within NEAR lines of an anchor, at its old place when
 * it is gone. Every row of a file counts the hunks left out, `hidden` names them by their headers.
 */
export function anchorChanges(old, neu, entries) {
	const diff = (...args) => git("diff", `v${old}`, `v${neu}`, ...args).out;
	const touched = new Set(diff("--name-only", "--no-renames").split("\n"));
	const moved = new Map(diff("--name-status", "-M").split("\n").filter(line => line.startsWith("R")).map(line => line.split("\t").slice(1)));
	const rows = [], near = [], hidden = [];
	for (const path of new Set(entries.map(entry => entry.path).filter(path => touched.has(path)))) {
		const to = moved.get(path) ?? path, now = show(neu, to), was = show(old, path), shown = new Set(), notes = [];
		const label = to === path ? path : `${path} -> ${to}`;
		const hunks = diff("-M", "--", path, to).split(/^(?=@@ )/m).slice(1);
		for (const { use, has } of entries.filter(entry => entry.path === path)) {
			const at = anchorLines(now, has), spot = at ?? anchorLines(was, has);
			const close = now && spot ? hunks.filter(hunk => {
				const [, a, an = 1, b, bn = 1] = hunk.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
				const [start, count] = at ? [+b, +bn] : [+a, +an];
				return start <= spot[1] + NEAR && start + count >= spot[0] - NEAR;
			}) : [];
			close.forEach(hunk => shown.add(hunk));
			const state = !now ? `файла в ${neu} нет` : [at ? "" : "опоры больше нет", close.length ? `кусков в near.diff: ${close.length}` : "кусков рядом нет"].filter(Boolean).join(", ");
			notes.push([use, to === path ? state : `файл переехал в ${to}, ${state}`]);
		}
		const left = hunks.filter(hunk => !shown.has(hunk)), tally = `не показано ${left.length} из ${hunks.length}`;
		for (const [use, note] of notes) rows.push({ id: `опора «${use}»: ${path} менялся`, note: `${note}; ${tally}` });
		near.push(`### ${label}: показано ${shown.size} из ${hunks.length} кусков`, ...hunks.filter(hunk => shown.has(hunk)).map(hunk => hunk.trimEnd()));
		if (left.length) hidden.push(`### ${label}: ${tally}`, ...left.map(hunk => hunk.split("\n")[0]));
	}
	return { rows, near, hidden };
}

// ---- OMP binaries: from the release, checked by its digest ----

const sha256 = path => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
export function release(version) {
	const cache = `${TMP}/release-${version}.json`;
	if (!existsSync(cache)) {
		const answer = run(["gh", "api", `repos/can1357/oh-my-pi/releases/tags/v${version}`]);
		if (answer.code) throw new Error(`no release v${version}: ${answer.err.trim()}`);
		mkdirSync(TMP, { recursive: true });
		writeFileSync(cache, answer.out);
	}
	return Object.fromEntries(json(cache).assets.map(asset => [asset.name, { url: asset.browser_download_url, size: asset.size, sha256: asset.digest.replace("sha256:", "") }]));
}
async function binary(version) {
	const asset = release(version)[`omp-${process.platform}-${process.arch}`], path = `${TMP}/omp-${version}`;
	const installed = run(["which", "omp"]).out.trim();
	if (installed && sha256(installed) === asset.sha256) return installed;
	if (!existsSync(path) || sha256(path) !== asset.sha256) {
		if ((await runAsync(["curl", "-fsSL", "-o", path, asset.url], { timeout: 900_000 })).code || sha256(path) !== asset.sha256) throw new Error(`binary ${version}: download or digest failed`);
		chmodSync(path, 0o755);
	}
	return path;
}

// ---- the harness as the manifest installs it, in a scratch agent directory ----

export const isMap = v => Boolean(v && typeof v === "object" && !Array.isArray(v));
export const merge = (into, from) => {
	const out = isMap(into) ? { ...into } : {};
	for (const [key, value] of Object.entries(from)) out[key] = isMap(value) ? merge(out[key], value) : value;
	return out;
};
export const fragments = (repo, manifest) => manifest.config.reduce((all, part) => merge(all, Bun.YAML.parse(read(`${repo}/${part.from}`)) ?? {}), {});
export function copyManifestFiles(repo, dir, manifest) {
	for (const { from, to } of manifest.files) {
		mkdirSync(dirname(`${dir}/${to}`), { recursive: true });
		cpSync(`${repo}/${from}`, `${dir}/${to}`);
	}
}
export function stage(repo, dir) {
	const manifest = json(`${repo}/install.manifest.json`);
	rmSync(dir, { recursive: true, force: true });
	copyManifestFiles(repo, dir, manifest);
	const config = fragments(repo, manifest);
	// JSON is YAML.
	writeFileSync(`${dir}/config.yml`, JSON.stringify(config, null, 1));
	return { dir, config, manifest };
}

/** A real candidate and the staged harness: the prediction must survive the visible, saved timer row, the reminder must reach the request. */
export async function composer(bin, repo) {
	const id = "composer: метка сохранена, подсказка видна", requests = [];
	const input = "Explain the tiny composer fixture.", followup = "Check the saved timer.", answer = "The fixture worked.", followupAnswer = "The second turn worked.", prediction = "Please show the next step.";
	const model = "claude-sonnet-5-6", decoder = new TextDecoder();
	let dir, child, server, release, output = "", returned = false, mark, failure = "";
	const barrier = new Promise(resolve => { release = resolve; });
	const assert = (ok, message) => { if (!ok) throw new Error(message); };
	const screen = () => output.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[=>]/g, "");
	const until = async (condition, timeout, message) => {
		const end = Date.now() + timeout;
		while (Date.now() < end) {
			if (condition()) return;
			if (child?.exitCode != null) throw new Error(`OMP завершился: ${child.exitCode}`);
			await Bun.sleep(20);
		}
		throw new Error(`${message}: ${screen().slice(-250)}`);
	};
	try {
		dir = mkdtempSync(join(tmpdir(), "omp-composer-"));
		const home = join(dir, "home"), agent = join(dir, "agent"), work = join(dir, "work");
		mkdirSync(home); mkdirSync(work);
		const { config } = stage(repo, agent);
		assert(config.composer?.predictions === true && config.composer?.predictionAlternatives === false, "нужен composer с одной подсказкой");
		config.models = { ...config.models, offline: true };
		config.providers = { ...config.providers, cacheWarming: "off" };
		writeFileSync(join(agent, "config.yml"), JSON.stringify(config));
		server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
			const wire = JSON.stringify(await request.json()), side = wire.includes("<composer-prediction>");
			const serial = requests.push({ wire, side });
			if (side) {
				const timer = setTimeout(() => release(false), 12_000), ready = await barrier;
				clearTimeout(timer);
				if (!ready) return new Response("timer row not ready", { status: 504 });
				returned = true;
			}
			const usage = { input_tokens: 10, output_tokens: 7 };
			const events = [
				{ type: "message_start", message: { id: `msg_${serial}`, type: "message", role: "assistant", content: [], model, stop_reason: null, usage } },
				{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
				{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: side ? prediction : wire.includes(followup) ? followupAnswer : answer } },
				{ type: "content_block_stop", index: 0 },
				{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage },
				{ type: "message_stop" },
			];
			return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
		} });
		child = Bun.spawn([resolve(bin), "--model", `anthropic/${model}`], {
			cwd: work,
			env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home, TMPDIR: dir, PI_CODING_AGENT_DIR: agent, TERM: "xterm-256color", LANG: "en_US.UTF-8", ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.port}`, ANTHROPIC_API_KEY: "sk-ant-fake", NO_PROXY: "127.0.0.1,localhost" },
			terminal: { cols: 140, rows: 40, data(_terminal, bytes) { output += decoder.decode(bytes, { stream: true }); } },
		});
		await until(() => screen().includes(contract.tui.status), 8_000, "TUI не открылся");
		child.terminal.write(input);
		await until(() => screen().includes(input), 4_000, "ввод не появился в TUI");
		child.terminal.write("\r");
		await until(() => {
			const visible = screen();
			if (!visible.includes(answer)) return false;
			for (const file of new Bun.Glob("sessions/**/*.jsonl").scanSync({ cwd: agent })) {
				const lines = read(join(agent, file)).split("\n"); lines.pop();
				let entries;
				try { entries = lines.filter(Boolean).map(line => JSON.parse(line)); } catch { continue; }
				const reply = entries.findIndex(entry => entry.type === "message" && entry.message?.role === "assistant" && JSON.stringify(entry.message.content).includes(answer));
				if (reply < 0) continue;
				mark = entries.slice(reply + 1).find(entry => entry.type === "custom_message" && entry.customType === "omp-lite.turn-duration" && entry.display === true && typeof entry.content?.[0]?.text === "string" && entry.content[0].text.startsWith(`${contract.tui.turnMark} `) && visible.includes(entry.content[0].text));
				if (mark) return true;
			}
			return false;
		}, 10_000, "ответ или сохранённая метка не видны");
		assert(requests.some(request => !request.side && request.wire.includes(input)), "нет обычного запроса");
		await until(() => requests.some(request => request.side && request.wire.includes(answer)), 3_000, "нет побочного запроса с ответом");
		release(true);
		await until(() => returned && screen().includes(prediction), 4_000, "подсказка не показана");
		assert(mark.excludeFromContext === true, "у сохранённой метки нет флага");
		child.terminal.write(followup);
		await until(() => screen().includes(followup), 4_000, "повторный ввод не появился в TUI");
		child.terminal.write("\r");
		await until(() => requests.some(request => !request.side && request.wire.includes(followup) && request.wire.includes(answer)), 8_000, "нет следующего обычного запроса");
		// Only this turn proves it: the title request of the first one quotes the reminder by itself.
		assert(contract.wire.messages.every(part => requests.find(request => !request.side && request.wire.includes(followup)).wire.includes(part)), "памятка не дошла из TUI");
		await until(() => requests.some(request => request.side && request.wire.includes(followup) && request.wire.includes(followupAnswer)), 8_000, "нет следующего побочного запроса с ответом");
	} catch (error) {
		failure = String(error.message ?? error);
	} finally {
		release(false);
		if (child) {
			let timer;
			try {
				if (child.exitCode === null) child.kill("SIGKILL");
				await Promise.race([child.exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("OMP не завершился")), 2_000); })]);
			} catch (error) { failure ||= String(error.message ?? error); }
			clearTimeout(timer);
			try { child.terminal?.close(); } catch (error) { failure ||= String(error.message ?? error); }
		}
		try { await server?.stop(true); } catch (error) { failure ||= String(error.message ?? error); }
		try { if (dir) rmSync(dir, { recursive: true, force: true }); } catch (error) { failure ||= String(error.message ?? error); }
	}
	if (!failure && requests.some(request => request.wire.includes(mark.content[0].text) || request.wire.includes(`${contract.tui.turnMark} `))) failure = "метка попала в запрос";
	return { id, ok: !failure, detail: failure };
}

/** One request, caught before it is sent: a fake key, a scratch agent directory and HOME. */
async function snapAsync(bin, agent, name, { native = false, extensions = [], env = {} } = {}) {
	const out = `${TMP}/cap-${name}.json`, proj = `${TMP}/proj`;
	if (!existsSync(`${proj}/.git`)) run(["git", "init", "-q", proj]);
	rmSync(out, { force: true });
	const cmd = [bin, "-p", "--no-session", ...(native ? ["--no-extensions"] : []), ...[...extensions, `${HERE}/tap.js`].flatMap(path => ["-e", path]), "--model", contract.snapshotModel, "say ok"];
	const done = await runAsync(cmd, { cwd: proj, env: { PI_CODING_AGENT_DIR: agent, TAP_OUT: out, ANTHROPIC_API_KEY: "sk-ant-fake", ...env } });
	if (!existsSync(out)) throw new Error(`no snapshot ${name}: ${(done.err || done.out).slice(-400)}`);
	return json(out);
}

const bare = name => String(name).replace(/^_/, "");
/** Tools of a provider request in the flat or nested `function` shape: name -> description and schema. */
export function toolsOf(payload) {
	const list = (payload?.tools ?? []).map(tool => tool?.function ?? tool);
	return Object.fromEntries(list.filter(tool => typeof tool?.name === "string").map(tool => [bare(tool.name), { description: String(tool.description ?? ""), schema: JSON.stringify(tool.parameters ?? tool.input_schema, null, 1) }]));
}
const count = (text, part) => text.split(part).length - 1;
export const systemText = payload => [
	payload.instructions,
	...[].concat(payload.system ?? []).map(part => typeof part === "string" ? part : part.text),
	...(payload.input ?? []).filter(item => item.role === "developer").flatMap(item => typeof item.content === "string" ? [item.content] : (item.content ?? []).map(part => part.text)),
].filter(Boolean).join("\n");
/** The harness lines that must be in the request and the native lines that must not come back. */
export function wire(payload, row) {
	const tools = toolsOf(payload), messages = payload.messages ?? payload.input ?? payload.contents ?? [];
	const body = JSON.stringify(messages.filter(message => message.role === "user"));
	for (const name of contract.wire.tools) row(`запрос: тул ${name}`, name in tools);
	for (const part of contract.wire.messages) row(`запрос: памятка «${part}»`, body.includes(part));
	const sys = systemText(payload);
	for (const part of contract.wire.systemOnce ?? []) row(`запрос: system «${part.slice(0, 40)}» один раз`, count(sys, part) === 1, `найдено ${count(sys, part)}`);
	for (const part of contract.wire.systemNever ?? []) row(`запрос: system без «${part}»`, !sys.includes(part));
	for (const [name, want] of Object.entries(contract.wire)) {
		const text = tools[name]?.description;
		if (Array.isArray(want)) continue;
		if (text === undefined) { row(`запрос: тул ${name}`, false, "тула нет"); continue; }
		for (const part of want.once ?? []) row(`запрос: ${name} «${part.slice(0, 40)}» один раз`, count(text, part) === 1, `найдено ${count(text, part)}`);
		for (const part of want.never ?? []) row(`запрос: ${name} без «${part}»`, !text.includes(part));
		if (want.starts) row(`запрос: ${name} начинается с нашего текста`, [].concat(want.starts).some(start => text.startsWith(start)), text.slice(0, 60));
	}
}

/** Imports of OMP packages in the shipped .js files: specifier -> names. */
function imports(repo, manifest) {
	const found = {}, add = (spec, names) => (found[spec] = [...new Set([...(found[spec] ?? []), ...names])]);
	for (const { from } of manifest.files.filter(file => file.from.endsWith(".js"))) {
		const text = read(`${repo}/${from}`);
		for (const [, names, spec] of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*"(@oh-my-pi\/[^"]+)"/g)) add(spec, names.split(",").map(name => name.trim().split(/\s+as\s+/)[0]).filter(Boolean));
		for (const [, spec] of text.matchAll(/import\("(@oh-my-pi\/[^"]+)"\)/g)) add(spec, contract.exports[spec] ?? []);
	}
	return found;
}
const events = (repo, manifest) => [...new Set(manifest.files.filter(file => file.from.endsWith(".js")).flatMap(({ from }) => {
	const text = read(`${repo}/${from}`);
	return [...text.matchAll(/pi\.on\("([\w.]+)"/g), ...text.matchAll(/for \(const event of \[([^\]]+)\]\) pi\.on\(event/g)].flatMap(found => found[1].match(/[\w.]+/g));
}))];
export const leaves = (value, path = []) => (value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...path, key])) : [[path, value]]);
export const settingsOfAsync = async (bin, agent, env = {}) => JSON.parse((await runAsync([bin, "config", "list", "--json"], { env: { PI_CODING_AGENT_DIR: agent, ...env } })).out);
/** Setting id of a config path: the longest known prefix; the rest of the path goes into the value. */
export function settingOf(list, path) {
	for (let cut = path.length; cut > 0; cut--) {
		const id = path.slice(0, cut).join(".");
		if (id in list) return { id, value: path.slice(cut).reduce((value, key) => value?.[key], list[id].value) };
	}
}
const registered = new Map();
/** Setting id -> file of its `register({ ... })` in the sources of a version: one `git grep` per version. */
const registrations = version => {
	if (!registered.has(version)) {
		const files = new Map(), prefix = `v${version}:`;
		for (const line of git("grep", "-n", "-F", 'id: "', `v${version}`, "--", "packages/coding-agent/src").out.split("\n"))
			for (const [, id] of line.matchAll(/id: "([^"]+)"/g)) if (!files.has(id)) files.set(id, line.slice(prefix.length).split(":")[0]);
		registered.set(version, files);
	}
	return registered.get(version);
};
/** The `register({ ... })` block of a setting in the sources of a version. */
export function registration(version, id) {
	const file = registrations(version).get(id);
	if (!file) return "";
	const text = show(version, file), at = text.indexOf(`id: "${id}"`);
	return text.slice(text.lastIndexOf("register(", at), text.indexOf("});", at));
}
export const providerIds = version => Object.keys(JSON.parse(show(version, contract.providers.ids)).providers);
/** Exact selectors the config names; startup scope globs are not model ids. */
export const modelsOf = config => [...new Set([...config.enabledModels, ...Object.keys(config.compaction?.modelThresholds ?? {}), ...Object.values(config.modelRoles ?? {}).flatMap(role => role.split(",").map(id => id.trim().replace(/:\w+$/, "")))])].filter(id => !/[*?[]/.test(id));

/**
 * The harness of `repo` against OMP `version`: every reliance of the harness on OMP, one row each.
 * A row: { id, ok, detail }. Scan runs it for the new version, verify for the installed one.
 */
export async function check(version, repo, { skipSource = false } = {}) {
	source(version);
	const bin = await binary(version), { dir: agent, config, manifest } = stage(repo, `${TMP}/agent-${version}`);
	// Every omp run below gets a HOME of its own version: a new binary rewrites ~/.omp (browser relay, natives) at start.
	const env = { HOME: `${TMP}/home-${version}` };
	mkdirSync(env.HOME, { recursive: true });
	const rows = [], row = (id, ok, detail = "") => rows.push({ id, ok: Boolean(ok), detail: ok ? "" : String(detail) });
	row(`бинарь отвечает omp/${version}`, (await runAsync([bin, "--version"], { env })).out.trim() === `omp/${version}`);

	// imports: one extension that loads every OMP module the harness loads
	const wanted = imports(repo, manifest);
	const probe = `${TMP}/imp-${version}.js`, impOut = `${TMP}/imp-${version}.json`;
	rmSync(impOut, { force: true });
	// `pi.pi` is the public export: the version for the guard and the native `read` for its help topics, built as the harness builds it.
	// The host registry also gives the declared default of every setting: `config list` only shows what is in effect.
	writeFileSync(probe, `import { writeFileSync } from "node:fs";\nconst out = {};\n${Object.entries(wanted).map(([spec, names]) =>
		`try { const m = await import(${JSON.stringify(spec)}); out[${JSON.stringify(spec)}] = Object.fromEntries(${JSON.stringify(names)}.map(n => [n, typeof n.split(".").reduce((v, k) => v?.[k], m)])); } catch (error) { out[${JSON.stringify(spec)}] = String(error.message); }`).join("\n")}
try {
	const { orderedSettings } = await import("@oh-my-pi/pi-coding-agent/config/all-settings");
	out.declared = Object.fromEntries(orderedSettings().map(setting => [setting.id, setting.default ?? null]));
} catch (error) { out.declared = String(error.message); }
export default function (pi) { pi.on("session_start", () => {
	try { out["pi.pi"] = { VERSION: typeof pi.pi.VERSION, "ReadTool docTopics": typeof new pi.pi.ReadTool({ settings: pi.pi.settings }).docTopics().sources }; } catch (error) { out["pi.pi"] = String(error.message); }
	writeFileSync(process.env.IMP_OUT, JSON.stringify(out));
}); }
`);
	// The three runs share nothing but the staged agent directory: they go side by side.
	const [plain, full, list] = await Promise.all([snapAsync(bin, agent, `${version}-native`, { native: true, extensions: [probe], env: { ...env, IMP_OUT: impOut } }), snapAsync(bin, agent, `${version}-full`, { env }), settingsOfAsync(bin, agent, env)]);
	// An import the extension loader refuses (a removed module path) leaves no file: that is a row, not a crash.
	const { declared: answer, ...captured } = existsSync(impOut) ? json(impOut) : { "проба импортов": "расширение не загрузилось" };
	for (const [spec, names] of Object.entries(captured)) {
		if (typeof names === "string") row(`импорт ${spec}`, false, names);
		else for (const [name, kind] of Object.entries(names)) row(`импорт ${spec}: ${name}`, kind !== "undefined" && (!(name in contract.kinds) || kind === contract.kinds[name]), kind);
	}
	const declared = isMap(answer) ? answer : {};
	const unread = [...new Set([...Object.keys(list), ...Object.keys(declared)])].filter(id => !(id in list && id in declared));
	row("объявленные умолчания: весь реестр настроек", Object.keys(declared).length && !unread.length, typeof answer === "string" ? answer : unread.slice(0, 6).join(", "));
	const types = show(version, "packages/coding-agent/src/extensibility/extensions/types.ts");
	for (const name of events(repo, manifest)) row(`событие расширений ${name}`, types.includes(`"${name}"`));

	// markers of our texts in the native texts
	const nativeTools = toolsOf(plain.payload), texts = json(`${repo}/${contract.guard.texts}`);
	for (const [name, { from }] of Object.entries(texts.tools)) if (from) row(`маркер родного хвоста ${name}: «${from}»`, nativeTools[name]?.description.includes(from));
	wire(full.payload, row);

	// settings: our keys are known and take effect
	for (const [path, value] of leaves(config)) {
		const setting = settingOf(list, path);
		row(`настройка ${path.join(".")}`, setting && JSON.stringify(setting.value) === JSON.stringify(value), setting ? `действует ${JSON.stringify(setting.value)}, у нас ${JSON.stringify(value)}` : "OMP такой настройки не знает");
	}

	// providers; the models of the config that the built-in catalog knows (live catalogs need a login: probe checks them)
	const ids = providerIds(version), disabled = new Set(config.disabledProviders), open = ids.filter(id => !disabled.has(id));
	row("открыты только разрешённые провайдеры", open.sort().join() === [...contract.providers.open].sort().join(), `открыты: ${open.join(", ")}`);
	const catalog = new Set(full.models ?? []);
	const models = modelsOf(config).filter(id => catalog.has(id));

	// source anchors
	if (!skipSource) for (const entry of contract.source) row(`опора: ${entry.use}`, new RegExp(entry.has).test(show(version, entry.path)), `в ${entry.path} нет /${entry.has}/`);
	return { rows, bin, agent, config, manifest, plain, full, list, declared, models };
}

export function report(title, rows) {
	const failed = rows.filter(item => !item.ok);
	return [`## ${title}: ${rows.length - failed.length} из ${rows.length}`, ...failed.map(item => `- FAIL ${item.id}${item.detail ? `: ${item.detail}` : ""}`)].join("\n");
}
