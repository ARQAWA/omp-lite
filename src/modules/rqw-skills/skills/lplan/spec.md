# Spec of an accepted plan

One file, `local://PLAN.md`: OMP gives it to every subagent, the harness points you to it after a compaction. An older one there: first `mv` it to `local://spec-<its task>.md`.

## Write
In the owner's language, from his words and accepted cards; accepted card decisions go into `Решения` word for word. Skip empty sections, no length limit: a small edit gets only the numbers it needs.
```markdown
# <задача>
Требования меняют только слова владельца. Помощник делает свои номера и спеку не правит.
Чат: session://<id>?detail=omit,user:full,assistant:full

## Цель
<что владелец получит>

## Требования
R1. Когда <событие>, <кто> обязан <одно действие>.
    проверка: <что сделать и что увидеть, ответ да или нет>
    слова: "<цитата>", чат:242
    место: <файл:строка>
Последнее. Весь остальной функционал, который не описан выше, должен работать без изменений.

## Запреты
L1. <кому> нельзя <что>. слова: "<цитата>", <адрес>

## Решения
D1. "<принятое решение слово в слово>", чат:250, потому что <факт>. не взяли: <вариант>

## Читать
- <адрес>: <что там взять>

## Вопросы
Q1. <вопрос>. мой выбор: <...>. ждут: <номера>
```
- Each R: when, who, one "обязан"/"нельзя" action, and one yes-or-no check; otherwise rewrite or put it in `Вопросы`.
- Every R and L holds a verbatim quote of his words (only "да"/"3б": add the accepted card's address) and a line address `read` opens: `чат:242` appends `:242` to `Чат` (`<id>` is `$PI_SESSION_ID` in `bash`). One `grep` over `Чат` with all quotes joined by `|` gives the lines. `место:` for code is `file:line`.
- `Последнее` always closes the requirements, in these exact words (a text or settings edit: `Всё остальное остаётся как было.`), without a check or a quote; new ones go above it.

## Check
Run `eval` (`language: "js"`, `timeout: 0`). Do not wait for it: start the work at once; a proven finding goes into the spec and to whoever does that number:
```js
const { start } = await import("<absolute directory of this file>/../tribunal/panel.js");
await start({ role: "spec", repo: "<work directory>", from: "<5-10 verbatim words of the owner message that opened this task>", own: "<your provider/model>" });
```
After each launch read who started and work on: that member's answer comes by itself, read it when it has come. Nothing else left and the answer still owed: `wait`. Nobody started: never wait. Empty, failed, or lacks `APPROVED` / `FINDINGS`: `await replace({ run })` from the same file brings the next model. Queue over: say the spec is not checked and go on. Check by reading alone: no runs, probes or logs. Report `unknown` as such, not a failed model. Fix proven findings. You disagree: one `next({ run, points: ["<n>: <fact>"] })` from the same file; still open: into `Вопросы`. Then one line to him (`спека готова: 7 требований, проверил Helium`), and go on without asking.

## Work
- A subagent gets numbers (`сделай R2 и R5`) and its files, nothing retold. Gemini cannot open `local://`: give it the path from `realpath local://PLAN.md`.
- A new disputed thing goes into `Вопросы`; do everything around it. Come earlier only when nothing is left to do without him. Money, live data, production he did not name: that step waits, the rest goes on.
- Progress lives in `todo`, not here. Never change or delete an R or L without his new word: add the new one with its quote and address; the replaced one stays, marked `отменено`.
- Before handover prove every R and L in force (his words outweigh the spec) and cut what neither a number, nor old behavior, nor a project rule explains. Then the result and all `Вопросы` in one list.
- He closes the task or opens another: `mv local://PLAN.md local://spec-<task>.md`. A later tribunal gets its path in `checks`.
