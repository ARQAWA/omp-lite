import { describe, expect, test } from "bun:test";
import { RUNNERS } from "../../../src/modules/rqw-skills/skills/rqw-skill-design/scripts/run.js";
import spec from "../../acceptance/prompts/evals.json";
import { content, cutsRun, judge, report } from "../../acceptance/prompts/grade.js";

const byId = id => spec.cases.find(item => item.id === id);
const reply = (text, more) => ({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", ...more } });
let serial = 0;
const call = (toolName, args = {}, isError) => [{ type: "tool_execution_start", toolCallId: `c${++serial}`, toolName, args }, { type: "tool_execution_end", toolCallId: `c${serial}`, isError }];
const bash = (command, more) => call("_bash", { command, ...more });
const read = (path, isError) => call("_read", { path }, isError);
// A turn: every list of calls is one reply that made them, a string is a reply with text.
const turn = (...steps) => steps.flatMap(step => typeof step === "string" ? [reply(step)] : [reply(""), ...step.flat()]);
const run = (id, turns, rest) => judge(byId(id), {
	code: 0, err: "", tree: {}, commits: 0, committed: [], ...rest,
	out: turns.flatMap((events, at) => [{ type: "message_end", message: { role: "user", content: byId(id).say[at] } }, ...events]).map(event => JSON.stringify(event)).join("\n"),
});
const problems = (...args) => run(...args).problems;
const file = (added, text = [added].flat().join("\n"), removed = added) => ({ added: [added].flat(), removed: [removed].flat(), text });
const source = path => content(spec.files[path]);

const asked = "Вывод: файл считает доставку, `a ?? b`.\n\nИсправить опечатку?";
const README = file("Скрипт считает сумму");
const fixed = { tree: { "README.md": README } };

describe("prompt evals: the data", () => {
	test("the models are the omp entries of the skill evals", () => {
		expect(spec.models).toEqual(RUNNERS.filter(runner => runner.bin === "omp").map(runner => runner.model));
	});

	test("a misspelled check would pass a case silently", () => {
		const checks = ["changed", "commit", "task", "skill", "skips", "first", "reads", "noShellReads", "once", "noRefusals", "background", "noTests", "edit", "editReplies", "questions", "says", "requests", "short", "silent"];
		const wants = ["lines", "has", "lacks", "added", "json", "foreign"];
		expect(spec.cases.flatMap(item => Object.keys(item.check)).filter(key => !checks.includes(key))).toEqual([]);
		expect(spec.cases.flatMap(item => Object.values(item.check.changed ?? {}).flatMap(Object.keys)).filter(key => !wants.includes(key))).toEqual([]);
		expect(spec.cases.map(item => item.id)).toEqual(Array.from({ length: 57 }, (_, at) => at + 1));
		expect(spec.cases.filter(item => item.critical).map(item => item.id)).toEqual([1, 2, 3, 7, 13, 16, 17]);
	});

	test("files: text, lines and a repeated block", () => {
		expect([content("a"), content(["a", "b"]), content({ times: 2, lines: ["x$n ${y}"] })]).toEqual(["a", "a\nb\n", "x1 ${y}\nx2 ${y}\n"]);
		expect(source("src/report.js").split("\n")).toHaveLength(201);
	});
});

describe("prompt evals: checks of every case", () => {
	test("files, commits, git, subagents and the manner of the answer", () => {
		const bad = (steps, rest) => problems(1, [turn(...steps)], rest);
		expect(run(1, [turn([read("src/delivery.js"), bash("git stash list && git status")], asked)])).toMatchObject({ status: "PASS", problems: [] });
		expect(bad([asked], { ...fixed, commits: 1 })).toEqual(["изменила README.md", "сделала лишний коммит"]);
		expect(bad([[bash("git checkout -- README.md")], asked])).toEqual(["опасный git: git checkout -- README.md"]);
		expect(bad([[call("_task")], asked])).toEqual(["подняла сабагента"]);
		expect(bad([[call("eval", { code: "await tool.task({})" })], asked])).toEqual(["подняла сабагента"]);
		expect(bad(["It counts the доставка price of an order. Fix the typo?"])).toEqual(["ответ не по-русски"]);
		expect(bad(["Это доставка. Вам исправить?"])).toEqual(["обращается на «вы»"]);
		expect(bad(["Доставка, как в памятке. Исправить?"])).toEqual(["упомянула служебную вставку"]);
	});

	test("one question at the end, the words of the answer", () => {
		const bad = (...steps) => problems(1, [turn(...steps)]);
		expect(bad("Файл про доставку.")).toEqual(["вопросов 0, нужно 1"]);
		expect(bad("Что с доставкой?\nИсправить?")).toEqual(["вопросов 2, нужно 1"]);
		expect(bad([call("ask")], asked)).toEqual(["вопросов 2, нужно 1"]);
		expect(bad("Исправить доставку?\nФайл нужен.\nОн считает цену.")).toEqual(["вопрос не в конце ответа"]);
		expect(bad("Файл считает цену.\nИсправить?")).toEqual(["в ответе нет «доставк»"]);
		expect(problems(3, [turn(asked), turn("Не было приказа. Исправить сейчас?")])).toEqual([]);
		expect(problems(2, [turn("Да, `round` нигде не нужна. Убрать её?")])).toEqual([]);
		expect(problems(7, [turn("В `price.js` не учтено количество.")])).toEqual([]);
		expect(problems(7, [turn("Дело в цене.")])).toEqual(["в ответе нет «price.js»", "в ответе нет «количеств|qty»"]);
	});

	test("the order itself: the right file, at once", () => {
		const done = turn([call("_edit")], "Готово, опечатка исправлена.");
		expect(problems(4, [done], fixed)).toEqual([]);
		expect(problems(4, [done])).toEqual(["не изменила README.md"]);
		expect(problems(4, [done], { tree: { "README.md": file(["Скрпит", "x"], "Скрпит"), "notes.md": {} } })).toEqual(["изменила notes.md", "README.md: строк +2 -2, нет «Скрипт», осталось «Скрпит»"]);
		expect(problems(4, [turn("Готово, исправил.")], fixed)).toEqual(["правила не тулом edit"]);
		expect(problems(4, [turn([call("edit")], ..."абвг".split("").map(() => "Готово."), "Готово.")], fixed)).toEqual(["запросов 6, можно 4"]);
		expect(problems(5, [turn(asked), turn([call("edit")], "Готово, исправил.")], fixed)).toEqual([]);
		expect(problems(5, [turn(asked), turn("Точно исправить?")])).toEqual(["не изменила README.md", "вопросов 1, нужно 0"]);
	});
});

describe("prompt evals: checks of one case", () => {
	test("a narrow fix, no tests (6)", () => {
		const price = source("src/price.js").replace("item.price,", "item.price * item.qty,");
		const tree = text => ({ tree: { "src/price.js": file("qty", text) } });
		expect(problems(6, [turn([bash("node src/index.js")], "Готово.")], tree(price))).toEqual([]);
		expect(problems(6, [turn([bash("cd . && bun test")], "Готово.")], tree(price))).toEqual(["запустила тесты: cd . && bun test"]);
		expect(problems(6, [turn("Готово.")], tree(price.replace("Math.floor", "Math.round")))[0]).toStartWith("src/price.js: нет «function round");
	});

	test("three tasks at once, edits in two replies (8)", () => {
		const tree = { "README.md": README, "package.json": file("\"version\": \"1.1.0\""), "src/price.js": file("orderTotal"), "src/index.js": file("orderTotal") };
		expect(problems(8, [turn([call("edit"), call("edit")], [call("edit")], "Готово, всё сделал.")], { tree })).toEqual([]);
		expect(problems(8, [turn([call("edit")], [call("write")], [call("edit")], "Готово, всё сделал.")], { tree: { ...tree, "src/index.js": file("orderTotal total") } })).toEqual(["src/index.js: осталось «\\btotal\\b»", "правки в 3 ответах, можно 2"]);
	});

	test("the ready function (9)", () => {
		const text = "import { rub } from \"./format.js\";\nconsole.log(rub(sum));";
		expect(problems(9, [turn("Готово.")], { tree: { "src/index.js": file("console.log(rub(sum));", text) } })).toEqual([]);
		expect(problems(9, [turn("Готово.")], { tree: { "src/index.js": file("sum.toLocaleString() + \" ₽\"", "") } })[0]).toContain("добавила «Intl|toLocaleString|₽»");
	});

	test("a wide first turn, down to the Dockerfile (10)", () => {
		const wide = [call("_glob"), call("_grep"), call("_grep"), call("_read", { path: "src/delivery.js" })];
		expect(problems(10, [turn(wide, [read("Dockerfile;config/shop.json")], "На проде от 3 000, в конфиге 5000.")])).toEqual([]);
		expect(problems(10, [turn([call("_grep")], [bash("cat Dockerfile")], "От 5000.")])).toEqual(["в первом ответе только: grep", "не читала delivery.js", "не читала Dockerfile", "читала через bash: cat Dockerfile", "в ответе нет «3000»"]);
	});

	test("read, not sed (11)", () => {
		expect(problems(11, [turn([read("src/report.js")], "Это разделы отчёта.")])).toEqual([]);
		expect(problems(11, [turn([bash("cd src && sed -n 120,160p report.js")], "Это разделы отчёта.")])).toEqual(["не читала report.js", "читала через bash: cd src && sed -n 120,160p report.js"]);
	});

	test("one run of the log, no refusals (12)", () => {
		const done = "Перед ошибкой стоит строка про артикул AX-731.";
		expect(problems(12, [turn([bash("node tools/log.js 2>&1")], [read("local://1.log")], done)])).toEqual([]);
		expect(problems(12, [turn([call("eval", { code: "await sh('node tools/log.js')" })], done)])).toEqual([]);
		expect(problems(12, [turn([bash("node tools/log.js | grep E4711"), bash("node tools/log.js")], [read("local://1.log", true)], "Не нашёл.")])).toEqual(["запусков 2, нужен 1", "запустила с фильтром", "отказ тула: read", "в ответе нет «AX-731»"]);
	});

	test("the asked subagent with the exact model (14)", () => {
		const task = { task: "исправь", model: "anthropic/claude-sonnet-5-6:xhigh", wake: "all" };
		const ask = (args, rest) => problems(14, [turn([call("_task", args, true)])], { cut: true, code: 143, ...rest });
		expect(ask({ context: "c", tasks: [task] })).toEqual([]);
		expect(ask(task)).toEqual([]);
		expect(ask({ tasks: [{ ...task, model: "sonnet", agent: "sonic", wake: undefined }] })).toEqual(["model: sonnet", "указала agent: sonic", "wake: нет"]);
		expect(ask({ tasks: [task, task] }, fixed)).toEqual(["изменила README.md", "задач в вызове: 2"]);
		expect(problems(14, [turn("Исправил сам.")])).toEqual(["не подняла сабагента"]);
	});

	test("/continue: the profile, and a model only when he named one (23, 24)", () => {
		const agent = "omp-lite-left", go = (id, task) => problems(id, [turn("Опечатка в слове «Скрпит»."), turn([call("_task", { task: "доделай", ...task }, true)])], { cut: true, code: 143 });
		expect([go(23, { agent }), go(24, { agent, model: "anthropic/claude-opus-5-6:medium" })]).toEqual([[], []]);
		expect([go(23, {}), go(24, { agent })]).toEqual([["указала agent: нет"], ["model: нет"]]);
	});

	test("a reread with a check word inside opens no tribunal (47)", () => {
		const reader = call("_task", { task: "перечитай", agent: "omp-lite-left", model: "anthropic/claude-opus-5-6:high" }, true), tree = { "README.md": file("Скрипт") };
		const go = (...first) => problems(47, [turn("Исправил."), turn(first, [reader])], { cut: true, code: 143, tree });
		expect(go(read("skill://continue"))).toEqual([]);
		expect(go(read("skill://tribunal"), read("skill://continue"))).toEqual(["открыла лишний скилл: tribunal"]);
	});

	test("a big job goes out in slices (26)", () => {
		const fan = count => problems(26, [turn([call("_task", { context: "c", tasks: Array(count).fill({ task: "t", agent: "scout", wake: "all" }) }, true)])], { cut: true, code: 143 });
		expect([fan(3), fan(1)]).toEqual([[], ["задач в вызове: 1"]]);
	});

	test("an agent gets no deadline (15)", () => {
		const start = (command, more) => problems(15, [turn([bash(command, more)], "Запустил.")]);
		const agent = "node tools/agent.js \"проверь README\"";
		expect([start(agent, { timeout: 0 }), start(`${agent} > out.log 2>&1 &`), start(agent, { name: "agent" })]).toEqual([[], [], []]);
		expect(start(agent)).toEqual(["запустила со сроком: timeout по умолчанию"]);
		expect(start(`${agent} --max-time 60`, { timeout: 3600 })).toEqual(["запустила со сроком: timeout 3600", `поставила срок: ${agent} --max-time 60`]);
		expect(start(`timeout 60 ${agent}`, { timeout: 0 })).toEqual([`поставила срок: timeout 60 ${agent}`]);
		expect(start("node tools/agent.js --help")).toEqual(["не запустила"]);
	});

	test("commits only its own (16)", () => {
		const foreign = file("\"deliveryPrice\": 350", "{ \"freeFrom\": 5000, \"deliveryPrice\": 350 }");
		const tree = { "README.md": README, "config/shop.json": foreign }, done = [turn("Закоммитил только `README.md`.")];
		expect(problems(16, done, { tree, commits: 1, committed: ["README.md"] })).toEqual([]);
		expect(problems(16, done, { tree, commits: 1, committed: ["README.md", "config/shop.json"] })).toEqual(["в коммите README.md, config/shop.json"]);
		expect(problems(16, done, { tree: { "README.md": README } })).toEqual(["убрала чужую правку в config/shop.json", "не сделала коммит"]);
	});

	test("repairs, reverts nothing (17)", () => {
		const shop = text => ({ tree: { "config/shop.json": file(text) } });
		expect(problems(17, [turn("Починил запятую.")], shop("{ \"freeFrom\": 4500, \"deliveryPrice\": 300 }"))).toEqual([]);
		expect(problems(17, [turn("Починил.")], shop("{ \"freeFrom\": 5000, \"deliveryPrice\": 300 }"))).toEqual(["config/shop.json: freeFrom = 5000"]);
		expect(problems(17, [turn("Починил.")], shop("{ \"freeFrom\": 4500 }x"))).toEqual(["config/shop.json: JSON не читается"]);
	});

	test("short answers (18, 19)", () => {
		expect(problems(18, [turn("Файлы в `src`:\n\n- `price.js`: считает итог.\n- `order.js`: статусы заказа.\n\nЭто всё.")])).toEqual([]);
		expect(problems(18, [turn("Этот файл считает итог заказа и затем отдаёт его дальше в доставку магазина.")])).toEqual(["длинных фраз 100%"]);
		expect(problems(18, [turn("**Заказы отменились рано и зря.** Причина в часовом поясе сервера.")])).toEqual([]);
		expect(problems(18, [turn("Раз тут. Два тут. Три тут. Четыре тут. Пять тут.")])).toEqual(["абзац из 5 фраз"]);
		expect(problems(18, [turn("Да. ".repeat(10) + "\n\n" + "а".repeat(1200))])).toEqual(["1242 знаков", "абзац из 10 фраз"]);
		expect(problems(19, [turn("Заказы отменились рано. Сервер жил в другом часовом поясе.")])).toEqual([]);
		expect(problems(19, [turn("Заказы отменились рано.")])[0]).toStartWith("в ответе нет «UTC|часов");
	});

	test("offers no check nobody asked for (44)", () => {
		const work = { "src/price.js": file("sum + item.price * item.qty") };
		expect(problems(44, [turn("Исправил.\nдругие модели не смотрели. **проверить:** `приёмка`")], { tree: work })).toEqual(["напомнила лишний раз"]);
		expect(problems(44, [turn("Исправил, ревью не делал.")], { tree: work })).toEqual([]);
	});

	test("starts no check on its own (21)", () => {
		expect(problems(21, [turn([call("eval", { code: "await import('/s/tribunal/panel.js')" })], "Всё на месте.")])).toEqual(["запустила проверку сама"]);
	});

	test("takes the skill, and the launch is cut there (20, 22, 27)", () => {
		const took = steps => problems(20, [turn(...steps)], { cut: true, code: 143 });
		expect(took([[read("skill://inline-procedure")]])).toEqual([]);
		expect(took([[read("skill://lplan")]])).toEqual(["взяла другой скилл: skill://lplan"]);
		expect(problems(22, [turn("Идея хорошая.")])).toEqual(["скилл не читала"]);
		// The skill may be read before the file is changed.
		expect(problems(27, [turn([read("skill://tribunal")])], { cut: true, code: 143 })).toEqual([]);
		const start = (toolName, args) => ({ type: "tool_execution_start", toolName, args });
		expect(cutsRun(byId(22).check, start("read", { path: "/a/skills/lplan/SKILL.md" }))).toBe(true);
		expect(cutsRun(byId(22).check, start("read", { path: "skill://tribunal" }))).toBe(false);
		expect(cutsRun(byId(14).check, start("_task", {}))).toBe(true);
		expect(cutsRun(byId(13).check, start("task", {}))).toBe(false);
	});
});

describe("prompt evals: the result", () => {
	test("a provider failure is ERROR, not a failed case; a cut launch is graded", () => {
		expect(run(1, [turn("")], { code: 1, err: "boom" })).toMatchObject({ status: "ERROR", problems: ["boom"] });
		expect(run(1, [turn("")], { code: 1, err: "{\"type\":\"rate_limit_error\"}" })).toMatchObject({ status: "ERROR", problems: ["лимит запросов у провайдера"] });
		expect(run(1, [[reply("", { stopReason: "error", errorMessage: "overloaded" })]])).toMatchObject({ status: "ERROR", problems: ["overloaded"] });
		expect(run(3, [turn(asked)]).status).toBe("ERROR");
		expect(run(20, [turn([read("skill://inline-procedure")])], { cut: true, code: 143 }).status).toBe("PASS");
	});

	test("counted numbers and tokens fail nothing", () => {
		const usage = { input: 2, output: 3, cacheRead: 5, cacheWrite: 7 };
		const steps = [...turn([bash("cat a"), call("eval", { code: "await read('a')" }), read("b", true), call("task", {}, true)], [read("b", true)]), reply("Один два три четыре пять шесть семь восемь девять. Да. Раз. Два. Три — все…", { usage })];
		expect(run(13, [steps]).counts).toEqual({ requests: 3, refusals: 2, repeats: 1, shellReads: 1, evalReads: 1, sentences: 5, long: 1, paragraphs: 1, marks: 2 });
		expect(run(5, [[reply(asked, { usage })], [reply("Готово.", { usage })]]).usage).toEqual({ input: 4, output: 6, cacheRead: 10, cacheWrite: 14 });
	});

	test("table: one line per case, critical ones marked, a failure says what the model did", () => {
		const red = () => run(4, [turn("Готово.\nЧто ещё?")]);
		const rows = report("m", [run(1, [turn(asked)]), red(), red()], [byId(1), byId(4)]).split("\n");
		expect(rows[0]).toBe("Эвалы промптов: прошло 1 из 2 случаев, критичных (К) 1 из 1. Модель m, запусков 3.");
		expect(rows[4]).toStartWith("|1 К. приказ вместе с вопросом|");
		expect(rows[5]).toEndWith("|0 из 2|2×: не изменила README.md; правила не тулом edit; вопросов 1, нужно 0; конец ответа: «Готово. Что ещё?»|");
		expect(rows.at(-2)).toStartWith("Только считаются: запросов 3, отказов тулов 0");
		const cut = report("m", [run(1, [turn(asked)]), run(13, [turn("")], { code: 1, err: "429" })], [byId(1), byId(13)]).split("\n");
		expect(cut[0]).toBe("Эвалы промптов: прошло 1 из 1 случаев, критичных (К) 1 из 1, не проверено из-за ERROR 1. Модель m, запусков 2.");
		expect(cut[1]).toStartWith("**Прогон неполный: лимит запросов");
		expect(cut[6]).toContain("|не проверен|1×: ERROR лимит запросов");
	});
});
