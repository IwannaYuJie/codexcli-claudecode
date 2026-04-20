import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { AppDatabase } from "../src/db.ts";
import { SessionEventBus } from "../src/events.ts";
import type { ChatProvider } from "../src/providers/base.ts";
import { Orchestrator } from "../src/services/orchestrator.ts";
import type { Agent, ProviderInput, ProviderOutput } from "../src/types.ts";

class StubProvider implements ChatProvider {
  private readonly agent: Agent;
  private readonly behavior: (input: ProviderInput) => Promise<ProviderOutput>;

  constructor(agent: Agent, behavior: (input: ProviderInput) => Promise<ProviderOutput>) {
    this.agent = agent;
    this.behavior = behavior;
  }

  async sendTurn(input: ProviderInput): Promise<ProviderOutput> {
    return this.behavior(input);
  }
}

function buildHarness(overrides?: Partial<Record<Agent, ChatProvider>>) {
  const dbPath = path.join(process.cwd(), `test-${Date.now()}-${Math.random()}.sqlite`);
  const db = new AppDatabase(dbPath);
  const bus = new SessionEventBus();
  const orchestrator = new Orchestrator(
    db,
    bus,
    {
      port: 0,
      databasePath: dbPath,
      providerTimeoutMs: 200,
      summaryHistoryTurns: 6,
      useMockProviders: false,
      anthropicModel: "test",
      openAiModel: "test",
    },
    {
      claude:
        overrides?.claude ??
        new StubProvider("claude", async () => ({
          agent: "claude",
          status: "ok",
          content: "Claude says we should clarify requirements and risks.",
        })),
      codex:
        overrides?.codex ??
        new StubProvider("codex", async () => ({
          agent: "codex",
          status: "ok",
          content: "Codex says we should define APIs and tests.",
        })),
    },
  );

  return {
    dbPath,
    orchestrator,
    cleanup() {
      rmSync(dbPath, { force: true });
      rmSync(`${dbPath}-shm`, { force: true });
      rmSync(`${dbPath}-wal`, { force: true });
    },
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for predicate");
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("posting a user message fans out to both agents and updates summary", async () => {
  const harness = buildHarness();
  try {
    const session = harness.orchestrator.createSession({
      title: "Tri-chat",
      goal: "Build a shared discussion",
    });

    const result = await harness.orchestrator.postUserMessage(session.id, {
      content: "How should we structure the app?",
    });
    assert.equal(result.runs.length, 2);

    await waitFor(() => {
      const details = harness.orchestrator.getSession(session.id);
      return !!details?.runs.every((run) => run.status === "ok");
    });

    const details = harness.orchestrator.getSession(session.id);
    assert(details);
    assert.equal(details.messages.filter((message) => message.author === "user").length, 1);
    assert.equal(details.messages.filter((message) => message.author === "claude").length, 1);
    assert.equal(details.messages.filter((message) => message.author === "codex").length, 1);
    assert.equal(details.summaries.length, 1);
    assert.match(details.session.sharedSummary, /Claude 结论/);
    assert.match(details.session.sharedSummary, /Codex 结论/);
  } finally {
    harness.cleanup();
  }
});

test("retrying a failed run does not duplicate the user message", async () => {
  const harness = buildHarness({
    codex: new StubProvider("codex", async () => ({
      agent: "codex",
      status: "failed",
      content: "Codex provider failed for testing.",
      error: "boom",
    })),
  });

  try {
    const session = harness.orchestrator.createSession({
      title: "Retry session",
      goal: "Exercise retries",
    });
    const posted = await harness.orchestrator.postUserMessage(session.id, {
      content: "Please respond",
      agents: ["codex"],
    });

    await waitFor(() => {
      const run = harness.orchestrator.getSession(session.id)?.runs.find((item) => item.id === posted.runs[0].id);
      return run?.status === "failed";
    });

    const before = harness.orchestrator.getSession(session.id)!;
    const retry = await harness.orchestrator.retryRun(posted.runs[0].id);

    await waitFor(() => {
      const run = harness.orchestrator.getSession(session.id)?.runs.find((item) => item.id === retry.id);
      return run?.status === "failed";
    });

    const after = harness.orchestrator.getSession(session.id)!;
    assert.equal(after.messages.filter((message) => message.author === "user").length, 1);
    assert.equal(after.messages.filter((message) => message.author === "codex").length, 2);
    assert(after.runs.length > before.runs.length);
  } finally {
    harness.cleanup();
  }
});
