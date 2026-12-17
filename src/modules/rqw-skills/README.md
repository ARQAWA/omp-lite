# RQW Skills

**Приёмка:** `/skill:blindreview` сверяет готовую работу с заказом через скрытый `rqw-gate`. [Процедура и модели](blindreview.md). Сценарии: `dev/tests/harness/rqw-skills/blindreview/evals.json`.

**Объяснение процессов:** `/skill:inline-procedure` или вопрос «как это работает». Агент показывает бизнес-логику, движение данных, алгоритм или план работы фичи только в одном блоке `text` без текста до и после, с простым отсевом через `▽` и обязательным итогом `⇒` на общем уровне. Не для мелких правок, сырых диффов и коротких фактов. Сценарии: `dev/tests/harness/rqw-skills/inline-procedure/evals.json`.

**Планирование:** `/skill:lplan <задача>` («спланируй», «планерка», «прожарь задачу»). Агент исследует код, строит нумерованные предложения с альтернативами A/B/C и рендерит HTML-карточки через `skills/lplan/scripts/render.js` во временную папку. Установка по манифесту: `skills/lplan/{SKILL.md,fallback-render.html,scripts/render.js}`. Для отключения удали каталог `~/.omp/agent/skills/lplan`. Сценарии: `dev/tests/harness/rqw-skills/lplan/evals.json`.

## RQW Skill Design

Мета-скилл для создания, анализа, обновления и оптимизации скиллов из текущей сессии по дословным локальным материалам `agentskills.io` с ленивой подгрузкой и картой секций. Кода нет: один скилл и пять справочников в `references/`.

**Вход:** `/skill:rqw-skill-design` (в автодополнении OMP находятся `/design` и `/rqw`) или прямой запрос на создание, анализ, изменение, рефакторинг или оптимизацию любого `SKILL.md` (включая фразы «анализ скилла», «преврати часть задачи в процесс», «обнови скилл после этой ошибки», «оптимизируй скилл»).

**Состав:**

- `skills/rqw-skill-design/SKILL.md` — оркестратор (`<= 145` строк, жёсткий лимит спецификации `<= 500` строк / `<= 5000` токенов, `description <= 1024`) с древовидной картой `references/` (точные диапазоны строк и условия ленивого чтения), сбором фактов из сессии/`CLAUDE.md`/`AGENTS.md`/`git`, режимом `Analyze (read-only)` (аудит и предложения без записи файлов, `evals.json` и прогона эвалов), аудитом строк, приоритетом минимализма для внутренних скриптов, единой схемой `evals/evals.json` (`>= 3` сценариев, near-miss и сохранение регрессии), `Gotchas` и обязательным параллельным прогоном всех эвалов через `task` в `Create` и `Edit / Optimize` (слепой каталог из 4–6 скиллов + `NONE`, `+1` baseline `without_skill`/`old_skill`, нейтральная песочница `/tmp/skill-eval-<run_tag>-<id>`, детерминированный скоринг + аудит трейса и полный перезапуск при `FAIL` с исходным промптом без подсказок).
- `skills/rqw-skill-design/references/best-practices.md` — дословный официальный гайд `agentskills.io/skill-creation/best-practices.md`.
- `skills/rqw-skill-design/references/specification.md` — дословная спецификация `agentskills.io/specification.md`.
- `skills/rqw-skill-design/references/evaluating-skills.md` — дословный гайд `agentskills.io/skill-creation/evaluating-skills.md`.
- `skills/rqw-skill-design/references/optimizing-descriptions.md` — дословный гайд `agentskills.io/skill-creation/optimizing-descriptions.md`.
- `skills/rqw-skill-design/references/using-scripts.md` — дословный гайд `agentskills.io/skill-creation/using-scripts.md`.

**Границы:** `rqw-skill-design` содержит только markdown-файлы, `lplan` включает шаблон `fallback-render.html` и stdlib-скрипт `scripts/render.js`, без сетевых обращений во время работы. Тесты и `evals.json` самого модуля лежат вне продуктового дерева в `dev/tests/harness/rqw-skills/` по контракту `AGENTS.md`.

## Установка и проверка

`install.manifest.json` копирует `skills/<имя>/SKILL.md` каждого скилла, шаблон и скрипт `lplan`, пять справочников `rqw-skill-design`. Старые пути `skills/rqw-skills/*` удаляются блоком `remove`. Зависимостей нет. Нужна новая сессия.

**Выключить:** удалить `~/.omp/agent/skills/<имя>` (для ревьюера оба каталога: `blindreview` и `rqw-gate`).

**Тест:** `bun test dev/tests/harness/rqw-skills`.
