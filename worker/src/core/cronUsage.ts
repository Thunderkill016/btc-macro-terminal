/// <reference path="./asyncHooks.d.ts" />
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Env } from './types';

function empty(cron: string) {
  return {
    cron, started_at: new Date().toISOString(), rows_read: 0, rows_written: 0,
    d1_calls: 0, without_meta: 0, fetch_calls: 0, binding_calls: 0, cache_calls: 0,
    failed: false, errors: [] as string[], fetch_instrumented: false,
  };
}
type Usage = ReturnType<typeof empty>;
function note(u: Usage, source: string, error: unknown) {
  const e = error as {code?:unknown;status?:unknown;message?:unknown};
  const raw = [e?.code, e?.status, e?.message, typeof error === 'string' ? error : ''].join(' ');
  const code = raw.match(/\b(?:SQLITE_(?:FULL|BUSY|CONSTRAINT|ERROR|IOERR|TOOBIG)|D1_(?:ERROR|EXEC_ERROR|TYPE_ERROR)|NEWS_TELEGRAM_TOKEN_MISSING|AI_ERROR|ETIMEDOUT|ECONNRESET|429|503|502|504|401|403|410|500|1102|10000|3040|3036|5028)\b/i)?.[0]
    ?? (/recent flash snapshot/i.test(raw) ? 'STALE_FLASH'
      : /news delivery incomplete/i.test(raw) ? 'NEWS_INCOMPLETE'
      : /matching UTC flash/i.test(raw) ? 'DAILY_GATE'
      : /timeout|timed out/i.test(raw) ? 'TIMEOUT' : 'UNKNOWN');
  const key = source + '/' + code.toUpperCase() + (/quota|daily limit|rate limit|exceeded/i.test(raw) ? '/LIMIT' : '');
  if ((u.errors.length < 6 || source === "job" || source === "waitUntil") && !u.errors.includes(key)) u.errors.push(key);
}
const scope = new AsyncLocalStorage<Usage>();
export function noteCronError(source:"delivery"|"macro_alert",error:unknown) {
  const usage=scope.getStore();
  if (usage) note(usage,source,error);
}
export function countCacheCall() {
  const usage = scope.getStore();
  if (usage) usage.cache_calls++;
}
export function meterFetch(native: typeof fetch): typeof fetch {
  return (input, init) => {
    const usage = scope.getStore();
    if (usage) usage.fetch_calls++;
    return native(input,init).then(r=>{
      if (usage && r.status >= 400) note(usage,'HTTP',r);
      return r;
    },e=>{ if (usage) note(usage,'HTTP',e); throw e; });
  };
}
// Install once per Workers isolate. Never swap fetch per request or access request bodies.
let installed = false;
if (typeof WebSocketPair !== 'undefined') {
  try {
    installed = Reflect.set(globalThis, 'fetch', meterFetch(globalThis.fetch.bind(globalThis)));
  } catch { /* report partial measurements on runtimes with immutable fetch */ }
}

