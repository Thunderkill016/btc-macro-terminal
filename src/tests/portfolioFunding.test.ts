import { it, expect } from 'vitest';
import { reconcileCombinedPortfolioPosition } from '../domain/quant/portfolioMacroViewModel';
import { venueFunding } from '../features/derivatives/venueFunding';

it('keeps proportional buy fees in remaining cost after a partial cold wallet sale', () => {
  const buy = {id:'1',date:'2026-01-01',amountBtc:2,priceUsd:50000,feeUsd:10,type:'BUY' as const,storageLocation:'cold_wallet'};
  const sell = {...buy,id:'2',date:'2026-02-01',amountBtc:1,priceUsd:67000,type:'SELL' as const};
  const params = {binancePortfolio:{connected:true},manualDryPowderUsd:0,
    manualSummary:{totalBtc:0,averageBuyPriceUsd:0,totalInvestedUsd:0},transactions:[sell,buy]};
  expect(reconcileCombinedPortfolioPosition(params)).toMatchObject({totalBtc:1,avgBuyPriceUsd:50005,totalInvestedUsd:50005});
  expect(reconcileCombinedPortfolioPosition({...params,transactions:[buy,{...sell,amountBtc:2}]}).totalInvestedUsd).toBe(0);
  expect(reconcileCombinedPortfolioPosition({...params,binancePortfolio:null,transactions:[]})).toMatchObject({totalBtc:0,hasBinanceData:false});
});
it('includes genuine zero funding, never substitutes a synthetic average', () => {
  const data = {mode:'live', exchanges:[{exchange:'A',status:'live',funding_8h_pct:0},
    {exchange:'B',status:'live',funding_8h_pct:0.02},{exchange:'C',status:'delayed',funding_8h_pct:0.5},
    {exchange:'D',status:'live',funding_8h_pct:null}]};
  expect(venueFunding(data as never)).toEqual({mean:0.01,included:['A','B'],total:4});
  expect(venueFunding(null).mean).toBeNull();
  expect(venueFunding({...data,mode:'simulated'} as never).mean).toBeNull();
});
