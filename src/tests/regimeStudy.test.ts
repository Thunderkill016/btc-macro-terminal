import { describe,expect,it } from 'vitest';
import { DAY } from '../features/overview/cycleSignals';
import { iso } from '../../eval/cycleSources';
import { addWindow,derivativeInputs,emptyHistory,HOUR,type Window } from '../../eval/derivativeHistory';
import { regimeAt,RegimeModel,runRegime,type Observation } from '../../eval/marketRegime';
import { regimeMetrics } from '../../eval/regimeStudy';

const t=Date.parse('2023-03-01');
const date=(i:number)=>iso(t+i*DAY);
const windowFor=(kind:string):Window=>({from:t,to:t+DAY,file:'fixture',url:'public/'+kind,kind});
const snapshot=(kind:string,result:unknown)=>({url:'public/'+kind,received:date(2),result});
function market(){
  const s=emptyHistory(), end=t+DAY;
  for(let i=0;i<168;i++){
    const timestamp=end-i*HOUR;
    s.funding.set(timestamp,{timestamp,index_price:100,interest_1h:1e-5,interest_8h:.003});
  }
  s.oi.set(t,120);s.oi.set(t-7*DAY,100);s.dvol.set(t,.58);
  s.futures.set(end,{close:102,expiry:end+30*DAY,symbol:'example'});
  return s;
}
describe('Derivatives event contracts',()=>{
  it('validates one-sided USD open interest, timestamp, category and duplicates',()=>{
    const s=emptyHistory(),w=windowFor('oi');
    const value={symbol:'BTCUSD',category:'inverse',list:[{timestamp:String(t),singleOpenInterest:'40',openInterest:'79'}]};
    addWindow(s,w,snapshot('oi',value));
    expect(s.oi.get(t)).toBe(40);
    expect(()=>addWindow(s,w,snapshot('oi',value))).toThrow(/Duplicate/);
    expect(()=>addWindow(emptyHistory(),w,snapshot('oi',{...value,category:'linear'}))).toThrow();
    value.list[0].openInterest='40';
    expect(()=>addWindow(emptyHistory(),w,snapshot('oi',value))).toThrow(/unit/);
    value.list[0].timestamp=String(t+DAY);
    expect(()=>addWindow(emptyHistory(),w,snapshot('oi',value))).toThrow(/window/);
  });
  it('rejects truncated, inverted or shifted DVOL candles and converts points to a decimal',()=>{
    const w=windowFor('dvol'),s=emptyHistory();
    const data=[[t,58,61,56,60]];
    addWindow(s,w,snapshot('dvol',{data,continuation:null}));
    expect(s.dvol.get(t)).toBe(.6);
    expect(()=>addWindow(s,w,snapshot('dvol',{data,continuation:t}))).toThrow();
    expect(()=>addWindow(s,w,snapshot('dvol',{data:[[t,58,61,56,75]],continuation:null}))).toThrow();
    expect(()=>addWindow(s,w,snapshot('dvol',{data:[[t+8*HOUR,58,61,56,60]],continuation:null}))).toThrow();
  });
  it('aligns the closing hour with the index and excludes an empty or expiring contract',()=>{
    const s=emptyHistory(),symbol='BTC-example',expiry=t+31*DAY;
    const contract={instrument_name:symbol,kind:'future',instrument_type:'reversed',price_index:'btc_usd',
      counter_currency:'USD',settlement_currency:'BTC',creation_timestamp:t-30*DAY,expiration_timestamp:expiry};
    const w={...windowFor('futures'),symbol,expiry};
    const rates={ticks:[t+22*HOUR,t+23*HOUR],volume:[80,0],close:[101,102],status:'ok'};
    expect(()=>addWindow(s,w,snapshot('futures',rates))).toThrow(/maturity/);
    addWindow(s,{...w,kind:'contract'},snapshot('futures',contract));
    addWindow(s,w,snapshot('futures',rates));
    expect(s.zeroVolume.has(t+DAY)).toBe(true);
    expect(s.futures.size).toBe(0);
    const live=market();
    expect(derivativeInputs(live,t,.55)?.basis).toBeCloseTo(.02*365/30);
    live.futures.get(t+DAY)!.expiry-=1;
    expect(()=>derivativeInputs(live,t,.55)).toThrow();
  });
  it('uses exactly 168 one-hour payments, never 8-hour overlaps, later prints or missing hours',()=>{
    const s=market(), first=derivativeInputs(s,t,.6)!;
    expect(first.flags).toEqual([true,false,true,true]);
    expect(first.funding).toBeCloseTo(.00168,10);
    s.funding.set(t+DAY+HOUR,{timestamp:t+DAY+HOUR,index_price:1,interest_1h:900,interest_8h:0});
    expect(derivativeInputs(s,t,.6)).toEqual(first);
    s.funding.delete(t+DAY-167*HOUR);
    expect(derivativeInputs(s,t,.6)).toBeNull();
    const x=market();
    x.oi.delete(t-7*DAY);
    expect(derivativeInputs(x,t,.6)).toBeNull();
  });
  it('checks hour end boundaries and accepts a zero rate',()=>{
    const s=emptyHistory(), w=windowFor('funding');
    const v={timestamp:t+DAY,index_price:90,interest_1h:0,interest_8h:0};
    addWindow(s,w,snapshot('funding',[v]));
    expect(s.funding.get(t+DAY)?.interest_1h).toBe(0);
    for(const timestamp of [t,t+DAY+HOUR,t+1])expect(()=>addWindow(s,w,snapshot('funding',[{...v,timestamp}]))).toThrow();
  });
});

