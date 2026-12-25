# rqw-system-core

Основа харнеса: системный промпт, правила общения и памятка. Версия OMP: 19.8.8.

**Состав:**

- `SYSTEM.md` — системный промпт. Его получают все агенты: главный и сабагенты. Вход: `~/.omp/agent/SYSTEM.md`.
- `rules/rqw-system-core-main.md` — правила главного агента: особые запросы, смешанное сообщение, слова владельца и какой скилл по ним читать, новые сообщения, компакт, общение и workflow. Исключения и шаги лежат в начале скиллов. `alwaysApply: true`, `agents: main`. Вход: `~/.omp/agent/rules/`.
- `rules/rqw-system-core-subagent.md` — заметка об отчёте для сабагентов: `alwaysApply: true`, `agents: "!{main,omp-lite-reader,omp-lite-left}"`: у этих двух профилей своя форма отчёта. Вход: `~/.omp/agent/rules/`.
- `index.js` — памятка: код и текст. Вход: `~/.omp/agent/extensions/rqw-system-core.js`.

Правило про ожидание внешнего события (ревью, CI, деплой) стоит и здесь, и в описании `wait`: вторую строку ставит `rqw-base-tools`.

**Памятка:** константа `REMINDER`, два блока: `## Communication` и `## Workflow`. Она дописывается последним блоком в каждое сообщение владельца по пути к модели. История и экран не меняются. Сабагенты памятку не получают. Есть у сообщения `richText`? Памятка дописывается и в него, иначе OMP отбрасывает текст из `content`.

**Хуки:** `context` (памятка), `before_provider_request` (блок `<critical>`), оба перед каждым запросом.

**Костыли в коде модуля, файлы OMP не правятся:**

- **Блок `<critical>`.** OMP всегда дописывает его после `SYSTEM.md`, выключателя нет. Главному агенту он велит запускать проверку перед сдачей: это спорит с `SYSTEM.md`. Хук вырезает блок у главного агента и у сабагентов, другие блоки `<critical>` остаются. Хук отдаёт копию: OMP сравнивает свой запрос со следующим (`packages/ai/src/providers/openai-codex-responses.ts`, `buildCodexChainedRequestBody`). После обновления OMP сверь текст блока с регуляркой `CRITICAL`.
- **Threads.** Модуль ставит `PI_ANTHROPIC_MESSAGE_THREADS=0`, штатный флаг OMP: каждый запрос несёт всю историю. Флаг общий для процесса: threads выключены у главного агента и у сабагентов.

**Установка:** четыре записи в `install.manifest.json`. Настроек и зависимостей нет.

Чтобы обновить только промпт, выполни из корня репозитория:

```bash
cp src/modules/rqw-system-core/SYSTEM.md ~/.omp/agent/SYSTEM.md
```

Затем открой новую сессию OMP.

**Выключить:** памятка: `extension-module:rqw-system-core` в `disabledExtensions`. Правила: удалить два файла из `rules`. Промпт: удалить `SYSTEM.md`.

**Тесты:** `bun test dev/tests/harness/rqw-system-core/rqw-system-core.test.js`.
