import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import type { PortfolioTransaction } from '../../types';

export interface VietnamAssetInBtcRow {
  id: string;
  labelVi: string;
  labelEn: string;
  priceVnd: number;
  priceUsd: number;
  priceBtc: number;
  priceSats: number;
  provenanceNoteVi: string;
  provenanceNoteEn: string;
}

export interface PortfolioVsVnBenchmarksResult {
  investedUsd: number;
  investedVnd: number;
  currentBtcValueUsd: number;
  currentBtcValueVnd: number;
  btcRoiPct: number;
  simulatedGoldValueVnd: number;
  goldRoiPct: number;
  simulatedBankValueVnd: number;
  bankRoiPct: number;
  alphaVsGoldPct: number;
  alphaVsBankPct: number;
  isSamplePreview: boolean;
}

export function computeVietnamAssetsInBtc(params: {
  liveSpotUsd: number;
  p2pUsdtVnd: number;
  customAssetVnd?: number;
}): VietnamAssetInBtcRow[] {
  const spotUsd = Number.isFinite(params.liveSpotUsd) && params.liveSpotUsd > 1000 ? params.liveSpotUsd : 68000;
  const fx = Number.isFinite(params.p2pUsdtVnd) && params.p2pUsdtVnd > 10000 ? params.p2pUsdtVnd : VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;
  const btcPriceVnd = spotUsd * fx;

  const sjcTaelVnd = VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong * 1_000_000;

  const baseAssets = [
    {
      id: 'sjc_gold',
      labelVi: '1 Lượng Vàng SJC',
      labelEn: '1 Tael SJC Gold (VN)',
      priceVnd: sjcTaelVnd,
      provenanceNoteVi: `${VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong} triệu ₫/lượng`,
      provenanceNoteEn: `${VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong}M VND/tael`,
    },
    {
      id: 'vn_index_basket',
      labelVi: 'Rổ Chứng Khoán VN-Index (100tr ₫)',
      labelEn: 'VN-Index Stock Basket (100M VND)',
      priceVnd: 100_000_000,
      provenanceNoteVi: 'Đơn vị danh mục chuẩn 100 triệu ₫',
      provenanceNoteEn: 'Standard 100M VND equity unit',
    },
    {
      id: 'hcm_apt_sqm',
      labelVi: '1 m² Căn Hộ Trung Tâm TP.HCM',
      labelEn: '1 sqm Central HCMC Condo',
      priceVnd: 85_000_000,
      provenanceNoteVi: 'Tham chiếu 85 triệu ₫/m²',
      provenanceNoteEn: '85M VND/sqm benchmark',
    },
    {
      id: 'hanoi_apt_sqm',
      labelVi: '1 m² Căn Hộ Trung Tâm Hà Nội',
      labelEn: '1 sqm Central Hanoi Condo',
      priceVnd: 75_000_000,
      provenanceNoteVi: 'Tham chiếu 75 triệu ₫/m²',
      provenanceNoteEn: '75M VND/sqm benchmark',
    },
  ];

  if (params.customAssetVnd && Number.isFinite(params.customAssetVnd) && params.customAssetVnd > 0) {
    baseAssets.push({
      id: 'custom_vn_asset',
      labelVi: 'Tài Sản Quy Đổi Tùy Chỉnh',
      labelEn: 'Custom VND Asset',
      priceVnd: params.customAssetVnd,
      provenanceNoteVi: 'Giá trị nhập tay (VND)',
      provenanceNoteEn: 'Custom user VND input',
    });
  }

  return baseAssets.map((a) => {
    const priceUsd = Number((a.priceVnd / fx).toFixed(2));
    const priceBtc = Number((a.priceVnd / Math.max(1, btcPriceVnd)).toFixed(6));
    const priceSats = Math.round(priceBtc * 100_000_000);
    return {
      ...a,
      priceUsd,
      priceBtc,
      priceSats,
    };
  });
}

