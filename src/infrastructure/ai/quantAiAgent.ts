import { useTerminalStore } from '../../store/useTerminalStore';
import { useQuantTerminalStore } from '../../store/useQuantTerminalStore';
import { EDGE_WORKER_BASE, fetchVerifyProofBundle } from '../api/edgeQuantClient';
import {
  getSessionByokConfig,
  type AiToolTraceItem,
  type RunQuantAiTurnOptions,
  type RunQuantAiTurnResult,
  type StagedDcaOrderProposal,
  type WorkerChatApiMessage,
} from './aiTypesAndSession';
import {
  buildOfflineQuantFallbackReply,
  collectTerminalTelemetrySnapshot,
} from './aiTelemetryBuilder';
import { executeClientQuantTool, parseToolArgs } from './aiToolExecutor';

export * from './aiTypesAndSession';
export {
  collectTerminalTelemetrySnapshot,
  buildOfflineQuantFallbackReply,
} from './aiTelemetryBuilder';
export { executeClientQuantTool } from './aiToolExecutor';

async function consumeSseResponse(
  res: Response,
  callbacks: {
    onDelta: (chunk: string) => void;
    onReasoning?: (chunk: string) => void;
    onMeta?: (meta: { model: string; provider: string }) => void;
  }
): Promise<{ content: string; reasoning: string | null; modelUsed: string; provider: string }> {
  if (!res.body) {
    throw new Error('SSE stream missing response body');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoningAccum = '';
  let modelUsed = '@cf/google/gemma-4-26b-a4b-it';
  let provider = 'cloudflare_workers_ai';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const eventBlock = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      for (const line of eventBlock.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonPart = trimmed.slice(5).trim();
        if (!jsonPart || jsonPart === '[DONE]') continue;
        try {
          const evt = JSON.parse(jsonPart) as {
            type?: string;
            text?: string;
            reasoning?: string;
            model?: string;
            provider?: string;
            error?: string;
          };
          if (evt.type === 'meta') {
            if (evt.model) modelUsed = evt.model;
            if (evt.provider) provider = evt.provider;
            callbacks.onMeta?.({ model: modelUsed, provider });
          } else if (evt.type === 'delta') {
            if (evt.reasoning) {
              reasoningAccum += evt.reasoning;
              callbacks.onReasoning?.(evt.reasoning);
            }
            if (evt.text) {
              content += evt.text;
              callbacks.onDelta(evt.text);
            }
          } else if (evt.type === 'error' && evt.error) {
            throw new Error(evt.error);
          }
        } catch (parseErr) {
          if (parseErr instanceof SyntaxError) continue;
          throw parseErr;
        }
      }
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  return {
    content: content.trim(),
    reasoning: reasoningAccum.trim() || null,
    modelUsed,
    provider,
  };
}

/**
 * When a user clicks "Ask AI" during initial app cold-boot while live Binance/Edge
 * market data is actively hydrating, wait briefly for hydration to settle so the AI
 * does not reason over pre-hydration fallback seed prices.
 */
export async function waitForInitialHydrationIfLoading(
  signal?: AbortSignal,
  maxWaitMs = 4500
): Promise<void> {
  const initial = useQuantTerminalStore.getState();
  if (!initial.isLoadingRealData || initial.realCyclePoints.length > 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener('abort', finish);
      resolve();
    };

    timer = setTimeout(finish, maxWaitMs);
    unsubscribe = useQuantTerminalStore.subscribe((next) => {
      if (!next.isLoadingRealData || next.realCyclePoints.length > 0) {
        finish();
      }
    });

    const latest = useQuantTerminalStore.getState();
    if (signal?.aborted || !latest.isLoadingRealData || latest.realCyclePoints.length > 0) {
      finish();
    } else {
      signal?.addEventListener('abort', finish, { once: true });
    }
  });
}

function createScopedAbortSignal(
  userSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onUserAbort = () => controller.abort();
  if (userSignal) {
    if (userSignal.aborted) controller.abort();
    else userSignal.addEventListener('abort', onUserAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error(`CLIENT_TIMEOUT_${timeoutMs}ms`)), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      userSignal?.removeEventListener('abort', onUserAbort);
    },
  };
}

/**
 * Multi-turn client ReAct agent:
 * - Hydrates live SSOT telemetry
 * - Limits tool execution to at most 1 round to prevent stalls/infinite loops
 * - Hard-bounds network calls with Abort timeout so UI never hangs
 */
