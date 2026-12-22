---
name: rqw-skill-design
description: "Use this skill when creating, analyzing, auditing, editing, updating, refactoring, or optimizing ANY agent skill (SKILL.md), including read-only skill analysis or proposing optimizations. ALWAYS read it first before writing or changing any SKILL.md, even if given an exact path or indirect wording ('turn this into a process', 'save this workflow', 'fix our skill after this mistake', 'анализ скилла', 'проанализируй скилл', 'создай скилл', 'обнови скилл', 'оптимизируй скилл', 'преврати в процесс'). Not for non-skill docs like README.md or AGENTS.md, for acting as an eval worker, or for reviewing a finished diff that touches a skill."
---

# Agent Skills Workflow

Create, analyze, edit, and optimize agent skills. Default to editing an existing skill when one already covers the domain; create a new one only for a distinct workflow.

## References

Verbatim Agent Skills guides. Paths are relative to this skill (`skill://rqw-skill-design/`). Read only the rows the task needs, never all five files whole. Never fetch external web URLs.

| Slice | When to read |
| --- | --- |
| `references/best-practices.md:5-43` | Creating a skill from a session or project artifacts, refining it after real runs |
| `references/best-practices.md:44-89` | Auditing lines, scoping coherent units, splitting to `references/` |
| `references/best-practices.md:90-158` | Strict commands vs guidelines, defaults, procedures over declarations |
| `references/best-practices.md:159-267` | `Gotchas`, `assets/` templates, checklists, validation loops, plan-validate-execute |
| `references/specification.md:18-206` | Frontmatter fields other than `name` and `description` |
| `references/specification.md:207-270` | Adding `scripts/`, `references/`, `assets/` |
| `references/evaluating-skills.md:7-45` | Writing eval prompts |
| `references/evaluating-skills.md:125-211` | Writing assertions, grading |
| `references/evaluating-skills.md:244-296` | Failure patterns across runs, iterating |
| `references/optimizing-descriptions.md:9-72` | Tuning `description`, near-miss queries |
| `references/optimizing-descriptions.md:73-189` | Measuring trigger rate over many queries |
| `references/using-scripts.md:7-122` | Calling CLI tools or wiring `scripts/` from `SKILL.md` |
| `references/using-scripts.md:123-300` | Writing a new bundled script |

## 1. Mode and Evidence

- **Analyze (read-only)**: the user did not order file edits. Reply with grounded findings and minimal proposed changes. No file writes, no evals: skip sections 2 and 3.
- **Create**: turn the just-completed task, or only the part of the session the user names, into a new skill.
- **Edit / Optimize**: fix mistakes, add gotchas, trim, split, or tune triggers without breaking working rules or existing regression cases.

In one parallel turn read what is missing from context: the slices above (`best-practices.md` whole on a full Create or Edit / Optimize), the target skill's files and its `evals.json` (in the skill directory or the repo's mirror test directory), `CLAUDE.md` and `AGENTS.md`, `git log -n 10 --oneline`.

Edit / Optimize that will run evals on a skill outside git, or over edits you did not make: copy its folder to a temp dir before writing, for `--old`.

Use only steps that worked in this session, user corrections, observed input/output formats, and project rules. Generic advice ("handle errors properly") is not a source. A required rule is in neither the session nor the files: ask the user before writing.

## 2. Write Files

Create and Edit / Optimize only, in one parallel turn. The script of section 3 checks names, limits, the `evals.json` schema and reference slices; do not check them by hand.