export function compareUserPortfolioVsVnBenchmarks(params: {
  transactions: PortfolioTransaction[];
  liveSpotUsd: number;
  p2pUsdtVnd: number;
  nowMs?: number;
}): PortfolioVsVnBenchmarksResult {
  const spot = Number.isFinite(params.liveSpotUsd) && params.liveSpotUsd > 1000 ? params.liveSpotUsd : 68000;
  const fx = Number.isFinite(params.p2pUsdtVnd) && params.p2pUsdtVnd > 10000 ? params.p2pUsdtVnd : VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;
  const now = params.nowMs ?? Date.now();
  const buys = (params.transactions || []).filter((t) => t.type !== 'SELL' && t.amountBtc > 0 && t.priceUsd > 0);
  const sells = (params.transactions || []).filter((t) => t.type === 'SELL' && t.amountBtc > 0);

  const isSamplePreview = buys.length === 0;
  const effectiveBuys: PortfolioTransaction[] = isSamplePreview
    ? [
        {
          id: 'sample-1',
          date: '2024-06-01',
          type: 'BUY',
          amountBtc: 0.05,
          priceUsd: 67000,
          feeUsd: 0,
          storageLocation: 'cold_wallet',
        },
        {
          id: 'sample-2',
          date: '2025-04-01',
          type: 'BUY',
          amountBtc: 0.05,
          priceUsd: 78000,
          feeUsd: 0,
          storageLocation: 'cold_wallet',
        },
      ]
    : buys;

  let investedUsd = 0;
  let heldBtc = 0;
  let goldVndTotal = 0;
  let bankVndTotal = 0;

  for (const tx of effectiveBuys) {
    const usd = tx.amountBtc * tx.priceUsd + (tx.feeUsd || 0);
    const vnd = usd * fx;
    investedUsd += usd;
    heldBtc += tx.amountBtc;
    const parsedTs = Date.parse(tx.date);
    const yearsHeld = Number.isFinite(parsedTs) && parsedTs > 0 && parsedTs < now
      ? Math.min(12, Math.max(0.05, (now - parsedTs) / (365.25 * 86400_000)))
      : 1.0;

    goldVndTotal +=
      vnd *
      Math.pow(1 + VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldAnnualCagr, yearsHeld) *
      (1 - VIETNAM_FINANCIAL_BENCHMARKS.sjcPhysicalSpreadRate);
    bankVndTotal +=
      vnd * Math.pow(1 + VIETNAM_FINANCIAL_BENCHMARKS.vndBankSavingsAnnualRateDefault, yearsHeld);
  }

  if (!isSamplePreview) {
    for (const stx of sells) {
      heldBtc = Math.max(0, heldBtc - stx.amountBtc);
    }
  }

  const investedVnd = Math.round(investedUsd * fx);
  const currentBtcValueUsd = Number((heldBtc * spot).toFixed(2));
  const currentBtcValueVnd = Math.round(currentBtcValueUsd * fx);
  const btcRoiPct = investedUsd > 0 ? Number((((currentBtcValueUsd - investedUsd) / investedUsd) * 100).toFixed(1)) : 0;
  const goldRoiPct = investedVnd > 0 ? Number((((goldVndTotal - investedVnd) / investedVnd) * 100).toFixed(1)) : 0;
  const bankRoiPct = investedVnd > 0 ? Number((((bankVndTotal - investedVnd) / investedVnd) * 100).toFixed(1)) : 0;

  return {
    investedUsd: Number(investedUsd.toFixed(2)),
    investedVnd,
    currentBtcValueUsd,
    currentBtcValueVnd,
    btcRoiPct,
    simulatedGoldValueVnd: Math.round(goldVndTotal),
    goldRoiPct,
    simulatedBankValueVnd: Math.round(bankVndTotal),
    bankRoiPct,
    alphaVsGoldPct: Number((btcRoiPct - goldRoiPct).toFixed(1)),
    alphaVsBankPct: Number((btcRoiPct - bankRoiPct).toFixed(1)),
    isSamplePreview,
  };
}

export function parsePortfolioCsvImport(csvText: string): Array<Omit<PortfolioTransaction, 'id'>> {
  const lines = (csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const imported: Array<Omit<PortfolioTransaction, 'id'>> = [];

  for (const line of lines) {
    if (line.toLowerCase().startsWith('date,')) continue;
    const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 4) continue;
    const [rawDate, rawType, rawBtc, rawPrice, rawStorage, rawNotes] = cols;
    const amountBtc = Number(rawBtc);
    const priceUsd = Number(rawPrice);
    if (!Number.isFinite(amountBtc) || amountBtc <= 0 || !Number.isFinite(priceUsd) || priceUsd <= 0) {
      continue;
    }
    const type: 'BUY' | 'SELL' = rawType.toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
    const validDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const storageLocation: PortfolioTransaction['storageLocation'] =
      rawStorage === 'binance_spot' || rawStorage === 'binance_earn' ? rawStorage : 'cold_wallet';
    imported.push({
      date: validDate,
      type,
      amountBtc,
      priceUsd,
      feeUsd: 0,
      storageLocation,
      notes: rawNotes || 'CSV Import',
    });
  }
  return imported;
}

export function buildPortfolioUtf8Csv(
  transactions: PortfolioTransaction[],
  liveSpotUsd: number,
  p2pUsdtVnd: number
): string {
  const header = 'date,type,amountBtc,priceUsd,feeUsd,totalUsd,currentVndValue,storageLocation,notes\n';
  const rows = transactions.map((tx) => {
    const totalUsd = Number((tx.amountBtc * tx.priceUsd + (tx.feeUsd || 0)).toFixed(2));
    const valVnd = Math.round(tx.amountBtc * liveSpotUsd * p2pUsdtVnd);
    const safeNotes = (tx.notes || '').replace(/"/g, '""');
    return `${tx.date},${tx.type},${tx.amountBtc},${tx.priceUsd},${tx.feeUsd || 0},${totalUsd},${valVnd},${tx.storageLocation || 'cold_wallet'},"${safeNotes}"`;
  });
  return '\uFEFF' + header + rows.join('\n');
}
