import React, { useMemo } from 'react';
import { Building2 } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { computeCorporateTreasuryMnav } from '../../domain/quant/etfAndTreasuryMetrics';
import { SectionCard, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

export const CorporateTreasuryMnavPanel: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const tickerPrice = useTerminalStore((s) => s.ticker.price);
  const isVi = locale === 'vi';

  const treasuries = useMemo(() => computeCorporateTreasuryMnav(tickerPrice), [tickerPrice]);
  const mstr = treasuries[0];

  return (
    <SectionCard
      title={
        <span data-testid="mstr-treasury-mnav-card" className="inline-flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
          <span>
            {isVi
              ? 'Kho Bạc Doanh Nghiệp Bitcoin (MSTR / Public Treasury mNAV)'
              : 'Corporate Bitcoin Treasuries & MSTR mNAV Valuation'}
          </span>
        </span>
      }
      subtitle={
        isVi
          ? 'Định giá bội số mNAV (Enterprise Value / Giá trị BTC nắm giữ trực tiếp theo Spot live) từ báo cáo công khai SEC 8-K / 10-Q.'
          : 'Live multiple-to-Bitcoin-NAV (EV / Direct BTC Holdings at live Spot) tracked from public SEC 8-K / 10-Q filings.'
      }
      action={
        mstr ? (
          <TrafficLightBadge tone={mstr.mNavMultiple >= 2.2 ? 'warning' : 'info'}>
            MSTR mNAV: {mstr.mNavMultiple.toFixed(2)}× ({mstr.premiumPct >= 0 ? '+' : ''}
            {mstr.premiumPct.toFixed(0)}%)
          </TrafficLightBadge>
        ) : undefined
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--border-card)] text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
              <th className="py-2 px-3">{isVi ? 'Mã / Doanh nghiệp' : 'Ticker / Company'}</th>
              <th className="py-2 px-3 text-right">{isVi ? 'Lượng nắm giữ' : 'BTC Holdings'}</th>
              <th className="py-2 px-3 text-right">BTC NAV (Spot)</th>
              <th className="py-2 px-3 text-right">EV</th>
              <th className="py-2 px-3 text-right">mNAV</th>
              <th className="py-2 px-3">{isVi ? 'Nguồn hồ sơ' : 'Filing Source'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-card)]">
            {treasuries.map((row) => (
              <tr key={row.ticker} className="hover:bg-[var(--bg-elevated)]/60">
                <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                  <span className="font-mono font-bold text-[#2563EB] dark:text-blue-400 mr-1.5">
                    {row.ticker}
                  </span>
                  <span>{row.companyName}</span>
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                  {row.btcHoldings.toLocaleString('en-US')} BTC
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                  ${(row.btcNavUsd / 1e9).toFixed(2)}B
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                  ${(row.enterpriseValueUsd / 1e9).toFixed(2)}B
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                  <span
                    className={
                      row.mNavMultiple >= 2.2
                        ? 'text-[#D97706] dark:text-amber-400'
                        : 'text-[#16865C] dark:text-emerald-400'
                    }
                  >
                    {row.mNavMultiple.toFixed(2)}×
                  </span>
                </td>
                <td className="py-2.5 px-3 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                  {row.filingProvenance}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
};
