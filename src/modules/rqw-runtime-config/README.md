# rqw-runtime-config

RQW Runtime Config: общие настройки и список моделей OMP 19.8.8.

**Назначение:**
1. общие настройки харнеса: провайдеры, модели, роли, тулы, интерфейс, служебное.
2. единый список выбора и порог сжатия по окну модели: `f400000` от 500 000 токенов, меньше 500 000 порога от харнеса нет. Порог получают модели четырёх провайдеров со входом, и вне списка выбора.

**Правило:** один ключ лежит в одном месте. Здесь только настройки, которые не принадлежат ни одному плагину. Свои настройки несут `rqw-base-tools`, `rqw-harness-interface`, `rqw-codex-adapter`. Итоговый конфиг это сумма их файлов.

**Вход:** `index.js` и `config.yml` из [манифеста](../../../install.manifest.json).

**Подогрев:** `providers.cacheWarmingStrategy: keepalive` не запускает сжатие ради сохранения кэша при долгом вызове тула. Когда подогрев перестаёт окупаться, кэш может истечь. `providers.cacheWarming` не задан: штатный `idle` допускает подогрев и в простое. Обычные пороги сжатия не меняются.

**Сжатие:** `compaction.idleEnabled: false` (холодная авточистка после паузы выключена), `compaction.reserveTokens: 32768` (поднимает лимит `turn-prefix` в `soft` до 16 384 и Anthropic `remote` до 16 384 без смещения порогов `f400000` и 272k), `compaction.summaryMaxTokens: 32768` (потолок основной сводки `soft`, нужен моделям с общим бюджетом thinking + output). `compaction.methodOrder`: `remote`, `soft`, `shake`, `handoff`, `snapcompact`. Claude и Codex сжимает сервер провайдера; у OpenCode Go серверного сжатия нет, идёт `soft`. Запись `compaction.modelThresholds` для `anthropic/claude-haiku-5-5` со значением `f400000` открывает Haiku 5.5 окно 1 000 000: фиксированная точка не ниже стандартного окна 100 000 включает расширенное окно. Ввод выше 100 000 токенов у Haiku идёт по дорогому тарифу. Дальше Haiku получает общий порог `f400000` как модель с окном от 500 000.

**Руление на лету:** `providers.openaiLiveSteering: true`. Сообщение, набранное во время ответа модели GPT-6, уходит в этот же ответ по WebSocket Codex, а не ждёт границы тула. Работает только на `openai-codex` и только пока соединение идёт по WebSocket (`providers.openaiWebsockets`, по умолчанию `auto`).

**Экран:** `display.smoothStreaming: false` показывает текст и аргументы тулов по мере получения, без искусственной печати. Сам стриминг и остальные анимации не выключены. `display.collapseCompacted: true` прячет чат до компакшена за сводкой. `tui.autoGraph: "off"`: графиков под таблицами и запросов судье нет. `display.toolActivity: concise`: вызовы тулов идут одной строкой (время, статус, тул, цель), без аргументов и вывода.

**Окна omp и работа агентов:** `task.crossInstance: false` (агенты разных окон omp не читают и не будят друг друга), `task.maxRuntimeMs: 0` (явное отсутствие жёсткого срока у сабагентов), `task.softRequestBudget: 0` (бюджета запросов у сабагентов нет, в том числе у `scout` и `sonic`), `wait.idleTimeout: 15m` (период снимков `wait` без прерывания работы), `computer.enabled: true` (включает prelude `computer` при активном `eval`).

**Поиск:** цепочка родного `web_search`: `modelRoles.web: openai-codex/gpt-6-luna`, затем `retry.fallbackChains.web`: `anthropic/claude-sonnet-5-6`, `google-ai-ultra/gemini-4-neon`. Модели без входа выпадают. В неё уходит `rqw-codex-adapter`, когда ChatGPT недоступен. OpenCode Go не вошёл: в `omp q` он отвечает 400 `MissingSessionID`, в сессии не проверен.

**Список задач:** `todo.remindersMax: 0`: OMP не пишет агенту «You stopped with N incomplete todo item(s)», когда тот закончил ход или ждёт ответа владельца. Подсказки посреди хода и тул `todo` остаются.

**Сбросы лимитов:** `autoRedeem5h` и `autoRedeemWeekly` у `claudeResets` и `codexResets`, а также `claudeResets.autoRedeemFable` стоят `"no"`: сохранённые сбросы не тратятся.

**Секреты:** `secrets.enabled: "off"`: скрытие вставленных секретов, `@s:` и блок `<redacted-content>` в промпте выключены.

**Диктовка:** `stt.enabled: true` и `modelRoles.dictation: soniox/stt-async-v6`: запись, значок и вставку текста ведёт родная диктовка OMP, расшифровку делает расширение `pi-voice-stt` из `rqw-windows-pack`. Клавишу `app.stt.toggle: alt+w` задаёт `keybindings.yml` того же модуля; `stt.submitTrigger` не задан, действует `never`.

