import { cfgEnabledModels } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { jsx, signal } from "@oh-my-pi/pi-tui";
import data from "./model-picker.json";

const id = model => `${model.provider}/${model.id}`;
const same = (a, b) => !!a && !!b && id(a) === id(b);
const claude = model => model?.provider === "anthropic" || model?.identity?.class === "anthropic";
const levels = model => data.effortOrder.filter(level => !(claude(model) && level === "max") && model?.thinking?.efforts?.includes(level));
const tag = level => data.effortLabels[level];
const nearest = (model, effort) => {
	const list = levels(model);
	// `persistent` is not a depth: a model without it gets `high`, and no other level ever turns into it.
	const index = data.effortOrder.indexOf(effort === "persistent" && !list.includes(effort) ? "high" : effort);
	return list.filter(level => data.effortOrder.indexOf(level) <= (index < 0 ? 2 : index)).at(-1) ?? list[0];
};
// Top to bottom as the keys of `aliases`. A model without a key stands before the last two, Luna and Haiku.
const rank = model => {
	const order = Object.keys(data.aliases), at = order.indexOf(id(model));
	return at < 0 ? order.length - 2.5 : at;
};
const DIRECTION = { A: "up", B: "down", C: "right", D: "left" };
const size = text => [...text].length;
const cut = (text, width) => [...text].slice(0, Math.max(0, width)).join("");
const short = (text, width) => size(text) <= width ? text : width > 0 ? cut(text, width - 1) + "…" : "";
const label = model => (data.aliases[id(model)] ?? String(model.name || model.id))
	.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().replace(/^Claude /, "");
