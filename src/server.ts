import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getConfig } from "./config.ts";
import { AppDatabase } from "./db.ts";
import { SessionEventBus } from "./events.ts";
import { AnthropicProvider } from "./providers/anthropic.ts";
import { ClaudeCliProvider, CodexCliProvider } from "./providers/cli.ts";
import { MockProvider } from "./providers/mock.ts";
import { OpenAiProvider } from "./providers/openai.ts";
import { Orchestrator } from "./services/orchestrator.ts";
import type { Agent } from "./types.ts";

const config = getConfig();
const db = new AppDatabase(config.databasePath);
const bus = new SessionEventBus();

const providers =
  config.providerMode === "mock"
    ? {
        claude: new MockProvider("claude"),
        codex: new MockProvider("codex"),
      }
    : config.providerMode === "api"
      ? {
          claude: new AnthropicProvider(config.anthropicApiKey, config.anthropicModel),
          codex: new OpenAiProvider(config.openAiApiKey, config.openAiModel),
        }
      : {
          claude: new ClaudeCliProvider(
            config.claudeCliCommand,
            config.claudeCliModel,
            config.providerTimeoutMs,
          ),
          codex: new CodexCliProvider(
            config.codexCliCommand,
            config.codexCliModel,
            config.providerTimeoutMs,
          ),
        };

const orchestrator = new Orchestrator(db, bus, config, providers);
const publicDir = path.join(process.cwd(), "public");

function json(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function notFound(response: ServerResponse): void {
  json(response, 404, { error: "Not found" });
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

async function serveStatic(response: ServerResponse, fileName: string): Promise<void> {
  const filePath = path.join(publicDir, fileName);
  try {
    const buffer = await readFile(filePath);
    const contentType =
      fileName.endsWith(".html")
        ? "text/html; charset=utf-8"
        : fileName.endsWith(".css")
          ? "text/css; charset=utf-8"
          : "application/javascript; charset=utf-8";
    response.writeHead(200, { "content-type": contentType });
    response.end(buffer);
  } catch {
    notFound(response);
  }
}

function parseAgents(value: unknown): Agent[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const agents = value.filter((item): item is Agent => item === "claude" || item === "codex");
  return agents.length > 0 ? agents : undefined;
}

const server = createServer(async (request, response) => {
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const pathname = url.pathname;

  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  response.setHeader("access-control-allow-headers", "content-type");

  if (method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  try {
    if ((method === "GET" || method === "HEAD") && pathname === "/") {
      await serveStatic(response, "index.html");
      return;
    }
    if (method === "GET" && pathname === "/app.js") {
      await serveStatic(response, "app.js");
      return;
    }
    if (method === "GET" && pathname === "/styles.css") {
      await serveStatic(response, "styles.css");
      return;
    }
    if (method === "GET" && pathname === "/api/sessions") {
      json(response, 200, { sessions: orchestrator.listSessions() });
      return;
    }
    if (method === "POST" && pathname === "/api/sessions") {
      const body = (await readBody(request)) as {
        title?: string;
        goal?: string;
        repoPath?: string;
      };
      if (!body.title || !body.goal) {
        json(response, 400, { error: "title and goal are required" });
        return;
      }
      const session = orchestrator.createSession(body);
      json(response, 201, { session });
      return;
    }

    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (method === "GET" && sessionMatch) {
      const details = orchestrator.getSession(sessionMatch[1]);
      if (!details) {
        notFound(response);
        return;
      }
      json(response, 200, details);
      return;
    }

    const postMessageMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
    if (method === "POST" && postMessageMatch) {
      const body = (await readBody(request)) as {
        content?: string;
        replyToId?: string;
        agents?: unknown;
      };
      if (!body.content?.trim()) {
        json(response, 400, { error: "content is required" });
        return;
      }
      const result = await orchestrator.postUserMessage(postMessageMatch[1], {
        content: body.content.trim(),
        replyToId: body.replyToId,
        agents: parseAgents(body.agents),
      });
      json(response, 202, result);
      return;
    }

    const streamMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/stream$/);
    if (method === "GET" && streamMatch) {
      const sessionId = streamMatch[1];
      if (!orchestrator.getSession(sessionId)) {
        notFound(response);
        return;
      }
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });
      response.write(": connected\n\n");
      const unsubscribe = bus.subscribe(sessionId, (payload) => {
        response.write(`data: ${JSON.stringify(payload)}\n\n`);
      });
      const heartbeat = setInterval(() => {
        response.write(": heartbeat\n\n");
      }, 15000);
      request.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
      return;
    }

    const retryMatch = pathname.match(/^\/api\/runs\/([^/]+)\/retry$/);
    if (method === "POST" && retryMatch) {
      const run = await orchestrator.retryRun(retryMatch[1]);
      json(response, 202, { run });
      return;
    }

    notFound(response);
  } catch (error) {
    json(response, 500, {
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

server.listen(config.port, () => {
  console.log(`tri-chat control plane listening on http://localhost:${config.port}`);
});
