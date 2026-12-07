import React from 'react';
import {
  Activity,
  Bell,
  Camera,
  CandlestickChart,
  Compass,
  Download,
  Info,
  Maximize2,
  Minimize2,
  TrendingUp,
} from 'lucide-react';
import { formatUSD } from '../../../lib/formatters';
import type { ExperienceMode } from '../../../types';

export interface ChartStudioToolbarProps {
  isVi: boolean;
  isPro: boolean;
  hoverTime: string | null;
  hudClose: number;
  hudFair: number;
  hudDiffPct: number;
  liveMvrv: number;
  chartType: 'candle' | 'area';
  setChartType: (t: 'candle' | 'area') => void;
  showHalvingMarkers: boolean;
  setShowHalvingMarkers: React.Dispatch<React.SetStateAction<boolean>>;
  isFullscreen: boolean;
  setIsFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  resolution: '1D' | '1W';
  setResolution: (r: '1D' | '1W') => void;
  isLogScale: boolean;
  toggleScale: () => void;
  activeRange: '90D' | '1Y' | '4Y' | 'ALL';
  setActiveRange: (r: '90D' | '1Y' | '4Y' | 'ALL') => void;
  activeCyclePreset?: 'cycle4' | 'modern' | 'bear_floor' | null;
  onCyclePreset?: (preset: 'cycle4' | 'modern' | 'bear_floor') => void;
  activeOscillator: 'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi';
  setActiveOscillator: (o: 'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi') => void;
  visibleModels: Set<string>;
  toggleModel: (m: string) => void;
  toggleAllModels: () => void;
  setExperienceMode: (m: ExperienceMode) => void;
  overlayReadout?: {
    ma200w?: number;
    powerLaw?: number;
    realizedPrice?: number;
    sthCostBasis?: number;
    piCycleTop?: number;
    coneRange?: { p10: number; p90: number };
  };
  showInfo: boolean;
  setShowInfo: React.Dispatch<React.SetStateAction<boolean>>;
  onExportPng: () => void;
  onExportCsv: () => void;
  onAddAlert: () => void;
}

