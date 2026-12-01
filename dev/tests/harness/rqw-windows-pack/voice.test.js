import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import data from "../../../../src/modules/rqw-windows-pack/voice/stt.windows.json";
import voice from "../../../../src/modules/rqw-windows-pack/voice/index.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

// The extension on a fake OMP: the native `fetch` is one fake Soniox that records every request.
function world(env) {
	const w = { calls: [], providers: [] };
	globalThis.fetch = async (url, init = {}) => {
		const path = String(url).replace(data.soniox.baseUrl, ""), method = init.method ?? "GET";
		w.calls.push([method, path, typeof init.body === "string" ? JSON.parse(init.body) : undefined, init.headers?.Authorization]);
		const body = path === "/v1/files" ? { id: "f1" } : method === "POST" ? { id: "t1" } : path.endsWith("/transcript") ? { text: " привет " } : { status: "completed" };
		return new Response(JSON.stringify(body));
	};
	voice({ registerProvider: (...args) => w.providers.push(args) }, env);
	// What OMP sends for a recording: the multipart request of its OpenAI transcription client.
	w.dictate = () => {
		const form = new FormData();
		form.append("file", new File(["wav"], "dictation.wav", { type: "audio/wav" }));
		return fetch(`${data.soniox.baseUrl}/audio/transcriptions`, { method: "POST", body: form, signal: new AbortController().signal });
	};
	return w;
}

test("the extension registers Soniox as a transcription provider with the one model", () => {
	const [[name, config]] = world({}).providers;
	expect([name, config.api, config.models.map(model => model.id)]).toEqual(["soniox", "openai-transcriptions", ["stt-async-v6"]]);
});

test("the OMP transcription request is answered by Soniox; other requests reach the native fetch", async () => {
	const w = world({ SONIOX_API_KEY: "secret" });
	expect(await (await w.dictate()).json()).toEqual({ text: "привет" });
	const { baseUrl, pollMs, timeoutMs, ...settings } = data.soniox;
	expect(w.calls.map(call => call.slice(0, 2))).toEqual([["POST", "/v1/files"], ["POST", "/v1/transcriptions"], ["GET", "/v1/transcriptions/t1"], ["GET", "/v1/transcriptions/t1/transcript"], ["DELETE", "/v1/transcriptions/t1"], ["DELETE", "/v1/files/f1"]]);
	expect(w.calls[1].slice(2)).toEqual([{ ...settings, file_id: "f1" }, "Bearer secret"]);
	expect(settings).toMatchObject({ model: "stt-async-v6", language_hints: ["ru", "en"], enable_language_identification: true, enable_speaker_diarization: false });
	w.calls.length = 0;
	await fetch("https://example.com/other");
	expect(w.calls.map(call => call.slice(0, 2))).toEqual([["GET", "https://example.com/other"]]);
	// Every session of the process runs the factory: the wrapper is put on once.
	const once = globalThis.fetch;
	voice({ registerProvider() {} }, {});
	expect(globalThis.fetch).toBe(once);
});

test("the key comes from the variable, else from the key file of the tab, else the error names the file", async () => {
	const dir = mkdtempSync(join(tmpdir(), "rqw-voice-test-")), file = join(dir, "key.txt");
	writeFileSync(join(dir, "stt.json"), JSON.stringify({ provider: { apiKeyFile: file } }));
	const env = { PI_STT_CONFIG: join(dir, "stt.json") }, w = world(env);
	await expect(w.dictate()).rejects.toThrow(data.texts.noKey + file);
	writeFileSync(file, " from-file\n");
	await w.dictate();
	env.SONIOX_API_KEY = "from-env";
	await w.dictate();
	expect(w.calls.filter(call => call[1] === "/v1/files").map(call => call[3])).toEqual(["Bearer from-file", "Bearer from-env"]);
	await expect(world({}).dictate()).rejects.toThrow(data.texts.noKey + "SONIOX_API_KEY");
});
