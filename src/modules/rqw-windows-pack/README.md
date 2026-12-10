# rqw-windows-pack

RQW Windows Pack переносит харнес на Windows VDI без прав администратора. Для OMP 19.4.11.

1. **OMP во вкладке VS Code.** Расширение `arqawa.ompcli` несёт `omp.exe` и ставит харнес само.
2. **Диктовка.** Родная диктовка OMP с расшифровкой Soniox: `alt+w` начинает запись, второй `alt+w` ставит текст в поле ввода. Работает на Mac и на VDI.

**До правки запуска прочти [dev/VDI.md](../../../dev/VDI.md): правило запуска и факты о VDI.**

## Файлы

- `vscode/index.js`: весь код расширения VS Code. `vscode/package.json`: три команды и две клавиши.
- `vscode/runtime.json`: закреплённые программы и модель, с размером и SHA-256. Единственное место пинов.
- `vscode/messages.json`: все видимые тексты, английский.
- `voice/index.js`: переходник на Soniox: регистрирует провайдера `soniox` и отвечает на запрос расшифровки OMP.
- `voice/stt.windows.json`: настройки Soniox и текст ошибки о ключе. `voice/keybindings.yml`: клавиша `alt+w`.

В рантайме мест два. `vscode/` это расширение VS Code. `voice/` это расширение OMP в `~/.omp/agent/extensions/pi-voice-stt/`. На VDI второе место заполняет первое: ставится только расширение VS Code.

## Команды и клавиши

Категория `OMP CLI`: `New Tab` (вкладка `OMP N`), `New Terminal Tab` (Git Bash с `omp` в `PATH`, вкладка `OMP terminal N`), `Update`. Вход в провайдеров: обычный `/login`.

Перед командой расширение проверяет Windows x64, Git Bash `C:\Program Files\Git\bin\bash.exe`, `node-pty` внутри VS Code и профиль OMP по умолчанию. Оно ничего из этого не ставит, только называет причину. Активация только регистрирует команды.

Во вкладке расширения Shift+Enter уходит как `ESC[13;2u` (перенос строки), Ctrl+Enter как `ESC[13;5u` (сообщение в очередь). В чужих терминалах клавиши не перехватываются.

## Цепочка запуска

Программу из поставки расширение запускает только так:

```text
node-pty из VS Code
  -> powershell.exe -NoLogo -NoProfile -Command "& 'C:\Program Files\Git\bin\bash.exe' --login -i -c '<команда>'"
     -> Git Bash
        -> программа
```

Каждый аргумент команды стоит в одинарных кавычках, в путях прямые слеши, двойных кавычек нет, секреты идут только через окружение. Так идёт `omp.exe`. Прямой запуск программы из extension host VDI запрещает (`spawn EPERM`). Сам extension host запускает одну программу: `curl.exe` из `System32`.

## Программы и сеть

В VSIX лежат `runtime/omp.exe` и `runtime/llama/`. Сервер llama.cpp расширение не запускает. Скачивается только модель эмбеддингов, это данные: `globalStorage/model/`, проверка размера и SHA-256 при каждой вкладке. Её никто не читает; модель не скачалась: вкладка открывается, VS Code пишет `OMP CLI could not download <имя>: <причина>`.

