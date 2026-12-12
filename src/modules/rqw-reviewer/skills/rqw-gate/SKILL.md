---
name: rqw-gate
description: "Use this skill when blindreview sends you here for order-based acceptance, not for general code review."
hide: true
---

# Gate

Checks finished work against the owner's actual order before merge, push, install, or release (unless auditing already-delivered work).
A session without `task` tells its parent and stops. In a subagent, escalate owner questions through the parent.

## 1. Hygiene
Freeze edits. Remove task scratch files (`/tmp` and repo), unordered edits, and broken references in live code or current docs after file deletes or renames.

## 2. Pass 1 (one fresh subagent)
Run `echo "$PI_SESSION_FILE"` (`none` if unset).
Call `task` with `context: "acceptance review"`, one item (omit `agent`, `solutionSpace: "fixed procedure"`, `model: "anthropic/claude-sonnet-5-5:medium"`; on preflight refusal or provider/model failure, retry in order with `model: "google-ai-ultra/gemini-4-hydrogen:medium"`, then `model: "openai-codex/gpt-6.1-terra:medium"`), and this `task` prompt filled in:

```text
Read-only acceptance review: do not edit files, call memory tools, or run tests, builds, scripts, or apps.
session: <path from $PI_SESSION_FILE, or `none`>
repo: <work directory>
base: <start commit, or `none`>
scope: <ONLY verbatim owner words from this review call, or `all`; never author words or artifact paths>
work: <non-git outputs or review artifacts like PLAN.md/scan.md, or `git`>
outside: <pre-existing unrelated changed paths untouched by this task, or `none`>
order: <only when `session: none`: verbatim owner messages and the prompts they answer>

1. Order: if `session` is a path, run `const rows = await archive.messages(session, { kinds: ["user", "assistant", "call", "result"], limit: 10000, silent: true })` in `eval` (never read `.jsonl` directly; if the task began before `rows[0]`, page earlier with `until`, and never fall back to `order:` on a session read error) and, when `<caller>` in `# Peers` owns `session`, `read` `history://<caller>?detail=user:full,assistant:omit,call:omit,result:omit` to anchor the active post-`/clear`, post-rewind branch and `[skill:...]` prompts. In `eval`, print all active-task `user` rows and `tool === "ask"` (`call` + `result` paired by `callId`) rows whole, pulling only the preceding `assistant` row needed to resolve a short reply or plan approval (never dump all `assistant` rows). Honor option selections, `Option notes:`, accepted plan bullets, and owner-named documents; ignore timed-out `ask` defaults (`No answer before the timeout`), errored/cancelled asks, compaction summaries, and unapproved assistant suggestions. Later owner words override, cancel, or defer earlier ones (drop cancelled or deferred items); `scope:` narrows what to check when not `all`. If `session: none`, use `order:` and any owner-named document. List concrete ordered items `R1..Rn` and limits `L1..Ln`.
2. Work and part audit: in `repo`, when `base` is not `none`, run read-only `git status --short --untracked-files=all`, `git diff --name-status <base>`, and `git diff <base>`; read every changed, new, or untracked file and `work:` item (with `base: none`, read `work:` directly; ignore `outside:` paths untouched by this task). If files were deleted or renamed, grep `repo` for broken references in live code or current docs (unless repair was forbidden by an `L<n>`). Check current-state doc claims against the diff, `work:`, and relevant archived `call`/`result` rows. Map every `R1..Rn` (`done` / `missing` / `wrong`) and `L1..Ln` (`kept` / `violated`). Split every changed, new, or untracked file and `work:` result into independently removable parts (features, CLI flags like `--help`/`--dry-run`, branches, settings, exports, comments, tests, doc hunks), mapping each part to `R<n>` (ONLY if `R<n>` fails without it; `L<n>` never orders a part), `repo-rule` (minimal matching test, README, or DECISIONS strictly mirroring `R<n>`), or `no requirement`.
3. Report only proven serious blockers of three kinds (omit style, wording precision, method choice, "what-if" scenarios, unrequested guards/tests, dated past state, marked-replaced history, and post-review delivery steps - do not mention non-findings even as notes):
   - `missing` / `wrong`: any `R<n>` item or sub-part missing, contradicting the order or `L<n>`, leaving broken references in live code or current docs, or stating a false fact in changed current-state docs contradicting the diff, `work:`, or archived `call`/`result` outputs.
   - `extra`: any part mapped to `no requirement`, or an ordered item built noticeably bigger than requested - unrequested CLI flags (`--help`, `--dry-run`), extra cleanup/fallback branches, unnamed piggyback edits (settings, defaults, comments, exports, unrelated doc hunks), duplicate rules, leftover scratch files, or bloated speculative tests (broad phrases like "clean up" or generic reference guides never authorize uncalled flags or unnamed edits).
   - `criteria`: any existing rule, setting, test expectation, reference, or verification check weakened or dropped relative to `base` without an explicit owner order invalidating that exact check and (when the guarded behavior stays active) a replacement check catching the real failure.
