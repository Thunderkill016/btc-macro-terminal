import { isExplicitCorrection, isNonAction } from './marketRisk';
import type { InstitutionalNewsItem } from './newsFeed';

export function eligibleNews(items: InstitutionalNewsItem[], now: number) {
  return items.filter(i => !isNonAction(i.title) && i.impactLevel === 'HIGH' && i.timeMs <= now + 300000 &&
    now - i.timeMs <= (i.risk?.shock ? 10800000 : 2700000) &&
    (!i.risk?.shock || i.risk.verified))
    .sort((a,b) => Number(!!b.risk?.shock) - Number(!!a.risk?.shock) || b.timeMs - a.timeMs);
}

// One lease per destination. Never mark a failed Telegram call as successful.
export async function deliver(db:D1Database, id:string, target:string, send:()=>Promise<boolean>, ttlMs?:number) {
  const now = Date.now();
  const row = await db.prepare(`INSERT INTO news_delivery_v1 VALUES(?,?,'pending',1,?)
    ON CONFLICT(event_id,destination) DO UPDATE SET status='pending',attempts=CASE WHEN updated_ms < ? THEN 1 ELSE attempts+1 END,updated_ms=excluded.updated_ms
    WHERE updated_ms < ? OR (status!='sent' AND attempts<4 AND updated_ms < ?) RETURNING attempts`)
    .bind(id,target,now,ttlMs ? now-ttlMs : -1,ttlMs ? now-ttlMs : -1,now-60000).first();
  if (!row) {
    const prior = await db.prepare('SELECT status, attempts FROM news_delivery_v1 WHERE event_id=? AND destination=?')
      .bind(id,target).first<{status:string; attempts:number}>();
    return prior?.status === 'sent' ? 'skipped' : 'failed';
  }
  const ok = await send().catch(() => false);
  await db.prepare('UPDATE news_delivery_v1 SET status=?,updated_ms=? WHERE event_id=? AND destination=? AND updated_ms=?')
    .bind(ok ? 'sent':'failed',Date.now(),id,target,now).run();
  return ok ? 'sent' : 'failed';
}

// Keep one record per verified risk, without rewriting unchanged events every tick.
export async function archiveNews(db:D1Database, items:InstitutionalNewsItem[], now=Date.now()) {
  const rows = items.filter(i=>(isExplicitCorrection(i.title) || (i.risk?.shock && !isNonAction(i.title))) && i.risk?.verified && i.timeMs<=now+300000 && i.timeMs>now-86400000)
    .map(i=>{
      const corrected = isExplicitCorrection(i.title);
      return {id:i.id,title:i.title,titleVi:corrected ? undefined : i.titleVi,link:i.link,
        timeMs:i.timeMs,score:corrected ? 0 : i.risk!.score,corrected};
    });
  if (!rows.length) return;
  await db.prepare(`INSERT INTO news_archive_v1(id,event_ms,score,payload)
    SELECT json_extract(value,'$.id'), json_extract(value,'$.timeMs'), json_extract(value,'$.score'),value
    FROM json_each(?) WHERE 1
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, score=excluded.score,event_ms=excluded.event_ms
    WHERE (json_extract(excluded.payload,'$.corrected')=1 AND excluded.event_ms>=event_ms AND excluded.payload<>payload)
       OR (coalesce(json_extract(payload,'$.corrected'),0)=0 AND excluded.score>news_archive_v1.score)`).bind(JSON.stringify(rows)).run();
}

export async function dailyRisks(db:D1Database, now=Date.now()) {
  const result = await db.prepare(`SELECT payload FROM news_archive_v1
    WHERE event_ms BETWEEN ? AND ? AND coalesce(json_extract(payload,'$.corrected'),0)=0 ORDER BY score DESC,event_ms DESC LIMIT 20`)
    .bind(now-86400000,now).all<{payload:string}>();
  return result.results.map(r=>JSON.parse(r.payload) as Pick<InstitutionalNewsItem,'id'|'title'|'titleVi'|'timeMs'|'link'> & {score:number});
}


// A verified retraction is a tombstone for this source ID, including out-of-order retries.
export async function activeNews(db:D1Database, items:InstitutionalNewsItem[]) {
  const corrections = items.filter(i=>isExplicitCorrection(i.title));
  if (corrections.length) await archiveNews(db,corrections);
  const ids = items.filter(i=>i.origin==='thunderfeed').map(i=>i.id);
  if (!ids.length) return items.filter(i=>!isExplicitCorrection(i.title));
  const result = await db.prepare(`SELECT id FROM news_archive_v1
    WHERE id IN (SELECT value FROM json_each(?)) AND json_extract(payload,'$.corrected')=1`)
    .bind(JSON.stringify(ids)).all<{id:string}>();
  const removed = new Set(result.results.map(r=>r.id));
  return items.filter(i=>!removed.has(i.id) && !isExplicitCorrection(i.title));
}

export function newsDeliveryKey(item:InstitutionalNewsItem) {
  const headline = item.title.normalize('NFC').toLowerCase().replace(/\s+/gu,' ').trim();
  return 'headline:'+headline;
}
