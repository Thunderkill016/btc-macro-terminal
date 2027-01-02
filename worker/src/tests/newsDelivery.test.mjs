import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {expect,it,vi} from 'vitest';
import {activeNews,newsDeliveryKey,archiveNews,dailyRisks,deliver,eligibleNews} from '../services/newsDelivery';
import {convertThunderFeedBriefToCatalysts} from '../services/newsFeed';
import {applyEventStudyStep} from '../services/newsEventStudyService';
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
const now=Date.now();
const item=(sources)=>convertThunderFeedBriefToCatalysts({events:[{title:'Mỹ tấn công Iran',sources,id:'abc',url:'https://thunderfeed.thunderkill016.workers.dev/event/abc',detectedAt:new Date(now).toISOString()}]})[0];
it('requires trusted or multiple distinct sources, separates freshness and priority',()=>{
 const verified=item(['Reuters']);
 expect(verified.risk?.level).toBe('CRITICAL');
 expect(eligibleNews([item(['blog','Blog']), verified],now+3600000)).toEqual([verified]);
 expect(eligibleNews([verified],now+10800001)).toEqual([]);
});
it('captures actual observed change, never fabricates a missed sample',()=>{
 const {events}=applyEventStudyStep([], [item(['Reuters'])],50000,now);
 const result=applyEventStudyStep(events, [],50500,now+15*60000);
 expect(result.events[0].moves).toEqual({'15':{minutes:15,pct:1}});
});
it('prevents concurrent delivery and retries only the failed recipient',async()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync('worker/migrations/atoryn_news_delivery_v1.sql','utf8'));
 const db={prepare:(q)=>({bind:(...args)=>({first:async()=>sql.prepare(q).get(...args),run:async()=>sql.prepare(q).run(...args)})})};
 sql.exec(readFileSync('worker/migrations/atoryn_news_archive_v1.sql','utf8'));
 const reader={prepare:(q)=>({bind:(...args)=>({all:async()=>({results:sql.prepare(q).all(...args)})})})};
 await archiveNews(db,[item(['Reuters']),item(['Reuters'])],now);
 expect(await dailyRisks(reader,now)).toHaveLength(1);
 expect(await dailyRisks(reader,now+86400001)).toHaveLength(0);
 const ok=vi.fn(async()=>true);
 await Promise.all([deliver(db,'event','channel',ok),deliver(db,'event','channel',ok)]);
 expect(ok).toHaveBeenCalledTimes(1);
 expect(await deliver(db,'event','dm',async()=>false)).toBe('failed');
 sql.exec('UPDATE news_delivery_v1 SET updated_ms=0');
 expect(await deliver(db,'event','dm',ok)).toBe('sent');
 expect(await deliver(db,'event','channel',ok)).toBe('skipped');
 expect(ok).toHaveBeenCalledTimes(2);
 sql.close();
});

it('blocks commentary and denials even when the old summary and score suggest an attack',()=>{
 const original=item(['Reuters']);
 for(const title of ['US denies airstrikes on Iran','Tin đồn Mỹ tấn công Iran','Tổng thống họp báo về chiến dịch quân sự nhằm vào Iran']){
   expect(eligibleNews([{...original,title}],now)).toEqual([]);
   expect(convertThunderFeedBriefToCatalysts({events:[{...original,title,url:original.link,score:99,detectedAt:original.pubDate,summary:'US strikes Iran'}]})).toEqual([]);
 }
 expect(newsDeliveryKey(original)).toEqual(newsDeliveryKey({...original,id:'copy',link:'https://example.org',title:original.title.toUpperCase().normalize('NFD')}));
 expect(newsDeliveryKey(original)).not.toEqual(newsDeliveryKey({...original,title:'Iran đáp trả'}));
});

it('keeps a verified correction across replay, ignoring an older correction',async()=>{
 const sql=new DatabaseSync(':memory:');
 try {
   sql.exec(readFileSync('worker/migrations/atoryn_news_archive_v1.sql','utf8'));
   const db={prepare:q=>({bind:(...p)=>({run:async()=>sql.prepare(q).run(...p),all:async()=>({results:sql.prepare(q).all(...p)})})})};
   const original=item(['Reuters']);
   await archiveNews(db,[original],now);
   const correction={...original,title:'Đính chính: Mỹ không tấn công Iran'};
   expect(await activeNews(db,[{...correction,timeMs:now-1000},original])).toEqual([original]);
   expect(await activeNews(db,[correction,original])).toEqual([]);
   await archiveNews(db,[original],now);
   expect(await activeNews(db,[original])).toEqual([]);
   expect(await dailyRisks(db,now)).toEqual([]);
 } finally {sql.close()}
});
