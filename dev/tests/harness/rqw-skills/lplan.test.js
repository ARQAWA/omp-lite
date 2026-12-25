import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const script = `${import.meta.dir}/../../../../src/modules/rqw-skills/skills/lplan/scripts/render.js`;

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
