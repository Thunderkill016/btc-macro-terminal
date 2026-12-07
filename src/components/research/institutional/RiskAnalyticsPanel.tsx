import React, { useId, useMemo, useState } from 'react';
import { ShieldAlert, TrendingDown, Activity } from 'lucide-react';
import { useTerminalStore } from '../../../store/useTerminalStore';
import { HISTORICAL_DAILY_CANDLES } from '../../../data/historicalMultiCycleCandles';
import { computeInstitutionalRiskSuite } from '../../../domain/quant/institutionalResearchEngine';

const LOOKBACK_OPTIONS = [60, 90, 180, 365] as const;

export const RiskAnalyticsPanel: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const storeCandles = useTerminalStore((s) => s.candles);
  const portfolioSummary = useTerminalStore((s) => s.portfolioSummary);
  const isVi = locale === 'vi';
  const idBase = useId();

  const candles = useMemo(
    () => (storeCandles && storeCandles.length >= 120 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const initialPortfolio =
    portfolioSummary?.currentValueUsd && portfolioSummary.currentValueUsd >= 1000
      ? Math.round(portfolioSummary.currentValueUsd)
      : 100000;

  const [lookbackDays, setLookbackDays] = useState<number>(180);
  const [notionalInput, setNotionalInput] = useState<string>(String(initialPortfolio));

  const portfolioValueUsd = Math.max(1000, Number(notionalInput.replace(/[^0-9.]/g, '')) || 100000);

  const risk = useMemo(
    () => computeInstitutionalRiskSuite(candles, lookbackDays, portfolioValueUsd),
    [candles, lookbackDays, portfolioValueUsd]
  );

  return (
    <div className="space-y-5" data-testid="institutional-risk-analytics">
      {/* Controls Bar */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                {isVi ? 'Phân Tích Rủi Ro Đuôi (VaR 95%/99%, CVaR & Stress Testing)' : 'Institutional Tail Risk Analytics (VaR 95%/99%, CVaR & Stress Tests)'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Ước lượng rủi ro theo Historical, Parametric Normal, Cornish-Fisher (có độ lệch & đuôi béo) và 5 kịch bản sốc.'
                  : 'Historical, Parametric Normal, Cornish-Fisher skewness/kurtosis-adjusted VaR, Expected Shortfall & 5 stress shocks.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Cửa sổ đo rủi ro' : 'Risk Lookback'}
              </legend>
              <div className="flex items-center gap-1.5">
                {LOOKBACK_OPTIONS.map((days) => (
                  <label
                    key={days}
                    className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-mono font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      lookbackDays === days
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`${idBase}-lookback`}
                      value={days}
                      checked={lookbackDays === days}
                      onChange={() => setLookbackDays(days)}
                      className="sr-only"
                    />
                    <span>{days}D</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex flex-col gap-1">
              <label htmlFor={`${idBase}-notional`} className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? 'Giá trị danh mục (USD)' : 'Portfolio Notional (USD)'}
              </label>
              <input
                id={`${idBase}-notional`}
                name="portfolioNotional"
                type="text"
                inputMode="numeric"
                value={notionalInput}
                onChange={(e) => setNotionalInput(e.target.value)}
                className="min-h-[34px] w-36 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 text-xs font-mono font-bold text-[var(--text-primary)] tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Core Risk KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { labelVi: 'Biến Động Năm', labelEn: 'Annualized Vol', val: `${risk.annualizedVolPct.toFixed(1)}%` },
            { labelVi: 'Sụt Giảm Tối Đa', labelEn: 'Max Drawdown', val: `${risk.maxDrawdownPct.toFixed(2)}%`, neg: true },
            { labelVi: 'Sụt Giảm Hiện Tại', labelEn: 'Current Drawdown', val: `${risk.currentDrawdownPct.toFixed(2)}%`, neg: risk.currentDrawdownPct < -5 },
            { labelVi: 'Tỷ Số Sharpe', labelEn: 'Sharpe Ratio', val: risk.sharpeRatio.toFixed(2) },
            { labelVi: 'Tỷ Số Sortino', labelEn: 'Sortino Ratio', val: risk.sortinoRatio.toFixed(2) },
            { labelVi: 'Tỷ Số Calmar', labelEn: 'Calmar Ratio', val: risk.calmarRatio.toFixed(2) },
          ].map((item) => (
            <div key={item.labelEn} className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {isVi ? item.labelVi : item.labelEn}
              </div>
              <div
                className={`text-base font-mono font-bold mt-1 tabular-nums ${
                  item.neg ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--text-primary)]'
                }`}
              >
                {item.val}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* VaR 95% & VaR 99% Tail Risk Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[
          { titleVi: 'Rủi Ro Đuôi 1 Ngày — Độ Tin Cậy 95%', titleEn: '1-Day Tail Risk — 95% Confidence', band: risk.var95 },
          { titleVi: 'Rủi Ro Đuôi 1 Ngày — Độ Tin Cậy 99%', titleEn: '1-Day Tail Risk — 99% Confidence', band: risk.var99 },
        ].map(({ titleVi, titleEn, band }) => (
          <section
            key={band.confidenceLevel}
            className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">{isVi ? titleVi : titleEn}</h3>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                CVaR -${band.expectedShortfallUsd.toLocaleString('en-US')}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
                <div className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Historical VaR</div>
                <div className="font-mono font-bold text-sm text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                  -{band.historicalVarPct.toFixed(2)}% (-${band.historicalVarUsd.toLocaleString('en-US')})
                </div>
              </div>
              <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
                <div className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Expected Shortfall (CVaR)</div>
                <div className="font-mono font-bold text-sm text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                  -{band.expectedShortfallPct.toFixed(2)}% (-${band.expectedShortfallUsd.toLocaleString('en-US')})
                </div>
              </div>
              <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
                <div className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Parametric Normal VaR</div>
                <div className="font-mono font-bold text-sm text-[var(--text-primary)] mt-0.5 tabular-nums">
                  -{band.parametricVarPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3">
                <div className="text-[10px] uppercase font-bold text-[var(--text-muted)]">Cornish-Fisher VaR</div>
                <div className="font-mono font-bold text-sm text-[var(--text-primary)] mt-0.5 tabular-nums">
                  -{band.cornishFisherVarPct.toFixed(2)}%
                </div>
              </div>
            </div>
          </section>
        ))}
      </div>

      {/* Underwater Drawdown Chart */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-rose-500" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {isVi ? 'Đường Cong Sụt Giảm Dưới Đỉnh (Underwater Drawdown)' : 'Underwater Drawdown Profile'}
            </h3>
          </div>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            Min {risk.maxDrawdownPct.toFixed(2)}% • {risk.lookbackBars}D
          </span>
        </div>
        <DrawdownSvg
          series={risk.drawdownSeries}
          isVi={isVi}
          maxDrawdownPct={risk.maxDrawdownPct}
        />
      </section>

      {/* 5-Scenario Stress Testing Matrix */}
      <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-amber-500" aria-hidden="true" />
          <h3 id={`${idBase}-stress-heading`} className="text-sm font-bold text-[var(--text-primary)]">
            {isVi ? 'Ma Trận Kiểm Định Căng Thẳng (5 Kịch Bản Sốc Đuôi)' : 'Stress Testing Matrix (5 Tail-Shock Scenarios)'}
          </h3>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={`${idBase}-stress-heading`}
          className="quant-table-wrapper"
        >
          <table className="text-xs">
            <thead>
              <tr className="border-b border-[var(--border-card)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <th scope="col" className="px-3 py-2.5 text-left font-bold">{isVi ? 'Kịch Bản Sốc' : 'Scenario'}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-bold">{isVi ? 'Cú Sốc Giá' : 'Price Shock'}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-bold">{isVi ? 'Hệ Số Vol' : 'Vol Mult.'}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-bold">{isVi ? 'Tổn Thất Danh Mục' : 'Portfolio Impact'}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-bold">{isVi ? 'NAV Sau Sốc' : 'Post-Shock Equity'}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-bold">Stressed VaR 99%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {risk.stressTests.map((st) => (
                <tr key={st.scenarioEn} className="hover:bg-[var(--bg-elevated)]/60">
                  <th scope="row" className="px-3 py-2.5 text-left font-semibold text-[var(--text-primary)] whitespace-nowrap">
                    {isVi ? st.scenarioVi : st.scenarioEn}
                  </th>
                  <td className="px-3 py-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                    {st.priceShockPct}%
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{st.volMultiplier.toFixed(2)}x</td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                    -${Math.abs(st.portfolioPnlUsd).toLocaleString('en-US')}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                    ${st.postShockEquityUsd.toLocaleString('en-US')}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-amber-600 dark:text-amber-300 tabular-nums">
                    -{st.stressedVar99Pct.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

const DrawdownSvg: React.FC<{
  series: Array<{ time: string; drawdownPct: number }>;
  isVi: boolean;
  maxDrawdownPct: number;
}> = ({ series, isVi, maxDrawdownPct }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (series.length < 2) return null;

  const w = 720;
  const h = 192;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  const rawMinDd = Math.min(-5, ...series.map((s) => s.drawdownPct));
  const tickStep = Math.abs(rawMinDd) > 60 ? 20 : Math.abs(rawMinDd) > 20 ? 10 : 5;
  const absFloor = Math.max(10, Math.ceil(Math.abs(rawMinDd) / tickStep) * tickStep);
  const axisFloor = -absFloor;

  const yTicks: number[] = [];
  for (let v = 0; v >= axisFloor; v -= tickStep) {
    yTicks.push(v);
  }
  if (yTicks[yTicks.length - 1] !== axisFloor) {
    yTicks.push(axisFloor);
  }

  const sx = (i: number) => padLeft + (i / (series.length - 1)) * plotW;
  const sy = (v: number) => padTop + (Math.max(axisFloor, Math.min(0, v)) / axisFloor) * plotH;

  const linePts = series
    .map((s, i) => `${sx(i).toFixed(1)},${sy(s.drawdownPct).toFixed(1)}`)
    .join(' ');
  const areaPts = `${padLeft},${padTop} ${linePts} ${w - padRight},${padTop}`;

  const activePoint =
    hoverIdx != null && hoverIdx >= 0 && hoverIdx < series.length ? series[hoverIdx] : null;
  const midIdx = Math.floor((series.length - 1) / 2);

  const updateHoverFromClientX = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * w;
    const frac = Math.max(0, Math.min(1, (svgX - padLeft) / plotW));
    const idx = Math.max(0, Math.min(series.length - 1, Math.round(frac * (series.length - 1))));
    setHoverIdx(idx);
  };

  const activePctX = hoverIdx != null ? (sx(hoverIdx) / w) * 100 : 50;
  const tooltipTransform =
    activePctX > 74 ? '-90%' : activePctX < 26 ? '-10%' : '-50%';

  return (
    <div
      className="relative rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 select-none"
      data-testid="drawdown-chart-container"
      onMouseLeave={() => setHoverIdx(null)}
    >
      {activePoint && hoverIdx != null && (
        <div
          data-testid="drawdown-floating-tooltip"
          role="status"
          style={{
            left: `${activePctX.toFixed(1)}%`,
            transform: `translateX(${tooltipTransform})`,
          }}
          className="pointer-events-none absolute top-2 z-20 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 backdrop-blur-sm shadow-lg px-2.5 py-1.5 text-[10.5px] font-mono whitespace-nowrap"
        >
          <div className="font-bold text-[var(--text-primary)]">{activePoint.time}</div>
          <div className="text-[#DC5757] dark:text-rose-400 font-bold tabular-nums">
            Drawdown: {activePoint.drawdownPct.toFixed(2)}%
          </div>
          <div className="text-[var(--text-muted)] tabular-nums">
            {isVi ? 'Sâu nhất kỳ' : 'Max DD'}: {maxDrawdownPct.toFixed(2)}%
          </div>
        </div>
      )}

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-44 cursor-crosshair"
        role="img"
        aria-label="Underwater Drawdown Chart"
        onMouseMove={(e) => updateHoverFromClientX(e.clientX, e.currentTarget.getBoundingClientRect())}
        onTouchMove={(e) => {
          if (e.touches[0]) {
            updateHoverFromClientX(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
          }
        }}
      >
        <g data-testid="drawdown-y-axis">
          <line
            x1={padLeft}
            y1={padTop}
            x2={padLeft}
            y2={padTop + plotH}
            stroke="currentColor"
            strokeOpacity="0.2"
          />
          {yTicks.map((v) => {
            const yPos = sy(v);
            return (
              <g key={v}>
                <line
                  x1={padLeft}
                  y1={yPos}
                  x2={w - padRight}
                  y2={yPos}
                  stroke="currentColor"
                  strokeOpacity={v === 0 ? '0.25' : '0.12'}
                  strokeDasharray={v === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 6}
                  y={yPos + 3.5}
                  textAnchor="end"
                  className="fill-current text-[10px] font-mono opacity-70 tabular-nums"
                >
                  {v}%
                </text>
              </g>
            );
          })}
        </g>

        <polygon points={areaPts} fill="#DC5757" fillOpacity="0.18" />
        <polyline fill="none" stroke="#DC5757" strokeWidth={2} points={linePts} />

        {activePoint && hoverIdx != null && (
          <g pointerEvents="none">
            <line
              x1={sx(hoverIdx)}
              y1={padTop}
              x2={sx(hoverIdx)}
              y2={padTop + plotH}
              stroke="#DC5757"
              strokeWidth={1}
              strokeDasharray="3 3"
              strokeOpacity="0.7"
            />
            <circle
              cx={sx(hoverIdx)}
              cy={sy(activePoint.drawdownPct)}
              r={4.5}
              fill="#DC2626"
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
          </g>
        )}

        {/* X-axis dates */}
        <text
          x={padLeft}
          y={h - 7}
          textAnchor="start"
          className="fill-current text-[10px] font-mono opacity-65 tabular-nums"
        >
          {series[0].time}
        </text>
        <text
          x={sx(midIdx)}
          y={h - 7}
          textAnchor="middle"
          className="fill-current text-[10px] font-mono opacity-65 tabular-nums"
        >
          {series[midIdx].time}
        </text>
        <text
          x={w - padRight}
          y={h - 7}
          textAnchor="end"
          className="fill-current text-[10px] font-mono opacity-65 tabular-nums"
        >
          {series[series.length - 1].time} • Floor {rawMinDd.toFixed(1)}%
        </text>
      </svg>
    </div>
  );
};
