export type Author = "user" | "claude" | "codex" | "system";
export type Agent = "claude" | "codex";
export type RunStatus = "pending" | "running" | "ok" | "timeout" | "failed";

export interface ConversationSession {
  id: string;
  title: string;
  goal: string;
  repoPath?: string | null;
  sharedSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessage {
  id: string;
  sessionId: string;
  author: Author;
  content: string;
  replyToId?: string | null;
  createdAt: string;
}

export interface AgentRun {
  id: string;
  sessionId: string;
  agent: Agent;
  triggerMessageId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string | null;
  error?: string | null;
  responseMessageId?: string | null;
}

export interface SessionSummary {
  id: string;
  sessionId: string;
  sourceTriggerMessageId: string;
  content: string;
  createdAt: string;
}

export interface ProviderInput {
  session: ConversationSession;
  sharedSummary: string;
  recentMessages: ConversationMessage[];
  repoContext: string;
  instructions: string;
}

export interface ProviderOutput {
  agent: Agent;
  content: string;
  status: Extract<RunStatus, "ok" | "timeout" | "failed">;
  citations?: string[];
  suggestedActions?: string[];
  error?: string;
  raw?: unknown;
}

export interface SessionDetails {
  session: ConversationSession;
  messages: ConversationMessage[];
  runs: AgentRun[];
  summaries: SessionSummary[];
}

export interface CreateSessionInput {
  title: string;
  goal: string;
  repoPath?: string;
}

export interface PostMessageInput {
  content: string;
  replyToId?: string;
  agents?: Agent[];
}

export interface EventPayloadMap {
  "message.created": { sessionId: string; message: ConversationMessage };
  "run.updated": { sessionId: string; run: AgentRun };
  "summary.updated": { sessionId: string; summary: SessionSummary; sharedSummary: string };
  "session.updated": { sessionId: string; session: ConversationSession };
}

export interface ProviderLogEntry {
  runId: string;
  agent: Agent;
  requestJson: string;
  responseJson: string;
  status: string;
}
