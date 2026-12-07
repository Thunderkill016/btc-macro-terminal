import { useTerminalStore } from '../../store/useTerminalStore';
import { calculatePowerLawFairValue, getDaysSinceGenesis } from '../../domain/quant/sharedCoreMath';
import {
  calculateInstitutionalCommandDesk,
  computeInstitutionalStrategyTearsheet,
} from '../../domain/quant/institutionalQuantEngine';
import { computeSharedAllocation } from '../../domain/quant/v3/sharedAllocationKernel';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import { buildSsotAiSnapshotFromState, type SsotAiSnapshot } from '../../lib/ssotSnapshot';
import { getUpcomingMacroCatalysts } from '../../lib/macroCatalysts';

export function selectUnifiedFromTerminalState(
  state: ReturnType<typeof useTerminalStore.getState>
) {
  return selectUnifiedMetrics({
    ticker: state.ticker,
    realCyclePoints: state.realCyclePoints,
    liveCoinMetrics: state.liveCoinMetrics,
    confluenceResult: state.confluenceResult,
    realFutures: state.realFutures,
    derivatives: state.derivatives,
    macro: state.macro,
    quantMaster: state.quantMaster,
    deribitOptions: state.deribitOptions,
    modernForecastSuite: state.modernForecastSuite,
  });
}

/**
 * Collects a compact, zero-duplication SSOT telemetry snapshot directly from live stores.
 * Strips raw candle arrays so Workers AI token footprint stays fast and inexpensive.
 */
