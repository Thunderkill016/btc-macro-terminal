import { expect, it } from 'vitest';
import { issuedBeforeTarget } from '../../worker/src/services/forecastLedgerService';
import { computeLiveTrackRecord } from '../../worker/src/services/liveTrackRecordService';
import { ledgerEvidence, storedCentral80 } from '../features/verify/ledgerEvidence';
import type { SettledTrackRecordRow } from '../infrastructure/api/edgeQuantClient';

const stamp = (date: string, hh = '12') => {
  const iso = date + 'T' + hh + ':00:00Z';
  return { date_utc: date, timestamp_utc: iso, created_at: Date.parse(iso) + 10 };
};
const a = stamp('2026-10-01'), b = stamp('2026-10-31');
const now = Date.parse('2026-11-01');
it('requires actual issuance and full maturation on the same UTC target date', () => {
  expect(issuedBeforeTarget(a,b,now,30)).toBe(true);
  for (const bad of [{...a,created_at:undefined},{...a,created_at:now},{...a,date_utc:'2026-09-30'}])
    expect(issuedBeforeTarget(bad,b,now,30)).toBe(false);
  expect(issuedBeforeTarget(a,stamp('2026-10-31','11'),now,30)).toBe(false);
  expect(issuedBeforeTarget(a,stamp('2026-11-01'),now+86400000,30)).toBe(false);
  expect(issuedBeforeTarget(a,b,now-86400000,30)).toBe(false);
});
it('keeps MTM and price-only T+7 separate, rejects later closes, never scores unsupported bands', () => {
  const q = {p5:51000,p15:52000,p50:56000,p85:60000,p95:61000};
  const entry = { index:1, dateUtc:a.date_utc, timestampUtc:a.timestamp_utc, currentPrice:55000, dvol:55, quantiles30D:q,quantiles90D:q, confluenceScore:60 };
  const result = computeLiveTrackRecord({entriesAsc:[entry as never],liveSpotUsd:56000,todayUtc:'2026-11-02',
    dailyMetrics:[{date:'2026-10-08',close_price:55000},{date:'2026-11-01',close_price:55500}]});
  expect(result.summary).toMatchObject({mtmEvaluatedCount:0,hitRate7dInP15P85Pct:null,hitRate30dInP5P95Pct:null,settled30dCount:0});
  const rows = result.rows as SettledTrackRecordRow[];
  expect(ledgerEvidence(rows,'2026-11-02').map(r=>r.matched)).toEqual([1,0,0]);
  expect(ledgerEvidence(rows,'2026-10-08')[0].pending).toBe(1);
  expect(ledgerEvidence([{...rows[0],settled7dDateUtc:'2026-10-09'}],'2026-11-02')[0].matched).toBe(0);
});

it('only exposes complete, ordered P10–P90 bounds as stored', () => {
  const old = { p15: 42, p50: 50, p85: 58 };
  expect(storedCentral80(old)).toBeNull();
  expect(storedCentral80({ ...old, p10: 40 })).toBeNull();
  for (const p10 of [0, NaN, 43]) expect(storedCentral80({ ...old, p10, p90: 60 })).toBeNull();
  expect(storedCentral80({ ...old, p10: 40, p90: 60 })).toEqual([40, 60]);
});
