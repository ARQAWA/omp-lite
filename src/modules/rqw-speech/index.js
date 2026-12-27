// Reads the last answer aloud: Silero makes the sound, ffplay plays it while it is being made.
import data from "./rqw-speech.json";
import toSpeech from "./text.js";

const { keys, description, folder, rate, tempo } = data;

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
		// The binary of OMP runs a script as plain Bun with this variable.
		const voice = Bun.spawn([process.execPath, `${import.meta.dir}/speak.js`], {
			env: { ...process.env, BUN_BE_BUN: "1" },
			// No voice on this machine: the start fails and OMP shows it.
			cwd: `${process.env.HOME}/${folder}`,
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
