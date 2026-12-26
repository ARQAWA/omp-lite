// Reads the last answer aloud: Silero makes the sound, ffplay plays it while it is being made.
import data from "./rqw-speech.json";
import toSpeech from "./text.js";

const { keys, description, python, model, speaker, rate, tempo } = data;
const home = path => `${process.env.HOME}/${path}`;

function textOf({ message }) {
	if (message?.role !== "assistant") return "";
	return message.content.filter(part => part.type === "text").map(part => part.text).join("\n").trim();
}

export default function speech(pi) {
	let running = [];
	const stop = () => running.forEach(program => program.kill());
	const press = async ctx => {
		if (running.length) return stop();
		const answer = ctx.sessionManager.getBranch().map(textOf).findLast(Boolean);
		const voice = Bun.spawn([home(python), `${import.meta.dir}/speak.py`, home(model), speaker, `${rate}`], {
			stdin: new Blob([toSpeech(answer)]),
			stdout: "pipe",
			stderr: "ignore",
		});
		const sound = ["-f", "f32le", "-sample_rate", `${rate}`, "-ch_layout", "mono"];
		const player = Bun.spawn(["ffplay", "-nodisp", "-autoexit", ...sound, "-af", `atempo=${tempo}`, "-i", "pipe:0"], {
			stdin: voice.stdout,
			stdout: "ignore",
			stderr: "ignore",
		});
		running = [voice, player];
		await player.exited;
		running = [];
	};
	for (const key of keys) pi.registerShortcut(key, { description, handler: press });
	pi.on("session_shutdown", stop);
}
