import { DatabaseSync } from "node:sqlite";
import type {
  AgentRun,
  ConversationMessage,
  ConversationSession,
  ProviderLogEntry,
  SessionDetails,
  SessionSummary,
} from "./types.ts";
import { id, nowIso } from "./utils.ts";

type SessionRow = {
  id: string;
  title: string;
  goal: string;
  repo_path: string | null;
  shared_summary: string;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  session_id: string;
  author: ConversationMessage["author"];
  content: string;
  reply_to_id: string | null;
  created_at: string;
};

type RunRow = {
  id: string;
  session_id: string;
  agent: AgentRun["agent"];
  trigger_message_id: string;
  status: AgentRun["status"];
  started_at: string;
  finished_at: string | null;
  error: string | null;
  response_message_id: string | null;
};

type SummaryRow = {
  id: string;
  session_id: string;
  source_trigger_message_id: string;
  content: string;
  created_at: string;
};

function mapSession(row: SessionRow): ConversationSession {
  return {
    id: row.id,
    title: row.title,
    goal: row.goal,
    repoPath: row.repo_path,
    sharedSummary: row.shared_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): ConversationMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    author: row.author,
    content: row.content,
    replyToId: row.reply_to_id,
    createdAt: row.created_at,
  };
}

function mapRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    sessionId: row.session_id,
    agent: row.agent,
    triggerMessageId: row.trigger_message_id,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    error: row.error,
    responseMessageId: row.response_message_id,
  };
}

function mapSummary(row: SummaryRow): SessionSummary {
  return {
    id: row.id,
    sessionId: row.session_id,
    sourceTriggerMessageId: row.source_trigger_message_id,
    content: row.content,
    createdAt: row.created_at,
  };
}

export class AppDatabase {
  readonly sqlite: DatabaseSync;

  constructor(databasePath: string) {
    this.sqlite = new DatabaseSync(databasePath);
    this.sqlite.exec("PRAGMA journal_mode=WAL;");
    this.sqlite.exec("PRAGMA foreign_keys=ON;");
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        repo_path TEXT,
        shared_summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        content TEXT NOT NULL,
        reply_to_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        agent TEXT NOT NULL,
        trigger_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error TEXT,
        response_message_id TEXT
      );

