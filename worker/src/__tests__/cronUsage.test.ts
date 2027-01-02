import { describe, expect, it, vi } from 'vitest';
import { measureCron, meterFetch, countCacheCall } from '../core/cronUsage';

const context = {waitUntil:()=>{}} as any;
const result = {results:[{amount:9}],meta:{rows_read:4,rows_written:2}};
function fixture() {
  const reports:string[]=[];
  const DB = {
    prepare(sql:string) {
      return {
        bind(...args:any[]) { if (args[0]==='cron_usage_v1') reports.push(args[1]); return this; },
        all:async()=>sql==='partial' ? {results:[]} : result,
        run:async()=>result,
      };
    },
    batch:async(stmts:any[])=>Promise.all(stmts.map(s=>s.all())),
  };
  return {reports,env:{DB,THUNDERFEED:{fetch:async()=>({})}} as any};
}

describe('scheduled workload measurement',()=>{
  it('records returned rows for first/run/batch, including waitUntil, excluding its own write',async()=>{
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2027-01-02T10:00:00.000Z'));
      const {env,reports}=fixture();
      const fetchMock=meterFetch(vi.fn(async()=>new Response('ok')) as any);
      const execute=()=>measureCron('*/5 * * * *',env,context,async(e,c)=>{
        const db=e.DB!;
        expect(await db.prepare('one').bind('x').first('amount')).toBe(9);
        await db.prepare('write').run();
        await db.batch([db.prepare('two'),db.prepare('three')]);
        await e.THUNDERFEED!.fetch('https://test.invalid/');
        countCacheCall();
        c.waitUntil(Promise.resolve().then(async()=>{await fetchMock('https://test.invalid'); await db.prepare('late').all();}));
      });
      await Promise.all([execute(),execute(),fetchMock('https://test.invalid')]);
      expect(reports).toHaveLength(2);
      for (const report of reports) expect(JSON.parse(report)).toMatchObject({
        rows_read:20,rows_written:10,d1_calls:4,fetch_calls:1,binding_calls:1,cache_calls:1,
        without_meta:0,subrequests_observed:7,failed:false,
      });
    } finally {
      vi.useRealTimers();
    }
  });
  it('exposes missing metadata and keeps a failed cron failed',async()=>{
    const {env,reports}=fixture();
    await expect(measureCron('daily',env,context,async(e)=>{
      expect(await e.DB!.prepare('partial').first()).toBeNull();
      throw Error('cron failure');
    })).rejects.toThrow('cron failure');
    expect(JSON.parse(reports[0])).toMatchObject({failed:true,without_meta:1,d1_calls:1});
  });
});

it('retains a sanitized failure across a successful tick without a retry', async()=>{
  vi.useFakeTimers();
  try {
    const saved = new Map<string,string>();
    const env = {DB:{prepare:()=>({bind:(key:string,value:string)=>({run:async()=>{
      saved.set(key,value); return result;
    }})})}} as any;
    const job=vi.fn(async()=>{throw Error('D1_ERROR: quota exceeded SELECT secret FROM users?token=abc');});
    vi.setSystemTime(new Date('2027-01-02T10:15:00.000Z'));
    await expect(measureCron('maintenance',env,context,job,'news')).rejects.toThrow();
    // Healthy hourly heartbeat clears cron_usage_v1 while retaining the rolling error key
    vi.setSystemTime(new Date('2027-01-02T11:00:00.000Z'));
    await measureCron('maintenance',env,context,async()=>{},'news');
    expect(job).toHaveBeenCalledTimes(1);
    expect(JSON.parse(saved.get('cron_usage_v1')!).failed).toBe(false);
    const errorReport = saved.get('cron_usage_v1:error:news')!;
    expect(errorReport).toContain('job/D1_ERROR/LIMIT');
    expect(errorReport).not.toMatch(/secret|SELECT|token|abc/);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the news configuration failure visible without recording private text', async()=>{
  const saved = new Map<string,string>();
  const env = {DB:{prepare:()=>({bind:(key:string,value:string)=>({run:async()=>{
    saved.set(key,value); return result;
  }})})}} as any;
  const job = async()=>{throw Error('NEWS_TELEGRAM_TOKEN_MISSING private context');};
  await expect(measureCron('maintenance',env,context,job,'news')).rejects.toThrow();
  const report = saved.get('cron_usage_v1')!;
  expect(JSON.parse(report)).toMatchObject({failed:true, errors:['job/NEWS_TELEGRAM_TOKEN_MISSING']});
  expect(report).not.toContain('private context');
});
