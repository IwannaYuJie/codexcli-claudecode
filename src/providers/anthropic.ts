import type { ChatProvider } from "./base.ts";
import type { ProviderInput, ProviderOutput } from "../types.ts";

export class AnthropicProvider implements ChatProvider {
  private readonly apiKey: string | undefined;
  private readonly model: string;

  constructor(apiKey: string | undefined, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    if (!this.apiKey) {
      return {
        agent: "claude",
        status: "failed",
        content: "Claude provider 未配置 `ANTHROPIC_API_KEY`。",
        error: "Missing ANTHROPIC_API_KEY",
      };
    }

    const payload = {
      model: this.model,
      max_tokens: 1200,
      system: input.instructions,
      messages: [
        {
          role: "user",
          content: this.composePrompt(input),
        },
      ],
    };

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        "x-api-key": this.apiKey,
      },
      body: JSON.stringify(payload),
    });

    const json = (await response.json()) as {
      content?: Array<{ type: string; text?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        agent: "claude",
        status: "failed",
        content: `Claude provider 请求失败：${json.error?.message ?? response.statusText}`,
        error: json.error?.message ?? response.statusText,
        raw: json,
      };
    }

    const content = (json.content ?? [])
      .filter((item) => item.type === "text" && item.text)
      .map((item) => item.text)
      .join("\n\n");

    return {
      agent: "claude",
      status: "ok",
      content: content || "Claude provider 返回了空文本。",
      raw: json,
    };
  }

  private composePrompt(input: ProviderInput): string {
    return [
      `你正在参与一个三方协作台。你的身份是 Claude。`,
      `会话目标：${input.session.goal}`,
      `共享摘要：${input.sharedSummary || "暂无"}`,
      `仓库上下文：\n${input.repoContext}`,
      `最近消息：\n${input.recentMessages
        .map((message) => `[${message.author}] ${message.content}`)
        .join("\n\n")}`,
      "请继续参与讨论，重点是帮助用户推进分析，不要假装已经在本地执行命令或修改文件。",
    ].join("\n\n");
  }
}
