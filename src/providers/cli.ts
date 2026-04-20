import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChatProvider } from "./base.ts";
import type { ProviderInput, ProviderOutput } from "../types.ts";

type CommandResult = {
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

function joinRecentMessages(input: ProviderInput): string {
  return input.recentMessages.map((message) => `[${message.author}] ${message.content}`).join("\n\n");
}

function buildClaudePrompt(input: ProviderInput): string {
  return [
    "你正在参与一个三方协作台。你的身份是 Claude。",
    `会话目标：${input.session.goal}`,
    `共享摘要：${input.sharedSummary || "暂无"}`,
    `仓库上下文：\n${input.repoContext}`,
    `最近消息：\n${joinRecentMessages(input)}`,
    "请继续参与讨论，帮助用户推进分析与方案收敛。",
    "不要假装已经在本地执行命令或修改文件。",
    "直接输出纯文本答复。",
  ].join("\n\n");
}

function buildCodexPrompt(input: ProviderInput): string {
  return [
    "You are participating in a shared tri-chat with the user and Claude.",
    "Respond as Codex, with concrete implementation-oriented thinking.",
    `Session goal: ${input.session.goal}`,
    `Shared summary: ${input.sharedSummary || "none"}`,
    `Repository context:\n${input.repoContext}`,
    `Recent messages:\n${joinRecentMessages(input)}`,
    "Do not claim you already executed local commands or edited files.",
    "Reply in plain text only.",
  ].join("\n\n");
}

async function runCommand(args: {
  command: string;
  commandArgs: string[];
  cwd: string;
  timeoutMs: number;
  stdinText?: string;
}): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(args.command, args.commandArgs, {
      cwd: args.cwd,
      env: {
        ...process.env,
        NO_COLOR: "1",
        FORCE_COLOR: "0",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 1500).unref();
    }, args.timeoutMs);

    child.stdout.on("data", (chunk) => stdoutChunks.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderrChunks.push(Buffer.from(chunk)));
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      if (timedOut) {
        resolve({ stdout, stderr, timedOut: true });
        return;
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `Process exited with code ${code}`));
        return;
      }
      resolve({ stdout, stderr, timedOut: false });
    });

    if (args.stdinText) {
      child.stdin.write(args.stdinText);
    }
    child.stdin.end();
  });
}

export class ClaudeCliProvider implements ChatProvider {
  private readonly command: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(command: string, model: string, timeoutMs: number) {
    this.command = command;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    if (this.command.includes("/") && !existsSync(this.command)) {
      return {
        agent: "claude",
        status: "failed",
        content: `Claude CLI 不可用：未找到命令 ${this.command}`,
        error: `Missing command: ${this.command}`,
      };
    }

    try {
      const prompt = buildClaudePrompt(input);
      const result = await runCommand({
        command: this.command,
        commandArgs: [
          "-p",
          "--output-format",
          "text",
          "--permission-mode",
          "default",
          "--tools",
          "",
          "--model",
          this.model,
          prompt,
        ],
        cwd: input.session.repoPath ?? process.cwd(),
        timeoutMs: this.timeoutMs,
      });

      if (result.timedOut) {
        return {
          agent: "claude",
          status: "timeout",
          content: "Claude CLI 请求超时。",
          error: "Timed out",
        };
      }

      return {
        agent: "claude",
        status: "ok",
        content: result.stdout.trim() || "Claude CLI 返回了空文本。",
        raw: { stderr: result.stderr },
      };
    } catch (error) {
      return {
        agent: "claude",
        status: "failed",
        content: `Claude CLI 调用失败：${error instanceof Error ? error.message : String(error)}`,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

export class CodexCliProvider implements ChatProvider {
  private readonly command: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(command: string, model: string, timeoutMs: number) {
    this.command = command;
    this.model = model;
    this.timeoutMs = timeoutMs;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    if (this.command.includes("/") && !existsSync(this.command)) {
      return {
        agent: "codex",
        status: "failed",
        content: `Codex CLI 不可用：未找到命令 ${this.command}`,
        error: `Missing command: ${this.command}`,
      };
    }

    const cwd = input.session.repoPath ?? process.cwd();
    const prompt = buildCodexPrompt(input);
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "tri-chat-codex-"));
    const outputFile = path.join(tempDir, "last-message.txt");

    try {
      const result = await runCommand({
        command: this.command,
        commandArgs: [
          "--ask-for-approval",
          "never",
          "exec",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "--ephemeral",
          "--color",
          "never",
          "--model",
          this.model,
          "-C",
          cwd,
          "-o",
          outputFile,
          "-",
        ],
        cwd,
        timeoutMs: this.timeoutMs,
        stdinText: prompt,
      });

      if (result.timedOut) {
        return {
          agent: "codex",
          status: "timeout",
          content: "Codex CLI 请求超时。",
          error: "Timed out",
        };
      }

      const content = (await readFile(outputFile, "utf8")).trim();
      return {
        agent: "codex",
        status: "ok",
        content: content || "Codex CLI 返回了空文本。",
        raw: { stdout: result.stdout, stderr: result.stderr },
      };
    } catch (error) {
      return {
        agent: "codex",
        status: "failed",
        content: `Codex CLI 调用失败：${error instanceof Error ? error.message : String(error)}`,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}
