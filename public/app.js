const state = {
  sessions: [],
  selectedSessionId: null,
  details: null,
  eventSource: null,
};

const sessionListEl = document.querySelector("#session-list");
const sessionFormEl = document.querySelector("#session-form");
const refreshSessionsEl = document.querySelector("#refresh-sessions");
const sessionTitleEl = document.querySelector("#session-title");
const sessionGoalEl = document.querySelector("#session-goal");
const statusStripEl = document.querySelector("#status-strip");
const timelineMetaEl = document.querySelector("#timeline-meta");
const timelineEl = document.querySelector("#timeline");
const messageFormEl = document.querySelector("#message-form");
const messageInputEl = document.querySelector("#message-input");
const composerHintEl = document.querySelector("#composer-hint");
const composerTargetsEl = document.querySelector("#composer-targets");
const sharedSummaryEl = document.querySelector("#shared-summary");
const runStatusEl = document.querySelector("#run-status");
const channelHealthEl = document.querySelector("#channel-health");
const messageTemplate = document.querySelector("#message-template");

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Request failed");
  }
  return payload;
}

function formatTime(value) {
  return new Date(value).toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function relativeTime(value) {
  const diffMs = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) {
    return "刚刚";
  }
  if (minutes < 60) {
    return `${minutes} 分钟前`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.round(hours / 24);
  return `${days} 天前`;
}

function clampText(value, maxLength) {
  if (!value) {
    return "";
  }
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function selectedAgents() {
  return [...document.querySelectorAll(".toggles input:checked")].map((input) => input.value);
}

function latestRunByAgent(details, agent) {
  return details.runs.find((run) => run.agent === agent) || null;
}

function countMessages(details, author) {
  return details.messages.filter((message) => message.author === author).length;
}

function sessionExcerpt(session) {
  return clampText(session.sharedSummary || session.goal, 100);
}

function sessionChannelDots(session) {
  const hasClaude = session.sharedSummary.includes("Claude 结论");
  const hasCodex = session.sharedSummary.includes("Codex 结论");
  return `
    <span class="channel-dots" aria-hidden="true">
      <span class="channel-dot user"></span>
      <span class="channel-dot claude ${hasClaude ? "active" : ""}"></span>
      <span class="channel-dot codex ${hasCodex ? "active" : ""}"></span>
    </span>
  `;
}

function renderSessions() {
  if (state.sessions.length === 0) {
    sessionListEl.textContent = "暂无会话";
    sessionListEl.classList.add("empty");
    return;
  }

  sessionListEl.classList.remove("empty");
  sessionListEl.innerHTML = "";
  for (const session of state.sessions) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `session-card${session.id === state.selectedSessionId ? " active" : ""}`;
    item.innerHTML = `
      <div class="session-title-row">
        <h3>${escapeHtml(session.title)}</h3>
        ${sessionChannelDots(session)}
      </div>
      <p class="session-excerpt">${escapeHtml(sessionExcerpt(session))}</p>
      <div class="session-meta-row">
        <span>${escapeHtml(relativeTime(session.updatedAt))}</span>
        <span>${escapeHtml(session.repoPath ? "含仓库上下文" : "纯讨论模式")}</span>
      </div>
    `;
    item.addEventListener("click", () => selectSession(session.id));
    sessionListEl.appendChild(item);
  }
}

function renderStatusStrip(details) {
  if (!details) {
    statusStripEl.textContent = "等待会话状态。";
    statusStripEl.classList.add("empty");
    return;
  }

  const cells = [
    {
      label: "用户中继",
      color: "var(--user)",
      active: true,
      meta: `${countMessages(details, "user")} 条用户消息`,
      status: state.selectedSessionId ? "就绪" : "空闲",
    },
    {
      label: "Claude",
      color: "var(--claude)",
      active: latestRunByAgent(details, "claude")?.status === "running",
      meta: latestRunByAgent(details, "claude")
        ? `${latestRunByAgent(details, "claude").status} · ${relativeTime(latestRunByAgent(details, "claude").startedAt)}`
        : "尚未参与",
      status: latestRunByAgent(details, "claude")?.status || "idle",
    },
    {
      label: "Codex",
      color: "var(--codex)",
      active: latestRunByAgent(details, "codex")?.status === "running",
      meta: latestRunByAgent(details, "codex")
        ? `${latestRunByAgent(details, "codex").status} · ${relativeTime(latestRunByAgent(details, "codex").startedAt)}`
        : "尚未参与",
      status: latestRunByAgent(details, "codex")?.status || "idle",
    },
  ];

  statusStripEl.classList.remove("empty");
  statusStripEl.innerHTML = cells
    .map(
      (cell) => `
        <article class="status-cell ${cell.active ? "active" : ""}" style="--channel-color:${cell.color}">
          <div class="status-label">
            <span>${escapeHtml(cell.label)}</span>
            <span>${escapeHtml(cell.status)}</span>
          </div>
          <div class="status-subtext">${escapeHtml(cell.meta)}</div>
        </article>
      `,
    )
    .join("");
}

function renderTimeline(details) {
  if (!details) {
    timelineEl.textContent = "创建或选择一个会话后开始讨论。";
    timelineEl.classList.add("empty");
    return;
  }

  timelineEl.classList.remove("empty");
  timelineEl.innerHTML = "";
  for (const message of details.messages) {
    const fragment = messageTemplate.content.cloneNode(true);
    const article = fragment.querySelector(".message");
    article.dataset.author = message.author;
    fragment.querySelector(".author-name").textContent = message.author;
    fragment.querySelector(".msg-time").textContent = formatTime(message.createdAt);
    fragment.querySelector(".msg-body").textContent = message.content;
    timelineEl.appendChild(fragment);
  }
  timelineEl.scrollTop = timelineEl.scrollHeight;
}

function renderHealth(details) {
  if (!details) {
    channelHealthEl.textContent = "尚未连接任何频道。";
    channelHealthEl.classList.add("empty");
    return;
  }

  const claudeRun = latestRunByAgent(details, "claude");
  const codexRun = latestRunByAgent(details, "codex");
  const cards = [
    {
      label: "user",
      status: "ready",
      lines: [
        `${countMessages(details, "user")} 条用户消息`,
        `${details.messages.length} 条总消息`,
      ],
    },
    {
      label: "claude",
      status: claudeRun?.status || "idle",
      lines: [
        `${countMessages(details, "claude")} 条回复`,
        claudeRun ? `最近活动 ${relativeTime(claudeRun.startedAt)}` : "尚未触发 run",
      ],
    },
    {
      label: "codex",
      status: codexRun?.status || "idle",
      lines: [
        `${countMessages(details, "codex")} 条回复`,
        codexRun ? `最近活动 ${relativeTime(codexRun.startedAt)}` : "尚未触发 run",
      ],
    },
  ];

  channelHealthEl.classList.remove("empty");
  channelHealthEl.innerHTML = cards
    .map(
      (card) => `
        <article class="health-card">
          <header>
            <strong>${escapeHtml(card.label)}</strong>
            <span class="status-pill ${escapeHtml(
              ["ok", "running", "pending", "failed", "timeout"].includes(card.status) ? card.status : "ok",
            )}">${escapeHtml(card.status)}</span>
          </header>
          <div class="health-meta">
            ${card.lines.map((line) => `<span>${escapeHtml(line)}</span>`).join("")}
          </div>
        </article>
      `,
    )
    .join("");
}

function renderRunFeed(details) {
  if (!details || details.runs.length === 0) {
    runStatusEl.textContent = "尚未触发 agent 运行。";
    runStatusEl.classList.add("empty");
    return;
  }

  const runs = [...details.runs]
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .slice(0, 8);

  runStatusEl.classList.remove("empty");
  runStatusEl.innerHTML = runs
    .map((run) => {
      const summary =
        run.error ||
        (run.responseMessageId
          ? details.messages.find((message) => message.id === run.responseMessageId)?.content || "消息已回流"
          : "等待输出");
      const retryButton =
        run.status === "failed" || run.status === "timeout"
          ? `<div class="feed-actions"><button type="button" class="ghost" data-retry="${escapeHtml(run.id)}">重试</button></div>`
          : "";
      return `
        <article class="feed-line">
          <header>
            <strong>${escapeHtml(run.agent)}</strong>
            <span class="status-pill ${escapeHtml(run.status)}">${escapeHtml(run.status)}</span>
          </header>
          <div class="feed-time">${escapeHtml(formatTime(run.startedAt))}</div>
          <div class="feed-message">${escapeHtml(clampText(summary, 180))}</div>
          ${retryButton}
        </article>
      `;
    })
    .join("");

  runStatusEl.querySelectorAll("[data-retry]").forEach((button) => {
    button.addEventListener("click", () => retryRun(button.getAttribute("data-retry")));
  });
}

function renderComposer() {
  const agents = selectedAgents();
  const labels = agents.length === 0 ? ["无频道"] : agents.map((agent) => agent[0].toUpperCase() + agent.slice(1));
  composerTargetsEl.textContent = agents.length === 2 ? "广播到 Claude、Codex" : `定向发送到 ${labels.join("、")}`;
  composerHintEl.textContent = state.details
    ? `当前会话已累计 ${state.details.messages.length} 条消息，发送时会附带共享摘要。`
    : "默认会把共享摘要和最近对话一起带上。";
}

function renderSummary(details) {
  sharedSummaryEl.textContent = details?.session.sharedSummary || "暂无摘要";
  sharedSummaryEl.classList.toggle("empty", !(details && details.session.sharedSummary));
}

function renderHeader(details) {
  sessionTitleEl.textContent = details?.session.title || "请选择一个会话";
  sessionGoalEl.textContent = details?.session.goal || "创建或选择一个会话后开始讨论。";
  timelineMetaEl.textContent = details
    ? `${details.messages.length} 条消息 · ${details.runs.length} 次运行 · ${details.session.repoPath ? "带仓库上下文" : "纯讨论"}`
    : "等待会话加载";
}

function renderDetails() {
  const details = state.details;
  renderHeader(details);
  renderStatusStrip(details);
  renderTimeline(details);
  renderSummary(details);
  renderHealth(details);
  renderRunFeed(details);
  renderComposer();
}

async function loadSessions() {
  const payload = await request("/api/sessions", { method: "GET" });
  state.sessions = payload.sessions;
  renderSessions();
}

async function selectSession(sessionId) {
  const payload = await request(`/api/sessions/${sessionId}`, { method: "GET" });
  state.selectedSessionId = sessionId;
  state.details = payload;
  renderSessions();
  renderDetails();
  connectStream(sessionId);
}

function connectStream(sessionId) {
  if (state.eventSource) {
    state.eventSource.close();
  }
  const source = new EventSource(`/api/sessions/${sessionId}/stream`);
  source.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (!state.details || payload.sessionId !== state.details.session.id) {
      return;
    }

    if (payload.message) {
      state.details.messages.push(payload.message);
    }
    if (payload.run) {
      const index = state.details.runs.findIndex((run) => run.id === payload.run.id);
      if (index >= 0) {
        state.details.runs[index] = payload.run;
      } else {
        state.details.runs.unshift(payload.run);
      }
    }
    if (payload.summary) {
      state.details.summaries.unshift(payload.summary);
      state.details.session.sharedSummary = payload.sharedSummary;
    }
    if (payload.session) {
      state.details.session = payload.session;
      const sessionIndex = state.sessions.findIndex((item) => item.id === payload.session.id);
      if (sessionIndex >= 0) {
        state.sessions[sessionIndex] = payload.session;
      }
    }

    renderSessions();
    renderDetails();
  };
  state.eventSource = source;
}

