import React, { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { refreshSnapshot, useResearchSnapshot } from '../../store/researchSnapshot';
import { fetchEdgeForecastLedger } from '../../infrastructure/api/edgeQuantClient';
import { periodBudget, simulateSpot, type Reading } from '../../domain/quant/spotSnapshot';
import { research } from '../../domain/quant/researchResults';
import { navigateToTab } from '../../lib/router';
import './overview.css';

const usd = (v?: number | null) => (v == null ? '—' : '$' + Math.round(v).toLocaleString('en-US'));
const dollars = (v: number) =>
  '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v: number) => (v > 0 ? '+' : '') + v.toFixed(2) + '%';
function stamp(t?: string | null) {
  if (!t || !Number.isFinite(Date.parse(t))) return '—';
  return (
    new Date(t).toLocaleString('en-GB', {
      year: 'numeric',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Ho_Chi_Minh',
    }) + ' ICT'
  );
}

type Point = { time: number; price: number };
function History({ vi }: { vi: boolean }) {
  const [points, setPoints] = useState<Point[] | null>(null);
  const [range, setRange] = useState(30);
  const [position, select] = useState<number | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setPoints(null);
    fetchEdgeForecastLedger()
      .then((data) => {
        const series = (data?.chainVerified === false ? [] : (data?.entries ?? []))
          .map((e) => ({ time: Date.parse(e.timestampUtc), price: e.currentPrice }))
          .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.price) && p.price > 0)
          .sort((a, b) => a.time - b.time);
        if (active) setPoints(series);
      })
      .catch(() => {
        if (active) setPoints([]);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const title = vi ? 'Giá BTC ghi sổ' : 'Recorded BTC price';
  if (!points || points.length < 2)
    return (
      <div className="spot-empty">
        {points ? (
          <button onClick={() => retry(attempt + 1)}>
            {vi ? 'Thiếu lịch sử giá · Thử lại' : 'History unavailable · Retry'}
          </button>
        ) : vi ? (
          'Đang lấy lịch sử giá…'
        ) : (
          'Loading price history…'
        )}
      </div>
    );
  const end = points[points.length - 1].time;
  const data = points.filter((p) => Math.floor(end / 86400000) - Math.floor(p.time / 86400000) < range);
  const start = data[0].time;
  const lo = Math.min(...data.map((p) => p.price)),
    hi = Math.max(...data.map((p) => p.price));
  const x = (p: Point) => 8 + (684 * (p.time - start)) / Math.max(1, end - start);
  const y = (p: Point) => 18 + (113 * (hi - p.price)) / Math.max(1, hi - lo);
  const chosen = data[Math.min(position ?? data.length - 1, data.length - 1)];
  const day = (time: number) => new Date(time).toISOString().slice(5, 10).split('-').reverse().join('/');
  return (
    <figure className="spot-series">
      <div className="spot-between">
        <figcaption>{title} · USD</figcaption>
        <div className="spot-pills">
          {[7, 30].map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={range === n}
              onClick={() => {
                setRange(n);
                select(null);
              }}
            >
              {n}
              {vi ? 'N' : 'D'}
            </button>
          ))}
        </div>
      </div>
      <div className="spot-plot">
        <svg viewBox="0 0 700 150" preserveAspectRatio="none" aria-hidden="true">
          {[18, 75, 131].map((h) => (
            <path key={h} d={`M8 ${h}H692`} stroke="currentColor" opacity=".15" strokeDasharray="4 6" />
          ))}
          {data.map((p, i) => {
            const prev = data[i - 1];
            const gap = prev && Math.floor(p.time / 86400000) - Math.floor(prev.time / 86400000) > 1;
            return (
              <g key={p.time}>
                {prev && (
                  <path
                    d={`M${x(prev)} ${y(prev)}L${x(p)} ${y(p)}`}
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    stroke="#ffb35a"
                    strokeWidth="2.4"
                    opacity={gap ? 0.4 : 1}
                    strokeDasharray={gap ? '3 5' : undefined}
                  />
                )}
                <circle cx={x(p)} cy={y(p)} r={range === 7 ? 4 : 2.2} fill="#ffb35a" />
              </g>
            );
          })}
          <path d={`M${x(chosen)} 6V145`} stroke="white" opacity=".45" />
          <circle cx={x(chosen)} cy={y(chosen)} r="5" fill="#ffb35a" stroke="white" strokeWidth="2" />
        </svg>
        <input
          type="range"
          aria-label={title}
          min={0}
          max={data.length - 1}
          value={data.indexOf(chosen)}
          aria-valuetext={stamp(new Date(chosen.time).toISOString()) + ' ' + usd(chosen.price)}
          onChange={(e) => select(Number(e.target.value))}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * 700;
            select(data.reduce((a, p, i) => (Math.abs(x(p) - px) < Math.abs(x(data[a]) - px) ? i : a), 0));
          }}
        />
      </div>
      <div className="spot-between spot-ticks">
        <span>{day(start)}</span>
        <b>
          {day(chosen.time)} · {usd(chosen.price)}
        </b>
        <span>{day(end)}</span>
      </div>
      <div className="spot-between spot-caption">
        <span>
          {data.length} {vi ? 'mốc UTC · Nét đứt là ngày trống' : 'UTC observations · Dashes mark gaps'}
        </span>
        <button onClick={() => navigateToTab('candles')}>
          {vi ? 'Biểu đồ nến' : 'Candles'} <ArrowUpRight size={14} />
        </button>
      </div>
    </figure>
  );
}

