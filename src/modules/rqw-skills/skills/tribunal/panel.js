// Runs inside an OMP `eval` cell: read, write, tool and print are its globals.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

const LEVEL = /[:-](low|medium|high|xhigh|max|persistent)$/;

// Who checks a spec: the first that starts. The lead's own model closes the queue, unless in it already. Google only through `agy`.
const LIGHT = ["gemini-helium-high", "opencode-go/deepseek-v4.1-flash:high", "openai-codex/gpt-6.1-terra:high", "anthropic/claude-sonnet-5-6:medium"];

// Lock files and logs stay in the list only.
const HIDDEN = /(?:\.log(?:\.\d+)?|\.lockb?|-lock\.(?:json|yaml)|\/go\.sum)"?$/;
// Keys go nowhere, the list included.
const SECRETS = [".env*", "*.pem", "*.key", "credentials.json"].map(name => `:(exclude,glob)**/${name}`);

const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
const load = run => JSON.parse(readFileSync(`${run}/state.json`, "utf8"));
const answerFile = ({ run }, name, { id, round }) => (id ? `agent://${id}` : `${run}/${name}-${round}.md`);

// A subagent's transcript lies in a folder named after its parent's transcript.
function ownerSession(file) {
	while (existsSync(`${dirname(file)}.jsonl`)) file = `${dirname(file)}.jsonl`;
	return file;
}

// The branch OMP replays, from the leaf up by `parentId`: rewound turns are off it, while compaction, `/clear`
// and the history a fork copied are on it. `archive` and `history://` lack `/skill:` texts or `/clear`.
async function branch(file) {
	const entries = (await Bun.file(file).text()).split("\n").filter(Boolean).map(line => JSON.parse(line));
	const byId = new Map(entries.map(entry => [entry.id, entry]));
	// OMP's leaf: the last entry, or the one a late off-branch marker keeps.
	const { id, activeLeafId: leaf = id } = entries.at(-1);
	const path = [];
	for (let next = leaf; next; next = path.at(-1).parentId) {
		const entry = byId.get(next);
		if (!entry || path.length === entries.length) throw new Error(`Broken transcript ${file} at entry ${next}.`);
		path.push(entry);
	}
	return path.reverse();
}

const textOf = content => (typeof content === "string" ? content : content.filter(part => part.type === "text").map(part => part.text).join("\n"));

// Owner messages and answered `ask` calls, each after the replies it answers: those that ended a turn since the
// previous one, and the last.
function orderFrom(entries) {
	const parts = [], asks = new Map();
	let replies = [], last;
	const add = (who, at, text) => parts.push(`=== ${who}, ${at}\n${text}`);
	const addReplies = () => {
		if (last && !replies.includes(last)) replies.push(last);
		for (const reply of replies) add("assistant", ...reply);
		replies = [];
		last = undefined;
	};
	for (const { type, timestamp: at, message, customType, attribution, content, details } of entries) {
		const skill = customType === "skill-prompt" && attribution === "user";
		// The owner's message from another client of the same session.
		const remote = customType === "collab-prompt" && attribution === "user";
		// A `/btw` prompt he sent to the agent. A draft never sent has no entry.
		const side = customType === "btw-inject" && attribution === "user";
		if (skill || remote || side || (message?.role === "user" && message.attribution !== "agent" && !message.synthetic)) {
			addReplies();
			const origin = side ? ", sent from /btw, maybe in a side answer's words: no direct permission to pay" : "";
			add("owner", at + origin, skill ? `/skill:${details.name} ${details.args ?? ""}` : textOf(remote || side ? content : message.content));
		} else if (type === "reset_boundary") {
			addReplies();
			parts.push(`=== /clear, ${at}`);
		} else if (message?.role === "assistant") {
			const text = textOf(message.content);
			const calls = message.content.filter(part => part.type === "toolCall");
			if (text) last = [at, text];
			if (text && !calls.length) replies.push(last);
			for (const call of calls) if (call.name === "ask") asks.set(call.id, JSON.stringify(call.arguments));
		} else if (asks.has(message?.toolCallId)) {
			addReplies();
			add(message.isError ? "ask failed" : "ask", at, `${asks.get(message.toolCallId)}\n${textOf(message.content)}`);
		}
	}
	return parts;
}

