import { expect, test } from "bun:test";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { sweep, transport } from "../../../../src/modules/rqw-windows-pack/vscode/index.js";
import { temp, world, write } from "./helpers.js";

const KEY = "ad591530-694c-42f1-9f01-f03bee4cca1c.txt";

test("the storage keeps its own short list and loses everything else, the old model folder too", async () => {
	const dir = temp();
	const own = ["payload/1.0.0/current.json", "memory.yml", "shell-7.sh", "stt.json", KEY];
	const foreign = ["model/model.gguf", "model/model.gguf.x.tmp", "payload/0.9.0/current.json", "runs/8-b/memory.yml", "shell-8.sh", "runtime/omp.exe", "leases/7.json", "omp-lite-x.tar.gz", "extract.js"];
	for (const name of [...own, ...foreign]) write(join(dir, name), "x");
	await sweep(dir, "1.0.0", pid => pid === 7);
	expect(readdirSync(dir, { recursive: true }).filter(name => statSync(join(dir, name)).isFile()).sort()).toEqual([...own].sort());
	expect(existsSync(join(dir, "model"))).toBe(false);
});

test("a damaged omp.exe opens no tab", async () => {
	const w = world();
	write(join(w.ext, "runtime/omp.exe"), "damaged");
	await w.tab();
	expect(w.state.messages).toEqual(["OMP CLI is damaged: omp.exe. Reinstall the extension."]);
	expect([w.state.terminals, w.state.spawned]).toEqual([[], []]);
});

test("omp.exe of the right size and a wrong hash opens no program", async () => {
	const w = world();
	write(join(w.ext, "runtime/omp.exe"), "bad");
	await w.tab();
	expect(w.state.messages).toEqual(["OMP CLI is damaged: omp.exe. Reinstall the extension."]);
	expect(w.state.spawned).toEqual([]);
});

test("the first command of a window sweeps the storage, the model folder of older versions included", async () => {
	const w = world({ files: { "storage/junk.tmp": "x", "storage/model/model.gguf": "x" } });
	await w.tab();
	expect(readdirSync(w.storage).sort()).toEqual(["memory.yml", "stt.json"]);
});

test("with a proxy every request goes through curl, the proxy only in its environment", async () => {
	const calls = [];
	const web = transport({ proxy: "http://user:secret@proxy:8080", insecure: true, run: async (args, env) => (calls.push({ args, env }), '{"sha":"x"}') });
	expect(await web.json("https://api", { accept: "json" })).toEqual({ sha: "x" });
	await web.download("https://file", "C:\\out");
	const common = ["--fail", "--silent", "--show-error", "--location", "--insecure"];
	expect(calls.map(call => call.args)).toEqual([[...common, "--header", "accept: json", "https://api"], [...common, "--retry", "3", "--output", "C:\\out", "https://file"]]);
	for (const { env } of calls) expect([env.HTTP_PROXY, env.HTTPS_PROXY, env.ALL_PROXY]).toEqual(Array(3).fill("http://user:secret@proxy:8080"));
});
