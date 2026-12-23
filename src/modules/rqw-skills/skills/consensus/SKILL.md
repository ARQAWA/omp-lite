---
name: consensus
description: "Use this skill when the user wants the finished work of this session checked independently by several models, or by models and reasoning levels he names, and brought to one agreed list of findings: 'consensus', 'tribunal', 'independent check', 'let Opus xhigh and Neon high check it all', 'консенсус', 'консилиум по готовой работе', 'трибунал', 'независимая проверка', 'независимая перепроверка', 'перепроверь Астрой и Опусом', 'подними модели, пусть проверят всю работу', 'приведи их к консенсусу'. Any project, any models, with or without git. Not for acceptance by one blind reviewer (blindreview: блайнд ревью, хай ревью, прими работу), planning or choosing options before the work (lplan), or models asked for ideas, advice or a choice before anything is built (council: 'собери консилиум и предложи')."
---

# Consensus

Every model the owner named checks the work of this session alone, on one identical task; then you check their findings on the real files and bring the members to one list. The owner's words given with this call are the `scope`; if they order new work, do it first.
A session without `task` tells its parent and stops. In a subagent, owner questions go through the parent.

## 1. Independent round
Freeze edits. Send both calls in one response: `eval` (`language: "js"`) with this cell, then `wait`.
```js
const { check } = await import("<absolute directory of this SKILL.md, forward slashes>/consensus.js");
await check({
	models: ["anthropic/claude-opus-5-6:xhigh", "gemini-4-carbon-high"],
	own: "<provider/id you run on, no level>",
	repo: "<work directory>",
	base: "<commit before the session's work, never the HEAD after it; without git the path of the old copy; or none>",
	scope: "<only verbatim owner words from this call, or all>",
	work: "<only paths to non-git results like PLAN.md, or raw command output, or git>",
});
```
The script takes the whole order from the owner's session (also from a subagent) and starts all members at once. Fill the fields only: no summary, claims, or opinion of yours.
- `models`: the ones the owner named, each with its level. `provider/id:level` runs through `task`, a bare Gemini id through the `agy` CLI: `gemini-4-neon-<level>`, `gemini-4-carbon-<level>` (up to `high`), `gemini-helium-<level>`. He named no level: `xhigh`, or the highest that model has. He named no models: ask him which.
- `scope` quotes `agent(` or `workpool(`: the harness rejects such a cell. `write` the words to a real file and pass its path.
- The script asks for `order` (no session file): add `order: "<verbatim owner messages and the prompts they answer>"`.

`wait` until every member has answered: no deadline, silence is not a failure. Judge nothing before the last answer is in.
**Unreachable model.** The script puts your own model at the same level in place of a refused one and prints the refusal. A member's run fails later (provider error, limit, empty answer): `await replace({ run: "<printed run folder>", name: "Member2" })` from the same file does the same. The owner approved this swap in advance; never drop a member or take a third model.

## 2. Check every finding
Open each finding at its `file:line` yourself, merge duplicates, and `write` `<run>/round-2.md`: a numbered list, each with the finding, its evidence, its smallest fix, and your facts for and against. Keep the ones you hold wrong, with the fact against. Never write who or how many found it. No findings from anyone: go to 4.

## 3. Consensus round
Same two calls, the cell and `wait`:
```js
const { discuss } = await import("<the same path>/consensus.js");
await discuss({ run: "<printed run folder>", list: "<run>/round-2.md" });
```
The same members continue. Check each new fact at its `file:line`:
- All agree and no fact stands against it: accepted. All disagree: dropped.
- Anything else is open: `write` only the open numbers, with the facts of both sides, to `<run>/round-3.md` and run the cell on it. Go on while a round changes an answer or brings a new fact.
- Still open: a dispute for the owner. No voting: a fact at `file:line` beats a majority, and you never close a dispute yourself.

## 4. Report
To the owner, in plain words: the accepted findings with `file:line` and the smallest fix, each dispute with both sides and their facts, what was dropped and why, which models answered and every swap. `base: none`: say that breakage and losses were not checked, there was no old version.
Fix only when the owner's words order fixes: the accepted findings, in one smallest batch.
