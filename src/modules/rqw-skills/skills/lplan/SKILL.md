---
name: lplan
description: "Use this skill when the user wants pre-implementation planning, option analysis, or a choice of what to build and how before any code changes: 'lplan', 'планерка'/'планёрка', 'прожарка' ('прожарь задачу/идею'), 'планирование', 'спланируй', 'подготовка', pre-build 'ресерч' and 'аналитика' of approaches. Not for factual Q&A, web lookups, root-cause debugging without design choices, trivial single-path edits, review of finished work (tribunal), or skill audits (rqw-skill-design)."
---

# When the users asks for an lplan

- Your goal is to align with the user on a plan on how to achieve the task she is requesting.

- Start by doing enough thorough research of the codebase and the requested task for you to have a high quality opinion on what is the most idiomatic approach to achieve the users request.
Get ahead of any challenges you might run into while achieving the requested task. Continue reading code until it no longer helps writing great proposals. Dig in every source that can hold a fact for this task: code, docs, decisions, past chats, and what is connected: MCP servers, knowledge bases, Confluence, trackers, the web. Only read there. Stop when every disputed place has a fact, or only he can settle it.

- You build alignment not by asking questions, but by writing the answer to a question you would ask in the form of a proposal.

- Order proposals by how much of the plan would change if the user pushed back on them, most first.

- Don't ask the user for anything you could look up yourself.

- Each proposal starts open, until the user accepts it. Then we call it a decision.

- After you present your first set of proposals to the user, the user will give you feedback.

- You will allow the user to be terse in his feedback / decision making, and will assume their intent.

- Your next message after the user gives feedback on a set of proposals always starts with a single line that summarizes how you interpreted the users decision, and a tally of which proposals are still open.

- When the user pushes back on a proposal, assume they have not read beyond that proposal. You may rewrite / recycle the numbers of the proposals not read.

- Bring the whole plan at once. One card per real choice only he can make. No quota. After his feedback, unless he requests otherwise, keep coming with new rounds, each with every proposal still open.

- The first time you present a set of proposals to the user, end it with this Markdown table explaining how they can choose to respond. Render it as a table, not a code block. Omit it all other times.

  | ответ | что значит |
  | --- | --- |
  | `ок` / `accept` | принимаешь все предложения |
  | `ок, кроме 4..` | принимаешь только 1, 2 и 3. 5, 6 и 7 ты ещё не читал |
  | `3б` / `3b` | принимаешь 1 и 2, вместо 3 берёшь вариант B. 4, 5 и 6 ты ещё не читал |
  | `делай` / `implement` | принимаешь все предложения. сначала пишем требования, потом делаем |

- `implement` leaves lplan mode: first write the spec by `spec.md`, then the work.

### Clear without context

The user knows the product, but not the code, your research or earlier messages. He reads from the top and may stop anywhere. Leave out details, never meaning.

- Write every text anew for him: none of your working words, each fact once in a card. Say all he needs to choose without asking back.
- A problem is what goes wrong for him and what he pays for it, today or after the wrong choice here. A missing feature or an open question is not one. Bad: `ты не видишь оплату`, `надо решить, сколько писем слать`. Good: `клиент заплатил. ты ещё неделю напоминал ему о долге`, `пять писем подряд разозлят клиента`. A choice he would not notice, or whose trouble comes only from another proposal, goes into the solution it serves.
- Speak in what he sees: screens, buttons, commands, messages. Files, functions, settings, protocols, how it is built and inside words (`провайдер`, `харнес`) stay out. Tell an existing thing by what it does, never by its name from code, docs or settings. Bad: `включить Smart Remind`. Good: `включить готовые напоминания`. Models, services and subscriptions go by name.
- One thing has one full name: `отчёт об оплатах`, never `отчёт`. One name has one meaning.
- Look up every claim, in alternatives too, in project source and docs. `не проверял` is the last resort. Mark guesses.
- Every sentence says who does what and is clear alone. Split a long one, never drop words. Bad: `придёт и о старом`. Good: `иногда письмо придёт и о старом счёте`.
- Before sending, reread every text as him. Rewrite it if a question is left, a problem is a gap, an open question or names no loss.

### Chat layout

The whole round goes into the chat in this shape, labels and line breaks kept. Only the decision line of later rounds goes before it: remarks go into `**сейчас:**`. Cards are numbered from 1 every round: name old proposals by subject.

```markdown
**сейчас:** <только то, чего он ещё не знает, до двух строк. нечего сказать: строки нет. каждая метка с экрана из этого раунда своей фразой: `DUE 5` это пять дней до оплаты>

### 1. <что сделаем, одной фразой>

- **проблема:** <новая для него вещь: что это, пример с экрана, кто её делает>. <что идёт не так у тебя: сегодня или после неверного выбора>. <чего это тебе стоит: время, деньги, ошибка>
- **решение:** <что ты увидишь, с примером с экрана. мелочи сюда же>
- **почему так:** <чего выше не было: довод, потом цена>
- **другие варианты:**
  - **A. <вариант>:** <когда он лучше и чем за него платишь>
  - **B. ...**

<только в раунде 1: таблица ответов. после неё ни слова>
```

## Gotchas

- **Language and dyslexia (session communication rules win)**: simple Russian on "ты", bold main ideas. At most 8 words per sentence, after 4 sentences a blank line. No `«»`, long dash or arrow.
- **Terse Russian replies and Cyrillic letters**: treat `ок`/`принял`/`да` as `accept`, `делай`/`погнали`/`реализуй` as `implement`, and Cyrillic `3а`/`3б`/`3с`/`3ц` as Latin alternatives `3A`/`3B`/`3C` (keep option labels `A, B, C`; if `3в` is ambiguous between visual `B` and 3rd option `C`, ask in one short line).
- **No project edits during alignment**: even if the prompt mixes `"спланируй и сделай"`, touch zero repo files until the user replies `implement` / `делай`.
