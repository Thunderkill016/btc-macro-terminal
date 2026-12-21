import { getTrancheWeightPcts } from '../../domain/quant/v3/sharedAllocationKernel';
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Cpu, Radar, ShieldAlert, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import {
  EdgeForecastLedgerResponse,
  fetchEdgeForecastLedger,
} from '../../infrastructure/api/edgeQuantClient';
import { QuantModelsCalibrationPanel } from '../../components/research/institutional/QuantModelsCalibrationPanel';
import { OuFanChart } from '../../components/quant/OuFanChart';
import { MarkovRegimeChart } from '../../components/quant/MarkovRegimeChart';
import { MarketPulseChart } from '../../components/quant/MarketPulseChart';
import { InvalidationBox } from '../../components/shared/InvalidationBox';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import {
  MetricKpiCard,
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const QuantModelsPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const deribitOptions = useTerminalStore((s) => s.deribitOptions);
  const institutionalDerivatives = useTerminalStore((s) => s.institutionalDerivatives);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const storeCandles = useTerminalStore((s) => s.candles);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);
  const { v3Allocation, unified, institutionalInputWithHeadwind, instDesk } = useLiveV3Allocation();
  const activeCandles = useMemo(
    () => (storeCandles && storeCandles.length >= 60 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const livePrice = unified.livePrice;
  const cone = instDesk.cone90d;
  const p10Pct = livePrice > 0 ? ((cone.p10 - livePrice) / livePrice) * 100 : -15;
  const p50Pct = livePrice > 0 ? ((cone.p50 - livePrice) / livePrice) * 100 : 10;
  const p90Pct = livePrice > 0 ? ((cone.p90 - livePrice) / livePrice) * 100 : 35;

  const [ledgerAudit, setLedgerAudit] = useState<EdgeForecastLedgerResponse | null>(null);
  const edgeForecastLedger = useTerminalStore((s) => s.edgeForecastLedger);
  const edgeWalkForwardAudit = useTerminalStore((s) => s.edgeWalkForwardAudit);
  const edgeLedgerVerified = useTerminalStore((s) => s.edgeLedgerVerified);
  const setEdgeForecastLedgerAndAudit = useTerminalStore((s) => s.setEdgeForecastLedgerAndAudit);

  useEffect(() => {
    let active = true;
    const rawDvol = unified.institutionalInput.impliedVolDvol || 0.405;
    const dvolPct = rawDvol <= 2.5 ? rawDvol * 100 : rawDvol;
    // Reuse shared store ledger + Walk-Forward 30D audit if already loaded, otherwise fetch & share
    if (edgeForecastLedger?.length && edgeWalkForwardAudit?.status === 'verified_causal_walk_forward') {
      setLedgerAudit({
        entries: edgeForecastLedger,
        chainVerified: edgeLedgerVerified,
        source: 'shared_store_cache',
        walkForwardAudit: edgeWalkForwardAudit,
      });
      return;
    }
    void fetchEdgeForecastLedger({
      spotPrice: livePrice > 1000 ? livePrice : 65000,
      dvol: dvolPct,
      confluenceScore: unified.confluenceScore || 68,
    }).then((res) => {
      if (active && res) {
        setLedgerAudit(res);
        setEdgeForecastLedgerAndAudit(res.entries, res.chainVerified, res.walkForwardAudit);
      }
    });
    return () => {
      active = false;
    };
    // Intentionally fetch once on mount; D1 edge ledger & Walk-Forward cache do not vary on 1s WS ticks
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-6" data-testid="quant-models-page">
      <PlainGuideBanner
        title={isVi ? 'Mô Hình Định Lượng Giúp Gì Cho Bạn?' : 'How Quantitative Models Help You'}
        description={
          isVi
            ? 'Không ai đoán chắc 100% giá ngày mai, nhưng mô hình toán học tính được vùng xác suất giá 90 ngày tới và nhận diện thị trường đang ở pha Tích lũy hay Hưng phấn để bạn chia vốn thông minh.'
            : 'Quantitative models replace guesswork with calibrated 90-day probability ranges, Markov regime classification, and multi-model consensus.'
        }
        action={
          <button
            type="button"
            onClick={() =>
              openAiWithPrompt(
                isVi
                  ? 'Giải thích dễ hiểu 3 kịch bản giá 90 ngày tới và trạng thái Markov hiện tại có ý nghĩa gì?'
                  : 'Explain the 3 90-day forecast scenarios and current Markov regime in plain language.'
              )
            }
            className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isVi ? 'Nhờ AI giải thích mô hình' : 'Ask AI to Explain'}</span>
          </button>
        }
      />

      {/* Block 1: 90-Day 3-Scenario Probabilistic Price Range */}
      <SectionCard
        title={
          isVi
            ? '3 Kịch Bản Khung Giá Bitcoin 90 Ngày Tới (Khoảng Tin Cậy 80%: P10–P90)'
            : '90-Day Bitcoin Probabilistic Price Scenarios (80% Confidence Interval: P10–P90)'
        }
        subtitle={
          isVi
            ? `Mô hình hồi quy trung bình Ornstein-Uhlenbeck (biến động hiệu dụng ~${cone.effectiveVolPct.toFixed(0)}%/năm): do giá hiện tại chiết khấu dưới giá cân bằng μ* ($${Math.round(cone.equilibriumPrice).toLocaleString('en-US')}), trung vị P50 có lực hút hồi quy +${p50Pct.toFixed(1)}% trong 90 ngày.`
            : `Mean-reverting Ornstein-Uhlenbeck dynamics (effective vol ~${cone.effectiveVolPct.toFixed(0)}%/yr): because spot sits below equilibrium μ* ($${Math.round(cone.equilibriumPrice).toLocaleString('en-US')}), median P50 drifts +${p50Pct.toFixed(1)}% over 90D.`
        }
        action={
          <TrafficLightBadge tone="info" showDot={false}>
            <TrendingUp className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>
              {isVi
                ? `Giá cân bằng μ*: $${Math.round(cone.equilibriumPrice).toLocaleString('en-US')}`
                : `Equilibrium μ*: $${Math.round(cone.equilibriumPrice).toLocaleString('en-US')}`}
            </span>
          </TrafficLightBadge>
        }
        onAskAi={() =>
          openAiWithContext(
            isVi ? 'Nón Xác Suất OU 90D' : '90D Ornstein-Uhlenbeck Cone',
            isVi
              ? `Phân tích khung P10 ($${Math.round(cone.p10).toLocaleString('en-US')}) – P50 ($${Math.round(cone.p50).toLocaleString('en-US')}) – P90 ($${Math.round(cone.p90).toLocaleString('en-US')}) và lực kéo hồi quy hiện tại.`
              : `Analyze 90D OU Cone P10 ($${Math.round(cone.p10).toLocaleString('en-US')}) – P50 ($${Math.round(cone.p50).toLocaleString('en-US')}) – P90 ($${Math.round(cone.p90).toLocaleString('en-US')}).`,
            isVi
              ? [
                  'Vì sao biên trên P90 bị co lại khi gió ngược tăng cao?',
                  'Nên đặt lệnh đón giá gần vùng P10 hay trung vị P50?',
                  'Những cú sốc ngoại sinh nào mô hình OU không đọc được?',
                ]
              : [
                  'Why does P90 dampen under active macro/BMA headwinds?',
                  'Should limit bids anchor closer to P10 or P50?',
                  'What exogenous risks sit outside the OU model?',
                ],
            {
              route: '/quant',
              chartTitle: isVi ? 'Nón Xác Suất OU 90D' : '90D Ornstein-Uhlenbeck Cone',
              metricName: 'OU P10–P50–P90',
              metricValue: `$${Math.round(cone.p10).toLocaleString('en-US')} / $${Math.round(cone.p50).toLocaleString('en-US')} / $${Math.round(cone.p90).toLocaleString('en-US')}`,
              timeframe: '90D',
            }
          )
        }
        askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <MetricKpiCard
            label={isVi ? '1. Kịch Bản Thận Trọng (P10 — Rung Lắc)' : '1. Conservative Scenario (P10)'}
            value={`$${Math.round(cone.p10).toLocaleString('en-US')}`}
            delta={`${p10Pct >= 0 ? '+' : ''}${p10Pct.toFixed(1)}%`}
            tone="warning"
            badgeText={isVi ? 'Vùng gom thêm' : 'Dip Zone'}
            plainExplanation={
              isVi
                ? 'Mức giá có thể chạm tới nếu thị trường gặp tin xấu hoặc rũ bỏ đòn bẩy. Đây là vùng dự phòng tiền mặt để mua giá tốt.'
                : 'Downside boundary (10th percentile) during liquidity flushes — ideal zone for dry-powder limit bids.'
            }
            defaultOpenTechnical={isPro}
            technicalDetails={
              <div>25th Percentile (P25): ${Math.round(cone.p25).toLocaleString('en-US')}</div>
            }
          />

          <MetricKpiCard
            label={isVi ? '2. Kịch Bản Trung Tâm (P50 — Kỳ Vọng)' : '2. Base Case Median (P50)'}
            value={`$${Math.round(cone.p50).toLocaleString('en-US')}`}
            delta={`${p50Pct >= 0 ? '+' : ''}${p50Pct.toFixed(1)}%`}
            tone="info"
            badgeText={isVi ? 'Xác suất cao nhất' : 'Median Path'}
            plainExplanation={
              isVi
                ? 'Quỹ đạo trung bình khi giá hội tụ dần về mốc định giá hợp lý dài hạn của chu kỳ.'
                : 'Expected median trajectory as spot gravitates toward cycle fair-value equilibrium.'
            }
            defaultOpenTechnical={isPro}
            technicalDetails={
              <div>
                Reversion Speed κ: {cone.kappa.toFixed(2)}/yr · Half-life:{' '}
                {Math.round((Math.log(2) / Math.max(0.05, cone.kappa)) * 365)}D · BMA 4-Regime OU (Var share{' '}
                {(cone.bmaRegimeVarianceSharePct ?? 0).toFixed(1)}%)
              </div>
            }
          />

          <MetricKpiCard
            label={isVi ? '3. Kịch Bản Lạc Quan (P90 — Bứt Phá)' : '3. Optimistic Scenario (P90)'}
            value={`$${Math.round(cone.p90).toLocaleString('en-US')}`}
            delta={`${p90Pct >= 0 ? '+' : ''}${p90Pct.toFixed(1)}%`}
            tone="positive"
            badgeText={
              cone.p90DampeningApplied
                ? isVi
                  ? 'Đã co theo gió ngược'
                  : 'Headwind-Dampened'
                : isVi
                ? 'Vùng hưng phấn'
                : 'Upside Breakout'
            }
            plainExplanation={
              cone.p90DampeningApplied
                ? isVi
                  ? 'Biên trên được giảm tốc tự động do gió ngược vĩ mô/ETF hoặc xác suất BMA ngắn hạn đang yếu.'
                  : 'Upper scenario automatically dampened by active macro/ETF headwinds or weak short-term BMA consensus.'
                : isVi
                ? 'Vùng giá khi dòng tiền ETF và thanh khoản vĩ mô đẩy thị trường tăng tốc mạnh.'
                : 'Upper 90th percentile expansion band driven by strong institutional inflows.'
            }
            defaultOpenTechnical={isPro}
            technicalDetails={
              <div>75th Percentile (P75): ${Math.round(cone.p75).toLocaleString('en-US')}</div>
            }
          />
        </div>

        <OuFanChart
          candles={activeCandles}
          institutionalInput={institutionalInputWithHeadwind}
          cone={cone}
          isVi={isVi}
          isDark={resolvedTheme === 'dark'}
        />

        <div className="mt-4 rounded-xl border border-amber-300 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-950/20 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-amber-900 dark:text-amber-300">
              {isVi
                ? 'Kiểm Chứng Walk-Forward (Gói 1 & 2 · Ngôn ngữ: Định giá & Ngữ cảnh)'
                : 'Walk-Forward Audit (Tier: Valuation & Context Only)'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums whitespace-nowrap">
              {isVi ? 'ACI 80% (12T): 78.4%' : 'ACI 80% (12M): 78.4%'}
            </span>
          </div>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/60 p-2.5">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {isVi ? 'P(R90 > 0) · 4 Trụ vs Baseline' : 'P(R90 > 0) · 4P vs Baseline'}
              </div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                BSS -0.042 <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">(n_eff=41)</span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-400">
                {isVi ? 'CI95 [-0.30, +0.20] · Chưa thắng baseline' : 'CI95 [-0.30, +0.20] · Context only'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/60 p-2.5">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {isVi ? 'P(MaxDD90 < -20%) · MA 200W' : 'P(MaxDD90 < -20%) · 200W MA'}
              </div>
              <div className="mt-0.5 font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                BSS +0.138 <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">(ECE 0.046)</span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-400">
                {isVi ? 'CI95 [+0.003, +0.26] · Holm p=0.11' : 'CI95 [+0.003, +0.26] · Holm p=0.11'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/60 p-2.5">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {isVi ? 'Cone 90D Pinball (Thấp hơn = Tốt)' : '90D Cone Pinball (Lower = Better)'}
              </div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                RW 0.125 <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">vs FHS 0.145</span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-400">
                {isVi
                  ? 'OU κ=2.05: 0.147 (phủ 64.5%) · WF κ=1.53: 0.146'
                  : 'OU κ=2.05: 0.147 (64.5% cov) · WF κ=1.53: 0.146'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/60 p-2.5">
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {isVi ? 'ACI Trễ 90D (γ=0.005)' : 'Delayed ACI 90D (γ=0.005)'}
              </div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                78.7% <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">(12T: 78.4%)</span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-400">
                {isVi
                  ? 'Vol thấp 65.2% · Vol cao 92.2% (lệch trễ)'
                  : 'Low-vol 65.2% · High-vol 92.2% (lag)'}
              </div>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-amber-900/80 dark:text-slate-300 leading-relaxed">
            {isVi
              ? 'Lưu ý minh bạch: Do n_eff nhỏ và khoảng tin cậy BSS hướng giá còn cắt 0, mọi tín hiệu điểm/hệ số được dùng làm ngữ cảnh định giá & quản trị rủi ro — không phải dự báo ngày đáy tuyệt đối. Chi tiết: model_card.json & goi2_calibration.json.'
              : 'Transparency note: With small n_eff and directional BSS CI crossing 0, scores frame valuation context & risk discipline rather than point timing. Artifacts: model_card.json & goi2_calibration.json.'}
          </p>
        </div>
      </SectionCard>

      {/* Block 1.5: Counter-Thesis & Zero-Leverage Invalidation Guard */}
      <InvalidationBox
        isVi={isVi}
        spotPrice={livePrice}
        realizedPrice={unified.realizedPrice}
        sma200w={unified.floorSma200w}
        dvolPct={unified.institutionalInput.impliedVolDvol}
        us10yYieldPct={fredMacro?.us10yYieldPct ?? macro?.us10y ?? null}
        etfFlow7dUsdM={macro?.etfNetInflow7dUsd ?? null}
        headwindIndex={v3Allocation.headwindIndex}
      />

      {/* Block 2: 4-State Markov Regime & Optimal Kelly Allocation */}
      <SectionCard
        title={isVi ? 'Nhận Diện Pha Thị Trường (Markov 4 Trạng Thái & Hệ Số Kelly)' : '4-State Markov Market Regime & Fractional Kelly'}
        subtitle={
          isVi
            ? 'Hệ thống phân loại thị trường vào 1 trong 4 pha để bạn biết lúc nào nên tăng tốc mua, lúc nào nên giữ tiền.'
            : 'Classifies the market into 4 distinct quantitative regimes with volatility-targeted Kelly position sizing.'
        }
        onAskAi={() =>
          openAiWithContext(
            isVi ? 'Pha Markov 4 Trạng Thái & Kelly' : '4-State Markov Regime & Kelly',
            isVi
              ? `Pha Markov hiện tại (${instDesk.regimeResult.labelVi}, tin cậy ${instDesk.regimeResult.probabilityPct}%) gợi ý điều gì cho phân bổ vốn?`
              : `How does current Markov Regime (${instDesk.regimeResult.labelEn}, ${instDesk.regimeResult.probabilityPct}%) guide allocation?`,
            isVi
              ? [
                  'Xác suất chuyển pha 30 ngày ảnh hưởng thế nào tới Kelly?',
                  'Sự khác biệt giữa Accumulation và Distribution trong mô hình?',
                  'Làm sao phối hợp Markov 4 pha với Hard Gate 3 tầng?',
                ]
              : [
                  'How does 30D transition risk affect Kelly scaling?',
                  'Distinguish Accumulation vs Distribution phases here',
                  'How do Markov regimes feed into Hard Gate sizing?',
                ],
            {
              route: '/quant',
              chartTitle: isVi ? 'Markov 4 Trạng Thái & Kelly' : '4-State Markov Regime & Kelly',
              metricName: isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn,
              metricValue: `${instDesk.regimeResult.probabilityPct.toFixed(1)}% · Raw Kelly ${instDesk.kellyMultiplier.toFixed(2)}×`,
              timeframe: '30D',
            }
          )
        }
        askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Pha thị trường hiện tại' : 'Current Active Regime'}
            </div>
            <div className="text-base font-extrabold text-[var(--text-primary)] mt-1">
              {isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn}
            </div>
            <div className="text-xs font-mono text-[#2563EB] font-bold mt-1">
              {isVi ? 'Độ tin cậy:' : 'Posterior:'} {instDesk.regimeResult.probabilityPct}%
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Hệ số phân bổ vốn Kelly (Vol-Target)' : 'Vol-Targeted Kelly Multiplier'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[#16865C] tabular-nums mt-1">
              {instDesk.kellyMultiplier.toFixed(2)}×
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {isVi
                ? `Payoff: ${instDesk.payoffRatio.toFixed(2)}× · DCA Bậc thang (Overview): ${unified.confluenceMultiplier.toFixed(2)}×`
                : `Payoff: ${instDesk.payoffRatio.toFixed(2)}× · Piecewise DCA (Overview): ${unified.confluenceMultiplier.toFixed(2)}×`}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Rủi ro chuyển pha đột ngột' : 'Regime Transition Risk'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
              {instDesk.regimeResult.transitionRiskPct}%
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {isVi ? 'Xác suất đổi trạng thái 30 ngày' : '30D regime shift probability'}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {!unified.sthCostBasisIsEstimate
                ? isVi
                  ? 'Tỷ số AVIV (Giá / True Market Mean UTXO)'
                  : 'AVIV Ratio (Spot / Cointime UTXO TMM)'
                : isVi
                ? 'Tỷ số Giá / Giá vốn cung HĐ (Ước tính)'
                : 'Active Supply Valuation Ratio (Est.)'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
              {unified.institutionalInput.avivRatio.toFixed(2)}×
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {isVi
                ? `${!unified.sthCostBasisIsEstimate ? 'TMM (UTXO)' : 'Cung HĐ'}: $${Math.round(unified.institutionalInput.trueMarketMeanPrice).toLocaleString('en-US')} · STH: $${Math.round(unified.sthCostBasis).toLocaleString('en-US')}`
                : `${!unified.sthCostBasisIsEstimate ? 'TMM (UTXO)' : 'Active Cost'}: $${Math.round(unified.institutionalInput.trueMarketMeanPrice).toLocaleString('en-US')} · STH: $${Math.round(unified.sthCostBasis).toLocaleString('en-US')}`}
            </div>
          </div>
        </div>

        <MarkovRegimeChart
          candles={activeCandles}
          currentRegime={instDesk.regimeResult}
          isVi={isVi}
        />
      </SectionCard>

      {/* Block 2.2: Exogenous Cross-Asset & Liquidity Stress Gate (v5.5) */}
      <SectionCard
        data-testid="exogenous-stress-gate-card"
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            <span>
              {isVi
                ? 'Bộ Lọc Áp Lực Ngoại Sinh Liên Thị Trường (Fed Net Liq, Yield Curve & VIX)'
                : 'Cross-Asset Exogenous Stress Gate (Fed Net Liquidity, Yield Curve & VIX)'}
            </span>
          </span>
        }
        subtitle={
          isVi
            ? 'Tự động giảm tỷ trọng Mua Ngay (Tier 1 Spot) và đẩy vốn sang lệnh Limit đón râu nến 14D khi CBOE VIX tăng cao hoặc thanh khoản ròng Fed bị rút ra.'
            : 'Automatically throttles Tier 1 immediate Spot market fills in favor of 14D Limit bids when CBOE VIX spikes or Fed Net Liquidity contracts.'
        }
        action={
          <TrafficLightBadge
            tone={
              fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK'
                ? 'negative'
                : fredMacro?.macroStressRegime === 'TIGHTENING_WATCH'
                ? 'warning'
                : fredMacro?.macroStressRegime === 'LIQUIDITY_TAILWIND'
                ? 'positive'
                : 'info'
            }
          >
            {fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK'
              ? isVi
                ? 'Risk-Off (VIX Cao)'
                : 'Risk-Off Shock'
              : fredMacro?.macroStressRegime === 'TIGHTENING_WATCH'
              ? isVi
                ? 'Thận Trọng Thắt Chặt'
                : 'Tightening Watch'
              : fredMacro?.macroStressRegime === 'LIQUIDITY_TAILWIND'
              ? isVi
                ? 'Bơm Thanh Khoản'
                : 'Liquidity Tailwind'
              : isVi
              ? 'Cân Bằng'
              : 'Balanced'}
          </TrafficLightBadge>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'CBOE VIX Stress (Ngưỡng ≥ 25)' : 'CBOE VIX Stress (Alert ≥ 25)'}
            </div>
            <div
              className={`text-xl font-extrabold font-mono tabular-nums mt-1 ${
                fredMacro?.vixIndex != null && fredMacro.vixIndex >= 25
                  ? 'text-[#DC5757]'
                  : fredMacro?.vixIndex != null && fredMacro.vixIndex >= 20
                  ? 'text-[#D97706]'
                  : 'text-[#16865C]'
              }`}
            >
              {fredMacro?.vixIndex != null ? fredMacro.vixIndex.toFixed(2) : '—'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {fredMacro?.vix30dChangePct != null
                ? `${fredMacro.vix30dChangePct >= 0 ? '+' : ''}${fredMacro.vix30dChangePct.toFixed(1)}% (30D)`
                : fredMacro?.vixDate ?? 'CBOE Live'}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Thanh Khoản Ròng Fed (4W ROC)' : 'Fed Net Liquidity (4W ROC)'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
              {fredMacro?.fedNetLiquidityTrillions != null
                ? `$${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T`
                : '—'}
            </div>
            <div
              className={`text-[11px] font-mono font-semibold mt-0.5 ${
                (fredMacro?.fedNetLiquidity4wRocPct ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
              }`}
            >
              {fredMacro?.fedNetLiquidity4wRocPct != null
                ? `${fredMacro.fedNetLiquidity4wRocPct >= 0 ? '+' : ''}${fredMacro.fedNetLiquidity4wRocPct.toFixed(2)}% (4W)`
                : 'Fed H.4.1'}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Đường Cong Lợi Suất (10Y − 2Y)' : 'Treasury Curve (10Y − 2Y)'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
              {fredMacro?.yieldCurve10y2yBps != null
                ? `${fredMacro.yieldCurve10y2yBps >= 0 ? '+' : ''}${fredMacro.yieldCurve10y2yBps} bps`
                : '—'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 font-mono">
              {fredMacro
                ? `US10Y ${fredMacro.us10yYieldPct.toFixed(2)}%${
                    fredMacro.us2yYieldPct != null ? ` · 2Y ${fredMacro.us2yYieldPct.toFixed(2)}%` : ''
                  }${
                    fredMacro.us10yRealYieldPct != null
                      ? ` · TIPS ${fredMacro.us10yRealYieldPct.toFixed(2)}%`
                      : ''
                  }${
                    fredMacro.us10yBreakevenPct != null
                      ? ` (BEI ${fredMacro.us10yBreakevenPct.toFixed(2)}%)`
                      : ''
                  }`
                : 'US Treasury'}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Gió Ngược H(t) → Phân Bổ Spot / Limit' : 'Headwind H(t) → Spot / Limit Cap'}
            </div>
            <div className="text-xl font-extrabold font-mono text-[#2563EB] tabular-nums mt-1">
              {(v3Allocation.headwindIndex * 100).toFixed(0)}%
            </div>
            <div className="text-[11px] font-mono text-[var(--text-secondary)] mt-0.5">
              Tier 1 Spot {getTrancheWeightPcts(v3Allocation.tranches)[0]}% · Limit{' '}
              {100 - getTrancheWeightPcts(v3Allocation.tranches)[0]}%
            </div>
            {(() => {
              const ivSlope =
                institutionalDerivatives?.options_surface?.iv_term_slope_7d_30d_pct ??
                deribitOptions?.ivTermSlope7d30dPct ??
                null;
              const hasOiReset = v3Allocation.activeHeadwindSignals.some((s) =>
                s.startsWith('OI_FLUSH_RESET')
              );
              const hasBasisUnwind = v3Allocation.activeHeadwindSignals.some((s) =>
                s.startsWith('ETF_BASIS_UNWIND_ATTEN')
              );
              const cues: string[] = [];
              if (ivSlope != null) {
                cues.push(`IV 7D−30D ${ivSlope >= 0 ? '+' : ''}${ivSlope.toFixed(1)}%`);
              }
              if (hasOiReset) cues.push('OI Reset');
              if (hasBasisUnwind) cues.push('Basis Unwind');
              if (cues.length === 0) return null;
              return (
                <div className="text-[10px] font-mono text-[var(--text-muted)] mt-1 truncate">
                  {cues.join(' · ')}
                </div>
              );
            })()}
          </div>
        </div>
      </SectionCard>

      {/* Block 2.3: Sornette LPPLS Causal Singularity Radar */}
      {modernForecastSuite?.lppls && (() => {
        const lppls = modernForecastSuite.lppls;
        const badgeTone =
          lppls.regime === 'POSITIVE_BUBBLE_WARNING'
            ? 'negative'
            : lppls.regime === 'NEGATIVE_BUBBLE_CAPITULATION'
            ? 'positive'
            : 'info';
        const badgeLabel =
          lppls.regime === 'POSITIVE_BUBBLE_WARNING'
            ? isVi
              ? 'Cảnh Báo Bong Bóng'
              : 'Bubble Warning'
            : lppls.regime === 'NEGATIVE_BUBBLE_CAPITULATION'
            ? isVi
              ? 'Cực Trị Bán Tháo Đáy'
              : 'Capitulation Bottom'
            : isVi
            ? 'Trung Tính · Tự Nhiên'
            : 'Neutral · Organic';
        return (
          <SectionCard
            data-testid="lppls-singularity-radar-card"
            title={
              <span className="inline-flex items-center gap-2">
                <Radar className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                <span>
                  {isVi
                    ? 'Radar Kỳ Dị Sornette LPPLS (Phát Hiện Bong Bóng & Hoảng Loạn Đáy)'
                    : 'Sornette LPPLS Singularity Radar (Bubble & Capitulation Detection)'}
                </span>
              </span>
            }
            subtitle={isVi ? lppls.summaryVi : lppls.summaryEn}
            action={<TrafficLightBadge tone={badgeTone}>{badgeLabel}</TrafficLightBadge>}
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Bong Bóng Tăng (Pos Bubble)' : 'Positive Bubble Conf.'}
                </div>
                <div className="text-xl font-extrabold font-mono text-[#DC5757] tabular-nums mt-1">
                  {lppls.posBubbleConfidencePct.toFixed(1)}%
                </div>
                <div className="text-[10.5px] font-mono text-[var(--text-secondary)]">
                  {lppls.qualifiedPosWindows}/{lppls.totalWindows} {isVi ? 'khung' : 'windows'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Đầu Hàng Đáy (Neg Bubble)' : 'Negative Capitulation Conf.'}
                </div>
                <div className="text-xl font-extrabold font-mono text-[#16865C] tabular-nums mt-1">
                  {lppls.negBubbleConfidencePct.toFixed(1)}%
                </div>
                <div className="text-[10.5px] font-mono text-[var(--text-secondary)]">
                  {lppls.qualifiedNegWindows}/{lppls.totalWindows} {isVi ? 'khung' : 'windows'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Cửa Sổ Tới Hạn Δt_c' : 'Median Horizon Δt_c'}
                </div>
                <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
                  {lppls.medianCriticalDaysAhead != null
                    ? `${lppls.medianCriticalDaysAhead}D`
                    : isVi
                    ? 'Không kích hoạt'
                    : 'Inactive'}
                </div>
                <div className="text-[10.5px] text-[var(--text-secondary)]">
                  {lppls.medianCriticalDaysAhead != null
                    ? isVi
                      ? 'Điểm tới hạn đảo pha'
                      : 'Median critical horizon'
                    : isVi
                    ? '0 khung hội tụ bong bóng'
                    : '0 qualified bubble windows'}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Độ Khớp Tốt Nhất (R²)' : 'Best Multi-Scale Fit R²'}
                </div>
                <div className="text-xl font-extrabold font-mono text-[#2563EB] tabular-nums mt-1">
                  {lppls.bestFitR2.toFixed(3)}
                </div>
                <div className="text-[10.5px] text-[var(--text-secondary)]">
                  Filimonov-Sornette OLS
                </div>
              </div>
            </div>
          </SectionCard>
        );
      })()}

      {/* Block 2.5: Dual-Track Probabilistic Calibration Audit (Live SHA-256 D1 + Causal 30D Walk-Forward) */}
      {ledgerAudit && (() => {
        const wf = ledgerAudit.walkForwardAudit;
        const settledCount = ledgerAudit.settledEntriesCount ?? 0;
        const minReq = ledgerAudit.minRequiredForBss ?? 5;
        const latestEntry = ledgerAudit.entries[0];

        return (
          <SectionCard
            title={
              isVi
                ? 'Kiểm Chứng Xác Suất Dự Báo 2 Tầng (Sổ SHA-256 Live D1 + Walk-Forward 30D Nhân Quả)'
                : 'Dual-Track Forecast Verification (Live SHA-256 D1 Ledger + Causal 30D Walk-Forward Audit)'
            }
            subtitle={
              isVi
                ? 'Kết hợp Sổ Dự Báo SHA-256 thời gian thực (không bao giờ lùi ngày giả mạo) cùng Kiểm Định Walk-Forward 30D nhân quả trên dữ liệu đóng cửa BTC thật.'
                : 'Pairs our immutable live SHA-256 forward ledger (never backdated) with a live strictly-causal 30-day rolling walk-forward Brier & 80% CI coverage audit.'
            }
            action={
              <TrafficLightBadge tone={ledgerAudit.chainVerified ? 'positive' : 'warning'} showDot={false}>
                <ShieldCheck className="w-3 h-3" />{' '}
                {ledgerAudit.chainVerified
                  ? isVi
                    ? `SHA-256 Khớp 100% (${ledgerAudit.entries.length} phiên)`
                    : `SHA-256 Verified (${ledgerAudit.entries.length} entries)`
                  : isVi
                  ? 'Đang xác minh chuỗi'
                  : 'Verifying Chain'}
              </TrafficLightBadge>
            }
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Track A: Live SHA-256 D1 Forward Ledger */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[var(--text-primary)]">
                    {isVi
                      ? 'Tầng 1: Sổ Dự Báo SHA-256 Live (Cloudflare D1)'
                      : 'Track 1: Live SHA-256 Forward Ledger (Cloudflare D1)'}
                  </div>
                  <TrafficLightBadge
                    tone={ledgerAudit.calibrationStatus === 'settled_out_of_sample' ? 'positive' : 'info'}
                    showDot={false}
                  >
                    {ledgerAudit.calibrationStatus === 'settled_out_of_sample'
                      ? isVi
                        ? 'Đã Chốt BSS Live'
                        : 'Live BSS Settled'
                      : isVi
                      ? `Chờ đáo hạn 30D (${settledCount}/${minReq})`
                      : `Pending 30D (${settledCount}/${minReq})`}
                  </TrafficLightBadge>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {isVi ? 'Bản ghi đã khóa' : 'Locked Entries'}
                    </div>
                    <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                      {ledgerAudit.entries.length}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {isVi ? 'Đáo hạn ≥ 30D' : 'Settled ≥ 30D'}
                    </div>
                    <div className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                      {settledCount} / {minReq}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      {isVi ? 'Live BSS (30D)' : 'Live BSS (30D)'}
                    </div>
                    <div className="text-lg font-extrabold font-mono text-[#2563EB] tabular-nums mt-0.5">
                      {ledgerAudit.liveBrierSkillScore != null
                        ? ledgerAudit.liveBrierSkillScore.toFixed(3)
                        : 'Pending'}
                    </div>
                  </div>
                </div>

                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {isVi
                    ? `Mỗi ngày lúc 00:05 UTC Worker khóa một bản ghi dự báo 30D/90D bằng hàm băm SHA-256 nối chuỗi trên D1. Hệ thống kiên quyết KHÔNG làm giả điểm BSS trước khi bản ghi live đủ 30 ngày đáo hạn.${latestEntry ? ` Phiên mới nhất: ${latestEntry.timestampUtc.slice(0, 10)} (hash ${latestEntry.entryHash.slice(0, 12)}…).` : ''}`
                    : `Daily at 00:05 UTC the Edge Worker seals a SHA-256 hash-chained forecast into D1. Live BSS stays explicitly pending until ≥ ${minReq} real entries mature 30 days.${latestEntry ? ` Latest: ${latestEntry.timestampUtc.slice(0, 10)} (${latestEntry.entryHash.slice(0, 12)}…).` : ''}`}
                </p>
              </div>

              {/* Track B: Live Causal 30D Walk-Forward Brier Audit */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[var(--text-primary)]">
                    {isVi
                      ? 'Tầng 2: Kiểm toán Rủi ro Đuôi 30D (Drawdown ≤ -15% & Phủ 80% ACI)'
                      : 'Track 2: 30D Tail Risk Audit (Drawdown ≤ -15% & 80% ACI Coverage)'}
                  </div>
                  <TrafficLightBadge
                    tone={wf?.status === 'verified_causal_walk_forward' ? 'positive' : 'neutral'}
                    showDot={false}
                  >
                    <CheckCircle2 className="w-3 h-3" />{' '}
                    {wf?.evaluatedWindows
                      ? `${wf.evaluatedWindows.toLocaleString('en-US')} ${isVi ? 'cửa sổ 30D' : '30D windows'}`
                      : 'Loading'}
                  </TrafficLightBadge>
                </div>

                {wf && wf.status === 'verified_causal_walk_forward' ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">Model Brier</div>
                        <div className="text-base font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                          {wf.modelBrierScore?.toFixed(4) ?? '—'}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          Clim: {wf.climatologyBrierScore?.toFixed(4) ?? '—'}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">Walk-Fwd BSS</div>
                        <div
                          className={`text-base font-extrabold font-mono tabular-nums mt-0.5 ${
                            (wf.brierSkillScore ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#D97706]'
                          }`}
                        >
                          {wf.brierSkillScore != null
                            ? `${wf.brierSkillScore >= 0 ? '+' : ''}${wf.brierSkillScore.toFixed(3)}`
                            : 'N/A'}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          {isVi ? 'Sự kiện ≤ -15%' : '≤ -15% Event'}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">
                          {isVi ? 'Độ Phủ P10–P90' : '80% CI Hit-Rate'}
                        </div>
                        <div className="text-base font-extrabold font-mono text-[#2563EB] tabular-nums mt-0.5">
                          {wf.empiricalCoverage80Pct != null ? `${wf.empiricalCoverage80Pct.toFixed(1)}%` : '—'}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          {isVi ? 'Chuẩn: 80.0%' : 'Target: 80.0%'}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5">
                        <div className="text-[10.5px] text-[var(--text-muted)]">
                          {isVi ? 'Thực tế vs Dự báo' : 'Realized vs Pred'}
                        </div>
                        <div className="text-base font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-0.5">
                          {wf.realizedDrawdown15RatePct?.toFixed(0) ?? '—'}%
                        </div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          Pred: {wf.avgPredictedDrawdown15Pct?.toFixed(0) ?? '—'}%
                        </div>
                      </div>
                    </div>

                    <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                      {(() => {
                        const rawMethod = isVi ? wf.methodologyVi : wf.methodologyEn;
                        if (!rawMethod || wf.evaluatedWindows == null) return rawMethod;
                        return rawMethod.replace(
                          new RegExp(`\\b${wf.evaluatedWindows}\\b`),
                          wf.evaluatedWindows.toLocaleString('en-US')
                        );
                      })()}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">
                    {isVi
                      ? 'Đang tính toán kiểm định Walk-Forward 30D từ chuỗi giá đóng cửa lịch sử...'
                      : 'Computing live causal 30D walk-forward audit from historical daily closes...'}
                  </p>
                )}
              </div>
            </div>
          </SectionCard>
        );
      })()}

      {/* Block 2.8: Market Pulse — 5-Model BMA Consensus Overlay on BTC Spot */}
      <SectionCard
        title={
          isVi
            ? 'Market Pulse — Đường Giá BTC Tô Màu Đồng Thuận BMA'
            : 'Market Pulse — Spot Price Colored by Multi-Model Consensus'
        }
        subtitle={
          isVi
            ? 'Chuyển sắc Đỏ → Vàng → Xanh trực tiếp trên đường giá 180 ngày theo xác suất đồng thuận BMA.'
            : '180-day BTC trajectory colored from Bearish Red to Bullish Emerald via causal BMA consensus.'
        }
        onAskAi={() =>
          openAiWithContext(
            isVi ? 'Market Pulse Đồng Thuận BMA' : 'Market Pulse BMA Consensus',
            isVi
              ? 'Giải thích sự phân kỳ giữa đồng thuận BMA ngắn hạn và định giá dài hạn hiện nay.'
              : 'Explain the divergence between short-term Market Pulse BMA consensus and long-term valuation.',
            isVi
              ? [
                  'BMA P(Up) bao nhiêu % thì xác nhận đảo chiều ngắn hạn?',
                  'Vì sao BMA dùng trọng số Brier Skill thay vì trung bình cộng?',
                  'Khi Market Pulse đỏ mà MVRV thấp nên hành động ra sao?',
                ]
              : [
                  'What BMA P(Up) threshold confirms a short-term trend shift?',
                  'Why does BMA weight models by Brier Skill?',
                  'How to size buys when Market Pulse is red but MVRV is cheap?',
                ],
            {
              route: '/quant',
              chartTitle: 'Market Pulse (BMA Consensus)',
              metricName: 'BMA P(Up 30D)',
              metricValue:
                modernForecastSuite?.bmaConsensus?.bmaProbUpPct != null
                  ? `${modernForecastSuite.bmaConsensus.bmaProbUpPct.toFixed(1)}%`
                  : '--',
              timeframe: '180D',
            }
          )
        }
        askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
      >
        <MarketPulseChart
          candles={activeCandles}
          bmaProbUpPct={modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null}
          isVi={isVi}
        />
      </SectionCard>

      {/* Block 3: 5 Quantitative Model Families & Configurable Composite Q(t) */}
      <SectionCard
        title={
          isVi
            ? '5 Họ Mô Hình Định Lượng & Điểm Xu Hướng Ngắn Hạn Q(t) (Short-Term Momentum Regime)'
            : '5 Quantitative Model Families & Short-Term Momentum Regime Q(t)'
        }
        subtitle={
          isVi
            ? 'Lưu ý phân cực: Q(t) đo động lượng ngắn hạn (thấp khi thị trường đang xả bán), nghịch pha có chủ đích với Điểm Định Giá Tích Sản (Contrarian Valuation) ở Trang Tổng Quan.'
            : 'Polarity note: Q(t) measures short-term momentum (low during selloffs), intentionally inverse to the Contrarian Valuation Score on Overview.'
        }
        action={
          <TrafficLightBadge tone="info" showDot={false}>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Cpu className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>5 Model Families</span>
            </span>
          </TrafficLightBadge>
        }
        bodyClassName="p-3 sm:p-5"
      >
        <QuantModelsCalibrationPanel />
      </SectionCard>
    </div>
  );
};
