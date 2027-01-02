import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { blockCatalog, installRuntime } from "../../agents/omp-upgrade/scripts/install.js";

test("an install calls sudo only for the lines the hosts file lacks to close the model catalog of the OMP authors", () => {
	const root = mkdtempSync(join(tmpdir(), "omp-hosts-")), hosts = join(root, "hosts"), calls = [];
	const run = cmd => (calls.push(cmd), 0);
	try {
		writeFileSync(hosts, "127.0.0.1 localhost\n");
		blockCatalog({ hosts, run });
		writeFileSync(hosts, "127.0.0.1 localhost\n127.0.0.1\tcatalog.stencil.so\n");
		blockCatalog({ hosts, run });
		writeFileSync(hosts, "127.0.0.1\tcatalog.stencil.so\n::1 catalog.stencil.so\n");
		blockCatalog({ hosts, run });
		expect(calls).toEqual([
			["sudo", "sh", "-c", `echo '127.0.0.1 catalog.stencil.so' >> ${hosts} && echo '::1 catalog.stencil.so' >> ${hosts}`],
			["sudo", "sh", "-c", `echo '::1 catalog.stencil.so' >> ${hosts}`],
		]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("an install puts the files of the manifest, removes the listed ones and sets the harness default model, keeps the owner's own keys and old config", () => {
	const root = mkdtempSync(join(tmpdir(), "omp-install-")), repo = join(root, "repo"), home = join(root, "home");
	const put = (path, text) => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, text));
	const read = path => (existsSync(path) ? readFileSync(path, "utf8") : null);
	const own = "personalKey: k\nmodelRoles:\n  default: own/model\n  mine: own/mine\n";
	try {
		put(join(repo, "a.js"), "new\n");
		put(join(repo, "c.yml"), "modelRoles:\n  default: harness/model\n  web: harness/web\n");
		put(join(repo, "keys.yml"), "app.stt.toggle: alt+w\n");
		put(join(repo, "install.manifest.json"), JSON.stringify({ files: [{ from: "a.js", to: "extensions/a.js" }, { from: "keys.yml", to: "keybindings.yml" }], remove: ["extensions/old.js"], config: [{ from: "c.yml" }] }));
		put(join(home, "extensions/old.js"), "old\n");
		put(join(home, "config.yml"), own);
		put(join(home, "keybindings.yml"), "app.model.select: ctrl+l\n");
		installRuntime({ repo, home });
		// The same install again changes nothing and keeps the old copy.
		installRuntime({ repo, home });
		expect(read(join(home, "extensions/a.js"))).toBe("new\n");
		expect(read(join(home, "extensions/old.js"))).toBe(null);
		expect(Bun.YAML.parse(read(join(home, "config.yml")))).toEqual({ personalKey: "k", modelRoles: { default: "harness/model", mine: "own/mine", web: "harness/web" } });
		expect(read(join(home, "config.bak"))).toBe(own);
		expect(Bun.YAML.parse(read(join(home, "keybindings.yml")))).toEqual({ "app.model.select": "ctrl+l", "app.stt.toggle": "alt+w" });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
