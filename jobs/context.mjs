// Run in GitHub Actions. No D1 credentials, personal records, or bot token needed here.
export function histogram(rows, supply, spot, last) {
  if (![supply,spot,last].every(x=>Number.isFinite(x) && x>0) ||
      !Array.isArray(rows) || !rows.length) return null;
  const buckets=Array(65).fill(0), seen=new Set();
  for (const row of rows) {
    if (row.i==null || row.btc==null) return null;
    const i=Number(row.i), btc=Number(row.btc);
    if (!Number.isInteger(i) || i<0 || i>64 || !Number.isFinite(btc) ||
        btc<0 || seen.has(i)) return null;
    seen.add(i); buckets[i]=btc;
  }
  if (Math.abs(buckets.reduce((a,b)=>a+b,0)-supply)>Math.max(1e-8,supply*1e-9)) return null;
  const price=i=>spot*1.01**(i-32);
  const candidates=[];
  for (let i=2;i<=62;i++) {
    if (price(i+.5)<=last && buckets[i]>buckets[i-1] && buckets[i]>buckets[i+1])
      candidates.push(i);
  }
  candidates.sort((i,j)=>buckets[j]-buckets[i] || j-i);
  return { scope:'STH_155D', buckets, ref:spot, topSupportUsd:
    candidates.length ? price(candidates[0]) : null };
}
// Accept a parsed Farside row. Pass only active fund columns, then Total, in USD millions.
export function flow(cells) {
  const parse=v=>{
    const s=String(v).trim().replaceAll(',','');
    if (/^\([\d]+(?:\.\d+)?\)$/.test(s)) return -Number(s.slice(1,-1));
    return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
  };
  const v=cells.map(parse);
  if (v.length<2 || !v.every(Number.isFinite)) return null;
  const total=v.pop();
  if (Math.abs(v.reduce((a,b)=>a+b,0)-total)>.100001) return null;
  return total;
}
// 41 completed consecutive sessions, oldest first. US exchange calendar defines sessionNo.
// Use the first complete vintage actually known at now. Never score a backfilled target.
export function residual(history, now) {
  const h=history.slice(-41);
  if (h.length!==41 || !Number.isSafeInteger(now) || h.at(-1).backfill!==false) return null;
  for (let i=0;i<h.length;i++) {
    const r=h[i];
    if (!Number.isSafeInteger(r.sessionNo) || (i && r.sessionNo!==h[i-1].sessionNo+1) ||
        r.complete!==true || !Number.isSafeInteger(r.knownAt) || r.knownAt>now ||
        ![r.p,r.prev].every(v=>Number.isFinite(v)&&v>0) || !Number.isFinite(r.f) ||
        (i && r.prev!==h[i-1].p)) return null;
  }
  const x=h.map(r=>Math.log(r.p/r.prev)), y=h.map(r=>r.f);
  const total=f=>h.slice(0,40).reduce((s,_,i)=>s+f(i),0);
  const mx=total(i=>x[i])/40, my=total(i=>y[i])/40;
  const xx=total(i=>(x[i]-mx)**2);
  if (!(xx>1e-14)) return null;
  const beta=total(i=>(x[i]-mx)*(y[i]-my))/xx;
  const err=i=>y[i]-my-beta*(x[i]-mx);
  const se=Math.sqrt(total(i=>err(i)**2)/38);
  if (!(se>1e-8)) return null;
  const predSE=se*Math.sqrt(1+1/40+(x[40]-mx)**2/xx);
  return { beta, alpha:my-beta*mx, residualUsdM:err(40), z:err(40)/predSE };
}
