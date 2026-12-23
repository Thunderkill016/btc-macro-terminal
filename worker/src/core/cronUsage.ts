/// <reference path="./asyncHooks.d.ts" />
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Env } from './types';

function empty(cron: string) {
  return {
    cron, started_at: new Date().toISOString(), rows_read: 0, rows_written: 0,
    d1_calls: 0, without_meta: 0, fetch_calls: 0, binding_calls: 0, cache_calls: 0,
    failed: false, fetch_instrumented: false,
  };
}
type Usage = ReturnType<typeof empty>;
const scope = new AsyncLocalStorage<Usage>();
export function countCacheCall() {
  const usage = scope.getStore();
  if (usage) usage.cache_calls++;
}
export function meterFetch(native: typeof fetch): typeof fetch {
  return (input, init) => {
    const usage = scope.getStore();
    if (usage) usage.fetch_calls++;
    return native(input,init);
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
          } catch (e) { u.without_meta++; throw e; }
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
        } catch (e) { u.without_meta++; throw e; }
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
        pending.push(Promise.resolve(p).then(()=>{},()=>{u.failed=true;}));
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
        return Reflect.apply(value,target,args);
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
    u.failed = true;
    throw e;
  } finally {
    while (pending.length) await Promise.all(pending.splice(0));
    const report = {...u, task, finished_at: new Date().toISOString(),
      subrequests_observed: u.fetch_calls + u.binding_calls + u.d1_calls + u.cache_calls };
    // The telemetry write is outside the workload. Its own metadata is logged separately.
    let sink: {rows_read:number; rows_written:number} | null = null;
    try {
      if (env.DB) {
        const r = await env.DB.prepare(
          'INSERT INTO edge_json_cache(cache_key,payload_json,updated_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at'
        ).bind('cron_usage_v1', JSON.stringify(report), Date.now()).run();
        if (r.meta) sink = {rows_read:r.meta.rows_read,rows_written:r.meta.rows_written};
      }
    } catch { /* observability must not prevent existing scheduled work */ }
    console.log(JSON.stringify({event:'cron_usage', ...report, sink}));
  }
  return u;
}
