# RQW Skills

**Интервью:** `/skill:grill-me <задача>` или «прожарь задачу». Агент ищет ответы в проекте, остальное спрашивает по одному через `ask` и рекомендует ответ. Установка по манифесту: `skills/grill-me/SKILL.md`. Для отключения удали этот файл из `~/.omp/agent`. Сценарии: `dev/tests/harness/rqw-skills/grill-me/evals.json`.

## RQW Skill Design

Мета-скилл для создания, анализа, обновления и оптимизации скиллов из текущей сессии по дословным локальным материалам `agentskills.io` с ленивой подгрузкой и картой секций. Кода нет: один скилл и пять справочников в `references/`.

**Вход:** `/skill:rqw-skill-design` (в автодополнении OMP находятся `/design` и `/rqw`) или прямой запрос на создание, анализ, изменение, рефакторинг или оптимизацию любого `SKILL.md` (включая фразы «анализ скилла», «преврати часть задачи в процесс», «обнови скилл после этой ошибки», «оптимизируй скилл»).

**Состав:**

- `skills/rqw-skill-design/SKILL.md` — оркестратор (`<= 145` строк, жёсткий лимит спецификации `<= 500` строк / `<= 5000` токенов, `description <= 1024`) с древовидной картой `references/` (точные диапазоны строк и условия ленивого чтения), сбором фактов из сессии/`CLAUDE.md`/`AGENTS.md`/`git`, режимом `Analyze (read-only)` (аудит и предложения без записи файлов, `evals.json` и прогона эвалов), аудитом строк, приоритетом минимализма для внутренних скриптов, единой схемой `evals/evals.json` (`>= 3` сценариев, near-miss и сохранение регрессии), `Gotchas` и обязательным параллельным прогоном всех эвалов через `task` в `Create` и `Edit / Optimize` (слепой каталог из 4–6 скиллов + `NONE`, `+1` baseline `without_skill`/`old_skill`, песочница `/tmp/skill-eval-<skill-name>-<id>-<run_tag>`, детерминированный скоринг + аудит трейса и полный перезапуск при `FAIL` с исходным промптом без подсказок).
- `skills/rqw-skill-design/references/best-practices.md` — дословный официальный гайд `agentskills.io/skill-creation/best-practices.md`.
- `skills/rqw-skill-design/references/specification.md` — дословная спецификация `agentskills.io/specification.md`.
- `skills/rqw-skill-design/references/evaluating-skills.md` — дословный гайд `agentskills.io/skill-creation/evaluating-skills.md`.
- `skills/rqw-skill-design/references/optimizing-descriptions.md` — дословный гайд `agentskills.io/skill-creation/optimizing-descriptions.md`.
- `skills/rqw-skill-design/references/using-scripts.md` — дословный гайд `agentskills.io/skill-creation/using-scripts.md`.

**Границы:** модуль содержит только markdown-файлы, без сетевых обращений во время работы. Тесты и `evals.json` самого модуля лежат вне продуктового дерева в `dev/tests/harness/rqw-skills/` по контракту `AGENTS.md`.

**Установка:** шесть записей в `install.manifest.json` (`skills/rqw-skill-design/SKILL.md` и пять файлов `skills/rqw-skill-design/references/*.md`); старые пути `skills/rqw-skills/*` удаляются блоком `remove`. Зависимостей нет. Нужна новая сессия.

**Выключить:** удалить каталог `~/.omp/agent/skills/rqw-skill-design`.

**Тест:** `bun test dev/tests/harness/rqw-skills`.
