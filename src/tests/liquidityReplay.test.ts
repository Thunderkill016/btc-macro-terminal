import { describe, expect, it } from 'vitest';
import { DAY } from '../features/overview/cycleSignals';
import { iso } from '../../eval/cycleSources';
import { etfTotals, growth, realizedCap, stableSupply, volatilityRatio } from '../../eval/liquiditySources';
import { featureRows, predictD, RankSlope, scoreD, settle, type Origin } from '../../eval/liquidityForecast';

const ms=(i:number)=>Date.parse('2020-01-01')+i*DAY;
const day=(i:number)=>iso(ms(i));
const seconds=(i:number)=>String(ms(i)/1000);
const prices=new Map(Array.from({length:701},(_,i)=>[day(i),100+i%7] as const));
const feeds={price:prices,capital:prices,stable:prices,etf:new Map<string,number>()};
const origins:Origin[]=Array.from({length:500},(_,i)=>({day:day(i+90),price:prices.get(day(i+90))!,
  sourceDay:day(i+88),m2Published:day(i+62),m2YoY:i%4,score:i%101}));

describe('Liquidity and flows',()=>{
  it('uses circulating pegged units and never substitutes USD valuation or missing supply',()=>{
    const file={url:'https://stablecoins.llama.fi/stablecoincharts/all',height:null,received:day(90),
      body:[0,30].map(i=>({date:seconds(i),totalCirculating:{peggedUSD:100+i},totalCirculatingUSD:{peggedUSD:800}}))};
    const supply=stableSupply(file);
    expect(growth(supply,day(30))).toBeCloseTo(.3);
    expect(growth(supply,day(29))).toBeNull();
    expect(()=>stableSupply({...file,body:[...file.body,file.body[1]]})).toThrow();
    expect(()=>stableSupply({...file,body:[{date:seconds(0)}]})).toThrow();
  });

  it('uses 20 actual ETF reports, signed BTC and dated zeros, skipping missing and delayed values',()=>{
    const file={url:'https://bitcoin-data.com/v1/etf-flow-btc',height:null,received:day(60),
      body:Array.from({length:21},(_,i)=>({d:day(2*i),unixTs:seconds(2*i),
        etfFlow:i===1?'-2':i===0?'0':'1',delayed:false}))};
    expect(etfTotals(file).get(day(38))).toBe(16);
    expect(etfTotals(file).has(day(39))).toBe(false);
    file.body[0].delayed=true;
    expect(etfTotals(file).has(day(38))).toBe(false);
    expect(etfTotals(file).get(day(40))).toBe(17);
    file.body[1].etfFlow='';
    expect(etfTotals(file).size).toBe(0);
    file.body[1].unixTs=seconds(1);
    expect(()=>etfTotals(file)).toThrow();
  });

  it('rejects a shifted date axis or a different Bitview block height',()=>{
    const part=(key:string,type:string,data:unknown[])=>({
      url:'https://bitview.space/api/series/'+key+'/day1?start='+day(0)+'&end='+day(2),
      height:100,received:day(3),body:{index:'day1',start:0,end:2,version:1,type,data}});
    const dates=part('date','Date',[day(0),day(1)]),cap=part('realized_cap','Dollars',[100,null]);
    expect(realizedCap(dates,cap,day(0),day(2)).size).toBe(1);
    expect(()=>realizedCap(dates,{...cap,height:200},day(0),day(2))).toThrow();
    dates.body.data.reverse();
    expect(()=>realizedCap(dates,cap,day(0),day(2))).toThrow();
  });

  it('requires 91 positive closes, a defined denominator, and excludes future changes',()=>{
    const p=new Map(prices);
    expect(volatilityRatio(p,day(89))).toBeNull();
    const value=volatilityRatio(p,day(90));
    expect(value).toBeGreaterThan(0);
    p.set(day(91),3000);
    expect(volatilityRatio(p,day(90))).toBe(value);
    p.delete(day(0));
    expect(volatilityRatio(p,day(90))).toBeNull();
    expect(volatilityRatio(new Map([...prices.keys()].map(k=>[k,1])),day(90))).toBeNull();
  });
});

describe('Expanding forecast D',()=>{
  it('weights ties by count and gives 50% in the absence of a rank signal',()=>{
    const rank=new RankSlope(30);
    for(let i=0;i<364;i++) rank.observe(10,false);
    expect(rank.predict(99)).toBeNull();
    rank.observe(10,true);
    expect(rank.predict(99)).toBe(.5);
    const two=new RankSlope(30);
    for(let i=0;i<200;i++){two.observe(1,false);two.observe(2,true)}
    expect(two.predict(2)).toBeCloseTo(.5+50/130);
    expect(two.predict(1)).toBeCloseTo(.5-50/130);
    expect(two.predict(1.5)).toBe(.5);
    expect(two.predict(100)).toBe(1);
    expect(()=>two.observe(NaN,true)).toThrow();
  });

  it('requires prior publication of M2 and prior event days',()=>{
    const first=origins[0];
    expect(()=>featureRows([{...first,m2Published:first.day}],feeds)).toThrow();
    expect(()=>featureRows([{...first,sourceDay:day(92)}],feeds)).toThrow();
    expect(()=>featureRows([first],feeds,0)).toThrow();
    expect(featureRows([first],feeds)[0].observed).toBe(day(88));
    const missing=new Map(prices);missing.delete(day(58));
    expect(featureRows([first],{...feeds,capital:missing})[0].values).toBeNull();
  });

  it('generates forecasts without future prices and settles only the exact mature date',()=>{
    const rows=featureRows(origins,feeds);
    const early=rows.slice(0,396);
    const known=new Map([...prices].filter(([d])=>d<day(485)));
    const f=predictD(early,known,30);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({day:day(485),lastLabel:day(484),due:day(515),train:365,etf:null});
    expect(f[0]).toEqual(predictD(rows,prices,30)[0]);
    expect(settle(f,prices,30,day(514))).toEqual([]);
    const gap=new Map(prices);gap.delete(day(515));
    expect(()=>settle(f,gap,30,day(520))).toThrow();
    const result=scoreD(settle(f,prices,30,day(515)),30,true)!;
    expect(result.half).toBe(.25);
    expect(result.vsC.delta).toBeCloseTo(result.d-result.c,5);
    expect(result.vsHalf.ci95).toBeNull();
  });

  it('keeps a complete-case warmup for the new factors even after C is available',()=>{
    const rows=featureRows(origins,feeds);
    rows[0].values=null;
    expect(predictD(rows,prices,30)[0].day).toBe(day(486));
  });
});