function autoResizeTextarea() {
  messageInputEl.style.height = "auto";
  messageInputEl.style.height = `${Math.min(messageInputEl.scrollHeight, 220)}px`;
}

sessionFormEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(sessionFormEl);
  const payload = await request("/api/sessions", {
    method: "POST",
    body: JSON.stringify({
      title: formData.get("title"),
      goal: formData.get("goal"),
      repoPath: formData.get("repoPath") || undefined,
    }),
  });
  sessionFormEl.reset();
  await loadSessions();
  await selectSession(payload.session.id);
});

messageFormEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.selectedSessionId) {
    alert("请先选择一个会话。");
    return;
  }
  const content = messageInputEl.value.trim();
  if (!content) {
    return;
  }
  messageInputEl.value = "";
  autoResizeTextarea();
  await request(`/api/sessions/${state.selectedSessionId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      content,
      agents: selectedAgents(),
    }),
  });
});

refreshSessionsEl.addEventListener("click", () => {
  loadSessions().catch((error) => alert(error.message));
});

document.querySelectorAll(".toggles input").forEach((input) => {
  input.addEventListener("change", renderComposer);
});

messageInputEl.addEventListener("input", autoResizeTextarea);
messageInputEl.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    messageFormEl.requestSubmit();
  }
});

async function retryRun(runId) {
  if (!runId) {
    return;
  }
  await request(`/api/runs/${runId}/retry`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

autoResizeTextarea();
renderComposer();
renderDetails();
loadSessions().catch((error) => {
  alert(error.message);
});
