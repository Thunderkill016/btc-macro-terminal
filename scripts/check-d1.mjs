// Bundle the two real service modules before providing any remote credentials.
// Default mode starts a disposable local Cloudflare D1 binding in workerd.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  syncAndVerifyForecastLedger,
  buildCanonicalLedgerPayload,
  computeSha256Hex,
  GENESIS_HASH_HEX,
} from '../worker/src/services/forecastLedgerService.ts';
import {
  readStrategyGateEvents,
  recordStrategyGateTransition,
} from '../worker/src/services/strategyGateLedgerService.ts';
import { scoreMaturedForecastLedger30d } from '../src/domain/quant/ledgerOutcomes.ts';

const remote = process.argv[2] === '--staging';
assert(!process.argv[2] || remote, 'Only --staging is accepted');
const name = 'btc-macro-db-staging';
const prefix = 'qa_' + randomBytes(10).toString('hex') + '_';
const tables = ['forecast_ledger', 'strategy_gate_events'];
const namespaced = (sql) => {
  if (!/\b(forecast_ledger|strategy_gate_events)\b/.test(sql) || sql.includes(';'))
    throw new Error('Unexpected D1 statement');
  return sql.replace(/\b(forecast_ledger|strategy_gate_events)\b/g, prefix + '$1');
};
let emulator;

