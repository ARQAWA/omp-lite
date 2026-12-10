// RQW voice dictation, OMP 19.4.11. The native dictation records the voice, draws the icon and inserts the text.
// This extension makes Soniox its transcriber.
// Marked workaround: OMP 19.4.11 has no transcription hook for extensions. The native dictation posts the recording to
// `<baseUrl>/audio/transcriptions` of the dictation model through the global `fetch`
// (packages/ai/src/transcription/openai-transcriptions.ts), so the global `fetch` is wrapped: that one request is
// answered here by Soniox, every other request goes to the native `fetch` unchanged.
import { readFile } from "node:fs/promises";
import data from "./stt.windows.json";

const ENDPOINT = `${data.soniox.baseUrl}/audio/transcriptions`;

// The variable wins. Else the key file that the stt config of the VDI tab (PI_STT_CONFIG) names.
async function readKey(env) {
	const fromEnv = env.SONIOX_API_KEY?.trim();
	if (fromEnv) return fromEnv;
	const file = env.PI_STT_CONFIG && JSON.parse(await readFile(env.PI_STT_CONFIG, "utf8")).provider.apiKeyFile;
	const key = file && (await readFile(file, "utf8").catch(() => "")).trim();
	if (!key) throw new Error(data.texts.noKey + (file || "SONIOX_API_KEY"));
	return key;
}

// Soniox async: upload, order, poll, read, delete. The recognition settings come from the JSON as they are.
async function transcribe(audio, key, signal, request) {
	const { baseUrl, pollMs, timeoutMs, ...settings } = data.soniox, headers = { Authorization: `Bearer ${key}` };
	// One deadline covers every request and every body.
	signal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
	const call = async (path, init = {}) => {
		const response = await request(baseUrl + path, { ...init, headers: { ...headers, ...init.headers }, signal });
		if (!response.ok) throw new Error(`Soniox ${response.status}: ${(await response.text()).slice(0, 200)}`);
		return response.json();
	};
	const drop = path => request(baseUrl + path, { method: "DELETE", headers, signal: AbortSignal.timeout(5000) }).catch(() => {});
	const form = new FormData();
	form.append("file", new Blob([audio], { type: "audio/wav" }), "rec.wav");
	const file = await call("/v1/files", { method: "POST", body: form });
	let job;
	try {
		job = await call("/v1/transcriptions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...settings, file_id: file.id }) });
		for (; ; await new Promise(done => setTimeout(done, pollMs))) {
			const { status, error_message } = await call(`/v1/transcriptions/${job.id}`);
			if (status === "completed") break;
			if (status === "error") throw new Error(`Soniox: ${error_message}`);
		}
		return (await call(`/v1/transcriptions/${job.id}/transcript`)).text.trim();
	} finally {
		if (job) await drop(`/v1/transcriptions/${job.id}`);
		await drop(`/v1/files/${file.id}`);
	}
}

export default function voice(pi, env = process.env) {
	pi.registerProvider("soniox", { baseUrl: data.soniox.baseUrl, apiKey: "SONIOX_API_KEY", api: "openai-transcriptions", models: [{ id: data.soniox.model }] });
	const native = globalThis.fetch;
	// The factory runs in every session of the process: the wrapper is put on once.
	if (native.soniox) return;
	const wrapped = async (input, init) => {
		if (String(input?.url ?? input) !== ENDPOINT) return native(input, init);
		return Response.json({ text: await transcribe(init.body.get("file"), await readKey(env), init.signal, native) });
	};
	wrapped.preconnect = native.preconnect;
	wrapped.soniox = true;
	globalThis.fetch = wrapped;
}
