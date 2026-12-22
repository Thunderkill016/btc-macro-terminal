import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  Droplets,
  Landmark,
  ShieldCheck,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import {
  formatShortDateDdMm,
  readFedNetLiqLkg,
  resolveFedNetLiquidityMetric,
} from '../../lib/macroMetricHelpers';
import {
  FormulaDisclosure,
  MetricKpiCard,
  SectionCard,
  TrafficLightBadge,
  type SignalTone,
} from '../../shared/ui/InstitutionalPrimitives';

type MacroChartTab = 'net_liq' | 'vix';

export function buildMacroNonOverlappingXTicks<T extends { date: string }>(
  series: T[],
  xAt: (i: number) => number,
  minPixelGap = 62
): { i: number; x: number; label: string }[] {
  const len = series.length;
  if (len === 0) return [];
  if (len === 1) return [{ i: 0, x: xAt(0), label: series[0].date.slice(5) }];
  const step = Math.max(1, Math.ceil((len - 1) / 5));
  const picked: { i: number; x: number; label: string }[] = [];
  for (let i = 0; i < len; i += step) {
    const x = xAt(i);
    if (picked.length === 0 || x - picked[picked.length - 1].x >= minPixelGap) {
      picked.push({ i, x, label: series[i].date.slice(5) });
    }
  }
  const lastIdx = len - 1;
  const lastX = xAt(lastIdx);
  while (picked.length > 1 && lastX - picked[picked.length - 1].x < minPixelGap) {
    picked.pop();
  }
  if (picked[picked.length - 1]?.i !== lastIdx) {
    picked.push({ i: lastIdx, x: lastX, label: series[lastIdx].date.slice(5) });
  }
  return picked;
}

function getRegimeMeta(
  regime: string | undefined,
  isVi: boolean
): { label: string; tone: SignalTone; summary: string } {
  switch (regime) {
    case 'RISK_OFF_SHOCK':
      return {
        label: isVi ? 'Cảnh Báo Sốc Risk-Off (VIX Cao)' : 'Cross-Asset Risk-Off Shock',
        tone: 'negative',
        summary: isVi
          ? 'Biến động cổ phiếu Mỹ (VIX ≥ 25) hoặc chênh lệch tín dụng nới rộng đang tạo áp lực bán chéo lên toàn bộ tài sản rủi ro.'
          : 'Elevated equity volatility (VIX ≥ 25) or credit spread widening is driving cross-asset de-risking across BTC.',
      };
    case 'TIGHTENING_WATCH':
      return {
        label: isVi ? 'Thắt Chặt Thanh Khoản / Thận Trọng' : 'Tightening Watch / Cautious',
        tone: 'warning',
        summary: isVi
          ? 'Lợi suất dài hạn hoặc đồng USD tăng cùng thanh khoản ròng chững lại đòi hỏi kỷ luật đặt lệnh Limit từng bước.'
          : 'Firm yields, stronger USD, or slowing Fed net liquidity favors patient tranche execution.',
      };
    case 'LIQUIDITY_TAILWIND':
      return {
        label: isVi ? 'Thuận Lợi Bơm Thanh Khoản' : 'Macro Liquidity Tailwind',
        tone: 'positive',
        summary: isVi
          ? 'Cung tiền M2 và thanh khoản ròng Fed mở rộng đồng pha trong bối cảnh VIX êm ả — môi trường thuận lợi cho tích sản.'
          : 'Expanding M2 & Fed net liquidity combined with calm equity volatility supports steady Spot accumulation.',
      };
    default:
      return {
        label: isVi ? 'Trung Tính Cân Bằng' : 'Neutral Balanced',
        tone: 'info',
        summary: isVi
          ? 'Chưa xuất hiện cú sốc thanh khoản cực đoan; biến động chủ yếu dẫn dắt bởi dòng tiền nội tại Crypto & ETF.'
          : 'Macro liquidity conditions remain balanced without extreme systemic stress.',
      };
  }
}

