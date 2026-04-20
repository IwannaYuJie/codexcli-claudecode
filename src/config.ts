import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface AppConfig {
  port: number;
  databasePath: string;
  providerTimeoutMs: number;
  summaryHistoryTurns: number;
  providerMode: "mock" | "cli" | "api";
  useMockProviders: boolean;
  codexCliCommand: string;
  codexCliModel: string;
  claudeCliCommand: string;
  claudeCliModel: string;
  anthropicApiKey?: string;
  anthropicModel: string;
  openAiApiKey?: string;
  openAiModel: string;
}

function loadDotEnv(cwd: string): Record<string, string> {
  const envPath = path.join(cwd, ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const content = readFileSync(envPath, "utf8");
  const map: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    value = value.replace(/^['"]|['"]$/g, "");
    map[key] = value;
  }
  return map;
}

export function getConfig(): AppConfig {
  const cwd = process.cwd();
  const envFile = loadDotEnv(cwd);
  const env = { ...envFile, ...process.env };

  return {
    port: Number(env.PORT ?? 4310),
    databasePath: path.resolve(cwd, env.DB_PATH ?? "tri-chat.sqlite"),
    providerTimeoutMs: Number(env.PROVIDER_TIMEOUT_MS ?? 30000),
    summaryHistoryTurns: Number(env.SUMMARY_HISTORY_TURNS ?? 8),
    providerMode:
      env.PROVIDER_MODE === "mock" || env.PROVIDER_MODE === "api" || env.PROVIDER_MODE === "cli"
        ? env.PROVIDER_MODE
        : (env.USE_MOCK_PROVIDERS ?? "false").toLowerCase() === "true"
          ? "mock"
          : "cli",
    useMockProviders: (env.USE_MOCK_PROVIDERS ?? "false").toLowerCase() === "true",
    codexCliCommand: env.CODEX_CLI_COMMAND ?? "codex",
    codexCliModel: env.CODEX_CLI_MODEL ?? "gpt-5.4",
    claudeCliCommand: env.CLAUDE_CLI_COMMAND ?? path.join(env.HOME ?? "", ".local/bin/claude"),
    claudeCliModel: env.CLAUDE_CLI_MODEL ?? "sonnet",
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    anthropicModel: env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
    openAiApiKey: env.OPENAI_API_KEY,
    openAiModel: env.OPENAI_MODEL ?? "gpt-5.4-mini",
  };
}