export const ChartStudioToolbar: React.FC<ChartStudioToolbarProps> = ({
  isVi,
  isPro,
  hoverTime,
  hudClose,
  hudFair,
  hudDiffPct,
  liveMvrv,
  chartType,
  setChartType,
  showHalvingMarkers,
  setShowHalvingMarkers,
  isFullscreen,
  setIsFullscreen,
  resolution,
  setResolution,
  isLogScale,
  toggleScale,
  activeRange,
  setActiveRange,
  activeCyclePreset,
  onCyclePreset,
  activeOscillator,
  setActiveOscillator,
  visibleModels,
  toggleModel,
  toggleAllModels,
  setExperienceMode,
  overlayReadout,
  showInfo,
  setShowInfo,
  onExportPng,
  onExportCsv,
  onAddAlert,
}) => {
  const hoverData = hoverTime ? { time: hoverTime } : null;
  return (
    <>
        {/* 1. Compact Studio Title, Live Hover HUD & Mode Actions */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[var(--border-card)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5 min-inline-0">
            <h1 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] tracking-tight">
              {isVi ? 'Biểu Đồ Giá Bitcoin (BTC/USD)' : 'Bitcoin Chart Studio (BTC/USD)'}
            </h1>
            {isPro && (
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-[#7C3AED] dark:text-[#C4B5FD] border border-purple-500/25 shrink-0">
                795W On-Chain
              </span>
            )}
            <div className="hidden lg:flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-[var(--text-muted)] pl-2 border-l border-[var(--border-card)]">
              <span>{hoverData ? hoverData.time : (isVi ? 'Hiện tại' : 'Live')}:</span>
              <strong className="text-[var(--text-primary)]">{formatUSD(hudClose, 0)}</strong>
              <span>•</span>
              <span>
                Power Law:{' '}
                <strong className="text-[#7C3AED] dark:text-[#C4B5FD]">
                  {formatUSD(hudFair, 0)}
                </strong>
              </span>
              <span
                className={
                  hudDiffPct <= 0
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-amber-700 dark:text-amber-300 font-semibold'
                }
              >
                ({hudDiffPct >= 0 ? '+' : ''}
                {hudDiffPct.toFixed(1)}%)
              </span>
              <span>•</span>
              <span>
                MVRV: <strong className="text-[var(--text-primary)]">{liveMvrv.toFixed(2)}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Candle vs Area Switch */}
            <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                data-testid="chart-type-candle"
                aria-pressed={chartType === 'candle'}
                onClick={() => setChartType('candle')}
                className={`px-2 py-1 rounded-md flex items-center gap-1 transition-colors cursor-pointer ${
                  chartType === 'candle'
                    ? 'bg-[var(--text-primary)] text-[var(--bg-surface)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CandlestickChart className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isVi ? 'Nến' : 'Candle'}</span>
              </button>
              <button
                type="button"
                data-testid="chart-type-area"
                aria-pressed={chartType === 'area'}
                onClick={() => setChartType('area')}
                className={`px-2 py-1 rounded-md flex items-center gap-1 transition-colors cursor-pointer ${
                  chartType === 'area'
                    ? 'bg-[var(--text-primary)] text-[var(--bg-surface)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Area</span>
              </button>
            </div>

            {/* Halving & Cycle Markers Toggle */}
            <button
              type="button"
              data-testid="chart-toggle-halvings"
              aria-pressed={showHalvingMarkers}
              onClick={() => setShowHalvingMarkers((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                showHalvingMarkers
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border-[var(--border-card)]'
              }`}
            >
              <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{isVi ? 'Mốc Halving' : 'Halvings'}</span>
            </button>

            {/* 2-Cluster Utility Toolbar: [PNG | Toàn màn hình] + [CSV | Cảnh báo @AtorynBot | Info On] */}
            <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                data-testid="chart-export-png"
                onClick={onExportPng}
                title={isVi ? 'Chụp ảnh PNG biểu đồ' : 'Save PNG Screenshot'}
                className="px-2 py-1 rounded-md inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">PNG</span>
              </button>
              <button
                type="button"
                data-testid="chart-fullscreen-btn"
                aria-pressed={isFullscreen}
                aria-label={isFullscreen ? (isVi ? 'Thu gọn biểu đồ' : 'Exit fullscreen') : (isVi ? 'Mở rộng toàn màn hình' : 'Fullscreen chart')}
                onClick={() => setIsFullscreen((v) => !v)}
                className="px-2 py-1 rounded-md inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline">{isVi ? 'Thu gọn' : 'Exit'}</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline">{isVi ? 'Toàn màn hình' : 'Expand'}</span>
                  </>
                )}
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                data-testid="chart-export-csv"
                onClick={onExportCsv}
                title={isVi ? 'Tải dữ liệu CSV' : 'Download CSV Data'}
                className="px-2 py-1 rounded-md inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">CSV</span>
              </button>
              <button
                type="button"
                data-testid="chart-add-alert"
                onClick={onAddAlert}
                title={isVi ? 'Đặt cảnh báo @AtorynBot' : 'Add @AtorynBot Alert'}
                className="px-2 py-1 rounded-md inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 hover:bg-[#2563EB]/10 cursor-pointer transition-colors"
              >
                <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">{isVi ? 'Cảnh báo' : 'Alert'}</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="chart-info-toggle"
              aria-expanded={showInfo}
              onClick={() => setShowInfo((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                showInfo
                  ? 'bg-[#2563EB]/10 text-[#2563EB] dark:text-blue-300 border-[#2563EB]/30'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
              }`}
            >
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{showInfo ? 'Info On ▼' : 'Info Off ▲'}</span>
            </button>
          </div>
        </div>
        {showInfo && (
          <div
            data-testid="chart-academic-info-panel"
            className="px-4 sm:px-5 py-2.5 border-b border-[var(--border-card)] bg-[#2563EB]/[0.04] text-[11.5px] text-[var(--text-secondary)] leading-relaxed flex flex-wrap gap-x-6 gap-y-1"
          >
            <span>
              <strong className="text-[var(--text-primary)]">MVRV:</strong>{' '}
              {isVi
                ? 'Vốn hóa thị trường / Giá vốn thực tế (≤ 1.0 vùng xanh tích lũy; ≥ 2.4 vùng đỏ nóng).'
                : 'Market Cap / Realized Cap (<= 1.0 accumulation band; >= 2.4 overheat band).'}
            </span>
            <span>
              <strong className="text-[var(--text-primary)]">200W MA & Realized:</strong>{' '}
              {isVi
                ? 'Các mốc tham chiếu giá vốn dài hạn chu kỳ 4 năm.'
                : 'Long-term 4-year cycle cost-basis reference anchors.'}
            </span>
          </div>
        )}

        {/* 2. Studio Controls Bar: Timeframe, Scale, Zoom, Oscillator & Overlays */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[var(--border-card)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2.5 text-xs font-medium shrink-0">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3.5">
            {/* Resolution */}
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] text-[11px] hidden sm:inline">
                {isVi ? 'Khung' : 'Res'}:
              </span>
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5">
                {(['1D', '1W'] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    data-testid={`chart-res-${res.toLowerCase()}`}
                    aria-pressed={resolution === res}
                    onClick={() => setResolution(res)}
                    className={`px-2.5 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer ${
                      resolution === res
                        ? 'bg-[var(--text-primary)] text-[var(--bg-surface)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>
            </div>

            {/* Scale (Pro only) */}
            {isPro && (
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] text-[11px] hidden sm:inline">
                {isVi ? 'Thang' : 'Scale'}:
              </span>
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5">
                <button
                  type="button"
                  data-testid="chart-scale-log"
                  aria-pressed={isLogScale}
                  onClick={() => !isLogScale && toggleScale()}
                  className={`px-2.5 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer ${
                    isLogScale
                      ? 'bg-[var(--text-primary)] text-[var(--bg-surface)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Log
                </button>
                <button
                  type="button"
                  data-testid="chart-scale-linear"
                  aria-pressed={!isLogScale}
                  onClick={() => isLogScale && toggleScale()}
                  className={`px-2.5 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer ${
                    !isLogScale
                      ? 'bg-[var(--text-primary)] text-[var(--bg-surface)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Linear
                </button>
              </div>
            </div>
            )}

            {/* Zoom / Range */}
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)] text-[11px] hidden sm:inline">
                {isVi ? 'Khoảng' : 'Zoom'}:
              </span>
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5">
                {(['90D', '1Y', '4Y', 'ALL'] as const).map((r) => (
                  <button
                    type="button"
                    key={r}
                    data-testid={`chart-range-${r.toLowerCase()}`}
                    aria-pressed={activeRange === r && !activeCyclePreset}
                    onClick={() => setActiveRange(r)}
                    className={`px-2 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer ${
                      activeRange === r && !activeCyclePreset
                        ? 'bg-[var(--text-primary)] text-[var(--bg-surface)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {onCyclePreset && (
                <div className="hidden md:inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5">
                  {(
                    [
                      { id: 'cycle4', label: 'Cycle 4' },
                      { id: 'modern', label: 'Modern Era' },
                      { id: 'bear_floor', label: 'Bear Floor' },
                    ] as const
                  ).map((cp) => (
                    <button
                      type="button"
                      key={cp.id}
                      data-testid={`chart-cycle-${cp.id}`}
                      aria-pressed={activeCyclePreset === cp.id}
                      onClick={() => onCyclePreset(cp.id)}
                      className={`px-2 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        activeCyclePreset === cp.id
                          ? 'bg-[#7C3AED] text-white'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {cp.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Sub-Pane Oscillator (Pro only) */}
            {isPro && (
            <div className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-cyan-500 hidden sm:inline shrink-0" aria-hidden="true" />
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5">
                {(
                  [
                    { id: 'none', labelVi: 'Tắt Osc', labelEn: 'Off' },
                    { id: 'mvrv', labelVi: 'MVRV', labelEn: 'MVRV' },
                    { id: 'puell', labelVi: 'Puell', labelEn: 'Puell' },
                    { id: 'mayer', labelVi: 'Mayer', labelEn: 'Mayer' },
                    { id: 'rsi', labelVi: 'RSI', labelEn: 'RSI' },
                  ] as const
                ).map((osc) => (
                  <button
                    key={osc.id}
                    type="button"
                    data-testid={`chart-osc-${osc.id}`}
                    aria-pressed={activeOscillator === osc.id}
                    onClick={() => setActiveOscillator(osc.id)}
                    className={`px-2 py-1 text-[11px] rounded-md font-bold transition-colors cursor-pointer ${
                      activeOscillator === osc.id
                        ? 'bg-cyan-600 text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isVi ? osc.labelVi : osc.labelEn}
                  </button>
                ))}
              </div>
            </div>
            )}
          </div>

          {/* Model Overlays Legend Checkboxes (Beginner-friendly in Simple Mode, Full in Pro) */}
          {!isPro ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              <label className="flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={visibleModels.has('200w')}
                  onChange={() => toggleModel('200w')}
                  className="rounded accent-[#10B981]"
                />
                <span className="w-2.5 h-0.5 bg-[#10B981] inline-block" />
                <span>
                  {isVi ? '200W MA (Tham chiếu dài hạn)' : '200W MA (Long-Term Reference)'}
                  {overlayReadout?.ma200w ? (
                    <span className="ml-1 font-mono text-[10px] text-[#10B981]">
                      {formatUSD(overlayReadout.ma200w, 0)}
                    </span>
                  ) : null}
                </span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={visibleModels.has('powerlaw')}
                  onChange={() => toggleModel('powerlaw')}
                  className="rounded accent-[#7C3AED]"
                />
                <span className="w-2.5 h-0.5 bg-[#7C3AED] inline-block" />
                <span>
                  {isVi ? 'Xu hướng giá trị hợp lý' : 'Fair Value Trend'}
                  {overlayReadout?.powerLaw ? (
                    <span className="ml-1 font-mono text-[10px] text-[#7C3AED] dark:text-[#C4B5FD]">
                      {formatUSD(overlayReadout.powerLaw, 0)}
                    </span>
                  ) : null}
                </span>
              </label>
              <button
                type="button"
                onClick={() => setExperienceMode('pro')}
                className="px-2.5 py-1 rounded-lg bg-violet-500/12 hover:bg-violet-500/20 text-violet-700 dark:text-violet-300 border border-violet-500/25 font-bold cursor-pointer"
              >
                {isVi ? '+ Chỉ báo Chuyên sâu' : '+ Pro Indicators'}
              </button>
            </div>
          ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('picycle')}
                onChange={() => toggleModel('picycle')}
                className="rounded accent-[#F59E0B]"
              />
              <span className="w-2.5 h-0.5 bg-[#F59E0B] inline-block" />
              <span>
                {isVi ? 'Pi Cycle Động (111/350×1.555)' : 'Dynamic Pi Cycle (111/350×1.555)'}
                {visibleModels.has('picycle') && overlayReadout?.piCycleTop ? (
                  <span className="ml-1 font-mono text-[10px] text-[#D97706] dark:text-[#FBBF24]">
                    {formatUSD(overlayReadout.piCycleTop, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('200w')}
                onChange={() => toggleModel('200w')}
                className="rounded accent-[#10B981]"
              />
              <span className="w-2.5 h-0.5 bg-[#10B981] inline-block" />
              <span>
                {isVi ? '200W MA (Tham chiếu dài hạn)' : '200W MA (Long-Term Ref)'}
                {visibleModels.has('200w') && overlayReadout?.ma200w ? (
                  <span className="ml-1 font-mono text-[10px] text-[#059669] dark:text-[#34D399]">
                    {formatUSD(overlayReadout.ma200w, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('powerlaw')}
                onChange={() => toggleModel('powerlaw')}
                className="rounded accent-[#7C3AED]"
              />
              <span className="w-2.5 h-0.5 bg-[#7C3AED] inline-block" />
              <span>
                Power Law
                {visibleModels.has('powerlaw') && overlayReadout?.powerLaw ? (
                  <span className="ml-1 font-mono text-[10px] text-[#7C3AED] dark:text-[#C4B5FD]">
                    {formatUSD(overlayReadout.powerLaw, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('realized')}
                onChange={() => toggleModel('realized')}
                className="rounded accent-[#2563EB]"
              />
              <span className="w-2.5 h-0.5 bg-[#2563EB] inline-block" />
              <span>
                Realized Price
                {visibleModels.has('realized') && overlayReadout?.realizedPrice ? (
                  <span className="ml-1 font-mono text-[10px] text-[#2563EB] dark:text-[#60A5FA]">
                    {formatUSD(overlayReadout.realizedPrice, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('sth')}
                onChange={() => toggleModel('sth')}
                className="rounded accent-[#06B6D4]"
              />
              <span className="w-2.5 h-0.5 bg-[#06B6D4] inline-block" />
              <span>
                STH (155D VWAP)
                {visibleModels.has('sth') && overlayReadout?.sthCostBasis ? (
                  <span className="ml-1 font-mono text-[10px] text-[#0891B2] dark:text-[#22D3EE]">
                    {formatUSD(overlayReadout.sthCostBasis, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer hover:text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={visibleModels.has('cone90d')}
                onChange={() => toggleModel('cone90d')}
                className="rounded accent-[#8B5CF6]"
              />
              <span className="w-2.5 h-0.5 bg-[#8B5CF6] inline-block" />
              <span>
                90D Cone
                {visibleModels.has('cone90d') && overlayReadout?.coneRange ? (
                  <span className="ml-1 font-mono text-[10px] text-[#7C3AED] dark:text-[#C4B5FD]">
                    {formatUSD(overlayReadout.coneRange.p10, 0)}–{formatUSD(overlayReadout.coneRange.p90, 0)}
                  </span>
                ) : null}
              </span>
            </label>

            <button
              type="button"
              onClick={toggleAllModels}
              className="text-[10px] font-mono px-2 py-0.5 rounded border border-[var(--border-card)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {isVi ? 'Bật/Tắt Hết' : 'All'}
            </button>
          </div>
          )}
        </div>
    </>
  );
};
