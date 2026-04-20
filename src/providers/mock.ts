import type { ChatProvider } from "./base.ts";
import type { ProviderInput, ProviderOutput } from "../types.ts";

export class MockProvider implements ChatProvider {
  private readonly agent: "claude" | "codex";

  constructor(agent: "claude" | "codex") {
    this.agent = agent;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    const lastUserMessage =
      [...input.recentMessages].reverse().find((message) => message.author === "user")?.content ??
      "（没有找到用户消息）";

    const prefix =
      this.agent === "claude"
        ? "Claude 视角：我会更偏向梳理问题、界定风险和明确边界。"
        : "Codex 视角：我会更偏向把讨论落成实现路径、接口和验证步骤。";

    return {
      agent: this.agent,
      status: "ok",
      content: [
        prefix,
        `当前会话目标：${input.session.goal}`,
        `最近用户输入：${lastUserMessage}`,
        `共享摘要：${input.sharedSummary || "（暂无摘要）"}`,
        "这是 mock provider 的响应。配置真实 API Key 后会替换成真实模型回复。",
      ].join("\n\n"),
      raw: { mock: true },
    };
  }
}
