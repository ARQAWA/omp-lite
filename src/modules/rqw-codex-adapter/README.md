# rqw-codex-adapter

RQW Codex Adapter: одно расширение OMP 19.8.8. Оно делает четыре вещи.

1. **Делегирование.** Главный сам поднимает сабагентов, когда остались два и больше независимых куска, каждый примерно от 10 своих вызовов, или читать 50 и больше файлов. Две кодовые базы для чтения тоже независимые куски: строка `Broad reading` в `rqw-system-core-main.md`. Один кусок оставляет себе. Поиск одной причины, общее для кусков, решения и проверку делает сам. Слово владельца о том, кто, сколько и на какой модели, главнее. Проверки и советы других моделей только по его слову. Все виды берут один список моделей: `modelRoles.task` из `rqw-runtime-config`. `scout` и `sonic` только по своему назначению. Прямые `agent()` и `workpool()` в `eval` блокируются. В `task` фраза OMP `Tasks NEVER run full builds or whole test suites mid-flight; ...` заменена нашей: `Every task MUST skip build/lint/tests/formatters mid-flight.` Есть в схеме `task` поле `wake`? Под строкой `context` стоит наша: по умолчанию `"all"`, `"each"` только когда один итог нужен раньше. Родные строки про `wake` OMP 19.8.8 не рисует: `prompts/tools/task.md` ждёт `asyncEnabled`, `task/index.ts` его не передаёт.
2. **`AGENTS.md` для сабагентов.** Сабагент получает эти файлы так же, как главный агент.
3. **Поиск.** `web_search` ищет в живом интернете через бэкенд ChatGPT Codex: планировщик `gpt-6-luna`, усилие `xhigh`. ChatGPT недоступен: тот же запрос идёт родному `web_search` OMP.
4. **Транспорт Codex.** Запросы `openai-codex-responses` с тулами получают `parallel_tool_calls: true`, `reasoning.context: all_turns`. `text.verbosity: low` шлёт сам OMP: настройка `textVerbosity`, по умолчанию `low`. Модель с `luna` в id получает `service_tier: priority`. Усилие не трогается.

Из описания `eval` убраны фраза про отдельные ядра сабагентов и строка со ссылкой `help://eval/agents`, остальные справки сохранены. Строки про `workpool()` и `wait` OMP 19.8.8 кладёт в описание только при `eagerDelegation`, а ни одно правило каталога его не включает: эти строки не режутся.

## Файлы

- `index.js`: хуки `before_provider_request`, `tool_call`, `tool_result`, регистрация `web_search`, тексты для модели.
- `agentsmd.js`: патч рантайма. OMP грузит его первым в каждый рабочий поток сабагента, поэтому файл отдельный.
- `websearch.js`: связь с Codex и цикл поиска.
- `web-run.schema.json`: схема родного тула `web.run`.
- `agents/task.md`, `agents/sonic.md`: профили с пустой ролью, уровень `medium`; у `sonic.md` спавн запрещён (`spawns: false`). `agents/scout.md`: роль исследователя, полный отчёт.
- `rqw-codex-adapter.yml`: раздел настроек `task`. `maxRecursionDepth: 2` разрешает одно поколение вложенных сабагентов (`главный -> прораб -> исполнители`). `perCallModel: "on"` включает поле `model` в `task`, уровень идёт хвостом `:level`. `enableEffort: false` задан явно: поля `effort` в `task` нет (D-243: совпадает с умолчанием OMP 19.8.8, но не зависит от него). Кавычки нужны: голое `on` YAML читает как `true`. `scout` и `sonic` стоят на `@task`: это `modelRoles.task` из `rqw-runtime-config`, уровень записан в самом списке. Ключи нужны: установщик старых ключей не удаляет, и без них на установленном компьютере остались бы прежние модели. Это штатный список через запятую (`config/model-resolver.ts`, `normalizeModelPatternList`): следующие модели OMP ставит в цепочку повторов сабагента (`task/executor.ts`, `installSubagentRetryFallbackChain`). Родные `reviewer` и `security-reviewer` выключены.
  `capEffortAtParent: false`: усилие главной сессии не режет усилие сабагента. `promptCacheFanout: true`: сабагенты, запущенные вместе, делят начало кеша промпта только на платном API OpenAI (`openai-responses`); со входом `openai-codex` действия нет.
  `agentIdleTtlMs: 60000`: законченный сабагент выгружается из памяти через минуту и оживает с диска, когда ему пишут.
  `completionProbe: false`: побочных запросов об оценке готовности сабагента нет.

