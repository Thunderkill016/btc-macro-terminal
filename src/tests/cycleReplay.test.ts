import { describe, expect, it } from 'vitest';
import { parseDaily, parseH6, iso } from '../../eval/cycleSources';
import { knownRelease, minerInputs, trailing, type Panel } from '../../eval/cycleReplay';
import { OrdinalForecast, rankAuc } from '../../eval/cycleOrdinal';
import { bandOutcomes, evaluate, evaluateOrdinal, walkForward, type Row } from '../../eval/cycleComparison';
import { CycleFrequencyModel } from '../domain/quant/cycleForecast';
import { scoreCycleComponents, computeWorkerConfluenceScore } from '../domain/quant/sharedCoreMath';
import { DAY } from '../features/overview/cycleSignals';

const start = Date.parse('2019-01-01');
const date = (i: number) => iso(start + i*DAY);
const price = (i: number) => 100 + i%7;
const prices = new Map(Array.from({length: 560}, (_,i)=>[date(i),price(i)] as const));
const rows: Row[] = Array.from({length: 510}, (_,i)=>({
  day:date(i), price:price(i), score:i%4 ? 45 : 80, m2Published:date(i-18), sourceDay:date(i-2), miner:'normal-firm',
  mvrv:1.15, sma200w:99, trend: i%3 ? 'above' : 'below', band:i%4 ? 'neutral' : 'deep',
}));

describe('Historical input contract', () => {
  it('rejects missing, duplicated and misaligned observations without coercing blank values to zero', () => {
    const pair = [start, 20];
    expect(parseDaily('realized_price',[pair]).get(date(0))).toBe(20);
    for (const bad of [[pair,pair], [[start+1,1]], [[start,null]], [[start,'']], [[start,-1]], []]) {
      expect(()=>parseDaily('realized_price',bad)).toThrow();
    }
    expect(parseDaily('fear',{ data:[{ timestamp:String(start/1000), value:'0' }] }).get(date(0))).toBe(0);
    expect(()=>parseDaily('fear',{data:[{timestamp:null,value:'15'}]})).toThrow();
    expect(()=>parseDaily('price',{data:[{asset:'eth', time:date(0)+'T00:00:00Z', PriceUSD:100}]})).toThrow();
    expect(()=>parseDaily('miners',{data:[], next_page_token:'more'},'HashRate')).toThrow();
  });

  it('uses M2 from the same release vintage, only after publication, including legacy table markup', () => {
    const html = `Release Date: March 28, 2023<table id="t1tg1">
      <th id="t1tg1a2">Seasonally adjusted</th><th id="t1tg1b2" headers="t1tg1a2">M2 </th>
      <tr><th> <strong>Feb. 2022</strong></th><td headers="t1tg1a2 t1tg1b2 t1tg1r1">10,000</td></tr>
      <tr><th>Feb. 2023</th><td headers="t1tg1a2 t1tg1b2 t1tg1r2">9,900</td></tr></table>`;
    const release = parseH6('20230328',html);
    expect(release).toEqual({ published:'2023-03-28', period:'2023-02-01', yoy:-1 });
    expect(knownRelease([release],release.published)).toBeUndefined();
    expect(knownRelease([release],'2023-03-29')).toEqual(release);
    expect(()=>parseH6('20230327',html)).toThrow();
    expect(()=>parseH6('20230328',html.replace('Feb. 2022','Jan. 2022'))).toThrow();
    expect(()=>parseH6('20230328',html.replace('Seasonally adjusted','Unadjusted'))).toThrow();
  });

  it('requires a full issuance year and uses the exact end of the hash windows', () => {
    const panel = {issuance:new Map(prices),hash:new Map(prices)} as Panel;
    const t = start+400*DAY;
    const initial = minerInputs(panel,t);
    expect(initial?.puell).toBeGreaterThan(0);
    panel.issuance.set(date(401),1e10);
    panel.hash.set(date(401),1e10);
    expect(minerInputs(panel,t)).toEqual(initial);
    panel.hash.delete(date(341));
    expect(minerInputs(panel,t)).toBeNull();
    panel.issuance.delete(date(36));
    expect(trailing(panel.issuance,t,365)).toBeNull();
  });

  it('reproduces the known Edge score and its six unrounded contributions', () => {
    const x = { currentPrice:45166.13, geom200d:67655, fairValue:91869, sma200w:68778,
      realizedPrice:49715, trueMarketMean:69908, mvrv:.91, avivRatio:.65, fearGreed:12, m2YoYPct:5.89,
      daysSinceCyclePeak:443, timestampMs:Date.parse('2026-12-22T12:55:31Z'), ahr999:.33, mayer:.65 };
    const s=scoreCycleComponents(x);
    expect(s.scoreExact).toBe(87.5);
    expect(.25*s.pVal+.2*s.pFloor+.15*(s.pCointime+s.pMiner+s.pTime)+.1*s.pMacro).toBeCloseTo(87.4996334,5);
    expect(computeWorkerConfluenceScore({...x,rsi14:33, fundingRate:0, dxyChange:0,isBearTrap:false}))
      .toMatchObject({score:88,scoreExact:87.5});
  });
});

