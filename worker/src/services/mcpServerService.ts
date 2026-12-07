import { readD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import { readStrategyGateEvents } from './strategyGateLedgerService';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
  };
}

export const MCP_READONLY_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'get_btc_live_snapshot',
    description: 'Read latest Composite BTC Spot, MVRV, 200W MA, Hard Gate v6.1 sizing & Fear/Greed from D1 cache.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_derivatives_risk',
    description: 'Read multi-exchange Futures OI, Funding 8H, Hyperliquid/dYdX on-chain share, Deribit Options & Liquidation magnets.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_onchain_etf_flows',
    description: 'Read US Spot ETF 7D/30D flows, Cointime UTXO True Market Mean, STH Cost Basis & FRED Macro liquidity.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_sha256_proof_bundle',
    description: 'Read SHA-256 Forecast Ledger chain summary & Hard Gate v6.1 Strategy Transition events.',
    inputSchema: { type: 'object', properties: {} },
  },
];

export async function buildPublicSnapshotData(env: Env): Promise<Record<string, unknown>> {
  const [term, deriv, macro, etf, cointime, gateEvents] = await Promise.all([
    readD1EdgeCache<any>(env.DB, 'terminal_state_v4').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'macro_live_v9').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'etf_flows_live_v4').catch(() => null),
    readD1EdgeCache<any>(env.DB, 'cointime_utxo_v3').catch(() => null),
    readStrategyGateEvents(env.DB, 10).catch(() => []),
  ]);

  return {
    version: '6.1.0',
    read_only: true,
    generated_at_utc: new Date().toISOString(),
    spot: term?.data?.live ?? null,
    quant: term?.data?.quant ?? null,
    cointime_utxo: cointime?.data ?? null,
    macro_fred: macro?.data?.fred ?? null,
    etf_flows: etf?.data
      ? {
          source: etf.data.source,
          dayNetInflowMillionsUSD: etf.data.dayNetInflowMillionsUSD,
          flow7dMillionsUSD: etf.data.flow7dMillionsUSD,
          flow30dMillionsUSD: etf.data.flow30dMillionsUSD,
        }
      : null,
    derivatives_summary: deriv?.data?.summary ?? null,
    leverage_percentile_1y: deriv?.data?.leverage_percentile_1y ?? null,
    recent_strategy_gate_events: gateEvents,
  };
}

export async function handlePublicSnapshotEndpoint(
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const payload = await buildPublicSnapshotData(env);
  return new Response(JSON.stringify(payload), {
    headers: {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=60',
    },
  });
}

export async function handleMcpJsonRpcRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (request.method === 'GET') {
    return new Response(
      JSON.stringify({
        protocolVersion: '2024-11-05',
        serverInfo: {
          name: 'btc-quant-analytics-mcp',
          version: '6.1.0',
          readOnly: true,
        },
        capabilities: { tools: { listChanged: false } },
        tools: MCP_READONLY_TOOLS,
        snapshotEndpoint: '/api/v1/public/snapshot',
      }),
      { headers: { ...corsHeaders, 'Cache-Control': 'public, max-age=60' } }
    );
  }

  let body: { id?: unknown; method?: string; params?: { name?: string } } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' },
      }),
      { status: 400, headers: corsHeaders }
    );
  }

  const rpcId = body.id ?? null;
  const method = body.method;

  if (method === 'initialize') {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'btc-quant-analytics-mcp', version: '6.1.0' },
          capabilities: { tools: { listChanged: false } },
        },
      }),
      { headers: corsHeaders }
    );
  }

  if (method === 'tools/list') {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: { tools: MCP_READONLY_TOOLS },
      }),
      { headers: corsHeaders }
    );
  }

  if (method === 'tools/call') {
    const toolName = body.params?.name;
    let toolResult: unknown = null;

    if (toolName === 'get_btc_live_snapshot') {
      const term = await readD1EdgeCache<any>(env.DB, 'terminal_state_v4').catch(() => null);
      toolResult = term?.data ?? { status: 'cache_warming' };
    } else if (toolName === 'get_derivatives_risk') {
      const deriv = await readD1EdgeCache<any>(env.DB, 'derivatives_inst_live_v9').catch(() => null);
      toolResult = deriv?.data ?? { status: 'cache_warming' };
    } else if (toolName === 'get_onchain_etf_flows') {
      const [etf, cointime, macro] = await Promise.all([
        readD1EdgeCache<any>(env.DB, 'etf_flows_live_v4').catch(() => null),
        readD1EdgeCache<any>(env.DB, 'cointime_utxo_v3').catch(() => null),
        readD1EdgeCache<any>(env.DB, 'macro_live_v9').catch(() => null),
      ]);
      toolResult = {
        etf: etf?.data ?? null,
        cointime: cointime?.data ?? null,
        macro: macro?.data?.fred ?? null,
      };
    } else if (toolName === 'get_sha256_proof_bundle') {
      const [gateEvents, ledgerCount] = await Promise.all([
        readStrategyGateEvents(env.DB, 20).catch(() => []),
        env.DB
          ? env.DB.prepare('SELECT COUNT(*) as cnt FROM forecast_ledger')
              .first<{ cnt: number }>()
              .catch(() => ({ cnt: 0 }))
          : Promise.resolve({ cnt: 0 }),
      ]);
      toolResult = {
        forecast_ledger_count: ledgerCount?.cnt ?? 0,
        strategy_gate_events: gateEvents,
      };
    } else {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
        }),
        { status: 400, headers: corsHeaders }
      );
    }

    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(toolResult) }],
        },
      }),
      { headers: corsHeaders }
    );
  }

  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    }),
    { status: 404, headers: corsHeaders }
  );
}
