// Public sources for the miner experiment. No account or exchange connection.
// Bitview data CC BY 4.0, https://bitview.space/terms/. Keep original versions.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url)), dir = process.argv[2];
if (!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('Pass the external cycle cache');
await readFile(resolve(dir,'extended-summary.json'),'utf8');
const keys = ['date','puell_multiple','seller_exhaustion','hashrate_sma_1m','hashrate_sma_2m',
  'supply_in_profit_share','price_close','coinbase_usd','hashrate','hash_price'];

async function snapshot(file,url,bitview) {
  const dest = resolve(dir,file+'.json');
  try { await readFile(dest); return; }
  catch(e) { if(e.code!=='ENOENT') throw e; }
  for(let attempt=1;attempt<=3;attempt++){
    await pause(900*attempt);
    let r;
    try {
      r=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)});
    } catch(e) {
      if (attempt===3) throw e;
      continue;
    }
    if(r.status>=500 && attempt<3) continue;
    if(!r.ok) throw Error(file+' HTTP '+r.status);
    const body=await r.json();
    const height=bitview ? Number(r.headers.get('bitview-height')) : null;
    if(bitview && (!Number.isSafeInteger(height) || height<=0 || body.index!=='day1' || !body.data?.length))
      throw Error('Invalid Bitview response '+file);
    if(!bitview && (body.status!=='ok' || !body.values?.length)) throw Error('Invalid Blockchain.com response');
    const record={url, received:new Date().toISOString(),height,body};
    await writeFile(dest,JSON.stringify(record)+'\n',{flag:'wx'});
    console.log(file,height,body.type||body.unit,body.data?.length||body.values.length);
    return;
  }
}
for(const key of keys){
  await snapshot('bitview-'+key,
    'https://bitview.space/api/series/'+key+'/day1?start=2017-01-01&end=2026-11-08',true);
}
await snapshot('blockchain-miners-revenue',
  'https://api.blockchain.info/charts/miners-revenue?timespan=all&sampled=false&format=json',false);