export async function runQuantAiAgentTurn(
  opts: RunQuantAiTurnOptions
): Promise<RunQuantAiTurnResult> {
  const startedAt = Date.now();
  await waitForInitialHydrationIfLoading(opts.abortSignal);
  const telemetry = collectTerminalTelemetrySnapshot();
  const byok = getSessionByokConfig();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (byok) {
    headers['X-AI-Provider'] = byok.provider;
    headers['X-AI-Key'] = byok.apiKey;
    if (byok.model) headers['X-AI-Model'] = byok.model;
  }

  const wireMessages: WorkerChatApiMessage[] = [
    ...opts.history
      .filter((m) => !m.isStreaming && m.content.trim().length > 0)
      .slice(-8)
      .map((m) => ({
        role: m.role,
        content: m.content,
      })),
    { role: 'user', content: opts.userPrompt },
  ];

  const allTraces: AiToolTraceItem[] = [];
  const emittedTextChunks: string[] = [];
  let latestStagedOrder: StagedDcaOrderProposal | undefined;
  let modelUsed = '@cf/google/gemma-4-26b-a4b-it';
  let provider = byok ? `byok_${byok.provider}` : 'cloudflare_workers_ai';
  let reasoning: string | null = null;

  try {
    // Hard cap: max 1 tool-calling round to prevent infinite tool loops & UI hangs
    for (let round = 0; round < 1; round++) {
      const scoped = createScopedAbortSignal(opts.abortSignal, 16_000);
      let res: Response;
      try {
        res = await fetch(`${EDGE_WORKER_BASE}/api/ai/chat`, {
          method: 'POST',
          headers,
          signal: scoped.signal,
          body: JSON.stringify({
            locale: opts.locale,
            experienceMode: useTerminalStore.getState().experienceMode,
            modelTier: opts.modelTier,
            stream: false,
            enableTools: true,
            telemetry: collectTerminalTelemetrySnapshot(),
            messages: wireMessages,
          }),
        });
      } finally {
        scoped.cleanup();
      }

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `HTTP ${res.status}`);
      }

      const json = (await res.json()) as {
        reply?: string;
        reasoningSummary?: string | null;
        toolCalls?: {
          id: string;
          type: 'function';
          function: { name: string; arguments: string };
        }[];
        modelUsed?: string;
        provider?: string;
      };

      if (json.modelUsed) modelUsed = json.modelUsed;
      if (json.provider) provider = json.provider;
      opts.onMeta?.({ model: modelUsed, provider });

      if (json.reasoningSummary) {
        reasoning = reasoning ? `${reasoning}\n\n${json.reasoningSummary}` : json.reasoningSummary;
        opts.onReasoning?.(json.reasoningSummary);
      }

      const toolCalls = Array.isArray(json.toolCalls) ? json.toolCalls : [];
      const replyText = (json.reply || '').trim();
      if (replyText) {
        const sep = emittedTextChunks.length > 0 ? '\n\n' : '';
        emittedTextChunks.push(replyText);
        opts.onDelta(`${sep}${replyText}`);
      }

      if (toolCalls.length === 0) {
        if (emittedTextChunks.length > 0) {
          return {
            content: emittedTextChunks.join('\n\n'),
            reasoning,
            modelUsed,
            provider,
            latencyMs: Date.now() - startedAt,
            isOfflineFallback: false,
            toolTraces: allTraces,
            stagedOrder: latestStagedOrder,
          };
        }
        break;
      }

      // Append assistant tool-call request turn, execute every tool on client stores, and loop!
      wireMessages.push({
        role: 'assistant',
        content: replyText,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const parsedArgs = parseToolArgs(tc.function.arguments);
        const trace: AiToolTraceItem = {
          id: tc.id,
          name: tc.function.name,
          args: parsedArgs,
          status: 'running',
          summary: `Running ${tc.function.name}...`,
        };
        opts.onToolTrace?.(trace);

        if (tc.function.name === 'verify_ledger_proof') {
          const curLedger = useTerminalStore.getState().edgeForecastLedger;
          if (!curLedger || curLedger.length === 0) {
            const fetched = await fetchVerifyProofBundle(
              typeof parsedArgs.dateUtc === 'string' ? parsedArgs.dateUtc : undefined
            ).catch(() => null);
            if (fetched && Array.isArray(fetched.entries) && fetched.entries.length > 0) {
              useQuantTerminalStore.setState({
                edgeForecastLedger: fetched.entries,
                edgeLedgerVerified: Boolean(fetched.chainVerified),
              });
            }
          }
        }

        const execResult = executeClientQuantTool(tc.function.name, tc.function.arguments);
        trace.status = 'completed';
        trace.summary = execResult.summary;
        trace.data = execResult.data;
        allTraces.push(trace);
        opts.onToolTrace?.(trace);

        if (execResult.stagedOrder) {
          latestStagedOrder = execResult.stagedOrder;
          opts.onStagedOrder?.(execResult.stagedOrder);
        }

        wireMessages.push({
          role: 'tool',
          name: tc.function.name,
          tool_call_id: tc.id,
          content: JSON.stringify(execResult.data),
        });
      }
    }

    // Final Streaming SSE Synthesis Round after tools finish (real token streaming + 20s timeout guard!)
    const scopedStream = createScopedAbortSignal(opts.abortSignal, 20_000);
    let streamRes: Response;
    let streamed: { content: string; reasoning: string | null; modelUsed: string; provider: string };
    try {
      streamRes = await fetch(`${EDGE_WORKER_BASE}/api/ai/chat`, {
        method: 'POST',
        headers,
        signal: scopedStream.signal,
        body: JSON.stringify({
          locale: opts.locale,
          experienceMode: useTerminalStore.getState().experienceMode,
          modelTier: opts.modelTier,
          stream: true,
          enableTools: false,
          telemetry: collectTerminalTelemetrySnapshot(),
          messages: wireMessages,
        }),
      });

      if (!streamRes.ok) {
        throw new Error(`SSE synthesis HTTP ${streamRes.status}`);
      }

      let separatedForStream = false;
      streamed = await consumeSseResponse(streamRes, {
        onDelta: (chunk) => {
          if (!separatedForStream && emittedTextChunks.length > 0 && chunk) {
            separatedForStream = true;
            opts.onDelta(`\n\n${chunk}`);
          } else {
            opts.onDelta(chunk);
          }
        },
        onReasoning: opts.onReasoning,
        onMeta: opts.onMeta,
      });
    } finally {
      scopedStream.cleanup();
    }

    const combinedContent = [...emittedTextChunks, streamed.content].filter(Boolean).join('\n\n');

    return {
      content: combinedContent,
      reasoning: streamed.reasoning || reasoning,
      modelUsed: streamed.modelUsed || modelUsed,
      provider: streamed.provider || provider,
      latencyMs: Date.now() - startedAt,
      isOfflineFallback: false,
      toolTraces: allTraces,
      stagedOrder: latestStagedOrder,
    };
  } catch (err: any) {
    // Only abort silently when the user explicitly clicked Stop; client timeouts always degrade into offline SSOT reply
    if (opts.abortSignal?.aborted) {
      throw err;
    }
    const offlineText = buildOfflineQuantFallbackReply(opts.userPrompt, opts.locale, telemetry);
    opts.onDelta(offlineText);
    return {
      content: offlineText,
      reasoning: null,
      modelUsed: 'offline-ssot-fallback',
      provider: 'local_fallback',
      latencyMs: Date.now() - startedAt,
      isOfflineFallback: true,
      toolTraces: allTraces,
      stagedOrder: latestStagedOrder,
    };
  }
}

