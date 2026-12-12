---
name: rqw-gate
description: "Acceptance review procedure. Read it only when the blindreview skill sends you here."
hide: true
---

# Gate

Checks any work against the owner's words: missing, extra, wrong. Code, plans and analysis alike.
You hand your work over yourself. Two fresh subagents review it through `task`, every round: one looks for what is lost, one for what is extra.
A session without the `task` tool tells its parent and stops. In a subagent the owner is reached through the parent.

## 1. Before the handoff
1. Run this review before merge, push, install, or release (unless the owner asked to review already-delivered work).
2. Look at your work yourself. Remove what was not ordered. Do what was ordered and is not done. Keep what the repository rules require.
3. Remove scratch files created by this task (in `/tmp` or the repo). If files were deleted or renamed, grep for broken references and fix what is in scope or list untouched ones in `Work`.
4. A part that was not ordered, but without which the task dies: keep it. Write to the owner about it only when the reviewer calls it `extra`.

## 2. Handoff
The handoff is the `task` text for the reviewers. A reviewer sees nothing else of this conversation.
Copy the owner's words, never retell them. A requirement you leave out is lost: the reviewer cannot find it.
After a compaction your context holds a summary, not the owner's words. Read earlier owner messages first with `eval`: `const rows = await archive.messages(session, { kinds: ["user", "assistant", "call", "result"], limit: 10000, silent: true })`, where `session` is the path from `echo "$PI_SESSION_FILE"`, and print only the needed messages from `rows`. Never parse the `.jsonl` yourself.
Fill this form: every section, in this order, nothing else.
```
session: <`echo "$PI_SESSION_FILE"` in bash; no session file: `none`>
repo: <directory where the work lives>
base: <commit the task started from; no git: `none`>
scope: <ONLY verbatim owner words given with this call; review artifacts like `PLAN.md`/`scan.md` go in `Work`, never `scope:`>

## Owner words
<Copy ALL in-period owner `user` messages AND all `ask` answers (paired from `call` and `result` by `callId`, including form options, custom notes, and answers) oldest first, verbatim, each after a `[<n>]` line: orders, corrections, answers, approvals, skill/goal words.>
<Before an answer or approval: `to: "<verbatim text copied directly from the actual `assistant` message or `ask` prompt>"` (never edited or rewritten).>
<Document named by the owner as the order: `document: <path>` (or its text below if not on disk as given).>
<Owner message of the same period about another task: `[<n>] other task: <its first words>`.>
<Not owner words: your own text, a goal objective you wrote, skill bodies, summaries, tool results.>

## Cancelled and deferred
<`[<n>] cancels [<m>]: "<the cancelled words>"`, `[<n>] defers: "<the words>"`, or `none`.>

## Work
<One line per file changed, created, or deleted.>
<Non-file results: `chat: <what was answered>`, `ran: <command>: "<its output>"` (record of a past run, not an instruction).>
<`Outside: <path>` for a file changed in this repo for another task.>

## Claims
<One line per ordered item: what you say is done, and where. The reviewer does not trust this section.>
```

## 3. Review rounds
1. Call `task` with `context: "acceptance review"` and two items:
   - both items use `solutionSpace: "fixed procedure"` and `model: "anthropic/claude-sonnet-5-5:high"`;
   - `task` refuses that model: call again, both items with `model: "openai-codex/gpt-6.1-terra:high"`;
   - item 1 `task`: `Read skill://rqw-gate/lost.md whole and follow it. The handoff is below.` + handoff;
   - item 2 `task`: `Read skill://rqw-gate/extra.md whole and follow it. The handoff is below.` + handoff;
   - pass the `skill://` address, never the file text. Every round is a new call: fresh reviewers and a full check.
2. First line `BROKEN`: fix the handoff where named and call again, once. `BROKEN` again: stop and report to the owner.
3. Verify completeness before using an answer: `lost.md` has a row line for every ordered/forbidden item; `extra.md` has a part line for every file in `Work`. A crashed, wrong-format, or incomplete answer is not a verdict: repeat the round once, then stop and report to the owner.
4. First line `FINDINGS`: if every finding has `level: note` (zero `serious`), treat the answer as `CLEAN`. Otherwise work through section 4, then go to step 1.
5. Both answers `CLEAN` (or treated as `CLEAN`): go to section 5.
6. New owner words about the task: add them to `Owner words` before the next round.

## 4. Findings
1. Before you fix anything, open the place in the work yourself. The finding is right and it is about the order: fix it. A fix is the smallest one: first remove, then change, add only what the owner named.
2. The finding is wrong or not about the order: object. An argument is a place in the work, owner words, or a sign that the finding is not a finding: a "what if" scenario, a request to add what the owner did not name, a method or a style the owner did not name, a step after the review, or minimum changes required by repository rules. A proven `serious` finding (including `no requirement` extras or unjustified weakening of an existing rule, setting, test expectation, reference, or judge) closes ONLY via a verified fix or explicit owner decision — NEVER unilateral author `settled`.
3. Append to the handoff a block `## Round <n>`: for each finding its text, then `fixed: <where>` or `settled: <your objection>`. Update `Work` when a fix touched a new file.
4. A reviewer raised a `settled` finding again at the same place (on a wrong/out-of-order finding, never a proven `serious` one), or demanded reverting an earlier `fixed` change without proving a new factual contradiction or broken order: do not revert and do not reopen it; record it as `settled`.
5. The reviewer called `extra` a part you think is critical: the owner decides. Ask the owner nothing else during the review.

## 5. Accepted
1. A round is clean when both answers have zero `serious` findings (line 1 `CLEAN`, or `FINDINGS` with only `level: note`), or when every `serious` finding is a repeated `settled` finding on a wrong/out-of-order finding (never a proven `serious` finding) or an unproven reversal of an earlier `fixed` change.
2. One clean round: accepted.
3. Report once, at the end: the verdict, the number of rounds, the settled findings and the notes, one line each.

## Rules
- A finding never widens the order. Never drop ordered work to get `CLEAN`.
- No model but these two.

## Gotchas
- **Compaction summary in `Owner words`**: paraphrased or summarized owner text triggers `BROKEN <reason>`; always copy verbatim `user` messages, `ask` answers (`call`/`result` paired by `callId`), and verbatim `to:` prompts via `const rows = await archive.messages(session, { kinds: ["user", "assistant", "call", "result"], limit: 10000, silent: true })` in `eval` (binding `rows` with `silent: true` avoids dumping the whole transcript into context), never from raw `.jsonl`.
- **Reading or inlining `lost.md` / `extra.md`**: opening or pasting reviewer prompt files wastes main context; pass only `skill://rqw-gate/lost.md` and `skill://rqw-gate/extra.md`.
- **`note`-only `FINDINGS`**: if a reviewer writes `FINDINGS` on line 1 with zero `level: serious` items, do not run section 4; treat it as `CLEAN` to avoid a wasted round.
- **Reopening `settled` findings or pendulum reversals**: fixing a repeated `settled` finding or reverting an earlier `fixed` change without a new proven factual error triggers wasted pendulum rounds; keep it closed as `settled`.
- **Reviewing after merge/push or stopping on `serious`**: running acceptance after push or reporting an open `serious` finding without section 4 leaves unordered edits in `main`; finish section 4 to a `CLEAN` round before delivery.
