import type { ConversationMessage, ConversationSession } from "../types.ts";
import { clampText } from "../utils.ts";

export function buildSharedSummary(input: {
  session: ConversationSession;
  recentMessages: ConversationMessage[];
  latestClaudeReply?: string;
  latestCodexReply?: string;
  priorSummary?: string;
  failures?: string[];
}): string {
  const lines: string[] = [];
  lines.push(`目标：${input.session.goal}`);

  const latestUserMessages = input.recentMessages
    .filter((message) => message.author === "user")
    .slice(-2)
    .map((message) => `- ${clampText(message.content, 240)}`);

  if (latestUserMessages.length > 0) {
    lines.push("最近用户关注：");
    lines.push(...latestUserMessages);
  }

  if (input.latestClaudeReply) {
    lines.push(`Claude 结论：${clampText(singleLine(input.latestClaudeReply), 280)}`);
  }
  if (input.latestCodexReply) {
    lines.push(`Codex 结论：${clampText(singleLine(input.latestCodexReply), 280)}`);
  }
  if (input.failures && input.failures.length > 0) {
    lines.push(`异常状态：${input.failures.join("；")}`);
  }
  if (input.priorSummary) {
    lines.push(`上一轮记忆：${clampText(singleLine(input.priorSummary), 220)}`);
  }

  return lines.join("\n");
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