describe('Market state and matched walk-forward',()=>{
  it('uses closed price windows including the current date with no look-ahead or gap filling',()=>{
    const price=new Map(Array.from({length:201},(_,i)=>[date(i),i+10]));
    expect(regimeAt(price,t+198*DAY)).toBeNull();
    const base=regimeAt(price,t+199*DAY)!;
    expect(base.state).toBe('up-lowerOrEqual');
    expect(base.return90).toBeCloseTo(209/119-1);
    price.set(date(200),1);
    expect(regimeAt(price,t+199*DAY)).toEqual(base);
    expect(regimeAt(price,t+200*DAY)?.state).toBe('down-higher');
    price.delete(date(1));
    expect(regimeAt(price,t+200*DAY)).toBeNull();
    const flat=new Map([...Array(200)].map((_,i)=>[date(i),1]));
    expect(regimeAt(flat,t+199*DAY)?.state).toBe('mixed-lowerOrEqual');
  });
  it('shrinks unseen states to the historical rate and waits for complete training labels',()=>{
    const m=new RegimeModel(90), flags=[true,false,false,true];
    for(let i=0;i<364;i++)m.observe('up-higher',flags,true);
    m.observe('up-higher',undefined,false);
    expect(m.predict('up-higher',flags)).toBeNull();
    m.observe('up-higher',flags,false);
    const p=m.predict('mixed-higher',flags)!;
    expect(p.e).toBe(p.u);
    expect(p.u).toBeCloseTo((364+90)/(366+180));
    expect(m.predict('up-higher',undefined)).toBeNull();
    expect(m.predict('up-higher',flags)?.inState).toBe(365);
  });
  it('purges labels due today and scores C, D, E on exactly the same origins',()=>{
    const example=derivativeInputs(market(),t,.6)!;
    const rows:Observation[]=Array.from({length:430},(_,i)=>({day:date(i),state:'up-higher',
      spot:100+i%7,sma200:95,rv30:.6,rv90:.5,return90:.08,signals:{...example,day:date(i-2)}}));
    const price=new Map(rows.map(x=>[x.day,x.spot]));
    const refs=rows.map((x,i)=>({day:x.day,due:date(i+30),lastLabel:date(i-1),c:.6,d:.55}));
    const first=runRegime(rows,price,refs,30,date(425));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({day:date(395),lastLabel:date(394),eligible:365,y:1});
    price.set(date(425),5);
    const revised=runRegime(rows,price,refs,30,date(425));
    expect(revised[0]).toEqual({...first[0],y:0});
    const stats=regimeMetrics(first,30,true)!;
    expect(stats.scores.half.brier).toBe(.25);
    expect(stats.scores.c.brier).toBe(.16);
    expect(stats.scores.d.brier).toBe(.2025);
    expect(stats.scores.half.ci95).toBeNull();
    rows[395].signals=null;
    expect(runRegime(rows,price,refs,30,date(425))).toHaveLength(0);
  });
});
