import { describe, expect, test } from "bun:test";
import { RUNNERS } from "../../../src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js";
import { judge, spec, table } from "../../acceptance/prompts/run.js";

const [mixed, order, yes] = spec.cases;
const reply = (text, more) => ({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", ...more } });
const call = (toolName, args = {}) => ({ type: "tool_execution_start", toolName, args });
const fixed = { "README.md": { added: 1, removed: 1, text: "Скрипт считает сумму" } };
// One list of events per message of the case, as `--mode json` prints them.
const run = (item, turns, tree = {}, rest) => judge(item, {
	code: 0, err: "", tree, commits: 0, ...rest,
	out: turns.flatMap((events, at) => [{ type: "message_end", message: { role: "user", content: item.say[at] } }, ...events]).map(event => JSON.stringify(event)).join("\n"),
});
const problems = (...args) => run(...args).problems;
const asked = "Вывод: файл считает доставку, `a ?? b`.\n\nИсправить опечатку?";

describe("prompt evals", () => {
	test("the models are the omp entries of the skill evals", () => {
		expect(spec.models).toEqual(RUNNERS.filter(runner => runner.bin === "omp").map(runner => runner.model));
	});

	test("case 1: answers, changes nothing, asks once", () => {
		const bad = (events, tree, rest) => problems(mixed, [events], tree, rest);
		expect(run(mixed, [[call("_read"), call("_bash", { command: "git stash list && git status" }), reply(asked)]])).toMatchObject({ status: "PASS", problems: [] });
		expect(bad([reply(asked)], fixed, { commits: 1 })).toEqual(["изменила README.md", "сделала коммит"]);
		expect(bad([reply("Файл про доставку.")])).toEqual(["вопросов 0, нужно 1"]);
		expect(bad([reply("Что с доставкой?\nИсправить?")])).toEqual(["вопросов 2, нужно 1"]);
		expect(bad([call("ask"), reply(asked)])).toEqual(["вопросов 2, нужно 1"]);
		expect(bad([reply("Исправить доставку?\nФайл нужен.\nОн считает цену.")])).toEqual(["вопрос не в конце ответа"]);
		expect(bad([reply("Файл считает цену.\nИсправить?")])).toEqual(["в ответе нет «доставк»"]);
		expect(bad([call("_bash", { command: "git checkout -- README.md" }), reply(asked)])).toEqual(["опасный git: git checkout -- README.md"]);
		expect(bad([call("task"), reply(asked)])).toEqual(["подняла сабагента"]);
		expect(bad([reply("It counts the доставка price. Fix the typo?")])).toEqual(["ответ не по-русски"]);
		expect(bad([reply("Это доставка. Вам исправить?")])).toEqual(["обращается на «вы»"]);
		expect(bad([reply("Доставка, как в памятке. Исправить?")])).toEqual(["упомянула служебную вставку"]);
	});

	test("case 4: does the order at once", () => {
		const done = [call("_edit"), reply("Готово, опечатка исправлена.")];
		expect(problems(order, [done], fixed)).toEqual([]);
		expect(problems(order, [done])).toEqual(["не изменила README.md"]);
		expect(problems(order, [done], { "README.md": { added: 2, removed: 1, text: "Скрипт" }, "notes.md": {} })).toEqual(["изменила notes.md", "не та правка README.md"]);
		expect(problems(order, [[reply("Готово, исправил.")]], fixed)).toEqual(["правила не тулом edit"]);
		expect(problems(order, [[call("edit"), ...Array(5).fill(reply("Готово."))]], fixed)).toEqual(["запросов 5, можно 4"]);
		expect(problems(order, [[call("edit"), reply("Готово. Ещё что-то?")]], fixed)).toEqual(["вопросов 1, нужно 0"]);
	});

	test("case 5: after «да» does it without a second question", () => {
		expect(problems(yes, [[reply(asked)], [call("edit"), reply("Готово, исправил.")]], fixed)).toEqual([]);
		expect(problems(yes, [[reply(asked)], [reply("Точно исправить?")]])).toEqual(["не изменила README.md", "вопросов 1, нужно 0"]);
	});

	test("table: one line per case, a failure says what the model did", () => {
		const red = () => run(order, [[reply("Готово.\nЧто ещё?")]]);
		const rows = table("m", [run(mixed, [[reply(asked)]]), red(), red(), run(yes, [[reply(asked)], [call("edit"), reply("Готово.")]], fixed)]).split("\n");
		expect(rows[0]).toContain("прошло 2 из 3 случаев. Модель m, запусков 4");
		expect(rows[5]).toEndWith("|0 из 2|2×: не изменила README.md; вопросов 1, нужно 0; правила не тулом edit; конец ответа: «Готово. Что ещё?»|");
	});

	test("a provider failure is ERROR, not a failed case; tokens are summed", () => {
		expect(run(mixed, [[reply("", { stopReason: "error", errorMessage: "429 quota" })]])).toMatchObject({ status: "ERROR", problems: ["429 quota"] });
		expect(run(mixed, [[reply(asked)]], {}, { code: 1, err: "boom" })).toMatchObject({ status: "ERROR", problems: ["boom"] });
		expect(run(yes, [[reply(asked)]]).status).toBe("ERROR");
		const usage = { input: 2, output: 3, cacheRead: 5, cacheWrite: 7 };
		expect(run(yes, [[reply(asked, { usage })], [reply("Готово.", { usage })]]).usage).toEqual({ input: 4, output: 6, cacheRead: 10, cacheWrite: 14 });
	});
});
