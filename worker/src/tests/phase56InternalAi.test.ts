import { describe, expect, it, vi } from 'vitest';
import worker from '../index';

function makeCtx(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
}

function makeTrappedDb(): { db: D1Database; calls: number } {
  const state = { calls: 0 };
  const db = {
    prepare() {
      state.calls++;
      throw new Error('Unexpected D1 access on internal AI route');
    },
    batch() {
      state.calls++;
      throw new Error('Unexpected D1 batch on internal AI route');
    },
  } as unknown as D1Database;
  return {
    db,
    get calls() {
      return state.calls;
    },
  };
}

describe('Phase 56: internal Workers AI route for atoryn-audit', () => {
  it('blocks public hostnames, cf-connecting-ip, and invalid headers with 403', async () => {
    const trapped = makeTrappedDb();
    const env = { DB: trapped.db, AI: { run: vi.fn() } } as any;
    const body = JSON.stringify({ system: 'sys', user: 'usr' });

    const cases = [
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/internal/atoryn-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Atoryn-Internal': 'atoryn-audit' },
        body,
      }),
      new Request('https://edge.internal/api/internal/atoryn-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Atoryn-Internal': 'atoryn-audit',
          'cf-connecting-ip': '1.2.3.4',
        },
        body,
      }),
      new Request('https://edge.internal/api/internal/atoryn-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Atoryn-Internal': 'wrong' },
        body,
      }),
    ];

    for (const req of cases) {
      const res = await worker.fetch(req, env, makeCtx());
      expect(res.status).toBe(403);
    }
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(trapped.calls).toBe(0);
  });

  it('invokes llama-3.1-8b-instruct-fast with 0 D1 calls on valid service-binding request', async () => {
    const trapped = makeTrappedDb();
    const run = vi.fn(async () => ({ response: '1) Tin hieu ung ho\n2) Phan bien\n3) Rui ro\n4) Ket luan: CHO' }));
    const env = { DB: trapped.db, AI: { run } } as any;

    const req = new Request('https://edge.internal/api/internal/atoryn-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Atoryn-Internal': 'atoryn-audit' },
      body: JSON.stringify({ system: 'You are a risk officer.', user: 'Check this BTC setup.', maxTokens: 1500 }),
    });

    const res = await worker.fetch(req, env, makeCtx());
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; reply: string; model: string };
    expect(data.ok).toBe(true);
    expect(data.model).toBe('@cf/meta/llama-3.1-8b-instruct-fast');
    expect(data.reply).toContain('CHO');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      '@cf/meta/llama-3.1-8b-instruct-fast',
      expect.objectContaining({
        max_tokens: 900,
        temperature: 0.2,
      })
    );
    expect(trapped.calls).toBe(0);
  });

  it('returns 400 on invalid payload and 503 when env.AI is missing', async () => {
    const trapped = makeTrappedDb();
    const envWithAi = { DB: trapped.db, AI: { run: vi.fn() } } as any;
    const badReq = new Request('https://edge.internal/api/internal/atoryn-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Atoryn-Internal': 'atoryn-audit' },
      body: JSON.stringify({ system: '', user: 'hi' }),
    });
    expect((await worker.fetch(badReq, envWithAi, makeCtx())).status).toBe(400);

    const envNoAi = { DB: trapped.db } as any;
    const okReq = new Request('https://edge.internal/api/internal/atoryn-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Atoryn-Internal': 'atoryn-audit' },
      body: JSON.stringify({ system: 'sys', user: 'hi' }),
    });
    expect((await worker.fetch(okReq, envNoAi, makeCtx())).status).toBe(503);
    expect(trapped.calls).toBe(0);
  });
});
