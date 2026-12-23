import React from 'react';
import { Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react';
import { formatUSD } from '../../../lib/formatters';
import type { ExperienceMode } from '../../../types';

export interface ChartStudioToolbarProps {
  isVi: boolean;
  isPro: boolean;
  hoverTime: string | null;
  hudClose: number;
  hudFair: number;
  hudDiffPct: number;
  latest: string;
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
    maUnit?: 'USD'|'USDT';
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
  latest,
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
  const [expanded, setExpanded] = React.useState(false);
  const range = overlayReadout?.coneRange;
  const layers = [
    ['200w', '200W MA', '#10B981', overlayReadout?.ma200w],
    ['powerlaw', 'Power Law', '#7C3AED', overlayReadout?.powerLaw],
    ['picycle', 'Pi Cycle', '#F59E0B', overlayReadout?.piCycleTop],
    ['realized', 'Realized', '#3B82F6', overlayReadout?.realizedPrice],
    ['sth', 'STH 155D', '#06B6D4', overlayReadout?.sthCostBasis],
    ['cone90d', 'OU 90D', '#0891B2', undefined],
  ] as const;
  return (
    <header className="btc-tools">
      <div className="btc-tools-head">
        <div>
          <h2 className="font-semibold text-base text-[var(--text-primary)]">
            {isVi ? 'Giá Bitcoin' : 'Bitcoin price'} <span className="text-xs font-normal">USD / USDT</span>
          </h2>
          <div className="mt-1 tabular-nums">
            {hoverTime ?? (isVi ? 'Nến cuối' : 'Last bar')} · <strong>{formatUSD(hudClose, 0)}</strong>
          </div>
        </div>
        <div className="btc-tool-actions">
          <button type="button" data-testid="chart-advanced" aria-expanded={expanded}
            aria-controls="market-indicators" onClick={() => setExpanded(v => !v)}>
            <SlidersHorizontal size={15} />{isVi ? 'Công cụ' : 'Tools'} ({visibleModels.size})
          </button>
          <button type="button" data-testid="chart-fullscreen-btn" aria-pressed={isFullscreen}
            aria-label={isFullscreen ? (isVi ? 'Thu gọn' : 'Exit fullscreen') : (isVi ? 'Toàn màn hình' : 'Fullscreen')}
            onClick={() => setIsFullscreen(v => !v)}>
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>
      <div className="btc-latest">{latest}</div>
      <div className="btc-tools-row">
        <Choices name="res" label={isVi ? 'Nến' : 'Resolution'} options={['1D', '1W']}
          value={resolution} select={setResolution} />
        <Choices name="range" label={isVi ? 'Khoảng' : 'Range'} options={['90D', '1Y', '4Y', 'ALL']}
          value={activeCyclePreset ? null : activeRange} select={setActiveRange} />
        <Choices name="scale" label={isVi ? 'Thang' : 'Scale'} options={['log', 'linear']}
          labels={['Log', isVi ? 'Tuyến tính' : 'Linear']} value={isLogScale ? 'log' : 'linear'}
          select={id => { if ((id === 'log') !== isLogScale) toggleScale(); }} />
        <Choices name="type" label={isVi ? 'Kiểu' : 'Style'} options={['area', 'candle']}
          labels={isVi ? ['Vùng', 'Nến'] : ['Area', 'Candles']} value={chartType} select={setChartType} />
      </div>
      <div id="market-indicators" hidden={!expanded}>
        <div className="btc-extra">
          <div className="btc-tools-row">
            {onCyclePreset && <Choices name="cycle" label={isVi ? 'Chu kỳ' : 'Cycle'}
              options={['cycle4', 'modern', 'bear_floor']} labels={['Cycle 4', 'Modern', 'Bear Floor']}
              value={activeCyclePreset ?? null} select={onCyclePreset} />}
            {isPro && <Choices name="osc" label={isVi ? 'Dao động' : 'Oscillator'}
              options={['none', 'mvrv', 'puell', 'mayer', 'rsi']}
              labels={[isVi ? 'Tắt' : 'Off', 'MVRV', 'Puell', 'Mayer', 'RSI']}
              value={activeOscillator} select={setActiveOscillator} />}
          </div>
          <div className="btc-tool-actions">
            {layers.map(([key, label, color, value]) => (
              <label key={key}>
                <input type="checkbox" checked={visibleModels.has(key)}
                  onChange={() => toggleModel(key)} style={{ accentColor: color }} />
                {label}
                {visibleModels.has(key) && value != null && <strong>{key==='200w' && overlayReadout?.maUnit==='USDT'
                  ? value.toLocaleString('en-US')+' USDT' : formatUSD(value, 0)}</strong>}
                {key === 'cone90d' && visibleModels.has(key) && range &&
                  <span>{formatUSD(range.p10, 0)}–{formatUSD(range.p90, 0)}</span>}
              </label>
            ))}
            <button type="button" onClick={toggleAllModels}>{isVi ? 'Bật/tắt tất cả' : 'Toggle all'}</button>
            {!isPro && <button type="button" onClick={() => setExperienceMode('pro')}>
              {isVi ? 'Mở chỉ báo nâng cao' : 'Pro indicators'}
            </button>}
          </div>
          <div className="btc-tool-actions">
            <button type="button" data-testid="chart-toggle-halvings" aria-pressed={showHalvingMarkers}
              onClick={() => setShowHalvingMarkers(v => !v)}>{isVi ? 'Mốc chu kỳ' : 'Cycle markers'}</button>
            <button type="button" data-testid="chart-export-png" onClick={onExportPng}>PNG</button>
            <button type="button" data-testid="chart-export-csv" onClick={onExportCsv}>CSV</button>
            <button type="button" data-testid="chart-add-alert" onClick={onAddAlert}>{isVi ? 'Cảnh báo' : 'Alerts'}</button>
            <button type="button" data-testid="chart-info-toggle" aria-expanded={showInfo}
              onClick={() => setShowInfo(v => !v)}>{isVi ? 'Cách đọc' : 'Guide'}</button>
          </div>
          {showInfo && <div data-testid="chart-academic-info-panel">
            <p>Power Law · {formatUSD(hudFair, 0)} ({hudDiffPct.toFixed(1)}%)</p>
            {isVi ? '200W MA là trung bình 200 tuần. MVRV so sánh vốn hóa thị trường với vốn hóa thực hiện. Các lớp là ước tính. CSV gồm tối đa 365 nến gần nhất.'
              : '200W MA is a 200-week average. MVRV compares market and realized cap. Overlays are estimates. CSV contains up to 365 recent bars.'}
          </div>}
        </div>
      </div>
    </header>
  );
};

function Choices<T extends string>({ name, label, options, labels, value, select }: {
  name: string;
  label: string;
  options: readonly T[];
  labels?: string[];
  value: T | null;
  select: (option: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="btc-options">
      <span>{label}</span>
      <div>
        {options.map((id, index) => (
          <button type="button" key={id} data-testid={`chart-${name}-${id.toLowerCase()}`}
            aria-pressed={value === id} onClick={() => select(id)}>
            {labels?.[index] ?? id}
          </button>
        ))}
      </div>
    </div>
  );
}
