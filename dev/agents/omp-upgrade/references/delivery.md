# Установка, доставка, VSIX, всё вокруг

Когда читать: этап 5 (установка на Mac) и этап 6 (merge, VSIX, всё вокруг).

## 1. Mac (этап 5)

1. коммит в worktree: `git status --short` показывает только изменённые файлы; сообщение `omp-<new>: харнес на OMP <new> (D-<номер>)`.
2. `omp --version`, `omp update`, `omp --version`: ровно `omp/<new>`. Иначе не ставь: это блокер. `omp` на Mac это один бинарь, `omp update` заменяет его сам.
3. установка из worktree скриптом: `bun $S/install.js`. Скрипт копирует `manifest.files`, удаляет `manifest.remove`, сохраняет `config.bak`, сливает фрагменты `manifest.config` с сохранением личных ключей и `modelRoles.default` и пишет `config.yml` в чистом YAML. Самодельные скрипты и воркер для установки не нужны.
4. `bun $S/verify.js --runtime | tee /tmp/omp-up/verify.md`: файлы рантайма равны worktree, удалённых путей нет, настройки равны фрагментам, версия стоит.
5. `bun $S/probe.js`. Пробу одной модели повторяет `bun $S/probe.js <slug>`, интерфейс `bun $S/probe.js tui`.

Откат: старый бинарь лежит в `/tmp/omp-up/omp-<old>`, копия конфига в `config.bak`, `main` не тронут.

## 2. merge и рантайм из `main` (этап 6)

1. основной каталог: `git status --short` пуст; `git merge --ff-only omp-<new>`; `git push origin main`; `git rev-parse main origin/main` равны. История линейная: без force и без `reset --hard`.
2. рантайм из `main`: `bun dev/agents/omp-upgrade/scripts/verify.js --runtime` из основного каталога.
3. уборка: `git worktree remove <worktree>` без `--force`, `git branch -d omp-<new>`, `git worktree prune`, `git -C ~/ai-project/omp-src worktree remove /tmp/omp-up/src-<new>`, `rm -rf /tmp/omp-up`. Живых агентов нет: `read` с путём `proc://`.

## 3. VSIX (только если иначе на VDI не взлетит)

**Критерий выпуска:** выпускай VSIX **только** если без нового `omp.exe` (новый API/импорт/механика OMP в харнесе) или правок `vscode/` харнес на VDI не заработает. Если старый пин совместим и `vscode/` не менялся, `bump.js` шёл без `--vsix`, VSIX не выпускай: VDI обновится кнопкой `Update`.

Когда выпуск нужен, процедуру ведёт навык `release-ompcli-vsix` (сюда её не копируй). Не держи сессию в LLM-субагенте на 15-минутном ожидании Marketplace:
1. сразу после `merge` собери и опубликуй VSIX (`vsce publish`), не печатая токен Marketplace (пустой токен — блокер; соседний репозиторий `~/ai-project/my-pi` не трогай).
2. сразу отдай владельцу отчёт по готовому Mac и запусти один фоновый `bash`-вотчер (`timeout: 1800`, 0 токенов на ожидание, `curl`, не Python), который выйдет только когда Marketplace вернёт `"flags":"validated"`:

```bash
until curl -fsS -X POST 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery' -H 'Content-Type: application/json' -H 'Accept: application/json;api-version=7.1-preview.1' -d '{"filters":[{"criteria":[{"filterType":7,"value":"arqawa.ompcli"}]}],"flags":1975}' | jq -e '.results[0].extensions[0].versions[] | select(.version=="<версия расширения>" and .flags=="validated")' >/dev/null; do sleep 60; done &
```

3. по пробуждению вотчера сделай один короткий финал: запись D выпуска в `dev/DECISIONS.md` прямо в `main`, `git push`, обязательное `rm -rf dist` и короткое подтверждение владельцу.

Второй Mac: «обнови OMP Lite» в его клоне, это синхронизация по `INSTALL.md`. Проверка на VDI за владельцем.

## 4. всё вокруг (правило 38)

`bump.js` и ворота «версия одна во всех местах» закрывают версию в `src`, `INSTALL.md`, `AGENTS.md`, `README.md`, `dev/tests`, `dev/agents`. Остаётся то, что вне репозитория, и старая механика:

1. навыки и правила агента: `grep` по `<old>` и по именам удалённых в этом апдейте механик, пути `~/.omp/agent/managed-skills;~/.omp/agent/skills;~/.omp/agent/rules`.
2. документы `dev/`: `grep` по `<old>` в `dev/*.md`, кроме `dev/DECISIONS.md`. Прошлые записи `DECISIONS.md` и факты `dev/VDI.md` это история: не правь.
3. навык в `managed-skills` правит главный через `manage_skill`.
4. этот скилл: харнес получил новую опору на OMP или потерял старую: поправь `contract.json`. Новая повторяемая ловушка: строка в раздел ошибок `SKILL.md`, без версий и дат.

Правки этого шага: ветка, merge fast-forward, push (`dev/PROCESS.md`, правило 21).