function Budget({ reading: r, vi }: { reading: Reading | null; vi: boolean }) {
  const monthly = useTerminalStore((s) => s.userBaseBudget);
  const frequency = useTerminalStore((s) => s.dcaFrequency);
  const configure = useTerminalStore((s) => s.setBudgetModalOpen);
  const log = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const [cost, setCost] = useState('15');
  const label = vi ? ({ daily: 'ngày', weekly: 'tuần', monthly: 'tháng' } as const)[frequency] : frequency;
  const base = periodBudget(monthly, frequency);
  const sim =
    r?.gate && r.price && cost.trim() && Number(cost) <= 1000
      ? simulateSpot(base, r.gate.multiplier, r.price, Number(cost))
      : null;
  return (
    <section className="spot-pane spot-budget">
      <div className="spot-between">
        <h2>{vi ? 'Mô phỏng tích lũy' : 'Accumulation scenario'}</h2>
        <button onClick={() => configure(true)}>
          <SlidersHorizontal size={15} />
          {vi ? 'Ngân sách' : 'Budget'}
        </button>
      </div>
      <p>
        {vi ? 'Hạn mức mỗi ' + label : 'Limit · ' + label} <b>{dollars(base)}</b> · {usd(monthly)}/
        {vi ? 'tháng' : 'mo'}
      </p>
      <label className="spot-between">
        {vi ? 'Phí và trượt giá giả định' : 'Assumed trading costs'}
        <span>
          <input
            aria-label={vi ? 'Chi phí, điểm cơ bản' : 'Costs in basis points'}
            type="number"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            min="0"
            max="1000"
            step="1"
          />{' '}
          bps
        </span>
      </label>
      {sim && r?.gate ? (
        <>
          <div className="spot-sim">
            <div className="spot-between">
              <span>{vi ? 'Giá trị mô phỏng' : 'Illustrative spend'}</span>
              <b>{r.gate.multiplier.toFixed(2)}×</b>
            </div>
            <strong>{dollars(sim.spend)}</strong>
            <div>
              ≈ {sim.btc.toFixed(8)} BTC{' '}
              {r.rate && <span>· {Math.round(r.rate * sim.spend).toLocaleString('vi-VN')} ₫</span>}
            </div>
            <div className="spot-track">
              <i style={{ width: Math.min(100, (sim.spend / base) * 100) + '%' }} />
            </div>
            <div className="spot-between">
              <span>{vi ? 'Tiền còn lại' : 'Cash left'}</span>
              <b>{dollars(sim.cash)}</b>
            </div>
          </div>
          <p>
            {vi
              ? 'Giới hạn ở ngân sách kỳ này. Chi phí tính trên tiền mua. Tỷ giá VND theo USDT P2P.'
              : 'Capped at this period’s budget. Costs deducted from spend. VND uses the P2P quote.'}
          </p>
        </>
      ) : (
        <p role="status">
          {!r?.gate
            ? vi
              ? 'Tạm dừng mô phỏng đến khi có dữ liệu hợp lệ.'
              : 'Paused until a valid snapshot is available.'
            : vi
              ? 'Nhập chi phí từ 0 đến 1.000 bps.'
              : 'Enter 0–1,000 bps.'}
        </p>
      )}
      <button className="spot-record" onClick={() => log(true)}>
        <BookOpen size={16} />
        {vi ? 'Ghi giao dịch đã thực hiện' : 'Log a completed trade'}
      </button>
    </section>
  );
}

