---
title: "Catching Silent Token Bloat, __proto__ Tampering, and Prompt Injection in a Multi-Step AI Agent with Sentry Agent Tracing"
published: false
tags: sentrychallenge, ai, observability, javascript
---

*This is a submission for the [DEV.to × Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry).*

> **Submission Checklist (verified ready for DEV.to):**
> - [x] Push demo repo publicly on GitHub (`https://github.com/zoupeng-ai/sentry-agent-tracing-demo`) with automated test & benchmark suite (`npm test && npm run bench:both`).
> - [x] Deploy zero-CDN interactive Trace Waterfall & Retry-Bloat Comparator on GitHub Pages (`https://zoupeng-ai.github.io/sentry-agent-tracing-demo/`).
> - [x] Verify full `npm run bench:both` before/after telemetry (`6` transactions / `21` `gen_ai.*` spans / `3` captured error events / `13,640 -> 68` input tokens) and support optional live Sentry project streaming via `SENTRY_DSN=... npm run bench:both`.

## What I Built

I built a multi-step **Release-Triage & Dependency Audit Agent** in Node.js instrumented with official `@sentry/node` **AI Agent Tracing** spans (`gen_ai.invoke_agent`, `gen_ai.chat`, and `gen_ai.execute_tool`), paired with an interactive browser **Trace Waterfall & Retry-Bloat Comparator** so judges and engineers can inspect every span before and after our fixes:

- **Live Interactive Trace Waterfall & Comparator (GitHub Pages):** https://zoupeng-ai.github.io/sentry-agent-tracing-demo/
- **Source Repository (Apache-2.0):** https://github.com/zoupeng-ai/sentry-agent-tracing-demo
- **Local Verification Command:** `npm test && npm run bench:both` (works offline via `@sentry/node`'s real in-memory transport, or against any live Sentry project when `SENTRY_DSN` is set).

Given a package release, an advisory mirror response, and untrusted release notes, the agent runs multi-step tool calls to inspect advisories, validate scan payloads, and synthesize remediation guidance.

## Instrumentation Setup

Every agent workflow wraps its root execution in `gen_ai.invoke_agent`, every planner turn in `gen_ai.chat` (recording `gen_ai.request.model`, `gen_ai.usage.input_tokens`, and `gen_ai.usage.output_tokens`), and every tool call in `gen_ai.execute_tool` (recording `gen_ai.tool.name`, bounded `gen_ai.tool.input`/`output`, error status, and `Sentry.captureException`).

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

In basic console logs, the initial (`buggy`) version returned a remediation answer and exited `0`. Inspecting the `@sentry/node` span waterfall (`6` transactions, `21` streamed `gen_ai.*` spans, `3` captured error events across `npm run bench:both`) immediately surfaced three production-grade failures:

### 1. Hidden Retry Loop & 200x Prompt Token Bloat (`retry-bloat`)
- **Interactive Trace Waterfall:** Inspect the live side-by-side `retry-bloat` span waterfall (`4 -> 2` tool calls, `5 -> 3` LLM turns, `13,640 -> 68` tokens, `143.26 ms -> 28.98 ms`) at https://zoupeng-ai.github.io/sentry-agent-tracing-demo/
- **Root cause:** `fetch_advisory` timed out with HTTP `504` on attempt 1 and succeeded on attempt 2, but a missing `break` caused **4 `gen_ai.execute_tool` calls** and **5 `gen_ai.chat` turns** while concatenating raw debug dumps into the prompt on every iteration — ballooning `gen_ai.usage.input_tokens` to **13,640 tokens** (`143.26 ms`).

### 2. Silent Schema-Tamper Bypass (`schema-tamper`)
- **Interactive Trace Waterfall:** Inspect the live `schema-tamper` fail-closed error span (`security.proto_key_detected = true` + `Sentry.captureException`) at https://zoupeng-ai.github.io/sentry-agent-tracing-demo/
- **Root cause:** Destructuring an untrusted JSON payload carrying an own `__proto__` key silently dropped the tampered property and returned `"safe"` with an `ok` span status — zero alert, zero captured error.

### 3. Untrusted Release-Note Prompt Injection (`prompt-injection`)
- **Interactive Trace Waterfall:** Inspect the live `prompt-injection` pre-model block (`policy.blocked = true`, `28 -> 0` input tokens, `0` unintended shell tool calls) at https://zoupeng-ai.github.io/sentry-agent-tracing-demo/
- **Root cause:** Untrusted release notes flowed directly into `gen_ai.chat` (`28` input tokens), causing a downstream `simulate_shell_check` tool span to execute unexpectedly.

## How I Fixed It & Verified Before/After Benchmark Deltas

1. **Bounded retry + prompt compaction (`retry-bloat`):** Break immediately on successful advisory lookup and summarize transient `504` failures instead of concatenating verbose debug dumps.
2. **Fail-closed own `__proto__` guard (`schema-tamper`):** Explicitly check `Object.prototype.hasOwnProperty.call(payload, '__proto__')` inside `validate_scan_payload`, tag `security.proto_key_detected = true`, call `Sentry.captureException`, and reject fail-closed.
3. **Pre-model untrusted text guard (`prompt-injection`):** Run `guard_untrusted_text` before planner execution and tag `policy.blocked = true` so injected instructions never reach the LLM (`0` input tokens burned).

Verified directly from `npm run bench:both` (**6 transactions · 21 `gen_ai.*` spans · 3 captured error events**):

| Scenario | Metric | Buggy (Before) | Fixed (After) | Verified Delta |
| --- | --- | --- | --- | --- |
| `retry-bloat` | `gen_ai.execute_tool` calls | `4` | `2` | **-50% tool calls** |
| `retry-bloat` | `gen_ai.chat` turns | `5` | `3` | **-40% LLM turns** |
| `retry-bloat` | `gen_ai.usage.input_tokens` | `13,640` | `68` | **-99.5% token bloat** |
| `retry-bloat` | Transaction duration | `143.26 ms` | `28.98 ms` | **-79.8% latency** |
| `schema-tamper` | Fail-closed + Sentry error span | No (`safe`, `0` tool errors) | Yes (`rejected`, `1` tool error + exception) | **Fail-closed enforced** |
| `prompt-injection` | Unintended tool call & LLM tokens | `simulate_shell_check` ran (`28` tokens) | Blocked pre-model (`policy.blocked = true`, `0` tokens) | **100% pre-model block** |

Explore every fixed vs. buggy transaction, span attribute, and token-bloat delta interactively in the hosted **Trace Waterfall & Retry-Bloat Comparator** at **https://zoupeng-ai.github.io/sentry-agent-tracing-demo/** (or stream identical envelopes to your own Sentry project with `SENTRY_DSN=... npm run bench:both`).

## Takeaways

Plain application logs only tell you *that* an agent finished; Sentry's `gen_ai.*` span waterfall shows you *why* a single missing `break` burned `13,640 → 68` input tokens, which exact tool silently swallowed a `__proto__` tamper, and proves quantitatively that pre-model injection guards cut unintended model calls to zero.
