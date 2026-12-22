// Run offline with node scripts/check-cycle.mjs. --write updates only the public summary.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../src/features/overview/cycleAudit.json', import.meta.url);
const compiled = await build({ absWorkingDir: root, write: false, bundle: true, format: 'esm', platform: 'node',
  stdin: { contents: `
    export { cycleAudit, eligibleLedgerPairs } from './eval/cycleWalkForward';
    export { RAW_HISTORICAL_DAILY as candles } from './src/data/historicalMultiCycleCandles';
    export { HISTORICAL_EXOGENOUS_PIT_2021_2026 as exog } from './src/data/historicalExogenousPit';
  `, resolveDir: root },
});
const { cycleAudit, eligibleLedgerPairs, candles, exog } = await import('data:text/javascript;base64,' +
  Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
// From the first full calendar year attributed to one venue. No partial final observation.
const rows = candles.filter(([d]) => d >= '2018-01-01' && d <= '2026-11-07')
  .map(([date, open, , , close]) => ({ date, open, close }));
if (rows[0]?.date !== '2018-01-01' || rows.at(-1)?.date !== '2026-11-07') throw Error('Wrong archive bounds');
const results = cycleAudit(rows);
const report = { start: rows[0].date, end: rows.at(-1).date, count: rows.length,
  input: createHash('sha256').update(JSON.stringify(rows)).digest('hex'), results };
const serialized = JSON.stringify(report, null, 2) + '\n';
if (process.argv.includes('--write')) await writeFile(output, serialized);
else if ((await readFile(output, 'utf8')).replaceAll('\r\n', '\n') !== serialized) throw Error('Cycle evidence changed');
// The Coin Metrics Community comparison stays local and is excluded from the web artifact.
const mv = new Map(exog.map(r => [r.d, r.mv]));
if (mv.size !== exog.length) throw Error('Duplicate macro day');
const comparison = cycleAudit(rows.map(r => ({ ...r, mvrv: mv.get(r.date) })), true);
if (process.argv.includes('--proof')) {
  const response = await fetch('https://btc.thunderkill016.workers.dev/api/v1/verify/proof', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Error('Unavailable ledger (' + response.status + ')');
  const { entries, chainVerified } = await response.json();
  if (!Array.isArray(entries) || chainVerified !== true) throw Error('No verified ledger');
  const now = Date.now();
  console.log('Public 6-pillar score preflight (not a performance estimate)', {
    rows: entries.length, withCreatedAt: entries.filter(e => Number.isFinite(e.createdAt)).length,
    eligible: results.map(({ h }) => [h, eligibleLedgerPairs(entries, h, now)]),
  });
}
console.table(comparison.map(({h, reclaim, all, forecast: f}) => ({
  days:h, crossings:reclaim?.n, wins:reclaim?.wins, disjoint:reclaim?.disjoint,
  positive:reclaim?.positivePct, all:all.positivePct, median:reclaim?.medianPct, worstDD:reclaim?.worstDrawdownPct,
  single:reclaim?.singleNetPct, daily:reclaim?.dailyNetPct, forecasts:f.n, skill:f.trendSkill,
  discount:f.discountSkill, MA200W:f.weeklySkill, MVRV_internal:f.mvrvSkill,
})));
