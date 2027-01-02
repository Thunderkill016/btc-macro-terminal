import { afterEach, expect, it, vi } from 'vitest';
import { fetchLiveBinanceOrderbook, getDefaultOrderbookMetrics } from '../infrastructure/orderbook/binanceOrderbook';
import { fetchLiveDeribitDvol } from '../infrastructure/api/derivativesRest';
import { fetchCoinMetricsMVRV, fetchFearAndGreed } from '../services/api';

afterEach(()=>vi.unstubAllGlobals());

it('rejects a malformed depth tuple before destructuring it',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({bids:[null],asks:[]}));
  expect(await fetchLiveBinanceOrderbook(50000)).toEqual({...getDefaultOrderbookMetrics(50000),updatedAt:expect.any(Number)});
});
it('falls back on malformed volatility envelopes',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({result:42}));
  expect(await fetchLiveDeribitDvol(40)).toBe(40);
});
it('preserves valid rows after a broken API record',async()=>{
  vi.stubGlobal('fetch',async(url:string)=>Response.json({data:[null,url.includes('fng')
    ? {timestamp:'1700000000',value:'62',value_classification:'Greed'}
    : {time:'2025-01-01',CapMVRVCur:'1.6',PriceUSD:'50000'}]}));
  expect(await fetchFearAndGreed(8)).toMatchObject([{value:62}]);
  expect(await fetchCoinMetricsMVRV()).toMatchObject([{CapMVRVCur:1.6}]);
});
