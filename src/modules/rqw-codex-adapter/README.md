# rqw-codex-adapter

RQW Codex Adapter: одно расширение OMP 19.8.14. Оно делает четыре вещи.

1. **Делегирование.** Главный сам поднимает сабагентов, когда остались два и больше независимых куска, каждый примерно от 10 своих вызовов, или читать 50 и больше файлов. Точный текст: `EDITS` в `index.js`. Слово владельца о том, кто, сколько и на какой модели, главнее. `scout` и `sonic` только по своему назначению. Прямые `agent()` и `workpool()` в `eval` блокируются, их справка вырезана из описания `eval`. Под строкой `context` стоит наша строка про `wake`: родную OMP 19.8.14 не рисует, `task/index.ts` не передаёт шаблону `asyncEnabled`.
2. **`AGENTS.md` для сабагентов.** Сабагент получает эти файлы так же, как главный агент.
3. **Поиск.** `web_search` ищет в живом интернете через бэкенд ChatGPT Codex: планировщик `gpt-6-luna`, усилие `xhigh`.
4. **Транспорт Codex.** Запросы `openai-codex-responses` с тулами получают `parallel_tool_calls: true`, `reasoning.context: all_turns`. Модель с `luna` в id получает `service_tier: priority`. Усилие не трогается, `text.verbosity: low` шлёт сам OMP.

## Файлы

- `index.js`: хуки `before_provider_request`, `tool_call`, `tool_result`, регистрация `web_search`, тексты для модели.
- `agentsmd.js`: патч рантайма. OMP грузит его первым в каждый рабочий поток сабагента, поэтому файл отдельный.
- `websearch.js`: связь с Codex и цикл поиска.
- `web-run.schema.json`: схема родного тула `web.run`, только команды, которые идут дальше.
- `agents/task.md`, `agents/sonic.md`: профили с пустой ролью, уровень `medium`; у `sonic.md` спавн запрещён. `agents/scout.md`: роль исследователя, полный отчёт. Профиль пользователя главнее встроенного.
- `rqw-codex-adapter.yml`: раздел настроек `task`.

**Настройки, где важна причина:**

- `maxRecursionDepth: 2`: одно поколение вложенных сабагентов (`главный -> прораб -> исполнители`).
- `perCallModel: "on"`: поле `model` в `task`, уровень хвостом `:level`. Кавычки нужны: голое `on` YAML читает как `true`.
- `enableEffort: false`: поля `effort` нет. Стоит явно, хотя равно умолчанию (D-243).
- `scout` и `sonic` стоят на `@task`: это список `modelRoles.task` из `rqw-runtime-config`, следующие модели идут в цепочку повторов. Ключи нужны: установщик старых ключей не удаляет, без них остались бы прежние модели.
- Родные `reviewer` и `security-reviewer` выключены.
- `capEffortAtParent: false`: усилие главной сессии не режет усилие сабагента.
- `promptCacheFanout: true`: общий кеш начала промпта, только на платном API OpenAI; со входом `openai-codex` действия нет.
- `agentIdleTtlMs: 60000`: законченный сабагент выгружается через минуту и оживает с диска, когда ему пишут.
- `completionProbe: false`: побочных запросов о готовности сабагента нет.

## Вход

`~/.omp/agent/extensions/rqw-codex-adapter/` и три профиля в `~/.omp/agent/agents/`. `rqw-codex-adapter.yml` сливается в `config.yml`. Состав: [install.manifest.json](../../../install.manifest.json).

Нужен вход `openai-codex`. Без него поиск идёт по родной цепочке `web`: нужен вход `anthropic` или `google-ai-ultra`.

## Поиск

Потолки: 4 раунда, 8 вызовов, 2 МиБ входа планировщика, 180 секунд на запрос. Потолок достигнут: возвращается добытое. Тайм-аут или ошибка планировщика после первой находки: результат с последней строкой `[incomplete]`. Находки идут с заголовками `[fetch N]`. Дальше уходят только `search_query`, `open`, `click`, `find` и `response_length`.

**Аккаунты.** Поиск берёт аккаунт сессии. Ответ 401: OMP обновляет токен, потом идёт по остальным аккаунтам. Ответ 429 выходит сразу, без смены аккаунта.

**Запасной поиск.** Нет входа `openai-codex`, все аккаунты ответили 401 или Codex ответил 429? Тот же запрос уходит родному `web_search` OMP, ответ возвращается как есть. Цепочку `web` задаёт `rqw-runtime-config`. Прочие ошибки и отмена выходят наружу.

**`omp usage`** грузит расширения до настроек, чтение `pi.pi.settings` там бросает ошибку: в таком процессе `web_search` не регистрируется.

## Костыль

`agentsmd.js` патчит `Array.prototype.filter` и ставит `preload` в рабочие потоки: OMP вырезает `AGENTS.md` у сабагента фильтром по имени, выключателя нет.

Тексты `task` и `eval`, совет после `task` и строку `wake` меняет `index.js` в готовом запросе: настройки для них у OMP нет. Сторож: `contract.json`, он же заметит, что OMP начал рисовать свою строку `wake`.

Опоры в исходниках OMP: [contract.json](../../../dev/agents/omp-upgrade/contract.json). Без опоры там, `packages/coding-agent/src`: `discovery/helpers.ts` (папка расширения), `sdk.ts` (наш тул встаёт на место встроенного), `task/discovery.ts` (профили), `task/executor.ts` (цепочка повторов), `extensibility/extensions/types.ts` (`invokeTool`), `web/search/index.ts` и `config/model-resolver.ts` (родной поиск). Там же в `packages`: `ai/src/auth-retry.ts` (`withOAuthAccess`), `catalog/src/wire/codex.ts` (`getCodexAccountId`), `catalog/src/wire/codex-version.ts` (заголовок версии клиента).

## Выключение

- всё расширение: строка `extension-module:rqw-codex-adapter` в настройке `disabledExtensions`;
- поиск целиком: `web_search.enabled: false`;
- вернуть встроенный поиск OMP: пустой файл `disabled` рядом с `index.js`;
- профили: удалить три файла из `~/.omp/agent/agents/`.

После любого шага нужна новая сессия OMP.

## Известные проблемы

Их решено пока не трогать.

- Патч `filter` широкий: чужой код с таким же текстом фильтра тоже попадёт под него. Патч привязан к OMP 19.8.14.
- Фильтр `eval` текстовый: псевдоним или код из файла его обходят.
- Правки описаний не доходят до моделей, которым тулы идут текстом в промпте.
- Команды `web.run` вне четырёх ключей молча становятся обычным поиском.
- Модели `scout` и `sonic` закреплены настройками: названная владельцем модель идёт обычным `task`.
- `all_turns` ставится и старым моделям Codex.

## Тест

`bun test dev/tests/harness/rqw-codex-adapter`.
