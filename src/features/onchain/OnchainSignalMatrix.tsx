import { matrixEligibility, soprStatus } from './observation';
import React, { useMemo } from 'react';
import { ShieldCheck } from 'lucide-react';
import type {
  HybridOnchainResponse,
  InstitutionalOnchainFlowsResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import { SectionCard, SignalTone, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

interface OnchainSignalMatrixProps {
  isVi: boolean;
  now?: number;
  freshSpot?: boolean;
  onchainData: HybridOnchainResponse | null;
  flows: InstitutionalOnchainFlowsResponse | null;
  livePrice: number;
  liveNuplPct: number;
  trueMarketMean: number;
  sthCostBasis: number;
  onAskAi?: () => void;
}

interface MatrixRow {
  id: string;
  nameVi: string;
  nameEn: string;
  currentText: string;
  bottomRule: string;
  topRule: string;
  status: 'EXCLUDED' | 'VALUE' | 'NEUTRAL' | 'PRESSURE' | 'OVERHEAT';
  statusLabelOverrideVi?: string;
  statusLabelOverrideEn?: string;
  triggers30d: string;
  sparkline: number[];
  noteVi: string;
  noteEn: string;
}

const STATUS_STROKE: Record<MatrixRow['status'], string> = {
  EXCLUDED: '#64748B',
  VALUE: '#16865C',
  OVERHEAT: '#DC5757',
  PRESSURE: '#D97706',
  NEUTRAL: '#64748B',
};

const MiniSparkline30d: React.FC<{ values: number[]; status: MatrixRow['status'] }> = ({
  values,
  status,
}) => {
  const finite = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const stroke = STATUS_STROKE[status];
  if (finite.length < 2) {
    return (
      <span
        data-testid="onchain-sparkline-svg"
        className="inline-flex items-center justify-center w-[84px] h-[24px] text-[10px] font-mono text-[var(--text-muted)]"
      >
        —
      </span>
    );
  }
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const span = Math.max(1e-6, max - min);
  const W = 84;
  const H = 24;
  const padX = 3;
  const padY = 3;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const points = finite.map((v, idx) => {
    const x = padX + (idx / (finite.length - 1)) * innerW;
    const y = padY + innerH - ((v - min) / span) * innerH;
    return { x, y };
  });
  const d = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const last = points[points.length - 1];
  return (
    <svg
      data-testid="onchain-sparkline-svg"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
      className="inline-block overflow-visible"
    >
      <title>{`Min ${min.toFixed(2)} · Max ${max.toFixed(2)} · Latest ${finite[finite.length - 1].toFixed(2)}`}</title>
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={last.x} cy={last.y} r="2.3" fill={stroke} />
    </svg>
  );
};

export const OnchainSignalMatrix: React.FC<OnchainSignalMatrixProps> = ({
  isVi,
  onchainData,
  flows,
  livePrice,
  liveNuplPct,
  trueMarketMean,
  sthCostBasis,
  onAskAi, now = Date.now(), freshSpot = false,
}) => {
  const info = soprStatus(onchainData, now, isVi);
  const rows = useMemo<MatrixRow[]>(() => {
    const metrics = onchainData?.metrics || [];
    const hist30 = (onchainData?.history || []).slice(-30);
    const findVal = (key: string) => metrics.find((m) => m.key === key)?.value ?? null;

    const mvrvZ = findVal('mvrv_zscore');
    const puell = findVal('puell_multiple') ?? findVal('miner_reserve_btc');
    const aviv =
      onchainData?.cointime_utxo?.avivRatio ??
      (livePrice > 0 && trueMarketMean > 0 ? Number((livePrice / trueMarketMean).toFixed(2)) : null);
    const sthRatio = livePrice > 0 && sthCostBasis > 0 ? livePrice / sthCostBasis : null;
    const cb24 = flows?.coinbasePremium?.avg24hPct ?? null;
    const ssr = flows?.stablecoinSsr?.ssr ?? null;
    const stable30d = flows?.stablecoinSsr?.change30dPct ?? null;

    const mvrv30dHits = hist30.filter((h) => h.mvrv_zscore < 0.5).length;
    const nupl30dHits = hist30.filter((h) => h.nupl < 0.25).length;
    const puell30dHits = hist30.filter((h) => h.puell_multiple != null && h.puell_multiple < 0.7).length;
    const n30 = hist30.length || 30;

    const mvrvSpark = hist30.map((h) => h.mvrv_zscore).filter(Number.isFinite);
    const nuplSpark = hist30.map((h) => h.nupl * 100).filter(Number.isFinite);
    const puellSpark = hist30
      .map((h) => h.puell_multiple)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const avivSpark =
      trueMarketMean > 0
        ? hist30
            .map((h) => (h.price_usd != null ? h.price_usd / trueMarketMean : null))
            .filter((v): v is number => v != null && Number.isFinite(v))
        : [];
    const sthSpark =
      sthCostBasis > 0
        ? hist30
            .map((h) => (h.price_usd != null ? h.price_usd / sthCostBasis : null))
            .filter((v): v is number => v != null && Number.isFinite(v))
        : [];
    const cbSpark = (flows?.coinbasePremium?.hourly168 || [])
      .slice(-24)
      .map((p) => p.premiumPct)
      .filter(Number.isFinite);
    const ssrSpark =
      ssr != null && livePrice > 0
        ? hist30
            .map((h) => (h.price_usd != null && h.price_usd > 0 ? ssr * (h.price_usd / livePrice) : null))
            .filter((v): v is number => v != null && Number.isFinite(v))
        : [];

    const candidates: MatrixRow[] = [
      {
        id: 'mvrv_z',
        nameVi: 'MVRV Z-Score (1Y Rolling — Nội bộ đối chiếu)',
        nameEn: 'MVRV Z-Score (1Y Rolling — Internal Cross-Check)',
        currentText: mvrvZ != null ? `${mvrvZ.toFixed(2)}σ` : '—',
        bottomRule: '< 0.50σ',
        topRule: '> 2.50σ',
        status: mvrvZ != null && mvrvZ < 0.5 ? 'VALUE' : mvrvZ != null && mvrvZ > 2.5 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: `${mvrv30dHits}/${n30}d`,
        sparkline: mvrvSpark,
        noteVi: 'Vốn hóa tiệm cận giá vốn thực tế mạng lưới',
        noteEn: 'Market cap compression toward aggregate realized cost',
      },
      {
        id: 'nupl',
        nameVi: 'NUPL Tức Thời (Theo Giá Spot)',
        nameEn: 'Live Spot-Implied NUPL',
        currentText: `${liveNuplPct >= 0 ? '+' : ''}${liveNuplPct}%`,
        bottomRule: '< +25%',
        topRule: '> +60%',
        status: liveNuplPct < 25 ? 'VALUE' : liveNuplPct > 60 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: `${nupl30dHits}/${n30}d`,
        sparkline: nuplSpark,
        noteVi: 'Biên lãi ròng toàn mạng thấp — ít áp lực chốt lời',
        noteEn: 'Modest unrealized profit reduces distribution pressure',
      },
      {
        id: 'puell',
        nameVi: 'Puell Multiple (Thợ Đào)',
        nameEn: 'Puell Multiple (Miners)',
        currentText: puell != null ? `${puell.toFixed(2)}×` : '—',
        bottomRule: '< 0.70×',
        topRule: '> 2.20×',
        status: puell != null && puell < 0.7 ? 'VALUE' : puell != null && puell > 2.2 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: `${puell30dHits}/${n30}d`,
        sparkline: puellSpark,
        noteVi: 'Doanh thu thợ đào so với trung bình 365 ngày',
        noteEn: 'Daily miner USD issuance relative to 365-day mean',
      },
      {
        id: 'sopr',
        nameVi: info.proxy ? 'Proxy Δ vốn thực hiện' : 'SOPR toàn mạng',
        nameEn: info.proxy ? 'Realized cap Δ proxy' : 'Network SOPR',
        currentText: info.value?.toFixed(4) ?? '—',
        bottomRule: info.eligible ? '< 1.000' : '—',
        topRule: info.eligible ? '> 1.050' : '—',
        status: info.status,
        triggers30d: '—',
        sparkline: [],
        noteVi: info.detail, noteEn: info.detail,
      },
      {
        id: 'aviv',
        nameVi: 'Cointime AVIV (Spot / True Market Mean)',
        nameEn: 'Cointime AVIV (Spot / TMM)',
        currentText: aviv != null ? `${aviv.toFixed(2)}×` : '—',
        bottomRule: '< 0.95×',
        topRule: '> 1.75×',
        status: aviv != null && aviv < 0.95 ? 'VALUE' : aviv != null && aviv > 1.75 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: aviv != null && aviv < 0.95 ? (isVi ? 'Đang kích hoạt' : 'Active') : '—',
        sparkline: avivSpark,
        noteVi: 'Dưới 1.0 nghĩa là giá thấp hơn giá vốn nhà đầu tư hoạt động',
        noteEn: 'Sub-1.0 trades below active-investor Cointime cost basis',
      },
      {
        id: 'sth',
        nameVi: 'Tỷ Số STH Cost Basis (155 Ngày)',
        nameEn: 'STH Cost Basis Ratio (155D)',
        currentText: sthRatio != null ? `${sthRatio.toFixed(2)}×` : '—',
        bottomRule: '< 0.95×',
        topRule: '> 1.35×',
        status: sthRatio != null && sthRatio < 0.95 ? 'VALUE' : sthRatio != null && sthRatio > 1.35 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: sthRatio != null && sthRatio < 0.95 ? (isVi ? 'Đang chiết khấu' : 'Discounted') : '—',
        sparkline: sthSpark,
        noteVi: 'Nhóm mua ngắn hạn đang lỗ — vùng chiết khấu gom dần',
        noteEn: 'Recent buyers underwater — historically favorable DCA band',
      },
      {
        id: 'cb_prem',
        nameVi: 'Coinbase Premium Index (TB 24H)',
        nameEn: 'Coinbase Premium Index (24H Avg)',
        currentText: cb24 != null ? `${cb24 >= 0 ? '+' : ''}${cb24.toFixed(3)}%` : '—',
        bottomRule: '> +0.025%',
        topRule: '< -0.025%',
        status: cb24 != null && cb24 >= 0.025 ? 'VALUE' : cb24 != null && cb24 <= -0.025 ? 'PRESSURE' : 'NEUTRAL',
        statusLabelOverrideVi:
          cb24 != null && cb24 >= 0.025
            ? 'Cầu Mỹ Đỡ Giá'
            : cb24 != null && cb24 <= -0.025
            ? 'Áp Lực Bán Mỹ'
            : undefined,
        statusLabelOverrideEn:
          cb24 != null && cb24 >= 0.025
            ? 'US Spot Bid'
            : cb24 != null && cb24 <= -0.025
            ? 'US Discount'
            : undefined,
        triggers30d: flows?.coinbasePremium
          ? `${flows.coinbasePremium.positiveHours24h}/${flows.coinbasePremium.totalHours24h}h`
          : '—',
        sparkline: cbSpark,
        noteVi: 'Premium dương xác nhận dòng vốn tổ chức Mỹ đang đỡ giá; âm phản ánh áp lực bán phiên Mỹ',
        noteEn: 'Positive premium confirms US institutional spot bidding; negative signals US sell pressure',
      },
      {
        id: 'ssr',
        nameVi: 'Stablecoin Supply Ratio (SSR)',
        nameEn: 'Stablecoin Supply Ratio (SSR)',
        currentText: ssr != null ? `${ssr.toFixed(2)}×` : '—',
        bottomRule: '≤ 6.2×',
        topRule: '≥ 10.5×',
        status:
          (ssr != null && ssr <= 6.2) || (stable30d != null && stable30d >= 2.0)
            ? 'VALUE'
            : ssr != null && ssr >= 10.5
            ? 'OVERHEAT'
            : 'NEUTRAL',
        triggers30d:
          stable30d != null ? `30D ${stable30d >= 0 ? '+' : ''}${stable30d.toFixed(1)}%` : '—',
        sparkline: ssrSpark,
        noteVi: 'Sức mua Stablecoin dồi dào so với vốn hóa Bitcoin',
        noteEn: 'Relative global stablecoin purchasing power vs BTC cap',
      },
    ];
    const eligible = matrixEligibility(onchainData, flows, now, freshSpot);
    return candidates.map((row, index) => eligible[index] ? row : {
      ...row, status: 'EXCLUDED', currentText: row.id === 'sopr' ? row.currentText : '—',
      statusLabelOverrideVi: 'Không tính', statusLabelOverrideEn: 'Excluded',
      noteVi: 'Thiếu, trễ hoặc chưa xác minh', noteEn: 'Missing, delayed or unverified',
    });
  }, [now, freshSpot, info.detail, info.status, info.eligible, info.proxy, info.value, onchainData, flows, livePrice, liveNuplPct, trueMarketMean, sthCostBasis, isVi]);

  const included = rows.filter(r => r.status !== 'EXCLUDED').length;
  const valueCount = rows.filter((r) => r.status === 'VALUE').length;
  const overheatCount = rows.filter((r) => r.status === 'OVERHEAT').length;

  return (
    <SectionCard
      title={
        isVi
          ? 'Lưới Tín Hiệu Đáy / Đỉnh On-Chain (Checkonchain Signal Matrix)'
          : 'On-Chain Bottom & Top Signal Matrix (8 Institutional Indicators)'
      }
      subtitle={
        isVi
          ? 'Tổng hợp tự động 8 chỉ báo On-Chain & Dòng tiền tổ chức cùng tần suất kích hoạt trong 30 ngày gần nhất.'
          : 'Automated matrix across 8 on-chain & capital-flow indicators with trailing 30-day trigger frequency.'
      }
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <TrafficLightBadge tone={valueCount >= 4 ? 'positive' : 'info'} showDot={false}>
            <ShieldCheck className="w-3 h-3" /> {included ? valueCount + '/' + included : '—'} {isVi ? 'Vùng Giá Trị' : 'Value Signals'}
          </TrafficLightBadge>
          <TrafficLightBadge tone={overheatCount >= 3 ? 'negative' : 'neutral'} showDot={false}>
            {included ? overheatCount + '/' + included : '—'} {isVi ? 'Cảnh Báo Nóng' : 'Top Warnings'}
          </TrafficLightBadge>
        </div>
      }
      onAskAi={onAskAi}
      askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
    >
      <div data-testid="sopr-status" className="mb-3 text-xs leading-relaxed break-words">
        <strong>{included}/8 {isVi ? 'đủ điều kiện' : 'eligible'}</strong> · {info.detail}
      </div>
      <div className="quant-table-wrapper">
        <table
          data-testid="onchain-sparkline-table"
          className="w-full text-left border-collapse text-xs min-w-[740px]"
        >
          <thead>
            <tr className="border-b border-[var(--border-card)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
              <th className="py-2.5 pr-3 font-bold">{isVi ? 'Chỉ Báo On-Chain' : 'Indicator'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Xu hướng 30D' : '30D Sparkline'}</th>
              <th className="py-2.5 px-3 font-bold text-right">{isVi ? 'Hiện Tại' : 'Current'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Ngưỡng Tích Lũy' : 'Value Rule'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Ngưỡng Nóng' : 'Overheat Rule'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Kích Hoạt 30D' : '30D Triggers'}</th>
              <th className="py-2.5 pl-3 font-bold text-right">{isVi ? 'Trạng Thái' : 'Status'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-card)]">
            {rows.map((r) => {
              const tone: SignalTone =
                r.status === 'VALUE'
                  ? 'positive'
                  : r.status === 'OVERHEAT'
                  ? 'negative'
                  : r.status === 'PRESSURE'
                  ? 'warning'
                  : 'neutral';
              const statusLabel = isVi
                ? r.statusLabelOverrideVi ??
                  (r.status === 'VALUE'
                    ? 'Vùng Giá Trị'
                    : r.status === 'OVERHEAT'
                    ? 'Cảnh Báo Nóng'
                    : r.status === 'PRESSURE'
                    ? 'Áp Lực Ngắn Hạn'
                    : 'Trung Tính')
                : r.statusLabelOverrideEn ??
                  (r.status === 'VALUE'
                    ? 'Value Zone'
                    : r.status === 'OVERHEAT'
                    ? 'Overheated'
                    : r.status === 'PRESSURE'
                    ? 'Near-Term Pressure'
                    : 'Neutral');

              return (
                <tr key={r.id} className="hover:bg-[var(--bg-elevated)]/60 transition-colors">
                  <td className="py-2.5 pr-3">
                    <div className="font-bold text-[var(--text-primary)]">{isVi ? r.nameVi : r.nameEn}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)]">{isVi ? r.noteVi : r.noteEn}</div>
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <MiniSparkline30d values={r.sparkline} status={r.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-extrabold text-[var(--text-primary)] tabular-nums">
                    {r.currentText}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-[11px] text-[#16865C] font-semibold">
                    {r.bottomRule}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-[11px] text-[#DC5757] font-semibold">
                    {r.topRule}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {r.triggers30d}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <TrafficLightBadge tone={tone} showDot={false}>
                      {statusLabel}
                    </TrafficLightBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
};
