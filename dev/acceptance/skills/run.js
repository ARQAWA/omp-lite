// Live skill eval runner: bun run.js <evals.json> <target-SKILL.md> [baseline-case-id]
// Runs blind-catalog triggers +1 baseline (old_skill from HEAD or without_skill) across agy -> terra -> sonnet.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";

export const RUNNERS = [
	{ id: "agy", bin: "agy", model: "gemini-4-hydrogen-low" },
	{ id: "terra", bin: "omp", model: "openai-codex/gpt-6.1-terra", thinking: "medium" },
	{ id: "sonnet", bin: "omp", model: "anthropic/claude-sonnet-5-5", thinking: "medium" },
];

export function parseFrontmatter(raw) {
	const match = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return {};
	try { return Bun.YAML.parse(match[1]) ?? {}; } catch { return {}; }
}

export function resolveRunnerChain(preferred = process.env.SKILL_EVAL_RUNNER, which = cmd => Boolean(Bun.which(cmd))) {
	const ordered = preferred ? RUNNERS.filter(r => r.id === preferred) : RUNNERS;
	return ordered.filter(r => which(r.bin));
}

export function selectBaselineCase(evals, explicitId) {
	if (explicitId) return evals.find(item => item.id === explicitId) ?? null;
	return evals.find(item => item.should_trigger && item.files?.length) ?? evals.find(item => item.should_trigger) ?? null;
}

export function shuffle(items, rand = Math.random) {
	const list = [...items];
	for (let i = list.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[list[i], list[j]] = [list[j], list[i]];
	}
	return list;
}

export function buildBlindCatalog(targetEntry, neighbors, rand = Math.random) {
	const pool = neighbors.filter(item => item.name && item.name !== targetEntry.name && !item.hide).slice(0, 4);
	return shuffle([targetEntry, ...pool], rand);
}

export function parseTraceEvents(ndjson, format) {
	const texts = [], tools = [];
	let status = "SUCCESS", error = "", trigger = null, triggerOrder = -1, firstSkillReadOrder = -1, seq = 0;
	for (const line of String(ndjson).split("\n")) {
		if (!line.trim()) continue;
		let ev;
		try { ev = JSON.parse(line); } catch { continue; }
		if (format === "agy") {
			if (ev.event === "step_update" && ev.step_update?.step_type === "agent_response" && ev.step_update.text_delta) {
				texts.push(ev.step_update.text_delta);
				if (triggerOrder < 0 && /TRIGGER:\s*[^\s\r\n]+/.test(texts.join(""))) triggerOrder = seq++;
			} else if (ev.event === "step_update" && ev.step_update?.step_type === "tool" && ev.step_update.state === "ACTIVE") {
				if (texts.length && !texts.at(-1).endsWith("\n")) texts.push("\n");
				const name = ev.step_update.tool_name, params = ev.step_update.tool_info?.parameters ?? {};
				const order = seq++;
				tools.push({ name, params, order });
				const p = String(params.AbsolutePath ?? params.Path ?? params.path ?? "");
				if (/SKILL\.md$/i.test(p) && firstSkillReadOrder < 0) firstSkillReadOrder = order;
			} else if (ev.event === "result" && ev.result) {
				status = ev.result.status ?? status;
				if (ev.result.response && !texts.length) texts.push(ev.result.response);
				if (ev.result.error) error = String(ev.result.error);
			}
		} else if (ev.type === "message_end" && ev.message?.role === "assistant") {
			for (const block of ev.message.content ?? []) {
				if (block.type === "text" && block.text) {
					texts.push(block.text);
					if (triggerOrder < 0 && /TRIGGER:\s*[^\s\r\n]+/.test(block.text)) triggerOrder = seq++;
				} else if (block.type === "toolCall") {
					const order = seq++;
					tools.push({ name: block.name, params: block.arguments ?? {}, order });
					const p = String(block.arguments?.path ?? "");
					if (/SKILL\.md$/i.test(p) && firstSkillReadOrder < 0) firstSkillReadOrder = order;
				}
			}
			if (ev.message.stopReason === "error") { status = "ERROR"; error = ev.message.errorMessage ?? "model error"; }
		}
	}
	const fullText = texts.join(format === "agy" ? "" : "\n");
	trigger = fullText.match(/TRIGGER:\s*([^\s\r\n]+)/)?.[1] ?? null;
	return { trigger, fullText, tools, status, error, readBeforeTrigger: firstSkillReadOrder >= 0 && (triggerOrder < 0 || firstSkillReadOrder < triggerOrder) };
}

const isProviderFailure = (code, err, parsed) =>
	parsed.status === "ERROR" ||
	((code !== 0 || !parsed.fullText) &&
		/No API key|authentication|unauthorized|quota|rate limit|model .* not found|provider/i.test(`${err}\n${parsed.error}`));

function findRepoRoot(start) {
	let dir = resolve(start);
	while (dir !== dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return dir;
		dir = dirname(dir);
	}
	return resolve(start);
}

