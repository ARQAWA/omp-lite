import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import data from "../../../../src/modules/rqw-speech/rqw-speech.json";

const HOME = mkdtempSync(join(tmpdir(), "rqw-speech-"));
afterEach(() => rmSync(HOME, { recursive: true, force: true }));

const LETTERS = " |~+.,абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
const TABLE = {
	letters: Object.fromEntries([...LETTERS].map((letter, i) => [letter, i + 1])),
	speakers: { xenia: 4 },
	groups: "моло мед>",
	exceptions: { окно: [3, -1] },
	homographs: { замка: ["з+амка", "замк+а"] },
	pieces: "[UNK] [CLS] [SEP] [HOMO] [/HOMO] ключ стен ##ы замка",
};
// The networks: a lock goes with the key, the letter groups name the vowel, the voice gives back the letters it was given.
const NETWORKS = `
const rows = ({ data, dims }) => Array.from({ length: dims[0] }, (_, i) => [...data.slice(i * dims[1], (i + 1) * dims[1])].map(Number));
const run = {
	homograph: ({ ids }) => ({ reading: { data: rows(ids).map(row => Number(row.includes(5))) } }),
	accent: ({ groups, mask }) => {
		const seen = rows(groups).map((row, i) => row.filter((_, j) => rows(mask)[i][j]));
		const has = (id, yes, no) => ({ data: seen.map(row => (row.includes(id) ? yes : no)) });
		return { stress: has(0, 2, 0), stressSure: has(0, 0.9, 0.8), yo: has(1, 1, 0), yoSure: has(1, 0.9, 0.1) };
	},
	speech: ({ ids, speaker }) => ({ sound: { data: Float32Array.from(speaker.data[0] === 4n ? ids.data : [], Number) } }),
};
exports.Tensor = class { constructor(type, data, dims) { Object.assign(this, { data, dims }); } };
exports.InferenceSession = { create: async path => ({ run: async input => run[path.match(/(\\w+)\\.onnx$/)[1]](input) }) };`;

test("every word reaches the voice with its stress: a homograph by its sentence, an exception by the list, the rest by the network", async () => {
	const runtime = join(HOME, data.folder, "node_modules/onnxruntime-node");
	mkdirSync(runtime, { recursive: true });
	writeFileSync(join(runtime, "index.js"), NETWORKS);
	writeFileSync(join(HOME, data.folder, "table.json"), JSON.stringify(TABLE));
	const speak = Bun.spawn([process.execPath, `${import.meta.dir}/../../../../src/modules/rqw-speech/speak.js`], {
		env: { ...process.env, HOME },
		stdin: new Blob(["Ключ замка.\nУ замка ключ.\n**Стены** замка, окно, актёр, мед, молоко."]),
	});
	const sound = [...new Float32Array(await new Response(speak.stdout).arrayBuffer())];
	expect(sound.map(id => LETTERS[id - 1] ?? "0").join("").split("0".repeat(7200))).toEqual([
		"|кл+юч замк+а.~",
		"|+у замк+а кл+юч.~",
		"|ст+ены з+амка, окн+о, акт+ёр, м+ёд, молок+о.~",
		"",
	]);
});
