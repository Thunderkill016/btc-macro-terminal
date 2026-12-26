// Run explicitly from the repository root. Public reads only. Do not write raw series or D1.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './worker/src/services/instOnchainHybridService'; export * from './src/features/onchain/cycleReadings'",
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const get = globalThis.fetch;
const day = 86400000;
const average = values => values.reduce((s,x) => s+x,0) / values.length;
const near = (actual, expected, tolerance, name) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual-expected) <= tolerance, name + ' deviates or is missing');
};

let input;
const sources = new Set(['community-api.coinmetrics.io', 'charts.bgeometrics.com', 'bitcoin-data.com']);
globalThis.fetch = async (url, options) => {
  const host = new URL(url).hostname;
  assert.ok(sources.has(host) && (!options?.method || options.method === 'GET'));
  const response = await get(url, options);
  if (host === 'community-api.coinmetrics.io' && response.ok) input = (await response.clone().json()).data;
  return response;
};
let payload;
try {
  const res = await api.handleHybridOnchainEndpoint({},new URL('https://example.test/?mode=live'),{price:0},{});
  payload = await res.json();
} finally {
  globalThis.fetch = get;
}
assert.ok(input?.length >= 729,'Incomplete Coin Metrics response. No verification possible.');
const rows = input.filter(r => Date.parse(r.time)+day <= Date.parse(payload.ingested_at));
assert.equal(payload.history.length,365);
for (const p of payload.history) {
  const i = rows.findIndex(r=>r.time.startsWith(p.date));
  const r = rows[i], prior = rows[i-1], window = rows.slice(i-364,i+1);
  assert.equal(window.length,365);
  assert.ok(window.every((x,j)=>!j || Date.parse(x.time)-Date.parse(window[j-1].time)===day));
  const mean = average(window.map(x=>Number(x.CapMrktCurUSD)));
  const std = Math.sqrt(window.reduce((s,x)=>s+(x.CapMrktCurUSD-mean)**2,0)/364);
  const realized = r.CapMrktCurUSD/r.CapMVRVCur;
  const change = realized-prior.CapMrktCurUSD/prior.CapMVRVCur;
  const turnover = Number(r.FlowInExUSD)+Number(r.FlowOutExUSD)+8*r.IssTotUSD;
  near(p.mvrv_zscore,(r.CapMrktCurUSD-realized)/std,0.000501,'Z');
  near(p.nupl,1-1/r.CapMVRVCur,0.0000501,'NUPL');
  near(p.puell_multiple,r.IssTotUSD/average(window.map(x=>Number(x.IssTotUSD))),0.000501,'Puell');
  near(p.exchange_netflow_btc,r.FlowInExNtv-r.FlowOutExNtv,1e-6,'Netflow');
  near(p.sopr_proxy,Math.min(1.035,Math.max(.975,1+change/Math.max(2e9,10*turnover))),0.0000501,'Proxy');
  near(p.realized_cap_b,realized/1e9,1e-6,'Realized cap');
  near(p.realized_price_usd,realized/r.SplyCur,.501,'Realized price');
  near(p.price_usd,Number(r.PriceUSD),1e-6,'Close');
  near(p.active_addresses,Number(r.AdrActCnt),0,'Addresses');
  near(p.off_exchange_supply_pct,100-100*r.SplyExNtv/r.SplyCur,.00501,'Off-exchange');
}

const close = rows.map(r=>Number(r.PriceUSD));
const signals = api.priceIndicators(payload.price_history,Date.now());
assert.equal(signals.day, rows.at(-1).time.slice(0,10));
assert.equal(payload.history.at(-1).date, rows.filter(r=>Number(r.CapMrktCurUSD)>0 && Number(r.CapMVRVCur)>0).at(-1).time.slice(0,10));
near(signals.mayer,close.at(-1)/average(close.slice(-200)),1e-9,'Mayer');
near(signals.pi,average(close.slice(-111))/(2*average(close.slice(-350))),1e-9,'Pi Cycle');
const sundays = rows.slice(-365).filter(r=>new Date(r.time).getUTCDay()===0);
const delta = sundays.slice(1).map((x,i)=>x.PriceUSD-sundays[i].PriceUSD);
const weighted = direction => delta.reduce((s,x,i)=>s + Math.max(0,direction*x)*(13/14)**(delta.length-Math.max(14,i+1)),0);
near(signals.rsi,100*weighted(1)/(weighted(1)+weighted(-1)),1e-8,'RSI');
console.log('PASS · Coin Metrics · 365 UTC dates × 10 fields plus Mayer, Pi and RSI');
console.log(payload.history.at(-1),signals);
const ct = payload.cointime_utxo;
console.log('Cohorts · reported by source, not independently reconstructed',ct?.source,
  ct?.realizedPriceUtxoUsd,ct?.trueMarketMeanUtxoUsd,ct?.lthRealizedPriceUtxoUsd,ct?.sthRealizedPriceUtxoUsd,ct?.sthRealizedPriceDate);

// Optional diagnostic of three existing chart bands. These are not archived forecasts.
// Revisions and actual release times are unknown. The 2-day lag is an assumption.
if (process.argv.includes('--walk')) {
  const series = await api.readCoinHistory('2020-05-11', new AbortController().signal);
  const prices = new Map(series.prices.map(r => [Date.parse(r.date), r.price_usd]));
  const rules = [['mvrv_zscore',0.5,2.5],['nupl',0.25,0.6],['puell_multiple',0.7,2.2]];
  const meanLoss = (test, which) => average(test.map(x => (x.p[which]-x.up)**2)).toFixed(5);
  console.log('Revised historical series, 2-day lag, overlapping origins. Brier for higher close. No trade assumptions.');
  for (const h of [30,90,180]) {
    const records = [];
    for (const row of series.history) {
      if (rules.some(([key]) => !Number.isFinite(row[key]))) continue;
      const origin = Date.parse(row.date) + 2*day;
      const due = origin + h*day;
      if (!prices.has(origin) || !prices.has(due)) continue;
      const bands = rules.map(([key,lo,hi]) => row[key]<lo ? -1 : row[key]>hi ? 1 : 0);
      records.push({origin,due,bands,up:Number(prices.get(due)>prices.get(origin))});
    }
    const scored = [];
    const stats = rules.map(() => new Map());
    let matured = 0, higher = 0;
    for (const row of records) {
      while (matured < records.length && records[matured].due < row.origin) {
        const past = records[matured++];
        higher += past.up;
        past.bands.forEach((band,k) => {
          const s = stats[k].get(band) ?? {n:0,up:0};
          stats[k].set(band,{n:s.n+1,up:s.up+past.up});
        });
      }
      if (matured < 365) continue;
      assert.ok(records[matured-1].due < row.origin && records[matured].due >= row.origin);
      const base = higher/matured;
      const p = row.bands.map((band,k) => {
        const s = stats[k].get(band);
        return s ? s.up/s.n : base;
      });
      scored.push({...row,p:[0.5,base,...p]});
    }
    assert.ok(scored.length > 0);
    const iso = ms => new Date(ms).toISOString().slice(0,10);
    const keys = ['50%', 'expanding', ...rules.map(([key]) => key)];
    console.log(h+'D',iso(scored[0].origin),iso(scored.at(-1).origin),'due through',iso(scored.at(-1).due),
      'n='+scored.length,keys.map((key,i)=>key+'='+meanLoss(scored,i)).join(' '));
  }
}
