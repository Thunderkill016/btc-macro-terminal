import { CANONICAL_KEY, parseCanonical, currentStrategy, freshLevel } from '../../../src/domain/quant/canonicalSnapshot';
import { readCacheSet } from '../core/edgeCache';
import { CANONICAL_MODEL_VER, syncAndVerifyForecastLedger } from './forecastLedgerService';

const VERSION = 'half-kelly-deadband-v1';
const DAY = 86400000;
const dayOf = (ms:number) => new Date(ms).toISOString().slice(0,10);
type Prior = {day:string; anchor:number|null; multiplier:number; pending:number; pending_since:string|null};
type Data = {score:number; fullKellyPct:number};

export function shadowDecision(data: Data|null, prior: Prior|null, day:string) {
  const reset = {pending:0,pending_since:null};
  if (!data || ![data.score,data.fullKellyPct].every(v => Number.isFinite(v) && v >= 0 && v <= 100))
    return {...reset,anchor:null,candidate:null,multiplier:1,reason:'equal_dca_core_error'};
  // Research alternative: half of the unscaled Kelly fraction, on the existing multiplier scale.
  const candidate = Number((0.4 + 3.8 * data.fullKellyPct / 200).toFixed(2));
  const accept = (reason:string) => ({...reset,anchor:data.score,candidate,multiplier:candidate,reason});
  if (!prior || prior.anchor == null || Date.parse(day)-Date.parse(prior.day) !== DAY) return accept('initial');
  const delta = data.score-prior.anchor;
  if (Math.abs(delta) >= 5) return accept('five_points');
  const pending = Math.sign(delta);
  const since = pending === 0 ? null : pending === prior.pending ? prior.pending_since ?? day : day;
  if (since && Date.parse(day)-Date.parse(since) >= 2*DAY) return accept('two_days');
  return {anchor:prior.anchor,candidate,multiplier:prior.multiplier,pending,pending_since:since,reason:'held'};
}

type Flash = {live?:{timestamp:number;price:number};quant?:{
  conf?:{scoreExact:number}; institutional?:{fullKellyPct:number;kellyMultiplier:number}
}};
export async function logShadow(db:D1Database, now=Date.now()) {
  const day = dayOf(now);
  const read = await readCacheSet(db,[CANONICAL_KEY,'cron_market_flash_v1']);
  const s = parseCanonical(read(CANONICAL_KEY)?.data,now), strategy = currentStrategy(s,now);
  const flash = read<Flash>('cron_market_flash_v1')?.data;
  const desk = flash?.quant?.institutional, score = flash?.quant?.conf?.scoreExact;
  const data = strategy && !strategy.regimeFallback && dayOf(strategy.spotTime) === day &&
    flash?.live && flash.live.timestamp === strategy.spotTime && flash.live.price === s?.spot?.value &&
    freshLevel(s,'realized',now) != null && freshLevel(s,'ma200w',now) != null &&
    desk && desk.kellyMultiplier === strategy.desk.kellyMultiplier && typeof score === 'number'
      ? {score,fullKellyPct:desk.fullKellyPct} : null;
  const prior = await db.prepare('SELECT * FROM shadow_runs WHERE version=? AND day<? ORDER BY day DESC LIMIT 1')
    .bind(VERSION,day).first<Prior>();
  const result = shadowDecision(data,prior,day);
  const valid = result.candidate == null ? null : data;
  await db.prepare(`INSERT INTO shadow_runs
    (version,day,logged_at,snapshot_id,live_multiplier,score,full_kelly_pct,candidate,anchor,pending,pending_since,multiplier,reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(version,day) DO NOTHING`)
    .bind(VERSION,day,new Date(now).toISOString(),s?.id ?? null,strategy?.effective.appliedMultiplier ?? null,
      valid?.score ?? null,valid?.fullKellyPct ?? null,result.candidate,result.anchor,result.pending,
      result.pending_since,result.multiplier,result.reason).run();
}

// Five fixed score bins. Jeffreys smoothing avoids infinite PSI with an empty bin.
// Require two complete adjacent 28-day windows; never impute missing or fallback scores.
export const psiBand = (x:number) => x < 0.10 ? 'stable' : x <= 0.20 ? 'watch' : 'large';
export function scorePsi(before:number[], after:number[]) {
  if ([before,after].some(xs=>xs.length !== 28 || xs.some(v=>!Number.isFinite(v) || v<0 || v>100))) return null;
  function distribution(xs:number[]) {
    const bins = Array<number>(5).fill(0.5);
    for (const x of xs) bins[Math.min(4,Math.floor(x/20))]++;
    return bins.map(n=>n/(xs.length+2.5));
  }
  const p=distribution(before), q=distribution(after);
  return q.reduce((sum,x,i)=>sum+(x-p[i])*Math.log(x/p[i]),0);
}

type Comparison = {modelBrier:number|null;baselineBrier:number|null;origins:string[]};
export function driftFlag(psi:number|null, paired:Comparison|null, minimum:number) {
  if (psi == null || !Number.isFinite(psi) || !paired || paired.origins.length < minimum ||
      paired.modelBrier == null || paired.baselineBrier == null ||
      ![paired.modelBrier,paired.baselineBrier].every(x=>Number.isFinite(x) && x>=0 && x<=1)) return null;
  return psiBand(psi) === 'large' && paired.modelBrier > paired.baselineBrier;
}

export async function logDrift(db:D1Database, now=Date.now()) {
  const day = dayOf(now), split = dayOf(now-28*DAY);
  const rows = await db.prepare(`SELECT day,score FROM shadow_runs
    WHERE version=? AND day>=? AND day<? AND score IS NOT NULL ORDER BY day`)
    .bind(VERSION,dayOf(now-56*DAY),day).all<{day:string;score:number}>();
  const before = rows.results.filter(r=>r.day<split).map(r=>r.score);
  const after = rows.results.filter(r=>r.day>=split).map(r=>r.score);
  const psi = scorePsi(before,after);
  // readOnly=true: the existing verifier scores hash-checked T+30 endpoint losses >=15%
  // vs prior frequency on the same origins. No live forecast is issued here.
  const ledger = await syncAndVerifyForecastLedger(db,0,0,0,0,undefined,undefined,true);
  const paired = ledger.chainVerified ? ledger.pairedBrier : null;
  const flag = driftFlag(psi,paired,ledger.minRequiredForBss);
  await db.prepare(`INSERT INTO drift_metrics
    (version,day,logged_at,reference_n,recent_n,psi,psi_band,ledger_version,brier_n,brier_first,brier_last,brier,baseline_brier,concept_drift)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(version,day) DO NOTHING`)
    .bind(VERSION,day,new Date(now).toISOString(),before.length,after.length,psi,psi == null ? null : psiBand(psi),
      CANONICAL_MODEL_VER,paired?.origins.length ?? 0,paired?.origins[0] ?? null,paired?.origins.at(-1) ?? null,
      paired?.modelBrier ?? null,paired?.baselineBrier ?? null,flag == null ? null : Number(flag)).run();
}
