# rqw-runtime-config

RQW Runtime Config: общие настройки и список моделей OMP 19.9.2.

**Назначение:**
1. общие настройки харнеса: провайдеры, модели, роли, тулы, интерфейс, служебное.
2. единый список выбора и порог сжатия по окну модели: `f400000` от 500 000 токенов, меньше 500 000 порога от харнеса нет. Порог получают модели четырёх провайдеров со входом, и вне списка выбора. Остальные окна сжимаются по правилам OMP.

**Правило:** один ключ лежит в одном месте. Здесь только настройки, которые не принадлежат ни одному плагину. Свои настройки несут `rqw-base-tools`, `rqw-harness-interface`, `rqw-codex-adapter`. Итоговый конфиг это сумма их файлов.

**Вход:** `index.js` и `config.yml` из [манифеста](../../../install.manifest.json).

**Модели:**
- Открыты `anthropic`, `google-ai-ultra`, `openai-codex`, `opencode-go`. Остальные закрыты в `disabledProviders`, новый провайдер надо добавить туда явно.
- Список выбора и `perCall` собирает `index.js` в сессии. Из OpenCode Go проходит только точное имя из `enabledModels` файла `config.yml`, у остальных действует запрет `blocked-models.json`. До загрузки фильтра действуют стартовые шаблоны `enabledModels`.
- Haiku и Luna есть в пикере, но в `task.perCallModelAllow` не попадают.
- Роль это список через запятую: берётся первая доступная модель, без входа выпадает. Расширение не меняет `modelRoles.default` и `web`.
- `modelRoles.web` и `retry.fallbackChains.web`: цепочка родного `web_search`. В неё уходит `rqw-codex-adapter`, когда ChatGPT недоступен. OpenCode Go не вошёл: в `omp q` он отвечает 400 `MissingSessionID`, в сессии не проверен.
- `modelRoles.dictation`: запись, значок и вставку ведёт родная диктовка OMP, расшифровку `pi-voice-stt` из `rqw-windows-pack`, там же клавиша `alt+w`. `stt.submitTrigger` не задан, действует `never`.

**Настройки `config.yml`, где важна причина:**
- `images.questionRouting: active` и `images.describeForTextModels: false`: вопросы остаются выбранной модели. Для картинок нужна модель со зрением, автоописания другой моделью нет.
- `media.enabled: false`: картинки, речь и видео платные и только по слову владельца. `@media` и пункт `Media generation` в списке включают их на одну сессию, конфиг не меняется.
- Отправки авторам OMP и на заданный адрес закрыты явно, даже где так по умолчанию ([концепт](../../../dev/CONCEPT.md), пункт 12): `dev.autoqa`, пустой `dev.autoqaPush.endpoint` (не уходит и ручной `omp grievances push`), `dev.perfSampling`, `telemetry.otlpExportEnabled`, `marketplace.autoUpdate`, `spotlight.experiment.enabled`, `collab.autoStart`, `memory.backend`, `images.urls.enabled`, `browser.webkit` (браузер берёт Chrome от Google, а не движок с сервера авторов).
- `share.serverUrl`, `collab.relayUrl`, `stream.serverUrl` ведут на заглушку, мёртвый порт `127.0.0.1:9`: `/share` и `omp share`, `/collab`, `omp stream` и `omp clip` на серверы авторов OMP не шлют. Команда кончается ошибкой соединения, `omp stream` переподключается к мёртвому порту, пока его не закроют. Пустая строка не годится: `/share` тогда берёт заводской адрес.
- `features.yieldToAsk` и `modelRoles.smol` не заданы: окно с вопросом на заводском `auto`, на пробу. Судья из роли `judge` решает, ждёт ли ответ слова владельца, форму собирает заводская роль `smol`.
- `providers.openai-codex.daybreak: false`: обычный чат не запрашивает участие в Daybreak Blue. Специальные модели не меняли.
- `magicKeywords`: выключены `workflow` (слово `workflowz`), `orchestrate`, `jevify`. Включены `ultrathink` и `chillax`. Прямые поручения остаются.
- `providers.cacheWarmingStrategy: keepalive`: нет сжатия ради кэша при долгом вызове тула. Когда подогрев перестаёт окупаться, кэш может истечь. `providers.cacheWarming` не задан: штатный `idle` греет и в простое. Обычные пороги сжатия не меняются.
- `providers.openaiLiveSteering: true`: сообщение во время ответа GPT-6 уходит в этот же ответ. Только `openai-codex` и только по WebSocket (`providers.openaiWebsockets`, по умолчанию `auto`).
- `providers.streamIdleTimeoutSeconds: -1`: срок молчания родной: 15 минут, у GPT через WebSocket 5. Стоит явно: без строки на Mac осталось бы прежнее число.
- `compaction.idleEnabled: false`: холодная авточистка после паузы выключена.
- `compaction.reserveTokens: 32768`: поднимает лимит `turn-prefix` в `soft` и Anthropic `remote` до 16 384, пороги `f400000` и 272k не сдвигает.
- `compaction.summaryMaxTokens: 32768`: потолок сводки `soft`, нужен моделям с общим бюджетом thinking и output.
- `compaction.methodOrder`: Claude и Codex сжимает сервер, у OpenCode Go идёт `soft`.
- `compaction.modelThresholds` для Haiku 5.5: точка не ниже стандартного окна 100 000 открывает окно 1 000 000. Ввод выше 100 000 токенов идёт по дорогому тарифу.
- `display.smoothStreaming: false`: текст и аргументы без искусственной печати. `display.collapseCompacted: true` прячет чат до компакшена за сводкой. `display.toolActivity: concise`: вызов одной строкой, без аргументов и вывода. `tui.autoGraph: "off"`: графиков и запросов судье нет.
- `task.crossInstance: false`: агенты разных окон omp не читают и не будят друг друга. `task.maxRuntimeMs: 0` и `task.softRequestBudget: 0`: срока и бюджета запросов у сабагентов нет, в том числе у `scout` и `sonic`.
- `wait.idleTimeout: 15m`: период снимков `wait`, работу не прерывает. `computer.enabled: true`: prelude `computer` при активном `eval`.
- `todo.remindersMax: 0`: толчка про незаконченные пункты в конце хода нет. Подсказки посреди хода и тул `todo` остаются.
- `claudeResets` и `codexResets` стоят `"no"`: сохранённые сбросы лимитов не тратятся.
- `secrets.enabled: "off"`: скрытие вставленных секретов, `@s:` и блок `<redacted-content>` выключены.
- `ttsr.builtinRules: false`: OMP не подсовывает агенту свои правила стиля Go, Rust и TypeScript. Правила из `rules/` действуют.
- `claude`, `claude-md`, `claude-plugins` в `disabledProviders`: обвязка Claude Code выключена (`.claude/`, `~/.claude/`, `CLAUDE.md`, плагины). Модели Claude и вход в подписку Anthropic работают.

