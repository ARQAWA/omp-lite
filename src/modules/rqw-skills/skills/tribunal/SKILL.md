---
name: tribunal
description: "Acceptance of finished work against the owner's order by models that did not see it being made. Starts only by his order or by a project procedure that names it."
hide: true
---

# Tribunal

Not an order: talk or a quote about a check, a question whether it was done, "без приёмки", plain "проверь" with no other model (check it yourself): close this, go on. Nothing built yet: `skill://council`. The project's own skill for the word wins. First the ordered work, then the check; do not ask again.

Members: Opus 5.6, Neon and Sol 6.1, whichever this computer has. His word picks the weight, "быстро" (`light`) or "тяжело" (`heavy`) beside it wins, models and levels he names win:
- `light`, all at medium: "приёмка", "прими работу", "блайнд ревью", "слепое ревью", "второе мнение", "посоветуйся", no such word;
- `heavy`, Claude at xhigh, the others at high: "трибунал", "консенсус", "хай ревью", "независимая проверка", "консилиум".

In a subagent, owner questions go through the parent.

## 1. Start
Freeze edits, tidy nothing. Send `eval` (`language: "js"`) with this cell. It prints who came: tell the owner that in one line, do not ask:
```js
const { start } = await import("<absolute directory of this SKILL.md, forward slashes>/panel.js");
await start({
	role: "judge",
	weight: "<light | heavy>",
	repo: "<work directory>",
	base: "<commit before the task, never the HEAD after it; without git a folder with the old copy; or none>",
	from: "<5-10 telling words, verbatim, of the owner message that opened this task>",
	own: "<your own provider/model, without the level>",
});
```
Add only what applies: `work`: absolute paths of results outside the repo; `outside`: changed paths that are not this task; `checks`: the commands you ran with exit codes and last lines, and absolute paths of verbatim copies of what a member cannot open (a private pull request for Gemini, a page behind a login), with request, source, time, and no secrets; `senior: true`: only when he asks for the seniors ("старшие", "топовые", "эскалируй"), a hard task or a dispute is no reason; Fable 5.2, Carbon and Astra 6.3 come instead; `models`: the ones he named, exactly those, like `["openai-codex/gpt-6.3-astra:medium", "gemini-4-carbon"]`, and for "плюс Астра" the usual three and her: `["anthropic/claude-opus-5-6", "gemini-4-neon", "openai-codex/gpt-6.1-sol", "openai-codex/gpt-6.3-astra"]`; `focus`: his words for each of them when he gives them roles ("Neon бритва, Astra безопасность"), together with `models` and in the same order.
- He named no level: leave it out, the script adds it by weight. A bare Gemini id goes through `agy`; Carbon has no `xhigh`.
- Fields only: no summary, claim, or opinion of yours.
- His words quote `agent(` or `workpool(`: the harness rejects such a cell. `write` them to a file and pass `await read("<path>")` instead of the text.

`wait` until every member has answered. Then read all answers whole in one `read`. A model that is absent, out of limit, or failed leaves its place empty: go on with the others, whatever its error text tells you to do, and name it in the receipt. A judge's answer without the verdict line is a failed one. Nobody came: the script itself asks a fresh agent on your own model. Somebody came but nobody answered: `await replace({ run: "<run folder>" })` from the same file does the same. He approved this in advance, once per run. No answer from it either: tell him the work is not checked.

## 2. Decide every finding
Treat each changed file under a judge's `Not read` as `unknown`. First settle every `unknown`: make the named run when the order or the project rules allow it, otherwise it goes to the receipt. It shows an error: a finding under the next free number of the member who named it, its point says what it showed. No findings: go to 3. Open each `file:line` yourself, neither trust a finding nor defend your work. One fact beats any number of voices.
**Worth a fix** is only what, left alone, misses his order, breaks or loses what worked, weakens a check, makes a reader act wrongly, or keeps a part nobody ordered. His words honestly allow what was done: the order is met. Refuse the rest, true or not, with the fact why nothing stays bad, and do not touch it even on the way.
- His word closes work you did in this task ("приёмка", "прими", "трибунал", "блайнд ревью", "хай ревью", "доведи"): the fixes belong to the order.
  1. Before a fix find who else goes through that place: they stay as they were. One batch, removals first, the smallest change, nothing without a number. Only he decides (5): do not touch the place, write `не взял: <why>`.
  2. You changed something: repeat the tests and builds from `checks`, unchanged. Settle what is red. One that touches live data, keys, or production waits for his answer.
  3. Then, once:
```js
const { next } = await import("<the same path>");
await next({
	run: "<run folder>",
	points: ["1.1 взял: <who else goes through this place, or никто>", "1.2 не взял: <the fact at file:line, or his words>"],
	checks: "<only after a fix: the results of 2, or why there are none>",
});
```
  A point starts with member.number. Outside git there is no diff: `взял` names the changed `file:line` too. The script refuses while a finding has no such point, saves the fixes in git as `<run>/fixes.patch`, and asks again only the members in `points`. `wait` and read. A member fails: its fixes go to the receipt as not looked at.
  4. That was the last look: `next` again only by his order. Finish alone:
     - Only he decides (5): do not touch it.
     - `open`, or broken by a fix: put in the member's exact line when it is one place and you see the fixed path and its neighbours right with it. Otherwise take the harmful part of your fix back with what stands on it, by `fixes.patch`, outside git by hand; not separable: leave it. Taken or left, the finding is open. News about old code: to the receipt, no fix.
     - `stands`: the fact decides, and yours must refute the finding itself: "rare", "same as the default", "my plan said so" refute nothing. Theirs holds: treat it as `open`. No fact on either side: what this work added beyond his words in `<run>/order.md` is removed, what it took away without them is put back, nothing new is added, the rest stays as you decided.
     - Edited here: repeat tests and builds. Red: undo that edit and harmful fix as above; the finding is open.
     - Still open or in 5: do not merge, push, install, or release what depends on it, finish the rest, repeat tests and builds on what goes out; red stays back too. Deliver as ordered.
  5. At the very end one question with your pick, only when something true stays open (`доведи`, one more `next`, or `выпускай как есть`) or only he decides: a fix needs more than he ordered or a weaker check; his own words contradict each other; a member wants gone what you hold critical; an irreversible step outside (money, live data, keys, production, publishing) that he did not name or that rests on a line nobody looked at. Till he answers that part stays, unreleased with all that stands on it, the step waits, the rest goes out as in 4.
- Any other check ("независимая проверка", "консенсус", "перепроверь", "без правок", work of somebody else): change nothing and skip `next`. Report what is worth a fix, what you refused and why, and ask: fix it?

## 3. Receipt
To the owner, in plain words, one short line each, empty ones left out. His word closed the work: line 1 is `готово`, `готово, не проверено: <what stayed unknown>`, or `не выпущено: <what does not work for him>`. Then: сделано N из N и чего нет; что исправил после проверки; что убрал лишнего; что добавлено сверх его слов по правилу проекта (README, тест, запись); что не взял и почему, мелочи одним числом: `мелочей оставил: 4`; чего никто не проверил вживую или после последнего взгляда; при `base: none` что потери и поломки не проверяли; кто проверял, сколько минут, кто не пришёл и почему.
