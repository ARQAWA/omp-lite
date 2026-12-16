# Модули харнеса

Один самостоятельный модуль занимает один каталог `src/modules/<module-name>/`. Имя `<module-name>` — в lower-kebab-case.

Код, промпты, настройки и прочие ресурсы конкретного модуля находятся в его каталоге, не в корне репозитория и не в `dev/agents/`. Последний предназначен только для материалов агентов-разработчиков.

README модуля описывает:

- назначение и наблюдаемое поведение;
- фактический вход OMP;
- ресурсы и зависимости;
- подключение и отключение;
- соответствующие тесты в `dev/tests/harness/<module-name>/` согласно [правилам тестов](../../dev/tests/harness/README.md).

Модули:

- `rqw-runtime-config` — общие настройки, автоподхват моделей и порог сжатия 400k. Тесты: `dev/tests/harness/rqw-runtime-config/`.
- `rqw-system-core` — основа: системный промпт, правила общения, памятка главной модели. Тест: `dev/tests/harness/rqw-system-core/`.
- [`rqw-orch`](rqw-orch/README.md) — режим `/orch` для чата Codex: диспетчер Astra, исходные отчёты и подтверждённые правки. Тест: `dev/tests/harness/rqw-orch/`.
- `rqw-harness-interface` — пикер модели и усилия, статуслайн и полный ID сессии, лимиты, счётчик компакшенов, время хода, шаблон сводки и запись контекста после компакшена. Тест: `dev/tests/harness/rqw-harness-interface/`.
- `rqw-reviewer` — приёмка: процедура `rqw-gate` с одним ревьюером по архиву и диффу (потолок `1 + 1` дельта) и вход `blindreview` (триггеры `blind review` и `high review`). Кода нет. Тест: `dev/tests/harness/rqw-reviewer/`.
- `rqw-skills` — планирование по предложениям и альтернативам `lplan` (с HTML-карточками `render.js`) и мета-скилл `rqw-skill-design` для создания, анализа, обновления и оптимизации скиллов из текущей сессии с дословными локальными гайдами `agentskills.io` и картой ленивой загрузки. Тест: `dev/tests/harness/rqw-skills/`.
- `rqw-base-tools` — тулинг файлов одним расширением: `grep`, `glob`, `read` по образцу Cursor с родным маршрутом для редких целей, свои описания `bash`, `write`, `edit` в режиме `replace`, указания для `eval`, сторож, родной многофайловый `sloppy edit`, метка целого файла; настройки тулов в `rqw-base-tools.yml`. Тест: `dev/tests/harness/rqw-base-tools/`.
- `rqw-codex-adapter` — одно расширение: делегирование как в Codex и три профиля сабагентов, `AGENTS.md` для сабагентов, Codex-поиск `web_search`, тюнинг транспорта Codex; настройки `task` в `rqw-codex-adapter.yml`. Тест: `dev/tests/harness/rqw-codex-adapter/`.
- `rqw-windows-pack` — харнес на Windows VDI: расширение VS Code `arqawa.ompcli` (вкладки OMP, комплектные программы, Update, установка харнеса по манифесту) и расшифровка родной диктовки OMP через Soniox, на Mac и на VDI. Тест: `dev/tests/harness/rqw-windows-pack/`.

Каждый README описывает свой модуль.

Не создавай образцы с пустым `index.ts`. Pi API и регистрация `pi.extensions` не приняты; названия каталогов не являются автоматической регистрацией в OMP. API хоста и стек этим устройством каталогов не выбираются.

Устанавливаемый состав задаёт [install.manifest.json](../../install.manifest.json). Единственный источник процедуры установки — [INSTALL.md](../../INSTALL.md); наличие этого README не делает каталог устанавливаемым пакетом.
