---
name: blindreview
description: "Use this skill when the user asks for an order-based acceptance, blind review or high review of finished work (blind review, blindreview, spotty, high review, highreview, bossy, блайнд ревью, слепое ревью, хай ревью, высокое ревью, проверь работу вслепую, прими работу, проверь на забытое и лишнее, проверь, что ничего не сломалось, не потерялось и не ухудшилось) to check that nothing ordered was missed or wrong, nothing that worked got broken, lost, or worse, and nothing extra was added. Not for pre-implementation planning (lplan) or general bug, risk, security, code-quality, style, or architecture reviews without an order to check against."
---

# Blind review

One fresh subagent on a strong model checks finished work, by reasoning and without runs, against the owner's actual order and against what worked before it, before merge, push, install, or release (unless auditing already-delivered work). The user's words given with this call are the `scope`; if they order new work, do it first, then review it. On an owner-ordered read-only audit (check without edits) skip every edit below, still check each disputed claim (3.1), and return the report.
A session without `task` tells its parent and stops. In a subagent, owner questions go through the parent.

## 1. Hygiene
Freeze edits. Remove task scratch files (`/tmp` and repo; keep agreed `lplan-*.html` until after acceptance), your unordered edits, and references in live code or current docs broken by deletes or renames. Leave unrelated dirty files that were there before: they go to `outside`. If you wrote the work yourself, do not reread the whole diff or the order first: the reviewer does.

## 2. Pass 1
Send both calls in one response: `eval` (`language: "js"`) with this cell, then `wait`.
```js
const { gate } = await import("<absolute directory of this SKILL.md, forward slashes>/gate.js");
await gate({
	repo: "<work directory>",
	base: "<commit before the task, never the HEAD after it; without git the path of the old copy; or none>",
	scope: "<only verbatim owner words from this review call, or all>",
	work: "<only paths to non-git results like PLAN.md or scan.md, or raw command output, or git>",
	outside: "<unrelated changed paths that were there before, or none>",
});
```
The script takes the whole order from the owner's session (also from a subagent) and starts one reviewer with `reviewer.md` on `anthropic/claude-opus-5-6:medium`. Fill the fields only: no summary, claims, or explanations of yours.
- Preflight refusal or provider/model failure: run the cell again with `model: "anthropic/claude-fable-5-2:medium"`; that fails too: with your own current model (`provider/id:medium`), and name it in the report. The owner approved both in advance.
- `scope` quotes `agent(` or `workpool(`: the harness rejects such a cell. `write` the words to `local://gate-scope.md` first and pass that path as `scope`.
- The script asks for `order` (no session file): add `order: "<verbatim owner messages and the prompts they answer>"`; it is labelled as your selection.

Not a verdict: a crash, no exact `CLEAN` / `FINDINGS` on line 1, no `R1..Rn`, a changed or new file missing from the part map, or `CLEAN` next to `no requirement` / `missing` / `wrong` / `broken` / `lost` / `violated`. Repeat Pass 1 once, then stop and report to the owner. `CLEAN`: accepted, go to 4.

## 3. Fix and delta: one batch, one delta check
1. Open each flagged place yourself and verify every disputed or non-obvious claim against real code, diff, or sources (`file:line`). Fix all valid blockers in one smallest batch: extras out first, never weaken a check to pass.
2. Never self-close a blocker as `settled`. A wrong blocker, or one that cuts a critical part: leave the place untouched and keep it as a dispute with its code fact.
3. After fixes, in one response: `write` to `agent://<id>` ONLY the fixed blocker numbers and touched paths, then `wait`. Delivery failed: run the cell again, with `wait`, on the same `model` with `delta: "previous verdict agent://<id>; fixed <numbers>; touched <paths>"`; it is the delta check.
4. Delta `CLEAN` and no disputes: accepted. A blocker still open or any dispute: check it (3.1), stop before merge, push, install, or release, and ask the owner one short question per dispute with its code fact.
5. An edit after `CLEAN` cancels it and needs the delta check; already spent: stop and ask the owner.

## 4. Report
After `CLEAN`, name to the owner in plain words what was added beyond the order: each part mapped `repo-rule` and each `extra` you removed, one line each. Nothing added: say nothing about it. `base: none`: say that breakage and losses were not checked, there was no old version.

## Gotchas
- **`PLAN.md` or your own words in `scope`**: the reviewer takes `scope` for the owner's words. Results go to `work`.
