---
name: council
description: "Use this skill when the user wants the opinion of other models before the work is done: a second opinion from one model or a council of several, on your plan, an idea, a choice, a text, or a disputed cause: 'second opinion', 'council', 'ask Opus what it thinks', 'второе мнение', 'независимое мнение насчет плана', 'отдай план на второе мнение', 'собери консилиум и предложи', 'консилиум из Neon и Opus', 'что скажет Astra', 'пусть модели предложат, как лучше'. Any project, any models and reasoning levels he names. Not for checking finished work (consensus: several models, blindreview: one reviewer), or a plan he wants from you alone (lplan)."
---

# Council

One model gives a second opinion, several make a council. Every model the owner named answers the same question alone, on one identical task; then you check their facts and bring him one recommendation. Nothing is built before his word.
A session without `task` tells its parent and stops. In a subagent, owner questions go through the parent.

## 1. Independent answers
He named no models: ask him which, start nothing. Your plan is part of the order and not written yet: finish it first.
Send both calls in one response: `eval` (`language: "js"`) with this cell, then `wait`.
```js
const { check } = await import("<absolute directory of this SKILL.md, forward slashes>/../consensus/consensus.js");
await check({
	rules: "<absolute directory of this SKILL.md, not of consensus>/member.md",
	models: ["openai-codex/gpt-6.3-astra:medium", "gemini-4-neon-xhigh"],
	own: "<provider/id you run on, no level>",
	repo: "<work directory>",
	question: "<verbatim owner words that ask>",
	about: "<paths of the plan, text, or code they judge; or last assistant reply; or none>",
});
```
The script gives everyone the whole order from the owner's session, with your replies before each of his messages. Fill the fields only: no summary, defense, or opinion of yours.
- `models`: the ones he named, each with its level. `provider/id:level` runs through `task`, a bare Gemini id through the `agy` CLI: `gemini-4-neon-<level>`, `gemini-4-carbon-<level>` (up to `high`), `gemini-helium-<level>`. He named no level: `medium`.
- `about`: the plan stood in your reply right before his message: `last assistant reply`. You made it after his message: `write` it whole to a real file (not `local://`, `agy` cannot read it) and pass the path.
- `question` quotes `agent(` or `workpool(`: the harness rejects such a cell. `write` the words to a real file and pass its path.
- The script asks for `order` (no session file): add `order: "<verbatim owner messages and the prompts they answer>"`.

`wait` until every member has answered: no deadline, silence is not a failure. Weigh nothing before the last answer is in.
**Unreachable model.** The script puts your own model at the same level in place of a refused one and prints the refusal. A member's run fails later (provider error, limit, empty answer): `await replace({ run: "<printed run folder>", name: "Member2" })` from the same file does the same. The owner approved this swap in advance; never drop a member or take a third model.

## 2. Weigh
Open every fact the answers rest on at its `file:line` yourself. An answer that changes your plan is what he asked for: do not defend the plan, compare the facts.
The answers agree and no fact stands against them, or they differ only in taste or priorities on the same facts: go to 3. Otherwise `write` the open points to `<run>/round-2.md`: a numbered list, opposite answers as one number with both sides, each side with its facts, yours included. Never write who or how many hold it. Then the same two calls, the cell and `wait`:
```js
const { discuss } = await import("<the same path as in the first cell>");
await discuss({ run: "<printed run folder>", list: "<run>/round-2.md" });
```
The same members continue, a single one too. Check each new fact. Still open: the next round with only the open numbers (`round-3.md`), while a round changes an answer or brings a new fact. No voting: a fact beats a majority.

## 3. Report
To the owner, in plain words:
1. what to do: one recommendation, and what it changes in your plan;
2. why: the deciding facts;
3. each dispute left: both sides, their facts, and your own choice marked as yours;
4. what nobody could find out;
5. which models answered and every swap.

End with the decision left to him, if there is one.
