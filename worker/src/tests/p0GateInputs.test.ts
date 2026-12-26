import {describe,expect,it,vi} from 'vitest';
import {buildEffectiveGate} from '../../../src/domain/quant/effectiveGateBuilder';
import {etfMonth} from '../../../src/domain/quant/dataContractGuards';
import {publicUsage} from '../../../src/domain/quant/publicLabels';
import {archiveExtension} from '../../../src/features/overview/overviewDailyCloses';
import {computeCoinbasePremium} from '../services/coinbasePremiumService';
import {shouldTransitionStrategyGate} from '../services/strategyGateLedgerService';

const inputs = {
  spotPrice:56000, realizedPrice:59000, mvrv:0.95, trueMarketMean:68000, sthCostBasis:62000,
  sma200d:54000, sma200w:52000, powerLawFairValue:74000, oiUsd:25e9,
  etfNetFlow7dUsdM:380, etfNetFlow30dUsdM:1200, coinbasePremiumPct:0.12,
  vixIndex:17.5, fedNetLiquidity4wRocPct:1.2, yieldCurve10y2y:0,
  bmaProbUpPct:56, hmmBearishProb:0.18, rawPillarMultiplier:1.8, rawKellyMultiplier:1.55,
};
const lastValidGate = buildEffectiveGate({...inputs,etfNetFlow7dUsdM:-900});
describe('P0 · preserve the published Gate on input loss',()=>{
  it('retains v6.1 sizing for complete observations and blocks trend confirmation under all three floors',()=>{
    expect(lastValidGate.appliedMultiplier).toBe(0.8);
    expect(buildEffectiveGate(inputs)).toMatchObject({appliedMultiplier:1.8,frozenByMissingData:false});
    const {bmaProbUpPct,...edge} = inputs;
    for (const data of [inputs,edge]) {
      const gate=buildEffectiveGate({...data,spotPrice:51000});
      expect(gate.v61Decision.layer3Trend).not.toBe('BULLISH_CONFIRMED');
      expect(gate.effectiveCapitulationUnlocked).toBe(false);
    }
    expect(buildEffectiveGate({...edge,coinbasePremiumPct:0,etfNetFlow7dUsdM:0,hmmBearishProb:0}).frozenByMissingData).toBe(false);
  });
  for (const k of Object.keys(inputs)) {
    for (const bad of [null,undefined,NaN,Infinity]) {
      it('freezes '+k+' = '+String(bad),()=>{
        const publish=vi.fn();
        const gate=buildEffectiveGate({...inputs,lastValidGate,[k]:bad},publish);
        const lock={gateState:lastValidGate.gateState,appliedMultiplier:0.8,isHardGateLocked:true,maxMultiplier:0.8};
        expect(gate).toMatchObject({...lock,frozenByMissingData:true,effectiveCapitulationUnlocked:false});
        expect(gate.v61Decision).toMatchObject(lock);
        expect(publish).not.toHaveBeenCalled();
      });
    }
  }
  it('does not promote a missing initial observation, a frozen zero or stale readings',()=>{
    const cold=buildEffectiveGate({...inputs,etfNetFlow7dUsdM:null});
    expect(cold.appliedMultiplier).toBe(0);
    for (const field of ['oiStale','sthStale','etfStale']) {
      expect(buildEffectiveGate({...inputs,[field]:true,lastValidGate:cold})).toMatchObject({appliedMultiplier:0,frozenByMissingData:true});
    }
    expect(shouldTransitionStrategyGate({...inputs,latest:null,candidateState:'CONFIRMED_INFLOW_ACCUMULATION',
      candidateMultiplier:1.8,coinbasePremiumPct:null}).allow).toBe(false);
  });
});
it('counts sessions, rejects conflicting duplicates and restricts the calendar window to the anchor',()=>{
  const rows=Array.from({length:32},(_,i)=>({dateIso:new Date(Date.UTC(2026,11,i+1)).toISOString().slice(0,10),netFlowMillionsUSD:1}));
  expect(etfMonth(rows.slice(0,13),'2026-12-13')).toEqual({total:null,observed:13,count:13});
  expect(etfMonth([...rows,rows[2]].reverse(),'2026-12-31')).toEqual({total:30,observed:30,count:30});
  expect(etfMonth([...rows,{...rows[2],netFlowMillionsUSD:2}],'2026-12-31').total).toBeNull();
  expect(etfMonth(rows.filter((_,i)=>i!==8),'2026-12-31').total).toBeNull();
});
it('uses Coinbase minus the same reference without flipping discounts',()=>{
  expect(computeCoinbasePremium(49935.4,50000).coinbasePremiumPct).toBe(-0.1292);
  expect(computeCoinbasePremium(50065.95,50000).coinbasePremiumPct).toBe(0.1319);
});
it('keeps cron expressions out of public JSON',()=>{
  expect(publicUsage({cron:'*/5 * * * *',task:'*/5 * * * *',rows_read:3})).toEqual({rows_read:3});
});
it('only extends the archive with closed Binance bars; never substitutes live ticks',()=>{
  const now=Date.parse('2026-11-10T01:00:00Z');
  const bar=(time:string)=>({time,receivedAt:now,open:3,close:2,high:3,low:1});
  const bars=[bar('2026-11-07'),bar('2026-11-08'),bar('2026-11-09'),bar('2026-11-10')];
  expect(archiveExtension(bars,now)).toEqual(bars.slice(1,3));
  expect(archiveExtension([{...bars[1],venue:'Coinbase'}, {...bars[2],periodStatus:'forming'}],now)).toEqual([]);
});
