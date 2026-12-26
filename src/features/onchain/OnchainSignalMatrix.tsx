import { matrixEligibility, soprStatus, utcAge } from './observation';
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
  nuplDate?:string;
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
  liveNuplPct, nuplDate,
  trueMarketMean,
  sthCostBasis,
  onAskAi, now = Date.now(), freshSpot = false,
}) => {
  const info = soprStatus(onchainData, now, isVi);
  const rows = useMemo<MatrixRow[]>(() => {
    const metrics = onchainData?.metrics || [];
    const hist30 = (onchainData?.history || []).filter(h => {
      const age = utcAge(h.date,now);
      return age != null && age >= 86400000 && age < 31*86400000;
    });
    const findVal = (key: string) => metrics.find((m) => m.key === key)?.value ?? null;

    const mvrvZ = findVal('mvrv_zscore');
    const puellMetric = metrics.find(m => m.key === 'puell_multiple') ??
      metrics.find(m => m.key === 'miner_reserve_btc' && m.unit === '× Puell');
    const puell = puellMetric?.value ?? null;
    const aviv = livePrice > 0 && trueMarketMean > 0 ? livePrice / trueMarketMean : null;
    const sthRatio = livePrice > 0 && sthCostBasis > 0 ? livePrice / sthCostBasis : null;
    const cb24 = flows?.coinbasePremium?.avg24hPct ?? null;
    const ssr = flows?.stablecoinSsr?.ssr ?? null;
    const growth = flows?.stablecoinSsr?.change30dPct;
    const stable30d = Number.isFinite(growth) ? growth! : null;

    const mvrv30dHits = hist30.filter(h => h.mvrv_zscore != null && h.mvrv_zscore < 0.5).length;
    const nupl30dHits = hist30.filter((h) => Number.isFinite(h.nupl) && h.nupl < 0.25).length;
    const puell30dHits = hist30.filter((h) => h.puell_multiple != null && h.puell_multiple < 0.7).length;
    const n30 = hist30.filter(h => Number.isFinite(h.nupl)).length;
    const mvrvSpark = hist30.map(h => h.mvrv_zscore).filter((v): v is number => v != null && Number.isFinite(v));
    const nuplSpark = hist30.filter(h => Number.isFinite(h.nupl)).map(h => h.nupl * 100);
    const puellSpark = hist30
      .map((h) => h.puell_multiple)
      .filter((v): v is number => v != null && Number.isFinite(v));
    // Current cost bases are not historical measurements. Do not backfill earlier days.
    const avivSpark: number[] = [], sthSpark: number[] = [], ssrSpark: number[] = [];
    const cbSpark = (flows?.coinbasePremium?.hourly168 ?? []).slice(-24).map(p => p.premiumPct);

    const candidates: MatrixRow[] = [
      {
        id: 'mvrv_z',
        nameVi: 'MVRV Z-Score (1Y Rolling — Nội bộ đối chiếu)',
        nameEn: 'MVRV Z-Score (1Y Rolling — Internal Cross-Check)',
        currentText: mvrvZ != null ? `${mvrvZ.toFixed(2)}σ` : '—',
        bottomRule: '< 0.50σ',
        topRule: '> 2.50σ',
        status: mvrvZ != null && mvrvZ < 0.5 ? 'VALUE' : mvrvZ != null && mvrvZ > 2.5 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: mvrvSpark.length ? mvrv30dHits+'/'+mvrvSpark.length+'d' : '—',
        sparkline: mvrvSpark,
        noteVi: 'Độ lệch chuẩn mẫu của vốn hóa 365 ngày',
        noteEn: '365-day sample deviation of market cap',
      },
      {
        id: 'nupl',
        nameVi: 'NUPL ước tính · Snapshot USD',
        nameEn: 'USD snapshot NUPL estimate',
        currentText: `${liveNuplPct >= 0 ? '+' : ''}${liveNuplPct.toFixed(2)}%`,
        bottomRule: '< +25%',
        topRule: '> +60%',
        status: liveNuplPct < 25 ? 'VALUE' : liveNuplPct > 60 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: n30 ? nupl30dHits+'/'+n30+'d' : '—',
        sparkline: nuplSpark,
        noteVi: 'Ước tính từ giá USD và giá vốn toàn mạng',
        noteEn: 'Estimated from USD spot and network cost basis',
      },
      {
        id: 'puell',
        nameVi: 'Puell Multiple (Thợ Đào)',
        nameEn: 'Puell Multiple (Miners)',
        currentText: puell != null ? `${puell.toFixed(2)}×` : '—',
        bottomRule: '< 0.70×',
        topRule: '> 2.20×',
        status: puell != null && puell < 0.7 ? 'VALUE' : puell != null && puell > 2.2 ? 'OVERHEAT' : 'NEUTRAL',
        triggers30d: puellSpark.length ? puell30dHits+'/'+puellSpark.length+'d' : '—',
        sparkline: puellSpark,
        noteVi: 'Giá trị BTC phát hành so với trung bình 365 ngày',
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
        noteVi: 'Giá / giá vốn nhóm ngắn hạn', noteEn: 'Price / short-term holder cost',
      },
      {
        id: 'cb_prem',
        nameVi: 'Coinbase Premium Index (TB 24H)',
        nameEn: 'Coinbase Premium Index (24H Avg)',
        currentText: cb24 != null ? `${cb24 >= 0 ? '+' : ''}${cb24.toFixed(3)}%` : '—',
        bottomRule: '≥ +0.025%',
        topRule: '≤ -0.025%',
        status: cb24 != null && cb24 >= 0.025 ? 'VALUE' : cb24 != null && cb24 <= -0.025 ? 'PRESSURE' : 'NEUTRAL',
        statusLabelOverrideVi:
          cb24 != null && cb24 >= 0.025
            ? 'Chênh lệch dương'
            : cb24 != null && cb24 <= -0.025
            ? 'Chênh lệch âm'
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
        noteVi: '24 nến giờ đóng · USD so với USDT', noteEn: '24 closed hourly candles · USD versus USDT',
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
        noteVi: 'Tỷ lệ vốn hóa BTC trên cung stablecoin cùng ngày', noteEn: 'Same-day BTC cap / stablecoin supply',
      },
    ];
    const eligible = matrixEligibility(onchainData, flows, now, freshSpot);
    const ct = onchainData?.cointime_utxo;
    const premium = flows?.coinbasePremium;
    const ssrData = flows?.stablecoinSsr;
    const raw = [metrics.find(m => m.key === 'mvrv_zscore'), metrics.find(m => m.key === 'nupl'), puellMetric];
    const sources = [
      ...raw.map(m => [m?.source, m?.observed_at?.slice(0,10)]),
      [], ['BGeometrics', ct?.trueMarketMeanUtxoDate], ['BGeometrics', ct?.sthRealizedPriceDate],
      [premium?.benchmarkVenue, premium?.hourly168[premium.hourly168.length-1]?.tsIso.slice(0,16)], ['Coin Metrics / DefiLlama', ssrData?.observedDateUtc],
    ];
    return candidates.map((row, index) => {
      const ok = eligible[index] && row.currentText !== '—' && !/NaN|Infinity/.test(row.currentText);
      const [source, date] = sources[index];
      const origin = [source, date && date+' UTC'].filter(Boolean).join(' · ');
      const note = (vi: boolean) => {
        if (row.id === 'sopr') return info.detail;
        const reason = ok ? vi ? row.noteVi : row.noteEn :
          onchainData?.mode === 'simulated' ? vi ? 'Mô phỏng' : 'Simulation' :
          (index < 6 && onchainData?.local_cache) || (index === 5 && ct?.sthIsLkg) ? 'LKG' :
          !date ? vi ? 'Thiếu ngày' : 'Missing date' :
          (utcAge(date.length === 16 ? date+':00Z' : date, now) ?? -1) < 0 ? vi ? 'Ngày không hợp lệ' : 'Invalid date' :
          index === 6 ? vi ? 'Cần đủ 24 giờ đã đóng gần nhất' : 'Latest 24 closed hours required' :
          index === 1 || index === 4 || index === 5 ? vi ? 'Cần giá USD mới và giá vốn đủ điều kiện' : 'Fresh USD spot and eligible basis required' :
          vi ? 'Trễ hoặc chưa xác minh' : 'Delayed or unverified';
        return [origin,reason].filter(Boolean).join(' · ');
      };
      if (row.id === 'nupl') {
        const dated = (utcAge(nuplDate,now) ?? -1) >= 0;
        const basis = 'Coin Metrics · '+(nuplDate ?? '—');
        return { ...row, status:'EXCLUDED' as const, nameVi:'NUPL · Tham khảo', nameEn:'NUPL · Reference',
          currentText: dated && Number.isFinite(liveNuplPct) ? liveNuplPct.toFixed(2)+'%' : '—',
          noteVi: basis+' · Cùng thông tin với MVRV', noteEn: basis+' · Derived from MVRV',
          statusLabelOverrideVi:'Không bỏ phiếu', statusLabelOverrideEn:'No vote',
          bottomRule:'—', topRule:'—', triggers30d:'—' };
      }
      const annotated = { ...row, noteVi: note(true), noteEn: note(false) };
      if (ok) return annotated;
      return {
        ...annotated, status: 'EXCLUDED' as const, currentText: row.id === 'sopr' && info.date && (utcAge(info.date,now) ?? -1) >= 0 ? row.currentText : '—',
        triggers30d: '—', sparkline: [], bottomRule: '—', topRule: '—',
        statusLabelOverrideVi: 'Không tính', statusLabelOverrideEn: 'Excluded',
      };
    });
  }, [now, freshSpot, info.detail, info.status, info.eligible, info.proxy, info.value, onchainData, flows, livePrice, liveNuplPct, nuplDate, trueMarketMean, sthCostBasis, isVi]);

  const included = rows.filter(r => r.status !== 'EXCLUDED').length;
  const valueCount = rows.filter((r) => r.status === 'VALUE').length;
  const overheatCount = rows.filter((r) => r.status === 'OVERHEAT').length;

  return (
    <SectionCard
      title={
        isVi
          ? 'Ma trận 8 tín hiệu'
          : 'On-Chain Bottom & Top Signal Matrix (8 Institutional Indicators)'
      }
      subtitle={
        isVi
          ? 'Mẫu số chỉ gồm dữ liệu đủ điều kiện. Nguồn trễ, thiếu và ước lượng thay thế không tham gia kết luận.'
          : 'Counts include eligible readings only. Delayed, missing and proxy readings are excluded.'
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
        <strong>{included}/7 {isVi ? 'đủ điều kiện · NUPL chỉ tham khảo' : 'eligible · NUPL is reference only'}</strong> · {info.detail}
      </div>
      <div className="quant-table-wrapper" tabIndex={0} role="region" aria-label={isVi ? 'Ma trận 8 tín hiệu' : 'Eight signals'}>
        <table
          data-testid="onchain-sparkline-table"
          className="w-full text-left border-collapse text-xs min-w-[740px]"
        >
          <thead>
            <tr className="border-b border-[var(--border-card)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
              <th className="py-2.5 pr-3 font-bold">{isVi ? 'Chỉ Báo On-Chain' : 'Indicator'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Xu hướng' : 'Trend'}</th>
              <th className="py-2.5 px-3 font-bold text-right">{isVi ? 'Hiện Tại' : 'Current'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Ngưỡng Tích Lũy' : 'Value Rule'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Ngưỡng Nóng' : 'Overheat Rule'}</th>
              <th className="py-2.5 px-3 font-bold text-center">{isVi ? 'Số kỳ' : 'Periods'}</th>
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
