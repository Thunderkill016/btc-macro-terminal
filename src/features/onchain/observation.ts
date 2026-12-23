import type { HybridOnchainResponse as Hybrid, InstitutionalOnchainFlowsResponse as Flows } from '../../infrastructure/api/institutionalQuantClient';
import { DEFAULT_MAX_AGE_MS as ttl } from '../../domain/quant/dataContractGuards';

const DAY = 86400000;
export function utcAge(date: string | undefined | null, now: number) {
  if (!date || !/^\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z)?$/.test(date)) return null;
  const t = Date.parse(date);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date.slice(0, 10) ? now - t : null;
}
function current(date: string | undefined | null, now: number, maxAge?: number) {
  const age = utcAge(date, now);
  if (age == null || age < 0) return false;
  return maxAge === undefined ? date?.slice(0, 10) === new Date(now).toISOString().slice(0, 10) : age <= maxAge;
}
function describe(date: string | null | undefined, now: number, vi: boolean) {
  const age = utcAge(date, now);
  if (age == null || !date) return vi ? 'Thiếu ngày hợp lệ' : 'No valid date';
  return date.slice(0, 10) + (age < 0 ? (vi ? ' · Tương lai' : ' · Future') : ' · ' + Math.floor(age / DAY) + (vi ? ' ngày' : 'd'));
}
function usable(data: Hybrid | null, now: number) {
  const age = utcAge(data?.ingested_at, now);
  return data?.mode === 'live' && !data.local_cache && age != null && age >= 0;
}
export function dailyMetric(data: Hybrid | null, key: string, now: number) {
  const m = data?.metrics?.find(x => x.key === key);
  if (!m || !usable(data, now) || m.is_simulated || m.freshness_status !== 'live' ||
      m.delayed === true || !m.source?.trim() || !Number.isFinite(m.value) ||
      !current(m.observed_at, now) || [m.ingested_at, m.available_at].some(d => (utcAge(d, now) ?? -1) < 0)) return null;
  return m.value;
}
export function soprStatus(data: Hybrid | null, now: number, vi: boolean) {
  const m = data?.metrics?.find(x => x.key === 'sopr');
  const proxy = m?.sopr_kind === 'proxy' || /coin\s*metrics|proxy|capreal/i.test(m?.source ?? '');
  const value = m?.value != null && Number.isFinite(m.value) && m.value > 0 ? m.value : null;
  const eligible = value !== null && !proxy && m?.sopr_kind === 'direct' && m.delayed === false &&
    m.unit === 'ratio' && m.update_frequency === 'Daily UTC' && dailyMetric(data, 'sopr', now) !== null;
  const status: 'EXCLUDED' | 'VALUE' | 'OVERHEAT' | 'NEUTRAL' = !eligible ? 'EXCLUDED' : value < 1 ? 'VALUE' : value > 1.05 ? 'OVERHEAT' : 'NEUTRAL';
  const reason = value === null ? (vi ? 'Thiếu dữ liệu' : 'Missing') : data?.local_cache ? 'Cache' :
    data?.mode === 'simulated' || m?.is_simulated ? (vi ? 'Mô phỏng' : 'Simulation') :
    eligible ? 'Daily UTC' : m?.delayed || m?.freshness_status === 'delayed' || !current(m?.observed_at, now)
    ? (vi ? 'Trễ / chưa xác nhận' : 'Delayed / unconfirmed') : (vi ? 'Chưa đủ tin cậy' : 'Unverified');
  const detail = [proxy ? 'Proxy' : 'SOPR', m?.source || '—', describe(m?.observed_at, now, vi), reason,
    eligible ? '' : vi ? 'Loại khỏi tổng hợp' : 'Excluded'].filter(Boolean).join(' · ');
  return { status, eligible, value, proxy, reason, detail, date: m?.observed_at };
}

export function sthStatus(data: Hybrid | null, now: number, vi: boolean) {
  const b = data?.bottom_exhaustion?.sth_sopr;
  const ct = data?.cointime_utxo;
  const p = b ?? { value: ct?.sthSopr, date: ct?.sthSoprDate, delayed: ct?.sthSoprDelayed,
    is_lkg: ct?.sthSoprIsLkg, cohort: 'sth', source: 'BGeometrics · Cointime' };
  const value = p.value != null && Number.isFinite(p.value) && p.value > 0 ? p.value : null;
  const eligible = value !== null && usable(data, now) && p.cohort === 'sth' && p.delayed === false &&
    p.is_lkg === false && current(p.date, now, ttl.sth_sopr);
  const detail = [p.source || 'BGeometrics · STH', describe(p.date, now, vi),
    p.delayed === true ? (vi ? 'Nguồn báo trễ' : 'Delayed') :
      p.delayed === false && p.cohort === 'sth' ? 'delayed=false' : (vi ? 'Chưa rõ độ trễ' : 'Delay unknown'),
    p.is_lkg || data?.local_cache ? 'LKG' : '', eligible
      ? value < 1 ? (vi ? 'STH dưới hòa vốn' : 'STH below break-even') : (vi ? 'STH từ hòa vốn' : 'STH at/above break-even')
      : (vi ? 'Chỉ tham khảo' : 'Reference only')].filter(Boolean).join(' · ');
  return { value, eligible, detail };
}

export function matrixEligibility(data: Hybrid | null, flows: Flows | null, now: number, freshSpot: boolean) {
  const ct = data?.cointime_utxo;
  const anchor = usable(data, now) && freshSpot && !!ct && (utcAge(ct.fetchedAtUtc,now) ?? -1) >= 0 && ['bgeometrics_cointime_cdn','bgeometrics_cointime_hybrid'].includes(ct.source);
  const premium = flows?.coinbasePremium;
  const ssr = flows?.stablecoinSsr;
  return [
    data?.history_version === 2 && dailyMetric(data, 'mvrv_zscore', now) !== null,
    false, // NUPL = 1 - 1/MVRV. Reference only, never a second vote.
    data?.history_version === 2 && (dailyMetric(data, 'puell_multiple', now) !== null ||
      (data.metrics.some(m => m.key === 'miner_reserve_btc' && m.unit === '× Puell') && dailyMetric(data, 'miner_reserve_btc', now) !== null)),
    soprStatus(data, now, true).eligible,
    anchor && Number.isFinite(ct.trueMarketMeanUtxoUsd) && ct.trueMarketMeanUtxoUsd! > 0 && current(ct.trueMarketMeanUtxoDate, now, ttl.true_market_mean),
    anchor && !ct.sthIsLkg && !ct.sthStale && Number.isFinite(ct.sthRealizedPriceUtxoUsd) && ct.sthRealizedPriceUtxoUsd! > 0 && current(ct.sthRealizedPriceDate, now, ttl.sth_realized_price),
    !!premium?.source?.startsWith('coinbase_vs_') && premium.totalHours24h === 24 && Number.isFinite(premium?.avg24hPct) && current(flows?.fetchedAtUtc, now) &&
      Date.parse(premium.hourly168?.[premium.hourly168.length - 1]?.tsIso) + 3600000 === Math.floor(now / 3600000)*3600000,
    ssr?.source === 'defillama_live' && current(flows?.fetchedAtUtc, now) && Number.isFinite(ssr.ssr) && current(ssr.observedDateUtc, now),
  ];
}
