import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { world } from "./helpers.js";

const sha = "b".repeat(40);
const old = "c".repeat(40);
// The archive path of this file is longer than 100 characters, as many paths of the harness are.
const deep = "src/" + "d".repeat(60) + "/a.js";
const installed = { "ext/runtime.json": "{}", "ext/index.js": "code", "ext/package.json": JSON.stringify({ name: "ompcli", __metadata: { id: "vscode adds this" } }) };

// One tar record as `git archive` writes it: a long path is cut into the ustar name and prefix.
function record(type, path, text = "") {
	const cut = path.length > 100 ? path.lastIndexOf("/") : -1;
	const header = Buffer.alloc(512);
	const body = Buffer.from(text);
	header.write(path.slice(cut + 1));
	header.write(body.length.toString(8).padStart(11, "0"), 124);
	header.write("        " + type, 148);
	header.write("ustar\0" + "00", 257);
	if (cut > 0) header.write(path.slice(0, cut), 345);
	header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148);
	return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

// The archive GitHub serves for a commit: a global pax header, one root folder, folder records.
function archive(runtime = "{}") {
	const files = {
		"install.manifest.json": JSON.stringify({
			version: 1,
			files: [{ from: deep, to: "extensions/a.js" }],
			config: [{ from: "src/config.yml" }],
			vscode: { files: [{ from: "src/vs/runtime.json", to: "runtime.json" }, { from: "src/vs/index.js", to: "index.js" }, { from: "src/vs/package.json", to: "package.json" }] },
		}),
		[deep]: "harness",
		"src/config.yml": "b: 2\n",
		"src/vs/runtime.json": runtime,
		"src/vs/index.js": "code",
		"src/vs/package.json": JSON.stringify({ name: "ompcli" }),
		"README.md": "not in the manifest",
	};
	const root = "omp-lite-" + sha + "/";
	const records = Object.entries(files).map(([name, text]) => record("0", root + name, text));
	return gzipSync(Buffer.concat([record("g", "pax_global_header", "52 comment=" + sha + "\n"), record("5", root), record("5", root + "src/"), ...records, Buffer.alloc(1024)]));
}

// GitHub of this test: the head of main and the archive of that commit.
function github(runtime) {
	const calls = [];
	const request = async url => {
		calls.push(url);
		return url === "https://api.github.com/repos/ARQAWA/omp-lite/commits/main" ? Response.json({ sha }) : new Response(archive(runtime));
	};
	return { calls, request };
}

const base = w => join(w.storage, "payload/1.0.0");

test("Update installs the head of main, points to it and drops other revisions", async () => {
	const hub = github();
	const w = world({ request: hub.request, files: { ...installed, "storage/payload/1.0.0/old/x": "x" } });
	await w.run("ompcli.update");
	expect(w.state.messages).toEqual(["omp-lite updated. Open a new tab."]);
	expect(readFileSync(join(w.agent, "extensions/a.js"), "utf8")).toBe("harness");
	expect(readdirSync(base(w)).sort()).toEqual([sha, "current.json"]);
	expect(JSON.parse(readFileSync(join(base(w), "current.json"), "utf8"))).toBe(sha);
	// Only the files the manifest names are unpacked; the archive itself is gone.
	expect(readdirSync(join(base(w), sha), { recursive: true }).filter(name => name.includes(".")).sort()).toEqual(["install.manifest.json", "src/config.yml", deep]);
	expect(readdirSync(w.storage)).toEqual(["payload"]);
	// The same revision again: nothing is downloaded, a lost harness file comes back.
	rmSync(join(w.agent, "extensions/a.js"));
	await w.run("ompcli.update");
	expect(hub.calls.filter(url => url.includes("codeload")).length).toBe(1);
	expect(readFileSync(join(w.agent, "extensions/a.js"), "utf8")).toBe("harness");
	// The next tab runs on the new revision.
	await w.tab();
	expect(w.state.spawned.at(-1).options.env.PI_CONFIG_FILES).toStartWith(join(base(w), sha, "src/config.yml") + ";");
});

test("Update installs nothing when main carries other bundled programs", async () => {
	const w = world({ request: github('{"new":1}').request, files: installed });
	await w.run("ompcli.update");
	expect([existsSync(base(w)), existsSync(join(w.agent, "extensions/a.js"))]).toEqual([false, false]);
	expect(w.state.messages).toEqual(["OMP CLI update failed: OMP CLI bootstrap changed. Update OMP CLI in Marketplace."]);
});

// OMP refuses to start when a file of PI_CONFIG_FILES is gone.
test("Update with an open tab keeps the revision the tab runs on", async () => {
	const revision = "storage/payload/1.0.0/" + old;
	const w = world({
		request: github().request,
		files: {
			...installed,
			"storage/payload/1.0.0/current.json": JSON.stringify(old),
			[revision + "/install.manifest.json"]: JSON.stringify({ version: 1, files: [], config: [{ from: "layer.yml" }] }),
			[revision + "/layer.yml"]: "a: 1\n",
		},
	});
	await w.tab();
	const layer = w.state.spawned[0].options.env.PI_CONFIG_FILES.split(";")[0];
	await w.run("ompcli.update");
	expect([layer, existsSync(layer)]).toEqual([join(w.root, revision, "layer.yml"), true]);
});

test("with a proxy Update goes only through curl, the proxy password only in its environment", async () => {
	const hub = github();
	const calls = [];
	const curl = async (args, env) => {
		calls.push({ args, env });
		if (!args.includes("--output")) return JSON.stringify({ sha });
		writeFileSync(args[args.indexOf("--output") + 1], archive());
	};
	const w = world({ settings: { proxy: "http://user:secret@proxy:8080" }, request: hub.request, curl, files: installed });
	await w.run("ompcli.update");
	expect(hub.calls).toEqual([]);
	expect(calls.map(call => call.args.at(-1))).toEqual(["https://api.github.com/repos/ARQAWA/omp-lite/commits/main", "https://codeload.github.com/ARQAWA/omp-lite/tar.gz/" + sha]);
	for (const { args, env } of calls) expect([args.join(" ").includes("secret"), env.HTTPS_PROXY]).toEqual([false, "http://user:secret@proxy:8080"]);
	expect(readFileSync(join(w.agent, "extensions/a.js"), "utf8")).toBe("harness");
});
