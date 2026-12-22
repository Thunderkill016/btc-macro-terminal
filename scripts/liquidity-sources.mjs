// Public historical research only. Separate access to extension prices from
// construction of the earlier predictions. Never replace a cached snapshot.
import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const [dir,stage]=process.argv.slice(2);
const root=fileURLToPath(new URL('../',import.meta.url));
if(!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('External cycle cache required');
await access(resolve(dir,'miner-summary.json'));
async function get(name,url) {
  const file=resolve(dir,'liq-'+name+'.json');
  try {await readFile(file); return;} catch(e){if(e.code!=='ENOENT') throw e}
  for(let i=1;i<=3;i++){
    await wait(1000*i);
    let res;
    try { res=await fetch(url,{signal:AbortSignal.timeout(30000),credentials:'omit',redirect:'error'}); }
    catch(e){if(i===3) throw e; continue;}
    if(res.status>=500 && i<3) continue;
    if(!res.ok) throw Error(name+' HTTP '+res.status);
    const body=await res.json(), n=body.data?.length??body.length;
    const height=Number(res.headers.get('bitview-height'))||null;
    if (!n || body.next_page_token || (url.startsWith('https://bitview.space/') && !height)) throw Error('Invalid data '+name);
    await writeFile(file,JSON.stringify({url,received:new Date().toISOString(),height,body})+'\n',{flag:'wx'});
    console.log(name,n,height??'');
    return;
  }
}
const bv=(k,from,end)=>'https://bitview.space/api/series/'+k+'/day1?start='+from+'&end='+end;
const cm=(fields,from,to)=>'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics='+fields+
  '&frequency=1d&start_time='+from+'&end_time='+to+'&page_size=5000';
if(stage==='history') {
  await get('stable','https://stablecoins.llama.fi/stablecoincharts/all');
  await get('etf','https://bitcoin-data.com/v1/etf-flow-btc');
  for(const k of ['date','realized_cap']) await get(k,bv(k,'2017-01-01','2026-11-08'));
} else if(stage==='bridge') {
  await access(resolve(dir,'liq-history-predictions.json'));
  await get('bridge-price',cm('PriceUSD','2026-11-01','2026-11-20'));
  await get('bridge-miners',cm('IssTotUSD,HashRate','2026-11-01','2026-11-20'));
  for(const k of ['date','realized_cap','puell_multiple','seller_exhaustion','hashrate_sma_1m','hashrate_sma_2m',
    'supply_in_profit_share','price_close','coinbase_usd','hashrate','hash_price'])
    await get('bridge-'+k,bv(k,'2026-09-01','2026-11-21'));
} else if(stage==='outcomes') {
  await access(resolve(dir,'liq-bridge-predictions.json'));
  await get('outcomes',cm('PriceUSD','2026-11-20','2026-12-20'));
} else if(stage==='price-check') {
  await access(resolve(dir,'liq-summary.json'));
  for(const k of ['date','price_close']) await get('check-'+k,bv(k,'2026-05-12','2026-12-21'));
} else throw Error('Specify history, bridge, outcomes or price-check');
