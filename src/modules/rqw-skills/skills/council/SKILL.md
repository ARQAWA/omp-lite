---
name: council
description: "Opinion of other models before the work is done, or work given to a Gemini model. Starts only by the owner's order."
hide: true
---

# Council

Not an order: talk or a quote about advice, or a ban on it. Then close this and go on with his message. Finished work: `skill://tribunal`. The project has its own skill for the word: that one runs.

Other models answer the owner's question alone, on one identical task; you check their facts and bring him one recommendation. "Второе мнение" is one model, "консилиум" is two; he names them, otherwise ask first. Nothing is built before his word; an order like "второе мнение, потом делай" is that word, unless the answers overturn the plan.
In a subagent, owner questions go through the parent.

1. **Start.** He asks about a plan you have not written yet: finish it first. A plan newer than his last message: `write` it whole to a real file for `about`. Send `eval` (`language: "js"`, `timeout: 0`) with this cell. Tell him who started in one line, do not ask. Only in the next response, `wait` while confirmed members owe answers. Nobody started: never wait.
```js
const { start } = await import("<absolute directory of this SKILL.md, forward slashes>/../tribunal/panel.js");
await start({
	role: "advisor",
	level: "medium",
	models: ["<each model he named, with :level or, for Gemini, -level only if he named one>"],
	repo: "<work directory>",
	from: "<5-10 telling words, verbatim, of the owner message that opened this task>",
	question: "<his verbatim words that ask>",
	about: "<absolute paths of the plan, text, or code, and of copies of what a member cannot open; or the last author reply in order>",
	own: "<your own provider/model, without the level>",
});
```
The question about the models, their ids, levels, roles, copies, waiting, and failures: the top and step 1 of `skill://tribunal/SKILL.md`.
2. **Weigh.** Open every fact an answer rests on. Read only: no runs, probes, logs or waiting for new data. Report `unknown`, never propose a run to settle it. Hold your plan to the same standard: the larger way needs a fact that the smaller one fails. Two or more answered and their advice differs: they must agree. `await next({ run: "<run folder>", points: ["1 <one side and its facts> / <the other side and its facts>"] })` from the same script, no authors, wait as in step 1, and repeat while a round brings a new fact or moves a side. Taste and priorities go to the owner.
3. **Answer** him in plain words: what to do; how it is today and how it will be, in two sentences; what changes in your plan and the fact that decides it; each dispute left, with your choice marked as yours; what nobody knows; who answered. Say "сошлись" only when they did. You cannot tell the change in two plain sentences: the way is too complex, simplify it first.

## Worker
He gives the work itself to a model. Claude or GPT: an ordinary `task` with that model. Gemini: `write` the whole task to a real file, not `local://` (his verbatim words, absolute paths, the project rules to follow, what to return), then `await work({ model: "gemini-4-neon-high", repo: "<work directory of the assigned task>", task: "<file>" })` from the same script. Wait as in step 1. It edits and never commits: read its diff yourself, then deliver it as your own work.
