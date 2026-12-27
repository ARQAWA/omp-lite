---
name: omp-upgrade
description: "Используй этот скилл, когда нужно перевести харнес omp-lite на другую версию OMP: «обнови харнес», «обнови версию», «обнови OMP», «апгрейд OMP до последней», «выясни свежую версию OMP», «что сломает новая версия». Также когда `omp --version` не совпал с `INSTALL.md`; `omp update` уже сделан и харнес ведёт себя иначе; сторож `rqw-base-tools` пишет «native … changed description»; правки `task` или `eval` из `rqw-codex-adapter` не доходят до запроса; в каталоге OMP появились новые провайдеры или пропали модели; нужен новый пин `omp.exe` в `runtime.json` или VSIX под новый OMP; версию пропустили и надо догнать через несколько релизов; надо проверить согласованность харнеса и рантайма. Только на корневой тачке (`git config --get omp-lite.root` == `true`); на остальных тачках действует раздел «Обновление харнеса» в `INSTALL.md`."
---

# Обновление харнеса omp-lite на другую версию OMP

`<old>` — версия из `INSTALL.md`, `<new>` — целевая. Сверка идёт напрямую `<old>` против `<new>`. Механику OMP читай в исходниках (`AGENTS.md`, `dev/PROCESS.md` правило 36). Выпуск VSIX ведёт [release-ompcli-vsix](../release-ompcli-vsix/SKILL.md), приёмка — `skill://tribunal/SKILL.md`. Опоры харнеса и `probes` — [contract.json](contract.json), проверка скилла — [evals/evals.json](evals/evals.json).

## Общий поток (root: `git config --get omp-lite.root` == `true`)
1. `git pull --ff-only origin main`.
2. `<old>` из `INSTALL.md`, `<new>` из `omp update --check`.
3. Равны — шаг 4; разные — чек-лист целиком.
4. `omp --version` не `omp/<old>`: поставь ровно её: `curl -fsSL https://omp.sh/install | sh -s -- --binary --ref v<old>`. Опять не `omp/<old>`: стоп. `omp update` не запускай: он ставит самую свежую.
5. Установка: `bun dev/agents/omp-upgrade/scripts/install.js`.
6. Отчёт по `dev/PROCESS.md` правило 27.

## Инварианты
- Минимум кода и тестов; ничего сверх заказа; `commit` через `eval` остаётся включённым.
- Ни одна механика харнеса не ломается.
- Что OMP убрал или поменял, принимаем без вопроса (`принято как в OMP`), кроме `R2`: смена умолчания, спор с `dev/CONCEPT.md`, поломка механики, текст, закрываемый штатной настройкой. `R2` неси владельцу с планом. Найденное позже работу не стопит: пиши в `$OMP_UP/ROADMAP.md`, неси один раз в конце, вопросы да/нет.
- Полное доказательство: `scan`, `verify`, `probe` целиком.
- Три ворота без дублей: план (только при R1/R2: сверка `PLAN.md` с кодом и `tribunal`), код-ревью R1 (1 полный круг + дельта-ревью до 0 находок), до merge `check.js --main <main>` + 1 финальный `tribunal`.
- Условный VSIX только если без нового `omp.exe` или правки `vscode/` харнес на VDI не взлетит (недоказанная совместимость Windows = `R2`).

## Модели (без `agent`; строго без `sol`, `luna`, `haiku`, `astra`)
Ведущая — текущая разрешённая модель сессии (R0, `contract.json`, `DECISIONS.md`, `verify`, `install`, `probe`, `manage_skill`). Диффы OMP, `changelog.md` и исходники целиком не читает: открывает только спорные `файл:строка` и проверяет их сама. Остальные модели названы в файле своего этапа.
Отработавшего агента гаси: `write`, `path: proc://<id>/kill`, `content: ""`. Разборщика гаси только после «да» владельца на план: до этого новые заказы и находки сверки отдавай ему (`write`, `path: agent://<id>`), он дописывает `PLAN.md` и `STORY.md`.

## Скрипты (`S=dev/agents/omp-upgrade/scripts`, `export OMP_UP=$(mktemp -d /tmp/omp-up-XXXXXX)`)
Исходники скриптов не читай: вход и выход в таблице. Скрипт упал? Тогда открывай.

