import { expect, it, vi } from 'vitest';
import { buildAccumulationSeriesData } from '../features/overview/TradingViewAccumulationSplineChart';
import { aggregateWeeks } from '../features/market/chart/marketBars';
import { reconcileCombinedPortfolioPosition, buildUnifiedExitPlan } from '../domain/quant/portfolioMacroViewModel';
import { runDataQualityAudit } from '../domain/quant/research/mathAndFeatures';
import { scoreMaturedForecastLedger30d } from '../../worker/src/services/mcpServerService';

import { compareLedgerBrier } from '../domain/quant/ledgerMaturity';
import { staleSthBasis, etfGateObservation, DEFAULT_MAX_AGE_MS } from '../domain/quant/dataContractGuards';
import { ledgerVolatility } from '../../worker/src/cron/pipelines';
import { getLiveMarketSnapshot } from '../../worker/src/services/marketSnapshot';
import { spotStatus, quoteText } from '../lib/spotStatus';
import type { TickerData } from '../types';

it('never invents a daily series or stamps live ticks on historical prices', () => {
  const opts = { range: '90D' as const, livePrice: 45000 };
  expect(buildAccumulationSeriesData(opts)).toEqual([]);
  const bar = { date: '2026-11-19', price: 60009.85, fairValue: 55000, isBuyZone: false };
  expect(buildAccumulationSeriesData({...opts, points:[bar]})).toMatchObject([{time:bar.date,price:bar.price}]);
  for (const date of ['19 Nov', '2026-02-30', '']) {
    expect(buildAccumulationSeriesData({...opts, points:[{...bar,date}]})).toEqual([]);
  }
});

it('requires Sunday close confirmation even after the calendar rolls over', () => {
  const end = Date.UTC(2026,11,21);
  const days = Array.from({length:7}, (_,i) => ({
    time: '2026-12-' + (14+i), venue:'A', receivedAt:end-(6-i)*86400000,
    open:101,high:104,low:100,close:103,
  }));
  expect(aggregateWeeks(days,end).weeks[0].periodStatus).toBe('closed');
  for (const change of [{periodStatus:'forming' as const},{receivedAt:end-1},{receivedAt:NaN}]) {
    expect(aggregateWeeks([...days.slice(0,6),{...days[6],...change}],end).weeks).toEqual([]);
  }
});

it('withholds aggregate cost when only one wallet has a basis', () => {
  const position = reconcileCombinedPortfolioPosition({
    binancePortfolio:{connected:true,wallets:{totalBtc:1}},
    manualSummary:{totalBtc:0,averageBuyPriceUsd:0,totalInvestedUsd:0},manualDryPowderUsd:0,
    transactions:[{id:'1',date:'2026-01-01',storageLocation:'cold_wallet',type:'BUY',amountBtc:1,priceUsd:50000,feeUsd:0}],
  });
  expect(position).toMatchObject({totalBtc:2,avgBuyPriceUsd:0,unpricedBtc:1,totalInvestedUsd:50000});
});

it('never prices personal exit plans using fallback capital', () => {
  const base = {realTotalBtc:1,realAvgBuyPriceUsd:50000,livePriceUsd:60000,realizedPriceUsd:45000};
  for (const key of ['realAvgBuyPriceUsd','livePriceUsd','realizedPriceUsd']) {
    expect(buildUnifiedExitPlan({...base,[key]:0}).allRungs).toEqual([]);
  }
});

it.each([0,NaN,Date.now()+60000])('does not report freshness for invalid timestamp %s', lastUpdatedMs => {
  const audit = runDataQualityAudit({candles:[],primarySpotPrice:0,lastUpdatedMs});
  const check = audit.checks.find(x=>x.checkType==='freshness')!;
  expect(check.status).not.toBe('pass');
  expect(check.detailVi).not.toContain('0s');
  expect(audit.overallHealth).toBe('degraded');
});

it('does not present late or unsigned public observations as forecast performance', () => {
  const row = (date_utc:string) => ({date_utc, timestamp_utc: date_utc+'T00:00:00Z', created_at:Date.parse(date_utc),spot_price:45000,confluence_score:70,
    quantiles_30d_json:JSON.stringify({p10:35000,p90:55000})});
  for(const day of ['2026-12-02','2026-12-04']) {
    expect(scoreMaturedForecastLedger30d([row('2026-11-01'),row(day)]).matured_30d_count).toBe(0);
  }
  const paired = scoreMaturedForecastLedger30d([row('2026-11-01'),row('2026-12-01')]);
  expect(paired.matured_30d_count).toBe(1);
  const origin = row('2026-11-01'), target = row('2026-12-01');
  for(const rows of [[origin,origin,target],[{...origin,created_at:undefined},target],
    [{...origin,timestamp_utc:'2026-11-01T12:00:00Z',created_at:origin.created_at+43200000},target]]) {
    expect(scoreMaturedForecastLedger30d(rows).matured_30d_count).toBe(0);
  }
  expect(paired.hit_80_band_pct).toBeNull();
  expect(paired.bullish_positive_30d_pct).toBeNull();
});

