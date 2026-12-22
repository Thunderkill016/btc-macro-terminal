import { describe, expect, it } from 'vitest';
import { DAY } from '../features/overview/cycleSignals';
import { iso } from '../../eval/cycleSources';
import { parseBitview, parseRevenue, units, checkExhaustion, type BitviewFile, type Key } from '../../eval/minerSources';
import { matchForecasts, matchedInputs, replaceMiner, type Replayed } from '../../eval/minerComparison';
import { revenueStress, minerVariants } from '../../eval/minerAttribution';
import { CenteredForecast } from '../../eval/centeredForecast';
import { walkForward } from '../../eval/cycleComparison';

const date=(i:number)=>iso(Date.parse('2019-01-01')+i*DAY);
const files=()=>{
  const input={} as Record<Key,BitviewFile>;
  for (const key of Object.keys(units) as Key[]) {
    const defaults={date:'',puell_multiple:.5,seller_exhaustion:0,hashrate_sma_1m:1,hashrate_sma_2m:1,
      supply_in_profit_share:80,price_close:200,coinbase_usd:1000,hashrate:1e18,hash_price:4};
    input[key]={height:900000,received:'2026-12-22T00:00:00Z',
      url:'https://bitview.space/api/series/'+key+'/day1?start='+date(0)+'&end='+date(400),
      body:{index:'day1',type:units[key],start:2000,end:2400,version:2,
        data:Array.from({length:400},(_,i)=>key==='date'?date(i):defaults[key])}};
  }
  return input;
};
const parse=(data=files())=>parseBitview(data,date(0),date(400));
const row:Replayed={day:date(380),sourceDay:date(378),m2Published:date(369),score:43,price:200,
  sma200w:150,miner:'normal-firm',trend:'above',band:'neutral',puell:1.1,hashRatio:1,mvrv:1.3,
  contributions:[10,10,5,3,10,5]};

describe('Miner source contract',()=>{
  it('rejects wrong unit, height, date, index, period, non-numeric and out-of-range supply',()=>{
    const bad:((v:ReturnType<typeof files>)=>void)[]=[
      f=>f.hashrate.body.type='Percent',f=>f.puell_multiple.height++,
      f=>f.date.body.data[100]=date(99),f=>f.coinbase_usd.body.start++,
      f=>f.hashrate.body.index='day3',f=>f.seller_exhaustion.body.data[45]='',
      f=>f.supply_in_profit_share.body.data[378]=101,
      f=>f.hash_price.received=date(398),f=>f.price_close.body.data.pop(),
    ];
    for(const corrupt of bad){const f=files();corrupt(f);expect(()=>parse(f)).toThrow()}
  });

  it('requires dated daily revenue in USD without duplicates',()=>{
    const rev={name:'Miners Revenue',period:'day',unit:'USD',status:'ok',values:[{x:0,y:100}]};
    expect(parseRevenue(rev).get('1970-01-01')).toBe(100);
    expect(()=>parseRevenue({...rev,unit:'BTC'})).toThrow();
    expect(()=>parseRevenue({...rev,values:[...rev.values,...rev.values]})).toThrow();
  });

  it('skips gaps and refuses to score a future observation or substitute a proxy',()=>{
    const f=files();
    f.puell_multiple.body.data[378]=null;
    expect(parse(f).size).toBe(399);
    expect(replaceMiner(row,parse(f))).toBeNull();
    expect(()=>replaceMiner({...row,sourceDay:row.day},parse())).toThrow();
    expect(()=>matchedInputs([row],parse(f),new Map(),new Map())).toThrow();
  });

  it('reconstructs a nonzero 30-day sample volatility before annualizing',()=>{
    const history=parse(), last=history.get(row.sourceDay)!;
    last.price_close=200*Math.exp(.1);
    // One return of 0.1 and 29 zeros. Sample deviation times sqrt(30) is 0.1.
    last.seller_exhaustion=.08;
    expect(checkExhaustion(history,row.sourceDay)).toBeCloseTo(0,10);
    expect(replaceMiner(row,history)?.annual).toBeCloseTo(.08*Math.sqrt(365/30));
    last.seller_exhaustion=8;
    expect(()=>replaceMiner(row,history)).toThrow(/unit/);
  });

  it('only rewards a confirmed 30/60 cross once, preserving five other contributions',()=>{
    const history=parse();
    history.get(date(378))!.hashrate_sma_1m=2;
    const changed=replaceMiner(row,history)!;
    expect(changed.cross).toBe(true);
    expect(changed.contributions).toEqual([10,10,5,15,10,5]);
    expect(changed.score).toBe(55);
    expect(row.contributions[3]).toBe(3);
    history.get(date(379))!.price_close=1e9;
    expect(replaceMiner(row,history)).toEqual(changed);
    history.get(date(377))!.hashrate_sma_1m=2;
    expect(replaceMiner(row,history)?.cross).toBe(false);
  });

  it('uses a complete preceding year of hashprice and no future observation',()=>{
    const history=parse();
    expect(revenueStress(row.sourceDay,history)).toBe(50);
    history.get(date(378))!.hash_price=1;
    history.get(date(379))!.hash_price=1e9;
    expect(revenueStress(row.sourceDay,history)).toBe(100);
    const inputs=matchedInputs([row],history,new Map(),new Map());
    const variants=minerVariants(inputs,history);
    expect(variants.hashPrice[0].score).toBe(variants.full[0].score);
    expect(variants.noMining[0].score).toBe(47);
    history.delete(date(13));
    expect(revenueStress(row.sourceDay,history)).toBeNull();
    expect(minerVariants(inputs,history).full).toHaveLength(0);
  });
});

describe('Paired forecast C',()=>{
  it('centers on mature scores, shrinks by horizon and abstains for inverse association',()=>{
    const c=new CenteredForecast(30);
    expect(c.predict(90)).toBe(.5);
    c.observe(0,false); c.observe(100,true);
    expect(c.predict(100)).toBeCloseTo(.5+1/32);
    expect(c.predict(50)).toBe(.5);
    expect(()=>c.observe(-1,true)).toThrow();
    const reverse=new CenteredForecast(30);
    reverse.observe(0,true);reverse.observe(100,false);
    expect(reverse.predict(10)).toBe(.5);
  });

  it('a changed future outcome cannot change its probability or enter earlier labels',()=>{
    const rows=Array.from({length:480},(_,i)=>({...row,day:date(i),sourceDay:date(i-2),
      m2Published:date(i-20),score:i%101,price:100+i%7}));
    const prices=new Map(rows.map(o=>[o.day,o.price]));
    const f=walkForward(rows,prices,30,date(479));
    const revised=new Map(prices);
    revised.set(date(425),1);
    const g=walkForward(rows.slice(0,400),revised,30,date(479));
    expect(f[0].day).toBe(date(395));
    expect(f[0].lastLabel).toBe(date(394));
    expect(f[0].y).not.toBe(g[0].y);
    expect(f[0].centered).toBe(g[0].centered);
    expect(()=>matchForecasts(f,f.slice(1))).toThrow();
    expect(()=>matchForecasts(f,[{...f[0],day:date(400)},...f.slice(1)])).toThrow();
    expect(matchForecasts(f,f)[0].p.newC).toBe(f[0].centered);
  });
});
