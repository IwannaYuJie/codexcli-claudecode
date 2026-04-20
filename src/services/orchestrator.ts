import type { AppConfig } from "../config.ts";
import { AppDatabase } from "../db.ts";
import { SessionEventBus } from "../events.ts";
import type { ChatProvider } from "../providers/base.ts";
import { buildRepoContext } from "../repo-context.ts";
import type {
  Agent,
  AgentRun,
  ConversationMessage,
  CreateSessionInput,
  PostMessageInput,
  ProviderInput,
  SessionDetails,
} from "../types.ts";
import { withTimeout } from "../utils.ts";
import { buildSharedSummary } from "./summary.ts";

const DEFAULT_INSTRUCTIONS =
  "你在一个三方协作台中参与讨论。帮助用户推进问题分析与方案收敛，不要假装已执行本地命令、修改文件或观察到未实际发生的结果。";

export class Orchestrator {
  private readonly db: AppDatabase;
  private readonly bus: SessionEventBus;
  private readonly config: AppConfig;
  private readonly providers: Record<Agent, ChatProvider>;

  constructor(
    db: AppDatabase,
    bus: SessionEventBus,
    config: AppConfig,
    providers: Record<Agent, ChatProvider>,
  ) {
    this.db = db;
    this.bus = bus;
    this.config = config;
    this.providers = providers;
  }

  listSessions() {
    return this.db.listSessions();
  }

  createSession(input: CreateSessionInput) {
    return this.db.createSession(input);
  }

  getSession(sessionId: string): SessionDetails | null {
    return this.db.getSession(sessionId);
  }

  async postUserMessage(sessionId: string, input: PostMessageInput): Promise<{
    message: ConversationMessage;
    runs: AgentRun[];
  }> {
    const sessionDetails = this.requireSession(sessionId);
    const userMessage = this.db.appendMessage({
      sessionId,
      author: "user",
      content: input.content,
      replyToId: input.replyToId,
    });
    this.bus.emit(sessionId, "message.created", { sessionId, message: userMessage });

    const targetAgents = input.agents && input.agents.length > 0 ? input.agents : ["claude", "codex"];
    const runs = targetAgents.map((agent) =>
      this.db.createAgentRun({
        sessionId,
        agent,
        triggerMessageId: userMessage.id,
      }),
    );
    for (const run of runs) {
      this.bus.emit(sessionId, "run.updated", { sessionId, run });
      void this.executeRun(run.id, sessionDetails.session.repoPath);
    }

    return { message: userMessage, runs };
  }

  async retryRun(runId: string): Promise<AgentRun> {
    const existing = this.db.getRun(runId);
    if (!existing) {
      throw new Error("Run not found");
    }

    const cloned = this.db.createAgentRun({
      sessionId: existing.sessionId,
      agent: existing.agent,
      triggerMessageId: existing.triggerMessageId,
    });
    this.bus.emit(existing.sessionId, "run.updated", { sessionId: existing.sessionId, run: cloned });
    const session = this.requireSession(existing.sessionId);
    void this.executeRun(cloned.id, session.session.repoPath);
    return cloned;
  }

  private async executeRun(runId: string, repoPath?: string | null): Promise<void> {
    let run = this.db.getRun(runId);
    if (!run) {
      return;
    }

    run = this.db.setRunStatus(runId, "running");
    this.bus.emit(run.sessionId, "run.updated", { sessionId: run.sessionId, run });

    const sessionDetails = this.requireSession(run.sessionId);
    const triggerMessageId = run.triggerMessageId;
    const providerInput: ProviderInput = {
      session: sessionDetails.session,
      sharedSummary: sessionDetails.session.sharedSummary,
      recentMessages: this.db.listRecentMessages(run.sessionId, this.config.summaryHistoryTurns * 2),
      repoContext: buildRepoContext(repoPath),
      instructions: DEFAULT_INSTRUCTIONS,
    };

    const provider = this.providers[run.agent];
    const output = await withTimeout(
      provider.sendTurn(providerInput),
      this.config.providerTimeoutMs,
      () => ({
        agent: run.agent,
        status: "timeout" as const,
        content: `${run.agent} provider 请求超时。`,
        error: "Timed out",
      }),
    );

    this.db.writeProviderLog({
      runId,
      agent: run.agent,
      requestJson: JSON.stringify(providerInput),
      responseJson: JSON.stringify(output),
      status: output.status,
    });

    let responseMessageId: string | undefined;
    if (output.content) {
      const message = this.db.appendMessage({
        sessionId: run.sessionId,
        author: run.agent,
        content: output.content,
        replyToId: triggerMessageId,
      });
      responseMessageId = message.id;
      this.bus.emit(run.sessionId, "message.created", { sessionId: run.sessionId, message });
    }

    run = this.db.setRunStatus(runId, output.status, {
      error: output.error,
      responseMessageId: responseMessageId ?? null,
    });
    this.bus.emit(run.sessionId, "run.updated", { sessionId: run.sessionId, run });

    this.maybeUpdateSummary(run.sessionId, triggerMessageId);
  }

  private maybeUpdateSummary(sessionId: string, triggerMessageId: string): void {
    const sessionDetails = this.requireSession(sessionId);
    const siblingRuns = this.db.listRunsForTrigger(sessionId, triggerMessageId);
    const latestByAgent = new Map<Agent, AgentRun>();
    for (const run of siblingRuns) {
      if (!latestByAgent.has(run.agent)) {
        latestByAgent.set(run.agent, run);
      }
    }

    const targetRuns = [...latestByAgent.values()];
    if (
      targetRuns.length === 0 ||
      targetRuns.some((run) => run.status === "pending" || run.status === "running")
    ) {
      return;
    }

    const messageById = new Map(sessionDetails.messages.map((message) => [message.id, message]));
    const claudeRun = latestByAgent.get("claude");
    const codexRun = latestByAgent.get("codex");
    const summary = this.db.addSummary({
      sessionId,
      sourceTriggerMessageId: triggerMessageId,
      content: buildSharedSummary({
        session: sessionDetails.session,
        recentMessages: this.db.listRecentMessages(sessionId, this.config.summaryHistoryTurns * 2),
        latestClaudeReply: claudeRun?.responseMessageId
          ? messageById.get(claudeRun.responseMessageId)?.content
          : undefined,
        latestCodexReply: codexRun?.responseMessageId
          ? messageById.get(codexRun.responseMessageId)?.content
          : undefined,
        priorSummary: sessionDetails.session.sharedSummary,
        failures: targetRuns
          .filter((run) => run.status !== "ok")
          .map((run) => `${run.agent}: ${run.error ?? run.status}`),
      }),
    });

    const latestSession = this.requireSession(sessionId).session;
    this.bus.emit(sessionId, "summary.updated", {
      sessionId,
      summary,
      sharedSummary: latestSession.sharedSummary,
    });
    this.bus.emit(sessionId, "session.updated", {
      sessionId,
      session: latestSession,
    });
  }

  private requireSession(sessionId: string): SessionDetails {
    const session = this.db.getSession(sessionId);
    if (!session) {
      throw new Error("Session not found");
    }
    return session;
  }
}