// The order from the owner's session, or the author's own `order` when no session file holds owner words.
export async function takeOrder({ from, order }) {
	// Not `sh`: a cell's own `const sh` replaces that helper for the whole kernel.
	const file = (await tool.bash({ command: 'echo "$PI_SESSION_FILE"' })).text.split("\n")[0].trim();
	const parts = file ? orderFrom(await branch(ownerSession(file))) : [];
	const owner = parts.filter(part => part.startsWith("=== owner, "));
	// A subagent of an unsaved session has only its own transcript, with no owner words in it.
	if (!owner.length) {
		if (!order) throw new Error("No owner words in a session file: pass `order`.");
		return `Typed by the author: judge only what stands here.\n\n${order}`;
	}
	if (!from) return parts.join("\n\n");
	const plain = text => text.replace(/\s+/g, "").toLowerCase();
	const opening = owner.find(part => plain(part).includes(plain(from)));
	if (!opening) throw new Error(`No owner message holds "${from}". They begin with:\n${owner.map(part => part.replace(/\s+/g, " ").slice(11, 130)).join("\n")}`);
	// With the reply it answers.
	return parts.slice(Math.max(parts.indexOf(opening) - 1, 0)).join("\n\n");
}

function git(repo, args, env) {
	const { status, stdout, stderr } = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, ...env } });
	if (status !== 0) throw new Error(stderr);
	return stdout;
}

const inGit = repo => spawnSync("git", ["-C", repo, "rev-parse"]).status === 0;

// The work as it stands, new files included, as a git tree. The project's own index stays untouched.
function treeOf({ run, repo, paths }) {
	const own = resolve(repo, git(repo, ["rev-parse", "--git-path", "index"]).trim());
	const env = { GIT_INDEX_FILE: `${run}/index` };
	// By the time of the index git knows which files to reread: a newer copy hides an edit made in the same second.
	if (existsSync(own)) cpSync(own, env.GIT_INDEX_FILE, { preserveTimestamps: true });
	git(repo, ["add", "-A", "--", ...paths], env);
	return git(repo, ["write-tree"], env).trim();
}

function diffOf(repo, args) {
	const patch = git(repo, ["diff", ...args]).split(/^(?=diff --git )/m).filter(part => !HIDDEN.test(part.split("\n", 1)[0]));
	return `${git(repo, ["diff", "--stat=300", ...args])}\n${patch.join("")}`;
}

// Two folders as trees of a store in the run: `diff --no-index` takes no exclusions.
function folderDiff(run, folders) {
	const store = `${run}/folders`;
	git(run, ["init", "-q", store]);
	const trees = folders.map((folder, i) => {
		const env = { GIT_DIR: `${store}/.git`, GIT_WORK_TREE: folder, GIT_INDEX_FILE: `${store}/index-${i}` };
		// `-f`: a folder is compared whole, whatever its `.gitignore` says.
		git(folder, ["add", "-A", "-f", "--", ".", ...SECRETS], env);
		return git(folder, ["write-tree"], env).trim();
	});
	return diffOf(store, trees);
}

// OMP ids take the level after ":", `agy` ids after "-". A level in the id wins over the one of the word.
function withLevel(model, level) {
	const id = model.replace(LEVEL, "");
	const fallback = id === "anthropic/claude-sonnet-5-6" ? "medium" : level;
	return `${id}${id.includes("/") ? ":" : "-"}${model.match(LEVEL)?.[1] ?? fallback}`;
}

// A background job that `wait` watches. It fails on an empty answer too.
async function runAgy({ run, repo, round, ask }, name, model, resume = "") {
	const out = `${run}/${name}-${round}`;
	const agy = `HARNESS_MINI_HEADLESS=1 agy --model ${model} ${resume} --output-format json -p=${quote(ask)} </dev/null`;
	const answer = `jq -er '.response | select(. != "")' '${out}.json'`;
	const spawned = await tool.bash({ timeout: 0, command: `(cd ${quote(repo)} && ${agy} > '${out}.json' && ${answer} > '${out}.md') &` });
	const job = spawned.details?.backgroundJobs?.[0]?.id;
	if (spawned.isError || spawned.hasError || !job) throw new Error(spawned.text || "No background job");
	return { model, round, job };
}

// One refusal must not hide other jobs that did start.
async function launch(state, name, model, ask = state.ask, previous) {
	const { run, round } = state;
	try {
		if (previous?.id) {
			await write(`agent://${previous.id}`, ask);
			return { model, round, id: previous.id };
		}
		if (!model.includes("/")) {
			// Without a login `agy` may wait for a browser instead of failing.
			const { text } = await tool.bash({ command: "agy login --status </dev/null >/dev/null 2>&1 && echo yes || echo no" });
			if (!text.startsWith("yes")) throw new Error("agy is not installed or not logged in");
			if (!previous) return await runAgy({ ...state, ask }, name, model);
			const { conversation_id } = JSON.parse(readFileSync(`${run}/${name}-${previous.round}.json`, "utf8"));
			return await runAgy({ ...state, ask }, name, model, `--conversation ${conversation_id}`);
		}
		// A call per member: one refused model cancels its whole call.
		const task = { name, model, solutionSpace: "open expert check", task: ask };
		const spawned = await tool.task({ context: "independent check", tasks: [task] });
		const id = spawned.details?.progress?.[0]?.id;
		// The older OMP pinned on the VDI says hasError.
		if (spawned.isError || spawned.hasError || !id) throw new Error(spawned.text || "No task id");
		return { model, round, id };
	} catch (error) {
		print(`${name}: ${model} did not start: ${error.message}`);
	}
}

