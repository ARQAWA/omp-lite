// Runs inside an OMP `eval` cell: write, tool and print are its globals.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeOrder } from "../blindreview/gate.js";

// Keeps `agy` read-only: the deny rule stops its file tools, the OS sandbox stops its shell.
// `--mode plan` cannot do it: it has no effect together with `--disable-slash-commands`.
const READ_ONLY = JSON.stringify({
	agentMode: "",
	toolPermission: "proceed-in-sandbox",
	permissions: { allow: ["read_file(*)"], deny: ["write_file(*)"] },
});

const levelOf = model => model.split(/[:-]/).at(-1);
const load = run => JSON.parse(readFileSync(`${run}/state.json`, "utf8"));

function save(state) {
	writeFileSync(`${state.run}/state.json`, JSON.stringify(state, null, "\t"));
	print(`run: ${state.run}`);
	for (const [name, { model, id }] of Object.entries(state.members)) {
		print(`${name}: ${model}, answer in ${id ? `agent://${id}` : `${state.run}/${name}-${state.round}.md`}`);
	}
}

// A background job that `wait` watches. It fails on an empty answer too.
async function runAgy({ run, repo, round, ask }, name, model, resume = "") {
	const out = `${run}/${name}-${round}`;
	const agy = `agy --disable-slash-commands --sandbox --settings '${READ_ONLY}' --model ${model} ${resume} --output-format json -p='${ask}'`;
	const answer = `jq -er '.response | select(. != "")' '${out}.json'`;
	await tool.bash({ timeout: 0, command: `(cd '${repo}' && ${agy} > '${out}.json' && ${answer} > '${out}.md') &` });
}

async function start(state, name, model) {
	if (!model.includes("/")) {
		await runAgy(state, name, model);
		return { model };
	}
	// A call per member: one refused model cancels its whole call.
	for (const candidate of [model, `${state.own}:${levelOf(model)}`]) {
		const task = { name, model: candidate, solutionSpace: "open expert check", task: state.ask };
		const spawned = await tool.task({ context: "independent check", tasks: [task] });
		if (!spawned.hasError) return { model: candidate, id: spawned.details.progress[0].id };
		print(spawned.text);
	}
}

// `rules`: the task text of the members; the `council` skill passes its own.
export async function check({ models, own, order, rules = `${import.meta.dir}/member.md`, ...fields }) {
	// A real folder of its own: `agy` cannot read `local://`, and two runs must not share files.
	const run = mkdtempSync(join(tmpdir(), "consensus-"));
	const { session, words } = await takeOrder(order);
	writeFileSync(`${run}/order.md`, words);
	const head = Object.entries({ session, order: `${run}/order.md`, ...fields }).map(([key, value]) => `${key}: ${value}`);
	const text = readFileSync(rules, "utf8");
	// The manifesto has one source: the rules of the blind reviewer.
	const reviewer = readFileSync(`${import.meta.dir}/../blindreview/reviewer.md`, "utf8");
	const [manifesto] = reviewer.match(/\*\*The owner's manifesto[\s\S]*?(?=\n\n1\. )/);
	writeFileSync(`${run}/task.md`, `${head.join("\n")}\n\n${text.replace("{{manifesto}}", () => manifesto)}`);

	const ask = `Read ${run}/task.md to the end and do exactly what it says.`;
	const state = { run, repo: fields.repo, own, round: 1, ask };
	const started = await Promise.all(models.map((model, i) => start(state, `Member${i + 1}`, model)));
	state.members = Object.fromEntries(started.map((member, i) => [`Member${i + 1}`, member]));
	save(state);
}

// A member whose run failed: a fresh agent on the lead's own model gets the question of the current round.
export async function replace({ run, name }) {
	const state = load(run);
	state.members[name] = await start(state, name, `${state.own}:${levelOf(state.members[name].model)}`);
	save(state);
}

export async function discuss({ run, list }) {
	const state = load(run);
	state.round += 1;
	// No apostrophes: the text goes to `agy` in single quotes.
	state.ask = `Consensus round. The lead checked the answers of all members and merged them into one numbered list without authors: ${list}. The order, the material and the rules of judgment are in ${run}/task.md. Read the list, open the real place behind every number yourself, and reply with one line per number and nothing else: "<n> agree" (true and worth doing as written) or "<n> disagree: <the fact at file:line, or the words of the owner, that refutes it>". A number with two sides: "<n> <the side you hold>: <the fact or the reason that decides it>". Only facts count: not how many may think so, and not that a point was yours.`;
	save(state);
	await Promise.all(Object.entries(state.members).map(async ([name, { model, id }]) => {
		if (id) return await write(`agent://${id}`, state.ask);
		const { conversation_id } = JSON.parse(readFileSync(`${run}/${name}-1.json`, "utf8"));
		await runAgy(state, name, model, `--conversation ${conversation_id}`);
	}));
}
