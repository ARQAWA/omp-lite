import { afterEach, expect, test } from "bun:test";
import speech from "../../../../src/modules/rqw-speech/index.js";

const { spawn } = Bun;
afterEach(() => { Bun.spawn = spawn; });

const said = (role, text) => ({ type: "message", message: { role, content: [{ type: "text", text }] } });
const ANSWER = `**Готово** за 2 часа, коммит \`9ffb1c9\`, это 21% из 32768.
\`\`\`js
код вслух не читается
\`\`\`
OMP правит \`src/index.js\` и \`~/omp-lite/dev/live.js\`, отчёт https://example.com/b
only English text
Открой openFile по VPN`;

test("the key reads the last answer with its numbers and English words in Russian letters, a press while it reads stops it", async () => {
	const keys = {}, texts = [], played = [], killed = [], ends = [];
	Bun.spawn = ([program, script], { stdin, env }) => {
		if (stdin instanceof Blob) texts.push(script.endsWith("/speak.js") && env.BUN_BE_BUN === "1" ? stdin.text() : "");
		else played.push(stdin);
		const { promise: exited, resolve } = Promise.withResolvers();
		ends.push(resolve);
		return { stdout: "звук Silero", exited, kill: () => killed.push(program.split("/").at(-1)) };
	};
	speech({ registerShortcut: (key, { handler }) => (keys[key] = handler), on() {} });
	// The owner's words and a step without text come after the answer.
	const branch = [said("assistant", "старый ответ"), said("assistant", ANSWER), said("user", "мои слова"), { type: "message", message: { role: "assistant", content: [{ type: "toolCall" }] } }];
	const press = () => keys["alt+shift+3"]({ sessionManager: { getBranch: () => branch } });

	const first = press();
	expect((await texts[0]).replace(/[ `*]+/g, " ").trim().split(/ ?\n ?/)).toEqual([
		"Готово за два часа, коммит хеш , это двадцать один процентов из тридцать две тысячи семьсот шестьдесят восемь .",
		"оу эм пи правит индекс джей эс и лив джей эс , отчёт",
		"онли енглиш текст",
		"Открой опен фил по ви пи эн",
	]);
	expect(played).toEqual(["звук Silero"]);
	for (const end of ends) end();
	await first;

	// It ended by itself: the next press reads again, the one after it stops.
	press();
	expect(texts.length).toBe(2);
	expect(killed).toEqual([]);
	press();
	expect(texts.length).toBe(2);
	expect(killed.toSorted()).toEqual(["bun", "ffplay"]);
});
