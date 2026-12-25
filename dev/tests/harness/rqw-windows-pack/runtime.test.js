import { expect, test } from "bun:test";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { sweep } from "../../../../src/modules/rqw-windows-pack/vscode/index.js";
import { temp, world, write } from "./helpers.js";

const KEY = "ad591530-694c-42f1-9f01-f03bee4cca1c.txt";

test("the storage keeps its own short list and loses everything else", async () => {
	const dir = temp();
	const own = ["payload/1.0.0/current.json", "memory.yml", "shell-7.sh", "stt.json", KEY];
	const foreign = ["model/model.gguf", "model/model.gguf.x.tmp", "payload/0.9.0/current.json", "runs/8-b/memory.yml", "shell-8.sh", "runtime/omp.exe", "leases/7.json", "omp-lite-x.tar.gz", "extract.js"];
	for (const name of [...own, ...foreign]) write(join(dir, name), "x");
	await sweep(dir, "1.0.0", pid => pid === 7);
	expect(readdirSync(dir, { recursive: true }).filter(name => statSync(join(dir, name)).isFile()).sort()).toEqual([...own].sort());
});

test("omp.exe of the right size and a wrong hash opens no program", async () => {
	const w = world();
	write(join(w.ext, "runtime/omp.exe"), "bad");
	await w.tab();
	expect(w.state.messages).toEqual(["OMP CLI is damaged: omp.exe. Reinstall the extension."]);
	expect(w.state.spawned).toEqual([]);
});