**Хуки:** `session_start` собирает списки только из провайдеров со входом и подписывается на три источника: каталог (`subscribeMirror`), ограничения `perCall` (`onLayersChange`), `/login` и `/logout` (`onGeneration`: каталог тогда не меняется, зеркало молчит). `session_shutdown` снимает все три подписки и возвращает прежнее ограничение `perCall`, иначе после `/reload` новый экземпляр принял бы наш список за ограничение сессии.

**Костыль:** список и пороги идут через внутренние импорты OMP (`config/model-settings`, `session/context-settings`, `task/settings`): штатные настройки не умеют ни исключений из списка, ни порога по окну. Сторож: `contract.json`.

**Установка:** по [INSTALL.md](../../../INSTALL.md). Секретов нет.

**Выключение:** отключить `extension-module:rqw-runtime-config`.

**Тест:** `bun test dev/tests/harness/rqw-runtime-config`.

**Границы:**
- Настройкой не закрыты: запрос `catalog.stencil.so` (его закрывают строки в `/etc/hosts` при установке) и `app: "webkit"` по прямой просьбе. Заглушка не закрывает: адрес, названный в самой команде (`/collab <адрес>`, `--server` у `omp stream` и `omp clip`), `/join` и `omp join` по чужой ссылке (ссылка без адреса ведёт на `my.omp.sh`), настройки проекта и `--config`, которые сильнее общих, и обновление токена на `auth.stencil.so` перед `omp stream` и `omp clip`, если выполнен вход в Stencil. `omp share --gist` кладёт зашифрованный слепок в секретный gist на GitHub. npm, GitHub, зеркала Reddit и PyPI, Chrome и читалка Jina оставлены по слову владельца.
- Обвязка Claude Code штатно выключается не вся: остаются разовое чтение `~/.claude/history.jsonl` демоном подсказок композера при пустой базе, импорт `--from-claude`, `omp claude-trace`.
- Фильтр действует в обычных списках выбора сессии и `perCall`. Каталог `omp models` и явный выбор через `--model`, `--models` или `/switch <имя>` им не ограничены.

Опоры в исходниках OMP: [contract.json](../../../dev/agents/omp-upgrade/contract.json). Без опоры там, `packages/coding-agent/src`: `config/compaction-threshold.ts` (формы порога, точное имя главнее шаблона), `config/model-registry.ts` (`compactionPointReaches`: окно Haiku), `config/model-resolver.ts` (роль списком), `task/model-approval.ts` (модели в описании `task` из `perCall`), `task/executor.ts` (`resolveSoftRequestBudget`), `session/context-settings.ts`, `session/settings.ts` и `session/cache-warmer.ts` (сжатие и подогрев), `session/model-controls.ts` (выбор в сессии), `cli/models-cli.ts` (отдельный каталог). Глобальный слой конфига: файл на Mac, `PI_CONFIG_FILES` на VDI.