**Модели:** `anthropic`, `google-ai-ultra`, `openai-codex`, `opencode-go`. Остальные провайдеры закрыты в `disabledProviders`. Фильтр каталога задаёт `enabledModels` и `modelRoles.perCall` в сессии. Для OpenCode Go пропускается только точное имя из `enabledModels` установочного фрагмента: `opencode-go/deepseek-v4.1-flash`. Для остальных действует `blocked-models.json`: в нём старые модели, Sonnet 5.5, Opus 5.5, Astra 6.2, Gemini Hydrogen и Flash-Lite 3.5. Haiku и Luna есть в пикере, но в `task.perCallModelAllow` не попадают.

**Судья:** `modelRoles.judge: opencode-go/gemini-decision-2, opencode-go/jev-1.13-free`: берётся первая доступная.

**Тайм-аут потока:** `providers.streamIdleTimeoutSeconds: 3600` для всех моделей: долгое молчаливое размышление не рвётся раньше часа.

**Хуки:** `session_start` собирает списки из `registry.getAvailableForProviders` (только провайдеры со входом) и подписывается на три источника: `registry.subscribeMirror` (каталог), `scope.onLayersChange` (ограничения `perCall`), `registry.authStorage.credentials.onGeneration` (`/login` и `/logout`: каталог тогда не меняется, зеркало молчит). Слушатель `onGeneration` OMP вызывает синхронно сразу после записи учётных данных, поэтому список пересобирается до того, как OMP обновит выбор модели. `session_shutdown` снимает все три подписки.

**Старт:** `modelRoles.default: anthropic/claude-sonnet-5-6:xhigh`: новая сессия идёт на Sonnet 5.6 с усилием `xhigh`. Sonnet 5.6 стоит первой и в `enabledModels`. До загрузки фильтра используются стартовые шаблоны, но Go уже ограничен одним именем. Расширение не меняет `modelRoles.default` и `web`. Сабагентам `modelRoles.task`: Sonnet 5.6 `high`, запас Terra 6.1 `xhigh`, Helium `high`, DeepSeek V4.1 Flash `high`; модель без входа пропускается.

**Установка:** по [INSTALL.md](../../../INSTALL.md). Секретов нет.

**Выключение:** отключить `extension-module:rqw-runtime-config`.

**Тест:** `bun test dev/tests/harness/rqw-runtime-config`. Правило одного места проверяет `bun test dev/tests/install`.

**Границы:**
- **Обвязка Claude Code выключена:** в `disabledProviders` стоят `claude` (`.claude/` проекта и `~/.claude/`: `CLAUDE.md`, скиллы, команды, хуки, тулы, расширения, `settings.json`, `SYSTEM.md`, MCP), `claude-md` (`CLAUDE.md` в проекте и выше) и `claude-plugins` (плагины Claude Code и их сабагенты). Модели Claude и вход в подписку Anthropic работают. Не выключаются штатно: разовое чтение `~/.claude/history.jsonl` демоном подсказок композера при пустой базе, импорт `--from-claude`, `omp claude-trace`.
- Фильтр действует в обычных списках выбора сессии и `perCall`. Отдельный каталог `omp models` и явный выбор через `--model`, `--models` или `/switch <имя>` не ограничены этим фильтром.
- Новый провайдер надо добавить в список явно. Закрыты последние новые: `sarvam`, `stencil`, `subq`.
- Остальные окна сжимаются по правилам OMP.

**Механика OMP 19.8.8**, каталог `packages/coding-agent/src`: `config/compaction-threshold.ts` (формы порога, точное имя главнее шаблона), `session/context-settings.ts` (`compaction.methodOrder`, `compaction.modelThresholds`), `config/model-registry.ts` (`compactionPointReaches`: точка сжатия не ниже стандартного окна открывает расширенное), `config/model-settings.ts` (`modelRoles`, `enabledModels`, `disabledProviders`), `config/model-resolver.ts` (`normalizeModelPatternList`, `resolveModelRoleValue`: роль это список через запятую, берётся первая доступная модель), `task/model-approval.ts` (список моделей в описании тула `task` строится из `perCall`), `task/settings.ts` (`task.maxRuntimeMs`, `task.softRequestBudget`), `task/executor.ts` (`resolveSoftRequestBudget`: 0 выключает бюджет), `session/settings.ts` (подогрев, `retry.fallbackChains`, `claudeResets.autoRedeemFable`), `session/cache-warmer.ts` (подогрев и стратегия), `tools/settings.ts` (`tools.approvalMode`, `dev.autoqaConsent`, `computer.enabled`, `wait.idleTimeout`), `secrets/settings.ts` (`secrets.enabled`), `modes/controllers/event-controller.ts` (плавное появление текста и аргументов).

Обновление каталога и входа: `config/model-registry.ts` (`getAvailableForProviders`, `subscribeMirror`, поле `authStorage`); в `packages/ai/src`: `auth-storage.ts` (`credentials`), `auth/pool.ts` (`onGeneration`, `bump` после записи учётных данных), `auth/types.ts` (`CredentialsApi.onGeneration`). Слои настроек: `config/settings.ts` (`mirrorState`: глобальный конфиг на Mac, `PI_CONFIG_FILES` на VDI). Выбор в сессии: `session/model-controls.ts` (`getAvailableModels`). Отдельный каталог: `cli/models-cli.ts`.
