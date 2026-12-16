---
name: omp-upgrade
description: "Используй этот скилл, когда нужно перевести харнес omp-lite на другую версию OMP: «обнови харнес», «обнови версию», «обнови OMP», «апгрейд OMP до последней», «выясни свежую версию OMP», «что сломает новая версия». Также когда `omp --version` не совпал с `INSTALL.md`; `omp update` уже сделан и харнес ведёт себя иначе; сторож `rqw-base-tools` пишет «native … changed description»; правки `task` или `eval` из `rqw-codex-adapter` не доходят до запроса; в каталоге OMP появились новые провайдеры или пропали модели; нужен новый пин `omp.exe` в `runtime.json` или VSIX под новый OMP; версию пропустили и надо догнать через несколько релизов; надо проверить согласованность харнеса и рантайма. Только на корневой тачке (`git config --get omp-lite.root` == `true`); на остальных тачках действует раздел «Обновление харнеса» в `INSTALL.md`."
---

# Обновление харнеса omp-lite на другую версию OMP

`<old>` — версия из `INSTALL.md`, `<new>` — целевая. Сверка идёт напрямую `<old>` против `<new>`. Механику OMP читай в исходниках (`AGENTS.md`, `dev/PROCESS.md` правило 36). Выпуск VSIX ведёт `release-ompcli-vsix`, слепое ревью — `skill://rqw-gate/SKILL.md`.

## Общий поток (root: `git config --get omp-lite.root` == `true`)
1. `git pull --ff-only origin main`.
2. `<old>` из `INSTALL.md`, `<new>` из `omp update --check`.
3. Равны — шаг 4; разные — чек-лист целиком.
4. При другой `omp --version` запусти `omp update` (таймаут от 15 мин; при обрыве `npm install -g` по `buildNpmInstallArgs` в `update-cli.ts`).
5. Установка: `bun dev/agents/omp-upgrade/scripts/install.js`.
6. Отчёт по `dev/PROCESS.md` правило 27.

## Инварианты
- Минимум кода и тестов; ничего сверх заказа; `commit` через `eval` остаётся включённым.
- Ни одна механика харнеса не ломается.
- То, что OMP убрал или поменял у себя, харнес принимает без вопроса (`принято как в OMP`), кроме поломки механики или текста, закрываемого штатной настройкой (`R2`). Блокер/крит не стопят работу: пиши в `$OMP_UP/ROADMAP.md`, к владельцу иди один раз в конце с вопросами да/нет.
- Полное доказательство: `scan`, `verify`, `probe` целиком.
- Три ворота без дублей: `blindreview` плана (только при R1/R2), код-ревью R1 (1 полный круг + дельта-ревью до 0 находок), до merge `check.js --main <main>` + 1 финальный `blindreview`.
- Условный VSIX только если без нового `omp.exe` или правки `vscode/` харнес на VDI не взлетит (`verify.js` проверяет платформу запуска; недоказанная совместимость Windows = `R2`).

## Модели (без `agent`; строго без `sol`, `luna`, `haiku`, `astra`)
|роль|модель и порядок приоритета|
|---|---|
|Ведущая|текущая разрешённая модель сессии (R0, `contract.json`, `DECISIONS.md`, `verify`, `install`, `probe`, `manage_skill`)|
|Воркеры R1 (плоско в параллель)|`anthropic/claude-sonnet-5-5:medium` -> `openai-codex/gpt-6.1-terra:medium` -> `google-ai-ultra/gemini-4-hydrogen:medium`|
|Код-ревью (другое семейство от ведущей)|первая модель вне семейства ведущей из списка: `anthropic/claude-sonnet-5-5:high` -> `openai-codex/gpt-6.1-terra:high` -> `google-ai-ultra/gemini-4-hydrogen:medium` (ведущая Anthropic берёт `terra:high`, иначе `sonnet:high`)|
|`rqw-gate` / Живые пробы|`rqw-gate`: `anthropic/claude-sonnet-5-5:medium` -> `openai-codex/gpt-6.1-terra:medium` -> `google-ai-ultra/gemini-4-hydrogen:medium`; пробы: `sonnet-5-5:high` + `terra:medium` (`web_search` = `SKIP: Luna`)|
Отработавшего агента гаси: `write`, `path: proc://<id>/kill`, `content: ""`.

