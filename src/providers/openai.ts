import type { ChatProvider } from "./base.ts";
import type { ProviderInput, ProviderOutput } from "../types.ts";

export class OpenAiProvider implements ChatProvider {
  private readonly apiKey: string | undefined;
  private readonly model: string;

  constructor(apiKey: string | undefined, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    if (!this.apiKey) {
      return {
        agent: "codex",
        status: "failed",
        content: "Codex provider 未配置 `OPENAI_API_KEY`。",
        error: "Missing OPENAI_API_KEY",
      };
    }

    const payload = {
      model: this.model,
      input: this.composePrompt(input),
    };

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    const json = (await response.json()) as {
      output_text?: string;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        agent: "codex",
        status: "failed",
        content: `Codex provider 请求失败：${json.error?.message ?? response.statusText}`,
        error: json.error?.message ?? response.statusText,
        raw: json,
      };
    }

    return {
      agent: "codex",
      status: "ok",
      content: json.output_text || "Codex provider 返回了空文本。",
      raw: json,
    };
  }

  private composePrompt(input: ProviderInput): string {
    return [
      "You are participating in a shared tri-chat with the user and Claude.",
      `Session goal: ${input.session.goal}`,
      `Shared summary: ${input.sharedSummary || "none"}`,
      `Repository context:\n${input.repoContext}`,
      `Recent messages:\n${input.recentMessages
        .map((message) => `[${message.author}] ${message.content}`)
        .join("\n\n")}`,
      "Respond as Codex. Stay analytical and implementation-oriented. Do not claim you already executed local commands or edited files.",
    ].join("\n\n");
  }
}