/**
 * Progressive-enhancement WebMCP (`navigator.modelContext`) bridge for supporting Chrome AI browsers.
 */
let webMcpRegistered = false;
export function registerWebMcpTools(): void {
  if (webMcpRegistered || typeof navigator === 'undefined') return;
  const navAny = navigator as unknown as {
    modelContext?: {
      registerTool?: (tool: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        execute: (args: Record<string, unknown>) => Promise<unknown> | unknown;
      }) => void;
    };
  };
  if (!navAny.modelContext?.registerTool) return;

  try {
    navAny.modelContext.registerTool({
      name: 'get_quant_telemetry',
      description: 'Read live SSOT Bitcoin spot, on-chain valuation, Deribit options, FRED macro, and Confluence metrics.',
      inputSchema: { type: 'object', properties: {} },
      execute: () => collectTerminalTelemetrySnapshot(),
    });
    navAny.modelContext.registerTool({
      name: 'run_custom_backtest',
      description: 'Run BTC DCA historical backtest vs Gold SJC & VND Bank Savings.',
      inputSchema: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          monthlyBudgetUsd: { type: 'number' },
          strategy: { type: 'string' },
        },
      },
      execute: (args) => executeClientQuantTool('run_custom_backtest', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'compute_price_target_odds',
      description: 'Compute Student-t / DVOL sigma probability and valuation multiples at a target BTC price.',
      inputSchema: {
        type: 'object',
        properties: {
          targetPriceUsd: { type: 'number' },
          horizonDays: { type: 'number' },
        },
        required: ['targetPriceUsd', 'horizonDays'],
      },
      execute: (args) => executeClientQuantTool('compute_price_target_odds', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'bitcoin_quant_run_institutional_stress_test',
      description: 'Simulate simultaneous BTC price shock % and DVOL volatility spike against 3-layer cost-basis floors (200W MA, True Market Mean, Realized), 4-state Markov transition, Fractional Kelly multiplier, and STH 155D trailing stop.',
      inputSchema: {
        type: 'object',
        properties: {
          priceShockPct: { type: 'number' },
          dvolShockPts: { type: 'number' },
        },
        required: ['priceShockPct'],
      },
      execute: (args) => executeClientQuantTool('run_institutional_stress_test', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'run_econometric_hypothesis',
      description: 'Run MacKinnon (2010) ADF/Engle-Granger, Granger causality, OLS, or Student-t Event Study tests on historical BTC candles.',
      inputSchema: {
        type: 'object',
        properties: {
          testType: { type: 'string' },
          varX: { type: 'string' },
          varY: { type: 'string' },
          windowDays: { type: 'number' },
        },
        required: ['testType'],
      },
      execute: (args) => executeClientQuantTool('run_econometric_hypothesis', args).data,
    });
    navAny.modelContext.registerTool({
      name: 'get_v3_execution_plan',
      description: 'Compute the live 3-Tier Shared Allocation Kernel execution plan (Market Spot / Tactical Limit / Floor Limit).',
      inputSchema: {
        type: 'object',
        properties: {
          budgetUsd: { type: 'number' },
        },
      },
      execute: (args) => executeClientQuantTool('get_v3_execution_plan', args).data,
    });
    webMcpRegistered = true;
  } catch {
    // Non-standard WebMCP implementation or permission denied
  }
}
