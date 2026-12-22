# rqw-base-tools

тулинг агента для работы с файлами.

**назначение:**
1. Обычные локальные `grep` и `glob` и `read` непустого локального текста с `offset` или `limit` работают по образцу Cursor. `glob` даёт список по маске от новых файлов к старым, до 500 путей (без `limit` 500, больший `limit` режется до 500), полный счёт и число скрытых из вывода путей; поиск от корня файловой системы запрещён, `limit` положительный. `grep` даёт совпавшие пути (`files_with_matches`) или счёт по файлам (`count`), с `head_limit` и `offset`. Многострочный поиск предупреждает об окне 4 МиБ для файла и каталога, в том числе без совпадений. В `read` `offset` — ненулевое целое: положительное от начала, отрицательное от конца; `limit` — положительное число строк. Список каталога и `read` без диапазона идут родному тулу OMP. Пустой файл даже с диапазоном получает родной ответ. Поля `rev` в родном `read` нет: вызов с `rev` получает ошибку с подсказкой `git show <rev>:<path>` через `bash`. Для редких целей `grep` и `glob` делегируют редкие цели и родные параметры через `ctx.invokeTool`.
2. Свои описания `bash`, `write` и `edit` в режиме `replace`; в режиме `sloppy` описание и ответ оставлены родными. Для `eval` добавляет JavaScript по умолчанию, чтение и поиск файлов через `read`, `grep`, `glob`, вычисления через `eval`. В описании `wait` основного агента в интерфейсе заменена строка про фоновый вотчер: сам ожидание внешнего события агент не поднимает, он заканчивает ход, говорит, чего ждём, и предлагает подождать; вотчер ставит после согласия или просьбы. Замена точная, по двум строкам: у сабагентов и в `omp -p` вторая строка другая, их текст остаётся родным. Правка действует в массивах `tools` на любой глубине, в плоской форме и форме `function`, с `_` и без. Проверку после правки они не назначают. Сторож проверяет родные схемы, описания, настройки и импорты движка.
3. Родной `sloppy edit` принимает несколько файлов через `@@:open` и несколько непересекающихся `@@:find` на исходном тексте. Ошибочные операции могут быть отклонены отдельно; ошибка чтения файла может сорвать весь вызов.
4. Метка `[whole file: N lines]` подтверждает полное чтение обычного текста без обрезки. При `?` в `path` метки нет, даже если это часть имени файла.

На родном маршруте `glob` положительный дробный `limit` округляется вниз до целого не меньше 1; предел и приписку об обрезе при большем `limit` даёт сам OMP.

Справку `help://read/sources` отдаёт родной `read` через `docTopics` обёртки.

**вход:** `index.js`, `rqw-base-tools.texts.json`, `rqw-base-tools.reference.json`, `rqw-base-tools.yml`.

**хуки:** `session_start`, `before_provider_request`, `tool_result`. Тулы: `grep`, `glob`, `read`.

**установка:** три файла в `~/.omp/agent/extensions/rqw-base-tools/`. `rqw-base-tools.yml` вливается в `config.yml`. записи в `install.manifest.json`.

**настройки:** `rqw-base-tools.yml`, 20 значений. Восемь из них сверяет сторож. `read.defaultLimit: 3000`: родной `read` режет значение до `DEFAULT_MAX_LINES = 3000` (`tools/read.ts`, `tools/streaming-output.ts`), больше не действует. `tools.intentTracing: false`: поля `i` в вызовах тулов нет. `debug.enabled: false` и `eval.py: false`: отладчика и Python в `eval` нет. `grep.contextBefore/After: 3` действует только на родной маршрут; локальный `grep` по Cursor начинает с нуля. Четыре ключа выноса ответа в файл: `tools.artifactHeadBytes`, `tools.artifactTailBytes`, `tools.artifactTailLines`, `tools.artifactMaxBytes`. Большой вывод `bash` и `eval` держит 25 КБ начала и 25 КБ конца (хвост до 5000 строк): OMP берёт окна из этих настроек, и ноль вырезает весь вывод. `find.enabled: "off"`, `astGrep.enabled: false`, `astEdit.enabled: false` (правка одна: `edit`) и `disassembler.backend: none`. `shellMinimizer.enabled: false`: OMP не сжимает вывод `bash`; его умолчание `true` молча укорачивает `git diff` и другой вывод (OMP 19.8.8 `exec/settings.ts`).

**bash:** перехвата и блокировок нет (`bashInterceptor.enabled` по умолчанию `false`, OMP 19.8.8 `exec/settings.ts`). описание `bash` даёт мягкое правило по образцу Cursor: есть тул, предпочти его команде оболочки.

**лог ошибок:** модуль не роняет ход на своей ошибке, но след оставляет: пойманная ошибка пишется в лог OMP (`~/.omp/logs/omp.<дата>.<pid>.log`, уровень `warn`) штатным `pi.logger`. сообщения `rqw-base-tools: ...`: `settings read`, `engine check`, `native tool import`, `whole file count`. поиск: `rg 'rqw-' ~/.omp/logs`.

**выключение:** `extension-module:rqw-base-tools` в `disabledExtensions`. настройки файла убрать из конфига руками.

**тест:** `bun test dev/tests/harness/rqw-base-tools`.

**костыль и границы:** OMP 19.8.8: `packages/agent/src/agent-loop.ts` и `packages/coding-agent/src/extensibility/extensions/runner.ts` дают `ctx.toolContext.toolCall.earlierSettled`; локальные ветки ждут завершения предшествующих вызовов с `effect !== "read"` до проверки пути (`localStat`): `read` с диапазоном, `grep` без `case`/`skip` с путём не вида `scheme://` и не бинарного расширения, `glob` с шаблоном вне родного адреса и без `path` ждут до выбора маршрута, в том числе когда потом уходят в родной тул; чисто родные вызовы (`read` без диапазона, `grep` с `case`/`skip`, `scheme://` или бинарным путём, `glob` с `path`, без шаблона или с родным шаблоном) делегируются без ожидания: родной тул сам ждёт (`tools/read.ts`, `tools/grep.ts`, `tools/glob.ts`), а `ctx.invokeTool` передаёт ему контекст вызова (`extensions/runner.ts`). Локальный поиск пользуется `@oh-my-pi/pi-natives`. Классы `ReadTool`, `GrepTool`, `GlobTool` берутся из публичного `pi.pi` (`src/index.ts`, `tools/index.ts`); импорты движка и `stripOutputNotice` (`tools/output-meta-format`) — обход; сторож проверяет схемы и экспорты.

**после обновления OMP:** переснять эталон с живого запроса и схемы родных классов. проверить числа в текстах.

**правка текста:** изменить JSON и открыть новую сессию.
