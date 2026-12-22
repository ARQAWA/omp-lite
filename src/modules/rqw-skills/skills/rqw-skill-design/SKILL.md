---
name: rqw-skill-design
description: "Use this skill when creating, analyzing, auditing, editing, updating, refactoring, or optimizing ANY agent skill (SKILL.md), including read-only skill analysis or proposing optimizations. ALWAYS read it first before writing or changing any SKILL.md, even if given an exact path or indirect wording ('turn this into a process', 'save this workflow', 'fix our skill after this mistake', 'анализ скилла', 'проанализируй скилл', 'создай скилл', 'обнови скилл', 'оптимизируй скилл', 'преврати в процесс'). Not for non-skill docs like README.md or AGENTS.md, for acting as an eval worker, or for reviewing a finished diff that touches a skill."
---

# Agent Skills Workflow

Default to editing an existing skill when one already covers the domain; create a new one only for a distinct workflow.

## References

Verbatim Agent Skills guides; where they say to cut existing text, **Nothing lost** wins. Paths are relative to this skill (`skill://rqw-skill-design/`). Read only the rows the task needs, never all five files whole. Never fetch external web URLs.

| Slice | When to read |
| --- | --- |
| `references/best-practices.md:5-43` | Refining a skill after real runs |
| `references/best-practices.md:44-89` | Auditing lines, scoping coherent units, splitting to `references/` |
| `references/best-practices.md:90-158` | Strict commands vs guidelines, defaults, procedures over declarations |
| `references/best-practices.md:159-267` | `Gotchas`, `assets/` templates, checklists, validation loops, plan-validate-execute |
| `references/specification.md:18-206` | Frontmatter fields other than `name` and `description` |
| `references/specification.md:207-270` | Adding `scripts/`, `references/`, `assets/` |
| `references/evaluating-skills.md:7-45` | Writing eval prompts |
| `references/evaluating-skills.md:125-211` | Writing assertions, grading |
| `references/evaluating-skills.md:244-296` | Failure patterns across runs, iterating |
| `references/optimizing-descriptions.md:9-72` | Tuning `description`, near-miss queries |
| `references/using-scripts.md:7-122` | Calling CLI tools or wiring `scripts/` from `SKILL.md` |
| `references/using-scripts.md:123-300` | Writing a new bundled script |

## 1. Mode and Evidence

- **Analyze (read-only)**: the user did not order file edits. Reply with grounded findings and minimal proposed changes, for a skill past 8000 characters by the steps of **Size**, anything to give up listed apart. No file writes, no evals.
- **Create**: turn the just-completed task, or only the part of the session the user names, into a new skill.
- **Edit / Optimize**: fix mistakes, add gotchas, restructure, split, or tune triggers without breaking working rules or existing regression cases.

In one parallel turn read what is missing from context: in every mode the slices above that the task touches (`best-practices.md` whole on Create), `references/run-evals.md` when you write `evals.json` or run evals, the target skill's files and its `evals.json` (in the skill directory or the repo's mirror test directory), `CLAUDE.md` and `AGENTS.md`, `git log -n 10 --oneline`.

Edit / Optimize that will run evals on a skill outside git, or over edits you did not make: copy its folder to a temp dir before writing, for `--old`.

Use only steps that worked in this session, user corrections, observed input/output formats, and project rules. Generic advice ("handle errors properly") is not a source. A required rule is in neither the session nor the files: ask the user before writing.

## 2. Write Files

Create and Edit / Optimize only, in one parallel turn. The script of section 3 checks names, limits, the `evals.json` schema and reference slices; do not check them by hand.

- **Name**: kebab-case, up to 64 chars, same as the folder.
- **Description**: up to 1024 chars, `Use this skill when...` or `Используй этот скилл, когда...`, pushy, with implicit user situations and near-miss exclusions.
- **Line audit** of new text: no line without which the agent would not fail, no rule twice, no story behind a rule, no retelling of what a script does. A fix replaces only what it corrects, it does not pile up.
- **Size**: up to 500 lines and 5000 tokens. A `SKILL.md` past 8000 that you create, grow (the script prints `thin:`) or are asked to optimize: thin it in this same task to 7200 as far as **Nothing lost** allows. A moved piece takes its reasons along; one too small for its own file stays or joins a fitting one. Repeats first, then by the kind of text (an urgent fix, or 7200 out of reach: deliver larger and say so in the report):
  - steps with one right result -> `scripts/`; keep the call and all the code does not carry (reasons, exceptions, what to do when it fails);
  - text only a subagent reads -> its own file; pass the path, do not read it;
  - a branch of 1500+ characters, needed in under half of the runs or on a condition the request already shows -> a lazy file (`references/`, templates to `assets/`, one level deep). That step keeps `<condition>: read <file>`; bans, stop conditions and gotchas stay. Add a case that must open the file and one that must not;
  - independent jobs with their own triggers, each useful alone -> propose to the user separate skills behind one entry (it reads `skill://<child>/SKILL.md`, children `hide: true`); never split them yourself.
- **Nothing lost** in thinning, refactoring, restructuring or optimizing: existing text moves, never condensed or paraphrased; a repeat goes only when the surviving copy holds every detail of both (reasons, exceptions, past incidents). Giving content up is a separate job: only what the user names or confirms; list other candidates apart. Old text moved/deduped: a fresh `openai-codex/gpt-6.1-terra:high` agent (GPT lead: `anthropic/claude-sonnet-5-6:high`) gets only it and new files, lists each statement missing, weaker or changed; restore real losses, it rechecks those. Unreachable: report unchecked, no same-family stand-in. After a move or removal run the evals with `--baseline=all`.
- **Slices**: after editing `references/*.md` re-verify every `:N-M`, the script only checks the bounds.
- **Structure**: one coherent unit, reusable procedures over one-off declarations, strict commands for fragile steps, rationale plus one default for judgment calls, a `## Gotchas` section updated from user corrections.
- **Bundled scripts**: only arguments the skill calls, existing repo helpers first. The CLI ergonomics of `using-scripts.md` (`--help`, `--dry-run`) never widen the order.
- **`evals.json`**: by `references/run-evals.md`. Never drop working cases.
- **Scope**: leave `AGENTS.md`, `CLAUDE.md` and other project files alone unless the user asked.

## 3. Check and Evals

Mandatory after Create and Edit / Optimize; general test-execution limits do not cancel it. A diff that only replaces model IDs or versions, no paths, needs the check alone: leave out `evals.json`.

```bash
bun skill://rqw-skill-design/scripts/run.js <SKILL.md> <evals.json>
```

Run it with `timeout: 0`, without reading its source; options and grading: `references/run-evals.md`. No `bun`: `BUN_BE_BUN=1 omp "$(realpath skill://rqw-skill-design/scripts/run.js)" <SKILL.md> <evals.json>`. For evals, never build prompts, sandboxes or `task` workers yourself.

Every eval, baseline and grader included, runs on one cheap model, the first that answers: `anthropic/claude-sonnet-5-6:low`, `openai-codex/gpt-6.1-terra:low`, `gemini-helium-low` (`agy`), `opencode-go/deepseek-v4.1-flash:low`. Never add a second or stronger model to confirm an eval result.

Report: files changed; after a move or removal, size old -> new and one line per moved or removed statement: its new place, the line that repeats it or the user's order; trigger, `PASS`/`FAIL` and evidence per case; baseline delta; the worker model the script printed; what stays unverified.

## Gotchas

- **Working from memory**: paraphrased guides lose key patterns. Load the slice.
