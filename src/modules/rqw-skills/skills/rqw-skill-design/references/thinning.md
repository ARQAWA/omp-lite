# Thinning and moving text

A moved piece takes its reasons along; one too small for its own file stays or joins a fitting one. Repeats first, then by the kind of text:

- steps with one right result -> `scripts/`; keep the call and all the code does not carry (reasons, exceptions, what to do when it fails);
- text only a subagent reads -> its own file; pass the path, do not read it;
- a branch of 1500+ characters, needed in under half of the runs or on a condition the request already shows -> a lazy file (`references/`, templates to `assets/`, one level deep). That step keeps `<condition>: read <file>`; bans, stop conditions and gotchas stay. Add a case that must open the file and one that must not.

Old text moved/deduped: start a fresh `openai-codex/gpt-6.1-terra:high` agent. If you yourself are a GPT model, start `anthropic/claude-sonnet-5-6:high` instead. If the model named for you cannot be reached (no login, limit, not in the list), never skip the check: start the fresh agent on your own model and no other, whatever the `task` tool says about stopping. The agent gets only the old text and new files and lists each statement missing, weaker or changed; restore real losses. After any edit made because of its findings, give those places to the same agent again before you report. Name in the report the model that checked.
