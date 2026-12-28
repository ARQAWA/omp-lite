---
name: web-discovery
description: "Explore a live site for the best route to a goal, or record the owner's own walk, and leave a checked route file. Starts only by the owner's order."
hide: true
---

# Web discovery

Just opening or reading a page, or talk about these words, is not this. The project has its own discovery skill for this site: use that one. Otherwise close this and go on with his message.

The result is a route: facts, not a click log. When it is ready, stop: a skill, a script or an autotest from it is his separate order.

## Limits

They bind you and the helper.
- **Look freely:** pages, menus, forms, search, temporary filters that save nothing.
- **Stop before** anything that changes data (the cart too), submits a form with consequences, changes settings or costs money, and before anything whose consequence is unclear. Each needs his "да" for exactly that action. Free is not harmless.
- Login, captcha, a code from a message: he does it himself. HTTP 429 or a block: stop, never retry around it.
- Never store or repeat passwords, codes, tokens or payment data. Name the field, not its value. Collect only what the goal needs.

## Browser

- His Chrome: `browser.open({ name, app: "relay" })` opens your own new tab with his logins. Never take, move or close his tabs. No relay: tell him, never switch browsers yourself.
- He said "в чистом браузере": `app: "chromium"`.

## Run

1. Goal, start page and the sign of success come from his words; ask only for what is missing. A file for this goal is already in `~/web-discovery/`: start from it.
2. "Смотри, как я делаю": first **Watch**. He only wants his walk recorded: write the route from the recording, then the helper makes the clean walk.
3. One `task` with one helper, model `anthropic/claude-sonnet-5-6:medium` or the one he named; refused: tell him, no substitute. You do not walk the site. The task holds the goal, the start page, the sign of success, the browser as an exact `app`, his "да" if there is one, the recording if there is one, the route path, and: "Read `skill://web-discovery/SKILL.md`: **Limits**, **Browser** and **Walk** are your job."
4. The helper stopped before an action: tell him what the button does and what follows, ask for that one action. His "да": send it to the same helper with `write agent://<id>`.
5. Check the route file against the helper's evidence and his goal; a gap goes back to the same helper. Then tell him in a few lines: the best route and why, where he is needed, what is unknown, the path of the file.

## Walk

1. Look for the ways to the goal: `observe`, `form`, menus, direct URLs, and `requests()` for what the page itself calls. Compare them by steps, waiting and risk.
2. For each step learn when the control is ready: visible is not ready, check `isEnabled` and what it waits for. Wait for that sign, never for a fixed pause.
3. Take the best route, cut the needless steps, write the file.
4. **Clean walk:** a new tab, from the start, only by the file, once, up to the first action that needs his "да". A step broke: fix the file and walk again. No other repeats.
5. Close your tabs. Return the path of the file, what the clean walk showed at each step, and the action you stopped before.

## Watch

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
He is done: `(await tab.console()).entries` with `WD ` in the text are his clicks, `ts` gives the waiting; `await tab.requests()` gives the answers of the site (method, address without its query, status), the last 200. Open the body of an answer only when the goal needs it, never on a login or payment page. The recorder keeps no typed values: ask him for a choice that matters. A click in another tab is not recorded: ask about the gap. Then close the tab.

## Route file

`~/web-discovery/<site>/<goal>.md`, in his language, never in the project:
- goal, date, browser, start state (login, region, what must be there), sign of success;
- the route: per step the page, the control (role and name, then a stable selector), when it is ready, what follows, how long it took;
- required fields, forks, errors seen and their cause;
- actions that need his "да" and what each does;
- why this route is the best, what was cut, where a person is needed, what can be automated;
- checked by the clean walk, and unknown.