describe('Six-pillar walk-forward', () => {
  it('never treats a missing observation as a shift to the next row or learns a label on its due date', () => {
    const gaps = rows.filter((_,i)=>i!==55 && i!==60);
    const f = walkForward(gaps,prices,30,date(509));
    expect(f[0].day).toBe(date(397));
    expect(f[0].lastLabel).toBe(date(396));
    expect(f[f.length-1].day).toBe(date(479));
    expect(f.every(o=>o.lastLabel<o.day)).toBe(true);
    const revised = new Map(prices);
    revised.set(date(427),1e6);
    const g = walkForward(gaps.slice(0,398),revised,30,date(509));
    expect(g[0].probabilities).toEqual(f[0].probabilities);
    expect(g[0].ordinal).toBe(f[0].ordinal);
    expect(g[0].y).toBe(1);
    const noTarget = new Map(prices);
    noTarget.delete(date(511));
    expect(walkForward(rows,noTarget,30,date(520)).some(o=>o.day===date(481))).toBe(false);
  });

  it('blocks wrong dates and look-ahead at the feature boundary', () => {
    for (const change of [{sourceDay:date(0)},{m2Published:date(1)},{day:'bad'},{price:0}]) {
      expect(()=>walkForward([{...rows[0],...change}],prices,30,date(510))).toThrow();
    }
    expect(()=>walkForward([rows[0],rows[0]],prices,30,date(510))).toThrow();
  });

  it('shrinks sparse states, keeps unseen states at base frequency and evaluates matched probabilities', () => {
    const model=new CycleFrequencyModel(30);
    for(let i=0;i<364;i++) model.observe(rows[0],i%2===0);
    expect(model.predict(rows[1])).toBeNull();
    model.observe(rows[1],true);
    const p=model.predict(rows[1])!;
    expect(p.trend).toBe(1);
    expect(p.candidate).toBeGreaterThan(p.base);
    expect(p.candidate).toBeLessThan(p.trend);
    const unseen=model.predict({...rows[1],trend:'lost',band:'discount',miner:'unseen'})!;
    expect(unseen.candidate).toBeCloseTo(p.base);
    const result=evaluate(walkForward(rows,prices,30,date(509)),30);
    expect(result.scores.coinFlip.brier).toBe(.25);
    expect(result.interval95).toBeNull();
    expect(result.deltaBrier).toBeCloseTo(result.scores.candidate.brier-result.scores.trend.brier,5);
  });

  it('counts ties as half a pair, and suppresses AUC without both classes', () => {
    const positive = { score:80, y:1 };
    expect(rankAuc([positive])).toBeNull();
    expect(rankAuc([positive,{score:20,y:0},{score:80,y:0}])).toBe(.75);
    expect(rankAuc([positive,{score:85,y:0}])).toBe(0);
  });

  it('uses the score as a feature, with the same mature labels and matching forecasts', () => {
    const model = new OrdinalForecast(30);
    expect(model.predict(100)).toBe(.5);
    expect(()=>model.predict(10.2)).toThrow();
    for (let i=0;i<30;i++) {
      model.observe(0,false);
      model.observe(100,true);
    }
    expect(model.predict(50)).toBeCloseTo(.5);
    const high=model.predict(100);
    expect(high).toBeGreaterThan(.5);
    expect(high).toBeCloseTo(1-model.predict(0));
    // Gradient at the symmetric optimum is zero.
    expect(Math.log(high/(1-high)) + 2*(high-1)).toBeCloseTo(0,9);
    const f=walkForward(rows,prices,30,date(509));
    const result=evaluateOrdinal(f,30);
    expect(result.n).toBe(evaluate(f,30).n);
    expect(result.comparisons.coinFlip.delta).toBeCloseTo(result.brier-.25,5);
    expect(result.comparisons.coinFlip.interval95).toBeNull();
  });

  it('does not count an unmatured score band or ignore an incomplete path', () => {
    const bands=bandOutcomes(rows.slice(0,40),prices,30,date(39));
    expect(bands[4].n).toBe(10);
    const missing=new Map(prices);
    missing.delete(date(12));
    expect(()=>bandOutcomes(rows,missing,30,date(50))).toThrow();
  });
});