it('does not re-date a cached quote or invent a price on cold-start outage', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let online = false;
  vi.stubGlobal('fetch', async (url: string) => {
    if (online && url.includes('coinbase.com/products/BTC-USD/ticker')) {
      return Response.json({ price: '60009.85' });
    }
    throw new Error('offline fixture');
  });
  try {
    await expect(getLiveMarketSnapshot()).rejects.toThrow(/No spot quote/);
    online = true;
    const quote = await getLiveMarketSnapshot();
    expect(quote.spotSources).toEqual(['Coinbase']);
    online = false;
    vi.setSystemTime(quote.timestamp + 31000);
    expect((await getLiveMarketSnapshot()).timestamp).toBe(quote.timestamp);
    vi.setSystemTime(quote.timestamp + DEFAULT_MAX_AGE_MS.spot + 1);
    await expect(getLiveMarketSnapshot()).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('labels source units without treating snapshots as trade events', () => {
  const now = 1780000000000;
  const ticker = {price:60009.85, lastUpdated:now, spotSource:'ssr', spotVenues:['Kraken']} as TickerData;
  const snap = spotStatus(ticker,now,true);
  expect(quoteText(snap)).toBe('60,009.85 USD');
  expect(snap.source).toContain('Kraken');
  expect(snap.fresh).toBe(false);
  const tick = spotStatus({...ticker,spotSource:'binance_rest',spotEventAt:now-551},now,true);
  expect(quoteText(tick)).toBe('60,009.85 USDT');
  expect(tick.delay).toBe(551);
});

it('applies the STH source date and excludes unavailable ETF without losing genuine zero', () => {
  const basis = {sthRealizedPriceDate:'2026-12-01'};
  const now = Date.parse(basis.sthRealizedPriceDate) + DEFAULT_MAX_AGE_MS.sth_realized_price;
  expect(staleSthBasis(basis,now)).toBe(false);
  expect(staleSthBasis(basis,now+1)).toBe(true);
  expect(staleSthBasis({...basis,sthStale:true},now)).toBe(true);
  for(const sthRealizedPriceDate of [null,'2026-12-05','2026-11-31']) {
    expect(staleSthBasis({sthRealizedPriceDate},now)).toBe(true);
  }
  const data = {latestDateIso:'2026-12-04',flow7dMillionsUSD:0};
  expect(etfGateObservation({...data,source:'fixture'},now).flow7d).toBe(0);
  expect(etfGateObservation({...data,source:'unavailable'},now).flow7d).toBeNull();
});

it('never seals model or proxy DVOL as measured Deribit volatility', () => {
  const opt = {source:'deribit_public_v2',dvolIndex:40.5};
  expect(ledgerVolatility(opt)).toBeNull();
  expect(ledgerVolatility({...opt,dvolObserved:true})).toEqual({pct:40.5,source:'deribit_dvol'});
  expect(ledgerVolatility({...opt,dvolObserved:true,source:'okx_options_v5'},0.36)).toEqual({pct:36,source:'realized_daily'});
});

it('scores both forecasts on identical folds using only prior available outcomes', () => {
  const origin = Date.UTC(2026,0,1);
  const row = (day:number,loss:0|1,probability:number) => ({
    issued: origin + day * 86400000, available: origin + (day+30) * 86400000, loss, probability
  });
  const rows = [row(0,0,0.5),row(1,1,0.3),row(30,1,0.6),row(31,1,0.5),row(32,0,0.4)];
  const score = compareLedgerBrier(rows,2);
  expect(score.origins).toEqual(['2026-02-01','2026-02-02']);
  expect(score.baselineBrier).toBeCloseTo((1+0.25)/2);
  expect(score.modelBrier).toBeCloseTo((0.25+0.16)/2);
  expect(compareLedgerBrier(rows,5).skill).toBeNull();
  expect(compareLedgerBrier([rows[0],rows[4]],1).skill).toBeNull();
  expect(compareLedgerBrier([rows[0],rows[1],row(32,0,1)],1).skill).toBe(-3);
});