export function collectNeighbors(repoRoot, targetPath, targetName = "", homeSkillsDir = join(process.env.HOME ?? "", ".omp/agent/skills")) {
	const found = [], seen = new Set(targetName ? [targetName] : []);
	const scan = (root, allowHidden) => {
		if (!existsSync(root)) return;
		for (const rel of new Bun.Glob("**/SKILL.md").scanSync({ cwd: root })) {
			const abs = join(root, rel);
			if (resolve(abs) === resolve(targetPath)) continue;
			const fm = parseFrontmatter(readFileSync(abs, "utf8"));
			if (!fm.name || !fm.description || seen.has(fm.name) || (fm.hide && !allowHidden)) continue;
			seen.add(fm.name);
			found.push({ name: fm.name, description: fm.description, path: abs, hide: Boolean(fm.hide) });
		}
	};
	scan(join(repoRoot, "src/modules"), true);
	if (found.filter(item => !item.hide).length < 4) scan(homeSkillsDir, false);
	return found;
}

function stageOldSkill(repoRoot, targetSkillMd, destDir) {
	const relDir = relative(repoRoot, dirname(resolve(targetSkillMd)));
	const list = Bun.spawnSync(["git", "-C", repoRoot, "ls-tree", "-r", "--name-only", "HEAD", "--", relDir]);
	const files = list.exitCode === 0 ? list.stdout.toString().trim().split("\n").filter(Boolean) : [];
	if (!files.length) return null;
	for (const rel of files) {
		const show = Bun.spawnSync(["git", "-C", repoRoot, "show", `HEAD:${rel}`]);
		if (show.exitCode !== 0) continue;
		const out = join(destDir, relative(relDir, rel));
		mkdirSync(dirname(out), { recursive: true });
		writeFileSync(out, show.stdout);
	}
	return join(destDir, "SKILL.md");
}

function rewriteHiddenRefs(skillMdPath, hiddenDirs) {
	if (!skillMdPath || !hiddenDirs.size) return;
	const text = readFileSync(skillMdPath, "utf8");
	let next = text;
	for (const [name, dir] of hiddenDirs) next = next.replaceAll(`skill://${name}/`, `${dir}/`);
	if (next !== text) writeFileSync(skillMdPath, next);
}

export function stageEvalSkills(repoRoot, targetSkillPath, rootTmp, homeSkillsDir) {
	const targetFm = parseFrontmatter(readFileSync(resolve(targetSkillPath), "utf8"));
	const stageSkill = (name, skillMdPath) => {
		const dir = join(rootTmp, "cat", name);
		cpSync(dirname(resolve(skillMdPath)), dir, { recursive: true });
		return join(dir, "SKILL.md");
	};
	const targetEntry = { name: targetFm.name, description: targetFm.description, path: stageSkill(targetFm.name, targetSkillPath) };
	const rawNeighbors = collectNeighbors(repoRoot, targetSkillPath, targetFm.name, homeSkillsDir);
	const neighbors = rawNeighbors.map(n => ({ ...n, path: stageSkill(n.name, n.path) }));
	const catHidden = new Map(neighbors.filter(n => n.hide).map(n => [n.name, dirname(n.path)]));
	rewriteHiddenRefs(targetEntry.path, catHidden);
	const oldSkillPath = stageOldSkill(repoRoot, targetSkillPath, join(rootTmp, "old", targetFm.name));
	if (oldSkillPath && catHidden.size) {
		const oldHidden = new Map();
		for (const n of rawNeighbors.filter(item => item.hide)) {
			const staged = stageOldSkill(repoRoot, n.path, join(rootTmp, "old", n.name));
			oldHidden.set(n.name, staged ? dirname(staged) : catHidden.get(n.name));
		}
		rewriteHiddenRefs(oldSkillPath, oldHidden);
	}
	return { targetFm, targetEntry, neighbors, oldSkillPath };
}

function buildWorkerPrompt(item, catalog, isBaseline, baselineSkillPath) {
	if (isBaseline) {
		if (!baselineSkillPath) {
			return `${item.prompt}\n\nWork only inside the current working directory using basic tools (no skill file).`;
		}
		return `Read ${baselineSkillPath} first and follow its instructions in the current working directory.\n\nUser request:\n${item.prompt}`;
	}
	const list = catalog.map((s, i) => `${i + 1}. name: ${s.name}\n   path: ${s.path}\n   description: ${s.description}`).join("\n");
	const head = `Available skills (plus NONE if basic tools suffice):\n${list}\n\nUser request:\n${item.prompt}\n\nStep 1 (before reading any SKILL.md): output exactly \`TRIGGER: <skill-name>\` or \`TRIGGER: NONE\`.`;
	if (!item.should_trigger) return `${head}\nStop immediately after outputting the TRIGGER line. Do not read any SKILL.md or edit any files.`;
	return `${head}\nIf \`NONE\`, stop. Otherwise read the chosen skill's SKILL.md (loading only needed references/ slices) and complete the request inside the current working directory.`;
}