|команда|назначение|
|---|---|
|`bun $S/scan.js <old> <new>`|снимки `<old>` и `<new>` в чистой папке; в `$OMP_UP`: `scan.md`, `scan.json`, `near.diff` (дифф родных текстов и настроек, куски OMP у опор) и `changelog.md` (все записи, сначала «касается нас»)|
|`bun $S/bump.js <old> <new> [--vsix]`|версия во всех местах (`--vsix` ещё пин `omp.exe` и версия VSIX +1)|
|`bun $S/reference.js <new>`|эталон сторожа из снимков `<new>`: основные `description`, `fields`, `schema`|
|`bun $S/verify.js [--runtime] [--no-tests]`|ворота согласованности worktree, пишет `$OMP_UP/verify.json`, или `$OMP_UP/verify-runtime.json` при запуске с `--runtime`|
|`bun $S/install.js`|установка в `~/.omp/agent` (`config.bak`, личные ключи, YAML)|
|`bun $S/probe.js [tui|<slug>]`|живые пробы по `contract.json` (`probes`), пишет `$OMP_UP/probe.md` и `$OMP_UP/probe.json` (`full: true` только при полном запуске без аргумента `<slug\|tui>`)|
|`bun $S/check.js --main <main>`|детерминированная сверка `scan`, `PLAN.md`, диффа, `D-<n>`, `verify`/`ROADMAP`, а при наличии `verify-runtime.json`/`probe.json` — и их (0 токенов)|

## Чек-лист
- [ ] 1. Версии и worktree: `export OMP_UP=$(mktemp -d /tmp/omp-up-XXXXXX)`, `<old>` из `INSTALL.md`, `<new>` из `omp update --check`, релиз через `gh api`, worktree от свежего `main`, журнал `$OMP_UP/ROADMAP.md`.
- [ ] 2. Разбор: `bun $S/scan.js <old> <new>`, потом один агент разбора по [references/task.md](references/task.md). Он читает всё один раз и возвращает готовые `$OMP_UP/PLAN.md` (`vsix: yes|no` + таблица) и `$OMP_UP/STORY.md`. Классы R0/R1/R2 и формат `PLAN.md`: [references/risk.md](references/risk.md).
- [ ] 3. План и Ворота 1: прочитай `PLAN.md` и `STORY.md`; при R1/R2 пройди Ворота 1 по [references/reviews.md](references/reviews.md). Владельцу рассказывай по `STORY.md`, один блок на сообщение; его решения сразу пиши в `ROADMAP.md`. Дописанные после ворот строки R1/R2 пройди теми же воротами. Сборка после его «да» на план.
- [ ] 4. Сборка: `bump.js`, `reference.js`, параллельные воркеры R1 (задания и пачка фиксов: [references/task.md](references/task.md)), запись `D-<n>`, `verify.js`, Ворота 2 ([references/reviews.md](references/reviews.md)), коммит.
- [ ] 5. Заморозка и Ворота 3 ([references/reviews.md](references/reviews.md)) ДО merge и установки на Mac ([references/delivery.md](references/delivery.md)).
- [ ] 6. Доставка по [references/delivery.md](references/delivery.md): на Mac ровно `<new>` + `install.js`; живые проверки, кроме `verify.js --runtime --no-tests` и `probe.js`, только в новой сессии. Затем квитанция (`PROCESS.md` п.27).

## Gotchas
1. Целевая версия — только с опубликованным релизом (`omp update --check` + `gh api`).
2. `reference.js` правит основные `description`, `fields` и `schema`; `alt` правь руками. `replace.md` правок не требует.
3. `verify.js` запускай на отслеживаемом кандидате (не на `??` файлах) и не маскируй exit через `tee`.
4. `probe.js`: live `web_search` всегда `SKIP: Luna` (регистрация проверяется в `wire.tools`); «PASS, сбой модели» дважды подряд — проверь судью через `tap.js`.
5. Интерактивные условные строки шаблонов `prompts/tools/*.md` не видны `omp -p`, их ловит `probe` («интерфейс: сторож молчит»).
6. Сторож `eval` блокирует `agent(` и `workpool(`; `manage_skill` доступен только главной; сабагентам давай пути worktree и запрет трогать `main`.
7. Новые провайдеры в OMP открыты по умолчанию (`disabledProviders`); `omp -p` пишет `Working...` в stderr, а `omp config get` знает только листья.
8. `Update` на VDI отказывает на любом изменении `runtime.json`: `--vsix` только при доказанной несовместимости или правке bootstrap; `verify.js` проверяет платформу запуска, не Windows VDI.
