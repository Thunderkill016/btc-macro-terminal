/**
 * ==============================================================================
 * D1-Backed Stale-While-Revalidate (SWR) Edge JSON Cache
 * ==============================================================================
 * Eliminates 3.5s–4.7s cold-start latencies on Cloudflare Workers by serving
 * pre-warmed JSON payloads from L1 (Cloudflare Cache API) -> L2 (D1 table
 * `edge_json_cache`) in <150ms, while refreshing stale entries asynchronously
 * via `ctx.waitUntil(...)` and a 10-minute pre-warm Cron.
 */

export interface D1CacheRow {
  cache_key: string;
  payload_json: string;
  updated_at: number;
}

const EDGE_CACHE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS edge_json_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`;

let edgeCacheTableEnsured = false;

async function ensureEdgeCacheTable(db: D1Database | undefined): Promise<void> {
  if (!db || edgeCacheTableEnsured) return;
  try {
    await db.prepare(EDGE_CACHE_TABLE_SQL).run();
    edgeCacheTableEnsured = true;
  } catch {
    // Non-fatal in mock or read-only test environments
  }
}

// One indexed read per invocation. A damaged row must not suppress other feeds.
export async function readCacheSet(db: D1Database, keys: string[], view?: 'flash') {
  // Do not transfer the whole on-chain history to evaluate one custom threshold.
  // Fixed SQL only. Keep all other consumers on the original, complete payload.
  const payload = view === 'flash' ? `CASE
    WHEN cache_key = 'onchain_hybrid_live_v8' AND json_valid(payload_json) THEN
      json_patch(json_object('metrics',json_object('mvrv_zscore',json_extract(payload_json,'$.metrics.mvrv_zscore'))),
        json_object('research',json_extract(payload_json,'$.research')))
    WHEN cache_key = 'derivatives_inst_live_v9' AND json_valid(payload_json) THEN
      json_object('ingested_at',json_extract(payload_json,'$.ingested_at'),
        'options_surface',json_extract(payload_json,'$.options_surface'),
        'coinbase_premium',json_extract(payload_json,'$.coinbase_premium'),
        'summary',json_extract(payload_json,'$.summary'))
    ELSE payload_json END` : 'payload_json';
  const rows = await db.prepare(`SELECT cache_key,${payload} AS payload_json,updated_at FROM edge_json_cache
    WHERE cache_key IN (${keys.map(() => '?').join(',')})`).bind(...keys).all<D1CacheRow>();
  const entries = new Map<string, {data: unknown; updatedAt: number}>();
  for (const row of rows.results) {
    try { entries.set(row.cache_key, { data: JSON.parse(row.payload_json), updatedAt: Number(row.updated_at) }); }
    catch { /* isolate bad payload */ }
  }
  return <T>(key: string) => (entries.get(key) as {data:T; updatedAt:number} | undefined) ?? null;
}

// A single SQL statement makes terminal and canonical visible atomically.
export async function publishCacheSet(db: D1Database, entries: Record<string,unknown>) {
  const now = Date.now();
  const rows = Object.entries(entries);
  await db.prepare(`INSERT INTO edge_json_cache(cache_key,payload_json,updated_at)
    VALUES ${rows.map(() => '(?,?,?)').join(',')}
    ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at
    WHERE excluded.updated_at >= edge_json_cache.updated_at`)
    .bind(...rows.flatMap(([key,data])=>[key, JSON.stringify(data), now])).run();
}

export async function readD1EdgeCache<T>(
  db: D1Database | undefined,
  cacheKey: string
): Promise<{ data: T; updatedAt: number } | null> {
  if (!db) return null;
  try {
    await ensureEdgeCacheTable(db);
    const row = await db
      .prepare('SELECT cache_key, payload_json, updated_at FROM edge_json_cache WHERE cache_key = ?')
      .bind(cacheKey)
      .first<D1CacheRow>();
    if (!row || typeof row.payload_json !== 'string') return null;
    const parsed = JSON.parse(row.payload_json) as T;
    const updatedAt = Number(row.updated_at) || 0;
    return { data: parsed, updatedAt };
  } catch {
    return null;
  }
}

export async function writeD1EdgeCache(
  db: D1Database | undefined,
  cacheKey: string,
  payload: unknown
): Promise<void> {
  if (!db) return;
  try {
    await ensureEdgeCacheTable(db);
    const json = typeof payload === 'string' ? payload : JSON.stringify(payload);
    await db
      .prepare(
        `INSERT INTO edge_json_cache (cache_key, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .bind(cacheKey, json, Date.now())
      .run();
  } catch {
    // Non-fatal in unit-test mock D1 environments
  }
}

let alertCooldownTableEnsured = false;

/**
 * Persistent D1 alert cooldown gate (survives Worker isolate recycles & PoP shifts).
 * Returns `true` and records `now` if the alert is allowed to fire; returns `false`
 * if still inside `cooldownMs`.
 */
