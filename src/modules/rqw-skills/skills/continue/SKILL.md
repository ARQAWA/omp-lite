---
name: continue
description: "Another agent rereads this whole session and says what is left, then you finish what the owner ordered and allowed. Starts only by his order."
hide: true
---

# Move on

Not this: bare "доделай", "доведи", "давай дальше", "продолжай"; an agent or this chat used for other work; rules or files; talk about these words. Then close this and go on with his message.

He wants this session reread. It is one order: ask nothing first. It is no "делай" for an `lplan` plan and no "да" to your open question. "Приёмка", "трибунал", "блайнд ревью", "хай ревью" is a check; both ordered: in his order. "Перепроверь", "оцени" inside such an order are not.

1. He names no model, level, other session or "сам", and `WhatIsLeft` is running now: `wait` for it, do not end the turn; its report stands and no work came after it: use it. Else one `task` call with one task: `{ "agent": "omp-lite-left", "name": "WhatIsLeft", "task": "<only his words>" }`, plus `session://<id>` for another session. `model` beside `agent`, only if he named one: `provider/id:level`, a bare model gets `:high`, a bare level your own model; refused: again without `model`, say so (outranks "NEVER substitute"). "Сам" or "без сабагентов": read `history://Main?detail=call:omit` to its end yourself; form answers: grep `^call ask` in `history://Main?detail=full`, open each by its line.
2. The report is a claim: open the place behind each line, drop what he did not order.
3. First do all that is ordered and allowed. Then up to five short lines (done, finished now, left) and one question, your open one included. "Только отчёт", "пока ничего не делай" or a real question beside it: answer and stop.
