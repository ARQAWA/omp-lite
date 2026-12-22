# RQW Skills

**Приёмка:** `/skill:blindreview` сверяет готовую работу с заказом: скрипт `gate.js` собирает заказ и запускает ревьюера. [Процедура и модели](blindreview.md). Сценарии: `dev/tests/harness/rqw-skills/blindreview/evals.json`.

**Объяснение процессов:** `/skill:inline-procedure` или вопрос «как это работает». Агент показывает бизнес-логику, движение данных, алгоритм или план работы фичи: процесс в одном блоке `text` без пересказа словами, с простым отсевом через `▽` и обязательным итогом `⇒` на общем уровне. Не для мелких правок, сырых диффов и коротких фактов. Сценарии: `dev/tests/harness/rqw-skills/inline-procedure/evals.json`.

**Планирование:** `/skill:lplan <задача>` («спланируй», «планерка», «прожарь задачу»). Агент исследует код, строит нумерованные предложения с альтернативами A/B/C и рендерит HTML-карточки через `skills/lplan/scripts/render.js` во временную папку. Установка по манифесту: `skills/lplan/{SKILL.md,fallback-render.html,scripts/render.js}`. Для отключения удали каталог `~/.omp/agent/skills/lplan`. Сценарии: `dev/tests/harness/rqw-skills/lplan/evals.json`.

## RQW Skill Design

Мета-скилл для создания, анализа, обновления и оптимизации скиллов из текущей сессии по дословным локальным материалам `agentskills.io` с ленивой подгрузкой и картой секций. Один скилл, в `references/` пять справочников, порядок прореживания и порядок эвалов, и скрипт `scripts/run.js`, который проверяет скиллы и гоняет живые эвалы.

**Вход:** `/skill:rqw-skill-design` (в автодополнении OMP находятся `/design` и `/rqw`) или прямой запрос на создание, анализ, изменение, рефакторинг или оптимизацию любого `SKILL.md` (включая фразы «анализ скилла», «преврати часть задачи в процесс», «обнови скилл после этой ошибки», «оптимизируй скилл»).

**Состав:**

- `skills/rqw-skill-design/SKILL.md` — режимы `Analyze (read-only)`, `Create` и `Edit / Optimize`, правила файлов, список дешёвых моделей и карта `references/`. Скиллы держит тонкими без потерь: существующий текст переносит как есть, без пересказа, и убирает только повторы, выбрасывает лишь то, что назвал или подтвердил пользователь; новый текст пишет без лишнего. `SKILL.md` длиннее 8000 знаков, который создан, вырос или который просят оптимизировать, в той же задаче сжимает до 7200, насколько это выходит без потерь (механика в скрипт, редкая ветка в ленивый файл, самостоятельные части только предлагает разнести по скиллам), и отчитывается, куда делось каждое высказывание. После переноса или удаления повторов потери ищет один свежий агент другого семейства (`gpt-6.1-terra:high`, для ведущей GPT `claude-sonnet-5-6:high`): ему дают только старый текст и новые файлы, настоящие потери возвращают, и после любой правки по его находкам он перепроверяет эти места до отчёта; модель недоступна: отчёт говорит, что проверки не было. Лимит теста: `<= 145` строк.
- `skills/rqw-skill-design/references/thinning.md` — порядок прореживания по виду текста и проверка потерь другой моделью. Читается, когда `SKILL.md` длиннее 8000 знаков или существующий текст переносят или убирают повторы.
- `skills/rqw-skill-design/references/run-evals.md` — `evals.json`, ключи прогона и оценка ассертов. Читается, когда эвалы пишут или гонят.
- `skills/rqw-skill-design/scripts/run.js` — `bun run.js <SKILL.md> [evals.json] [--baseline=<id|all>] [--old=<git ref|путь>]`. Без `evals.json` только проверяет имя, описание, размер и ссылки на свои `references/`. Предел размера: 500 строк и 20 000 знаков, более толстый старый `SKILL.md` можно сокращать. Рост за 8000 знаков печатает `thin: было -> стало, пройди Size` и проверку не валит; старую версию берёт из `HEAD` или `--old`, без неё печатает «старой версии нет». С `evals.json` проверяет и схему эвалов, даёт каждому кейсу слепой каталог из соседних папок скилла (и установленных, если соседей мало) и свою песочницу, добавляет baseline (`old_skill` из `HEAD` или `--old`, иначе `without_skill`) и гонит всю пачку на одной модели из `RUNNERS`: Sonnet 5.6 `low`, Terra 6.1 `low`, Helium `low` (`agy`), DeepSeek V4.1 Flash `low`; следующая берётся, только когда провайдер отказал всей пачке. Near-miss получают `PASS`/`FAIL`, у позитивных кейсов проверены триггер и чтение скилла (`trigger ok`), ассерты оценивает агент по отчёту. Отчёт помещается в вывод `bash` (50 КБ), иначе полный текст лежит во временном файле. Песочницы удаляются. Нужны `bun` (или `BUN_BE_BUN=1 omp`), `git`, `diff` и `omp` или `agy`. Воркеры идут с полными правами и окружением пользователя.
- `skills/rqw-skill-design/references/best-practices.md` — дословный официальный гайд `agentskills.io/skill-creation/best-practices.md`.
- `skills/rqw-skill-design/references/specification.md` — дословная спецификация `agentskills.io/specification.md`.
- `skills/rqw-skill-design/references/evaluating-skills.md` — дословный гайд `agentskills.io/skill-creation/evaluating-skills.md`.
- `skills/rqw-skill-design/references/optimizing-descriptions.md` — дословный гайд `agentskills.io/skill-creation/optimizing-descriptions.md`.
- `skills/rqw-skill-design/references/using-scripts.md` — дословный гайд `agentskills.io/skill-creation/using-scripts.md`.

**Границы:** `blindreview` — тексты и stdlib-скрипт `gate.js`, который работает в `eval`, `rqw-skill-design` — тексты и stdlib-скрипт `scripts/run.js` (сеть только через запущенные им `omp` и `agy`), `lplan` включает шаблон `fallback-render.html` и stdlib-скрипт `scripts/render.js` без сетевых обращений. Тесты и `evals.json` самого модуля лежат вне продуктового дерева в `dev/tests/harness/rqw-skills/` по контракту `AGENTS.md`.

## Установка и проверка

`install.manifest.json` копирует `skills/<имя>/SKILL.md` каждого скилла, `gate.js` и `reviewer.md` приёмки, шаблон и скрипт `lplan`, пять справочников, `thinning.md`, `run-evals.md` и скрипт `rqw-skill-design`. Старые пути `skills/rqw-skills/*` удаляются блоком `remove`. Зависимостей нет. Нужна новая сессия.

**Выключить:** удалить `~/.omp/agent/skills/<имя>`.

**Тест:** `bun test dev/tests/harness/rqw-skills`.
