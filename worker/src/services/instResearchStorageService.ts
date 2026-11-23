import { fetchJsonTimed, type InstitutionalEnv } from './instSharedHelpers';

function sanitizePlainText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export async function handleReportsEndpoint(
  request: Request,
  env: InstitutionalEnv,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (request.method === 'GET') {
    try {
      const rows = await env.DB.prepare(
        'SELECT id, title, category, author, summary, payload_json, created_at FROM research_reports ORDER BY created_at DESC LIMIT 30'
      ).all();
      const reports = (rows.results || []).map((r: any) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        author: r.author,
        summary: r.summary,
        payload: safeJsonParse(r.payload_json, {}),
        created_at: r.created_at,
      }));
      return new Response(JSON.stringify({ reports, storage: 'cloudflare_d1' }), {
        headers: corsHeaders,
      });
    } catch (err: any) {
      return new Response(
        JSON.stringify({ reports: [], storage: 'degraded', error: err?.message || 'D1 unavailable' }),
        { headers: corsHeaders }
      );
    }
  }

  if (request.method === 'POST') {
    try {
      const body = (await request.json()) as any;
      const title = sanitizePlainText(body?.title, 160);
      const summary = sanitizePlainText(body?.summary, 2000);
      const category = sanitizePlainText(body?.category || 'QUANT_RESEARCH', 48) || 'QUANT_RESEARCH';
      const author = sanitizePlainText(body?.author || 'Quant Research Desk', 64) || 'Quant Research Desk';
      const payload = body?.payload && typeof body.payload === 'object' ? body.payload : {};

      if (!title || title.length < 3) {
        return new Response(JSON.stringify({ error: 'Report title must be at least 3 characters.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }

      const payloadJson = JSON.stringify(payload);
      if (payloadJson.length > 32768) {
        return new Response(JSON.stringify({ error: 'Report payload exceeds 32KB limit.' }), {
          status: 413,
          headers: corsHeaders,
        });
      }

      const id = `rpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const createdAt = Date.now();
      await env.DB.prepare(
        `INSERT INTO research_reports (id, title, category, author, summary, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, title, category, author, summary, payloadJson, createdAt)
        .run();

      try {
        await env.DB.prepare(
          'DELETE FROM research_reports WHERE id NOT IN (SELECT id FROM research_reports ORDER BY created_at DESC LIMIT ?)'
        )
          .bind(100)
          .run();
      } catch {}

      return new Response(
        JSON.stringify({
          id,
          title,
          category,
          author,
          summary,
          payload,
          created_at: createdAt,
          storage: 'cloudflare_d1',
        }),
        { status: 201, headers: corsHeaders }
      );
    } catch (err: any) {
      return new Response(JSON.stringify({ error: err?.message || 'Failed to save report' }), {
        status: 500,
        headers: corsHeaders,
      });
    }
  }

  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: corsHeaders,
  });
}

export async function handleExperimentsEndpoint(
  request: Request,
  env: InstitutionalEnv,
  corsHeaders: Record<string, string>
): Promise<Response> {
  if (request.method === 'GET') {
    try {
      const rows = await env.DB.prepare(
        'SELECT id, title, experiment_type, asset, parameters_json, summary_json, created_at FROM research_experiments ORDER BY created_at DESC LIMIT 30'
      ).all();
      const experiments = (rows.results || []).map((r: any) => ({
        id: r.id,
        title: r.title,
        experiment_type: r.experiment_type,
        asset: r.asset,
        parameters: safeJsonParse(r.parameters_json, {}),
        summary: safeJsonParse(r.summary_json, {}),
        created_at: r.created_at,
      }));
      return new Response(JSON.stringify({ experiments, storage: 'cloudflare_d1' }), {
        headers: corsHeaders,
      });
    } catch (err: any) {
      return new Response(
        JSON.stringify({ experiments: [], storage: 'degraded', error: err?.message || 'D1 unavailable' }),
        { headers: corsHeaders }
      );
    }
  }

  if (request.method === 'POST') {
    try {
      const body = (await request.json()) as any;
      const title = sanitizePlainText(body?.title, 160);
      const experimentType = sanitizePlainText(body?.experiment_type, 64);
      const asset = sanitizePlainText(body?.asset || 'BTC/USDT', 24) || 'BTC/USDT';
      const parameters = body?.parameters && typeof body.parameters === 'object' ? body.parameters : {};
      const summary = body?.summary && typeof body.summary === 'object' ? body.summary : {};

      if (!title || !experimentType) {
        return new Response(JSON.stringify({ error: 'Missing title or experiment_type.' }), {
          status: 400,
          headers: corsHeaders,
        });
      }

      const parametersJson = JSON.stringify(parameters);
      const summaryJson = JSON.stringify(summary);
      if (parametersJson.length + summaryJson.length > 32768) {
        return new Response(JSON.stringify({ error: 'Experiment payload exceeds 32KB limit.' }), {
          status: 413,
          headers: corsHeaders,
        });
      }

      const id = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const createdAt = Date.now();
      await env.DB.prepare(
        `INSERT INTO research_experiments (id, title, experiment_type, asset, parameters_json, summary_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, title, experimentType, asset, parametersJson, summaryJson, createdAt)
        .run();

      try {
        await env.DB.prepare(
          'DELETE FROM research_experiments WHERE id NOT IN (SELECT id FROM research_experiments ORDER BY created_at DESC LIMIT ?)'
        )
          .bind(100)
          .run();
      } catch {}

      return new Response(
        JSON.stringify({
          id,
          title,
          experiment_type: experimentType,
          asset,
          parameters,
          summary,
          created_at: createdAt,
          storage: 'cloudflare_d1',
        }),
        { status: 201, headers: corsHeaders }
      );
    } catch (err: any) {
      return new Response(JSON.stringify({ error: err?.message || 'Failed to persist experiment' }), {
        status: 500,
        headers: corsHeaders,
      });
    }
  }

  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: corsHeaders,
  });
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface D1TelemetrySnapshotInput {
  snapshot_date: string;
  spot_price_usd?: number | null;
  exchange_netflow_btc?: number | null;
  sopr?: number | null;
  off_exchange_supply_pct?: number | null;
  miner_reserve_btc?: number | null;
  long_liq_24h_usd?: number | null;
  short_liq_24h_usd?: number | null;
  total_liq_24h_usd?: number | null;
  aggregated_oi_usd?: number | null;
  funding_8h_pct?: number | null;
}

let telemetrySnapshotsTableEnsured = false;

async function ensureTelemetrySnapshotsTable(db: D1Database): Promise<void> {
  if (telemetrySnapshotsTableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS telemetry_snapshots (
        snapshot_date TEXT PRIMARY KEY,
        spot_price_usd REAL,
        exchange_netflow_btc REAL,
        sopr REAL,
        off_exchange_supply_pct REAL,
        miner_reserve_btc REAL,
        long_liq_24h_usd REAL,
        short_liq_24h_usd REAL,
        total_liq_24h_usd REAL,
        aggregated_oi_usd REAL,
        funding_8h_pct REAL,
        updated_at TEXT
      )`
    )
    .run();
  telemetrySnapshotsTableEnsured = true;
}

export async function upsertD1TelemetrySnapshot(
  db: D1Database | undefined,
  input: D1TelemetrySnapshotInput
): Promise<void> {
  if (!db) return;
  try {
    await ensureTelemetrySnapshotsTable(db);

    await db
      .prepare(
        `INSERT INTO telemetry_snapshots (
          snapshot_date, spot_price_usd, exchange_netflow_btc, sopr,
          off_exchange_supply_pct, miner_reserve_btc,
          long_liq_24h_usd, short_liq_24h_usd, total_liq_24h_usd,
          aggregated_oi_usd, funding_8h_pct, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(snapshot_date) DO UPDATE SET
          spot_price_usd = COALESCE(excluded.spot_price_usd, telemetry_snapshots.spot_price_usd),
          exchange_netflow_btc = COALESCE(excluded.exchange_netflow_btc, telemetry_snapshots.exchange_netflow_btc),
          sopr = COALESCE(excluded.sopr, telemetry_snapshots.sopr),
          off_exchange_supply_pct = COALESCE(excluded.off_exchange_supply_pct, telemetry_snapshots.off_exchange_supply_pct),
          miner_reserve_btc = COALESCE(excluded.miner_reserve_btc, telemetry_snapshots.miner_reserve_btc),
          long_liq_24h_usd = COALESCE(excluded.long_liq_24h_usd, telemetry_snapshots.long_liq_24h_usd),
          short_liq_24h_usd = COALESCE(excluded.short_liq_24h_usd, telemetry_snapshots.short_liq_24h_usd),
          total_liq_24h_usd = COALESCE(excluded.total_liq_24h_usd, telemetry_snapshots.total_liq_24h_usd),
          aggregated_oi_usd = COALESCE(excluded.aggregated_oi_usd, telemetry_snapshots.aggregated_oi_usd),
          funding_8h_pct = COALESCE(excluded.funding_8h_pct, telemetry_snapshots.funding_8h_pct),
          updated_at = excluded.updated_at`
      )
      .bind(
        input.snapshot_date,
        input.spot_price_usd ?? null,
        input.exchange_netflow_btc ?? null,
        input.sopr ?? null,
        input.off_exchange_supply_pct ?? null,
        input.miner_reserve_btc ?? null,
        input.long_liq_24h_usd ?? null,
        input.short_liq_24h_usd ?? null,
        input.total_liq_24h_usd ?? null,
        input.aggregated_oi_usd ?? null,
        input.funding_8h_pct ?? null,
        new Date().toISOString()
      )
      .run();
  } catch {
    // Non-fatal in read-only or mock DB environments
  }
}

export async function handleTelemetryHistoryEndpoint(
  env: InstitutionalEnv,
  corsHeaders: Record<string, string>
): Promise<Response> {
  try {
    await ensureTelemetrySnapshotsTable(env.DB);
    const rows = await env.DB.prepare(
      'SELECT * FROM telemetry_snapshots ORDER BY snapshot_date DESC LIMIT 90'
    ).all();
    return new Response(
      JSON.stringify({
        asset: 'BTC/USDT',
        storage: 'cloudflare_d1',
        snapshots: rows.results || [],
      }),
      {
        headers: {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=60',
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({
        asset: 'BTC/USDT',
        storage: 'degraded',
        snapshots: [],
        error: err?.message || 'D1 unavailable',
      }),
      { headers: corsHeaders }
    );
  }
}

export async function handleHistoricalCandlesEndpoint(
  url: URL,
  corsHeaders: Record<string, string>,
  ctx?: ExecutionContext
): Promise<Response> {
  const days = Math.min(2000, Math.max(90, Number(url.searchParams.get('days')) || 1095));
  const cache =
    typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = new Request(`https://btc-macro-terminal.internal/api/v1/candles/history?days=${days}`);
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return new Response(await cached.text(), {
        headers: {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        },
      });
    }
  }

  const startDate = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const cmUrl = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD,FlowInExUSD,FlowOutExUSD&frequency=1d&start_time=${startDate}&page_size=2500`;
  const cmRes = await fetchJsonTimed<{
    data?: Array<{
      time?: string;
      PriceUSD?: string | null;
      FlowInExUSD?: string | null;
      FlowOutExUSD?: string | null;
    }>;
  }>(cmUrl, 6000);

  const rawRows = (cmRes?.data || []).filter((r) => r.time && r.PriceUSD != null && Number(r.PriceUSD) > 0);
  const candles = rawRows.map((r, i) => {
    const close = Number(Number(r.PriceUSD).toFixed(2));
    const prevClose = i > 0 ? Number(Number(rawRows[i - 1].PriceUSD).toFixed(2)) : close;
    const high = Number((Math.max(openOrPrev(prevClose, close), close) * 1.008).toFixed(2));
    const low = Number((Math.min(openOrPrev(prevClose, close), close) * 0.992).toFixed(2));
    const volUsd = (Number(r.FlowInExUSD) || 0) + (Number(r.FlowOutExUSD) || 0);
    return {
      date: (r.time || '').slice(0, 10),
      time: Math.floor(new Date(r.time || Date.now()).getTime() / 1000),
      open: prevClose,
      high,
      low,
      close,
      volumeUsd: Math.round(volUsd),
    };
  });

  const payload = JSON.stringify({
    asset: 'BTC/USD',
    source: 'CoinMetrics Community v4 Edge Cache',
    days_requested: days,
    count: candles.length,
    candles,
  });

  if (cache && candles.length > 0 && ctx) {
    ctx.waitUntil(
      cache.put(
        cacheKey,
        new Response(payload, {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=86400',
          },
        })
      )
    );
  }

  return new Response(payload, {
    headers: {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  });
}

function openOrPrev(prev: number, curr: number): number {
  return Number.isFinite(prev) && prev > 0 ? prev : curr;
}

