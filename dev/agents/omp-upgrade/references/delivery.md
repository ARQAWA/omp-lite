# Доставка, Mac, VSIX, уборка, всё вокруг

Когда читать: этапы 5-6 (после Ворота 3 `CLEAN`).

## 1. Доставка и уборка
1. Локально в основном каталоге (`git status --short` пуст): `git merge --ff-only omp-<new>`.
2. На Mac поставь ровно `<new>` и харнес: `curl -fsSL https://omp.sh/install | sh -s -- --binary --ref v<new> && [ "$(omp --version)" = "omp/<new>" ] && bun $S/install.js`. `omp update` не запускай: он ставит самую свежую версию. `install.js` пишет `config.bak`, сохраняет личные ключи, `modelRoles.default` и YAML.
3. Параллельно: `bun $S/verify.js --runtime --no-tests` (пишет `$OMP_UP/verify-runtime.json`, сохраняя кандидатский `$OMP_UP/verify.json`) и полный `bun $S/probe.js` (модели проб: `sonnet-5-6:high` + `terra:medium`; пишет `$OMP_UP/probe.json` с `full: true`; частичный `probe.js <slug|tui>` помогает отладить одну цель и ставит `full: false`, тогда как `check.js` при наличии `verify-runtime.json` или `probe.json` требует полный `probe.js` и оба файла `verify.json` и `verify-runtime.json`). При успехе обнови живые числа в `D-<n>` и докоммить в основном каталоге после локального `ff-merge`; при кодовом FAIL остановись до `push` и чини через верифицированную дельту. Прочие живые проверки веди только в новой сессии: у этой старые харнес и OMP.
4. Из основного каталога до `git push origin main`: `bun $S/check.js --repo <основной> --main <основной>` (проверяет `verify-runtime.json` и `probe.json` автоматически при их наличии, exit 0) -> `git push origin main`.
5. Уборка только своих артефактов: `git worktree remove <worktree>`, `git branch -d omp-<new>`, `git -C ~/ai-project/omp-src worktree remove "$OMP_UP/src-<new>"`, `rm -rf "$OMP_UP"` (без глобального `git worktree prune`). Проверить, что `proc://` пуст. Дальше раздел 3 (правило 38).

Откат: `curl -fsSL https://omp.sh/install | sh -s -- --binary --ref v<old>`, файлы прошлого коммита и `config.bak`.

## 2. VSIX (условно)
Выпускай VSIX **только** если без нового `omp.exe` или необходимой правки bootstrap в `vscode/` харнес на VDI не взлетит.
Пин и версию расширения уже поднял `bump.js --vsix`. Сначала уборка и раздел 3: пока идёт сборка, `main` не меняют. Потом ведущая запускает `bun dev/scripts/rqw-windows-pack/release/index.js '<слова владельца>'` по [навыку](../../release-ompcli-vsix/SKILL.md) и заканчивает ход: сборку, публикацию, ожидание `validated`, запись `D-<n>`, push и уборку `dist` делает скрипт.

## 3. Всё вокруг (правило 38)
`bump.js` и `verify.js` закрывают версию в репозитории. Дополнительно:
1. Навыки и правила агента: `grep` по `<old>` и удалённым механикам в `~/.omp/agent/managed-skills`, `~/.omp/agent/skills`, `~/.omp/agent/rules` (`managed-skills` правит главный через `manage_skill`).
2. Документы `dev/*.md` (кроме `DECISIONS.md` и `VDI.md`: номера версий там относятся к прошлым решениям и фактам): `grep` по `<old>`.
3. Опоры `contract.json` и повторяемые ловушки в `SKILL.md` (ветка -> ff-only -> push).
