# Tri-Chat Control Plane

本地三方协作台原型：你输入一次需求，系统会把共享上下文同时发给 Claude 和 Codex，再把两边回复回流到同一条时间线里。

## 特性

- 单页 Web 界面，包含会话列表、共享时间线、输入框、摘要面板和运行状态面板
- SQLite 持久化：`sessions`、`messages`、`agent_runs`、`session_summaries`、`provider_logs`
- 双 provider fan-out：每条用户消息会分别触发 Claude 与 Codex run
- SSE 实时推送：任一侧先返回就先显示
- 独立超时、失败和单侧重试
- 会话共享摘要会在一轮 run 完成后自动更新，作为下一轮共同记忆
- 默认使用本机 `claude` 与 `codex` CLI 做真实联动
- 可选 mock provider，方便先演示流程或排查 UI

## 运行

这台环境没有 `npm`，所以直接用 Node 即可。

```bash
./scripts/dev.sh
```

默认地址：

```text
http://localhost:4310
```

默认会使用 `PROVIDER_MODE=cli`，也就是直接调用本机安装好的 `claude` 与 `codex`。

## 环境变量

把下面内容写进 `.env`：

```bash
PORT=4310
DB_PATH=tri-chat.sqlite
PROVIDER_TIMEOUT_MS=30000
SUMMARY_HISTORY_TURNS=8
PROVIDER_MODE=cli

# CLI 模式
CODEX_CLI_COMMAND=codex
CODEX_CLI_MODEL=gpt-5.4
CLAUDE_CLI_COMMAND=/Users/your-name/.local/bin/claude
CLAUDE_CLI_MODEL=sonnet

# mock 兼容开关，保留给旧配置
USE_MOCK_PROVIDERS=false

# API 模式（仅在 PROVIDER_MODE=api 时使用）
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-sonnet-4-20250514
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5.4-mini
```

说明：

- `PROVIDER_MODE=cli` 时，会分别调用本机 `claude` 与 `codex`
- `PROVIDER_MODE=mock` 时，两边都返回本地 mock 回复，适合先验证 UI
- `PROVIDER_MODE=api` 时，会分别调用 Anthropic Messages API 与 OpenAI Responses API
- `CLAUDE_CLI_COMMAND` 默认是 `~/.local/bin/claude`
- `CODEX_CLI_COMMAND` 默认是 `codex`

## 测试

```bash
./scripts/test.sh
```

## 目前范围

- v1 只做联合分析/讨论，不做本地文件编辑、命令执行或自动合并代码
- Claude Desktop 在这个版本中不是被自动驱动的发言端，而是未来可通过 MCP 或共享上下文方式接入
- 当前 CLI 版已经验证过真实 `claude` 与 `codex` 可以被中控并行调用并回流到同一时间线
