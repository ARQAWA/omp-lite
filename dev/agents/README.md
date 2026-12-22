# Агенты-разработчики

Это место только для инструкций и профилей агентов, разрабатывающих репозиторий.

- [omp-upgrade/](omp-upgrade/SKILL.md) — обновление харнеса на новую версию OMP. Агент приходит к нему по строке в `AGENTS.md`; OMP сам его не загружает.
  `verify` и `probe` сверяют запросы по [contract.json](omp-upgrade/contract.json): для `eval` проверяют ссылку на справку, для `glob` — порядок правила `context_gathering` и описания.

- [release-ompcli-vsix/](release-ompcli-vsix/SKILL.md) — выпуск расширения `arqawa.ompcli` одним скриптом. Агент приходит к нему по строке в `AGENTS.md`; OMP сам его не загружает.

Содержимое этого каталога — не промпты, навыки и профили установленного харнеса. Его нельзя подключать к OMP как продуктовый ресурс. Правила границы: [AGENTS.md](../../AGENTS.md). Ресурсы конкретного продуктового модуля принадлежат его каталогу в [src/modules/](../../src/modules/README.md).

## Маршруты моделей и пакет ревью

- **Эвалы скиллов** (`bun src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js <SKILL.md> <evals.json>`): одна дешёвая модель на всю пачку вместе с baseline, первая доступная: Sonnet 5.6 `low` -> Terra 6.1 `low` -> Helium `low` (`agy`) -> DeepSeek V4.1 Flash `low`. Список один: `RUNNERS` в этом `run.js`.
- **Ревью промптов и скиллов (`PROCESS.md` п. 2)**: независимо `agy` `gemini-4-neon-medium` + `omp` `openai-codex/gpt-6.3-astra:medium` (если Astra недоступна — `anthropic/claude-opus-5-6:medium`).
- **Синтаксис `agy` в CLI**: `agy --disable-slash-commands --model <id> -p="..."` (всегда `-p=` без пробела, чтобы флаг не съел следующий аргумент; без `--print-timeout` — ждёт завершения).
- **Запуск агентов (CLI, `bash`, `eval`, `Bun.spawn`)**: без deadline на всех слоях — явный `timeout: 0` в `eval` и где поддерживается в `bash`, без CLI- и spawn-таймаутов; долгие запуски проверяй штатным `wait` со снимками/выводом, не прерывай и не перезапускай из-за времени или молчания.
- **Пакет контекста ревью**: собирай один пакет для обеих моделей (заказ, базовый SHA, пути, решения `D-<n>`, факты проверок) без дубля полных файлов и диффа.
