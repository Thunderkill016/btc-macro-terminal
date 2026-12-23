import { expect, it } from 'vitest';
import { buildCanonical } from '../domain/quant/canonicalSnapshot';
import { canonicalFixture } from './canonicalFixture';
import { spotStatus } from '../lib/spotStatus';
import { buildSpotBrief, closeReturn7d, counterRatios, marketStance } from '../features/overview/spotBitcoinBrief';
import { buildAccumulationSeriesData } from '../features/overview/TradingViewAccumulationSplineChart';

const now = Date.parse('2026-10-01T10:10:00Z');
const day = 86400000;
const dateAt = (ms:number) => new Date(ms).toISOString().slice(0,10);

it('shows dated stale ratios independently and excludes other currencies',()=>{
  const s = canonicalFixture(.8,now,60000);
  s.levels.realized = {...s.spot!,value:50000,asOf:dateAt(now-8*day),cached:true};
  s.levels.ma200w = {...s.spot!,unit:'USDT',value:40000};
  const [rp,ma] = counterRatios(s,now,true);
  expect(rp.ratio).toBe(1.2);
  expect(rp.asOf).toContain('Cũ');
  expect(rp.asOf).toContain(s.levels.realized.asOf);
  expect(ma.ratio).toBeNull();
});

it('requires a current Gate, ETF and non-fallback trend for a market stance',()=>{
  const s = canonicalFixture(.8,now,60000);
  expect(marketStance(s,now,true)).toBeNull();
  s.strategy!.regimeFallback=false;
  s.etf7d={usdM:100,asOf:dateAt(now)};
  const decision = s.strategy!.effective.v61Decision;
  decision.layer2Flow='POSITIVE_FLOW';
  decision.layer3Trend='BULLISH_CONFIRMED';
  expect(marketStance(s,now,true)?.index).toBe(4);
  expect(marketStance(s,now+86400000,true)).toBeNull();
});

it('copies VN as-of, cost levels and true availability including absent derivatives',()=>{
  const s = buildCanonical({live:{price:60000,timestamp:now},
    lenses:{flows:{value:0,at:dateAt(now),source:'Farside'}}},null,now);
  const ticker = {price:60000,spotSource:'ssr',lastUpdated:now} as Parameters<typeof spotStatus>[0];
  const spot = spotStatus(ticker,now,true);
  const text = buildSpotBrief({snapshot:s,spot,change24h:77,candles:[],now,vi:true});
  expect(text).toContain('17:10:00 GMT+7');
  expect(text).toContain('24h — · 7D —');
  expect(text).toContain('Capital Flows · ETF 7D 0 USD M');
  expect(text).toContain('MA 200W · Chưa có dữ liệu');
  expect(text).toContain('DVOL — · Skew 25Δ — · Max Pain —');
  expect(text).toContain('DSR · Chưa đủ mẫu');
});

it('uses eight consecutive closes from a single venue for the 7D return',()=>{
  const candles = Array.from({length:8},(_,i)=>({time:dateAt(now-(8-i)*day),close:100+i,
    open:100,high:110,low:99,venue:'Coinbase BTC/USD',receivedAt:now}));
  expect(closeReturn7d(candles,now)?.pct).toBeCloseTo(7);
  expect(closeReturn7d([...(candles.slice(0,7)),{...candles[7],venue:'Binance BTC/USDT'}],now)).toBeNull();
  expect(closeReturn7d(candles.filter((_,i)=>i!==4),now)).toBeNull();
});

it('filters exact cycle and calendar ranges without losing an independent USD overlay',()=>{
  const points = Array.from({length:370},(_,i)=>({date:dateAt(Date.parse('2024-04-19')+i*day),
    price:60000,fairValue:55000,isBuyZone:false}));
  const daily = points.map(p=>({date:p.date, price_usd:60000, realized_price_usd:40000,
    mvrv_zscore:1,nupl:.3,realized_cap_b:10}));
  const build = (range:Parameters<typeof buildAccumulationSeriesData>[0]['range'])=>
    buildAccumulationSeriesData({points,daily,quoteUnit:'USDT',range});
  expect(build('Full History')).toHaveLength(370);
  expect(build('Cycle 4')[0].time).toBe('2024-04-20');
  expect(build('1Y')).toHaveLength(365);
  expect(build('6M')).toHaveLength(180);
  expect(build('3M')).toHaveLength(90);
  expect(build('1Y')[0].trueMarketMean).toBeNull();
  expect(build('1Y').slice(-1)[0]).toMatchObject({realizedPrice:40000,trueMarketMean:50928});
});
