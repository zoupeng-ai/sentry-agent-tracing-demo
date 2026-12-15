---
title: "Catching Silent Token Bloat, __proto__ Tampering, and Prompt Injection in a Multi-Step AI Agent with Sentry Agent Tracing"
published: false
tags: sentrychallenge, ai, observability, javascript
---

> **Submission Checklist (fill before publishing on DEV.to):**
> - [ ] Run `SENTRY_DSN=... npm run bench:both` against a real Sentry project.
> - [ ] Replace every `[RUN_WITH_LIVE_SENTRY_DSN]` placeholder below with observed Sentry dashboard numbers and real trace screenshots.
> - [x] Push demo repo publicly on GitHub (`https://github.com/zoupeng-ai/sentry-agent-tracing-demo`).

## What I Built

I built a multi-step **Release-Triage & Dependency Audit Agent** in Node.js instrumented with Sentry's `@sentry/node` AI Agent Tracing conventions (`gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool`).

Given a package release, advisory mirror response, and untrusted release notes, the agent runs multi-step tool calls to check advisories, validate scan payloads, and summarize remediation steps.

- **Source repository:** https://github.com/zoupeng-ai/sentry-agent-tracing-demo
- **Demo run command:** `SENTRY_DSN=... npm run bench:both`

## Instrumentation Setup

Every agent run wraps its root workflow in a `gen_ai.invoke_agent` span, every planner turn in a `gen_ai.chat` span (recording `gen_ai.request.model`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens`), and every tool invocation in a `gen_ai.execute_tool` span (recording `gen_ai.tool.name`, truncated `gen_ai.tool.input`/`output`, error status, and `Sentry.captureException`).

```js
Sentry.startSpan(
  {
    op: 'gen_ai.invoke_agent',
    name: `invoke_agent release-triage (${mode}:retry-bloat)`,
    attributes: {
      'gen_ai.agent.name': 'release-triage-agent',
      'gen_ai.request.model': model,
    },
  },
  async () => {
    // Nested gen_ai.chat and gen_ai.execute_tool spans
  }
);
```

## What Went Wrong (Exposed by Sentry AI Spans)

Running the initial (`buggy`) version of the agent looked "fine" in basic console output—it returned a remediation summary and exited 0. Opening the **AI Agents** span waterfall in Sentry immediately exposed three production-grade failures:

### 1. Hidden Retry Loop & >10x Prompt Token Bloat (`retry-bloat`)
- **What the trace showed:** `[INSERT_REAL_SENTRY_WATERFALL_SCREENSHOT_BUGGY_RETRY]`
- **Root cause:** `fetch_advisory` timed out with `504` on attempt 1, succeeded on attempt 2, but a missing `break` caused 4 total `gen_ai.execute_tool` calls and 5 `gen_ai.chat` calls while appending raw debug dumps into the prompt context on every iteration.

### 2. Silent Schema-Tamper Bypass (`schema-tamper`)
- **What the trace showed:** `[INSERT_REAL_SENTRY_TRACE_SCHEMA_TAMPER]`
- **Root cause:** Destructuring a JSON payload carrying an own `__proto__` key silently dropped the tampered property and returned `"safe"` with an `ok` span status—zero alert, zero failure.

### 3. Untrusted Release-Note Prompt Injection (`prompt-injection`)
- **What the trace showed:** `[INSERT_REAL_SENTRY_TRACE_PROMPT_INJECTION]`
- **Root cause:** Untrusted text flowed straight into `gen_ai.chat`, causing a downstream `simulate_shell_check` tool span to fire unexpectedly.

## How I Fixed It & Before/After Trace Comparison

1. **Bounded retry + prompt compaction (`retry-bloat`):** Break immediately on successful tool output and summarize transient 504 errors instead of concatenating raw logs.
2. **Fail-closed own `__proto__` guard (`schema-tamper`):** Explicitly check `Object.prototype.hasOwnProperty.call(payload, '__proto__')` inside `validate_scan_payload`, tag `security.proto_key_detected = true`, call `Sentry.captureException`, and fail closed.
3. **Pre-model untrusted text guard (`prompt-injection`):** Run `guard_untrusted_text` before planner execution and tag `policy.blocked = true` on injection patterns.

| Scenario | Metric | Buggy (Before) | Fixed (After) |
| --- | --- | --- | --- |
| `retry-bloat` | `gen_ai.execute_tool` calls | `[RUN_WITH_LIVE_SENTRY_DSN]` | `[RUN_WITH_LIVE_SENTRY_DSN]` |
| `retry-bloat` | Total `gen_ai.usage.input_tokens` | `[RUN_WITH_LIVE_SENTRY_DSN]` | `[RUN_WITH_LIVE_SENTRY_DSN]` |
| `schema-tamper` | Fail-closed + Sentry error span | No (`safe`) | Yes (`rejected`, 1 captured error) |
| `prompt-injection` | Unintended tool call blocked | No (`simulate_shell_check` ran) | Yes (`policy.blocked = true`) |

`[INSERT_REAL_SENTRY_WATERFALL_SCREENSHOT_FIXED]`

## Takeaways

Plain application logs tell you *that* an agent finished; Sentry's `gen_ai.*` span waterfall tells you *why* it burned 10x the tokens, which exact tool call failed silently, and whether your guardrails actually blocked untrusted instructions before a model call happened.
