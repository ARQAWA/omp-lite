import { expect, mock, test } from "bun:test";
mock.module("@oh-my-pi/pi-coding-agent/slash-commands/helpers/active-oauth-account", () => ({ sessionActiveAccount: (auth, provider, id) => auth?.oauth.identity(provider, id), reportMatchesActiveAccount: (report, account) => report.metadata?.email === account.email && report.metadata?.orgId === account.orgId }));
const { default: subscriptions } = await import("../../../../src/modules/rqw-harness-interface/subscriptions.js");
const report = (provider, windows, metadata) => ({ provider, metadata, limits: windows.map(([id, value, scope = { shared: true }]) => ({ scope, window: { id }, amount: { remainingFraction: value } })) });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function mount(read, override = {}) {
	const handlers = {}, painted = []; let tick, interval;
	subscriptions({ on: (name, fn) => handlers[name] = fn, logger: { warn: () => {} } });
	const ctx = { mode: "tui", hasUI: true, agent: { kind: "main" }, modelRegistry: { authStorage: { usage: { reports: read } } }, ui: { setStatus: (key, value) => painted.push([key, value]) }, setInterval: (fn, ms) => { tick = fn; interval = ms; }, ...override };
	handlers.session_start({}, ctx);
	return { painted, tick: () => tick(), interval };
}

test("main TUI shows what is left of the active account's shared windows, never a model limit, and clears what is gone", async () => {
	const active = { email: "a", orgId: "one" }, other = { email: "a", orgId: "two" };
	let reports = [report("anthropic", [["7d", .414]], active), report("anthropic", [["7d", .82]], other), report("openai-codex", [["7d", .99, { shared: true, tier: "spark" }], ["7d", .62]]), report("opencode-go", [["7d", .73], ["monthly", .84]])];
	const authStorage = { oauth: { identity: (provider, id) => provider === "anthropic" && id === "s" ? active : undefined }, usage: { reports: async () => reports } };
	const m = mount(undefined, { modelRegistry: { authStorage }, sessionManager: { getSessionId: () => "s" } }); await flush();
	expect(m.interval).toBe(300000);
	expect(m.painted).toEqual([["10-cc", "CC 41%"], ["20-cx", "CX 62%"], ["30-go", "Go 73%/84%"]]);
	reports = [report("anthropic", [["7d", .82]], other), report("opencode-go", [["monthly", .5]])];
	m.tick(); await flush();
	expect(m.painted.slice(3)).toEqual([["10-cc", undefined], ["20-cx", undefined], ["30-go", "Go 50%"]]);
});

test("failed and overlapping reads leave marks intact; other sessions do not read", async () => {
	let resolve, reject, reads = 0;
	const m = mount(() => { reads++; return new Promise((ok, fail) => { resolve = ok; reject = fail; }); });
	m.tick(); expect(reads).toBe(1); resolve([]); await flush();
	m.tick(); reject(new Error("offline")); await flush(); expect(m.painted).toHaveLength(3);
	m.tick(); expect(reads).toBe(3);
	for (const override of [{ mode: "print" }, { hasUI: false }, { agent: { kind: "sub" } }]) {
		const read = mock(() => ""); mount(read, override); expect(read).not.toHaveBeenCalled();
	}
});
