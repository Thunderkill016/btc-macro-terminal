import { validTime } from '../../../src/domain/quant/canonicalSnapshot';

type Row = Record<string, unknown>;
const object = (v: unknown): Row => v && typeof v === 'object' ? v as Row : {};
export type Feed = 'macro' | 'etf' | 'onchain' | 'alfred';
type Vintage = { series: string; at: string; value: number; source: string; version: string };

export function observations(feed: Feed, payload: unknown, now: number) {
  const rows: Vintage[] = [], p = object(payload);
  function add(series: string, at: unknown, value: unknown, source: unknown, version = 'v1') {
    if (!validTime(at,now) || typeof value !== 'number' || !Number.isFinite(value) ||
        typeof source !== 'string' || !source.trim()) return;
    rows.push({series, at:new Date(at).toISOString(), value, source, version});
  }
  if (feed === 'macro' && p.source !== 'fallback_model') {
    // Never use the scalar M2 default when the upstream observation list is empty.
    const m2 = Array.isArray(p.m2History24M) ? object(p.m2History24M.at(-1)) : {};
    if (m2.date === p.usM2Date && typeof m2.value === 'number' && Number(m2.value.toFixed(1)) === p.usM2Billions)
      add('M2_USD_BN',m2.date,m2.value,p.m2Source);
    if (p.fedNetLiquiditySource === 'fred_live' || p.fedNetLiquiditySource === 'fed_h41_live')
      add('FED_NET_LIQ_USD_T',p.fedNetLiquidityUpdatedAt,p.fedNetLiquidityTrillions,
        p.liquidityVintageSource,'walcl-tga-rrp-v1');
  }
  // One explicitly supplied ALFRED release per series/date. A release date is NOT a local receive time.
  if (feed === 'alfred' && typeof p.series_id === 'string' && /^[A-Z0-9_]+$/.test(p.series_id)
      && validTime(p.realtime_start,now) && validTime(p.date,Date.parse(p.realtime_start))) {
    const value = typeof p.value === 'string' && /^-?\d+(\.\d+)?$/.test(p.value) ? Number(p.value) : p.value;
    add(p.series_id,p.date,value,'ALFRED','native-v1');
  }
  if (feed === 'etf' && ['farside_etf_live','bitbo_etf_live'].includes(String(p.source))) {
    add('ETF_DAY_USD_M',p.latestDateIso,p.dayNetInflowMillionsUSD,p.source);
    add('ETF_7D_USD_M',p.latestDateIso,p.flow7dMillionsUSD,p.source,'calendar7d-v1');
  }
  if (feed === 'onchain' && p.mode === 'live') {
    for (const item of Array.isArray(p.metrics) ? p.metrics : []) {
      const m = object(item);
      if (m.is_simulated !== false || !['live','delayed'].includes(String(m.freshness_status))) continue;
      if (m.key === 'mvrv_zscore' || m.key === 'nupl' || m.key === 'active_addresses')
        add(m.key,m.observed_at,m.value,m.source,m.key === 'mvrv_zscore' ? 'rolling365d-v1' : 'daily-v1');
    }
    const ratio = object(p.research);
    add('MVRV',ratio.at,ratio.mvrv,'Coin Metrics Community','mcap-rcap-v1');
    const c = object(p.cointime_utxo);
    if (c.source === 'bgeometrics_cointime_cdn') {
      add('TMM_USD',c.trueMarketMeanUtxoDate,c.trueMarketMeanUtxoUsd,c.source);
      if (!c.rpIsLkg) add('REALIZED_USD',c.realizedPriceDate,c.realizedPriceUtxoUsd,c.source);
      if (!c.sthIsLkg) add('STH_REALIZED_USD',c.sthRealizedPriceDate,c.sthRealizedPriceUtxoUsd,c.source);
    }
  }
  return rows;
}

// Compare only the last release of this observation, so revisions A → B → A survive.
export const appendSql = `INSERT INTO macro_vintages
  (series_id,observed_at,ingested_at,value,source,formula_version)
  SELECT ?,?,?,?,?,? WHERE ? IS NOT (
    SELECT value FROM macro_vintages WHERE series_id=? AND observed_at=? AND source=?
      AND formula_version=? ORDER BY ingested_at DESC LIMIT 1)`;
export async function recordVintages(db: D1Database, feed: Feed, payload: unknown, now = Date.now()) {
  try {
    const batch = observations(feed,payload,now).map(r => db.prepare(appendSql)
      .bind(r.series,r.at,new Date(now).toISOString(),r.value,r.source,r.version,r.value,r.series,r.at,r.source,r.version));
    if (batch.length) await db.batch(batch);
  } catch {
    console.warn('PIT append failed',feed);
  }
}

export function asOfVintage(db: D1Database, series: string, source: string, version: string,
    observedThrough: number, knownBy: number) {
  return db.prepare(`SELECT * FROM macro_vintages WHERE series_id=? AND source=? AND formula_version=?
    AND observed_at<=? AND ingested_at<=? ORDER BY observed_at DESC, ingested_at DESC LIMIT 1`)
    .bind(series,source,version,new Date(observedThrough).toISOString(),new Date(knownBy).toISOString()).first();
}