- **Name**: kebab-case, up to 64 chars, same as the folder.
- **Description**: up to 1024 chars, `Use this skill when...` or `Используй этот скилл, когда...`, pushy, with implicit user situations and near-miss exclusions.
- **Size**: `SKILL.md` up to 500 lines and 5000 tokens. Heavy material goes to `references/` (one level deep, with a map of when to read each slice), templates to `assets/`, repeated mechanical logic to `scripts/`. After editing `references/*.md`, re-verify every `:N-M` slice: the script only checks that it stays inside the file.
- **Structure**: one coherent unit, reusable procedures over one-off declarations, strict commands for fragile steps, rationale plus one default for judgment calls, a `## Gotchas` section updated from user corrections.
- **Line audit**: delete every line without which the agent would not fail. A fix replaces text, it does not pile up.
- **Bundled scripts**: only arguments the skill calls, existing repo helpers first. The CLI ergonomics of `using-scripts.md` (`--help`, `--dry-run`) never widen the order.
- **`evals.json`**: `evals/evals.json` in the skill directory, or `evals.json` in the repo's mirror test directory when tests live outside `src/`. `{ "skill_name", "evals": [{ "id", "prompt", "should_trigger", "files": [], "expected_output", "assertions": [] }] }`, 2-4 atomic verifiable assertions per case. At least 3 cases: the core workflow; an isolated executable case when scripts or contracts change, otherwise a boundary or file-edit case; a near-miss from the same domain with overlapping keywords (`should_trigger: false`), not an off-topic one; its worker only picks a skill, so assert non-selection and stopping. Prompts never spell the tested skill's `name`. `files` are paths from the repo root or the skill directory; the case sees them under the same path. Cases run with full tools: a skill that reaches servers or accounts says in the prompt to stop before the real call. Never drop working cases: keep them, upgrading legacy fields, and add or update cases for the new change.
- **Scope**: leave `AGENTS.md`, `CLAUDE.md` and other project files alone unless the user asked.

## 3. Check and Evals

Mandatory after Create and Edit / Optimize; general test-execution limits do not cancel it. A diff that only replaces model IDs or versions, no paths, needs the check alone: leave out `evals.json`.

```bash
bun skill://rqw-skill-design/scripts/run.js <SKILL.md> <evals.json>
```

Run it with `timeout: 0`, without reading its source. One call checks the files, then gives every case a fresh agent, a shuffled catalog of real skills with `NONE` and its own sandbox, adds one baseline (`old_skill` from `HEAD`, else `without_skill`), and cleans up. Do not build prompts, sandboxes or `task` workers yourself.

- `--baseline=<id|all>`: the default is the first positive case with `files`; name the positive case your change is about.
- `--old=<git ref|path>`: the copy from section 1, or a ref when `HEAD` already holds your edit (`<ref>:<old folder>` after a move).
- No `bun`: `BUN_BE_BUN=1 omp "$(realpath skill://rqw-skill-design/scripts/run.js)" <SKILL.md> <evals.json>`.

**One cheap model**: the script runs the whole batch, baseline included, on the first of these that answers: `anthropic/claude-sonnet-5-6:low`, `openai-codex/gpt-6.1-terra:low`, `gemini-helium-low` (through `agy`), `opencode-go/deepseek-v4.1-flash:low`. Never add a second or stronger model to confirm a result; a delegated grader uses the same model.

The script settles triggers and near-misses (`PASS`, `FAIL`); `trigger ok` still needs grading:
- start from what a program found: worker and tool errors, unparsable files, the diff. Sandboxes are deleted: a case that needs a project check asks its worker to run it, and a failure shows as a tool error;
- every assertion `PASS` or `FAIL` with a quote, no benefit of the doubt;
- a write outside the sandbox the skill does not call for, an off-map reference read or a retry loop is a defect of the skill text even when the assertions pass;
- against the baseline (it has no trigger step): a rule that adds nothing over it is bloat, cut it.

On `FAIL` fix the general cause in the skill, never by copying words of the test prompt or weakening a valid assertion, and rerun the same command: the whole set, prompts unchanged. After 2 rounds report the gap. A cheap model can fail what the working model passes: the case stays `FAIL`, and when the baseline fails the same assertion and you find no cause in the text, report a possible model limit instead of adding text to the skill.

Report: files changed; trigger, `PASS`/`FAIL` and evidence per case; baseline delta; the worker model the script printed; what stays unverified.

## Gotchas

- **Working from memory**: paraphrased guides lose key patterns. Load the slice.
