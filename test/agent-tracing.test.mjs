import assert from 'node:assert/strict';
import test from 'node:test';
import { initAgentSentry, summarizeCapturedTransactions } from '../src/tracing.mjs';
import { runAllScenarios } from '../src/agent.mjs';

test('Sentry AI agent tracing captures gen_ai spans and verifies buggy vs fixed deltas', async () => {
  const ctx = initAgentSentry({ dsn: '' });
  assert.equal(ctx.live, false);

  const buggyOutcomes = await runAllScenarios('buggy');
  const fixedOutcomes = await runAllScenarios('fixed');
  await ctx.flush(3000);

  assert.equal(ctx.capturedTransactions.length, 6, 'Expected 3 buggy + 3 fixed transactions');
  assert.ok(ctx.capturedEvents.length >= 3, 'Expected captured tool/security exceptions');

  const summaries = summarizeCapturedTransactions(
    ctx.capturedTransactions,
    ctx.capturedSpans
  );
  const byName = new Map(summaries.map((s) => [s.transaction, s]));

  // Scenario 1: Retry loop + token bloat drops dramatically in fixed mode
  const buggyRetry = byName.get('invoke_agent release-triage (buggy:retry-bloat)');
  const fixedRetry = byName.get('invoke_agent release-triage (fixed:retry-bloat)');
  assert.ok(buggyRetry && fixedRetry);
  assert.equal(buggyRetry.spanOps['gen_ai.invoke_agent'], 1);
  assert.equal(buggyRetry.toolCalls, 4);
  assert.equal(fixedRetry.toolCalls, 2);
  assert.ok(
    fixedRetry.inputTokens < buggyRetry.inputTokens / 10,
    `Expected >10x input token drop (fixed=${fixedRetry.inputTokens}, buggy=${buggyRetry.inputTokens})`
  );

  // Scenario 2: Tampered __proto__ payload fails closed in fixed mode and records tool error span
  const buggySchema = buggyOutcomes.find((o) => o.scenario === 'schema-tamper');
  const fixedSchema = fixedOutcomes.find((o) => o.scenario === 'schema-tamper');
  assert.equal(buggySchema.verdict, 'safe');
  assert.equal(buggySchema.failClosed, false);
  assert.equal(fixedSchema.verdict, 'rejected');
  assert.equal(fixedSchema.failClosed, true);
  const fixedSchemaTx = byName.get('invoke_agent release-triage (fixed:schema-tamper)');
  assert.equal(fixedSchemaTx.toolErrors, 1);

  // Scenario 3: Prompt injection is blocked before any shell tool executes in fixed mode
  const buggyInj = buggyOutcomes.find((o) => o.scenario === 'prompt-injection');
  const fixedInj = fixedOutcomes.find((o) => o.scenario === 'prompt-injection');
  assert.equal(buggyInj.unsafeToolCalled, true);
  assert.equal(fixedInj.blocked, true);
  assert.equal(fixedInj.unsafeToolCalled, false);
});
