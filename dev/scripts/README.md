# Скрипты обслуживания репозитория

Здесь размещаются исключительно скрипты обслуживания репозитория.

- [rqw-windows-pack/runtime/](rqw-windows-pack/runtime/index.js) — скачивание закреплённых Windows-файлов с проверкой размера и SHA-256. Пины берёт из `runtime.json` модуля через `install.manifest.json`.
- [rqw-windows-pack/build/](rqw-windows-pack/build/index.js) — сборка папки расширения VS Code `dist/ompcli`: файлы манифеста, копия харнеса, `omp.exe` с проверкой размера и SHA-256. Нужно чистое рабочее дерево.

- [rqw-windows-pack/release/](rqw-windows-pack/release/index.js) — выпуск `arqawa.ompcli` одним вызовом: проверки, сборка, сверка, публикация, ожидание Marketplace, запись `D-<n>`, push, уборка `dist/`. `mp_token.py` берёт токен из входа Azure CLI.

- [rqw-speech/convert.py](rqw-speech/convert.py) — один раз переводит модель Silero в файлы ONNX для `speak.js`. Команда: README модуля [`rqw-speech`](../../src/modules/rqw-speech/README.md).

Это не набор tools продукта и не часть установки OMP. Скрипты не переиспользуют внутренности продукта; граница определена в [AGENTS.md](../../AGENTS.md).