export const FedNetLiquidityAndMacroRadar: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const stablecoinLiquidity = useTerminalStore((s) => s.stablecoinLiquidity);
  const livePrice = useTerminalStore((s) => s.ticker.price);
  const isVi = locale === 'vi';

  const [chartTab, setChartTab] = useState<MacroChartTab>('net_liq');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const netLiqSeries = fredMacro?.netLiquidityHistory52W || [];
  const vixSeries = fredMacro?.vixHistory90D || [];

  const regimeMeta = useMemo(
    () => getRegimeMeta(fredMacro?.macroStressRegime, isVi),
    [fredMacro?.macroStressRegime, isVi]
  );

  // Reserve safety buffer above ~$2.80T Lowest Comfortable Level of Reserves (LCLoR)
  const reservesT = fredMacro?.fedBankReservesTrillions ?? null;
  const lclorFloorT = 2.8;
  const reserveBufferB = reservesT != null ? Math.round((reservesT - lclorFloorT) * 1000) : null;

  const curve10y2y = fredMacro?.yieldCurve10y2yBps ?? null;
  const curve10y3m = fredMacro?.yieldCurve10y3mBps ?? null;
  const vixVal = fredMacro?.vixIndex ?? null;

  const fedNetLiqMetric = useMemo(
    () => resolveFedNetLiquidityMetric(fredMacro, readFedNetLiqLkg()),
    [fredMacro]
  );
  const fedNetLiqShortDate = formatShortDateDdMm(fedNetLiqMetric.updatedAt);

  const netLiqChart = useMemo(() => {
    if (netLiqSeries.length === 0) return null;
    const width = 860;
    const height = 265;
    const padL = 62;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const vals = netLiqSeries.map((d) => d.netLiqTrillions);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(0.15, maxV - minV);
    const yMin = minV - span * 0.14;
    const yMax = maxV + span * 0.14;

    const xAt = (i: number) =>
      netLiqSeries.length === 1 ? padL + innerW / 2 : padL + (i / (netLiqSeries.length - 1)) * innerW;
    const yAt = (v: number) => padT + ((yMax - v) / Math.max(0.01, yMax - yMin)) * innerH;

    const linePath = netLiqSeries
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(d.netLiqTrillions).toFixed(1)}`)
      .join(' ');
    const areaPoly = [
      `${xAt(0).toFixed(1)},${(padT + innerH).toFixed(1)}`,
      ...netLiqSeries.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d.netLiqTrillions).toFixed(1)}`),
      `${xAt(netLiqSeries.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)}`,
    ].join(' ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = yMax - f * (yMax - yMin);
      return { y: padT + f * innerH, val };
    });
    const xTicks = buildMacroNonOverlappingXTicks(netLiqSeries, xAt, 62);

    return { width, height, padL, padR, padT, padB, innerW, innerH, xAt, yAt, linePath, areaPoly, yTicks, xTicks };
  }, [netLiqSeries]);

  const vixChart = useMemo(() => {
    if (vixSeries.length === 0) return null;
    const width = 860;
    const height = 265;
    const padL = 56;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const vals = vixSeries.map((d) => d.value);
    const yMin = Math.max(8, Math.floor(Math.min(...vals, 13) - 2));
    const yMax = Math.ceil(Math.max(...vals, 28) + 2);

    const xAt = (i: number) =>
      vixSeries.length === 1 ? padL + innerW / 2 : padL + (i / (vixSeries.length - 1)) * innerW;
    const yAt = (v: number) => padT + ((yMax - v) / Math.max(1, yMax - yMin)) * innerH;

    const linePath = vixSeries
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(d.value).toFixed(1)}`)
      .join(' ');
    const y20 = yAt(20);
    const y25 = yAt(25);
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const val = yMax - f * (yMax - yMin);
      return { y: padT + f * innerH, val };
    });
    const xTicks = buildMacroNonOverlappingXTicks(vixSeries, xAt, 62);

    return { width, height, padL, padR, padT, padB, innerW, innerH, xAt, yAt, linePath, y20, y25, yTicks, xTicks };
  }, [vixSeries]);

  const activeSeriesLength = chartTab === 'net_liq' ? netLiqSeries.length : vixSeries.length;
  const activeIdx =
    activeSeriesLength > 0
      ? hoverIdx !== null && hoverIdx < activeSeriesLength
        ? hoverIdx
        : activeSeriesLength - 1
      : null;

  const activeNetLiqPt = chartTab === 'net_liq' && activeIdx !== null ? netLiqSeries[activeIdx] : null;
  const activeVixPt = chartTab === 'vix' && activeIdx !== null ? vixSeries[activeIdx] : null;

  return (
    <SectionCard
      data-testid="fed-net-liquidity-radar"
      title={
        <span className="inline-flex items-center gap-2">
          <Landmark className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
          <span>
            {isVi
              ? 'Radar Thanh Khoản Ròng Fed, Đường Cong Lợi Suất & Biến Động VIX'
              : 'Fed Net Liquidity Plumbing, Treasury Yield Curve & CBOE VIX Radar'}
          </span>
        </span>
      }
      subtitle={
        isVi
          ? 'Dữ liệu chính thức từ Cục Dự Trữ Liên Bang (H.4.1 / H.15) và CBOE VIX — bóc tách chính xác lượng tiền ròng chảy vào hệ thống ngân hàng và cú sốc tâm lý liên thị trường.'
          : 'Live Federal Reserve H.4.1 / H.15 telemetry paired with official CBOE VIX to isolate systemic USD liquidity impulses and cross-asset risk-off regimes.'
      }
      action={
        <TrafficLightBadge tone={regimeMeta.tone}>
          {regimeMeta.label}
        </TrafficLightBadge>
      }
    >
      <div className="space-y-5">
        {/* Regime Assessment Strip */}
        <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] px-4 py-3 flex flex-col gap-2.5 text-xs">
          <div className="flex items-start gap-2.5 min-w-0">
            {fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK' ? (
              <AlertTriangle className="w-4 h-4 text-[#DC5757] shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <p className="text-[var(--text-secondary)] leading-relaxed">{regimeMeta.summary}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-card)] pt-2 text-[11px] font-mono text-[var(--text-muted)]">
            {fredMacro?.fedTargetRangeLabel && (
              <span>
                Fed: <strong className="text-[var(--text-primary)]">{fredMacro.fedTargetRangeLabel}</strong>
              </span>
            )}
            {fredMacro?.iceDxyIndex != null && (
              <span>
                ICE DXY: <strong className="text-[var(--text-primary)]">{fredMacro.iceDxyIndex.toFixed(2)}</strong>
              </span>
            )}
            {fredMacro?.brentUsd != null && (
              <span>
                Brent: <strong className="text-[var(--text-primary)]">${fredMacro.brentUsd.toFixed(2)}</strong>
              </span>
            )}
            {(fredMacro as any)?.breakeven10yPct != null && (
              <span>
                BE10Y: <strong className="text-[var(--text-primary)]">{Number((fredMacro as any).breakeven10yPct).toFixed(2)}%</strong>
              </span>
            )}
            {(fredMacro as any)?.nfci != null && (
              <span>
                NFCI: <strong className="text-[var(--text-primary)]">{Number((fredMacro as any).nfci).toFixed(2)}</strong>
              </span>
            )}
            {(fredMacro as any)?.fomcOdds?.terminalRatePct != null &&
              Number((fredMacro as any)?.fomcOdds?.contractsCount ?? 0) >=
                Number((fredMacro as any)?.fomcOdds?.contractsExpected ?? 6) && (
              <span>
                FOMC Peak: <strong className="text-[var(--text-primary)]">{Number((fredMacro as any).fomcOdds.terminalRatePct).toFixed(2)}%</strong>
              </span>
            )}
            {livePrice > 1000 && stablecoinLiquidity?.source === 'defillama_live' && (
              <span>
                {isVi ? 'Stablecoin MCap:' : 'Stablecoin Cap:'}{' '}
                <strong className="text-[var(--text-primary)]">
                  ${stablecoinLiquidity.totalSupplyBillionsUsd.toFixed(1)}B
                </strong>{' '}
                ({stablecoinLiquidity.change30dPct >= 0 ? '+' : ''}
                {stablecoinLiquidity.change30dPct.toFixed(1)}% 30D
                {(stablecoinLiquidity as any)?.usdtBillionsUsd != null
                  ? ` · USDT $${Number((stablecoinLiquidity as any).usdtBillionsUsd).toFixed(1)}B`
                  : ''}
                {(stablecoinLiquidity as any)?.usdcBillionsUsd != null
                  ? ` / USDC $${Number((stablecoinLiquidity as any).usdcBillionsUsd).toFixed(1)}B`
                  : ''}
                )
              </span>
            )}
          </div>
        </div>

        {/* 4 Institutional Macro Plumbing KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <MetricKpiCard
            label={isVi ? 'Thanh Khoản Ròng Fed (WALCL − TGA − RRP)' : 'True Fed Net Liquidity'}
            value={
              fedNetLiqMetric.value != null
                ? `$${fedNetLiqMetric.value.toFixed(2)}T`
                : '—'
            }
            delta={
              fedNetLiqMetric.deltaPct != null
                ? `${fedNetLiqMetric.deltaPct >= 0 ? '+' : ''}${fedNetLiqMetric.deltaPct.toFixed(2)}% (4W)${fedNetLiqShortDate ? ` • ${fedNetLiqShortDate}` : ''}`
                : fedNetLiqShortDate
                  ? `${isVi ? 'Cập nhật' : 'Updated'} ${fedNetLiqShortDate}`
                  : fredMacro?.fedWalclDate
            }
            tone={
              fedNetLiqMetric.deltaPct != null
                ? fedNetLiqMetric.deltaPct >= 0.4
                  ? 'positive'
                  : fedNetLiqMetric.deltaPct <= -0.8
                  ? 'negative'
                  : 'info'
                : 'neutral'
            }
            badgeText={
              fedNetLiqMetric.isStale
                ? isVi
                  ? `LKG ${fedNetLiqShortDate ?? ''}`.trim()
                  : `LKG ${fedNetLiqShortDate ?? ''}`.trim()
                : fredMacro?.fedNetLiquiditySource === 'fed_h41_live'
                ? 'Fed H.4.1 Live'
                : fredMacro?.fedNetLiquiditySource === 'fred_live'
                ? 'FRED API Live'
                : isVi
                ? 'Đang đồng bộ'
                : 'Syncing'
            }
            observedAtUtc={fedNetLiqMetric.updatedAt}
            plainExplanation={
              fedNetLiqMetric.value != null && fredMacro
                ? isVi
                  ? `WALCL $${fredMacro.fedWalclTrillions.toFixed(2)}T − TGA $${(fredMacro.fedTgaBillions ?? 0).toFixed(1)}B − RRP $${(fredMacro.fedRrpBillions ?? 0).toFixed(2)}B.`
                  : `Assets $${fredMacro.fedWalclTrillions.toFixed(2)}T − TGA $${(fredMacro.fedTgaBillions ?? 0).toFixed(1)}B − RRP $${(fredMacro.fedRrpBillions ?? 0).toFixed(2)}B.`
                : fedNetLiqMetric.value != null
                ? isVi
                  ? `Đang dùng bản ghi D1/LKG gần nhất (${fedNetLiqMetric.updatedAt ?? 'gần đây'}).`
                  : `Serving latest Last-Known-Good Fed Net Liquidity (${fedNetLiqMetric.updatedAt ?? 'recent'}).`
                : isVi
                ? 'Đang chờ làm mới chuỗi H.4.1 từ Edge Worker.'
                : 'Waiting for H.4.1 balance-sheet telemetry.'
            }
          />

          <MetricKpiCard
            label={isVi ? 'Dự Trữ Ngân Hàng Tại Fed (Reserves)' : 'Fed Bank Reserve Balances'}
            value={reservesT != null ? `$${reservesT.toFixed(2)}T` : '—'}
            delta={
              reserveBufferB != null
                ? `${reserveBufferB >= 0 ? '+' : ''}$${reserveBufferB}B vs $2.80T LCLoR`
                : undefined
            }
            tone={
              reservesT != null
                ? reservesT >= 3.0
                  ? 'positive'
                  : reservesT >= 2.8
                  ? 'warning'
                  : 'negative'
                : 'neutral'
            }
            badgeText={
              reservesT != null
                ? reservesT >= 2.9
                  ? isVi
                    ? 'Đệm Thanh Khoản Dồi Dào'
                    : 'Ample Reserves'
                  : isVi
                  ? 'Sát Ngưỡng Căng Repo'
                  : 'Near Repo Floor'
                : 'H.4.1'
            }
            plainExplanation={
              isVi
                ? 'Nếu dự trữ ngân hàng tụt xuống dưới ngưỡng an toàn ~$2.80T (LCLoR), thị trường Repo rất dễ căng thẳng thanh khoản.'
                : 'If depository reserve balances drop below the ~$2.80T LCLoR threshold, Treasury/repo funding stress risks escalate.'
            }
          />

          <MetricKpiCard
            label={isVi ? 'Đường Cong Lợi Suất Mỹ (10Y − 2Y)' : 'US Treasury Yield Curve (10Y−2Y)'}
            value={
              curve10y2y != null
                ? `${curve10y2y >= 0 ? '+' : ''}${curve10y2y} bps`
                : fredMacro
                ? `${fredMacro.us10yYieldPct.toFixed(2)}% 10Y`
                : '—'
            }
            delta={
              fredMacro?.us2yYieldPct != null
                ? `2Y ${fredMacro.us2yYieldPct.toFixed(2)}% · 10Y ${fredMacro.us10yYieldPct.toFixed(2)}%${
                    curve10y3m != null ? ` · 10Y-3M ${curve10y3m >= 0 ? '+' : ''}${curve10y3m}bp` : ''
                  }`
                : undefined
            }
            tone={
              curve10y2y != null
                ? curve10y2y < 0
                  ? 'warning'
                  : fredMacro && fredMacro.us10yYieldPct >= 5.0
                  ? 'warning'
                  : 'positive'
                : 'info'
            }
            badgeText={
              curve10y2y != null
                ? curve10y2y >= 0
                  ? isVi
                    ? 'Dốc Dương Bình Thường'
                    : 'Positive Slope'
                  : isVi
                  ? 'Đảo Ngược (Inverted)'
                  : 'Inverted'
                : 'Fed H.15'
            }
            plainExplanation={
              isVi
                ? 'So sánh lãi suất trái phiếu 10 năm và 2 năm (chỉ báo chu kỳ tín dụng) cùng mặt bằng US10Y gây áp lực chiết khấu định giá.'
                : 'Compares 10Y vs 2Y Treasury yields to monitor credit cycle expansion and discount-rate pressure on risk assets.'
            }
          />

          <MetricKpiCard
            label={isVi ? 'Biến Động Liên Thị Trường (CBOE VIX)' : 'CBOE VIX Equity Volatility'}
            value={vixVal != null ? vixVal.toFixed(2) : '—'}
            delta={
              fredMacro?.vix30dChangePct != null
                ? `${fredMacro.vix30dChangePct >= 0 ? '+' : ''}${fredMacro.vix30dChangePct.toFixed(1)}% (30D) · ${fredMacro.vixDate ?? ''}`
                : fredMacro?.vixDate ?? undefined
            }
            tone={
              vixVal != null
                ? vixVal >= 25
                  ? 'negative'
                  : vixVal >= 19.5
                  ? 'warning'
                  : 'positive'
                : 'neutral'
            }
            badgeText={
              vixVal != null
                ? vixVal >= 25
                  ? isVi
                    ? 'Căng Thẳng Cao (≥25)'
                    : 'High Stress (≥25)'
                  : vixVal >= 19.5
                  ? isVi
                    ? 'Cảnh Giác (20–25)'
                    : 'Elevated (20–25)'
                  : isVi
                  ? 'Êm Ả (<20)'
                  : 'Calm (<20)'
                : 'CBOE Live'
            }
            plainExplanation={
              isVi
                ? 'VIX ≥ 25 thường kích hoạt quỹ định lượng giảm đòn bẩy đồng loạt trên chứng khoán Mỹ và Bitcoin trong ngắn hạn.'
                : 'VIX readings ≥ 25 historically trigger systematic multi-asset de-leveraging across US equities and Bitcoin.'
            }
          />
        </div>

        {/* Lyn Alden Macro Plumbing & Japan Carry Risk Row (2 Cards) */}
        <div
          data-testid="lyn-alden-macro-sensors"
          className="grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <MetricKpiCard
            label={isVi ? 'Chênh Lệch Repo Ngân Hàng (SOFR − IORB · Lyn Alden)' : 'US Bank Repo Stress (SOFR − IORB · Lyn Alden)'}
            value={
              fredMacro?.sofrIorbSpreadBps != null
                ? `${fredMacro.sofrIorbSpreadBps >= 0 ? '+' : ''}${fredMacro.sofrIorbSpreadBps} bps`
                : '—'
            }
            delta={
              fredMacro?.sofrPct != null && fredMacro?.iorbPct != null
                ? `SOFR ${fredMacro.sofrPct.toFixed(2)}% · IORB ${fredMacro.iorbPct.toFixed(2)}%${
                    fredMacro.sofrDate ? ` · ${fredMacro.sofrDate.slice(5)}` : ''
                  }`
                : undefined
            }
            tone={
              fredMacro?.sofrIorbSpreadBps != null
                ? fredMacro.sofrIorbSpreadBps >= 12
                  ? 'negative'
                  : fredMacro.sofrIorbSpreadBps >= 6
                  ? 'warning'
                  : 'positive'
                : 'neutral'
            }
            badgeText={
              fredMacro?.sofrIorbSpreadBps != null
                ? fredMacro.sofrIorbSpreadBps >= 8
                  ? isVi
                    ? 'Căng Repo Mỹ (≥ +8 bps)'
                    : 'Repo Stress Watch'
                  : isVi
                  ? 'Đường Ống Repo Êm'
                  : 'Calm Repo Plumbing'
                : 'NY Fed / FRED'
            }
            observedAtUtc={fredMacro?.sofrDate}
            plainExplanation={
              isVi
                ? 'Theo Lyn Alden, khi lãi suất vay qua đêm SOFR vọt cao hơn IORB (≥ +8–15 bps), dự trữ liên ngân hàng Mỹ bắt đầu khan hiếm và kích hoạt áp lực thanh khoản.'
                : 'Per Lyn Alden, when overnight SOFR spikes well above IORB (≥ +8–15 bps), bank reserve scarcity threatens Treasury & risk-asset liquidity.'
            }
          />

          <MetricKpiCard
            label={isVi ? 'Rủi Ro Carry Trade Nhật (JP 10Y JGB & USD/JPY)' : 'Japan Carry Unwind Risk (10Y JGB & USD/JPY)'}
            value={
              fredMacro?.japan10yYieldPct != null
                ? `${fredMacro.japan10yYieldPct.toFixed(2)}% JP10Y`
                : fredMacro?.usdJpyRate != null
                ? `¥${fredMacro.usdJpyRate.toFixed(2)}`
                : '—'
            }
            delta={
              fredMacro?.usdJpyRate != null
                ? `USD/JPY ¥${fredMacro.usdJpyRate.toFixed(2)}${
                    fredMacro.usdJpy30dChangePct != null
                      ? ` (${fredMacro.usdJpy30dChangePct >= 0 ? '+' : ''}${fredMacro.usdJpy30dChangePct.toFixed(1)}% 30D)`
                      : ''
                  }${
                    fredMacro.japan10y30dChangeBps != null
                      ? ` · JGB ${fredMacro.japan10y30dChangeBps >= 0 ? '+' : ''}${fredMacro.japan10y30dChangeBps}bp`
                      : ''
                  }`
                : undefined
            }
            tone={
              fredMacro?.lynAldenCarryRegime === 'YEN_CARRY_UNWIND_RISK' ||
              fredMacro?.lynAldenCarryRegime === 'DUAL_LIQUIDITY_STRESS'
                ? 'negative'
                : fredMacro?.japan10yYieldPct != null && fredMacro.japan10yYieldPct >= 2.25
                ? 'warning'
                : 'info'
            }
            badgeText={
              fredMacro?.lynAldenCarryRegime === 'YEN_CARRY_UNWIND_RISK' ||
              fredMacro?.lynAldenCarryRegime === 'DUAL_LIQUIDITY_STRESS'
                ? isVi
                  ? 'Cảnh Báo Tháo Yen Carry'
                  : 'Yen Carry Unwind Watch'
                : fredMacro?.japan10yYieldPct != null && fredMacro.japan10yYieldPct >= 2.25
                ? isVi
                  ? 'JP10Y ≥ 2.25% (Theo Dõi)'
                  : 'JP10Y ≥ 2.25% Watch'
                : 'MoF Japan / FRED'
            }
            observedAtUtc={fredMacro?.japan10yDate || fredMacro?.usdJpyDate}
            plainExplanation={
              isVi
                ? 'Theo dõi ngưỡng cảnh báo Lyn Alden khi lợi suất JP10Y > 2.25% kèm đồng Yên tăng giá mạnh (USD/JPY giảm nhanh), dễ kích hoạt tháo gỡ đòn bẩy Yen Carry toàn cầu.'
                : 'Tracks Lyn Alden’s >2.25% JGB 10Y yield risk zone paired with 30D USD/JPY moves for global Yen carry-trade unwind shocks.'
            }
          />
        </div>

        {/* Interactive Chart Section */}
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
              aria-label={isVi ? 'Chọn biểu đồ thanh khoản vĩ mô' : 'Macro chart selector'}
            >
              <button
                type="button"
                role="tab"
                aria-selected={chartTab === 'net_liq'}
                onClick={() => {
                  setChartTab('net_liq');
                  setHoverIdx(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  chartTab === 'net_liq'
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-card)] hover:border-[#2563EB]/40'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isVi
                    ? `1. Thanh Khoản Ròng Fed (${netLiqSeries.length}W)`
                    : `1. Fed Net Liquidity (${netLiqSeries.length}W)`}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chartTab === 'vix'}
                onClick={() => {
                  setChartTab('vix');
                  setHoverIdx(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  chartTab === 'vix'
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-card)] hover:border-[#2563EB]/40'
                }`}
              >
                <BarChart2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {isVi
                    ? `2. Chỉ Số Biến Động CBOE VIX (${vixSeries.length}D)`
                    : `2. CBOE VIX History (${vixSeries.length}D)`}
                </span>
              </button>
            </div>

            {chartTab === 'vix' ? (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 border-t border-dashed border-[#D97706]" />
                  <span>VIX 20 ({isVi ? 'Cảnh giác' : 'Caution'})</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 border-t border-dashed border-[#DC5757]" />
                  <span>VIX 25 ({isVi ? 'Risk-Off' : 'Stress'})</span>
                </span>
              </div>
            ) : (
              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                WALCL − TGA − RRP ($ Trillions)
              </div>
            )}
          </div>

          {/* Hover Inspector Strip */}
          {chartTab === 'net_liq' && activeNetLiqPt && (
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex flex-wrap items-center gap-3">
                <strong className="text-[#2563EB]">{activeNetLiqPt.date}</strong>
                <span>
                  Net Liq: <strong className="text-[var(--text-primary)]">${activeNetLiqPt.netLiqTrillions.toFixed(3)}T</strong>
                </span>
                <span className="text-[var(--text-muted)]">
                  WALCL: ${activeNetLiqPt.walclTrillions.toFixed(3)}T
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
                <span>TGA: ${activeNetLiqPt.tgaBillions.toFixed(1)}B</span>
                <span>RRP: ${activeNetLiqPt.rrpBillions.toFixed(1)}B</span>
                {activeNetLiqPt.bankReservesTrillions > 0 && (
                  <span>Reserves: ${activeNetLiqPt.bankReservesTrillions.toFixed(3)}T</span>
                )}
              </div>
            </div>
          )}

          {chartTab === 'vix' && activeVixPt && (
            <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex items-center gap-3">
                <strong className="text-[#2563EB]">{activeVixPt.date}</strong>
                <span>
                  VIX Close:{' '}
                  <strong
                    className={
                      activeVixPt.value >= 25
                        ? 'text-[#DC5757] dark:text-rose-400'
                        : activeVixPt.value >= 20
                        ? 'text-[#D97706] dark:text-amber-400'
                        : 'text-[#16865C] dark:text-emerald-400'
                    }
                  >
                    {activeVixPt.value.toFixed(2)}
                  </strong>
                </span>
              </div>
              <span className="text-[var(--text-muted)] font-sans">
                {activeVixPt.value >= 25
                  ? isVi
                    ? 'Vùng Sốc Risk-Off (≥25)'
                    : 'Risk-Off Volatility Shock (≥25)'
                  : activeVixPt.value >= 20
                  ? isVi
                    ? 'Vùng Cảnh Giác Biến Động (20–25)'
                    : 'Elevated Volatility (20–25)'
                  : isVi
                  ? 'Môi Trường Biến Động Ổn Định (<20)'
                  : 'Calm Equity Volatility (<20)'}
              </span>
            </div>
          )}

          {/* SVG Body */}
          {chartTab === 'net_liq' ? (
            netLiqChart ? (
              <div className="relative">
                <svg
                  viewBox={`0 0 ${netLiqChart.width} ${netLiqChart.height}`}
                  role="img"
                  aria-label={isVi ? 'Biểu đồ Thanh khoản ròng Fed 52 tuần' : '52-Week Fed Net Liquidity Chart'}
                  className="w-full h-auto block select-none"
                  onMouseMove={(e) => {
                    if (netLiqSeries.length <= 1) {
                      setHoverIdx(0);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const viewX = ((e.clientX - rect.left) / rect.width) * netLiqChart.width;
                    const ratio = Math.max(
                      0,
                      Math.min(1, (viewX - netLiqChart.padL) / Math.max(1, netLiqChart.innerW))
                    );
                    setHoverIdx(Math.round(ratio * (netLiqSeries.length - 1)));
                  }}
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {netLiqChart.yTicks.map((t, idx) => (
                    <g key={idx}>
                      <line
                        x1={netLiqChart.padL}
                        x2={netLiqChart.width - netLiqChart.padR}
                        y1={t.y}
                        y2={t.y}
                        stroke="currentColor"
                        strokeOpacity={0.09}
                        strokeDasharray="3 3"
                      />
                      <text
                        x={netLiqChart.padL - 8}
                        y={t.y + 4}
                        textAnchor="end"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        fill="var(--text-muted)"
                      >
                        ${t.val.toFixed(2)}T
                      </text>
                    </g>
                  ))}
                  <polygon points={netLiqChart.areaPoly} fill="#2563EB" fillOpacity={0.14} />
                  <path
                    d={netLiqChart.linePath}
                    fill="none"
                    stroke="#2563EB"
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {activeIdx !== null && (
                    <line
                      x1={netLiqChart.xAt(activeIdx)}
                      x2={netLiqChart.xAt(activeIdx)}
                      y1={netLiqChart.padT}
                      y2={netLiqChart.padT + netLiqChart.innerH}
                      stroke="#2563EB"
                      strokeOpacity={0.35}
                      strokeDasharray="3 3"
                    />
                  )}
                  {netLiqSeries.map((pt, i) => {
                    const cx = netLiqChart.xAt(i);
                    const cy = netLiqChart.yAt(pt.netLiqTrillions);
                    const isActive = activeIdx === i;
                    return (
                      <g key={pt.date}>
                        {(isActive || i === netLiqSeries.length - 1) && (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isActive ? 5 : 3.5}
                            fill="#2563EB"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                        )}
                        <rect
                          x={cx - Math.max(8, netLiqChart.innerW / Math.max(2, netLiqSeries.length * 2))}
                          y={netLiqChart.padT}
                          width={Math.max(16, netLiqChart.innerW / Math.max(1, netLiqSeries.length))}
                          height={netLiqChart.innerH}
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={() => setHoverIdx(i)}
                        />
                      </g>
                    );
                  })}
                  {netLiqChart.xTicks.map((t) => (
                    <text
                      key={t.i}
                      x={t.x}
                      y={netLiqChart.height - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fill="var(--text-muted)"
                    >
                      {t.label}
                    </text>
                  ))}
                </svg>
                {hoverIdx !== null && netLiqSeries[hoverIdx] && (
                  <div
                    data-testid="fed-netliq-floating-tooltip"
                    className="pointer-events-none absolute z-20 min-w-[175px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
                    style={(() => {
                      const pt = netLiqSeries[hoverIdx];
                      const xPct = (netLiqChart.xAt(hoverIdx) / netLiqChart.width) * 100;
                      const yPct = (netLiqChart.yAt(pt.netLiqTrillions) / netLiqChart.height) * 100;
                      return {
                        ...(xPct > 65
                          ? { right: `${Math.max(3, 100 - xPct + 2).toFixed(1)}%` }
                          : { left: `${Math.min(72, Math.max(5, xPct + 2)).toFixed(1)}%` }),
                        top: `${Math.max(6, Math.min(54, yPct - 8)).toFixed(1)}%`,
                      };
                    })()}
                  >
                    <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
                      {netLiqSeries[hoverIdx].date}
                    </div>
                    <div className="flex justify-between gap-2 text-[#2563EB] dark:text-sky-300 font-bold">
                      <span>Net Liq</span>
                      <span>${netLiqSeries[hoverIdx].netLiqTrillions.toFixed(2)}T</span>
                    </div>
                    <div className="flex justify-between gap-2 text-[var(--text-secondary)]">
                      <span>WALCL</span>
                      <span>${netLiqSeries[hoverIdx].walclTrillions.toFixed(2)}T</span>
                    </div>
                    {netLiqSeries[hoverIdx].tgaBillions != null && (
                      <div className="flex justify-between gap-2 text-[var(--text-muted)]">
                        <span>TGA · RRP</span>
                        <span>
                          ${netLiqSeries[hoverIdx].tgaBillions.toFixed(0)}B · $
                          {(netLiqSeries[hoverIdx].rrpBillions ?? 0).toFixed(0)}B
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Đang chờ chuỗi thanh khoản ròng Fed H.4.1...'
                  : 'Waiting for 52W Fed Net Liquidity H.4.1 series...'}
              </div>
            )
          ) : vixChart ? (
            <div className="relative">
              <svg
                viewBox={`0 0 ${vixChart.width} ${vixChart.height}`}
                role="img"
                aria-label={isVi ? 'Biểu đồ CBOE VIX 90 ngày' : '90-Day CBOE VIX Chart'}
                className="w-full h-auto block select-none"
                onMouseMove={(e) => {
                  if (vixSeries.length <= 1) {
                    setHoverIdx(0);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0) return;
                  const viewX = ((e.clientX - rect.left) / rect.width) * vixChart.width;
                  const ratio = Math.max(
                    0,
                    Math.min(1, (viewX - vixChart.padL) / Math.max(1, vixChart.innerW))
                  );
                  setHoverIdx(Math.round(ratio * (vixSeries.length - 1)));
                }}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* Risk-off zone >= 25 */}
                <rect
                  x={vixChart.padL}
                  y={vixChart.padT}
                  width={vixChart.innerW}
                  height={Math.max(0, vixChart.y25 - vixChart.padT)}
                  fill="#DC5757"
                  fillOpacity={0.08}
                />
                {vixChart.yTicks.map((t, idx) => (
                  <g key={idx}>
                    <line
                      x1={vixChart.padL}
                      x2={vixChart.width - vixChart.padR}
                      y1={t.y}
                      y2={t.y}
                      stroke="currentColor"
                      strokeOpacity={0.09}
                      strokeDasharray="3 3"
                    />
                    <text
                      x={vixChart.padL - 8}
                      y={t.y + 4}
                      textAnchor="end"
                      fontSize="10"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fill="var(--text-muted)"
                    >
                      {t.val.toFixed(0)}
                    </text>
                  </g>
                ))}
                {/* VIX 20 & 25 reference lines */}
                <line
                  x1={vixChart.padL}
                  x2={vixChart.width - vixChart.padR}
                  y1={vixChart.y20}
                  y2={vixChart.y20}
                  stroke="#D97706"
                  strokeOpacity={0.55}
                  strokeDasharray="4 3"
                />
                <line
                  x1={vixChart.padL}
                  x2={vixChart.width - vixChart.padR}
                  y1={vixChart.y25}
                  y2={vixChart.y25}
                  stroke="#DC5757"
                  strokeOpacity={0.65}
                  strokeDasharray="4 3"
                />
                <path
                  d={vixChart.linePath}
                  fill="none"
                  stroke="#DC5757"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {activeIdx !== null && (
                  <line
                    x1={vixChart.xAt(activeIdx)}
                    x2={vixChart.xAt(activeIdx)}
                    y1={vixChart.padT}
                    y2={vixChart.padT + vixChart.innerH}
                    stroke="#DC5757"
                    strokeOpacity={0.35}
                    strokeDasharray="3 3"
                  />
                )}
                {vixSeries.map((pt, i) => {
                  const cx = vixChart.xAt(i);
                  const cy = vixChart.yAt(pt.value);
                  const isActive = activeIdx === i;
                  return (
                    <g key={pt.date}>
                      {(isActive || i === vixSeries.length - 1) && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isActive ? 5 : 3.5}
                          fill={pt.value >= 25 ? '#DC5757' : pt.value >= 20 ? '#D97706' : '#16865C'}
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                        />
                      )}
                      <rect
                        x={cx - Math.max(5, vixChart.innerW / Math.max(2, vixSeries.length * 2))}
                        y={vixChart.padT}
                        width={Math.max(10, vixChart.innerW / Math.max(1, vixSeries.length))}
                        height={vixChart.innerH}
                        fill="transparent"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoverIdx(i)}
                      />
                    </g>
                  );
                })}
                {vixChart.xTicks.map((t) => (
                  <text
                    key={t.i}
                    x={t.x}
                    y={vixChart.height - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fill="var(--text-muted)"
                  >
                    {t.label}
                  </text>
                ))}
              </svg>
              {hoverIdx !== null && vixSeries[hoverIdx] && (
                <div
                  data-testid="vix-floating-tooltip"
                  className="pointer-events-none absolute z-20 min-w-[165px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
                  style={(() => {
                    const pt = vixSeries[hoverIdx];
                    const xPct = (vixChart.xAt(hoverIdx) / vixChart.width) * 100;
                    const yPct = (vixChart.yAt(pt.value) / vixChart.height) * 100;
                    return {
                      ...(xPct > 65
                        ? { right: `${Math.max(3, 100 - xPct + 2).toFixed(1)}%` }
                        : { left: `${Math.min(72, Math.max(5, xPct + 2)).toFixed(1)}%` }),
                      top: `${Math.max(6, Math.min(54, yPct - 8)).toFixed(1)}%`,
                    };
                  })()}
                >
                  <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
                    {vixSeries[hoverIdx].date}
                  </div>
                  <div className="flex justify-between gap-2 font-bold">
                    <span className="text-[var(--text-secondary)]">CBOE VIX</span>
                    <span
                      className={
                        vixSeries[hoverIdx].value >= 25
                          ? 'text-[#DC5757] dark:text-rose-400'
                          : vixSeries[hoverIdx].value >= 20
                            ? 'text-[#D97706] dark:text-amber-400'
                            : 'text-[#16865C] dark:text-emerald-400'
                      }
                    >
                      {vixSeries[hoverIdx].value.toFixed(2)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {isVi
                ? 'Đang chờ chuỗi dữ liệu CBOE VIX 90 ngày...'
                : 'Waiting for 90D CBOE VIX history...'}
            </div>
          )}
        </div>

        <FormulaDisclosure
          summary={
            isVi
              ? 'Công thức Thanh Khoản Ròng Fed & Ý Nghĩa LCLoR / Yield Curve'
              : 'Fed Net Liquidity Formula, LCLoR Reserve Floor & Yield Curve Notes'
          }
        >
          <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
            <p>
              <Activity className="w-3.5 h-3.5 inline mr-1 text-[#2563EB]" aria-hidden="true" />
              <code>Net Liquidity = WALCL (H.4.1 Total Assets) − TGA (WTREGEN / RESPPLLDT_N.WW) − ON RRP (RRPONTSYD / NY Fed Markets)</code>
            </p>
            <p>
              {isVi
                ? '• Khi Kho bạc Mỹ (TGA) rút tiền chi tiêu hoặc Reverse Repo (RRP) giảm xuống, tiền dự trữ thực chảy trở lại hệ thống ngân hàng (Bank Reserves) và thường hỗ trợ tài sản rủi ro như BTC.'
                : '• When the U.S. Treasury spends down TGA or money moves out of RRP, bank reserves expand cleanly — creating a net liquidity tailwind.'}
            </p>
            <p>
              {isVi
                ? '• CBOE VIX lấy trực tiếp từ nguồn chính thức CBOE kết hợp lãi suất H.15 10Y/2Y/3M, NY Fed SOFR / FRED IORB & lợi suất trái phiếu 10Y Nhật Bản (MoF) + USD/JPY (FRED DEXJPUS) — hoàn toàn miễn phí $0/tháng.'
                : '• CBOE VIX, Fed H.15 Treasury yields, NY Fed SOFR − FRED IORB spread, and Japan MoF 10Y JGB + FRED USD/JPY run strictly from official public feeds at $0/month.'}
            </p>
          </div>
        </FormulaDisclosure>
      </div>
    </SectionCard>
  );
};
