export interface BgObservation {
  d?: string;
  unixTs?: number;
  delayed?: boolean;
  sopr?: string | number;
  sthSopr?: string | number;
}

export function bgObservation(raw: BgObservation | null | undefined, cohort: 'all' | 'sth') {
  const value = Number(cohort === 'sth' ? raw?.sthSopr : raw?.sopr);
  if (!Number.isFinite(value) || value <= 0) return null;
  const day = raw?.d;
  const t = day ? Date.parse(day + 'T00:00:00Z') : NaN;
  const unixTs = raw?.unixTs ?? null;
  const date = day && Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day &&
    (unixTs === null || unixTs * 1000 === t) ? day : null;
  const delayed = typeof raw?.delayed === 'boolean' ? raw.delayed : null;
  return {
    cohort, date, unixTs, value: Number(value.toFixed(4)), delayed, is_lkg: false,
    source: cohort === 'sth' ? 'bitcoin-data.com/v1/sth-sopr/last' : 'bitcoin-data.com/v1/sopr/last',
    status_vi: delayed ? 'Nguồn báo trễ' : delayed === false ? 'Cần đối chiếu ngày quan sát' : 'Chưa rõ độ trễ',
  };
}

export { capDeltaProxy } from '../../../src/domain/quant/onchainDaily';
