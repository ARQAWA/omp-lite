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
- `rqw-harness-interface` — пикер модели и усилия, статуслайн, полный ID сессии и подсказки слов, лимиты, счётчик компакшенов, время хода, шаблон сводки, запись контекста после компакшена и чтец длинной сессии, режим `/team`. Тест: `dev/tests/harness/rqw-harness-interface/`.
- [`rqw-skills`](rqw-skills/README.md) — планирование `lplan`, объяснение процессов `inline-procedure`, проверка готовой работы другими моделями `tribunal`, их совет до работы `council`, разведка сайта `web-discovery`, разработка скиллов `rqw-skill-design`, манифесты владельца `dev-manifest` и `test-principles` и команда `/continue`: скрытый скилл `continue` и чтец `omp-lite-left`. Тесты: `dev/tests/harness/rqw-skills/`.
- `rqw-base-tools` — тулинг файлов одним расширением: `grep`, `glob`, `read` по образцу Cursor с родным маршрутом для редких целей, свои описания `bash` и `write`, указания для `eval` и `task` (самостоятельное делегирование, запрет `agent()` в `eval`), сторож версии OMP, родной многофайловый `sloppy edit`, метка целого файла; настройки тулов в `rqw-base-tools.yml`. Тест: `dev/tests/harness/rqw-base-tools/`.
- `rqw-codex-adapter` — одно расширение: три профиля сабагентов, `AGENTS.md` для сабагентов, Codex-поиск `web_search`, тюнинг транспорта Codex; настройки `task` в `rqw-codex-adapter.yml`. Тест: `dev/tests/harness/rqw-codex-adapter/`.
- `rqw-windows-pack` — харнес на Windows VDI: расширение VS Code `arqawa.ompcli` (вкладки OMP, комплектные программы, Update, установка харнеса по манифесту) и расшифровка родной диктовки OMP через Soniox, на Mac и на VDI. Тест: `dev/tests/harness/rqw-windows-pack/`.
- [`rqw-speech`](rqw-speech/README.md) — клавиша Shift+Option+3 читает последний ответ вслух по-русски голосом Silero, только на Mac. Тест: `dev/tests/harness/rqw-speech/`.

Каждый README описывает свой модуль.

Устанавливаемый состав задаёт [install.manifest.json](../../install.manifest.json). Единственный источник процедуры установки — [INSTALL.md](../../INSTALL.md); наличие этого README не делает каталог устанавливаемым пакетом.
