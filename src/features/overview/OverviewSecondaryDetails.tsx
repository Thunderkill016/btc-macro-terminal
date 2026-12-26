import {cycleWindowLabel} from '../../domain/quant/cycleWindowLabel';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { LEVEL_KEYS } from '../../domain/quant/canonicalSnapshot';
import { anchorLabels } from './spotBitcoinBrief';
import { usdLevel } from '../../shared/ui/CanonicalLevels';
import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown } from 'lucide-react';
import {
  TrafficLightBadge,
  type SignalTone,
} from '../../shared/ui/InstitutionalPrimitives';
import { MacroCatalystStrip } from '../../components/shared/MacroCatalystStrip';
import { formatSignedPct } from '../../lib/formatters';
import {
  describeMvrvPlain,
  describeValuationVsFair,
} from '../../lib/plainQuantCopy';
import { navigateToTab } from '../../lib/router';
import { openCatalystDossier } from '../../lib/catalystEvents';
import type { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import type { RealNewsItem } from '../../infrastructure/api/realDataService';
import type {
  ActiveTab,
  LiveFredMacroSnapshot,
} from '../../types';

type LiveAllocation = ReturnType<typeof useLiveV3Allocation>;
type TabKey = 'pillars' | 'faq' | 'macro' | 'news';

export interface OverviewSecondaryDetailsProps {
  isVi: boolean;
  isPro: boolean;
  currency: 'USD' | 'VND';
  hasUsableQuote: boolean;
  canRenderModel: boolean;
  showPrimarySth: boolean;
  score: number;
  fxLabel: string;
  p2pPremiumPct: number;
  btcInSjcGoldTaels: number;
  fredMacro: LiveFredMacroSnapshot | null;
  realNews: RealNewsItem[];
  quantData: LiveAllocation['quantData'];
  unified: LiveAllocation['unified'];
  instDesk: LiveAllocation['instDesk'];
  livePrice: number;
  p2pRate: number;
}

export const OverviewSecondaryDetails: React.FC<OverviewSecondaryDetailsProps> = ({
  isVi,
  isPro,
  currency,
  hasUsableQuote,
  canRenderModel,
  showPrimarySth,
  score,
  fxLabel,
  p2pPremiumPct,
  btcInSjcGoldTaels,
  fredMacro,
  realNews,
  quantData,
  unified,
  instDesk,
  livePrice,
  p2pRate,
}) => {
  const snapshot = useCanonicalSnapshot();

  const [activeTab, setActiveTab] = useState<TabKey>(() => (canRenderModel ? 'pillars' : 'faq'));

  const valCopy = describeValuationVsFair(livePrice, unified.powerLawFairValue, isVi);
  const investor = snapshot?.lenses?.leading.investorBehaviour;
  const multiple = investor?.primary.observation?.value;
  const mvrvCopy = multiple == null ? null : describeMvrvPlain(multiple,isVi);
  const valPct =
    unified.powerLawFairValue > 0
      ? ((livePrice - unified.powerLawFairValue) / unified.powerLawFairValue) * 100
      : 0;
  const mvrvGainPct = multiple == null ? null : Math.round((multiple-1)*100);
  const nupl = investor?.referenceOnly.observation?.value;
  const nuplPct = nupl == null ? null : Math.round(nupl*100);
  const sthUnderWater = showPrimarySth && !!snapshot?.spot && !!snapshot.sth && snapshot.spot.value < snapshot.sth.value;
  const sthLabel = snapshot?.sth
    ? 'STH $'+snapshot.sth.value.toLocaleString('en-US')+' · '+snapshot.sth.asOf.slice(0,10)+(showPrimarySth?'':isVi?' · Trễ':' · Delayed')
    : isVi ? 'STH chưa xác nhận' : 'STH unconfirmed';

  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? !p2pRate ? "—" : `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  const coreQuestions: Array<{
    num: string;
    qVi: string;
    qEn: string;
    aVi: string;
    aEn: string;
    detailVi: string;
    detailEn: string;
    tone: SignalTone;
    targetTab: ActiveTab;
  }> = [
    {
      num: '01',
      qVi: 'Bitcoin hiện đang đắt hay rẻ?',
      qEn: 'Is Bitcoin cheap or expensive today?',
      aVi: hasUsableQuote ? valCopy.headline : 'Thiếu giá',
      aEn: hasUsableQuote ? valCopy.headline : 'No quote',
      detailVi: hasUsableQuote
        ? `Chênh ${formatSignedPct(valPct, 1)} so với Power Law ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Xem nến ngày/tuần đầy đủ trên Thị Trường.`
        : 'Chưa nhận được báo giá Bitcoin hợp lệ.',
      detailEn: hasUsableQuote
        ? `${formatSignedPct(valPct, 1)} vs Power Law ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Inspect full bands on Market.`
        : 'Waiting for a valid Bitcoin quote.',
      tone: hasUsableQuote ? (valPct <= -10 ? 'positive' : valPct <= 20 ? 'info' : 'warning') : 'neutral',
      targetTab: 'candles',
    },
    {
      num: '02',
      qVi: 'Dữ liệu On-Chain & Chu kỳ nói gì?',
      qEn: 'What do On-Chain & Cycles indicate?',
      aVi: mvrvGainPct == null ? 'Chờ đồng bộ' : isPro
        ? 'MVRV − 1: '+formatSignedPct(mvrvGainPct,0)+' · NUPL: '+(nuplPct == null?'—':formatSignedPct(nuplPct,0))
        : mvrvCopy?.headline ?? '—',
      aEn: mvrvGainPct == null ? 'Syncing' : isPro
        ? 'MVRV − 1: '+formatSignedPct(mvrvGainPct,0)+' · NUPL: '+(nuplPct == null?'—':formatSignedPct(nuplPct,0))
        : mvrvCopy?.headline ?? '—',
      detailVi: multiple == null ? '—' : 'MVRV '+multiple.toFixed(2)+'× · '+investor?.primary.observation?.asOf+' · '+sthLabel,
      detailEn: multiple == null ? '—' : 'MVRV '+multiple.toFixed(2)+'× · '+investor?.primary.observation?.asOf+' · '+sthLabel,
      tone: multiple == null ? 'neutral' : sthUnderWater || multiple > 1.5 ? 'warning' : 'positive',
      targetTab: 'models',
    },
    {
      num: '03',
      qVi: 'Đòn bẩy phái sinh có quá nóng?',
      qEn: 'Is leverage overheated?',
      aVi: isVi ? 'Xem mẫu từng sàn' : 'Check venue coverage',
      aEn: 'Check venue coverage',
      detailVi: 'Kiểm tra funding, OI và thanh lý đa sàn ở trang Phái Sinh.',
      detailEn: 'Review multi-venue funding, OI, and liquidations on Derivatives.',
      tone: 'info',
      targetTab: 'derivatives',
    },
    {
      num: '04',
      qVi: 'Khoảng giá theo mô hình 90 ngày?',
      qEn: '90-day model range?',
      aVi: canRenderModel
        ? `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`
        : hasUsableQuote
        ? 'Chờ mô hình'
        : 'Thiếu giá',
      aEn: canRenderModel
        ? `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`
        : hasUsableQuote
        ? 'Syncing model'
        : 'No quote',
      detailVi: 'P10–P90 là dải 80% danh nghĩa từ mô hình OU, P50 là trung vị.',
      detailEn: 'Nominal 80% P10–P90 OU band with P50 median.',
      tone: 'info',
      targetTab: 'quant',
    },
    {
      num: '05',
      qVi: 'Kiểm tra được gì từ SHA-256?',
      qEn: 'What does SHA-256 verify?',
      aVi: isVi ? 'Đối chiếu lô D1' : 'Check D1 batch integrity',
      aEn: 'Check D1 batch integrity',
      detailVi: 'Đối chiếu tính toàn vẹn chuỗi hash, bằng chứng thời gian và giới hạn đối soát giá.',
      detailEn: 'Review hash chain integrity, timestamp evidence, and reconciliation limits.',
      tone: 'info',
      targetTab: 'verify',
    },
  ];

  const tabs: Array<{ key: TabKey; label: string; count?: string }> = [
    { key: 'pillars', label: isVi ? '6 Trụ cột' : '6 Pillars', count: canRenderModel ? `${score}` : undefined },
    { key: 'faq', label: isVi ? '5 Câu hỏi' : '5 Questions' },
    { key: 'macro', label: isVi ? 'Vĩ mô & FX' : 'Macro & FX' },
    { key: 'news', label: isVi ? 'Tin nóng' : 'Live Wire', count: realNews.length ? String(Math.min(realNews.length, 6)) : undefined },
  ];

  return (
    <section
      className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden"
      aria-label={isVi ? 'Phân tích bổ sung' : 'Additional analysis'}
    >
      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label={isVi ? 'Chuyên mục tổng quan' : 'Overview sections'}
        className="flex items-center justify-between sm:justify-start gap-1 px-2 sm:px-3 pt-2.5 pb-2 border-b border-[var(--border-card)] overflow-x-auto"
      >
        {tabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{t.label}</span>
              {t.count && (
                <span
                  className={`px-1 sm:px-1.5 py-0.2 rounded-full text-[9.5px] sm:text-[10px] font-mono tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      <div role="tabpanel" className="p-4">
        {activeTab === 'pillars' && (
          canRenderModel ? (
            <div
              tabIndex={0}
              role="region"
              aria-label={isVi ? 'Bảng chấm điểm 6 trụ cột định lượng' : '6-Pillar Quant Score Table'}
              className="quant-table-wrapper"
            >
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                    <th className="py-2 px-3">{isVi ? 'Trụ cột' : 'Pillar'}</th>
                    <th className="py-2 px-3">{isVi ? 'Chỉ số' : 'Reading'}</th>
                    <th className="py-2 px-3 text-right">{isVi ? 'Điểm' : 'Score'}</th>
                    <th className="py-2 px-3">{isVi ? 'Trạng thái' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-card)]">
                  {(quantData.recentSignals || []).map((sig, idx) => {
                    const pillarNameMap: Record<string, string> = isVi
                      ? {
                          'Mod-AHR999 (Power Law)': 'AHR999 điều chỉnh (Power Law)',
                          'Cointime AVIV & MVRV': 'Cointime AVIV & MVRV',
                          '4-Level Cost Support': 'Hỗ trợ 4 mốc giá vốn',
                          'Miner & ARK Exhaustion': 'Áp lực thợ đào & cạn bán',
                          'Peak-to-Trough Window': 'Chu kỳ đỉnh–đáy (380 ngày)',
                          'Fear & Global M2': 'Tâm lý F&G & M2',
                        }
                      : {};
                    const statusMap: Record<string, string> = isVi
                      ? {
                          '+2.5x BUY': 'Vùng chiết khấu sâu (mô hình)',
                          'DCA VALUE': 'Vùng tích lũy',
                          HOLD: 'Trung tính',
                          UNDERVALUED: 'Dưới giá vốn',
                          'DCA ZONE': 'Vùng DCA',
                          WARM: 'Ấm / cao',
                          CAPITULATION: 'Dưới giá vốn hoạt động',
                          'FLOOR 200W': 'Gần mốc 200 tuần',
                          'DCA LAYER': 'Trên mốc hỗ trợ',
                          EXHAUSTION: 'Tín hiệu cạn bán',
                          NORMAL: 'Bình thường',

                          'EXTREME FEAR': 'Sợ hãi tột độ',
                          INFLOW: 'Dòng tiền vào',
                          NEUTRAL: 'Trung tính',
                        }
                      : {};
                    const rawReading = (sig.value || '--')
                      .replace(/(\d)x\b/g, '$1×')
                      .replace(/\bSMA200:/g, 'MA200D:')
                      .replace(
                        /\$(\d{4,})(\.\d+)?M\b/g,
                        (_m, n: string, d?: string) =>
                          `$${Number(n).toLocaleString('en-US')}${d || ''}M`
                      );
                    const aviv = snapshot?.market?.aviv;
                    const fear = snapshot?.market?.fearGreed;
                    const cycle = sig.indicator === 'Peak-to-Trough Window';
                    const valuation = sig.indicator === 'Cointime AVIV & MVRV';
                    const sentiment = sig.indicator === 'Fear & Global M2';
                    const reading = valuation
                      ? 'AVIV '+(aviv == null ? '—' : aviv.toFixed(2)+'×')+' · MVRV '+(multiple==null ? '—' : multiple.toFixed(2)+'×')+' · NUPL '+(nupl==null?'—':(nupl*100).toFixed(2)+'%')
                      : sentiment ? 'F&G '+(fear ? fear.value+'/100 · '+fear.date : '—')+' · '+rawReading.split(' • ').slice(1).join(' • ')
                      : rawReading;
                    const action = valuation ? (aviv == null ? '—' : aviv <= 0.9 ? 'UNDERVALUED' : aviv <= 1.25 ? 'DCA ZONE' : 'WARM')
                      : sentiment ? (fear ? fear.value <= 25 ? 'EXTREME FEAR' : '—' : '—') : sig.action || '';
                    const statusLabel = cycle ? cycleWindowLabel(quantData.daysSinceCyclePeak,isVi)
                      : statusMap[action] ?? action.replace(/(\d)x\b/g, '$1×');
                    return (
                    <tr key={sig.pillarId || idx} className="hover:bg-[var(--bg-elevated)]/60">
                      <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                        {pillarNameMap[sig.indicator] ?? sig.indicator}
                        <span className="ml-1.5 text-[10px] font-mono text-[var(--text-muted)]">
                          ({sig.weightPct ?? 0}%)
                        </span>
                      </th>
                      <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)] tabular-nums">
                        {sig.indicator === '4-Level Cost Support'
                          ? LEVEL_KEYS.map(key=><div key={key} className="whitespace-nowrap">
                            {anchorLabels[key]} · {usdLevel(snapshot?.levels[key])}
                          </div>)
                          : reading}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                        {Math.round(sig.score ?? 50)}/100
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              (sig.score ?? 50) >= 65
                                ? 'text-[#16865C]'
                                : (sig.score ?? 50) >= 40
                                ? 'text-[#2563EB]'
                                : 'text-[#D97706]'
                            }`}
                          />
                          <span>{statusLabel}</span>
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              {isVi
                ? 'Bảng 6 trụ cột sẽ hiện khi mô hình đồng bộ xong với báo giá hợp lệ.'
                : 'The 6-pillar breakdown appears once the model syncs with a valid quote.'}
            </p>
          )
        )}

        {activeTab === 'faq' && (
          <div data-testid="core-questions-accordion" className="space-y-2">
            {coreQuestions.map((item) => (
              <details
                key={item.num}
                data-testid={`core-question-${item.num}`}
                className="group rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)]/40 open:bg-[var(--bg-elevated)] transition-colors"
              >
                <summary className="list-none cursor-pointer px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 select-none">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] text-[10px] font-mono font-bold text-[var(--text-muted)] shrink-0">
                      {item.num}
                    </span>
                    <span className="text-xs sm:text-[13px] font-semibold text-[var(--text-primary)] leading-snug">
                      {isVi ? item.qVi : item.qEn}
                    </span>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-8 sm:pl-0">
                    <TrafficLightBadge tone={item.tone} showDot={false} wrap>
                      {isVi ? item.aVi : item.aEn}
                    </TrafficLightBadge>
                    <ChevronDown
                      className="w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </div>
                </summary>
                <div className="px-3.5 pb-3 pt-2 border-t border-[var(--border-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                  <p className="min-w-0 flex-1">{isVi ? item.detailVi : item.detailEn}</p>
                  <button
                    type="button"
                    onClick={() => navigateToTab(item.targetTab)}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 hover:bg-[#2563EB]/15 text-[11px] font-bold text-[#2563EB] dark:text-blue-300 transition-colors cursor-pointer self-start sm:self-center"
                  >
                    <span>{isVi ? 'Mở trang phân tích' : 'Open Workspace'}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </details>
            ))}
          </div>
        )}

        {activeTab === 'macro' && (
          <div data-testid="overview-macro-strip" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => navigateToTab('portfolio')}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer tabular-nums"
              >
                {hasUsableQuote ? (
                  <>
                    1 BTC ≈{' '}
                    <strong className="text-[#D97706] dark:text-amber-400">
                      {btcInSjcGoldTaels.toFixed(1)}
                    </strong>{' '}
                    {isVi ? 'lượng SJC' : 'SJC taels'}
                  </>
                ) : (
                  <span>{isVi ? 'SJC · cần báo giá' : 'SJC · quote required'}</span>
                )}
              </button>
              <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                USDT/VND ({fxLabel}):{' '}
                <strong className="text-[var(--text-primary)]">
                  {p2pRate ? Math.round(p2pRate).toLocaleString('vi-VN')+' ₫' : '—'}
                </strong>{' '}
                <span className={p2pPremiumPct > 2.5 ? 'text-[#D97706]' : 'text-[#16865C]'}>
                  ({p2pPremiumPct >= 0 ? '+' : ''}
                  {p2pPremiumPct.toFixed(2)}%)
                </span>
              </span>
              {fredMacro?.fedNetLiquidityTrillions != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  Net Liq:{' '}
                  <strong className="text-[var(--text-primary)]">
                    ${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T
                  </strong>
                  {fredMacro.fedNetLiquidity4wRocPct != null && (
                    <span
                      className={
                        fredMacro.fedNetLiquidity4wRocPct >= 0
                          ? 'text-[#16865C] dark:text-emerald-400'
                          : 'text-[#DC5757] dark:text-rose-400'
                      }
                    >
                      {' '}
                      ({fredMacro.fedNetLiquidity4wRocPct >= 0 ? '+' : ''}
                      {fredMacro.fedNetLiquidity4wRocPct.toFixed(1)}% 4W)
                    </span>
                  )}
                </span>
              )}
              {fredMacro?.yieldCurve10y2yBps != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  10Y−2Y:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {fredMacro.yieldCurve10y2yBps >= 0 ? '+' : ''}
                    {fredMacro.yieldCurve10y2yBps}bp
                  </strong>
                </span>
              )}
              {fredMacro?.us10yYieldPct != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  US10Y: <strong className="text-[var(--text-primary)]">{fredMacro.us10yYieldPct.toFixed(2)}%</strong>
                </span>
              )}
              {fredMacro?.vixIndex != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  VIX:{' '}
                  <strong
                    className={
                      fredMacro.vixIndex >= 25
                        ? 'text-[#DC5757] dark:text-rose-400'
                        : fredMacro.vixIndex >= 20
                        ? 'text-[#D97706] dark:text-amber-400'
                        : 'text-[#16865C] dark:text-emerald-400'
                    }
                  >
                    {fredMacro.vixIndex.toFixed(2)}
                  </strong>
                </span>
              )}
              {fredMacro?.iceDxyIndex != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  DXY: <strong className="text-[var(--text-primary)]">{fredMacro.iceDxyIndex.toFixed(2)}</strong>
                </span>
              )}
              {fredMacro?.xauUsd != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  XAU: <strong className="text-[var(--text-primary)]">${Math.round(fredMacro.xauUsd).toLocaleString('en-US')}</strong>
                </span>
              )}
              {fredMacro?.brentUsd != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  Brent: <strong className="text-[var(--text-primary)]">${fredMacro.brentUsd.toFixed(2)}</strong>
                </span>
              )}
              {fredMacro?.vnIndex != null && (
                <span className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                  VN-Index:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {fredMacro.vnIndex.toLocaleString('en-US', {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}
                  </strong>
                </span>
              )}
            </div>
            <MacroCatalystStrip isVi={isVi} />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => navigateToTab('research')}
                className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer"
              >
                {isVi ? 'Mở trang Nghiên cứu & Vĩ mô →' : 'Open Macro & Research →'}
              </button>
            </div>
          </div>
        )}

        {activeTab === 'news' && (
          <div className="space-y-3">
            {realNews.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {realNews.slice(0, 6).map((item, idx) => (
                  <div
                    key={item.id || idx}
                    role="button"
                    tabIndex={0}
                    onClick={() => openCatalystDossier(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openCatalystDossier(item);
                      }
                    }}
                    className="block rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 p-3 transition-colors cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono text-[var(--text-muted)] mb-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[var(--text-primary)]">
                          {item.source || 'Wire'}
                        </span>
                        {item.impactLevel === 'HIGH' && (
                          <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold">
                            HIGH
                          </span>
                        )}

                      </div>
                      <span className="text-[10px] font-semibold text-[#2563EB]">
                        {isVi ? 'Phân tích →' : 'Analyze →'}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2">
                      {isVi && item.titleVi ? item.titleVi : item.title}
                    </div>
                    {isVi && item.titleVi && item.titleVi !== item.title &&
                      <div lang="en" className="mt-1 text-xs text-[var(--text-secondary)]">{item.title}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">
                {isVi ? 'Chưa có tin nóng mới.' : 'No live headlines yet.'}
              </p>
            )}
            <div className="flex items-center justify-end gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => navigateToTab('research')}
                className="text-[#2563EB] hover:underline cursor-pointer"
              >
                {isVi ? 'Xem toàn bộ →' : 'View all →'}
              </button>
              <a
                href="https://thunderfeed.thunderkill016.workers.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
              >
                ThunderFeed ↗
              </a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