function save(state, names = Object.keys(state.members)) {
	writeFileSync(`${state.run}/state.json`, JSON.stringify(state, null, "\t"));
	print(`run: ${state.run}`);
	if (!names.length) return print("No member started. Do not wait.");
	for (const name of names) print(`${name}: ${state.members[name].model}`);
	print(`read when all have answered: ${names.map(name => answerFile(state, name, state.members[name])).join(";")}`);
}

// Nobody came or nobody answered: a fresh agent on the next model of the reserve, each asked once per run.
async function standIn(state) {
	if (!state.reserve.length) throw new Error("The lead's own model was already asked in this run: the work is not checked.");
	let member;
	while (!member && state.reserve.length) member = await launch(state, "Member1", state.reserve.shift());
	state.members = member ? { Member1: member } : {};
	save(state);
}

// A real folder of its own: `agy` cannot read `local://`, and two runs must not share files.
function newRun() {
	// Runs untouched for three days are over.
	for (const old of new Bun.Glob("tribunal-*").scanSync({ cwd: tmpdir(), absolute: true, onlyFiles: false })) {
		if (statSync(old).mtimeMs < Date.now() - 3 * 86_400_000) rmSync(old, { recursive: true, force: true });
	}
	return mkdtempSync(join(tmpdir(), "tribunal-"));
}

// A real copy of the spec for the checker: `agy` cannot open `local://`. Without a spec `read` rejects.
async function copySpec(run) {
	const spec = await read("local://PLAN.md").catch(() => "");
	if (!spec) return;
	writeFileSync(`${run}/spec.md`, spec);
	return `${run}/spec.md`;
}

