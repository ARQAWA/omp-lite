---
name: release-ompcli-vsix
description: "Use this skill when the owner asks to build, publish or finish a release of the arqawa.ompcli VS Code extension (the VSIX of module rqw-windows-pack), asks whether a version passed Marketplace validation, or when an OMP upgrade needs a new VSIX: 'опубликуй ompcli', 'выпусти VSIX', 'release the extension'. NOT for code edits or tests inside rqw-windows-pack, NOT for an OMP upgrade that needs no VSIX, NOT for checks on the Windows VDI."
---

# Release the arqawa.ompcli VSIX

One script does the whole release. It checks that `main` is clean and equal to `origin/main` and that the pin equals the harness version, runs `bun test dev/tests`, builds, compares the tested revision and every file of the VSIX with the build (the builder checks `omp.exe` against the pin by size and SHA-256), publishes, waits up to 4 hours for Marketplace, writes `D-<n>` to `dev/DECISIONS.md`, pushes and removes `dist/`. Do none of these steps by hand.

## When

- Publishing is an external action: it needs the owner's word. The one exception: a VSIX that an OMP upgrade needs is released without asking (D-139).
- A request only to build, package or check is not a release: build with `bun dev/scripts/rqw-windows-pack/build/index.js` and do not run the release script.
- An upgrade needs a VSIX only when without a new `omp.exe` or a `vscode/` edit the harness will not work on the VDI (D-248, PROCESS rule 38): a new `runtime.json` on `main` makes `Update` on the VDI refuse until Marketplace has validated the VSIX. Unproven compatibility is an open `R2` question, never a silent skip or a blind publish.

## Run

1. The new `version` in `src/modules/rqw-windows-pack/vscode/package.json` is on `origin/main`. An upgrade raises it with `bump.js --vsix`; otherwise raise the patch number and deliver by `dev/PROCESS.md`.
2. The main agent runs it itself, without a subagent, in the main checkout, with `timeout: 0`:
   ```bash
   bun dev/scripts/rqw-windows-pack/release/index.js 'владелец: «<his words>»'
   ```
3. The call goes to the background and waits by itself. Tell the owner that Marketplace usually takes 11 to 25 minutes, sometimes hours, and end your turn: no `wait`, no Marketplace queries.

After a closed session, a crash or an error, the same command goes on from `dist/release.json` and never uploads a version twice. Do not delete `dist/`.

## Result

|output|what to do|
|---|---|
|`validated <version>, D-<n> pushed, dist removed`|Tell the owner the version is in Marketplace: on the VDI he keeps one VS Code window without OMP tabs and updates `ARQAWA OMPCLI`. The VDI is not checked.|
|`<version> is already released (D-<n>)`|This version went out earlier. Newer content: step 1, run.|
|`no token: run az login …`|Give the owner this command; after the login run again.|
|`no verdict on <version> in 4 hours`|Ask one yes / no question: publish the same content as the next version? Yes: step 1, run. No: run the same command later, it waits again. Never tell the owner to install a VSIX by hand.|
|`Marketplace rejected …`|Tell the owner the reason. A fixed next version goes out on his word.|
|`is already in Marketplace from another upload`|Tell the owner: nobody recorded that upload. Do not raise the version by yourself.|
|`git push … rejected`|`git pull --rebase`, keep `D-<n>` unique, run again.|
|another error|Fix the named cause, run again.|

Never print the token.

## Gotchas

- Asked only whether a version passed: never run the release script, it can publish. The entry `выпуск ARQAWA OMPCLI <version>` in `dev/DECISIONS.md` means yes. Without it, say the version is not recorded; when `dist/release.json` names it, the release is unfinished: ask yes / no whether to finish it.
