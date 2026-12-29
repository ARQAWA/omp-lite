import { mock } from "bun:test";

// Bun shares one module across the reminder and compaction tests.
mock.module("@oh-my-pi/pi-coding-agent/session/messages", () => ({
	BTW_INJECT_MESSAGE_TYPE: "btw-inject",
	isUserWrittenPrompt: message => message.attribution === "user",
	isUserAuthoredMessage: message => message.role === "user" || message.attribution === "user",
	isUserInvokedSkillPrompt: message => message.customType === "skill-prompt" && message.attribution === "user",
}));