export async function claimD1AlertCooldown(
  db: D1Database | undefined,
  alertKey: string,
  cooldownMs: number,
  triggerValue?: number
): Promise<boolean> {
  if (!db) return true;
  const now = Date.now();
  try {
    if (!alertCooldownTableEnsured) {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS alert_cooldowns (
            alert_key TEXT PRIMARY KEY,
            last_sent_at INTEGER NOT NULL,
            last_trigger_value REAL,
            cooldown_ms INTEGER NOT NULL
          )`
        )
        .run();
      alertCooldownTableEnsured = true;
    }

    const row = await db
      .prepare('SELECT last_sent_at FROM alert_cooldowns WHERE alert_key = ?')
      .bind(alertKey)
      .first<{ last_sent_at: number }>();

    if (row && Number.isFinite(Number(row.last_sent_at)) && now - Number(row.last_sent_at) < cooldownMs) {
      return false;
    }

    await db
      .prepare(
        `INSERT INTO alert_cooldowns (alert_key, last_sent_at, last_trigger_value, cooldown_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(alert_key) DO UPDATE SET
           last_sent_at = excluded.last_sent_at,
           last_trigger_value = excluded.last_trigger_value,
           cooldown_ms = excluded.cooldown_ms`
      )
      .bind(alertKey, now, triggerValue ?? null, cooldownMs)
      .run();
    return true;
  } catch {
    return true;
  }
}

export type PitFeatureDomain = 'ONCHAIN' | 'DERIVATIVES' | 'LIQUIDATION' | 'ETF' | 'MACRO';

let pitFeatureTableEnsured = false;

/**
 * Persists a server-authoritative Point-in-Time exogenous feature snapshot into D1
 * (`pit_feature_snapshots`), preserving distinct `featureDate` (observed) and
 * `availableAtUtc` (publication timestamp) for future zero-lookahead V3_C training.
 */
export async function upsertD1PitFeatureSnapshot(
  db: D1Database | undefined,
  entry: {
    featureDate: string;
    availableAtUtc: string;
    domain: PitFeatureDomain;
    payload: Record<string, unknown>;
    provenance: 'LIVE' | 'DELAYED_FREE_TIER' | 'FALLBACK';
  }
): Promise<void> {
  if (!db) return;
  try {
    if (!pitFeatureTableEnsured) {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS pit_feature_snapshots (
            feature_date TEXT NOT NULL,
            available_at_utc TEXT NOT NULL,
            domain TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            provenance TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (feature_date, domain)
          )`
        )
        .run();
      pitFeatureTableEnsured = true;
    }

    await db
      .prepare(
        `INSERT INTO pit_feature_snapshots (feature_date, available_at_utc, domain, payload_json, provenance, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(feature_date, domain) DO UPDATE SET
           available_at_utc = excluded.available_at_utc,
           payload_json = excluded.payload_json,
           provenance = excluded.provenance,
           created_at = excluded.created_at`
      )
      .bind(
        entry.featureDate.slice(0, 10),
        entry.availableAtUtc,
        entry.domain,
        JSON.stringify(entry.payload),
        entry.provenance,
        Date.now()
      )
      .run();
  } catch {
    // Non-fatal in mock/unit-test environments
  }
}

export async function readD1PitFeatureSnapshots(
  db: D1Database | undefined,
  days = 90
): Promise<
  Array<{
    feature_date: string;
    available_at_utc: string;
    domain: PitFeatureDomain;
    payload: Record<string, unknown>;
    provenance: string;
    created_at: number;
  }>
