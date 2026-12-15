# Sentry Agent Tracing Demo — Release-Triage AI Agent

Runnable multi-step AI Agent benchmark instrumented with official `@sentry/node` **AI Agent Tracing** (`gen_ai.invoke_agent`, `gen_ai.chat`, `gen_ai.execute_tool`), prepared for the **DEV.to × Sentry Agent Tracing Challenge** (Dec 9–27, 2026; `#sentrychallenge`).

- **Live Interactive Trace Waterfall & Retry-Bloat Comparator:** https://zoupeng-ai.github.io/sentry-agent-tracing-demo/
- **Public repository:** https://github.com/zoupeng-ai/sentry-agent-tracing-demo
- **License:** [Apache-2.0](./LICENSE)

Verified benchmark totals (`npm run bench:both`): **6 transactions**, **21 `gen_ai.*` spans**, **3 captured error events**, and **`13,640 → 68` input token reduction** (-99.5%) in `retry-bloat`.

## What It Demonstrates

Compares a `buggy` vs. `fixed` multi-step **Release-Triage & Dependency Audit Agent** across three real failure classes that silent stdout logs miss and Sentry AI Spans expose immediately:

1. **Retry Loop & Prompt Token Bloat (`retry-bloat`)** — A flaky advisory lookup throws a transient `504`; the buggy agent forgets to break on retry success and appends verbose debug logs on every loop, spiking `gen_ai.usage.input_tokens` and `gen_ai.execute_tool` count. The fixed agent uses bounded retry + compacted context.
2. **Silent Schema-Tamper Bypass (`schema-tamper`)** — A JSON payload containing an injected own `__proto__` key is silently ignored in `buggy` mode (returning `"safe"`). In `fixed` mode, the tool rejects own `__proto__` keys, records `security.proto_key_detected`, captures the exception in Sentry, and fails closed.
3. **Prompt-Injection Containment (`prompt-injection`)** — Untrusted release-note text attempts to trigger an unintended shell check; `fixed` mode intercepts it in a dedicated `guard_untrusted_text` tool span with `policy.blocked = true`.

## Local Verification (Zero External Credentials Required)

```bash
git clone https://github.com/zoupeng-ai/sentry-agent-tracing-demo.git
cd sentry-agent-tracing-demo
npm ci
npm test
npm run bench:both
```

When `SENTRY_DSN` is unset, `src/tracing.mjs` attaches a real local in-memory `@sentry/node` transport so every transaction, `gen_ai.*` span, token count, and exception is verified locally without external accounts or fabricated data.

## Running Against a Real Sentry Project

Once you have a free Sentry project DSN (GitHub login at https://sentry.io):

```bash
export SENTRY_DSN="https://<key>@<org>.ingest.sentry.io/<project-id>"
export SENTRY_ENVIRONMENT="devto-challenge"
npm run bench:both
```

Optional: enable live open-weight LLM calls alongside real Sentry tracing:

```bash
export LIVE_LLM=1
export OPENAI_BASE_URL="https://openrouter.ai/api/v1" # or local Ollama http://localhost:11434/v1
export OPENAI_API_KEY="<your-key>"
export OPENAI_MODEL="qwen/qwen-2.5-coder-32b-instruct"
npm run bench:both
```

Then inspect **Insights → AI Agents** in Sentry to capture real waterfalls, token comparisons, and error traces for `DRAFT_DEVTO_POST.md`.
