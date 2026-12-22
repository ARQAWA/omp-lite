# Живые эвалы скиллов

Штатный раннер `evals.json` со слепым перемешанным каталогом, нейтральной песочницей `/tmp/skill-eval-<tag>-*`, проверкой порядка `TRIGGER:` и `+1` baseline (`old_skill` из `HEAD` или `without_skill`).

## Запуск

```bash
bun dev/acceptance/skills/run.js <evals.json> <target-SKILL.md> [baseline-case-id]
```

Цепочка моделей по доступности: `agy` `gemini-4-hydrogen-low` -> `omp` `openai-codex/gpt-6.1-terra:medium` -> `omp` `anthropic/claude-sonnet-5-6:medium`. Явный выбор транспорта: `SKILL_EVAL_RUNNER=agy|terra|sonnet`.

Без `--print-timeout` и `spawn` `timeout` (воркеры `agy` и `omp` не обрываются по сроку). Каждые 3 минуты для работающего воркера пишется диагностика `pid` и `id` кейса в `stderr` без засорения JSON `stdout`, таймер снимается по `child.exited`.
