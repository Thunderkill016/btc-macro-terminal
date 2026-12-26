const labels: Record<string,string> = {
  farside_etf_live:'Farside', bitbo_etf_live:'Bitbo', bgeometrics_btc_live:'BGeometrics',
  verify_subscription_and_terms:'Kiểm tra gói và điều khoản', multi_venue_canonical_set:'OI đa sàn',
  sth_realized_price:'Giá vốn STH', etf_flows_7d:'ETF 7D', true_market_mean:'True Market Mean',
  realized_price_mvrv:'Realized Price / MVRV', oi_aggregated:'Open Interest',
  etfNetFlow30dUsdM:'ETF 30D', fedNetLiquidity4wRocPct:'Fed 4W', vixIndex:'VIX',
  yieldCurve10y2y:'10Y − 2Y', trueMarketMean:'True Market Mean',
  coinbasePremiumPct:'Coinbase Premium', rawPillarMultiplier:'Hệ số trụ cột', rawKellyMultiplier:'Kelly',
  sthCostBasis:'STH', oiUsd:'Open Interest', sma200w:'MA 200W', sma200d:'MA 200D',
  powerLawFairValue:'Power Law', spotPrice:'Spot', realizedPrice:'Realized Price',
  binance_p2p_live:'Binance P2P', okx_p2p_live:'OKX P2P', coingecko_vnd_live:'CoinGecko',
};
export function publicLabel(key:string) {
  return Object.prototype.hasOwnProperty.call(labels,key) ? labels[key] : key.replace(/_/g,' ');
}
export function publicUsage(raw:unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const allowed = ['finished_at','rows_read','rows_written','subrequests_observed','fetch_calls',
    'binding_calls','cache_calls','d1_calls','failed','fetch_instrumented','without_meta'];
  return Object.fromEntries(Object.entries(raw).filter(([k,v])=>allowed.includes(k) &&
    (k==='finished_at' ? typeof v==='string' && Number.isFinite(Date.parse(v)) : typeof v==='boolean'||Number.isFinite(v))));
}
