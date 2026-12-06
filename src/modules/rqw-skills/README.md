# RQW Skills

Мета-скилл для создания, обновления и оптимизации скиллов из текущей сессии по дословным локальным материалам `agentskills.io` с ленивой подгрузкой и картой секций. Кода нет: один скилл и пять справочников в `references/`.

**Вход:** `/skill:rqw-skills` или прямой запрос на создание, изменение, рефакторинг или оптимизацию любого `SKILL.md` (включая фразы «преврати часть задачи в процесс», «обнови скилл после этой ошибки», «оптимизируй скилл»).

**Состав:**

- `skills/rqw-skills/SKILL.md` — оркестратор с древовидной картой `references/` (точные диапазоны строк и условия ленивого чтения), сбором фактов из сессии/`CLAUDE.md`/`AGENTS.md`/`git`, строгими лимитами (`<= 500` строк / `<= 5000` токенов, `description <= 1024`), аудитом строк, `Gotchas` и обязательным параллельным прогоном 2–3 реальных evals через `task`.
- `skills/rqw-skills/references/best-practices.md` — дословный официальный гайд `agentskills.io/skill-creation/best-practices.md`.
- `skills/rqw-skills/references/specification.md` — дословная спецификация `agentskills.io/specification.md`.
- `skills/rqw-skills/references/evaluating-skills.md` — дословный гайд `agentskills.io/skill-creation/evaluating-skills.md`.
- `skills/rqw-skills/references/optimizing-descriptions.md` — дословный гайд `agentskills.io/skill-creation/optimizing-descriptions.md`.
- `skills/rqw-skills/references/using-scripts.md` — дословный гайд `agentskills.io/skill-creation/using-scripts.md`.

**Границы:** модуль содержит только markdown-файлы, без сетевых обращений во время работы. Тесты и `evals.json` самого модуля лежат вне продуктового дерева в `dev/tests/harness/rqw-skills/` по контракту `AGENTS.md`.

**Установка:** шесть записей в `install.manifest.json` (`skills/rqw-skills/SKILL.md` и пять файлов `skills/rqw-skills/references/*.md`). Зависимостей нет. Нужна новая сессия.

**Выключить:** удалить каталог `~/.omp/agent/skills/rqw-skills`.

**Тест:** `bun test dev/tests/harness/rqw-skills`.
