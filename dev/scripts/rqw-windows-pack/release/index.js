"use strict";

// Releases `arqawa.ompcli` in one call from a clean, pushed main: tests, build, comparison of the VSIX with the build,
// publish, wait for Marketplace, entry `D-<n>` in dev/DECISIONS.md, push, removal of dist/.
// bun dev/scripts/rqw-windows-pack/release/index.js "<owner's words>"
// A second start goes on from dist/release.json and never uploads a version twice.

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { run } = require("../build/index.js");
const { pins, root } = require("../runtime/index.js");

const TARGET = "win32-x64";
const STATE = "dist/release.json";
const DECISIONS = "dev/DECISIONS.md";
const PACKAGE = "src/modules/rqw-windows-pack/vscode/package.json";
const GALLERY = "https://marketplace.visualstudio.com/_apis/gallery/publishers/arqawa/extensions/ompcli?flags=19";

const at = file => path.join(root, file);
const read = file => fs.readFileSync(at(file), "utf8");
const git = (...args) => run("git", args).trim();
const show = ref => run("git", ["show", ref + ":" + DECISIONS]);
const vsce = (args, options) => run("npx", ["--yes", "@vscode/vsce@latest", ...args], options);
const sha256 = data => createHash("sha256").update(data).digest("hex");
const vsixFile = version => at("dist/ompcli-" + version + "-" + TARGET + ".vsix");
const lastDecision = decisions => Math.max(...[...decisions.matchAll(/^## D-(\d+) /gm)].map(head => Number(head[1])));

// The number of the entry of one version, as a ref has it.
function released(ref, version) {
	const heading = new RegExp("^## (D-\\d+) — выпуск ARQAWA OMPCLI " + version.replaceAll(".", "\\.") + "$", "m");
	return heading.exec(show(ref))?.[1];
}

// A short-lived token from the owner's Azure CLI login. Never an argument: `run` prints arguments in its errors.
function token() {
	const python = 'PYTHONPATH=$(/bin/ls -d /opt/homebrew/Caskroom/azure-cli/*/libexec/lib/python3*/site-packages | tail -1) python3 "$0"';
	return run("bash", ["-c", python, path.join(__dirname, "mp_token.py")], { timeout: 60_000 }).trim();
}

// The payload must be the tested revision and every file of the VSIX the built one. The builder checks omp.exe against the pin.
function pack(version, revision) {
	const vsix = vsixFile(version);
	const check = at("dist/check");
	fs.rmSync(check, { recursive: true, force: true });
	run(process.execPath, ["dev/scripts/rqw-windows-pack/build/index.js"]);
	const built = read("dist/ompcli/payload/.revision").trim();
	if (built !== revision || git("rev-parse", "HEAD") !== revision) throw new Error("main moved from the tested " + revision + ": run again");
	vsce(["package", "--target", TARGET, "--no-dependencies", "--skip-license", "--out", vsix], { cwd: at("dist/ompcli") });
	run("unzip", ["-qo", vsix, "-d", check]);
	run("diff", ["-r", at("dist/ompcli"), path.join(check, "extension")]);
	fs.rmSync(check, { recursive: true });
	return vsix;
}

// Everything before the upload. The state it writes carries the release through any later interruption.
function prepare(version, words) {
	token(); // a lost Azure login stops here, before the tests and the build
	const pin = pins();
	const harness = /omp\/(\d+\.\d+\.\d+)/.exec(read("INSTALL.md"))[1];
	if (pin.version !== harness) throw new Error("runtime.json pins omp " + pin.version + ", the harness is " + harness);
	const revision = git("rev-parse", "HEAD");
	if (git("status", "--porcelain") || revision !== git("rev-parse", "origin/main")) throw new Error("main must be clean and equal to origin/main");
	const last = lastDecision(read(DECISIONS));
	const tests = /\d+ pass/.exec(run("bash", ["-c", '"$0" test dev/tests 2>&1', process.execPath]))[0];
	const data = fs.readFileSync(pack(version, revision));
	const state = { version, words, revision, last, tests, pin, bytes: data.length, sha256: sha256(data), started: new Date().toISOString() };
	fs.writeFileSync(at(STATE), JSON.stringify(state));
	return state;
}

function savedState(version) {
	if (!fs.existsSync(at(STATE))) return;
	const state = JSON.parse(read(STATE));
	if (state.version === version) return state;
}

// `vsce` refuses a version Marketplace already has. With a saved state that is our own upload.
function upload(state, resumed) {
	const vsix = vsixFile(state.version);
	if (sha256(fs.readFileSync(vsix)) !== state.sha256) throw new Error(vsix + " is not the file of " + STATE + ": remove dist and run again");
	try {
		vsce(["publish", "--packagePath", vsix, "--skip-license"], { env: { ...process.env, VSCE_PAT: token() } });
		console.log("published " + state.version);
	} catch (error) {
		if (!error.message.includes("already exists")) throw error;
		if (resumed) return;
		fs.rmSync(at(STATE));
		throw new Error(state.version + " is already in Marketplace from another upload, nothing is recorded");
	}
}

// The publisher API lists a version before its validation ends.
async function status(version) {
	const headers = { authorization: "Basic " + btoa(":" + token()), accept: "application/json;api-version=7.1-preview.2" };
	const response = await fetch(GALLERY, { headers, signal: AbortSignal.timeout(60_000) });
	if (!response.ok) throw new Error("Marketplace answered HTTP " + response.status);
	const row = (await response.json()).versions.find(item => item.version === version && item.targetPlatform === TARGET);
	if (!row) return { version, flags: "not listed" };
	const { targetPlatform, flags, lastUpdated, validationResultMessage } = row;
	return { version, targetPlatform, flags, lastUpdated, validationResultMessage };
}

// Neither a 503 nor an expired login is a verdict: the next minute asks again, with a new token.
async function verdict(version) {
	const deadline = Date.now() + 4 * 60 * 60_000;
	let last;
	while (Date.now() < deadline) {
		const answer = await status(version).catch(error => ({ error: error.message }));
		if (answer.flags === "validated") return answer;
		if (answer.validationResultMessage) throw new Error("Marketplace rejected " + version + ": " + answer.validationResultMessage);
		last = answer.error ?? answer.flags;
		await Bun.sleep(60_000);
	}
	throw new Error("no verdict on " + version + " in 4 hours (last answer: " + last + ")");
}

function entry(decisions, state, answer) {
	const number = lastDecision(decisions) + 1;
	const omp = state.pin.assets.omp;
	const text = `
## D-${number} — выпуск ARQAWA OMPCLI ${state.version}

**Решение:** \`arqawa.ompcli\` ${state.version} опубликован для \`${TARGET}\`. В нём \`omp.exe\` ${state.pin.version} и харнес из \`main\` с решениями по D-${state.last}.

**Основание:** ${state.words}

**Проверка:** ревизия payload \`${state.revision}\`. VSIX ${state.bytes} байт, sha256 \`${state.sha256}\`, все файлы равны сборке. \`omp.exe\` ${omp.size} байт, sha256 \`${omp.sha256}\`, равен пину. \`bun test dev/tests\`: ${state.tests}, 0 fail. Загрузка начата ${state.started}. Ответ Marketplace: \`${JSON.stringify(answer)}\`.

**Границы:** Windows VDI не проверено.
`;
	return { number, text };
}

function commit(state, answer) {
	if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) throw new Error(state.version + " is validated, but main is not equal to origin/main: deliver or pull it, then run again");
	const before = show("HEAD");
	const { number, text } = entry(before, state, answer);
	// `before + text` is our own entry, left by a start that died between the write and the commit.
	const working = read(DECISIONS);
	if (working !== before && working !== before + text) throw new Error(DECISIONS + " has uncommitted changes: commit them and run again");
	fs.writeFileSync(at(DECISIONS), before + text);
	git("commit", "-qm", "docs: D-" + number + " release of ARQAWA OMPCLI " + state.version, "--", DECISIONS);
}

// One entry for a version, one commit of it alone, and a push of that commit alone.
function record(state, answer) {
	git("fetch", "-q", "origin", "main");
	if (released("origin/main", state.version)) return;
	if (git("branch", "--show-current") !== "main") throw new Error(state.version + " is validated, but the checkout left main: return and run again");
	if (!released("HEAD", state.version)) commit(state, answer);
	const ahead = git("log", "--format=%H %s", "origin/main..HEAD").split("\n");
	if (ahead.length !== 1 || !ahead[0].endsWith("release of ARQAWA OMPCLI " + state.version)) throw new Error("the entry of " + state.version + " is committed, but main holds other commits: deliver them, then run again");
	git("push", "-q", "origin", ahead[0].split(" ")[0] + ":main");
}

async function release(words) {
	if (git("branch", "--show-current") !== "main") throw new Error("release only from main");
	git("fetch", "-q", "origin", "main");
	const { version } = JSON.parse(read(PACKAGE));
	const earlier = released("origin/main", version);
	if (!earlier) {
		const saved = savedState(version);
		const state = saved ?? prepare(version, words);
		upload(state, Boolean(saved));
		record(state, await verdict(version));
	}
	fs.rmSync(at("dist"), { recursive: true, force: true });
	if (earlier) console.log(version + " is already released (" + earlier + "), dist removed: raise the version to publish again");
	else console.log("validated " + version + ", " + released("origin/main", version) + " pushed, dist removed");
}

async function main() {
	const words = process.argv[2];
	if (!words) throw new Error('usage: index.js "<owner\'s words>"');
	await release(words);
}

main().catch(error => {
	console.error(error.message);
	process.exitCode = 1;
});
