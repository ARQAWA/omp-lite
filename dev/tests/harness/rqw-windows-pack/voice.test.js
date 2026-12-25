import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import voice from "../../../../src/modules/rqw-windows-pack/voice/index.js";

const { fetch: nativeFetch, setTimeout: nativeTimeout } = globalThis;
afterEach(() => Object.assign(globalThis, { fetch: nativeFetch, setTimeout: nativeTimeout }));

// The extension on a fake OMP. The native `fetch` is a fake Soniox: it records every request, and the text is there
// only after the second status answer.
function world(env) {
	const w = { calls: [], providers: {} };
	let polls = 0;
	globalThis.setTimeout = done => queueMicrotask(done);
	globalThis.fetch = async (url, init = {}) => {
		w.calls.push([String(url), init]);
		const route = (init.method ?? "GET") + " " + new URL(url).pathname;
		if (route === "POST /v1/files") return Response.json({ id: "f1" });
		if (route === "POST /v1/transcriptions") return Response.json({ id: "t1" });
		if (route === "GET /v1/transcriptions/t1") return Response.json({ status: ++polls > 1 ? "completed" : "processing" });
		if (route === "GET /v1/transcriptions/t1/transcript") return Response.json({ text: polls > 1 ? " привет " : "" });
		return Response.json({});
	};
	voice({ registerProvider: (name, config) => (w.providers[name] = config) }, env);
	// What OMP sends for a recording: the multipart request of its OpenAI transcription client.
	w.dictate = async () => {
		const form = new FormData();
		form.append("file", new File(["sound"], "dictation.wav", { type: "audio/wav" }));
		const response = await fetch("https://api.soniox.com/audio/transcriptions", { method: "POST", body: form, signal: new AbortController().signal });
		return response.json();
	};
	return w;
}

test("Soniox transcribes the recording of the OMP dictation and keeps nothing of it", async () => {
	const w = world({ SONIOX_API_KEY: "key" });
	expect(w.providers).toMatchObject({ soniox: { baseUrl: "https://api.soniox.com", api: "openai-transcriptions", models: [{ id: "stt-async-v6" }] } });
	expect(await w.dictate()).toEqual({ text: "привет" });
	const [[, upload], [, order]] = w.calls;
	expect(await upload.body.get("file").text()).toBe("sound");
	expect(JSON.parse(order.body)).toMatchObject({ model: "stt-async-v6", file_id: "f1" });
	const deleted = w.calls.filter(([, init]) => init.method === "DELETE").map(([url]) => url);
	expect(deleted).toEqual(["https://api.soniox.com/v1/transcriptions/t1", "https://api.soniox.com/v1/files/f1"]);
});

test("every other request of the process reaches the native fetch unchanged", async () => {
	const w = world({ SONIOX_API_KEY: "key" });
	await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": "model" }, body: "prompt" });
	expect(w.calls).toEqual([["https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": "model" }, body: "prompt" }]]);
});

test("the Soniox key comes from the variable, else from the key file, read for every recording", async () => {
	const dir = mkdtempSync(join(tmpdir(), "rqw-voice-test-"));
	const file = join(dir, "key.txt");
	writeFileSync(join(dir, "stt.json"), JSON.stringify({ provider: { apiKeyFile: file } }));
	const env = { PI_STT_CONFIG: join(dir, "stt.json") };
	const w = world(env);
	writeFileSync(file, " first\n");
	await w.dictate();
	writeFileSync(file, "second");
	await w.dictate();
	env.SONIOX_API_KEY = "variable";
	await w.dictate();
	const uploads = w.calls.filter(([url]) => url === "https://api.soniox.com/v1/files");
	expect(uploads.map(([, init]) => init.headers.Authorization)).toEqual(["Bearer first", "Bearer second", "Bearer variable"]);
});