export const OverviewPage: React.FC = () => {
  const vi = useTerminalStore((s) => s.locale === 'vi');
  const { reading: r, failed, pending } = useResearchSnapshot();
  const gate = r?.gate;
  const currency = useTerminalStore((s) => s.currency);
  const showVnd = currency === 'VND' && r?.rate && r?.price;
  const quote =
    showVnd && r?.rate && r.price
      ? ((r.price * r.rate) / 1e9).toFixed(3) + (vi ? ' tỷ ₫' : 'B ₫')
      : usd(r?.price);
  const c = gate ? r?.funded : null;
  const up = research.up90;
  const copy = (a: string, b: string) => (vi ? a : b);
  const issueText: Record<string, string> = vi
    ? {
        snapshot: 'bản dữ liệu cũ hoặc sai phiên bản',
        spot: 'giá thiếu hoặc quá hạn',
        valuation: 'thiếu dữ liệu định giá',
        ETF: 'dòng tiền ETF thiếu hoặc quá hạn',
        gate: 'hệ số không khớp',
      }
    : {
        snapshot: 'expired or incompatible snapshot',
        spot: 'missing or stale spot',
        valuation: 'missing valuation',
        ETF: 'missing or stale ETF flows',
        gate: 'conflicting limits',
      };
  return (
    <div className="spot">
      <div className="spot-between spot-meta">
        <span>
          {copy('Dữ liệu lúc', 'Snapshot')} · {stamp(r?.time)}
        </span>
        <button onClick={refreshSnapshot} disabled={pending}>
          <RefreshCw size={14} />
          {pending ? copy('Đang tải', 'Loading') : copy('Làm mới', 'Refresh')}
        </button>
      </div>
      {!gate && (
        <p role="status" className="spot-notice">
          {failed
            ? copy('Không tải được dữ liệu. Hãy thử lại.', 'Snapshot unavailable. Retry to refresh.')
            : r
              ? copy('Cần kiểm tra ', 'Check ') + r.issues.map((i) => issueText[i]).join(', ')
              : copy('Đang đồng bộ dữ liệu…', 'Loading market data…')}
        </p>
      )}
      <div className="spot-grid">
        <section className="spot-hero">
          <div className="spot-between">
            <h1>
              Bitcoin <small>{showVnd ? 'BTC / VND' : 'BTC / USD'}</small>
            </h1>
            <span className="spot-readonly">{copy('Chỉ đọc', 'Read only')}</span>
          </div>
          <div className="spot-price">
            {quote}
            {r?.change != null && (
              <span className={r.change < 0 ? 'fall' : 'rise'}>{pct(r.change)} · 24h</span>
            )}
          </div>
          <History vi={vi} />
        </section>
        <section className="spot-pane spot-summary">
          <div className="spot-between">
            <h2>{copy('Định giá chu kỳ', 'Cycle valuation')}</h2>
            <button onClick={() => navigateToTab('models')}>
              On-chain <ChevronRight size={15} />
            </button>
          </div>
          <div className="spot-score">
            {r?.score ?? '—'}
            <small>/100</small>
          </div>
          <div className="spot-track">
            <i style={{ width: (r?.score ?? 0) + '%' }} />
          </div>
          <p>
            {copy(
              'Điểm càng cao, định giá theo mô hình càng thấp. Thang điểm này không đo xác suất tăng giá.',
              'Higher scores indicate lower model valuations. The score does not measure the probability of a rise.'
            )}
          </p>
          <div className="spot-status" data-testid="overview-single-action-headline">
            <b>{gate ? (vi ? gate.vi : gate.en) : copy('Chưa có kết luận', 'Reading unavailable')}</b>
            <p>
              {copy(
                'Chưa chứng minh được khả năng dự báo chiều giá trong 90 ngày.',
                'No established 90-day directional edge.'
              )}
            </p>
          </div>
          <div className="spot-between">
            <span>{copy('Dòng tiền ETF Mỹ · 7 ngày', 'US ETF flows · 7 days')}</span>
            <b>{r?.etf != null ? (r.etf > 0 ? '+' : '') + r.etf.toLocaleString('en-US') + ' M USD' : '—'}</b>
          </div>
        </section>
      </div>
      <div className="spot-grid">
        <div className="spot-stack">
          <section className="spot-pane">
            <div className="spot-between">
              <h2>{copy('Các mốc định giá', 'Valuation levels')}</h2>
              <span>MVRV {r?.mvrv?.toFixed(2) ?? '—'}×</span>
            </div>
            {(
              [
                [copy('Giá vốn toàn mạng', 'Realized price'), r?.realized],
                [copy('Trung bình 200 tuần', '200-week average'), r?.ma],
              ] as const
            ).map(([name, price]) => (
              <div key={name} className="spot-level">
                <span>{name}</span>
                <b>{usd(price)}</b>
                <span>{price && r?.price ? pct((r.price / price - 1) * 100) : '—'}</span>
              </div>
            ))}
            <p>
              {copy(
                'Cột cuối là chênh lệch của giá BTC so với từng mốc.',
                'Last column shows spot relative to each level.'
              )}
            </p>
          </section>
          <section className="spot-pane">
            <div className="spot-between">
              <h2>{copy('Kiểm định dự báo', 'Forecast evidence')}</h2>
              <a href="/methodology">
                {copy('Phương pháp', 'Methodology')} <ArrowUpRight size={15} />
              </a>
            </div>
            <div className="spot-stat">
              <div>
                <small>{copy('Điểm kỹ năng Brier · 90 ngày', 'Brier skill · 90 days')}</small>
                <strong>{up.bss}</strong>
                <small>
                  95% [{up.low}, {up.high}]
                </small>
              </div>
              <div>
                <small>{copy('Độ phủ EWMA · mục tiêu 80%', 'EWMA coverage · 80% target')}</small>
                <strong>{(research.models.rw_ewma_vol.coverage_80pct * 100).toFixed(2)}%</strong>
                <small>
                  {up.windows} {copy('cửa sổ · xấp xỉ', 'windows · about')} {up.n}{' '}
                  {copy('không trùng', 'non-overlapping')}
                </small>
              </div>
            </div>
            <p>
              {copy(
                'Mô hình 4 yếu tố chưa vượt mốc tần suất lịch sử. Độ phủ đo riêng cho mô hình EWMA trên nến ngày đến',
                'The four-factor model has not beaten historical frequency. Coverage is from the separate daily EWMA study through'
              )}{' '}
              {research.to}.
            </p>
          </section>
        </div>
        <Budget reading={r} vi={vi} />
      </div>
      <section className="spot-pane">
        <div className="spot-between">
          <h2>{copy('DCA cùng vốn', 'Equal funding comparison')}</h2>
          <button onClick={() => navigateToTab('verify')}>
            {copy('Xem sổ dự báo', 'View ledger')} <ChevronRight size={15} />
          </button>
        </div>
        {c ? (
          <>
            <div className="spot-stat">
              <div>
                <small>DCA {copy('đều', 'fixed')}</small>
                <strong>{pct(c.equal_return_pct)}</strong>
              </div>
              <div>
                <small>DCA {copy('theo giới hạn', 'gated')}</small>
                <strong>{pct(c.gate_return_pct)}</strong>
              </div>
            </div>
            <p>
              {c.periods} {copy('kỳ · vốn mỗi bên', 'periods · per account')} {usd(c.capital_usd_each)} ·{' '}
              {copy('tiền dư', 'cash')} {dollars(c.gate_cash_usd)} · Δ {c.difference_pp} pp · {c.fee_bps} +{' '}
              {c.slippage_bps} bps.
            </p>
          </>
        ) : (
          <p>
            {copy(
              'Chưa đủ dữ liệu cho phép so sánh này. Mỗi kỳ cần hệ số đã ghi sổ và giá của ngày kế tiếp.',
              'Insufficient observations. Each period needs a recorded factor and the next day’s price.'
            )}
          </p>
        )}
        <p>
          {r?.matured ?? '—'}/{r?.total ?? '—'}{' '}
          {copy(
            'bản ghi đã đủ hạn đánh giá 30 ngày. Các kỳ có thể chồng lấn.',
            'entries have reached the 30-day evaluation horizon. Windows can overlap.'
          )}
        </p>
      </section>
      <div className="spot-between spot-meta">
        <span>
          ETF · {r?.etfDate ?? '—'}　 {copy('Lần đổi giới hạn', 'Limit changed')} · {stamp(r?.gateTime)}
        </span>
        <a href="/status">
          {copy('Trạng thái dữ liệu', 'Data status')} <ArrowUpRight size={14} />
        </a>
      </div>
    </div>
  );
};