export function collectTerminalTelemetrySnapshot(): Record<string, unknown> {
  const state = useTerminalStore.getState();
  const unified = selectUnifiedFromTerminalState(state);
  const instDesk = calculateInstitutionalCommandDesk(unified.institutionalInput);
  const tearsheetRows = computeInstitutionalStrategyTearsheet();
  const quantRow = tearsheetRows[0];
  const fixedDcaRow = tearsheetRows[1];

  const livePrice = state.ticker?.price && state.ticker.price > 0 ? state.ticker.price : 0;
  const ssotSnapshot = buildSsotAiSnapshotFromState(state);
  const upcomingCatalysts = getUpcomingMacroCatalysts().map((c) => ({
    id: c.id,
    dateIso: c.dateIso,
    titleVi: c.titleVi,
    impact: c.impact,
  }));
  const qm = state.quantMaster;
  const conf = state.confluenceResult;
  const suite = state.modernForecastSuite;
  const fred = state.fredMacro;
  const deribit = state.deribitOptions;
  const ob = state.orderbookDepth;
  const port = state.portfolioSummary;

  const h30 = suite?.monteCarlo?.horizons?.find((h) => h.days === 30);
  const h90 = suite?.monteCarlo?.horizons?.find((h) => h.days === 90);
  const powerLawFairNow = Math.round(calculatePowerLawFairValue(getDaysSinceGenesis(Date.now())));

  // Compute exact V3 SharedAllocationKernel decision (100% parity with Overview Hero Card)
  const etf7dUsdM = state.macro?.etfNetInflow7dUsd ?? null;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && livePrice > 1000
      ? Number(((etf7dUsdM * 1_000_000) / livePrice / (7 * 450)).toFixed(2))
      : null;
  const distBearProb = instDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProb =
    typeof distBearProb === 'number' && Number.isFinite(distBearProb)
      ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
      : 0.25;
  const liveLongMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const liveShortMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_short_magnet?.priceUsd ?? null;
  const liveSkew25dPct =
    state.institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
    deribit?.putCall25DeltaSkewPct ??
    null;

  const v3SharedDecision = computeSharedAllocation(
    {
      dateUtc: new Date().toISOString().slice(0, 10),
      spotPrice: livePrice,
      realizedPrice: unified.realizedPrice,
      trueMarketMeanPrice: unified.trueMarketMeanPrice,
      sthRealizedPrice: unified.sthCostBasis,
      sma200w: unified.floorSma200w,
      mvrvRatio: unified.mvrv,
      rsi14w: qm?.axes?.weeklyRsi?.rawValue ?? 38,
      pillarMultiplier: Number((qm?.dcaMultiplier ?? conf?.recommendedMultiplier ?? 1.0).toFixed(2)),
      kellyMultiplier: Number(instDesk.kellyMultiplier.toFixed(2)),
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: liveLongMagnetUsd,
      skew25dPct: liveSkew25dPct,
    },
    state.userBaseBudget
  );

  return {
    asOfUtc: new Date().toISOString(),
    activeTab: state.activeTab,
    activeScenario: state.activeScenario,
    experienceMode: state.experienceMode,
    userBudget: {
      monthlyBaseBudgetUsd: state.userBaseBudget,
      manualDryPowderUsd: state.manualDryPowderUsd,
      dcaFrequency: state.dcaFrequency,
    },
    market: {
      priceUsd: Math.round(livePrice * 100) / 100,
      change24hPct: state.ticker.change24h,
      high24hUsd: state.ticker.high24h,
      low24hUsd: state.ticker.low24h,
      fngIndex: qm?.axes?.sentimentAndFlow?.fngValue ?? state.macro?.fearGreedIndex ?? 25,
    },
    confluenceAndDca: (() => {
      const canonicalScore =
        qm?.masterScore != null ? Math.round(qm.masterScore * 10) / 10 : (conf?.totalScore ?? null);
      return {
        masterCycleScore6Pillar0to100: canonicalScore,
        masterCycleDcaMultiplier: qm?.dcaMultiplier ?? null,
        masterCycleMode: qm?.mode ?? null,
        tacticalConfluenceScore0to100: canonicalScore,
        zone: conf?.zone ?? qm?.mode ?? 'REGULAR_DCA',
        tacticalMultiplier: qm?.dcaMultiplier ?? conf?.recommendedMultiplier ?? 1.0,
        weeklyTotalUsd: conf?.kellyTactical?.weeklyTotalUsd ?? null,
        limit1PriceUsd: conf?.kellyTactical?.limit1Price ?? ob?.snappedLimit1Price ?? Math.round(livePrice * 0.969),
        limit2PriceUsd: conf?.kellyTactical?.limit2Price ?? ob?.snappedLimit2Price ?? Math.round(livePrice * 0.946),
        limit1TouchProb7DPct: conf?.kellyTactical?.limit1TouchProb7D ?? null,
        limit2TouchProb7DPct: conf?.kellyTactical?.limit2TouchProb7D ?? null,
        brierSkillScore: conf?.kellyTactical?.brierSkillScore ?? suite?.calibration?.brierSkillScore ?? null,
        pPositiveReturn90DPct:
          conf?.kellyTactical?.eventProbabilities?.pPositiveReturn90D != null
            ? Math.round(conf.kellyTactical.eventProbabilities.pPositiveReturn90D * 1000) / 10
            : null,
      };
    })(),
    cycleAndOnChain: {
      powerLawFairValueUsd: unified.powerLawFairValue || powerLawFairNow,
      powerLawFloorUsd: unified.powerLawFloorSupport,
      powerLawCeilingUsd: unified.powerLawBubbleCeiling,
      floor200wMaUsd: unified.floorSma200w,
      sma200dUsd: unified.sma200d,
      mayerMultiple: unified.mayerMultiple,
      ahr999NineGods: unified.ahr999,
      realizedPriceUsd: unified.realizedPrice,
      mvrvRatio: unified.mvrv,
      mvrvZScore: unified.mvrvZScore,
      mvrvPercentilePct: unified.mvrvPercentile,
      sth155dEstimatedCostBasisUsd: unified.sthCostBasis,
      sthDiscountPct: unified.sthDiscountPct,
      piCycleTopUsd: unified.piCycleTop,
      weeklyRsi14: qm?.axes?.weeklyRsi?.rawValue ?? null,
    },
    derivativesAndOrderbook: {
      dvolImpliedVolPct: deribit?.dvolIndex ?? null,
      maxPainStrikeUsd: deribit?.maxPainStrikeUsd ?? null,
      putCallOiRatio: deribit?.putCallOiRatio ?? null,
      putCall25DeltaSkewPct: deribit?.putCall25DeltaSkewPct ?? null,
      fundingRatePct: state.realFutures?.fundingRate ?? state.derivatives?.fundingRate ?? null,
      orderbookBidAskImbalance3Pct: ob?.bidAskImbalancePct ?? null,
      bidVolume3PctBtc: ob?.bidVolume3PctBtc ?? null,
      askVolume3PctBtc: ob?.askVolume3PctBtc ?? null,
      largestBidWallPriceUsd: ob?.largestBidWallPrice ?? null,
      snappedLimit1PriceUsd: ob?.snappedLimit1Price ?? null,
    },
    macroFredAndMempool: {
      usM2BillionsUsd: fred?.usM2Billions ?? null,
      usM2YoYPct: fred?.usM2YoYPct ?? null,
      fedWalclTrillionsUsd: fred?.fedWalclTrillions ?? null,
      us10yYieldPct: fred?.us10yYieldPct ?? state.macro?.us10y ?? null,
      dxyBroadIndex: fred?.dxyBroadIndex ?? state.macro?.dxy ?? null,
      mempoolFastestSatVb: state.mempool?.fastestFee ?? state.quantMempoolFees?.fastestFee ?? null,
      mempoolEconomySatVb: state.mempool?.economyFee ?? state.quantMempoolFees?.economyFee ?? null,
    },
    studentTAndMarkovForecast: suite
      ? {
          markovRegimeState: suite.markovRegime.currentState,
          markovPersistencePct: suite.markovRegime.persistenceProbPct,
          conformalScaleApplied: suite.monteCarlo.conformalScaleApplied,
          var95Pct30D: suite.monteCarlo.var95Pct30D,
          cvar95Pct30D: suite.monteCarlo.cvar95Pct30D,
          cone30DP15_P50_P85: h30 ? [h30.p15, h30.p50, h30.p85] : null,
          cone90DP15_P50_P85: h90 ? [h90.p15, h90.p50, h90.p85] : null,
        }
      : null,
    portfolio: {
      totalBtc: Math.round((port?.totalBtc || 0) * 100000) / 100000,
      totalInvestedUsd: Math.round(port?.totalInvestedUsd || 0),
      currentValueUsd: Math.round(port?.currentValueUsd || 0),
      averageBuyPriceUsd: Math.round(port?.averageBuyPriceUsd || 0),
      unrealizedPnlPercent: Math.round((port?.unrealizedPnlPercent || 0) * 100) / 100,
    },
    institutionalQuant: {
      markov4State: {
        regime: unified.markovRegime.regime,
        labelVi: unified.markovRegime.labelVi,
        labelEn: unified.markovRegime.labelEn,
        probabilityPct: unified.markovRegime.probabilityPct,
        transitionRiskPct: unified.markovRegime.transitionRiskPct,
        vrpRatio: unified.markovRegime.vrpRatio,
        oiZScore: unified.markovRegime.oiZScore,
        deribitSkew25d: unified.markovRegime.deribitSkew25d,
        probabilities: unified.markovRegime.probabilities,
      },
      ouMeanRevertingCone90d: {
        equilibriumPriceUsd: Math.round(unified.ouCone90d.equilibriumPrice),
        kappaMeanReversionSpeed: unified.ouCone90d.kappa,
        effectiveVolPct: unified.ouCone90d.effectiveVolPct,
        p10Usd: Math.round(unified.ouCone90d.p10),
        p25Usd: Math.round(unified.ouCone90d.p25),
        p50MedianUsd: Math.round(unified.ouCone90d.p50),
        p75Usd: Math.round(unified.ouCone90d.p75),
        p90Usd: Math.round(unified.ouCone90d.p90),
        asymmetryRatio: unified.ouCone90d.asymmetryRatio,
      },
      volTargetedKelly: {
        payoffRatio: instDesk.payoffRatio,
        winProbPct: instDesk.winProbPct,
        fullKellyPct: instDesk.fullKellyPct,
        fractionalKellyPct: instDesk.fractionalKellyPct,
        kellyMultiplier: instDesk.kellyMultiplier,
        // Synchronized 1:1 with Overview V3 SharedAllocationKernel + v6.1 Hard Gate
        recommendedTrancheUsd: ssotSnapshot?.weeklyBudgetUsd ?? Math.round(v3SharedDecision.totalBudgetUsd),
        effectiveMultiplier: ssotSnapshot?.effectiveMultiplier ?? v3SharedDecision.valuationMultiplier,
        hardGateActive: ssotSnapshot?.hardGateActive ?? v3SharedDecision.isGateLocked,
        trueMarketMeanUsd: Math.round(unified.trueMarketMeanPrice),
        avivRatio: unified.avivRatio,
      },
      v3SharedAllocation: {
        valuationMultiplier: ssotSnapshot?.effectiveMultiplier ?? v3SharedDecision.valuationMultiplier,
        isGateLocked: ssotSnapshot?.hardGateActive ?? v3SharedDecision.isGateLocked,
        gateState: ssotSnapshot?.gateState ?? 'STANDARD',
        totalBudgetUsd: ssotSnapshot?.weeklyBudgetUsd ?? v3SharedDecision.totalBudgetUsd,
        headwindIndex: v3SharedDecision.headwindIndex,
        tiers: ssotSnapshot?.tiers ?? null,
      },
      derivatives13Venue: state.institutionalDerivatives
        ? {
            aggregatedOiUsd: state.institutionalDerivatives.summary.aggregated_oi_usd,
            trackedVenuesCount: state.institutionalDerivatives.summary.tracked_venues_count ?? null,
            avgFunding8hPct: state.institutionalDerivatives.summary.avg_funding_8h_pct,
            topLongMagnetUsd: liveLongMagnetUsd,
            topShortMagnetUsd: liveShortMagnetUsd,
            skew25d30dPct: liveSkew25dPct,
          }
        : null,
      outOfSampleTearsheet: {
        brierScore: quantRow?.brierScore ?? null,
        quantSharpe: quantRow?.sharpeRatio ?? null,
        quantSortino: quantRow?.sortinoRatio ?? null,
        quantMaxDrawdownPct: quantRow?.maxDrawdownPct ?? null,
        quantAlphaVsBuyHoldPct: quantRow?.btcAlphaPct ?? null,
        fixedDcaSharpe: fixedDcaRow?.sharpeRatio ?? null,
      },
    },
    topNewsHeadlines: (state.realNews || []).slice(0, 4).map((n) => ({
      title: n.title,
      source: n.source,
    })),
    upcomingCatalysts,
    activeChartContext: state.activeChartContext ?? null,
    ssotSnapshot: ssotSnapshot
      ? {
          liveSpotUsd: ssotSnapshot.liveSpotUsd,
          heroScore: ssotSnapshot.heroScore,
          actionVerdict: ssotSnapshot.actionVerdict,
          hardGateActive: ssotSnapshot.hardGateActive,
          gateState: ssotSnapshot.gateState,
          rawKellyMultiplier: ssotSnapshot.rawKellyMultiplier,
          effectiveMultiplier: ssotSnapshot.effectiveMultiplier,
          basePeriodBudgetUsd: ssotSnapshot.basePeriodBudgetUsd,
          weeklyBudgetUsd: ssotSnapshot.weeklyBudgetUsd,
          dcaFrequency: ssotSnapshot.dcaFrequency,
          banLeverage: ssotSnapshot.banLeverage,
          invalidations: ssotSnapshot.invalidations,
          tiers: ssotSnapshot.tiers,
          liquidity: ssotSnapshot.liquidity,
        }
      : null,
  };
}

