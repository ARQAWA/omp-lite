// Silero v5 knows Russian letters only and silently drops the rest: numbers and English words are spelled in Russian here.
// Markdown marks need no care, Silero drops them itself.
import data from "./rqw-speech.json";

const { ones, tens, hundreds, thousands } = data.numbers;
const plural = new Intl.PluralRules("ru");

function number(n) {
	const rest = part => n % part ? ` ${number(n % part)}` : "";
	if (n < 20) return ones[n];
	if (n < 100) return tens[Math.floor(n / 10)] + rest(10);
	if (n < 1000) return hundreds[Math.floor(n / 100)] + rest(100);
	const count = Math.floor(n / 1000);
	const spoken = number(count).replace(/один$/, "одна").replace(/два$/, "две");
	return `${spoken} ${thousands[plural.select(count)]}${rest(1000)}`;
}

function english(word) {
	const lower = word.toLowerCase();
	const abbreviation = !/[aeiouy]/.test(lower) || (word.length <= 4 && word === word.toUpperCase());
	if (abbreviation) return [...lower].map(letter => data.names[letter]).join(" ");
	return data.sounds.reduce((text, [from, to]) => text.replaceAll(from, to), lower)
		.replace(/([^aeiouаеиоуы])e$/, "$1")
		.replace(/[a-z]/g, letter => data.letters[letter]);
}

export default answer => answer
	.replace(/```[\s\S]*?```/g, "")
	.replace(/https?:\/\/\S+/g, "")
	// A path to a file is the name of the file.
	.replace(/[~\w.@+/-]*\/([\w@+-]*\.[a-z]\w*)/g, "$1")
	// A commit or a session id.
	.replace(/\b(?=[a-f]*\d)(?=\d*[a-f])[\da-f]{7,}\b/g, data.hash)
	.replace(/([a-z])(?=[A-Z])/g, "$1 ")
	.replace(/([A-Za-z\d])[._/:-](?=[A-Za-z\d])/g, "$1 ")
	.replaceAll("%", data.percent)
	.replace(/\d+/g, digits => ` ${number(Number(digits))} `)
	.replace(/[A-Za-z]+/g, english)
	// Silero fails on a line without a Russian letter.
	.split("\n").filter(line => /[а-я]/i.test(line)).join("\n");
