import { describe, expect, it } from 'vitest';
import {
  buildPortfolioUtf8Csv,
  compareUserPortfolioVsVnBenchmarks,
  computeVietnamAssetsInBtc,
  parsePortfolioCsvImport,
} from '../domain/quant/vietnamWealthMetrics';

describe('Phase 22: Master Spec v6.1 Week 5-6 Retention, Vietnam Wealth, CSV UTF-8 & Launch', () => {
  it('prices SJC Gold, VN-Index basket, HCMC/Hanoi real estate & custom VND asset in BTC/Sats', () => {
    const rows = computeVietnamAssetsInBtc({
      liveSpotUsd: 44000,
      p2pUsdtVnd: 26500,
      customAssetVnd: 1_166_000_000, // exactly 1.0 BTC at 44k * 26.5k
    });

    expect(rows.map((r) => r.id)).toEqual([
      'sjc_gold',
      'vn_index_basket',
      'hcm_apt_sqm',
      'hanoi_apt_sqm',
      'custom_vn_asset',
    ]);

    const sjc = rows[0];
    expect(sjc.priceVnd).toBe(137_500_000);
    expect(sjc.priceBtc).toBeCloseTo(137_500_000 / (44000 * 26500), 5);
    expect(sjc.priceSats).toBeGreaterThan(10_000_000);

    const custom = rows[4];
    expect(custom.priceBtc).toBeCloseTo(1.0, 5);
  });

  it('compares user BTC buy cashflows accurately vs SJC Gold & VND savings benchmarks', () => {
    const res = compareUserPortfolioVsVnBenchmarks({
      transactions: [
        {
          id: 'tx-1',
          date: '2024-01-01',
          type: 'BUY',
          amountBtc: 0.1,
          priceUsd: 42000,
          feeUsd: 0,
          storageLocation: 'cold_wallet',
        },
      ],
      liveSpotUsd: 84000,
      p2pUsdtVnd: 26000,
      nowMs: Date.UTC(2026, 0, 1),
    });

    expect(res.isSamplePreview).toBe(false);
    expect(res.btcRoiPct).toBeCloseTo(100, 1);
    expect(res.goldRoiPct).toBeGreaterThan(15);
    expect(res.bankRoiPct).toBeCloseTo(12.4, 0);
    expect(res.alphaVsGoldPct).toBeGreaterThan(60);
    expect(res.alphaVsBankPct).toBeGreaterThan(80);
  });

  it('round-trips UTF-8 BOM CSV with Vietnamese diacritics cleanly', () => {
    const imported = parsePortfolioCsvImport(
      'date,type,amountBtc,priceUsd,storageLocation,notes\n2026-12-01,BUY,0.025,44000,cold_wallet,"Tích sản đáy"'
    );
    expect(imported).toHaveLength(1);
    expect(imported[0].amountBtc).toBe(0.025);
    expect(imported[0].notes).toBe('Tích sản đáy');

    const exported = buildPortfolioUtf8Csv(
      [{ id: '1', ...imported[0] }],
      44000,
      26500
    );
    expect(exported.startsWith('\uFEFF')).toBe(true);
    expect(exported).toContain('Tích sản đáy');
  });
});
