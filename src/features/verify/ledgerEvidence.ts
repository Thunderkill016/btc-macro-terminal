import type { SettledTrackRecordRow } from '../../infrastructure/api/edgeQuantClient';

// Read the original bounds only. Legacy P15/P85 cannot supply P10/P90.
export function storedCentral80(q: { p10?: number; p15: number; p50: number; p85: number; p90?: number }) {
  const { p10, p15, p50, p85, p90 } = q;
  if (p10 == null || p90 == null || ![p10, p15, p50, p85, p90].every(Number.isFinite) ||
      !(0 < p10 && p10 <= p15 && p15 <= p50 && p50 <= p85 && p85 <= p90)) return null;
  return [p10, p90] as const;
}

// Count dates and price matches, never infer coverage or issuance from either.
export function ledgerEvidence(rows: SettledTrackRecordRow[], asOf: string) {
  const cutoff = Date.parse(asOf + 'T00:00:00Z');
  return ([7, 30, 90] as const).map(days => {
    let due = 0, matched = 0, pending = 0, invalid = 0;
    for (const row of rows) {
      const start = Date.parse(row.timestampUtc);
      if (!Number.isFinite(cutoff) || !Number.isFinite(start) ||
          new Date(start).toISOString().slice(0,10) !== row.dateUtc || row.dateUtc > asOf) {
        invalid++;
        continue;
      }
      const target = start + days * 86400000;
      if (target >= cutoff) { pending++; continue; }
      due++;
      const date = row[`settled${days}dDateUtc`];
      const price = row[`settled${days}dPrice`];
      if (date === new Date(target).toISOString().slice(0,10) && price != null && Number.isFinite(price) && price > 0) matched++;
    }
    return { days, due, matched, pending, invalid };
  });
}
