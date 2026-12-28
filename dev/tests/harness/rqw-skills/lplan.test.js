import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const script = `${import.meta.dir}/../../../../src/modules/rqw-skills/skills/lplan/scripts/render.js`;

test("an unreadable card stops the page before it is written", () => {
	const tmp = mkdtempSync(join(tmpdir(), "lplan-test-"));
	try {
		for (const passed of ["1 2 3 4 5 6 7 8 9", "раз. два. три. четыре. пять.", "«два»", "два — три", "два → три"]) {
			const card = { problem: "а", proposal: "б", solution: "в", title: "г", rationale: "д", alternatives: [{ option: "е", good: "ж", passed }] };
			const data = { round: 1, task: "шаг", context: "сейчас", proposals: [card] };
			const run = Bun.spawnSync(["bun", script, "test"], { stdin: Buffer.from(JSON.stringify(data)), env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
			expect(run.exitCode).toBe(1);
			expect([...new Bun.Glob("*.html").scanSync(tmp)]).toEqual([]);
		}
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("a round becomes a page with every card, its link is printed, and a second page leaves the first alone", () => {
	const tmp = mkdtempSync(join(tmpdir(), "lplan-test-"));
	try {
		const out = join(tmp, "lplan-test-round-1.html");
		const payload = JSON.stringify({
			round: 1,
			task: "**тест**",
			context: "контекст",
			proposals: [
				{ problem: "беда {{SOLUTION}} в <dir>", proposal: "первый", solution: "как будет", title: "почему?", rationale: "причина", alternatives: [{ option: "вариант А", good: "плюс А", passed: "минус А" }, { option: "вариант Б", good: "плюс Б", passed: "минус Б" }] },
				{ problem: "ещё беда", proposal: "второй", solution: "как станет", title: "зачем?", rationale: "основа", alternatives: [{ option: "вариант В", good: "плюс В", passed: "минус В" }] },
			],
		});
		const render = () => Bun.spawnSync(["bun", script, "test"], { stdin: new TextEncoder().encode(payload), env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
		const run = render();
		expect(run.exitCode).toBe(0);
		const html = readFileSync(out, "utf8");
		expect(run.stdout.toString().trim()).toBe(`${pathToFileURL(out).href}\n1. первый\n2. второй`);
		expect(html.match(/<section class="proposal"/g)).toHaveLength(2);
		for (const text of ["<title>тест</title>", "<h1><strong>тест</strong></h1>", "беда {{SOLUTION}} в &lt;dir&gt;", "как будет", "ещё беда", "как станет", "вариант Б", "плюс Б", "минус Б", "вариант В"]) expect(html).toContain(text);
		expect(render().stdout.toString()).toStartWith(`${pathToFileURL(join(tmp, "lplan-test-round-1-2.html")).href}\n`);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});
