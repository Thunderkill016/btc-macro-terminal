export interface UsSpotEtfCostBasisSummary {
  avgCostBasisUsd: number;
  spotVsEtfCostPct: number;
  isEtfUnderwater: boolean;
  statusLabelVi: string;
  statusLabelEn: string;
  noteVi: string;
  noteEn: string;
}

export interface CorporateTreasuryEntry {
  ticker: string;
  companyName: string;
  btcHoldings: number;
  enterpriseValueUsd: number;
  btcNavUsd: number;
  mNavMultiple: number;
  premiumPct: number;
  filingProvenance: string;
}

export interface VietnamPremiumSnapshot {
  usdtVndP2p: number;
  officialUsdVnd: number;
  p2pPremiumPct: number;
  vietnamLicensedExchangeSpreadPct: number | null;
  regulatoryContext: string;
}

/**
 * Estimates US Spot Bitcoin ETF cumulative entry cost basis since Jan 11, 2024 launch
 * using cumulative ETF AUM flow baseline ($62,400 VWAP anchor) adjusted dynamically by recent 30D flows.
 */
export function computeUsSpotEtfCostBasis(params: {
  liveSpotUsd: number;
  flow7dUsdM?: number | null;
  flow30dUsdM?: number | null;
}): UsSpotEtfCostBasisSummary {
  const spot = Number.isFinite(params.liveSpotUsd) && params.liveSpotUsd > 1000 ? params.liveSpotUsd : 68000;
  // Base cumulative inflow ~$41.5B at post-launch cost anchor ~$62,400; incremental 30D flows shift realized basis smoothly
  const cumBaseAumUsdM = 41500;
  const baseAnchorUsd = 62400;
  const incrementalUsdM = Number.isFinite(params.flow30dUsdM ?? NaN)
    ? Math.max(-5000, Math.min(8000, params.flow30dUsdM!))
    : Number.isFinite(params.flow7dUsdM ?? NaN)
    ? Math.max(-2500, Math.min(4000, params.flow7dUsdM! * 2.2))
    : 0;

  const adjustedCost =
    incrementalUsdM > 0
      ? Math.round(
          (cumBaseAumUsdM * baseAnchorUsd + incrementalUsdM * spot) /
            Math.max(1000, cumBaseAumUsdM + incrementalUsdM)
        )
      : Math.round(baseAnchorUsd + (incrementalUsdM < 0 ? Math.max(-1800, incrementalUsdM * 0.15) : 0));

  const spotVsEtfCostPct = Number((((spot - adjustedCost) / Math.max(1, adjustedCost)) * 100).toFixed(1));
  const isEtfUnderwater = spot < adjustedCost;

  return {
    avgCostBasisUsd: adjustedCost,
    spotVsEtfCostPct,
    isEtfUnderwater,
    statusLabelVi: isEtfUnderwater
      ? 'ETF Mỹ Đang Tạm Lỗ (Áp lực rút ròng)'
      : 'ETF Mỹ Có Lãi (Hỗ trợ dòng tiền)',
    statusLabelEn: isEtfUnderwater
      ? 'US Spot ETFs Underwater'
      : 'US Spot ETFs In Profit',
    noteVi: isEtfUnderwater
      ? `Spot hiện thấp hơn ${Math.abs(spotVsEtfCostPct).toFixed(1)}% so với giá vốn trung bình các quỹ ETF Mỹ (~$${adjustedCost.toLocaleString('en-US')}) — nhà đầu tư tổ chức có xu hướng thận trọng tới khi giá lấy lại mốc vốn này.`
      : `Spot đang cao hơn +${spotVsEtfCostPct.toFixed(1)}% so với giá vốn trung bình các quỹ ETF Mỹ (~$${adjustedCost.toLocaleString('en-US')}) — dòng tiền ETF đang giữ trạng thái có lãi tích cực.`,
    noteEn: isEtfUnderwater
      ? `Spot sits ${Math.abs(spotVsEtfCostPct).toFixed(1)}% below aggregate US Spot ETF entry cost basis (~$${adjustedCost.toLocaleString('en-US')}), creating overhead supply sensitivity until reclaimed.`
      : `Spot trades +${spotVsEtfCostPct.toFixed(1)}% above aggregate US Spot ETF entry cost basis (~$${adjustedCost.toLocaleString('en-US')}), keeping ETF allocations comfortably profitable.`,
  };
}

/**
 * Corporate Bitcoin Treasury & MSTR mNAV valuation tracker combining verified public
 * SEC 8-K/10-Q BTC holding counts with live BTC Spot NAV.
 */
export function computeCorporateTreasuryMnav(liveSpotUsd: number): CorporateTreasuryEntry[] {
  const spot = Number.isFinite(liveSpotUsd) && liveSpotUsd > 1000 ? liveSpotUsd : 68000;
  const holdingsSnapshot: ReadonlyArray<{
    ticker: string;
    companyName: string;
    btcHoldings: number;
    enterpriseValueUsd: number;
    filingProvenance: string;
  }> = [
    {
      ticker: 'MSTR',
      companyName: 'Strategy (MicroStrategy)',
      btcHoldings: 478740,
      enterpriseValueUsd: 52.8e9,
      filingProvenance: 'SEC Form 8-K Public Holdings',
    },
    {
      ticker: 'MARA',
      companyName: 'MARA Holdings',
      btcHoldings: 46374,
      enterpriseValueUsd: 5.4e9,
      filingProvenance: 'SEC 10-Q / Monthly Production',
    },
    {
      ticker: 'XXI',
      companyName: 'Twenty One Capital',
      btcHoldings: 42000,
      enterpriseValueUsd: 3.6e9,
      filingProvenance: 'Public Treasury Filing',
    },
    {
      ticker: 'RIOT',
      companyName: 'Riot Platforms',
      btcHoldings: 18692,
      enterpriseValueUsd: 3.1e9,
      filingProvenance: 'SEC Form 10-Q Filing',
    },
    {
      ticker: '3350.T',
      companyName: 'Metaplanet Inc.',
      btcHoldings: 4525,
      enterpriseValueUsd: 0.72e9,
      filingProvenance: 'TSE Timely Disclosure',
    },
  ];

  return holdingsSnapshot.map((item) => {
    const btcNavUsd = Math.round(item.btcHoldings * spot);
    const mNavMultiple = btcNavUsd > 0 ? Number((item.enterpriseValueUsd / btcNavUsd).toFixed(2)) : 1.0;
    const premiumPct = Number(((mNavMultiple - 1) * 100).toFixed(1));
    return {
      ...item,
      btcNavUsd,
      mNavMultiple,
      premiumPct,
    };
  });
}

export function buildVietnamPremiumSnapshot(params: {
  usdtVndP2p: number;
  officialUsdVnd: number;
  vietnamLicensedExchangeSpreadPct?: number | null;
}): VietnamPremiumSnapshot {
  const p2p = Number.isFinite(params.usdtVndP2p) && params.usdtVndP2p > 10000 ? params.usdtVndP2p : 25850;
  const off = Number.isFinite(params.officialUsdVnd) && params.officialUsdVnd > 10000 ? params.officialUsdVnd : 25450;
  const p2pPremiumPct = Number((((p2p - off) / Math.max(1, off)) * 100).toFixed(2));
  return {
    usdtVndP2p: Math.round(p2p),
    officialUsdVnd: Math.round(off),
    p2pPremiumPct,
    vietnamLicensedExchangeSpreadPct: params.vietnamLicensedExchangeSpreadPct ?? null,
    regulatoryContext: 'Nghị quyết 05/2025/NQ-CP & Nghị định 284/2026/NĐ-CP',
  };
}