function measuredDb(db: D1Database, u: Usage): D1Database {
  const originals = new WeakMap<D1PreparedStatement,D1PreparedStatement>();
  const record = (result: D1Result) => {
    const m = result?.meta;
    if (Number.isFinite(m?.rows_read) && Number.isFinite(m?.rows_written)) {
      u.rows_read += m.rows_read;
      u.rows_written += m.rows_written;
    } else u.without_meta++;
  };
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target,key) {
        if (key === 'bind') return (...args: unknown[]) => wrap(target.bind(...args));
        if (key === 'first' || key === 'all' || key === 'run') return async (column?: string) => {
          u.d1_calls++;
          try {
            // first() discards D1 metadata. Use one all() on the same bound query.
            const result = key === 'run' ? await target.run() : await target.all();
            record(result);
            if (key !== 'first') return result;
            const row = result.results[0] as Record<string,unknown> | undefined;
            if (!row) return null;
            if (column !== undefined && !(column in row)) throw Error('Unknown D1 column');
            return column === undefined ? row : row[column];
          } catch (e) { u.without_meta++; note(u,'D1',e); throw e; }
        };
        if (key === 'raw') return (options: {columnNames:true}) => {
          u.d1_calls++; u.without_meta++; return target.raw(options);
        };
        return Reflect.get(target,key,target);
      },
    });
    originals.set(proxy,stmt);
    return proxy;
  };
  return new Proxy(db,{
    get(target,key) {
      if (key === 'prepare') return (sql:string) => wrap(target.prepare(sql));
      if (key === 'batch') return async (statements:D1PreparedStatement[]) => {
        u.d1_calls++;
        try {
          const out = await target.batch(statements.map(stmt => originals.get(stmt) ?? stmt));
          out.forEach(record);
          return out;
        } catch (e) { u.without_meta++; note(u,'D1',e); throw e; }
      };
      const value = Reflect.get(target,key,target);
      if (key === 'exec') return (sql:string) => { u.d1_calls++; u.without_meta++; return target.exec(sql); };
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export async function measureCron(cron: string, env: Env, ctx: ExecutionContext,
  job: (bindings: Env, context: ExecutionContext) => Promise<void>, task?:string) {
  const u = empty(cron);
  u.fetch_instrumented = installed;
  const pending: Promise<void>[] = [];
  const context = new Proxy(ctx,{
    get(target,key) {
      if (key === 'waitUntil') return (p: Promise<unknown>) => {
        pending.push(Promise.resolve(p).then(()=>{},e=>{u.failed=true; note(u,'waitUntil',e);}));
        target.waitUntil(p);
      };
      const val = Reflect.get(target,key,target);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  function countBinding<T extends object>(binding:T, method:string) {
    return new Proxy(binding,{get(target,key) {
      const value = Reflect.get(target,key,target);
      if (key === method && typeof value === 'function') return (...args:unknown[]) => {
        u.binding_calls++;
        return Promise.resolve(Reflect.apply(value,target,args)).catch(e=>{
          note(u,method === 'run' ? 'AI' : 'feed',e); throw e;
        });
      };
      return typeof value === 'function' ? value.bind(target) : value;
    }});
  }
  const bindings: Env = {...env, DB: env.DB && measuredDb(env.DB,u),
    THUNDERFEED: env.THUNDERFEED && countBinding(env.THUNDERFEED,'fetch'),
    AI: env.AI && countBinding(env.AI,'run')};
  try {
    await scope.run(u,()=>job(bindings,context));
  } catch(e) {
    u.failed = true; note(u,'job',e);
    throw e;
  } finally {
    while (pending.length) await Promise.all(pending.splice(0));
    const report = {...u, task, finished_at: new Date().toISOString(),
      subrequests_observed: u.fetch_calls + u.binding_calls + u.d1_calls + u.cache_calls };
    // The telemetry write is outside the workload. Its own metadata is logged separately.
    let sink: {rows_read:number; rows_written:number} | null = null;
    try {
      const hasError = u.failed || u.errors.some(x=>!x.startsWith('HTTP/') || x.includes('429'));
      const isHourlyHeartbeat = new Date(Date.parse(u.started_at)).getUTCMinutes() === 0;
      if (env.DB && (hasError || isHourlyHeartbeat)) {
        const save = (key:string) => env.DB!.prepare(
          'INSERT INTO edge_json_cache(cache_key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at'
        ).bind(key, JSON.stringify(report), Date.now()).run();
        // Single rolling key per task on errors (no unbounded :slot ring) + hourly heartbeat.
        if (hasError) {
          await save('cron_usage_v1:error:' + (task || 'unknown'));
        }
        const r = await save('cron_usage_v1');
        if (r.meta) sink = {rows_read:r.meta.rows_read,rows_written:r.meta.rows_written};
      }
    } catch { /* observability must not prevent existing scheduled work */ }
    console.log(JSON.stringify({event:'cron_usage', ...report, sink}));
  }
  return u;
}
