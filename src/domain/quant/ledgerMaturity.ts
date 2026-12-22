// Match a D1 snapshot only on its UTC target date and after the full horizon.
// created_at is a database timestamp, not independent proof of publication.
export function issuedBeforeTarget(row: { timestamp_utc: string; date_utc: string; created_at?: number },
    target: { timestamp_utc: string; date_utc: string; created_at?: number }, now: number, h: number) {
  const issued = Date.parse(row.timestamp_utc);
  const due = issued + h * 86400000;
  const observed = Date.parse(target.timestamp_utc);
  if (!Number.isSafeInteger(h) || h <= 0 || !Number.isFinite(now) ||
      !Number.isFinite(new Date(due).getTime()) || !Number.isFinite(observed) ||
      !row.created_at || !target.created_at || !Number.isFinite(new Date(row.created_at).getTime()) ||
      !Number.isFinite(new Date(target.created_at).getTime())) return false;
  const day = (ms: number) => new Date(ms).toISOString().slice(0,10);
  return day(issued) === row.date_utc && day(due) === target.date_utc && day(observed) === target.date_utc &&
    issued <= row.created_at && day(row.created_at) === row.date_utc && row.created_at < due &&
    observed >= due && observed <= target.created_at && target.created_at <= now;
}

function isoWeekKey(dateIso: string): string {
  const dt = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return dateIso.slice(0, 7);
  const day = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      ((dt.getTime() - firstThu.getTime()) / 86_400_000 -
        3 +
        ((firstThu.getUTCDay() + 6) % 7)) /
        7
    );
  return `${dt.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export interface PriceObservation {
  date_utc: string;
  timestamp_utc?: string;
  created_at?: number;
  spot_price: number;
}

// Price movement only. Never infer forecast accuracy from an unsigned projection.
export function pricePairs30d(rows: readonly PriceObservation[], now = Date.now()) {
  const byDay = new Map<string, PriceObservation | null>();
  for (const row of rows) {
    byDay.set(row.date_utc, byDay.has(row.date_utc) ? null : row);
  }
  const dates: string[] = [];
  const weeks = new Set<string>();
  let sum = 0;
  for (const start of byDay.values()) {
    if (!start?.timestamp_utc || !Number.isFinite(start.spot_price) || start.spot_price <= 0) continue;
    const due = new Date(Date.parse(start.timestamp_utc) + 30 * 86400000);
    if (!Number.isFinite(due.getTime()) || due.getTime() > now) continue;
    const end = byDay.get(due.toISOString().slice(0,10));
    if (!end?.timestamp_utc || !Number.isFinite(end.spot_price) || end.spot_price <= 0) continue;
    if (!issuedBeforeTarget({...start, timestamp_utc:start.timestamp_utc},
        {...end, timestamp_utc:end.timestamp_utc}, now, 30)) continue;
    dates.push(start.date_utc);
    weeks.add(isoWeekKey(start.date_utc));
    sum += 100 * (end.spot_price / start.spot_price - 1);
  }
  dates.sort();
  return {
    dates, weeks: weeks.size,
    averageReturn: dates.length ? Number((sum / dates.length).toFixed(2)) : null,
  };
}

export interface VerifiedOutcome {
  issued: number;
  available: number;
  probability: number;
  loss: 0 | 1;
}

// Inputs are already hash-checked, one observation per UTC origin, same model and event.
// A prior label must have been recorded strictly before each forecast, even on the same day.
export function compareLedgerBrier(rows: readonly VerifiedOutcome[], minimum: number) {
  let model = 0, baseline = 0;
  const origins: string[] = [];
  for (const row of rows) {
    const history = rows.filter(previous => previous.available < row.issued);
    if (!history.length) continue;
    const frequency = history.reduce((sum, r) => sum + r.loss, 0) / history.length;
    model += (row.probability - row.loss) ** 2;
    baseline += (frequency - row.loss) ** 2;
    origins.push(new Date(row.issued).toISOString().slice(0, 10));
  }
  origins.sort();
  const n = origins.length;
  return {
    origins,
    modelBrier: n ? model / n : null,
    baselineBrier: n ? baseline / n : null,
    skill: n >= minimum && baseline > 0 ? Number((1 - model / baseline).toFixed(3)) : null,
  };
}
