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

interface CapDay {
  time: string;
  rcap: number | null;
  flowInUsd: number | null;
  flowOutUsd: number | null;
  issUsd: number | null;
}

// Legacy dimensionless turnover proxy. This is not a spent-output measurement.
export function capDeltaProxy(prev: CapDay, row: CapDay): number | null {
  const { flowInUsd: input, flowOutUsd: output, issUsd, rcap } = row;
  if (Date.parse(row.time) - Date.parse(prev.time) !== 86_400_000 ||
      prev.rcap == null || rcap == null || rcap <= 0 || prev.rcap <= 0 ||
      input == null || output == null || issUsd == null ||
      input < 0 || output < 0 || issUsd <= 0 ||
      ![prev.rcap, rcap, input, output, issUsd].every(Number.isFinite)) return null;
  const turnover = input + output + 8 * issUsd;
  const delta = (rcap - prev.rcap) / Math.max(2e9, 10 * turnover);
  return Number((1 + Math.max(-0.025, Math.min(0.035, delta))).toFixed(4));
}