async function openStaging() {
  const token = process.env.CLOUDFLARE_API_TOKEN,
    account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const missing = [!token && 'CF_D1_STAGING_TOKEN', !account && 'CF_D1_STAGING_ACCOUNT_ID'].filter(Boolean);
  if (missing.length) throw Error('Missing GitHub Actions secrets '+missing.join(', '));
  assert(/^[a-f0-9]{32}$/i.test(account), 'Invalid CF_D1_STAGING_ACCOUNT_ID');
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/d1/database';
  const api = async (path, body) => {
    const response = await fetch(endpoint + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const payload = await response.json();
    if (!response.ok || !payload.success)
      throw Error(
        'Cloudflare D1 request failed, HTTP ' + response.status + ' code ' + payload.errors?.[0]?.code,
      );
    return payload.result;
  };
  const candidates = (await api('?name=' + name)).filter((db) => db.name === name);
  assert(candidates.length <= 1);
  if (!candidates.length) {
    assert.equal(process.env.CREATE_STAGING, 'true', 'No matching D1 staging database');
    candidates.push(await api('', { name }));
  }
  const id = candidates[0].uuid;
  assert(/^[0-9a-f-]{36}$/i.test(id));
  for (const config of ['worker/wrangler.toml', 'wrangler.jsonc']) {
    const body = readFileSync(config, 'utf8').toLowerCase();
    assert(
      body.includes('database_id') && !body.includes(id.toLowerCase()),
      'Refusing a configured application database',
    );
  }
  const actual = await api('/' + id);
  assert.equal(actual.name, name);
  assert.equal(actual.uuid, id);
  return async (sql, params) => {
    const [out] = await api('/' + id + '/query', { sql, params });
    assert.equal(out?.success, true, 'D1 statement failed');
    return out;
  };
}

async function openLocal() {
  const { Miniflare } = await import('miniflare');
  emulator = new Miniflare({
    cf: false,
    modules: true,
    script: 'export default { fetch() { return new Response("D1 test") } }',
    compatibilityDate: '2024-11-01',
    d1Databases: ['DB'],
  });
  const db = await emulator.getD1Database('DB');
  return (sql, params) => (params.length ? db.prepare(sql).bind(...params) : db.prepare(sql)).all();
}

const schema = readFileSync('worker/schema.sql', 'utf8').match(
  /CREATE TABLE IF NOT EXISTS forecast_ledger \([^;]+\)/,
)?.[0];
assert(schema);
const mode = remote ? 'STAGING' : 'LOCAL';
try {
  const execute = remote ? await openStaging() : await openLocal();
  // Do not let a test address the original table names, even on staging.
  const db = {
    prepare(query) {
      const sql = namespaced(query);
      const statement = (params = []) => ({
        bind: (...values) => statement(values),
        run: () => execute(sql, params),
        all: () => execute(sql, params),
        first: async () => (await execute(sql, params)).results[0] ?? null,
      });
      return statement();
    },
  };
  const start = new Date().toISOString().slice(0, 10);
  const stamp = new Date(Date.parse(start) - 86400000).toISOString();
  const legacy = {
    index: 1,
    timestampUtc: stamp,
    modelVerHash: 'legacy-fixture',
    prevEntryHash: GENESIS_HASH_HEX,
    currentPrice: 50000,
    dvol: 50,
    confluenceScore: 60,
    calibratedProb90D: 0,
    brierSkillScore: 0,
    quantiles30D: { p5: 39000, p15: 43000, p50: 50000, p85: 58000, p95: 63000 },
    quantiles90D: { p5: 31000, p15: 37000, p50: 50000, p85: 68000, p95: 80000 },
    events: { appliedMultiplier: 0.7, gateState: 'DEEP_DISCOUNT_UNCONFIRMED' },
  };
  const hash = await computeSha256Hex(buildCanonicalLedgerPayload(legacy));
  await db.prepare(schema.replace('IF NOT EXISTS ', '')).run();
  try {
    await db
      .prepare(
        'INSERT INTO forecast_ledger (idx,date_utc,timestamp_utc,model_ver_hash,prev_entry_hash,entry_hash,spot_price,dvol,confluence_score,calibrated_prob_90d,brier_skill_score,quantiles_30d_json,quantiles_90d_json,events_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        1,
        stamp.slice(0, 10),
        stamp,
        legacy.modelVerHash,
        legacy.prevEntryHash,
        hash,
        50000,
        50,
        60,
        0,
        0,
        JSON.stringify(legacy.quantiles30D),
        JSON.stringify(legacy.quantiles90D),
        JSON.stringify(legacy.events),
        Date.parse(stamp),
      )
      .run();
    const sync = (price, ro = false) =>
      syncAndVerifyForecastLedger(db, price, 50, 88, 0, undefined, 61000, ro, {
        appliedMultiplier: 0.6,
        gateState: 'DEEP_DISCOUNT_UNCONFIRMED',
      });
    const old = await sync(52000, true);
    assert.equal(old.entries.length, 1);
    assert(old.chainVerified);
    const first = await sync(52000);
    const again = await sync(53000);
    const read = await sync(54000, true);
    for (const out of [first, again, read]) {
      assert(out.chainVerified && out.entries.length === 2);
      const [newest, previous] = out.entries;
      assert.equal(previous.entryHash, hash);
      assert.equal(newest.prevEntryHash, hash);
      assert.equal(newest.entryHash, first.entries[0].entryHash);
      assert.equal(newest.dateUtc, start);
      assert.equal(newest.currentPrice, 52000);
      assert.equal(newest.events.appliedMultiplier, 0.6);
      assert(newest.quantiles30D.p10 < newest.quantiles30D.p90);
      assert(newest.quantiles90D.p10 < newest.quantiles90D.p90);
    }
    const { results } = await db.prepare('SELECT * FROM forecast_ledger ORDER BY idx').all();
    const outcomes = scoreMaturedForecastLedger30d(results, 52000);
    assert.equal(outcomes.matured_30d_count, 0);
    assert.equal(outcomes.funded_comparison?.periods, 1);
    assert.equal(outcomes.funded_comparison?.gate_cash_usd, 30);
    console.log(mode, 'PASS · mixed ledger, repeat cut, read-only, new quantiles, equal cash accounting');
    const input = {
      spotPrice: 51000,
      mvrv: 0.91,
      realizedPrice: 56000,
      trueMarketMean: 60000,
      sthCostBasis: 58000,
      sma200w: 62000,
      powerLawFairValue: 70000,
      etfNetFlow7dUsdM: -100,
      etfNetFlow30dUsdM: -1000,
      coinbasePremiumPct: null,
      bmaProbUpPct: null,
      rawKellyMultiplier: 1.2,
      rawPillarMultiplier: 1.7,
    };
    const initial = await recordStrategyGateTransition(db, input);
    assert(initial.inserted);
    assert.equal((await recordStrategyGateTransition(db, input)).inserted, false);
    const reduce = await recordStrategyGateTransition(db, {
      ...input,
      rawKellyMultiplier: 0.5,
      etfNetFlow7dUsdM: -3000,
    });
    assert(reduce.inserted && reduce.appliedMultiplier < initial.appliedMultiplier);
    assert.equal((await recordStrategyGateTransition(db, input)).inserted, false);
    const events = await readStrategyGateEvents(db);
    assert.equal(events.length, 2);
    assert.equal(events[0].prev_event_hash, events[1].event_hash);
    assert.equal(events[0].anchor_ledger_hash, first.entries[0].entryHash);
    console.log(mode, 'PASS · gate tightening, duplicate suppression, delayed increase, ledger anchor');
  } finally {
    const cleanup = await Promise.allSettled(
      tables.map((t) => db.prepare('DROP TABLE IF EXISTS ' + t).run()),
    );
    if (cleanup.some((x) => x.status === 'rejected')) throw Error('Test table cleanup failed for ' + prefix);
    console.log(mode, 'PASS · removed both isolated test tables');
  }
} finally {
  await emulator?.dispose();
}