      CREATE TABLE IF NOT EXISTS session_summaries (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        source_trigger_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_logs (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        agent TEXT NOT NULL,
        request_json TEXT NOT NULL,
        response_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  createSession(input: { title: string; goal: string; repoPath?: string }): ConversationSession {
    const sessionId = id("sess");
    const createdAt = nowIso();
    this.sqlite
      .prepare(
        `INSERT INTO sessions (id, title, goal, repo_path, shared_summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', ?, ?)`,
      )
      .run(sessionId, input.title, input.goal, input.repoPath ?? null, createdAt, createdAt);

    const systemMessageId = id("msg");
    this.sqlite
      .prepare(
        `INSERT INTO messages (id, session_id, author, content, reply_to_id, created_at)
         VALUES (?, ?, 'system', ?, NULL, ?)`,
      )
      .run(
        systemMessageId,
        sessionId,
        `会话已创建。目标：${input.goal}${input.repoPath ? `\n仓库路径：${input.repoPath}` : ""}`,
        createdAt,
      );

    return this.getSession(sessionId)!.session;
  }

  listSessions(): ConversationSession[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM sessions ORDER BY updated_at DESC`)
      .all() as SessionRow[];
    return rows.map(mapSession);
  }

  getSession(sessionId: string): SessionDetails | null {
    const sessionRow = this.sqlite
      .prepare(`SELECT * FROM sessions WHERE id = ?`)
      .get(sessionId) as SessionRow | undefined;
    if (!sessionRow) {
      return null;
    }

    const messageRows = this.sqlite
      .prepare(`SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC`)
      .all(sessionId) as MessageRow[];
    const runRows = this.sqlite
      .prepare(`SELECT * FROM agent_runs WHERE session_id = ? ORDER BY started_at DESC`)
      .all(sessionId) as RunRow[];
    const summaryRows = this.sqlite
      .prepare(`SELECT * FROM session_summaries WHERE session_id = ? ORDER BY created_at DESC`)
      .all(sessionId) as SummaryRow[];

    return {
      session: mapSession(sessionRow),
      messages: messageRows.map(mapMessage),
      runs: runRows.map(mapRun),
      summaries: summaryRows.map(mapSummary),
    };
  }

  appendMessage(input: {
    sessionId: string;
    author: ConversationMessage["author"];
    content: string;
    replyToId?: string;
  }): ConversationMessage {
    const messageId = id("msg");
    const createdAt = nowIso();
    this.sqlite
      .prepare(
        `INSERT INTO messages (id, session_id, author, content, reply_to_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        messageId,
        input.sessionId,
        input.author,
        input.content,
        input.replyToId ?? null,
        createdAt,
      );

    this.touchSession(input.sessionId, createdAt);
    return this.getMessage(messageId)!;
  }

  getMessage(messageId: string): ConversationMessage | null {
    const row = this.sqlite.prepare(`SELECT * FROM messages WHERE id = ?`).get(messageId) as
      | MessageRow
      | undefined;
    return row ? mapMessage(row) : null;
  }

  listRecentMessages(sessionId: string, limit: number): ConversationMessage[] {
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(sessionId, limit) as MessageRow[];
    return rows.map(mapMessage).reverse();
  }

  createAgentRun(input: {
    sessionId: string;
    agent: AgentRun["agent"];
    triggerMessageId: string;
  }): AgentRun {
    const runId = id("run");
    const startedAt = nowIso();
    this.sqlite
      .prepare(
        `INSERT INTO agent_runs (id, session_id, agent, trigger_message_id, status, started_at, finished_at, error, response_message_id)
         VALUES (?, ?, ?, ?, 'pending', ?, NULL, NULL, NULL)`,
      )
      .run(runId, input.sessionId, input.agent, input.triggerMessageId, startedAt);
    this.touchSession(input.sessionId, startedAt);
    return this.getRun(runId)!;
  }

  getRun(runId: string): AgentRun | null {
    const row = this.sqlite.prepare(`SELECT * FROM agent_runs WHERE id = ?`).get(runId) as
      | RunRow
      | undefined;
    return row ? mapRun(row) : null;
  }

  listRunsForTrigger(sessionId: string, triggerMessageId: string): AgentRun[] {
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM agent_runs WHERE session_id = ? AND trigger_message_id = ? ORDER BY started_at DESC`,
      )
      .all(sessionId, triggerMessageId) as RunRow[];
    return rows.map(mapRun);
  }

  setRunStatus(
    runId: string,
    status: AgentRun["status"],
    extra: { error?: string | null; responseMessageId?: string | null } = {},
  ): AgentRun {
    const finishedAt = status === "running" || status === "pending" ? null : nowIso();
    this.sqlite
      .prepare(
        `UPDATE agent_runs
         SET status = ?, finished_at = COALESCE(?, finished_at), error = ?, response_message_id = COALESCE(?, response_message_id)
         WHERE id = ?`,
      )
      .run(status, finishedAt, extra.error ?? null, extra.responseMessageId ?? null, runId);

    const run = this.getRun(runId)!;
    this.touchSession(run.sessionId, nowIso());
    return run;
  }

  addSummary(input: {
    sessionId: string;
    sourceTriggerMessageId: string;
    content: string;
  }): SessionSummary {
    const summaryId = id("sum");
    const createdAt = nowIso();
    this.sqlite
      .prepare(
        `INSERT INTO session_summaries (id, session_id, source_trigger_message_id, content, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(summaryId, input.sessionId, input.sourceTriggerMessageId, input.content, createdAt);
    this.sqlite
      .prepare(
        `UPDATE sessions SET shared_summary = ?, updated_at = ? WHERE id = ?`,
      )
      .run(input.content, createdAt, input.sessionId);
    return this.getLatestSummary(input.sessionId)!;
  }

  getLatestSummary(sessionId: string): SessionSummary | null {
    const row = this.sqlite
      .prepare(
        `SELECT * FROM session_summaries WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(sessionId) as SummaryRow | undefined;
    return row ? mapSummary(row) : null;
  }

  writeProviderLog(entry: ProviderLogEntry): void {
    this.sqlite
      .prepare(
        `INSERT INTO provider_logs (id, run_id, agent, request_json, response_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id("log"),
        entry.runId,
        entry.agent,
        entry.requestJson,
        entry.responseJson,
        entry.status,
        nowIso(),
      );
  }

  private touchSession(sessionId: string, updatedAt: string): void {
    this.sqlite.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(updatedAt, sessionId);
  }
}
