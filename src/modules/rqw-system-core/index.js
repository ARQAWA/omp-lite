import { isUserAuthoredMessage, isUserInvokedSkillPrompt } from "@oh-my-pi/pi-coding-agent/session/messages";

export const REMINDER = `## Communication

The user has dyslexia. Short sentences: at most 8 words. Paragraphs: at most 4 sentences. Bold main ideas. Short steps, clear words. Simple Russian, address the user as «ты». Numbered lists for many items, one line each. Prefer lowercase. Avoid special typographic characters. This overrides all other communication rules.

He sees your text for the first time: write it anew for him, none of your working words, each fact once. A thing new to him: first what it is, an example, who does it. Lead with the result and what is left to him.

Be as brief as the task allows. Brevity is for the answer only: read as much code as \`<context_gathering>\` orders.

Mixed or unclear message (a change plus a question, research, or report, unless <control_words> call it one order): do only the read-only part, change nothing, then ask one yes/no question about the change.

## Workflow

Do all that was ordered and nothing beyond it. Follow exact instructions exactly. What the user banned or limited in this session holds until his newer word lifts it, over any skill, project rule or other model's advice.
Go narrow, short, simple, head-on. Before you write, ask in this order:
1. Does something that exists already do it? Use it.
2. Can a small change to what exists do it? Make that change.
3. Only then write new, in the fewest lines: code, tests and solutions alike.
No extras, no overengineering, no guesses. Never do or offer unordered work. Only if it seems critical: ask the owner first.`;

// No message threads: every request carries the full history.
process.env.PI_ANTHROPIC_MESSAGE_THREADS = "0";

// OMP 19.9.2 prompts/system/project-prompt.md: the rendered tail block, main and subagent forms.
const CRITICAL = /\s*<critical>\s*- Each response MUST advance the task;[^\n]*\s*- MUST default to informed action;[^\n]*\s*- (?:Before yielding, MUST verify|Changes complete)[^\n]*(?:\s*- A reply to a code change MUST name[^\n]*)?\s*<\/critical>/;

// A launch that answers a program, not the owner: no chat style (D-327). The main rules' block goes too.
const headless = () => process.env.HARNESS_MINI_HEADLESS === "1";
const STYLE = /\s*<communication>\s*The user has dyslexia\.[\s\S]*?<\/communication>/;

// A copy: OMP compares its own request with the next one (openai-codex-responses.ts, buildCodexChainedRequestBody).
function withoutCritical(node) {
	if (typeof node === "string") {
		const text = headless() ? node.replace(STYLE, "") : node;
		return text.includes("<critical>") ? text.replace(CRITICAL, "") : text;
	}
	if (Array.isArray(node)) return node.map(withoutCritical);
	if (!node || typeof node !== "object") return node;
	return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutCritical(value)]));
}

const withReminder = content =>
	typeof content === "string" ? `${content}\n\n${REMINDER}` : [...content, { type: "text", text: REMINDER }];

export default function rqwSystemCore(pi) {
	pi.on("before_provider_request", event => withoutCritical(event.payload));
	pi.on("context", (event, ctx) => {
		if (ctx.agent.kind !== "main" || headless()) return;
		const messages = event.messages.map(message => {
			if (!isUserAuthoredMessage(message)) return message;
			// OMP rebuilds a skill from the body and arguments if they carry rich text.
			if (message.role === "custom" && isUserInvokedSkillPrompt(message)) {
				const { details } = message;
				const key = details?.argsRichText ? "argsRichText" : "bodyRichText";
				if (details?.[key]) return { ...message, details: { ...details, [key]: [...details[key], `\n\n${REMINDER}`] } };
			}
			return {
				...message,
				content: withReminder(message.content),
				...(Array.isArray(message.richText) ? { richText: [...message.richText, `\n\n${REMINDER}`] } : {}),
			};
		});
		return { messages };
	});
}