// `role`: "judge" of finished work, "advisor" before it, or "spec": the check of the spec of an accepted plan.
export async function start({ role, level, repo, base, from, order, own, models, focus, ...fields }) {
	// The owner names nobody for a spec: its checker comes from the reserve, at high.
	if (role === "spec") [models, level] = [[], "high"];
	else if (!models?.length || !level) throw new Error("Pass `models`, only those the owner named (none: ask him which), and `level`, the one of his word.");
	const words = await takeOrder({ from, order });
	const run = newRun();
	const outside = String(fields.outside ?? "").split(/[,\n]/).map(path => path.trim()).filter(Boolean);
	const paths = [".", ...SECRETS, ...outside.map(path => `:(exclude)${path}`)];
	const state = { run, repo, role, round: 1, paths, checks: fields.checks };
	const material = { ...fields, repo, order: `${run}/order.md`, spec: await copySpec(run), diff: `${run}/diff.patch` };
	writeFileSync(material.order, words);
	const judge = readFileSync(`${import.meta.dir}/judge.md`, "utf8");
	if (role === "judge") {
		if (inGit(repo)) state.tree = treeOf(state);
		if (base === "none") material.diff = "none";
		else writeFileSync(material.diff, isAbsolute(base) ? folderDiff(run, [base, repo]) : diffOf(repo, [base, state.tree, "--", ...paths]));
	}
	[material.manifesto] = judge.match(/\*\*The owner's manifesto[\s\S]*?(?=\n\n1\. )/);
	const text = role === "judge" ? judge : readFileSync(`${import.meta.dir}/${role === "spec" ? "../lplan/check.md" : "../council/advisor.md"}`, "utf8");
	writeFileSync(`${run}/task.md`, text.replace(/\{\{(\w+)\}\}/g, (_, key) => material[key] || "none"));
	state.ask = `You are an independent senior engineer. Use only the evidence in the task and its sources, not memory or other agents. Read the originals, not summaries. For documents use curl or OMP read (https://, issue://owner/repo/n, pr://owner/repo/n, its diff at /diff/all). Reply only in the task's exact format, not a general report. Read ${run}/task.md to the end and do exactly what it says.`;

	const wanted = models.map(model => withLevel(model, level));
	// The stand-in takes the first level the owner named, otherwise the one of the word.
	const named = models.map(model => model.match(LEVEL)?.[1]).find(Boolean);
	state.reserve = [withLevel(named ? `${own}:${named}` : own, level)];
	if (role === "spec") state.reserve = [...new Set([...LIGHT, ...state.reserve])].filter(model => !model.startsWith("google-ai-ultra/"));
	const started = await Promise.all(wanted.map((model, i) => {
		const ask = focus?.[i] ? `${state.ask} Focus: ${focus[i]}` : state.ask;
		return launch(state, `Member${i + 1}`, model, ask);
	}));
	state.members = Object.fromEntries(started.flatMap((member, i) => (member ? [[`Member${i + 1}`, member]] : [])));
	if (started.some(Boolean)) save(state);
	else await standIn(state);
}

export async function replace({ run }) {
	await standIn(load(run));
}

// `answers`: the last answer of each member, {"1": text}.
function refuseUndecided(state, answers, points, checks) {
	// The first round also counts every number up to `FINDINGS n`: a lost row must not lose its finding.
	const numbers = Object.entries(answers).flatMap(([member, text]) => {
		const rows = [...text.matchAll(/^(\d+)\.? (?!closed|dropped)/gm)].map(([, n]) => Number(n));
		const claimed = state.round === 1 ? Number(text.match(/^FINDINGS (\d+)/m)?.[1] ?? 0) : 0;
		const upToClaimed = Array.from({ length: claimed }, (_, i) => i + 1);
		return [...new Set([...rows, ...upToClaimed])].map(n => `${member}.${n}`);
	});
	const DECISION = /^(\d+\.\d+) (?:не )?взял: *\S/i;
	const decided = points.map(point => point.match(DECISION)?.[1]);
	const undecided = numbers.filter(number => !decided.includes(number));
	if (undecided.length) throw new Error(`No decision, or nothing after "взял:" / "не взял:": ${undecided.join(", ")}`);
	// Nothing was fixed: nothing to repeat.
	const fixedAny = points.some(point => /^\d+\.\d+ взял/i.test(point));
	if (fixedAny && state.checks && !checks) throw new Error("There is a fix and `start` had `checks`: pass the repeated tests and builds, or why there are none.");
}

// `fixes.patch` for the lead, and the same fixes as the judges read them.
function takeFixes({ run, repo, tree, paths }) {
	if (!tree) return "Outside git: the changed places stand in the decisions.";
	const args = [tree, treeOf({ run, repo, paths }), "--", ...paths];
	writeFileSync(`${run}/fixes.patch`, git(repo, ["diff", "--binary", ...args]));
	return diffOf(repo, args);
}

export async function next({ run, points, checks }) {
	const state = load(run), answers = {};
	for (const [name, member] of Object.entries(state.members)) {
		const file = answerFile(state, name, member);
		const text = member.id || existsSync(file) ? await read(file) : "";
		if (text) answers[name.slice("Member".length)] = text;
	}
	const judges = state.role === "judge";
	if (judges) refuseUndecided(state, answers, points, checks);
	const fixes = judges && takeFixes(state);
	// The lead has fixed the spec in between.
	if (state.role === "spec") await copySpec(run);
	state.round += 1;
	const asked = Object.keys(answers).filter(n => !judges || points.some(point => point.startsWith(`${n}.`)));
	const started = await Promise.all(asked.map(async n => {
		const name = `Member${n}`, member = state.members[name], file = `${run}/points-${state.round}-${n}.md`;
		const own = points.filter(point => point.startsWith(`${n}.`)).map(point => point.slice(n.length + 1));
		writeFileSync(file, judges ? `# Decisions on your findings\n${own.join("\n")}\n\n# Repeated runs\n${checks ?? "none"}\n\n# Fixes\n${fixes}\n` : points.join("\n"));
		const ask = `A second round: read ${file} to the end and answer as ${run}/task.md says for a second round.`;
		const confirmed = await launch(state, name, member.model, ask, member);
		if (!confirmed) {
			delete state.members[name];
			return;
		}
		state.members[name] = confirmed;
		return name;
	}));
	save(state, started.filter(Boolean));
}

// The work itself in `agy`: it edits the project and nothing else.
export async function work({ model, repo, task }) {
	const ask = `You are a senior engineer. Read ${task} to the end and do exactly what it says. Change only the named project. Never commit. Ask nothing. In your final message report what you changed and what you did not check.`;
	const state = { run: newRun(), repo, round: 1, ask };
	const worker = await launch(state, "Worker", withLevel(model, "high"));
	if (worker) print(`Worker: ${worker.model}, answer in ${answerFile(state, "Worker", worker)}`);
}