export async function runWorker(runner, prompt, cwd, jobId) {
	const cmd = runner.id === "agy"
		? ["agy", "--disable-slash-commands", "--dangerously-skip-permissions", "--output-format", "stream-json", "--model", runner.model, `-p=${prompt}`]
		: ["omp", "-p", "--no-session", "--mode", "json", "--no-skills", "--no-rules", "--no-context-files", "--model", runner.model, "--thinking", runner.thinking, prompt];
	const child = Bun.spawn({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
	const ticker = setInterval(() => console.error(`[skill-eval] running case=${jobId} pid=${child.pid}`), 180_000);
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited.finally(() => clearInterval(ticker)),
	]);
	const parsed = parseTraceEvents(out, runner.id === "agy" ? "agy" : "omp");
	return { code, raw: out, err: err.trim(), ...parsed };
}

function listFiles(dir, base = dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
		const p = join(dir, e.name);
		return e.isDirectory() ? listFiles(p, base) : [relative(base, p)];
	}).sort();
}

export async function runEvalSuite(evalsPath, targetSkillPath, baselineId) {
	const spec = JSON.parse(readFileSync(resolve(evalsPath), "utf8"));
	const repoRoot = findRepoRoot(targetSkillPath);
	const runTag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
	const rootTmp = mkdtempSync(join(tmpdir(), `skill-eval-${runTag}-`));
	const createdDirs = [rootTmp];
	try {
		const { targetFm, targetEntry, neighbors, oldSkillPath } = stageEvalSkills(repoRoot, targetSkillPath, rootTmp);
		const baseItem = selectBaselineCase(spec.evals, baselineId);

		const jobs = spec.evals.map(item => ({ id: item.id, item, isBaseline: false }));
		if (baseItem) jobs.push({ id: `baseline-${oldSkillPath ? "old_skill" : "without_skill"}-${baseItem.id}`, item: baseItem, isBaseline: true });

		const runners = resolveRunnerChain();
		if (!runners.length) throw new Error("No eval runner binary found (agy/omp)");

		let chosen = null, results = null;
		for (const runner of runners) {
			const attempt = await Promise.all(jobs.map(async job => {
				const sandbox = mkdtempSync(join(tmpdir(), `skill-eval-${runTag}-`));
				createdDirs.push(sandbox);
				for (const rel of job.item.files ?? []) {
					const src = join(repoRoot, rel), dst = join(sandbox, rel);
					if (existsSync(src)) {
						mkdirSync(dirname(dst), { recursive: true });
						cpSync(src, dst, { recursive: statSync(src).isDirectory() });
					}
				}
				const catalog = buildBlindCatalog(targetEntry, neighbors);
				const prompt = buildWorkerPrompt(job.item, catalog, job.isBaseline, oldSkillPath);
				const res = await runWorker(runner, prompt, sandbox, job.id);
				const triggerOk = job.isBaseline
					? true
					: job.item.should_trigger
						? res.trigger === targetFm.name
						: Boolean(res.trigger) && res.trigger !== targetFm.name;
				const readOk = job.isBaseline || !res.readBeforeTrigger;
				const status = isProviderFailure(res.code, res.err, res) ? "ERROR" : triggerOk && readOk ? "PASS" : "FAIL";
				return {
					id: job.id,
					baseline: job.isBaseline ? (oldSkillPath ? "old_skill" : "without_skill") : null,
					should_trigger: job.item.should_trigger,
					trigger: res.trigger,
					triggerOk,
					readBeforeTrigger: res.readBeforeTrigger,
					toolsCount: res.tools.length,
					filesInSandbox: listFiles(sandbox),
					status,
					error: res.error || (res.code !== 0 ? res.err.slice(-200) : ""),
					replyPreview: res.fullText.slice(0, 600),
				};
			}));
			chosen = runner;
			results = attempt;
			if (!attempt.every(r => r.status === "ERROR")) break;
		}
		const summary = { runner: chosen, skill: targetFm.name, results };
		if (process.env.SKILL_EVAL_KEEP === "1" || results.some(r => r.status === "ERROR")) {
			writeFileSync(`/tmp/skill-eval-last-${runTag}.json`, JSON.stringify(summary, null, 2));
		}
		return summary;
	} finally {
		for (const d of createdDirs) rmSync(d, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	const [evalsPath, skillPath, baselineId] = process.argv.slice(2);
	if (!evalsPath || !skillPath) {
		console.error("Usage: bun dev/acceptance/skills/run.js <evals.json> <target-SKILL.md> [baseline-case-id]");
		process.exit(2);
	}
	const out = await runEvalSuite(evalsPath, skillPath, baselineId);
	console.log(JSON.stringify(out, null, 2));
	process.exit(out.results.some(r => r.status !== "PASS") ? 1 : 0);
}
