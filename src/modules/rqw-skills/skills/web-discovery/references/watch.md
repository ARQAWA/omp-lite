# Watch

You do this yourself: the helper's tab would close before he comes back. In a clean browser open it with `app: "chromium", headed: true`: he needs to see the window. Run it once, then ask him to walk in this tab and to say when he is done.
```js
const tab = await browser.open({ name: "watch", app: "relay", persist: true });
await tab.addInitScript(`(() => {
	const log = console.debug.bind(console);
	const note = (act, event) => {
		if (!event.isTrusted) return;
		const from = event.composedPath()[0];
		const el = from.closest?.("a,button,input,select,textarea,label,summary,[role],[onclick]") ?? from;
		const field = act === "submit" || el.isContentEditable || el.matches?.("input,select,textarea");
		log("WD " + JSON.stringify({
			act, page: location.origin + location.pathname, tag: el.localName, role: el.getAttribute?.("role"), type: el.type,
			id: el.id, testid: el.dataset?.testid, name: el.getAttribute?.("aria-label") ?? el.labels?.[0]?.innerText ?? el.name,
			text: field ? undefined : el.innerText?.trim().slice(0, 80).replace(/^\\d$/, "#"),
		}));
	};
	for (const act of ["click", "change", "submit"]) addEventListener(act, event => note(act, event), true);
})()`);
await tab.console();
await tab.goto("<start page>");
```
He is done: `(await tab.console()).entries` with `WD ` in the text are his clicks, `ts` gives the waiting; `await tab.requests()` gives the answers of the site (method, address without its query, status), the last 200. The recorder keeps no typed values: ask him for a choice that matters. A click in another tab is not recorded: ask about the gap. Then close the tab.