> {
  if (!db) return [];
  const limitRows = Math.max(5, Math.min(1825, Math.floor(days) * 5));
  try {
    const res = await db
      .prepare(
        `SELECT feature_date, available_at_utc, domain, payload_json, provenance, created_at
         FROM pit_feature_snapshots
         ORDER BY feature_date DESC, domain ASC
         LIMIT ?`
      )
      .bind(limitRows)
      .all<{
        feature_date: string;
        available_at_utc: string;
        domain: PitFeatureDomain;
        payload_json: string;
        provenance: string;
        created_at: number;
      }>();
    return (res.results || []).map((r) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(r.payload_json) as Record<string, unknown>;
      } catch {}
      return {
        feature_date: r.feature_date,
        available_at_utc: r.available_at_utc,
        domain: r.domain,
        payload,
        provenance: r.provenance,
        created_at: r.created_at,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Records a deduplicated (1-hour cooldown per source+check) data-quality audit event
 * into D1 `data_quality_events` so Data Health `recent_events` reflects live incidents.
 */
export async function recordD1DataQualityEvent(
  db: D1Database | undefined,
  event: {
    sourceName: string;
    checkName: string;
    severity: 'ok' | 'warn' | 'error';
    message: string;
  }
): Promise<void> {
  if (!db) return;
  try {
    const allowed = await claimD1AlertCooldown(
      db,
      `DQ_EVT:${event.sourceName}:${event.checkName}:${event.severity}`,
      3600_000
    );
    if (!allowed) return;
    await db
      .prepare(
        `INSERT INTO data_quality_events (source_name, check_name, severity, message, observed_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(
        event.sourceName.slice(0, 64),
        event.checkName.slice(0, 64),
        event.severity,
        event.message.slice(0, 240),
        Date.now()
      )
      .run();
  } catch {
    // Non-fatal
  }
}

export interface SwrServeOptions<T> {
  db: D1Database | undefined;
  ctx?: ExecutionContext;
  cacheKey: string;
  freshTtlMs: number;
  maxStaleMs: number;
  bypassCache?: boolean;
  corsHeaders: Record<string, string>;
  browserCacheMaxAgeSec?: number;
  shouldCache?: (data: T) => boolean;
  isValidCached?: (data: T) => boolean;
  producer: () => Promise<T>;
}

/**
 * Serves JSON via L1 Cloudflare Cache API -> L2 D1 `edge_json_cache` SWR -> live producer.
 */
export async function serveJsonWithSWR<T>(options: SwrServeOptions<T>): Promise<Response> {
  const {
    db,
    ctx,
    cacheKey,
    freshTtlMs,
    maxStaleMs,
    bypassCache = false,
    corsHeaders,
    browserCacheMaxAgeSec = 45,
    shouldCache,
    isValidCached,
    producer,
  } = options;

  const l1Cache =
    typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const l1Request = new Request(`https://btc-macro-terminal.internal/swr/${encodeURIComponent(cacheKey)}`);

  const baseHeaders = (cacheStatus: string): Record<string, string> => ({
    ...corsHeaders,
    'Cache-Control': `public, max-age=${browserCacheMaxAgeSec}, stale-while-revalidate=${Math.round(
      maxStaleMs / 1000
    )}`,
    'X-Cache-Status': cacheStatus,
  });

  if (!bypassCache) {
    // 1. L1 PoP Cache (fastest: ~10-40ms)
    if (l1Cache) {
      const l1Hit = await l1Cache.match(l1Request);
      if (l1Hit) {
        const l1Text = await l1Hit.text();
        let l1Ok = true;
        if (isValidCached) {
          try {
            l1Ok = isValidCached(JSON.parse(l1Text) as T);
          } catch {
            l1Ok = false;
          }
        }
        if (l1Ok) {
          return new Response(l1Text, {
            headers: baseHeaders('L1-HIT'),
          });
        }
        if (ctx) ctx.waitUntil(l1Cache.delete(l1Request).catch(() => {}));
      }
    }

    // 2. L2 Global D1 Cache (fast: ~60-150ms across all Cloudflare PoPs)
    const d1Hit = await readD1EdgeCache<T>(db, cacheKey);
    if (d1Hit && (!isValidCached || isValidCached(d1Hit.data))) {
      const ageMs = Date.now() - d1Hit.updatedAt;
      const serialized = JSON.stringify(d1Hit.data);

      if (ageMs <= freshTtlMs) {
        if (l1Cache && ctx) {
          const remainSec = Math.max(15, Math.floor((freshTtlMs - ageMs) / 1000));
          ctx.waitUntil(
            l1Cache.put(
              l1Request,
              new Response(serialized, {
                headers: {
                  'Content-Type': 'application/json',
                  'Cache-Control': `public, max-age=${remainSec}`,
                },
              })
            )
          );
        }
        return new Response(serialized, {
          headers: baseHeaders('D1-HIT'),
        });
      }

      if (ageMs <= maxStaleMs) {
        // Stale-while-revalidate: return cached JSON instantly and refresh in background!
        if (ctx) {
          ctx.waitUntil(
            (async () => {
              try {
                const fresh = await producer();
                if (!shouldCache || shouldCache(fresh)) {
                  const freshJson = JSON.stringify(fresh);
                  await writeD1EdgeCache(db, cacheKey, freshJson);
                  if (l1Cache) {
                    await l1Cache.put(
                      l1Request,
                      new Response(freshJson, {
                        headers: {
                          'Content-Type': 'application/json',
                          'Cache-Control': `public, max-age=${Math.max(30, Math.floor(freshTtlMs / 1000))}`,
                        },
                      })
                    );
                  }
                }
              } catch {
                // Keep stale D1 row intact on transient upstream error
              }
            })()
          );
        }
        return new Response(serialized, {
          headers: baseHeaders('D1-SWR'),
        });
      }
    }
  }

  // 3. Cold miss or explicit bypass -> compute live & populate L2 D1 + L1 Cache
  const fresh = await producer();
  const freshJson = JSON.stringify(fresh);
  if (!bypassCache && (!shouldCache || shouldCache(fresh))) {
    const persistWork = async () => {
      await writeD1EdgeCache(db, cacheKey, freshJson);
      if (l1Cache) {
        await l1Cache.put(
          l1Request,
          new Response(freshJson, {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${Math.max(30, Math.floor(freshTtlMs / 1000))}`,
            },
          })
        );
      }
    };
    if (ctx) {
      ctx.waitUntil(persistWork());
    } else {
      await persistWork();
    }
  }

  return new Response(freshJson, {
    headers: baseHeaders(bypassCache ? 'BYPASS' : 'MISS'),
  });
}
