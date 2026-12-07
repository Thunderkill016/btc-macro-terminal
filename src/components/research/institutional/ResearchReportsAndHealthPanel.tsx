import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  FileText,
  Download,
  Printer,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  BarChart3,
  PlusCircle,
} from 'lucide-react';
import { useTerminalStore } from '../../../store/useTerminalStore';
import { HISTORICAL_DAILY_CANDLES } from '../../../data/historicalMultiCycleCandles';
import {
  computeInstitutionalRiskSuite,
  computePriceVolumeProfile,
  evaluateQuantModelRegistry,
  runDataQualityAudit,
} from '../../../domain/quant/institutionalResearchEngine';
import {
  DataHealthResponse,
  Layer1DataIntegrityReport,
  SavedResearchReport,
  fetchInstitutionalDataHealth,
  fetchLayer1DataIntegrityAudit,
  listInstitutionalReports,
  saveInstitutionalReport,
} from '../../../infrastructure/api/institutionalQuantClient';

export const ResearchReportsAndHealthPanel: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const ticker = useTerminalStore((s) => s.ticker);
  const storeCandles = useTerminalStore((s) => s.candles);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const realFutures = useTerminalStore((s) => s.realFutures);
  const isVi = locale === 'vi';
  const idBase = useId();

  const candles = useMemo(
    () => (storeCandles && storeCandles.length >= 120 ? storeCandles : HISTORICAL_DAILY_CANDLES),
    [storeCandles]
  );

  const [health, setHealth] = useState<DataHealthResponse | null>(null);
  const [layer1Audit, setLayer1Audit] = useState<Layer1DataIntegrityReport | null>(null);
  const [layer1Loading, setLayer1Loading] = useState(false);
  const [reports, setReports] = useState<SavedResearchReport[]>([]);
  const [title, setTitle] = useState(
    isVi ? 'Báo Cáo Định Lượng BTC/USDT — Rủi Ro & Chu Kỳ' : 'BTC/USDT Institutional Quant & Risk Snapshot'
  );
  const [category, setCategory] = useState('QUANT_RESEARCH');
  const [summary, setSummary] = useState(
    isVi
      ? 'Đánh giá trạng thái chu kỳ, mô hình xác suất Walk-Forward, VaR 95%/99% và kiểm toán chất lượng dữ liệu đa sàn.'
      : 'Institutional review covering regime models, Walk-Forward calibration, 95%/99% VaR tail risk, and multi-exchange data integrity.'
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchInstitutionalDataHealth(),
      fetchLayer1DataIntegrityAudit(),
      listInstitutionalReports(),
    ]).then(([h, l1, rpts]) => {
      if (!active) return;
      setHealth(h);
      setLayer1Audit(l1);
      setReports(rpts);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleRunLayer1Audit = async (simulateOutage: boolean) => {
    setLayer1Loading(true);
    try {
      const fresh = await fetchLayer1DataIntegrityAudit({ refresh: !simulateOutage, simulateOutage });
      if (fresh) setLayer1Audit(fresh);
    } finally {
      setLayer1Loading(false);
    }
  };

  const risk = useMemo(() => computeInstitutionalRiskSuite(candles, 180, 100000), [candles]);
  const volumeProfile = useMemo(() => computePriceVolumeProfile(candles.slice(-180), 14), [candles]);

  const dqAudit = useMemo(() => {
    const secondarySpot =
      health?.cross_exchange_consistency?.coinbase_spot_usd ??
      health?.cross_exchange_consistency?.okx_spot_usd ??
      (realFutures?.markPrice && realFutures.markPrice > 1000 ? realFutures.markPrice : null) ??
      (derivatives?.markPrice && derivatives.markPrice > 1000 ? derivatives.markPrice : null);
    return runDataQualityAudit({
      candles,
      primarySpotPrice: ticker.price || candles[candles.length - 1]?.close || 68000,
      secondarySpotPrice: secondarySpot,
      lastUpdatedMs: ticker.lastUpdated || Date.now(),
    });
  }, [candles, ticker.price, ticker.lastUpdated, health, realFutures?.markPrice, derivatives?.markPrice]);

  const handleSaveReport = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (title.trim().length < 3) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const models = evaluateQuantModelRegistry(candles);
      const hmm = models.find((m) => m.key === 'hmm_3state');
      const garch = models.find((m) => m.key === 'garch_11');
      const created = await saveInstitutionalReport({
        title: title.trim(),
        category,
        author: 'BTC Quant Research Desk',
        summary: summary.trim(),
        payload: {
          spot_price_usd: ticker.price,
          confluence_score: confluence?.totalScore ?? null,
          hmm_regime: hmm?.regimeLabel ?? 'sideways',
          garch_1d_vol_pct: garch?.predictedVolAnnPct ?? null,
          var95_pct: risk.var95.historicalVarPct,
          var99_pct: risk.var99.historicalVarPct,
          cvar99_pct: risk.var99.expectedShortfallPct,
          max_drawdown_pct: risk.maxDrawdownPct,
          data_quality_health: dqAudit.overallHealth,
        },
      });
      setReports((prev) => [created, ...prev.filter((r) => r.id !== created.id)].slice(0, 25));
      setStatusMsg(
        isVi
          ? `Đã tạo báo cáo "${created.title}" (${created.storage === 'cloudflare_d1' ? 'Cloudflare D1' : 'Bộ nhớ cục bộ'}).`
          : `Saved report "${created.title}" (${created.storage === 'cloudflare_d1' ? 'Cloudflare D1' : 'Local storage'}).`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['Metric', 'Value'],
      ['Generated_UTC', new Date().toISOString()],
      ['Asset', 'BTC/USDT'],
      ['Spot_Price_USD', String(ticker.price || 0)],
      ['Confluence_Score', String(confluence?.totalScore ?? '')],
      ['Annualized_Vol_Pct', String(risk.annualizedVolPct)],
      ['Max_Drawdown_Pct', String(risk.maxDrawdownPct)],
      ['Sharpe_Ratio', String(risk.sharpeRatio)],
      ['VaR_95_Historical_Pct', String(risk.var95.historicalVarPct)],
      ['CVaR_95_Pct', String(risk.var95.expectedShortfallPct)],
      ['VaR_99_Historical_Pct', String(risk.var99.historicalVarPct)],
      ['CVaR_99_Pct', String(risk.var99.expectedShortfallPct)],
      ['Data_Quality_Health', dqAudit.overallHealth],
      ['Valid_Bars', String(dqAudit.validBars)],
      ['Quarantined_Bars', String(dqAudit.quarantinedBars)],
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `btc-quant-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div className="space-y-5" data-testid="institutional-reports-and-health">
      {/* Research Report Builder + CSV/PDF Export */}
      <section id="settings-reports" className="scroll-mt-20 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/12 border border-sky-500/25 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id={`${idBase}-report-form-heading`} className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                {isVi ? 'Báo Cáo Nghiên Cứu Định Chế & Xuất CSV / PDF' : 'Institutional Research Reports & CSV / PDF Export'}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {isVi
                  ? 'Lưu trữ ảnh chụp nghiên cứu vào Cloudflare D1 kèm xuất bảng CSV và bản in PDF chuẩn nghiên cứu.'
                  : 'Persist auditable quant snapshots to Cloudflare D1 with 1-click CSV export and print-ready PDF output.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleExportCsv}
              data-testid="export-report-csv-btn"
              className="min-h-[36px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              data-testid="export-report-pdf-btn"
              className="min-h-[36px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
              <span>{isVi ? 'In / Lưu PDF' : 'Print / PDF'}</span>
            </button>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSaveReport(e)}
          aria-labelledby={`${idBase}-report-form-heading`}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end no-print"
        >
          <div className="md:col-span-5 flex flex-col gap-1">
            <label htmlFor={`${idBase}-title`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Tiêu đề báo cáo *' : 'Report Title *'}
            </label>
            <input
              id={`${idBase}-title`}
              name="title"
              type="text"
              required
              minLength={3}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            />
          </div>

          <div className="md:col-span-3 flex flex-col gap-1">
            <label htmlFor={`${idBase}-cat`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Phân loại' : 'Category'}
            </label>
            <select
              id={`${idBase}-cat`}
              name="category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            >
              <option value="QUANT_RESEARCH">Quant Research</option>
              <option value="RISK_AUDIT">Risk & VaR Audit</option>
              <option value="CYCLE_MEMO">Cycle & Macro Memo</option>
              <option value="DATA_GOVERNANCE">Data Governance</option>
            </select>
          </div>

          <div className="md:col-span-4 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              data-testid="save-report-btn"
              className="w-full min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saving ? (isVi ? 'Đang lưu...' : 'Saving...') : isVi ? 'Chụp & Lưu Báo Cáo' : 'Snapshot & Save Report'}</span>
            </button>
          </div>

          <div className="md:col-span-12 flex flex-col gap-1">
            <label htmlFor={`${idBase}-summary`} className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Tóm tắt nhận định phân tích' : 'Executive Research Commentary'}
            </label>
            <textarea
              id={`${idBase}-summary`}
              name="summary"
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-2.5 text-xs text-[var(--text-primary)]"
            />
          </div>
        </form>

        {statusMsg && (
          <div role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3 py-2">
            {statusMsg}
          </div>
        )}

        {reports.length > 0 && (
          <div tabIndex={0} role="region" aria-label={isVi ? 'Kho lưu trữ báo cáo nghiên cứu' : 'Research report archive'} className="quant-table-wrapper">
            <table className="text-xs">
              <thead>
                <tr className="border-b border-[var(--border-card)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th scope="col" className="px-3 py-2 text-left font-bold">{isVi ? 'Tiêu Đề' : 'Title'}</th>
                  <th scope="col" className="px-3 py-2 text-left font-bold">{isVi ? 'Nhóm' : 'Category'}</th>
                  <th scope="col" className="px-3 py-2 text-right font-bold">Spot / VaR99</th>
                  <th scope="col" className="px-3 py-2 text-left font-bold">{isVi ? 'Thời Gian' : 'Created'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {reports.slice(0, 8).map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--bg-elevated)]/60">
                    <th scope="row" className="px-3 py-2 text-left font-semibold text-[var(--text-primary)]">
                      <div>{r.title}</div>
                      <div className="text-[11px] font-normal text-[var(--text-muted)] line-clamp-1">{r.summary}</div>
                    </th>
                    <td className="px-3 py-2 font-mono text-[10px] text-[var(--text-secondary)] whitespace-nowrap">{r.category}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {r.payload?.spot_price_usd ? `$${Math.round(Number(r.payload.spot_price_usd)).toLocaleString('en-US')}` : '—'}
                      {r.payload?.var99_pct ? ` • -${r.payload.var99_pct}%` : ''}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                      {new Date(r.created_at).toLocaleString('en-US')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6-Check Data Quality Audit + Volume Profile POC */}
      <div id="settings-dq-audit" className="scroll-mt-20 grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {isVi ? 'Kiểm Toán Chất Lượng Dữ Liệu (6 Tiêu Chuẩn)' : '6-Check Data Quality Audit'}
              </h3>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border whitespace-nowrap shrink-0 ${
                dqAudit.overallHealth === 'healthy'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
              }`}
            >
              {dqAudit.overallHealth} • {dqAudit.validBars.toLocaleString('en-US')} bars
            </span>
          </div>

          <div className="space-y-2">
            {dqAudit.checks.map((c) => (
              <div
                key={c.checkType}
                className="flex items-start justify-between gap-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] px-3 py-2 text-xs"
              >
                <div className="flex items-start gap-2">
                  {c.status === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : c.status === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-mono font-bold uppercase text-[10.5px] text-[var(--text-primary)]">{c.checkType}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{isVi ? c.detailVi : c.detailEn}</div>
                  </div>
                </div>
                <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                  Q={c.quarantinedCount}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-500" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {isVi ? 'Hồ Sơ Khối Lượng Theo Vùng Giá (180D Volume Profile & POC)' : '180D Price Volume Profile & Point of Control (POC)'}
              </h3>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)] whitespace-nowrap shrink-0">14 Bins</span>
          </div>

          <div className="space-y-1.5">
            {volumeProfile.map((b, idx) => (
              <div key={idx} className="grid grid-cols-12 items-center gap-2 text-[11px] font-mono">
                <span className="col-span-4 text-[var(--text-secondary)] tabular-nums truncate">
                  ${b.priceLow.toLocaleString('en-US')}–${b.priceHigh.toLocaleString('en-US')}
                </span>
                <div className="col-span-6 h-3 rounded bg-[var(--bg-elevated)] overflow-hidden">
                  <div
                    className={`h-full rounded ${b.isPoc ? 'bg-amber-500' : 'bg-indigo-500/70'}`}
                    style={{ width: `${Math.min(100, b.volumePct * 3.5)}%` }}
                  />
                </div>
                <span className={`col-span-2 text-right tabular-nums ${b.isPoc ? 'font-extrabold text-amber-600 dark:text-amber-300' : 'text-[var(--text-muted)]'}`}>
                  {b.isPoc ? 'POC ' : ''}{b.volumePct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Live Provider Health & Provenance Matrix */}
      <section id="settings-live-provenance" className="scroll-mt-20 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${idBase}-providers-heading`} className="text-sm font-bold text-[var(--text-primary)]">
            {isVi ? 'Sức Khỏe Nguồn Dữ Liệu & Đối Chiếu Đa Sàn (Live Provenance)' : 'Live Data Provider Health & Cross-Exchange Consistency'}
          </h3>
          {health?.cross_exchange_consistency && (
            <span className="text-xs font-mono text-[var(--text-muted)]">
              Coinbase: ${health.cross_exchange_consistency.coinbase_spot_usd?.toLocaleString('en-US') ?? '—'} • Spread:{' '}
              {health.cross_exchange_consistency.spread_pct !== null
                ? `${health.cross_exchange_consistency.spread_pct}%`
                : '—'}{' '}
              • {health.probe_latency_ms}ms
            </span>
          )}
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={`${idBase}-providers-heading`}
          className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] overflow-hidden"
        >
          <table data-testid="live-provenance-table" className="w-full table-fixed text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-card)] bg-[var(--bg-elevated)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                <th scope="col" className="w-[52%] px-3 py-2 text-left font-bold">
                  {isVi ? 'Nguồn dữ liệu & Ghi chú' : 'Provider & Provenance Note'}
                </th>
                <th scope="col" className="w-[20%] px-3 py-2 text-left font-bold">
                  {isVi ? 'Trạng Thái' : 'Status'}
                </th>
                <th scope="col" className="w-[28%] px-3 py-2 text-left font-bold">
                  {isVi ? 'Tần Suất' : 'Cadence'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {(health?.providers || []).map((p) => (
                <tr key={p.id} className="hover:bg-[var(--bg-elevated)]/60 align-top">
                  <th scope="row" className="px-3 py-2.5 text-left font-bold text-[var(--text-primary)] whitespace-normal break-words">
                    <div className="leading-snug">{p.name}</div>
                    <p className="mt-1 text-[11px] font-normal text-[var(--text-muted)] leading-relaxed whitespace-normal break-words">
                      {p.note}
                    </p>
                    {p.requires_env && !p.configured && (
                      <div className="mt-1.5 inline-flex flex-wrap items-center gap-1 text-[10px] font-normal text-[var(--text-secondary)]">
                        <span className="font-semibold text-[var(--text-muted)]">Secret:</span>
                        <code className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[10px] font-mono text-[var(--text-primary)] break-all">
                          {p.requires_env}
                        </code>
                      </div>
                    )}
                  </th>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border whitespace-nowrap ${
                        p.status === 'live'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                          : p.status === 'delayed'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {p.id === 'coinmetrics_community' && p.status === 'live'
                        ? 'T-1 LIVE'
                        : p.id === 'bgeometrics_onchain' && p.status === 'live'
                        ? 'T-1 LIVE'
                        : p.status}
                    </span>
                    {p.status === 'delayed' && p.observed_at && (
                      <div className="mt-1 text-[10px] font-mono text-[var(--text-muted)] leading-tight break-all">
                        {p.observed_at.slice(0, 16).replace('T', ' ')}Z
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] font-mono text-[var(--text-secondary)] whitespace-normal break-words leading-relaxed">
                    <div>{p.update_frequency}</div>
                    {p.status === 'delayed' && p.observed_at && (
                      <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                        Cache: {p.observed_at.slice(11, 16)} UTC
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Layer 1 Daily 00:00 UTC Data Integrity Audit Panel */}
      <section
        id="settings-layer1-audit"
        data-testid="layer1-data-integrity-panel"
        className="scroll-mt-20 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {isVi
                  ? 'Lớp 1 — Kiểm Toán Toàn Vẹn Dữ Liệu (Định Kỳ 00:00 UTC)'
                  : 'Layer 1 — Automated Data Integrity Audit (00:00 UTC Schedule)'}
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                {isVi
                  ? 'Đối chiếu ngưỡng sai số tổ chức: Spot < 0.1% · On-Chain < 2% · FRED H.4.1 = 0% · Farside ETF < 1% · Diễn tập LKG.'
                  : 'Institutional bounds: Spot < 0.1% · On-Chain < 2% · FRED = 0% · Farside ETF < 1% · Zero-Mock LKG Outage Drill.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {layer1Audit && (
              <span
                data-testid="layer1-overall-badge"
                className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-mono font-bold uppercase border whitespace-nowrap ${
                  layer1Audit.overall_status === 'pass'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : layer1Audit.overall_status === 'warn'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                }`}
              >
                {layer1Audit.passed_count}/{layer1Audit.total_checks} PASS · {layer1Audit.overall_status}
              </span>
            )}
            <button
              type="button"
              disabled={layer1Loading}
              onClick={() => handleRunLayer1Audit(false)}
              className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            >
              {layer1Loading ? (isVi ? 'Đang kiểm toán...' : 'Auditing...') : isVi ? 'Chạy Audit Live' : 'Run Live Audit'}
            </button>
            <button
              type="button"
              data-testid="layer1-outage-drill-btn"
              disabled={layer1Loading}
              onClick={() => handleRunLayer1Audit(true)}
              className="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-semibold text-amber-700 dark:text-amber-300 cursor-pointer disabled:opacity-50"
            >
              {isVi ? 'Diễn Tập Ngắt API (LKG)' : 'Simulate Outage (LKG)'}
            </button>
          </div>
        </div>

        {layer1Audit ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {layer1Audit.checks.map((chk) => (
              <div
                key={chk.id}
                className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3 flex flex-col justify-between gap-1.5 text-xs"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <span className="font-bold text-[11px] text-[var(--text-primary)] leading-snug">
                    {isVi ? chk.label_vi : chk.label_en}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[9.5px] font-bold uppercase shrink-0 ${
                      chk.status === 'pass'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : chk.status === 'warn'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {chk.status}
                  </span>
                </div>
                <div className="font-mono text-[11px] font-bold text-[#2563EB] dark:text-blue-400 tabular-nums">
                  {chk.observed_value}
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)] leading-snug">
                  {isVi ? chk.detail_vi : chk.detail_en}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-4 text-center text-xs text-[var(--text-muted)]">
            {isVi ? 'Đang tải báo cáo kiểm toán Lớp 1 từ D1 Edge...' : 'Loading Layer 1 D1 Edge integrity report...'}
          </div>
        )}
      </section>
    </div>
  );
};