const color = (name, text) => {
	const hex = data.colors[name];
	return `\x1b[38;2;${parseInt(hex.slice(1, 3), 16)};${parseInt(hex.slice(3, 5), 16)};${parseInt(hex.slice(5, 7), 16)}m${text}\x1b[39m`;
};
const arrow = input => /^\x1b\[(?:1)?(?:;(\d+))?(?::(\d+))?([ABCD])$/.exec(input);
const enabled = (models, patterns) => {
	if (!Array.isArray(patterns) || !patterns.length) return models;
	const tests = patterns.map(pattern => new RegExp(`^${String(pattern).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`));
	return models.filter(model => tests.some(test => test.test(id(model))));
};

function picker(models, initial, initialEffort, initialMove, theme, done) {
	const filter = signal(""), selected = signal(initial), visible = signal(models);
	const effort = signal(nearest(initial, initialEffort) ?? (data.effortOrder.includes(initialEffort) ? initialEffort : "high"));
	let closed = false;
	const finish = value => { if (!closed) { closed = true; done(value); } };
	const refilter = () => {
		const list = models.filter(model => `${id(model)} ${model.name ?? ""} ${data.aliases[id(model)] ?? ""}`.toLowerCase().includes(filter().toLowerCase()));
		const next = list.find(model => same(model, selected())) ?? list[0];
		visible.set(list); selected.set(next);
		if (next && levels(next).length) effort.set(nearest(next, effort()));
	};
	const moveModel = step => {
		const next = visible()[visible().indexOf(selected()) + step];
		if (next) { selected.set(next); if (levels(next).length) effort.set(nearest(next, effort())); }
	};
	const moveEffort = step => {
		const list = levels(selected()), next = list[list.indexOf(effort()) + step];
		if (next) effort.set(next);
	};
	const move = { up: () => moveModel(-1), down: () => moveModel(1), left: () => moveEffort(-1), right: () => moveEffort(1) };
	move[initialMove]();
	const onKey = key => {
		if (closed || key.kind === "release") return false;
		const direction = /^(?:shift\+)?(up|down|left|right)$/.exec(key.id)?.[1];
		if (direction) move[direction]();
		else if (key.id === "enter" || key.id === "shift+enter") {
			if (selected()) finish({ model: selected(), effort: levels(selected()).length ? effort() : undefined });
		} else if (key.id === "escape" || key.id === "ctrl+c") finish();
		else if (key.id === "backspace" || key.id === "ctrl+backspace") { filter.set([...filter()].slice(0, -1).join("")); refilter(); }
		else if (key.text && !/[\u0000-\u001f\u007f-\u009f]/.test(key.text)) { filter.set(filter() + key.text); refilter(); }
		return true;
	};
	const paint = width => {
		if (width <= 0) return [];
		const cur = selected(), eff = effort(), visibleList = visible(), filterText = filter();
		const list = levels(cur).map(tag), needed = 3 + data.minName + size(list.join(" "));
		if (cur && needed > width) {
			const text = data.effortNeeds.replace("{n}", String(needed)), rows = [];
			for (let i = 0; i < size(text); i += width) rows.push(color("error", cut([...text].slice(i).join(""), width)));
			return rows;
		}
		const index = visibleList.indexOf(cur);
		const body = !visibleList.length ? [color("muted", cut(data.noModels, width)), "", "", "", ""] : [-2, -1, 0, 1, 2].map(offset => visibleList[index + offset]).map(model => {
			if (!model) return "";
			if (model !== cur) return cut("  ", width) + color("muted", short(label(model), width - 2));
			const names = levels(model), name = short(label(model), width - 3 - size(names.map(tag).join(" ")));
			const ladder = names.map(level => level === eff ? color(level, theme.bold(tag(level))) : color("dim", tag(level))).join(" ");
			return color("accent", cut("› ", width)) + theme.bold(name) + " " + ladder;
		});
		const actions = data.hintEnter + data.hintOk + data.hintEsc + data.hintCancel;
		const hint = width >= size(data.hintWide + actions) ? data.hintWide : width >= size(data.hintMedium + actions) ? data.hintMedium : "";
		return [
			color("accent", theme.bold(cut(data.title, width))), "", color("dim", cut(data.filterLabel + filterText, width)), ...body,
			hint ? color("dim", hint) + theme.bold(data.hintEnter) + color("dim", data.hintOk) + theme.bold(data.hintEsc) + color("dim", data.hintCancel) : color("dim", cut(data.hintShort, width)),
		];
	};
	return jsx("canvas", { paint, onKey });
}

export default function modelPicker(pi) {
	let generation = 0, unsubscribe, open = false;
	const start = (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		const owner = ++generation;
		open = false; unsubscribe?.(); unsubscribe = undefined;
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		unsubscribe = ctx.ui.onTerminalInput(input => {
			const key = arrow(input);
			if (open || !key || key[1] !== "2" || key[2] === "3") return;
			open = true;
			void (async () => {
				try {
					// OMP 19.8.8 model-api.ts lists models without enabledModels; session/model-controls.ts filters by cfgEnabledModels.
					const models = enabled(ctx.models.list(), cfgEnabledModels.get(settings)).toSorted((a, b) => rank(a) - rank(b));
					if (!models.length) return ctx.ui.notify(data.noModelsAvailable, "warning");
					const current = ctx.models.current() ?? ctx.model;
					const selected = models.find(model => same(model, current)) ?? models[0];
					const draft = await ctx.ui.custom((_ui, theme, _keys, done) => picker(models, selected, pi.getThinkingLevel(), DIRECTION[key[3]], theme, done));
					if (!draft || owner !== generation) return;
					const name = id(draft.model);
					try {
						if (!same(ctx.models.current() ?? ctx.model, draft.model) && !(await pi.setModel(draft.model))) {
							if (owner === generation) ctx.ui.notify(data.noAuth + name, "warning");
							return;
						}
						if (owner === generation && draft.effort) pi.setThinkingLevel(draft.effort);
					} catch (error) {
						if (owner === generation) ctx.ui.notify(`${data.switchFailed}${name}: ${error instanceof Error ? error.message : String(error)}`, "warning");
					}
				} catch (error) {
					if (owner === generation) ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
				} finally {
					if (owner === generation) open = false;
				}
			})();
			return { consume: true };
		});
	};
	for (const event of ["session_start", "session_switch", "session_branch"]) pi.on(event, start);
	pi.on("session_shutdown", () => { generation++; open = false; unsubscribe?.(); unsubscribe = undefined; });
}
