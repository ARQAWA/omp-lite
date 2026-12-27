// Silero without Python: lines of text from stdin, raw mono f32le sound to stdout, line by line.
// The graphs and the table are made by dev/scripts/rqw-speech/convert.py.
import data from "./rqw-speech.json";

const { speaker, rate } = data;
const folder = `${process.env.HOME}/${data.folder}`;
const { InferenceSession, Tensor } = require(`${folder}/node_modules/onnxruntime-node`);
const table = await Bun.file(`${folder}/table.json`).json();
const numbers = list => new Map(list.split(" ").map((item, i) => [item, i]));
const groups = numbers(table.groups);
const open = name => InferenceSession.create(`${folder}/${name}.onnx`, { intraOpNumThreads: 4, logSeverityLevel: 3 });
const ints = (list, ...shape) => new Tensor("int64", BigInt64Array.from(list, BigInt), shape);

let homograph;
let pieces;

// The words of BERT: the longest known beginning, then the longest known rest.
function split(word) {
	const ids = [];
	for (let from = 0, to; from < word.length; from = to) {
		for (to = word.length; to > from; to--) {
			const id = pieces.get((from ? "##" : "") + word.slice(from, to));
			if (id === undefined) continue;
			ids.push(id);
			break;
		}
		if (to === from) return [pieces.get("[UNK]")];
	}
	return ids;
}

// Words that are written the same and read differently: BERT chooses by the whole line.
async function readHomographs(text) {
	const words = text.match(/[а-яё]+|[^а-яё\s]/g);
	const places = words.flatMap((word, i) => Object.hasOwn(table.homographs, word) ? [i] : []);
	if (!places.length) return text;
	pieces ??= numbers(table.pieces);
	homograph ??= await open("homograph");
	const ids = words.map(split);
	const [cls, sep, from, to] = ["[CLS]", "[SEP]", "[HOMO]", "[/HOMO]"].map(name => pieces.get(name));
	const lines = places.map(i => [cls, ...ids.slice(0, i).flat(), from, ...ids[i], to, ...ids.slice(i + 1).flat(), sep]);
	const { reading } = await homograph.run({
		ids: ints(lines.flat(), lines.length, lines[0].length),
		start: ints(lines.map(line => line.indexOf(from)), lines.length),
		end: ints(lines.map(line => line.indexOf(to)), lines.length),
	});
	let next = 0;
	return text.replace(/[а-яё]+/g, word => Object.hasOwn(table.homographs, word) ? table.homographs[word][reading.data[next++]] : word);
}

// Every other word: the list of exceptions, then the small network that knows groups of letters.
async function stress(text) {
	const words = text.match(/[^\s-]+/g).map(word => word.replace(/[^а-яё]/g, ""));
	const lists = words.map(word => {
		const whole = `<${word}>`;
		const parts = [1, 2, 3, 4].flatMap(size => Array.from({ length: Math.max(0, whole.length - size + 1) }, (_, i) => whole.slice(i, i + size)));
		return parts.map(part => groups.get(part)).filter(id => id !== undefined);
	});
	const longest = Math.max(...lists.map(list => list.length));
	const shape = [words.length, longest];
	const { stress, stressSure, yo, yoSure } = await accent.run({
		groups: ints(lists.flatMap(list => [...list, ...Array(longest - list.length).fill(0)]), ...shape),
		mask: new Tensor("float32", lists.flatMap(list => Array.from({ length: longest }, (_, i) => Number(i < list.length))), shape),
	});
	let next = 0;
	return text.replace(/[^\s-]+/g, (raw, from) => {
		const i = next++;
		const word = words[i];
		if (!word || raw.includes("+") || (word === "то" && text[from - 1] === "-")) return raw;
		if (raw.includes("ё")) return raw.replaceAll("ё", "+ё");
		const put = (at, letter = raw[at]) => `${raw.slice(0, at)}+${letter}${raw.slice(at + 1)}`;
		if (Object.hasOwn(table.exceptions, word)) {
			const [at, yoAt] = table.exceptions[word];
			return put(at, at === yoAt ? "ё" : undefined);
		}
		const places = [...raw.matchAll(/[аоуыэиеяёю]/g)].map(match => match.index);
		if (!places.length) return raw;
		const at = places[Number(stress.data[i])];
		const yoAt = [...raw.matchAll(/е/g)][Number(yo.data[i]) - 1]?.index;
		const letter = at !== undefined && yoAt === at && yoSure.data[i] > 0.5 ? "ё" : undefined;
		if (places.length === 1) return put(places[0], letter);
		return stressSure.data[i] > 0.5 && at !== undefined ? put(at, letter) : raw;
	});
}

const known = new RegExp(`[^${Object.keys(table.letters).join("").replace(/[-_~|]/g, "")}-]`, "g");
async function speak(line) {
	const text = line.toLowerCase().replaceAll("—", "–").replaceAll("‑", "-").replace(known, "").replace(/\s+/g, " ").trim();
	const ids = [...`|${await stress(await readHomographs(text))}~`].map(letter => table.letters[letter]);
	return (await speech.run({ ids: ints(ids, 1, ids.length), speaker: ints([table.speakers[speaker]], 1) })).sound.data;
}

const [speech, accent] = await Promise.all([open("speech"), open("accent")]);
for await (const line of console) {
	await Bun.write(Bun.stdout, await speak(line));
	await Bun.write(Bun.stdout, new Float32Array(rate * 0.3));
}
