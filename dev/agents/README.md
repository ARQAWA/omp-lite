# Агенты-разработчики

Это место только для инструкций и профилей агентов, разрабатывающих репозиторий.

- [omp-upgrade/](omp-upgrade/SKILL.md) — обновление харнеса на новую версию OMP. Агент приходит к нему по строке в `AGENTS.md`; OMP сам его не загружает.
  `verify` и `probe` сверяют запросы по [contract.json](omp-upgrade/contract.json): для `eval` проверяют ссылку на справку, для `glob` — порядок правила `context_gathering` и описания.

Содержимое этого каталога — не промпты, навыки и профили установленного харнеса. Его нельзя подключать к OMP как продуктовый ресурс. Правила границы: [AGENTS.md](../../AGENTS.md). Ресурсы конкретного продуктового модуля принадлежат его каталогу в [src/modules/](../../src/modules/README.md).

## Маршруты моделей и пакет ревью

- **Эвалы скиллов (`dev/acceptance/skills/run.js`)**: `agy` `gemini-4-hydrogen-low` -> `omp` `openai-codex/gpt-6.1-terra:medium` -> `omp` `anthropic/claude-sonnet-5-5:medium` (весь батч и baseline идут на одной модели).
- **Ревью промптов и скиллов (`PROCESS.md` п. 2)**: независимо `agy` `gemini-4-neon-medium` + `omp` `openai-codex/gpt-6.3-astra:medium` (если Astra недоступна — `anthropic/claude-opus-5-5:medium`).
- **Синтаксис `agy` в CLI**: `agy --disable-slash-commands --print-timeout 180s --model <id> -p="..."` (всегда `-p=` без пробела, чтобы флаг не съел следующий аргумент).
- **Пакет контекста ревью**: собирай один пакет для обеих моделей (заказ, базовый SHA, пути, решения `D-<n>`, факты проверок) без дубля полных файлов и диффа.