4. Reply with no preamble or extra notes: line 1 MUST be exact `CLEAN` (zero blockers, zero `missing`/`wrong`/`violated`, zero `no requirement`) or `FINDINGS`; then compact `R1..Rn` / `L1..Ln` status lines; then one compact `<file>: <part>->R<n>|repo-rule|no requirement, ...` line for EVERY changed, new, or untracked file (and `work:` item); then (on `FINDINGS`) numbered blockers: `<kind> | <file:line> | <owner quote or broken check> | <1-line smallest fix or removal>`.
```

Call `wait` for the result. A crashed reply, one missing exact `CLEAN` / `FINDINGS` on line 1, one omitting `R1..Rn` or any changed/new file from the part map, or `CLEAN` alongside `no requirement` / `missing` / `wrong` / `violated` is not a verdict: repeat Pass 1 once, then stop and report to the owner.
Line 1 `CLEAN`: stop the subagent (`write` empty content to `proc://<id>/kill`, ignoring already-completed/not-found); the work is accepted.

## 3. Fix and Delta (max 1 retry, no loops)
1. Open each flagged place yourself. Fix all valid blockers in one smallest batch (remove extras first; never weaken a check to pass).
2. Never self-close a blocker as `settled`. If a blocker is wrong or cuts a critical part, leave it untouched as disputed for the owner.
3. If fixes were made, run at most one delta check: message the same reviewer via `write` to `agent://<id>` (if delivery fails, spawn one delta `task` on the same resolved model with Pass-1 findings) naming fixed blockers and touched files, instructing it to re-read `git status --short --untracked-files=all`, `git diff <base>`, and touched files in `repo` directly (never trust pasted diffs) to re-verify every Pass-1 blocker and check new edits for any new blocker, and reply with line 1 `CLEAN` or `FINDINGS`. Call `wait` for the delta reply, then stop `proc://<id>/kill` (ignoring already-completed/not-found).
4. Delta `CLEAN` with zero disputed items: accepted. Any blocker still open after the delta, or any disputed item: stop before merge/push and ask the owner (via parent if in a subagent) one short question per dispute. Any edit after `CLEAN` invalidates it and requires a delta check (if the 1 delta budget is already spent, stop and escalate).

## Gotchas
- **Manual `order:`, `assistant` dumps, or flat-JSONL drift when `$PI_SESSION_FILE` exists**: summarizing owner words hides `ask` answers, dumping all `assistant` rows truncates mid-session turns at 50 KB, and `archive.messages` alone includes pre-`/clear` or rewound turns while skipping `/skill:` prompts; pass `session`, anchor active turns via `history://<caller>`, print only `user` + `ask` rows (plus targeted preceding `assistant` context), and use verbatim `order:` only when `session: none`.
- **Passing `agent` with `model` or putting artifacts in `scope:`**: `scout` / `reviewer` conflict with per-call `model` or `disabledAgents` at preflight, and putting `PLAN.md` in `scope:` treats author artifacts as owner words; omit `agent` and put review artifacts in `work:`.
- **Killing `proc://<id>/kill` before `wait` or trusting `git diff <prev>..HEAD`**: `write` to `agent://<id>` returns before the delta runs and uncommitted fixes do not move `HEAD`; always `wait` for the delta reply before `/kill`, and make the reviewer read working-tree `git diff <base>` and touched files in `repo`.
- **Spinning Round 3+, self-closing disputes, or editing after `CLEAN`**: never run extra rounds or override a blocker yourself; after 1 batched fix + 1 delta check, escalate any open dispute straight to the owner before merge, push, install, or release, and re-check if any file changes after `CLEAN`.