export function buildOfflineQuantFallbackReply(
  question: string,
  locale: 'vi' | 'en',
  telemetry: Record<string, unknown>
): string {
  const mkt = (telemetry.market || {}) as Record<string, unknown>;
  const conf = (telemetry.confluenceAndDca || {}) as Record<string, unknown>;
  const cyc = (telemetry.cycleAndOnChain || {}) as Record<string, unknown>;
  const fred = (telemetry.macroFredAndMempool || {}) as Record<string, unknown>;
  const inst = (telemetry.institutionalQuant || {}) as Record<string, unknown>;
  const markov = (inst.markov4State || {}) as Record<string, unknown>;
  const ou = (inst.ouMeanRevertingCone90d || {}) as Record<string, unknown>;
  const kelly = (inst.volTargetedKelly || {}) as Record<string, unknown>;
  const oos = (inst.outOfSampleTearsheet || {}) as Record<string, unknown>;
  const ssot = (telemetry.ssotSnapshot || null) as Partial<SsotAiSnapshot> | null;
  const activeCtx = (telemetry.activeChartContext || null) as SsotAiSnapshot['activeChartContext'] | null;
  const isSimple = telemetry.experienceMode === 'simple';

  const spotVal = Number(ssot?.liveSpotUsd ?? mkt.priceUsd ?? 0);
  if (!Number.isFinite(spotVal) || spotVal <= 0) {
    return locale === 'vi'
      ? '⚠️ Dữ liệu giá BTC live chưa sẵn sàng để tính toán SSOT. Vui lòng đợi 1–2 giây để hệ thống đồng bộ dữ liệu.'
      : '⚠️ Live BTC Spot price is still syncing. Please wait 1–2 seconds for live SSOT hydration.';
  }

  const heroScore = Number(
    ssot?.heroScore ?? conf.masterCycleScore6Pillar0to100 ?? conf.tacticalConfluenceScore0to100 ?? 50
  );
  const hardGateActive = Boolean(ssot?.hardGateActive);
  const effectiveMult = Number(
    ssot?.effectiveMultiplier ?? kelly.effectiveMultiplier ?? conf.tacticalMultiplier ?? 1
  );
  const weeklyBudgetUsd = Number(
    ssot?.weeklyBudgetUsd ?? kelly.recommendedTrancheUsd ?? conf.weeklyTotalUsd ?? 0
  );
  const banLeverage = ssot?.banLeverage ?? true;
  const chartFocusVi = activeCtx
    ? `- **Biểu đồ đang mở (${activeCtx.chartTitle})**: \`${activeCtx.metricName}\` = **${activeCtx.metricValue}** (khung \`${activeCtx.timeframe}\`${activeCtx.statusLabel ? ` · ${activeCtx.statusLabel}` : ''}).\n`
    : '';
  const chartFocusEn = activeCtx
    ? `- **Active Chart (${activeCtx.chartTitle})**: \`${activeCtx.metricName}\` = **${activeCtx.metricValue}** (\`${activeCtx.timeframe}\`).\n`
    : '';

  if (isSimple) {
    const score = heroScore;
    const verdictVi = hardGateActive
      ? 'Giá đang rẻ nhưng dòng tiền lớn chưa quay lại — bộ phanh tự động đang giữ nhịp mua chậm để bảo vệ vốn'
      : score >= 70
        ? 'Vùng giá tốt để mua tích lũy định kỳ'
        : score >= 50
          ? 'Vùng giá hợp lý — cứ mua đều theo kế hoạch'
          : 'Thị trường đang hơi nóng — nên thận trọng và giữ tiền mặt';
    const verdictEn = hardGateActive
      ? 'Value is cheap, but institutional inflows remain unconfirmed — safety brake is throttling buys'
      : score >= 70
        ? 'Attractive long-term buying zone'
        : score >= 50
          ? 'Fair value zone — steady DCA plan works well'
          : 'Market is running hot — stay cautious and preserve cash';

    const t = ssot?.tiers;
    const splitLineVi = t
      ? `**$${weeklyBudgetUsd.toLocaleString('en-US')}/kỳ** (hệ số **${effectiveMult.toFixed(2)}×**): Mua ngay **$${t.spotNow.usd}** (${t.spotNow.pct}%) • Chờ giảm nhẹ **$${t.limitPullback.usd}** tại **$${t.limitPullback.targetUsd.toLocaleString('en-US')}** • Dự phòng sâu **$${t.limitDeepFloor.usd}** tại **$${t.limitDeepFloor.targetUsd.toLocaleString('en-US')}**`
      : `**$${weeklyBudgetUsd.toLocaleString('en-US')}/kỳ** (hệ số **${effectiveMult.toFixed(2)}×**)`;

    const levNoticeVi = banLeverage
      ? '0% Đòn bẩy / Cấm Margin & Futures — ưu tiên sự kiện vĩ mô Fed (09/12), CPI Mỹ (10/12) và BOJ (18/12).'
      : 'Chỉ mua Spot đều kỳ, giữ lịch vĩ mô Fed (09/12), CPI (10/12) và BOJ (18/12).';

    if (locale === 'vi') {
      return [
        `⚠️ **Trợ lý AI đám mây tạm gián đoạn** — Tóm tắt nhanh dễ hiểu từ dữ liệu trực tiếp trên màn hình:`,
        ...(chartFocusVi ? [chartFocusVi.trimEnd()] : []),
        `- **1) Thị trường hiện tại**: BTC ở **$${Math.round(spotVal).toLocaleString('en-US')}** | Điểm cơ hội **${score}/100** → *${verdictVi}*.`,
        `- **2) Hôm nay nên làm gì**: ${splitLineVi}. Vùng giá 90 ngày ước tính **$${Number(ou.p10Usd || 0).toLocaleString('en-US')}–$${Number(ou.p90Usd || 0).toLocaleString('en-US')}**, sàn dài hạn 4 năm ở **$${Number(cyc.floor200wMaUsd || 0).toLocaleString('en-US')}**.`,
        `- **3) Rủi ro cần tránh**: **${levNoticeVi}**`,
        `- *Câu hỏi của bạn*: "${question.slice(0, 120)}"`,
      ].join('\n');
    }

    return [
      `⚠️ **Cloud AI Temporarily Unreachable** — Plain-language summary from your live screen data:`,
      ...(chartFocusEn ? [chartFocusEn.trimEnd()] : []),
      `- **1) Market Today**: BTC is at **$${Math.round(spotVal).toLocaleString('en-US')}** | Opportunity Score **${score}/100** → *${verdictEn}*.`,
      `- **2) What To Do Today**: **$${weeklyBudgetUsd.toLocaleString('en-US')}/period** (**${effectiveMult.toFixed(2)}x** throttled sizing). Expected 90D range **$${Number(ou.p10Usd || 0).toLocaleString('en-US')}–$${Number(ou.p90Usd || 0).toLocaleString('en-US')}**.`,
      `- **3) Risk Guard**: **${banLeverage ? '0% Leverage / No Margin & Futures' : 'Spot-only discipline'}** ahead of Fed (12/09), CPI (12/10), and BOJ (12/18).`,
    ].join('\n');
  }

  if (locale === 'vi') {
    const t = ssot?.tiers;
    const tierLine = t
      ? `3 Tầng Exact-Sum (**$${weeklyBudgetUsd.toLocaleString('en-US')}**): T1 Spot **$${t.spotNow.usd}** @ $${t.spotNow.targetUsd.toLocaleString('en-US')} + T2 Limit **$${t.limitPullback.usd}** @ $${t.limitPullback.targetUsd.toLocaleString('en-US')} + T3 Deep Floor **$${t.limitDeepFloor.usd}** @ $${t.limitDeepFloor.targetUsd.toLocaleString('en-US')}`
      : `Tranche thực thi **$${weeklyBudgetUsd.toLocaleString('en-US')}**`;
    return [
      `⚠️ **Kết nối Cloud AI tạm gián đoạn** — Chế độ tổng hợp định lượng cục bộ (**Offline SSOT Engine · Institutional**) phản hồi từ dữ liệu live:`,
      ...(chartFocusVi ? [chartFocusVi.trimEnd()] : []),
      `- **Spot & Hard Gate v6.1 / Markov 4 Trạng thái**: BTC **$${Math.round(spotVal).toLocaleString('en-US')}** | Master Score **${heroScore}/100** | ${hardGateActive ? `**Hard Gate ĐANG KHÓA ${effectiveMult.toFixed(2)}×** (thay vì Raw Kelly ${kelly.kellyMultiplier ?? '--'}×)` : `Effective **${effectiveMult.toFixed(2)}×**`} | Confluence **${conf.tacticalConfluenceScore0to100 ?? heroScore}/100** | Markov **${markov.labelVi ?? markov.regime ?? '--'} (${markov.probabilityPct ?? '--'}%)**.`,
      `- **Kế Hoạch Vốn & Nón OU 90D**: ${tierLine} | OU Anchor **$${Number(ou.equilibriumPriceUsd || 0).toLocaleString('en-US')}** (P10–P50–P90: **$${Number(ou.p10Usd || 0).toLocaleString('en-US')} → $${Number(ou.p50MedianUsd || 0).toLocaleString('en-US')} → $${Number(ou.p90Usd || 0).toLocaleString('en-US')}**).`,
      `- **3 Lớp Sàn Giá Vốn**: 200W MA Floor **$${Number(cyc.floor200wMaUsd || 0).toLocaleString('en-US')}** | True Market Mean **$${Number(kelly.trueMarketMeanUsd || 0).toLocaleString('en-US')}** | Realized **$${Number(cyc.realizedPriceUsd || 0).toLocaleString('en-US')}** (MVRV **${cyc.mvrvRatio ?? '--'}**).`,
      `- **Kiểm Soát Rủi Ro & Vĩ Mô**: **${banLeverage ? '0% Đòn bẩy / Cấm Margin & Futures' : 'Thận trọng'}** | Sharpe **${oos.quantSharpe ?? '--'}** | Brier **${oos.brierScore ?? '--'}** | US10Y **${fred.us10yYieldPct ?? '--'}%** · Sự kiện: Fed FOMC \`09/12\`, US CPI \`10/12\`, BOJ \`18/12\`.`,
      `- *Gợi ý cho câu hỏi*: "${question.slice(0, 120)}"`,
    ].join('\n');
  }

  return [
    `⚠️ **Cloud AI Temporarily Unreachable** — Offline SSOT Engine (Institutional) synthesis:`,
    ...(chartFocusEn ? [chartFocusEn.trimEnd()] : []),
    `- **Spot & Hard Gate / Markov**: BTC **$${Math.round(spotVal).toLocaleString('en-US')}** | Score **${heroScore}/100** | Confluence **${conf.tacticalConfluenceScore0to100 ?? heroScore}/100** | Applied **${effectiveMult.toFixed(2)}x** ($${weeklyBudgetUsd.toLocaleString('en-US')}) | Markov **${markov.labelEn ?? markov.regime ?? '--'} (${markov.probabilityPct ?? '--'}%)**.`,
    `- **Kelly & 90D OU Cone**: Raw Kelly **${kelly.kellyMultiplier ?? '--'}x** (Payoff **${kelly.payoffRatio ?? '--'}x**) | Anchor **$${Number(ou.equilibriumPriceUsd || 0).toLocaleString('en-US')}** (P10–P50–P90: **$${Number(ou.p10Usd || 0).toLocaleString('en-US')} → $${Number(ou.p50MedianUsd || 0).toLocaleString('en-US')} → $${Number(ou.p90Usd || 0).toLocaleString('en-US')}**).`,
    `- **3-Layer Cost Floors**: 200W MA **$${Number(cyc.floor200wMaUsd || 0).toLocaleString('en-US')}** | True Market Mean **$${Number(kelly.trueMarketMeanUsd || 0).toLocaleString('en-US')}** | MVRV **${cyc.mvrvRatio ?? '--'}**.`,
    `- **Guard & Catalysts**: **${banLeverage ? '0% Leverage / No Margin & Futures' : 'Spot-focused'}** | Sharpe **${oos.quantSharpe ?? '--'}** | Brier **${oos.brierScore ?? '--'}** | Fed 12/09, CPI 12/10, BOJ 12/18.`,
  ].join('\n');
}
