// Download only public market history to the existing external cache.
import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { sourcePlan } from './derivatives-plan.mjs';

const dir=process.argv[2],root=fileURLToPath(new URL('../',import.meta.url));
if(!dir || !isAbsolute(dir) || !relative(root,dir).startsWith('..'+sep)) throw Error('External cache required');
await access(resolve(dir,'liq-summary.json'));

async function cache({url,kind,file}){
  const path=resolve(dir,file);
  try {await readFile(path);return;} catch(e){if(e.code!=='ENOENT')throw e}
  for(let i=1;i<=3;i++) {
    await pause(1100*i);
    let response;
    try { response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000)}); }
    catch(e){ if(i===3) throw e; continue; }
    if(response.status>=500 && i<3) continue;
    if(!response.ok) throw Error(file+' HTTP '+response.status);
    const json=await response.json();
    if(json.error || !json.result || (kind==='oi' && json.retCode!==0)) throw Error(file+' API error '+(json.error?.code??json.retCode));
    await writeFile(path,JSON.stringify({url,received:new Date().toISOString(),result:json.result})+'\n',{flag:'wx'});
    return;
  }
}
const plan=sourcePlan();
let i=0;
for(const item of plan){
  await cache(item);
  if(++i%10===0 || i===plan.length)console.log(i,'/',plan.length,item.file);
}
