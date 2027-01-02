import { mock } from "bun:test";

// Bun shares one module across the reminder, compaction and team tests.
mock.module("@oh-my-pi/pi-coding-agent/session/messages", () => ({
	BTW_INJECT_MESSAGE_TYPE: "btw-inject",
	isUserWrittenPrompt: message => message.attribution === "user",
	isUserAuthoredMessage: message => message.role === "user" || message.attribution === "user",
	isUserInvokedSkillPrompt: message => message.customType === "skill-prompt" && message.attribution === "user",
}));
mock.module("@oh-my-pi/pi-coding-agent/task/settings", () => ({ cfgTaskPerCallModelAllow: { get: () => ["anthropic/claude-opus-5-6", "anthropic/claude-sonnet-5-6", "opencode-go/deepseek-v4.1-flash"] } }));
