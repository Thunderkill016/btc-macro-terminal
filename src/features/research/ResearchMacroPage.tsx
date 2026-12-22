import React, { useMemo, useState } from 'react';
import { BarChart3, FlaskConical, Globe, ShieldCheck } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { computeInstitutionalStrategyTearsheet } from '../../domain/quant/quantEngine';
import { RealReturnBacktester } from './RealReturnBacktester';
import { StatisticalResearchLab } from '../../components/research/institutional/StatisticalResearchLab';
import { PublicForecastLedgerSection } from '../../components/research/PublicForecastLedgerSection';
import { GlobalM2LiquidityTracker } from '../../components/research/GlobalM2LiquidityTracker';
import { UsSpotEtfFlowDashboard } from '../../components/research/UsSpotEtfFlowDashboard';
import { CorporateTreasuryMnavPanel } from '../../components/research/CorporateTreasuryMnavPanel';
import { FedNetLiquidityAndMacroRadar } from '../../components/research/FedNetLiquidityAndMacroRadar';
import { WeeklyOnchainAndCorrelationReport } from '../../components/research/WeeklyOnchainAndCorrelationReport';
import { MacroCatalystStrip } from '../../components/shared/MacroCatalystStrip';
import { LiveNewsFeed } from './LiveNewsFeed';
import {
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

type ResearchSectionId = 'backtest' | 'stat_lab' | 'ledger' | 'macro_news';

export const ResearchMacroPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const isVi = locale === 'vi';
  const [activeSection, setActiveSection] = useState<ResearchSectionId>('backtest');

  const tearsheet = useMemo(() => computeInstitutionalStrategyTearsheet(), []);

  const tabs: Array<{
    id: ResearchSectionId;
    labelVi: string;
    labelEn: string;
    bannerTitleVi: string;
    bannerTitleEn: string;
    descVi: string;
    descEn: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'backtest',
      labelVi: '1. Backtest & SJC',
      labelEn: '1. Backtest & Gold',
      bannerTitleVi: '1. Backtest Lịch Sử & So Sánh SJC',
      bannerTitleEn: '1. Historical Backtest & Tearsheet',
      descVi: 'So sánh mua tích sản Bitcoin với Vàng SJC và Gửi tiết kiệm (đã trừ trượt giá lạm phát).',
      descEn: 'Compare DCA accumulation vs SJC Gold, Bank Savings, and Lump-Sum Buy & Hold.',
      icon: BarChart3,
    },
    {
      id: 'stat_lab',
      labelVi: '2. 10 Kiểm Định',
      labelEn: '2. 10 Stat Tests',
      bannerTitleVi: '2. Phòng Lab 10 Kiểm Định Thống Kê',
      bannerTitleEn: '2. 10-Method Statistical Lab',
      descVi: 'Chạy kiểm định hồi quy OLS, tính dừng ADF, nhân quả Granger, tự tương quan và lưu kết quả.',
      descEn: 'Run OLS regression, ADF stationarity, Granger causality, ACF, and event studies.',
      icon: FlaskConical,
    },
    {
      id: 'ledger',
      labelVi: '3. Sổ Dự Báo',
      labelEn: '3. Forecast Ledger',
      bannerTitleVi: '3. Sổ Dự Báo Bất Biến & Kiểm Chứng',
      bannerTitleEn: '3. Forecast Ledger & Leakage Audit',
      descVi: 'Kiểm chứng Out-of-Sample không nhìn trước tương lai và chuỗi hash SHA-256 trên Cloudflare D1.',
      descEn: 'Zero-lookahead walk-forward audit and SHA-256 hash-chained forecast ledger.',
      icon: ShieldCheck,
    },
    {
      id: 'macro_news',
      labelVi: '4. Vĩ Mô & ETF',
      labelEn: '4. Macro & ETFs',
      bannerTitleVi: '4. Fed Net Liq, VIX, M2, ETF & Tin',
      bannerTitleEn: '4. Fed Liquidity, VIX, M2, ETFs & News',
      descVi: 'Theo dõi thanh khoản ròng Fed (WALCL−TGA−RRP), đường cong 10Y−2Y, CBOE VIX, M2 toàn cầu, các quỹ ETF Mỹ và tin tức chọn lọc.',
      descEn: 'Track True Fed Net Liquidity, 10Y−2Y yield curve, CBOE VIX, Global M2 liquidity, US Spot Bitcoin ETFs, and curated macro news.',
      icon: Globe,
    },
  ];

  const currentTabMeta = tabs.find((t) => t.id === activeSection) || tabs[0];

  return (
    <div className="space-y-6" data-testid="research-macro-page">
      {/* Clean 4-Tab Selector */}
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] p-2 shadow-[var(--shadow-card)]">
        <div
          role="tablist"
          aria-label={isVi ? 'Chuyên mục Nghiên cứu & Vĩ mô' : 'Research & Macro sections'}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={'tab-' + tab.id}
                tabIndex={isSelected ? 0 : -1}
                aria-controls="research-content"
                onKeyDown={event => {
                  const index = tabs.indexOf(tab);
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                    : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
                  if (next < 0) return;
                  event.preventDefault();
                  setActiveSection(tabs[next].id);
                  document.getElementById('tab-' + tabs[next].id)?.focus();
                }}
                aria-selected={isSelected}
                data-testid={`research-tab-${tab.id}`}
                onClick={() => setActiveSection(tab.id)}
                className={`px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2 ${
                  isSelected
                    ? 'bg-[#2563EB] text-white font-bold shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] font-semibold'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isSelected ? 'text-white' : 'text-[#2563EB]'
                  }`}
                />
                <span className="text-xs whitespace-nowrap">{isVi ? tab.labelVi : tab.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" id="research-content" aria-labelledby={'tab-' + activeSection} tabIndex={0} className="space-y-4">
      <div className="audit-note">{isVi ? 'Mô phỏng lịch sử · Cần ngày công bố và phiên bản dữ liệu để xác nhận mô hình đã biết gì tại từng thời điểm. Kết quả chưa phản ánh lợi nhuận sau chi phí thực tế.' : 'Historical simulations need release dates and vintages to establish point-in-time availability. Results do not establish net live returns.'}</div>
      <PlainGuideBanner
        title={isVi ? currentTabMeta.bannerTitleVi : currentTabMeta.bannerTitleEn}
        description={isVi ? currentTabMeta.descVi : currentTabMeta.descEn}
      />

      {/* TAB 1: HISTORICAL BACKTESTER + CAUSAL STRATEGY TEARSHEET */}
      {activeSection === 'backtest' && (
        <div className="space-y-6">
          <RealReturnBacktester />

          <SectionCard
            title={
              isVi
                ? 'So sánh chiến lược · minh họa 24 quý'
                : 'Strategy comparison · 24-quarter illustration'
            }
            subtitle={isVi
              ? 'Chuỗi lợi suất cố định trong mã, lãi suất giả định 1% mỗi quý. Brier cho hướng tăng theo quý. Chưa có bằng chứng ngoài mẫu, chưa tính phí hay trượt giá.'
              : 'Fixed returns in code, assumed 1% quarterly cash yield. Brier evaluates quarterly direction. No verified holdout, fees or slippage.'}
            action={<TrafficLightBadge tone="info">Simulation</TrafficLightBadge>}
          >
            <div
              tabIndex={0}
              role="region"
              aria-label={isVi ? 'Bảng so sánh hiệu quả chiến lược' : 'Strategy tearsheet table'}
              className="quant-table-wrapper"
            >
              <table className="text-xs text-left">
                <thead>
                  <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                    <th className="py-2.5 px-3">{isVi ? 'Chiến lược' : 'Strategy'}</th>
                    <th className="py-2.5 px-3 text-right">
                      {isVi ? 'Hiệu quả / Rủi ro (Sharpe)' : 'Sharpe Ratio'}
                    </th>
                    <th className="py-2.5 px-3 text-right">Sortino</th>
                    <th className="py-2.5 px-3 text-right">
                      {isVi ? 'Sụt giảm tối đa (MaxDD)' : 'Max Drawdown'}
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      {isVi ? 'Vượt trội so với giữ nguyên' : 'Alpha vs Buy & Hold'}
                    </th>
                    <th className="py-2.5 px-3 text-right">Brier Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-card)]">
                  {tearsheet.map((row) => (
                    <tr
                      key={row.id}
                      className={
                        row.isHighlighted
                          ? 'bg-[#2563EB]/[0.05] font-semibold'
                          : 'hover:bg-[var(--bg-elevated)]/60'
                      }
                    >
                      <th className="py-2.5 px-3 font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {isVi ? row.strategyVi : row.strategyEn}
                      </th>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#16865C] tabular-nums">
                        {row.sharpeRatio.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[var(--text-primary)] tabular-nums">
                        {row.sortinoRatio.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#DC5757] tabular-nums">
                        {row.maxDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[#2563EB] tabular-nums">
                        {row.btcAlphaPct >= 0 ? `+${row.btcAlphaPct.toFixed(2)}%` : `${row.btcAlphaPct.toFixed(2)}%`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                        {row.brierScore.toFixed(3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 2: 10 STATISTICAL HYPOTHESIS TESTS */}
      {activeSection === 'stat_lab' && <StatisticalResearchLab />}

      {/* TAB 3: PUBLIC FORECAST LEDGER & WALK-FORWARD AUDIT */}
      {activeSection === 'ledger' && <PublicForecastLedgerSection />}

      {/* TAB 4: FED NET LIQUIDITY, VIX, GLOBAL M2, US SPOT ETF FLOWS & CURATED NEWS */}
      {activeSection === 'macro_news' && (
        <div className="space-y-6">
          <WeeklyOnchainAndCorrelationReport />
          <MacroCatalystStrip isVi={isVi} />
          <FedNetLiquidityAndMacroRadar />
          <div className="space-y-6">
            <GlobalM2LiquidityTracker />
            <UsSpotEtfFlowDashboard />
          </div>
          <CorporateTreasuryMnavPanel />
          <LiveNewsFeed />
        </div>
      )}
      </div>
    </div>
  );
};
