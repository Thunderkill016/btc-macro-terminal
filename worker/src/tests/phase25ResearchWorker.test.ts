import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveFedNetLiquidity } from '../services/fredMacroService';
import { fetchLiveUsSpotEtfFlows, parseBitboEtfHtml } from '../services/etfFlowsService';

describe('Phase 25 Worker /research upgrades (Fed Net Liq + ETF dailyHistory)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolveFedNetLiquidity matches frontend normalization semantics', () => {
    expect(resolveFedNetLiquidity({ fedNetLiquidity: 5.81 })).toBe(5.81);
    expect(resolveFedNetLiquidity({ fedNetLiquidity: null, walcl: 6.9, tga: 0.8, rrp: 0.25 })).toBe(5.85);
    expect(resolveFedNetLiquidity({ fedNetLiquidity: null, walcl: null, lastKnownGood: 5.75 })).toBe(5.75);
    expect(resolveFedNetLiquidity({ fedNetLiquidity: null, walcl: null })).toBeNull();
  });

  it('parseBitboEtfHtml and fetchLiveUsSpotEtfFlows expose > 20 sorted ascending sessions in dailyHistory', async () => {
    const rowsHtml: string[] = [
      '<tr><th>Date</th><th>IBIT</th><th>FBTC</th><th>Totals</th></tr>',
    ];
    const startTs = Date.UTC(2026, 9, 1); // Oct 1, 2026
    for (let i = 34; i >= 0; i--) {
      const d = new Date(startTs + i * 86400_000).toISOString().slice(0, 10);
      const ibit = i % 3 === 0 ? -45.5 : 120.2;
      const fbtc = 35.0;
      const tot = Number((ibit + fbtc).toFixed(1));
      rowsHtml.push(
        `<tr><td>${d}</td><td>${ibit}</td><td>${fbtc}</td><td>${tot}</td></tr>`
      );
    }
    const html = `<table>${rowsHtml.join('')}</table>`;

    const parsed = parseBitboEtfHtml(html, 70000);
    expect(parsed).toHaveLength(35);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }))
    );

    const payload = await fetchLiveUsSpotEtfFlows(70000);
    expect(payload.source).toBe('bitbo_etf_live');
    expect(payload.recent20Sessions).toHaveLength(20);
    expect(payload.dailyHistory).toHaveLength(35);
    for (let i = 1; i < payload.dailyHistory.length; i++) {
      expect(payload.dailyHistory[i].dateIso > payload.dailyHistory[i - 1].dateIso).toBe(true);
    }
  });
});