## Вход

`~/.omp/agent/extensions/rqw-codex-adapter/` и три профиля в `~/.omp/agent/agents/`. `rqw-codex-adapter.yml` сливается в `config.yml`. Состав: [install.manifest.json](../../../install.manifest.json).

Нужно от окружения: вход `openai-codex` для своего поиска. Без него поиск идёт по родной цепочке `web`: нужен вход `anthropic` или `google-ai-ultra`.

## Механика OMP 19.8.8

Каталог исходников: `packages/coding-agent/src`.

- `discovery/helpers.ts`, `discoverExtensionModulePaths`: папка `extensions/<имя>/` с `index.js` это одно расширение.
- `extensibility/extensions/runner.ts`, `emitBeforeProviderRequest`: ответ хука становится запросом.
- `sdk.ts`: тул расширения с именем встроенного встаёт на его место.
- `system-prompt.ts`, `withoutAgentsMd` и `task/executor.ts`, `excludeAgentsMd: true`: OMP вырезает `AGENTS.md` у сабагента фильтром по имени, выключателя нет. Поэтому `agentsmd.js` это костыль: патч `Array.prototype.filter` и `preload` в рабочие потоки.
- `task/discovery.ts`: профиль пользователя главнее встроенного.
- `packages/ai/src/auth-retry.ts`, `withOAuthAccess`: поиск берёт аккаунт сессии. Ответ 401: OMP обновляет токен, потом идёт по остальным аккаунтам. Ошибка выходит, когда аккаунты кончились. Ответ 429 выходит сразу, без смены аккаунта.
- `extensibility/extensions/types.ts`, `invokeTool`: наш `web_search` зовёт родной тул того же имени. `web/search/index.ts`, `executeSearch`, и `config/model-resolver.ts`, `resolveRoleChain`: родной поиск идёт по `modelRoles.web`, потом по `retry.fallbackChains.web`, модели без входа выпадают.
- `packages/catalog/src/wire/codex-version.ts`, `getCodexClientVersion`: заголовок версии клиента в обоих запросах поиска.
- `tools/settings.ts`, `web_search.enabled`: при `false` наш тул не регистрируется.

## Поиск

Потолки: 4 раунда, 8 вызовов, 2 МиБ входа планировщика, 180 секунд на запрос. Потолок достигнут: возвращается добытое. Тайм-аут или ошибка планировщика после первой находки: результат с последней строкой `[incomplete]`. Находки идут с заголовками `[fetch N]`. Из команд `web.run` дальше уходят только `search_query`, `open`, `click`, `find` и `response_length`.

**Запасной поиск.** Нет входа `openai-codex`, все аккаунты ответили 401 или Codex ответил 429 (лимит)? Тот же запрос уходит родному `web_search` OMP, ответ возвращается как есть. Цепочку `web` задаёт `rqw-runtime-config`. Прочие ошибки и отмена как раньше.

## Запуск `omp usage`

`omp usage` грузит расширения до настроек: чтение `pi.pi.settings` там бросает ошибку. Адаптер в таком процессе не регистрирует `web_search` и грузится без ошибки.

## Выключение

- всё расширение: строка `extension-module:rqw-codex-adapter` в настройке `disabledExtensions`;
- поиск целиком: `web_search.enabled: false`;
- вернуть встроенный поиск OMP: пустой файл `disabled` рядом с `index.js`;
- профили: удалить три файла из `~/.omp/agent/agents/`.

После любого шага нужна новая сессия OMP.

## Известные проблемы

Их решено пока не трогать.

- Патч `filter` широкий: чужой код с таким же текстом фильтра тоже попадёт под него. Патч привязан к OMP 19.8.8.
- Фильтр `eval` текстовый: псевдоним или код из файла его обходят.
- Правки описаний не доходят до моделей, которым тулы идут текстом в промпте.
- Команды `web.run` вне четырёх ключей молча становятся обычным поиском.
- Модели `scout` и `sonic` закреплены настройками: названная владельцем модель идёт обычным `task`.
- `all_turns` ставится и старым моделям Codex.

## Тест

`bun test dev/tests/harness/rqw-codex-adapter`. Транспорт тестом не покрыт: так решено.