## Скрипты (`S=dev/agents/omp-upgrade/scripts`, `export OMP_UP=$(mktemp -d /tmp/omp-up-XXXXXX)`)
|команда|назначение|
|---|---|
|`bun $S/scan.js <old> <new>`|снимки `<old>` и `<new>` в чистой папке, пишет `$OMP_UP/scan.md` и `$OMP_UP/scan.json`|
|`bun $S/bump.js <old> <new> [--vsix]`|версия во всех местах (`--vsix` ещё пин `omp.exe` и версия VSIX +1)|
|`bun $S/reference.js <new>`|эталон сторожа из снимка `<new>`|
|`bun $S/verify.js [--runtime] [--no-tests]`|ворота согласованности worktree, пишет `$OMP_UP/verify.json`, или `$OMP_UP/verify-runtime.json` при запуске с `--runtime`|
|`bun $S/install.js`|установка в `~/.omp/agent` (`config.bak`, личные ключи, `modelRoles.default`, YAML)|
|`bun $S/probe.js [tui|<slug>]`|живые пробы по `contract.json` (`probes`), пишет `$OMP_UP/probe.md` и `$OMP_UP/probe.json` (`full: true` только при полном запуске без аргумента `<slug\|tui>`)|
|`bun $S/check.js --main <main>`|детерминированная сверка `scan`, `PLAN.md`, диффа, `D-<n>`, `verify`/`ROADMAP`, а при наличии `verify-runtime.json`/`probe.json` — и их (0 токенов)|

## Чек-лист
- [ ] 1. Версии и worktree: `export OMP_UP=$(mktemp -d /tmp/omp-up-XXXXXX)`, `<old>` из `INSTALL.md`, `<new>` из `omp update --check`, релиз через `gh api`, worktree от свежего `main`, журнал `$OMP_UP/ROADMAP.md`.
- [ ] 2. Разбор: `bun $S/scan.js <old> <new>`, прочитать `$OMP_UP/scan.md`, `CHANGELOG.md` между тегами, отличия и `$OMP_UP/src-<new>`.
- [ ] 3. План и Ворота 1: `$OMP_UP/PLAN.md` (`vsix: yes|no` + таблица) -> `blindreview` только при R1/R2.
- [ ] 4. Сборка: `bump.js`, `reference.js`, параллельные воркеры R1, запись `D-<n>`, `verify.js` на отслеживаемом кандидате, Ворота 2 код-ревью R1 -> пачка фиксов -> дельта-ревью до 0 находок, коммит.
- [ ] 5. Заморозка и Ворота 3: если дерево менялось после Ворот 2 — `verify.js`, затем `check.js --main <main>` + 1 финальный `blindreview` ДО merge и установки на Mac.
- [ ] 6. Доставка: локальный `git merge --ff-only` -> Mac `omp update` + `install.js` -> параллельно `verify.js --runtime --no-tests` и `probe.js` -> обновление чисел в `D-<n>` и `check.js --repo <основной> --main <основной>` (автопроверка `verify-runtime.json` и `probe.json`) -> `git push origin main` -> условный VSIX через `release-ompcli-vsix` с вотчером -> уборка своего worktree и `$OMP_UP` + правило 38 -> квитанция (`PROCESS.md` п.27).

## Gotchas
1. Целевая версия — только с опубликованным релизом (`omp update --check` + `gh api`).
2. `reference.js` правит только основное `description` `edit` (sloppy); `alt` (`replace.md`), `fields` и `schema` правь руками.
3. `verify.js` запускай на отслеживаемом кандидате (не на `??` файлах) и не маскируй exit через `tee`.
4. `probe.js`: live `web_search` всегда `SKIP: Luna` (регистрация проверяется в `wire.tools`); «PASS, сбой модели» дважды подряд — проверь судью через `tap.js`.
5. Интерактивные условные строки шаблонов `prompts/tools/*.md` не видны `omp -p`, их ловит `probe` («интерфейс: сторож молчит»).
6. Сторож `eval` блокирует `agent(` и `workpool(`; `manage_skill` доступен только главной; сабагентам давай пути worktree и запрет трогать `main`.
7. Новые провайдеры в OMP открыты по умолчанию (`disabledProviders`); `omp -p` пишет `Working...` в stderr, а `omp config get` знает только листья.
8. `Update` на VDI отказывает на любом изменении `runtime.json`: `--vsix` только при доказанной несовместимости или правке bootstrap; `verify.js` проверяет платформу запуска, не Windows VDI.

## Справочники
- [references/risk.md](references/risk.md) — этап 3: классы R0/R1/R2 и формат `PLAN.md`.
- [references/reviews.md](references/reviews.md) — перед каждым ревью (Ворота 1, 2, 3).
- [references/task.md](references/task.md) — этап 4: задания воркерам R1 и пачка фиксов.
- [references/delivery.md](references/delivery.md) — этапы 5-6: Mac, merge, VSIX, уборка, правило 38.
- [contract.json](contract.json) — опоры харнеса и `probes`.
- [evals/evals.json](evals/evals.json) — проверка скилла.
