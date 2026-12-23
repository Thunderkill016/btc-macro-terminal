import React, { useMemo } from 'react';
import { BookOpen, Compass } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { describeCycleScore } from '../../lib/plainQuantCopy';
import { buildCrossAssetCorrelationMatrix } from '../../lib/crossAssetCorrelation';
import { formatSignedPct } from '../../lib/formatters';
import { SectionCard, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

export const WeeklyOnchainAndCorrelationReport: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const ticker = useTerminalStore((s) => s.ticker);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const stablecoinLiquidity = useTerminalStore((s) => s.stablecoinLiquidity);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const instDerivatives = useTerminalStore((s) => s.institutionalDerivatives);
  const deribitOptions = useTerminalStore((s) => s.deribitOptions);
  const realPrices = useTerminalStore((s) => s.realPrices);
  const candles = useTerminalStore((s) => s.candles);
  const { quantData, unified, v3Allocation, v61HardGate } = useLiveV3Allocation();

  const isVi = locale === 'vi';

  const matrixRows = useMemo(
    () =>
      buildCrossAssetCorrelationMatrix({
        candles,
        fredMacro,
        stablecoinLiquidity,
        macro,
        realPrices,
      }),
    [candles, fredMacro, stablecoinLiquidity, macro, realPrices]
  );

  // Unified canonical valuation SSOT (identical to /, /onchain, and CatalystAnalysisDrawer)
  const canonicalScore = Math.round(quantData.masterScore);
  const canonicalMult = v3Allocation.valuationMultiplier;
  const scoreMeta = describeCycleScore(canonicalScore, isVi);
  const canonicalZoneLabel = scoreMeta.badge || scoreMeta.verdict || (isVi ? 'Tích lũy' : 'Accumulation');
  const mvrv = unified.mvrv;
  const sthCostBasis = unified.sthCostBasis;
  const sma200w = unified.floorSma200w;
  const etf7d = macro.etfNetInflow7dUsd;
  const weeklyMinerSupplyUsdM = (3150 * ticker.price) / 1e6; // ~450 BTC/day post-halving
  const etfVsMinerRatio = etf7d != null && weeklyMinerSupplyUsdM > 0 ? etf7d / weeklyMinerSupplyUsdM : null;
  const oiUsd = instDerivatives?.summary?.aggregated_oi_usd ?? derivatives.openInterestUsd;
  const funding8hPct =
    instDerivatives?.summary?.avg_funding_8h_pct ??
    (Number.isFinite(derivatives.fundingRate) ? derivatives.fundingRate * 100 : null);

  const verdictTone = !v61HardGate || v61HardGate.isHardGateLocked
    ? 'warning'
    : canonicalScore >= 65
    ? 'positive'
    : canonicalScore >= 40
    ? 'info'
    : 'warning';

  const thesisParagraph = isVi
    ? `Ở mức giá Spot $${Math.round(ticker.price).toLocaleString('en-US')} (${formatSignedPct(ticker.change24h)}/24h), mô hình hội tụ 6 trụ cột chấm ${canonicalScore}/100 (${canonicalZoneLabel}). ${
        sma200w > 0 ? `Giá hiện ${ticker.price >= sma200w ? 'nằm trên' : 'dưới'} đường trung bình 200 tuần ($${Math.round(sma200w).toLocaleString('en-US')}) khoảng ${formatSignedPct(((ticker.price - sma200w) / sma200w) * 100)}.` : ''
      } Hệ số phân bổ Hard Gate v6.1 đề xuất ${canonicalMult.toFixed(2)}× mức DCA cơ sở.`
    : `At $${Math.round(ticker.price).toLocaleString('en-US')} (${formatSignedPct(ticker.change24h)}/24h), the 6-Pillar model reads ${canonicalScore}/100 (${canonicalZoneLabel}). Hard Gate v6.1 sets sizing at ${canonicalMult.toFixed(2)}× baseline DCA.`;

  const liquidityParagraph = isVi
    ? `Thanh khoản ròng Fed (WALCL − TGA − RRP) đạt ${
        fredMacro?.fedNetLiquidityTrillions != null ? `$${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T` : 'chờ đồng bộ'
      }${fredMacro?.fedNetLiquidity4wRocPct != null ? ` (Δ4 tuần: ${formatSignedPct(fredMacro.fedNetLiquidity4wRocPct)})` : ''}, cung tiền US M2 YoY ${macro.globalM2YoY.toFixed(2)}%, VIX ở mức ${
        fredMacro?.vixIndex != null ? fredMacro.vixIndex.toFixed(2) : '—'
      }. ${
        stablecoinLiquidity
          ? `Tổng cung Stablecoin đạt $${stablecoinLiquidity.totalSupplyBillionsUsd.toFixed(1)}B (${formatSignedPct(stablecoinLiquidity.change30dPct)} trong 30 ngày — chế độ ${stablecoinLiquidity.regime}).`
          : ''
      }`
    : `Fed Net Liquidity reads ${
        fredMacro?.fedNetLiquidityTrillions != null ? `$${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T` : 'pending'
      }, US M2 YoY ${macro.globalM2YoY.toFixed(2)}%, and CBOE VIX at ${fredMacro?.vixIndex?.toFixed(2) ?? '—'}.`;

  const onchainParagraph = isVi
    ? `Chỉ số định giá MVRV đang ở mức ${mvrv != null ? `${mvrv.toFixed(2)}×` : '—'}${
        sthCostBasis != null
          ? `, trong khi giá vốn nhóm nắm giữ ngắn hạn (STH) quanh $${Math.round(sthCostBasis).toLocaleString('en-US')} (${ticker.price >= sthCostBasis ? 'vùng hỗ trợ lời ngắn hạn' : 'vùng kháng cự hòa vốn ngắn hạn'}).`
          : '.'
      } ${etf7d == null ? 'Chưa xác nhận dòng tiền ETF 7 ngày.' : `Trong 7 ngày qua, dòng tiền US Spot ETF đạt ${etf7d >= 0 ? '+' : ''}${etf7d.toFixed(1)}M USD so với ~3.150 BTC phát hành thợ đào (~$${weeklyMinerSupplyUsdM.toFixed(0)}M/tuần)${
        etfVsMinerRatio != null
          ? ` — tỷ lệ hấp thụ ETF/Thợ đào là ${etfVsMinerRatio.toFixed(2)}×.`
          : '.'
      }`}`
    : `MVRV sits at ${mvrv?.toFixed(2) ?? '—'}× with 7D US Spot ETF flows at ${etf7d == null ? 'N/A' : etf7d.toFixed(1) + 'M USD'} vs ~$${weeklyMinerSupplyUsdM.toFixed(0)}M/week in miner issuance.`;

  const derivativesParagraph = isVi
    ? `Tổng Open Interest hợp nhất đạt $${(oiUsd / 1e9).toFixed(2)}B, Funding Rate trung bình 8h là ${
        funding8hPct != null ? `${funding8hPct >= 0 ? '+' : ''}${funding8hPct.toFixed(4)}%` : '—'
      }. ${
        deribitOptions
          ? `Trên thị trường quyền chọn Deribit, chỉ số DVOL ở ${deribitOptions.dvolIndex.toFixed(1)}, Max Pain $${Math.round(deribitOptions.maxPainStrikeUsd).toLocaleString('en-US')} và 25Δ Put/Call Skew ${deribitOptions.putCall25DeltaSkewPct.toFixed(1)}%.`
          : ''
      } ${
        funding8hPct != null && funding8hPct > 0.025
          ? 'Cảnh báo: đòn bẩy Long đang nóng — tránh FOMO lệnh Market.'
          : 'Đòn bẩy phái sinh hiện ở vùng kiểm soát được, ưu tiên lệnh Limit theo các mốc hỗ trợ.'
      }`
    : `Aggregated OI stands at $${(oiUsd / 1e9).toFixed(2)}B with 8h funding at ${
        funding8hPct != null ? `${funding8hPct.toFixed(4)}%` : '—'
      }.`;

  return (
    <div className="space-y-6">
      {/* Part A: Glassnode-style Executive Weekly Synthesis */}
      <SectionCard
        title={
          isVi
            ? 'Báo Cáo Tổng Hợp On-Chain & Vĩ Mô Tuần (Glassnode Standard)'
            : 'Weekly On-Chain & Macro Executive Synthesis'
        }
        subtitle={
          isVi
            ? 'Tổng hợp tự động từ dữ liệu thật D1/API: Định giá Chu kỳ, Thanh khoản Fed, Hấp thụ ETF vs Thợ đào và Phái sinh.'
            : 'Deterministically synthesized from live Spot, MVRV, Fed Net Liquidity, ETF flows & 11-venue derivatives.'
        }
        action={
          <TrafficLightBadge tone={verdictTone}>
            {canonicalScore}/100 · {canonicalMult.toFixed(2)}× DCA
          </TrafficLightBadge>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed">
          {[
            { num: '1. Luận điểm Cốt lõi & Vị thế Chu kỳ', text: thesisParagraph },
            { num: '2. Thanh khoản Vĩ mô & Stablecoin', text: liquidityParagraph },
            { num: '3. Định giá On-Chain & ETF vs Thợ đào', text: onchainParagraph },
            { num: '4. Phái sinh, Quyền chọn & Kết luận Vốn', text: derivativesParagraph },
          ].map((block) => (
            <article
              key={block.num}
              className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                <BookOpen className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
                <span>{block.num}</span>
              </div>
              <p className="text-[var(--text-secondary)]">{block.text}</p>
            </article>
          ))}
        </div>
      </SectionCard>

      {/* Part B: Koyfin-style Cross-Asset Correlation Matrix */}
      {matrixRows.length > 0 && (
        <SectionCard
          title={
            isVi
              ? 'Ma Trận Tương Quan Liên Tài Sản (Koyfin Standard)'
              : 'Cross-Asset Correlation & Regime Matrix'
          }
          subtitle={
            isVi
              ? 'Tính toán trực tiếp hệ số Pearson r trên chuỗi ngày/tuần khớp mốc (và biến động 30N thực tế đối với chỉ số vĩ mô).'
              : 'Empirical Pearson r over aligned live windows plus 30D macro directional benchmarks.'
          }
          action={
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)]">
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              {matrixRows.length} cặp
            </span>
          }
        >
          <div className="quant-table-wrapper" tabIndex={0} role="region" aria-label="Bảng tương quan liên tài sản">
            <table className="text-xs text-left w-full">
              <thead>
                <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3">{isVi ? 'Biến số đối chiếu vs BTC' : 'Asset / Driver vs BTC'}</th>
                  <th className="py-2.5 px-3 text-right">{isVi ? 'Cửa sổ' : 'Window'}</th>
                  <th className="py-2.5 px-3 text-right">{isVi ? 'Hệ số / Giá trị' : 'Value'}</th>
                  <th className="py-2.5 px-3">{isVi ? 'Chế độ' : 'Regime'}</th>
                  <th className="py-2.5 px-3">{isVi ? 'Diễn giải thực chiến' : 'Interpretation'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {matrixRows.map((row) => (
                  <tr key={row.id} className="hover:bg-[var(--bg-elevated)]/60">
                    <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {row.assetLabelVi}
                    </th>
                    <td className="py-2.5 px-3 text-right font-mono text-[var(--text-muted)] whitespace-nowrap">
                      {row.windowLabel}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                        row.tone === 'positive'
                          ? 'text-[#16865C]'
                          : row.tone === 'negative'
                          ? 'text-[#DC5757]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {row.valueText}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <TrafficLightBadge tone={row.tone}>{row.regimeLabelVi}</TrafficLightBadge>
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{row.interpretationVi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
    </div>
  );
};