Прокси берётся из `http.proxy`; настройка пуста: из окружения VS Code (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`). С прокси всё идёт через `curl.exe` с тремя повторами загрузки, без прокси через `fetch`. `http.proxyStrictSSL: false` добавляет `--insecure` и ставит вкладке `NODE_TLS_REJECT_UNAUTHORIZED=0`; без этой настройки проверка TLS не выключается. Пароль прокси идёт только через окружение.

## Установка харнеса

Харнес ставится при открытии вкладки и командой `Update`, внутри extension host, без программ. Состав задаёт [install.manifest.json](../../../install.manifest.json): `files` копируются в `~/.omp/agent`, пути `remove` удаляются. Абсолютные пути, `..` и ссылки отклоняются. Изменяемый файл сначала уходит в `agentDir/.ompcli-backups/` с журналом; ошибка возвращает прежнее состояние, прерванную установку откатывает следующая.

`config.yml` расширение не читает и не пишет. Фрагменты `config` манифеста идут в OMP слоями через `PI_CONFIG_FILES`: прежние слои владельца, фрагменты по порядку манифеста, слой расширения `globalStorage/memory.yml` с одной настройкой `memory.backend: off`. Памяти на VDI нет. Поздний слой перекрывает ранний, все слои перекрывают `config.yml`.

Перед первой командой окна расширение чистит `globalStorage`. Остаются `model/`, `payload/<версия расширения>/`, `shell-<pid>.sh` живых окон, `memory.yml`, `stt.json`, файл ключа диктовки. Остальное удаляется.

## Update

`Update` берёт `main` из `ARQAWA/omp-lite`, распаковывает названные манифестом файлы в `globalStorage/payload/<версия>/<sha>/` и ставит их тем же установщиком. Указатель `current.json` пишется в одной транзакции с файлами. После успеха прочие ревизии удаляются. Ревизию, которая уже лежит на диске, `Update` ставит заново: потерянный файл возвращается.

- Открыты вкладки OMP: `Close OMP CLI tabs before updating.`
- В `main` другой `runtime.json`, то есть сменились программы: `OMP CLI bootstrap changed. Update OMP CLI in Marketplace.` Ничего не ставится.
- В `main` другой код расширения: харнес ставится, VS Code пишет `A newer OMP CLI is in Marketplace.`
- Блок `__metadata`, который VS Code дописывает в `package.json`, изменением не считается.

**`Update` и обновление расширения делаются при одном открытом окне VS Code без вкладок OMP.** Защиты между окнами нет.

## Диктовка

Диктовку ведёт родная диктовка OMP: запись микрофона, значок записи, вставка текста. Своих записи, надписи на рамке, клавиш `Esc` и `Enter`, проверки тишины и команды `/stt` нет. Расширение только отдаёт Soniox расшифровку. Условия «только Windows» нет: диктовка работает на Mac и на VDI. Включают её `stt.enabled: true` и роль `modelRoles.dictation: soniox/stt-async-v6` в `config.yml` модуля `rqw-runtime-config`.

1. `alt+w` начинает и останавливает запись: `app.stt.toggle: alt+w` в `voice/keybindings.yml`, манифест ставит его в `~/.omp/agent/keybindings.yml`. Пробел работает как в OMP: держишь, идёт запись. Автоотправки нет: `stt.submitTrigger` остаётся `never`.
2. Запись ведёт OMP модулем `AudioCapture` внутри своего процесса: 16 кГц, моно, 16 бит. Отдельной программы нет. Значок рисует OMP, когда запись идёт.
3. Расширение регистрирует провайдера `soniox` с одной моделью `stt-async-v6`, вид API `openai-transcriptions`, штатным `pi.registerProvider`.
4. **Костыль.** Штатного крючка расшифровки для расширений в OMP 19.4.11 нет, поэтому расширение один раз оборачивает глобальный `fetch`. Запрос OMP на `https://api.soniox.com/audio/transcriptions` выполняется внутри процесса нашим кодом Soniox: загрузка файла, заказ, опрос, текст, удаление файла и заказа. Остальные запросы идут в родной `fetch` без изменений. Порт на машине не открывается.
5. Настройки Soniox взяты из прокси `superwhisper-soniox-proxy`: модель `stt-async-v6`, подсказки языков `ru`, `en` нестрогие, определение языка включено, разделение говорящих выключено, текст контекста про техническую диктовку, опрос раз в 250 мс. Списков слов нет.

Ключа нет в репозитории и в поставке. Mac: переменная окружения `SONIOX_API_KEY`. VDI: вкладка пишет `globalStorage/stt.json` из `stt.windows.json` и пути к файлу ключа `%APPDATA%\Code\User\globalStorage\arqawa.ompcli\ad591530-694c-42f1-9f01-f03bee4cca1c.txt`, путь к `stt.json` идёт в `PI_STT_CONFIG`. В файле одна строка: ключ. Переменная главнее файла. Ключ читается при каждой расшифровке; ключа нет: OMP показывает ошибку с путём файла.

Чего нет: других сервисов, потокового режима, профилей, чистки текста моделью, голосовых команд, расшифровки файлов, тула `transcribe_audio`, предела длины записи.

## Логи

Имя расширения в Marketplace: `ARQAWA OMPCLI` (`displayName`). Имя модуля в репозитории остаётся `rqw-windows-pack`.

1. **Расширение VS Code** пишет в канал вывода `OMP CLI` (панель Output): каждый шаг установки харнеса (откуда и куда, число изменений, каждый записанный и удалённый файл, фиксация или откат), шаги `Update` (ревизия, скачивание, распаковка, итог), запуск и выход вкладки, каждая ошибка со стеком. Всплывающее окно остаётся как было.
2. **Диктовка** своего лога не пишет: ошибки расшифровки и ключа показывает и пишет в свой лог сам OMP.

## Выключение

Удалить расширение из VS Code: программы и слои настроек уходят с ним; файлы в `~/.omp/agent` остаются. Диктовка: строка `extension-module:pi-voice-stt` в настройке `disabledExtensions` убирает переходник; тогда роль `dictation` указывает на модель, которой нет, и OMP берёт свою локальную.

## Механика OMP 19.4.11

Каталог исходников: `packages/coding-agent/src`.

- `config/settings.ts`: слои настроек из `PI_CONFIG_FILES` и `--config`, поздний побеждает.
- `discovery/helpers.ts`, `discoverExtensionModulePaths`: папка `extensions/<имя>/` с `index.js` это одно расширение. `getExtensionNameFromPath`: его имя это папка, `pi-voice-stt`.
- `extensibility/extensions/loader.ts`, `discoverExtensionPaths`: выключение по строке `extension-module:<имя>`.
- `stt/stt-controller.ts`: родная диктовка. Роль `dictation` выбирает модель; модель с видом API расшифровки пишет звук `AudioCapture` из `@oh-my-pi/pi-natives` (16 кГц, моно, 16 бит) и по остановке шлёт WAV в `transcribeAudio`.
- `ai/src/transcription/openai-transcriptions.ts`: запрос идёт глобальным `fetch` на `<baseUrl>/audio/transcriptions`, тело `FormData` с полем `file`; ответ должен быть JSON с строкой `text`. Своего `fetch` диктовка не передаёт.
- `catalog/src/types.ts`: вид API `openai-transcriptions` даёт модели вид `stt`. `extensibility/extensions/types.ts`, `registerProvider`: расширение регистрирует провайдера с `baseUrl`, `apiKey`, `api` и моделями.
- `config/keybindings/config-file.ts`: файл `keybindings.yml` профиля, действие `app.stt.toggle` без клавиши по умолчанию.
- `packages/tui/src/driver/input/decoder.ts`: разбор `ESC[13;2u` (Shift+Enter) и клавиш с Ctrl.

## Известные проблемы

Их решено пока не трогать.

- Хеши программ при старте не сверяются: проверяется только размер `omp.exe`.
- Сервер и модель эмбеддингов занимают место и не используются.
- Слой настроек на VDI перекрывает `modelRoles.default` владельца.
- `PI_CONFIG_DIR` не учитывается. Именованный профиль OMP не поддерживается.
- Второе окно VS Code во время `Update` или первой вкладки после обновления может сломать установку.
- Любая правка `runtime.json` блокирует `Update`, правка адреса модели тоже.
- Заметка о новой версии может выйти зря, когда код в `main` правили без выпуска.
- Микрофон и значок записи ведёт OMP, расширение их не видит: проверка диктовки на VDI только руками. Клиент VDI без проброса звука даёт пустую запись.
- Переходник на Soniox — костыль поверх глобального `fetch`: штатного крючка расшифровки для расширений в OMP нет. Поведение зависит от адреса запроса `packages/ai/src/transcription/openai-transcriptions.ts`.

## Тест и сборка

`bun test dev/tests/harness/rqw-windows-pack`. Тесты идут на Mac и Windows не запускают; проверка VDI за владельцем.

Сборка папки расширения: `bun dev/scripts/rqw-windows-pack/build/index.js`, результат в `dist/ompcli`. Сборщик требует чистого рабочего дерева и программу `cabextract`. Упаковка: `vsce package --target win32-x64`.
