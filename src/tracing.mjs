import * as Sentry from '@sentry/node';

/**
 * Initialize Sentry for either:
 *  - Live Sentry ingestion (when SENTRY_DSN is provided in env/options), or
 *  - Local in-memory envelope capture (when SENTRY_DSN is absent) so tests and
 *    offline benchmarks can verify real @sentry/node transactions & gen_ai.*
 *    spans (including Sentry v10 streamed span v2 items) without external
 *    credentials or fabricated metrics.
 */
export function initAgentSentry({
  dsn = process.env.SENTRY_DSN || '',
  environment = process.env.SENTRY_ENVIRONMENT || 'local-benchmark',
  release = 'sentry-agent-tracing-demo@1.0.0',
} = {}) {
  const capturedTransactions = [];
  const capturedSpans = [];
  const capturedEvents = [];
  const live = Boolean(dsn.trim());

  const initOptions = {
    dsn: live ? dsn.trim() : 'https://localonly@o0.ingest.sentry.io/0',
    environment,
    release,
    tracesSampleRate: 1.0,
    sendDefaultPii: false,
  };

  if (!live) {
    initOptions.transport = () => ({
      send: async (envelope) => {
        const [, items] = envelope;
        for (const item of items) {
          const [header, payload] = item;
          if (header?.type === 'transaction' && payload) {
            capturedTransactions.push(payload);
          } else if (header?.type === 'span' && payload && Array.isArray(payload.items)) {
            capturedSpans.push(...payload.items);
          } else if (header?.type === 'event' && payload) {
            capturedEvents.push(payload);
          }
        }
        return { statusCode: 200 };
      },
      flush: async () => true,
    });
  }

  Sentry.init(initOptions);

  return {
    live,
    Sentry,
    capturedTransactions,
    capturedSpans,
    capturedEvents,
    async flush(timeoutMs = 3000) {
      await Sentry.flush(timeoutMs);
    },
  };
}

function normalizeSpanV2(item) {
  const rawAttrs = item.attributes || {};
  const data = {};
  for (const [k, v] of Object.entries(rawAttrs)) {
    data[k] = v && typeof v === 'object' && 'value' in v ? v.value : v;
  }
  return {
    op: data['sentry.op'] || item.op || 'unknown',
    status: item.status || 'ok',
    data,
  };
}

export function summarizeCapturedTransactions(transactions, streamedSpans = []) {
  const spansByTrace = new Map();
  for (const item of streamedSpans) {
    const tid = item?.trace_id;
    if (!tid) continue;
    if (!spansByTrace.has(tid)) spansByTrace.set(tid, []);
    spansByTrace.get(tid).push(normalizeSpanV2(item));
  }

  return transactions.map((tx) => {
    const traceId = tx.contexts?.trace?.trace_id || null;
    const inlineSpans = Array.isArray(tx.spans) ? tx.spans : [];
    const extraSpans = traceId ? spansByTrace.get(traceId) || [] : [];
    const childSpans = [...inlineSpans, ...extraSpans];
    const spanOps = {};
    let inputTokens = 0;
    let outputTokens = 0;
    let toolCalls = 0;
    let toolErrors = 0;

    const allSpans = [
      {
        op: tx.contexts?.trace?.op || 'unknown',
        data: tx.contexts?.trace?.data || {},
        status: tx.contexts?.trace?.status || 'ok',
      },
      ...childSpans,
    ];

    for (const s of allSpans) {
      const op = s.op || 'unknown';
      spanOps[op] = (spanOps[op] || 0) + 1;
      const data = s.data || {};
      if (typeof data['gen_ai.usage.input_tokens'] === 'number') {
        inputTokens += data['gen_ai.usage.input_tokens'];
      }
      if (typeof data['gen_ai.usage.output_tokens'] === 'number') {
        outputTokens += data['gen_ai.usage.output_tokens'];
      }
      if (op === 'gen_ai.execute_tool') {
        toolCalls += 1;
        if (s.status && s.status !== 'ok') {
          toolErrors += 1;
        }
      }
    }

    const durationMs =
      typeof tx.timestamp === 'number' && typeof tx.start_timestamp === 'number'
        ? Math.round((tx.timestamp - tx.start_timestamp) * 1000 * 100) / 100
        : null;

    return {
      transaction: tx.transaction,
      traceId,
      status: tx.contexts?.trace?.status || 'ok',
      durationMs,
      spanCount: childSpans.length,
      spanOps,
      toolCalls,
      toolErrors,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    };
  });
}
