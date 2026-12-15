#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initAgentSentry, summarizeCapturedTransactions } from './tracing.mjs';
import { runAllScenarios } from './agent.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  let mode = 'both';
  let model = process.env.OPENAI_MODEL || 'qwen2.5-coder-32b';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--mode' && argv[i + 1]) {
      mode = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--model' && argv[i + 1]) {
      model = argv[i + 1];
      i += 1;
    }
  }
  if (!['buggy', 'fixed', 'both'].includes(mode)) {
    throw new Error(`Invalid --mode "${mode}". Use buggy, fixed, or both.`);
  }
  return { mode, model };
}

async function main() {
  const { mode, model } = parseArgs(process.argv.slice(2));
  const sentryCtx = initAgentSentry();
  const modes = mode === 'both' ? ['buggy', 'fixed'] : [mode];
  const outcomes = {};

  for (const m of modes) {
    outcomes[m] = await runAllScenarios(m, model);
  }
  await sentryCtx.flush(5000);

  const report = {
    mode,
    model,
    sentryIngestion: sentryCtx.live ? 'live-dsn' : 'local-in-memory-transport',
    capturedTransactionCount: sentryCtx.capturedTransactions.length,
    capturedStreamedSpanCount: sentryCtx.capturedSpans.length,
    capturedErrorEventCount: sentryCtx.capturedEvents.length,
    outcomes,
    transactions: summarizeCapturedTransactions(
      sentryCtx.capturedTransactions,
      sentryCtx.capturedSpans
    ),
  };

  if (!sentryCtx.live) {
    const outPath = path.join(ROOT, 'local-trace-summary.json');
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
