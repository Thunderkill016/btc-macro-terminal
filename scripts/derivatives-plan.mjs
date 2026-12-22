// Read-only research windows. The end of day u is 00:00 UTC on u+1.
const DAY=86400000;
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const first=Date.parse('2021-01-01'), after=Date.parse('2026-11-20');
const deribit='https://www.deribit.com/api/v2/public/';
export function sourcePlan() {
  const plan=[];
  function add(kind,from,to,url,extra={}){
    plan.push({kind,from,to,url,file:'perp-'+kind+'-'+iso(from)+'.json',...extra});
  }
  for(let start=first;start<after;start+=180*DAY){
    const stop=Math.min(after,start+180*DAY);
    add('oi',start,stop,'https://api.bybit.com/v5/market/open-interest?category=inverse&symbol=BTCUSD&intervalTime=1d&limit=200&startTime='+start+'&endTime='+(stop-DAY));
  }
  for(let start=first;start<after;start+=800*DAY){
    const stop=Math.min(after,start+800*DAY);
    add('dvol',start,stop,deribit+'get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp='+start+'&end_timestamp='+(stop-DAY));
  }
  // Last Friday at 08:00 UTC. Verify each actual listing and expiry before use.
  let start=first;
  for(let q=0;start<after;q++){
    const last=new Date(Date.UTC(2021,3*q+3,0,8));
    const expiry=last.getTime()-(last.getUTCDay()+2)%7*DAY;
    const d=new Date(expiry);
    const symbol='BTC-'+d.getUTCDate()+['MAR','JUN','SEP','DEC'][q%4]+String(d.getUTCFullYear()).slice(2);
    // Include u only when expiry minus the close of u is >=30 days.
    const stop=Math.min(after,Math.floor(expiry/DAY)*DAY-30*DAY);
    add('contract',start,stop,deribit+'get_instrument?instrument_name='+symbol,{symbol,expiry});
    add('futures',start,stop,deribit+'get_tradingview_chart_data?instrument_name='+symbol+
      '&resolution=60&start_timestamp='+start+'&end_timestamp='+(stop-3600000),{symbol,expiry});
    start=stop;
  }
  // The API can truncate longer windows to the last 744 hours.
  for(let m=0;Date.UTC(2021,m,1)<after;m++){
    const from=Date.UTC(2021,m,1),to=Math.min(after,Date.UTC(2021,m+1,1));
    add('funding',from,to,deribit+'get_funding_rate_history?instrument_name=BTC-PERPETUAL&start_timestamp='+from+'&end_timestamp='+to);
  }
  return plan;
}
