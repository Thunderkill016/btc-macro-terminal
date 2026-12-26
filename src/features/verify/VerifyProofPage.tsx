import {CanonicalMarket} from '../../shared/ui/CanonicalMarket';
import { storedCentral80 } from './ledgerEvidence';
import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Hash,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { LedgerV2VerifierCard } from '../../components/verify/LedgerV2VerifierCard';
import {
  EDGE_WORKER_BASE,
  fetchEdgeForecastLedger,
  fetchVerifyProofBundle,
  triggerOtsUpgradeCheck,
  type VerifyProofBundleResponse,
} from '../../infrastructure/api/edgeQuantClient';
import {
  readCachedWalkForwardAudit,
  writeCachedWalkForwardAudit,
} from '../../lib/swrCacheHelpers';
import {
  computeCanonicalForecastSha256,
  computeMerkleRootSha256,
  type VerifiedForecastLedgerEntry,
} from '../../domain/quant/modernForecastModels';
import { yieldToMain } from '../../lib/modernScheduler';
import {
  FormulaDisclosure,
  MetricKpiCard,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';
import { LiveTrackRecordPanel } from './LiveTrackRecordPanel';

interface LocalCryptoVerificationResult {
  verified: boolean | null;
  checkedEntries: number;
  brokenIndex: number | null;
  localMerkleRoot: string;
  merkleMatchesServer: boolean | null;
  elapsedMs: number;
  verifiedAtIso: string;
}

interface StrategyGateEventClient {
  id: number;
  date_utc: string;
  timestamp_utc: string;
  prev_gate_state: string | null;
  new_gate_state: string;
  gate_label_vi: string;
  spot_price: number;
  mvrv: number;
  coinbase_premium_pct: number | null;
  etf_7d_usd_m: number | null;
  bma_prob_up_pct: number | null;
  raw_kelly: number;
  applied_multiplier: number;
  prev_event_hash: string;
  event_hash: string;
  anchor_ledger_hash: string | null;
}

async function computeStrategyGateSha256Browser(ev: StrategyGateEventClient): Promise<string> {
  const payload = JSON.stringify({
    time: ev.timestamp_utc,
    prev: ev.prev_event_hash,
    from: ev.prev_gate_state ?? null,
    to: ev.new_gate_state,
    spot: Number(ev.spot_price.toFixed(2)),
    mvrv: Number(ev.mvrv.toFixed(4)),
    cb: ev.coinbase_premium_pct !== null ? Number(ev.coinbase_premium_pct.toFixed(4)) : null,
    etf7d: ev.etf_7d_usd_m !== null ? Number(ev.etf_7d_usd_m.toFixed(2)) : null,
    bma: ev.bma_prob_up_pct !== null ? Number(ev.bma_prob_up_pct.toFixed(2)) : null,
    kelly: Number(ev.raw_kelly.toFixed(2)),
    mult: Number(ev.applied_multiplier.toFixed(2)),
    anchor: ev.anchor_ledger_hash ?? null,
  });
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const VerifyProofPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const edgeForecastLedger = useTerminalStore((s) => s.edgeForecastLedger);
  const edgeWalkForwardAudit = useTerminalStore((s) => s.edgeWalkForwardAudit);
  const setEdgeForecastLedgerAndAudit = useTerminalStore((s) => s.setEdgeForecastLedgerAndAudit);
  const isVi = locale === 'vi';
  const tableHeadingId = useId();

  const [bundle, setBundle] = useState<VerifyProofBundleResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [wfTimedOutFallback, setWfTimedOutFallback] = useState<boolean>(false);
  const [verifyingLocal, setVerifyingLocal] = useState<boolean>(false);
  const [localResult, setLocalResult] = useState<LocalCryptoVerificationResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [upgradingOts, setUpgradingOts] = useState<boolean>(false);
  const [gateEvents, setGateEvents] = useState<StrategyGateEventClient[]>([]);
  const [gateVerifiedCount, setGateVerifiedCount] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<'track' | 'ledger' | 'gates' | 'v2'>('track');
  const [showAllLedger, setShowAllLedger] = useState<boolean>(false);

  const loadProofBundle = async () => {
    setLoading(true);
    const timeoutFallback = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000));
    const [data, gatesRes] = await Promise.all([
      Promise.race([fetchVerifyProofBundle(), timeoutFallback]),
      Promise.race([
        fetch(`${EDGE_WORKER_BASE}/api/v1/verify/strategy-gates?limit=20`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        timeoutFallback,
      ]),
    ]);
    let resolvedBundle = data;
    if (!resolvedBundle || !resolvedBundle.walkForwardAudit) {
      // 8s timeout fallback: query lightweight /api/forecast-ledger D1 Walk-Forward record
      const d1Fallback = await fetchEdgeForecastLedger().catch(() => null);
      if (d1Fallback) {
        resolvedBundle = resolvedBundle
          ? {
              ...resolvedBundle,
              walkForwardAudit: resolvedBundle.walkForwardAudit ?? d1Fallback.walkForwardAudit,
            }
          : d1Fallback;
      }
      setWfTimedOutFallback(true);
    }
    if (resolvedBundle) {
      setBundle(resolvedBundle);
      if (resolvedBundle.walkForwardAudit?.status === 'verified_causal_walk_forward') {
        writeCachedWalkForwardAudit(resolvedBundle.walkForwardAudit);
      }
      setEdgeForecastLedgerAndAudit(
        resolvedBundle.entries ?? null,
        Boolean(resolvedBundle.chainVerified),
        resolvedBundle.walkForwardAudit ?? null
      );
    }
    const evList = Array.isArray((gatesRes as { events?: StrategyGateEventClient[] } | null)?.events)
      ? ((gatesRes as { events: StrategyGateEventClient[] }).events)
      : [];
    setGateEvents(evList);
    if (evList.length > 0 && typeof crypto !== 'undefined' && crypto.subtle) {
      let okCount = 0;
      for (const ev of evList) {
        const expected = await computeStrategyGateSha256Browser(ev).catch(() => '');
        if (expected === ev.event_hash) okCount++;
      }
      setGateVerifiedCount(okCount);
    } else {
      setGateVerifiedCount(0);
    }
    setLoading(false);
  };

  const handleCheckOtsUpgrade = async () => {
    if (upgradingOts) return;
    setUpgradingOts(true);
    try {
      const res = await triggerOtsUpgradeCheck(bundle?.otsAnchor?.merkleRoot || activeMerkleRoot);
      if (res.otsAnchor) {
        setBundle((prev) => (prev ? { ...prev, otsAnchor: res.otsAnchor ?? prev.otsAnchor } : prev));
      }
    } finally {
      setUpgradingOts(false);
    }
  };

  useEffect(() => {
    void loadProofBundle();
    const timer8s = setTimeout(() => {
      setWfTimedOutFallback(true);
    }, 8000);
    return () => clearTimeout(timer8s);
  }, []);

  const entries: VerifiedForecastLedgerEntry[] = useMemo(() => {
    if (bundle?.entries && bundle.entries.length > 0) return bundle.entries;
    if (edgeForecastLedger && edgeForecastLedger.length > 0) return edgeForecastLedger;
    return [];
  }, [bundle, edgeForecastLedger]);

  // Run Zero-Trust Browser WebCrypto SHA-256 + Pairwise Merkle Root Verification
  // Yields periodically via `yieldToMain()` (`scheduler.yield()` with setTimeout fallback) to preserve 60 FPS INP.
  const runId = React.useRef(0);
  const runZeroTrustBrowserVerification = async (targetEntries: VerifiedForecastLedgerEntry[]) => {
    if (!targetEntries || targetEntries.length === 0) return;
    const run = ++runId.current;
    setLocalResult(null);
    setVerifyingLocal(true);
    const t0 = performance.now();
    try {
      const asc = [...targetEntries].sort((a, b) => a.index - b.index);
      let brokenIndex: number | null = null;
      let deadline = performance.now() + 35;

      for (let i = 0; i < asc.length; i++) {
        const item = asc[i];
        if (i > 0 && item.prevEntryHash !== asc[i - 1].entryHash) {
          brokenIndex = item.index;
          break;
        }
        const recomputed = await computeCanonicalForecastSha256(item);
        if (recomputed !== item.entryHash) {
          brokenIndex = item.index;
          break;
        }
        if (performance.now() >= deadline) {
          await yieldToMain();
          deadline = performance.now() + 35;
        }
      }

      const localMerkleRoot = await computeMerkleRootSha256(asc.map((e) => e.entryHash));
      const serverMerkle = bundle?.merkleRoot || bundle?.anchorProtocol?.merkleRoot || null;
      if (run !== runId.current) return;
      const merkleMatchesServer = serverMerkle ? localMerkleRoot === serverMerkle : null;

      setLocalResult({
        verified: brokenIndex === null && merkleMatchesServer,
        checkedEntries: brokenIndex === null ? asc.length : asc.findIndex(e => e.index === brokenIndex) + 1,
        brokenIndex,
        localMerkleRoot,
        merkleMatchesServer,
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        verifiedAtIso: new Date().toISOString(),
      });
    } catch {
      if (run !== runId.current) return;
      setLocalResult({
        verified: null,
        checkedEntries: 0,
        brokenIndex: null,
        localMerkleRoot: '',
        merkleMatchesServer: null,
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        verifiedAtIso: new Date().toISOString(),
      });
    } finally {
      if (run === runId.current) setVerifyingLocal(false);
    }
  };

  useEffect(() => {
    if (entries.length > 0) {
      void runZeroTrustBrowserVerification(entries);
    }
    else { setLocalResult(null); setVerifyingLocal(false); }
    return () => { runId.current++; };
  }, [entries, bundle?.merkleRoot, bundle?.anchorProtocol?.merkleRoot]);

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {}
  };

  const handleDownloadProofJson = () => {
    const payload = {
      exportedAtUtc: new Date().toISOString(),
      proofSpec: bundle?.proofSpec ?? 'SHA256_PAIRWISE_MERKLE_V1',
      serverChainVerified: bundle?.chainVerified ?? null,
      serverMerkleRoot: bundle?.merkleRoot ?? null,
      browserLocalVerification: localResult,
      anchorProtocol: bundle?.anchorProtocol ?? null,
      walkForwardAudit: bundle?.walkForwardAudit ?? null,
      trackRecord: bundle?.trackRecord ?? null,
      entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `btc-quant-proof-of-forecast-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeMerkleRoot =
    localResult?.localMerkleRoot || bundle?.merkleRoot || bundle?.anchorProtocol?.merkleRoot || '—';
  const wf = bundle?.walkForwardAudit ?? edgeWalkForwardAudit ?? readCachedWalkForwardAudit() ?? null;
  const selectedEntry = useMemo(
    () =>
      selectedDate
        ? entries.find((e) => (e.timestampUtc || '').startsWith(selectedDate)) ?? entries[0] ?? null
        : entries[0] ?? null,
    [entries, selectedDate]
  );

  return (
    <div className="space-y-4" data-testid="verify-proof-page">
      <CanonicalMarket />
      {/* Unified compact header */}
      <header className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">
            {isVi
              ? 'Xác Minh Proof-of-Forecast (SHA-256 + Merkle Root)'
              : 'Proof-of-Forecast Verification (SHA-256 + Merkle Root)'}
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            {isVi
              ? 'Trình duyệt tự đối chiếu SHA-256 và Merkle Root của lô trả về. Thời điểm phát hành, độ đúng giá và hiệu quả dự báo cần chứng cứ riêng.'
              : 'Browser independently verifies SHA-256 links and the returned batch root. Publication time, price accuracy and skill need separate evidence.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void runZeroTrustBrowserVerification(entries)}
            disabled={verifyingLocal || entries.length === 0}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#16865C] hover:bg-[#126D4A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {verifyingLocal
                ? isVi ? 'Đang băm…' : 'Hashing…'
                : isVi ? 'Kiểm chứng lại' : 'Re-Verify'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleDownloadProofJson}
            disabled={entries.length === 0}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
            <span>{isVi ? 'Proof .json' : 'Proof .json'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadProofBundle()}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isVi ? 'Làm mới' : 'Reload'}</span>
          </button>
        </div>
      </header>

      {/* Row 1: 4 Zero-Trust Cryptographic Audit KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <MetricKpiCard
          label={isVi ? 'Xác Minh Độc Lập Trên Trình Duyệt' : 'Browser WebCrypto Audit'}
          value={
            localResult?.verified != null
              ? localResult.verified
                ? isVi
                  ? 'KHỚP 100%'
                  : '100% INTACT'
                : isVi
                ? 'PHÁT HIỆN LỆCH'
                : 'MISMATCH'
              : loading
              ? '...'
              : '—'
          }
          delta={
            localResult
              ? `${localResult.checkedEntries} ${isVi ? 'phiên' : 'entries'} · ${localResult.elapsedMs} ms`
              : undefined
          }
          tone={localResult?.verified ? 'positive' : localResult?.verified === false ? 'negative' : 'neutral'}
          badgeText={
            localResult?.verified === true ? (isVi ? 'Khớp trong lô' : 'Batch matches') :
              localResult?.verified === false ? (isVi ? 'Không khớp' : 'Mismatch') :
              (loading || verifyingLocal ? (isVi ? 'Đang kiểm tra' : 'Checking') : (isVi ? 'Chưa đủ bằng chứng' : 'Unverified'))
          }
          plainExplanation={
            isVi
              ? 'Trình duyệt đối chiếu SHA-256 và liên kết giữa các bản ghi trong lô nhận được. Xem trạng thái bên trên.'
              : 'The browser checks hashes and links within the returned batch. See the status above.'
          }
        />

        <MetricKpiCard
          label={isVi ? 'Cổng Ghi Sổ Cái (Anti-Poisoning)' : 'Ledger Write Policy'}
          value="READ-ONLY API"
          delta={isVi ? "Theo giờ lưu từng dòng" : "Per-record timestamps"}
          tone="positive"
          badgeText={isVi ? 'Khóa ghi công khai' : 'Server-Sealed'}
          plainExplanation={
            isVi
              ? 'API công khai chỉ cho phép đọc. Bản ghi mới chỉ được ký tự động bởi Cloudflare Cron nội bộ.'
              : 'Public endpoints are strictly read-only; entries are appended exclusively by server-side cron.'
          }
        />

        <MetricKpiCard
          label={isVi ? 'BSS lịch sử · walk-forward 30 ngày' : 'Historical walk-forward BSS · 30 days'}
          value={
            wf?.brierSkillScore != null
              ? `${wf.brierSkillScore >= 0 ? '+' : ''}${wf.brierSkillScore.toFixed(3)}`
              : '—'
          }
          delta={
            wf?.evaluatedWindows
              ? `${wf.evaluatedWindows.toLocaleString('en-US')} ${isVi ? 'cửa sổ' : 'windows'}`
              : undefined
          }
          tone={wf?.brierSkillScore != null && wf.brierSkillScore > 0 ? 'positive' : 'info'}
          observedAtUtc={wf?.computedAtUtc ?? null}
          badgeText={
            wf?.status === 'verified_causal_walk_forward'
              ? 'Historical · 30D'
              : wfTimedOutFallback || !loading
              ? isVi
                ? 'Dự phòng D1 / Offline'
                : 'D1 Fallback'
              : isVi
              ? 'Đang tải'
              : 'Loading'
          }
          plainExplanation={
            isVi
              ? `${wf?.dataSource ?? '—'} · ${wf?.dateRangeStart ?? '—'} – ${wf?.dateRangeEnd ?? '—'} · Giảm ≥15% cuối kỳ so với tần suất quá khứ. Độ phủ ACI: ${wf?.empiricalCoverage80Pct != null ? `${wf.empiricalCoverage80Pct}%` : '--'} (Mục tiêu 80%).`
              : `${wf?.dataSource ?? '—'} · ${wf?.dateRangeStart ?? '—'} – ${wf?.dateRangeEnd ?? '—'} · Loss ≥15% vs past frequency. ACI coverage: ${wf?.empiricalCoverage80Pct != null ? `${wf.empiricalCoverage80Pct}%` : '--'} (Target 80%).`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Sổ D1 · BSS 30 ngày' : 'D1 ledger · 30-day BSS'}
          value={bundle?.settlementPolicy === 'd1_prior_frequency_30d_v2' && bundle.liveBrierSkillScore != null
            ? bundle.liveBrierSkillScore.toFixed(3) : '—'}
          delta={'n = ' + (bundle?.pairedBrier?.origins.length ?? '—') + ' / ' + (bundle?.verifiedOutcomeCount ?? '—') + ' D1'}
          tone="info"
          badgeText={bundle?.settlementPolicy === 'd1_prior_frequency_30d_v2' && bundle.liveBrierSkillScore != null ? 'D1 snapshot' : isVi ? 'Chưa kiểm chứng' : 'Unverified'}
          plainExplanation={isVi
            ? 'Giảm ≥15% cuối kỳ 30 ngày. Khớp hash và ngày UTC sau đủ kỳ. So cùng mẫu với tần suất kết quả đã biết trước từng dự báo. Ẩn nếu dưới 5 cặp hoặc Brier cơ sở bằng 0. Các kỳ chồng lấn.'
            : '30-day endpoint loss ≥15%. Same UTC target day after maturity, matching hashes. Paired against prior known outcomes. Hidden below 5 pairs or zero baseline Brier. Windows overlap.'}
        />
      </div>

      {/* Row 2: Merkle Root & OpenTimestamps Anchor Proof Card */}
      <SectionCard
        title={isVi ? 'Toàn vẹn dữ liệu · SHA-256 và OpenTimestamps' : 'Integrity · SHA-256 and OpenTimestamps'}
        subtitle={isVi ? 'Hash kiểm tra nội dung trong lô. Cần bằng chứng thời gian độc lập để xác nhận khi công bố. Hash không xác nhận giá đầu vào hay chất lượng dự báo.' : 'A matching hash checks batch integrity. Publication time needs separate evidence. It does not establish price accuracy or forecast skill.'}
        action={
          <button
            type="button"
            onClick={() => void loadProofBundle()}
            className="px-2.5 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{isVi ? 'Làm mới từ D1' : 'Reload D1'}</span>
          </button>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                <Hash className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                <span>
                  {isVi
                    ? `SHA-256 Pairwise Merkle Root (${entries.length} phiên gần nhất · cửa sổ neo OTS)`
                    : `SHA-256 Pairwise Merkle Root (${entries.length} latest leaves · OTS anchor window)`}
                </span>
                {localResult && (
                  <TrafficLightBadge tone={localResult.merkleMatchesServer == null ? 'neutral' : localResult.merkleMatchesServer ? 'positive' : 'negative'}>
                    {localResult.merkleMatchesServer == null ? (isVi ? 'Chưa đối chiếu' : 'Unchecked') : localResult.merkleMatchesServer
                      ? isVi
                        ? 'Khớp Server & Trình Duyệt'
                        : 'Server == Browser'
                      : 'Mismatch'}
                  </TrafficLightBadge>
                )}
              </div>
              <div className="font-mono text-xs sm:text-sm font-bold text-[var(--text-primary)] break-all">
                {activeMerkleRoot}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy('merkle', activeMerkleRoot)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{copiedId === 'merkle' ? (isVi ? 'Đã chép!' : 'Copied!') : isVi ? 'Chép Root' : 'Copy Root'}</span>
              </button>
              {activeMerkleRoot !== '—' && (
                <a
                  href={`${EDGE_WORKER_BASE}/api/v1/verify/ots?root=${encodeURIComponent(activeMerkleRoot)}`}
                  download={`btc-quant-merkle-${activeMerkleRoot.slice(0, 12)}.ots`}
                  className="px-3 py-1.5 rounded-lg bg-[#172B45] dark:bg-[#2563EB] hover:opacity-95 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isVi ? 'Tải Chứng Thực .ots (Bitcoin)' : 'Download .ots Proof'}</span>
                </a>
              )}
              <a
                href="https://opentimestamps.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5"
              >
                <span>OpenTimestamps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {bundle?.otsAnchor && (
            <div
              data-testid="ots-bitcoin-status-banner"
              className={`rounded-xl border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
                bundle.otsAnchor.bitcoinHeaderVerified
                  ? 'border-[#16865C]/40 bg-[#16865C]/10'
                  : bundle.otsAnchor.bitcoinTxid
                  ? 'border-[#2563EB]/35 bg-[#2563EB]/[0.06]'
                  : 'border-[#16865C]/30 bg-[#16865C]/5'
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="font-bold text-[#16865C] dark:text-emerald-400 flex flex-wrap items-center gap-1.5">
                  {bundle.otsAnchor.bitcoinHeaderVerified && bundle.otsAnchor.bitcoinBlockHeight ? (
                    <>
                      <span>
                        ✓{' '}
                        {isVi
                          ? `Đã Khắc Vĩnh Viễn Tại Bitcoin Block #${bundle.otsAnchor.bitcoinBlockHeight.toLocaleString('en-US')}`
                          : `Permanently Confirmed in Bitcoin Block #${bundle.otsAnchor.bitcoinBlockHeight.toLocaleString('en-US')}`}
                      </span>
                      <TrafficLightBadge tone="positive">
                        {isVi ? 'Khớp Block Header Mempool.space' : 'Mempool Header Verified'}
                      </TrafficLightBadge>
                    </>
                  ) : bundle.otsAnchor.bitcoinTxid ? (
                    <>
                      <span className="text-[#2563EB] dark:text-blue-400">
                        ⛓{' '}
                        {isVi
                          ? `Đã ghi vào giao dịch Bitcoin (${bundle.otsAnchor.bitcoinTxid.slice(0, 12)}…) — Đang chờ 6 xác nhận để nâng cấp .ots`
                          : `Broadcast in Bitcoin Tx (${bundle.otsAnchor.bitcoinTxid.slice(0, 12)}…) — Awaiting 6 confirmations for full .ots upgrade`}
                      </span>
                      {bundle.otsAnchor.bitcoinBlockHeight ? (
                        <TrafficLightBadge tone="info">
                          Block #{bundle.otsAnchor.bitcoinBlockHeight.toLocaleString('en-US')}
                        </TrafficLightBadge>
                      ) : null}
                    </>
                  ) : (
                    <span>
                      ✓{' '}
                      {isVi
                        ? `Đã gửi neo Bitcoin OpenTimestamps (${bundle.otsAnchor.anchoredDateUtc} · ${bundle.otsAnchor.leafCount} phiên)`
                        : `Anchored to OpenTimestamps Bitcoin Calendar (${bundle.otsAnchor.anchoredDateUtc} · ${bundle.otsAnchor.leafCount} leaves)`}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[10.5px] text-[var(--text-muted)] break-all">
                  {bundle.otsAnchor.calendarUrl} · {bundle.otsAnchor.status}
                  {bundle.otsAnchor.bitcoinBlockTimeUtc
                    ? ` · ${bundle.otsAnchor.bitcoinBlockTimeUtc.slice(0, 16).replace('T', ' ')} UTC`
                    : ''}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {bundle.otsAnchor.mempoolBlockUrl && (
                  <a
                    href={bundle.otsAnchor.mempoolBlockUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg border border-[#16865C]/40 bg-[var(--bg-surface)] text-[11px] font-semibold text-[#16865C] dark:text-emerald-400 inline-flex items-center gap-1"
                  >
                    <span>Mempool Block</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {bundle.otsAnchor.mempoolTxUrl && (
                  <a
                    href={bundle.otsAnchor.mempoolTxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg border border-[#2563EB]/35 bg-[var(--bg-surface)] text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 inline-flex items-center gap-1"
                  >
                    <span>Mempool Tx</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {!bundle.otsAnchor.bitcoinHeaderVerified && (
                  <button
                    type="button"
                    onClick={() => void handleCheckOtsUpgrade()}
                    disabled={upgradingOts}
                    className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${upgradingOts ? 'animate-spin' : ''}`} />
                    <span>
                      {upgradingOts
                        ? isVi
                          ? 'Đang kiểm tra…'
                          : 'Checking…'
                        : isVi
                        ? 'Kiểm tra xác nhận Block'
                        : 'Check Block Upgrade'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          <FormulaDisclosure
            summary={
              isVi
                ? 'Xem công thức băm chuẩn hóa để tự kiểm chứng độc lập bằng Python / Node.js / OpenSSL'
                : 'Inspect canonical hashing formula for independent Python / Node.js / OpenSSL verification'
            }
          >
            <div className="space-y-2 text-xs font-mono text-[var(--text-secondary)]">
              <div>
                <strong>Entry Payload:</strong>{' '}
                <code>
                  {bundle?.anchorProtocol?.canonicalFormula ||
                    'SHA256(JSON.stringify({index,time,ver,prev,price,dvol,score,p90,bss,q30,q90,ev}))'}
                </code>
              </div>
              <div>
                <strong>Merkle Tree:</strong>{' '}
                <code>
                  {bundle?.anchorProtocol?.merkleFormula ||
                    'Pairwise SHA256(left + ":" + right) over ascending entryHash leaves'}
                </code>
              </div>
              <div>
                <strong>Public Read-Only API:</strong>{' '}
                <code>GET /api/v1/verify/proof</code>
              </div>
            </div>
          </FormulaDisclosure>
        </div>
      </SectionCard>

      {/* Row 3: 4-Tab Verification Workspace */}
      <section className="space-y-3" aria-label={isVi ? 'Chi tiết sổ cái và đối soát' : 'Ledger and audit details'}>
        <div
          role="tablist"
          aria-label={isVi ? 'Các sổ xác minh' : 'Verification tabs'}
          className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-1.5 shadow-[var(--shadow-card)]"
        >
          {(
            [
              ['track', isVi ? 'Đối soát thực tế' : 'Track Record', bundle?.trackRecord?.rows?.length],
              ['ledger', isVi ? 'Sổ cái D1' : 'D1 Ledger', entries.length],
              ['gates', isVi ? 'Khóa an toàn' : 'Hard Gate Log', gateEvents.length],
              ['v2', isVi ? 'Kiểm tra JSONL v2' : 'JSONL v2 Verifier', undefined],
            ] as const
          ).map(([key, label, count]) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{label}</span>
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div role="tabpanel">
          {activeTab === 'track' && (
            <LiveTrackRecordPanel
              isVi={isVi}
              trackRecord={bundle?.trackRecord}
              loading={loading}
              onSelectDate={(dateUtc) => {
                setSelectedDate(dateUtc);
                setActiveTab('ledger');
              }}
            />
          )}

          {activeTab === 'ledger' && (
      <SectionCard
        title={isVi ? 'Sổ Cái Dự Báo Đã Niêm Phong (Cloudflare D1 SHA-256)' : 'Sealed Daily Forecast Ledger (Cloudflare D1 SHA-256)'}
        subtitle={
          isVi
            ? 'Chọn ngày UTC để xem mã băm và dải giá đã lưu. PASS chỉ xác nhận kiểm tra tính toàn vẹn trong lô này.'
            : 'Select a UTC date to inspect the stored bands and hashes. PASS refers only to integrity within this batch.'
        }
        action={
          <TrafficLightBadge tone="info" showDot={false}>
            <Lock className="w-3 h-3" /> {entries.length} {isVi ? 'bản ghi' : 'records'}
          </TrafficLightBadge>
        }
      >
        {entries.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--text-muted)]">
            {loading
              ? isVi
                ? 'Đang tải sổ cái mật mã từ Cloudflare D1...'
                : 'Loading cryptographic ledger from Cloudflare D1...'
              : isVi
              ? 'Chưa có bản ghi nào được tải từ D1.'
              : 'No sealed entries returned yet.'}
          </div>
        ) : (
          <div className="space-y-4">
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={tableHeadingId}
              className="quant-table-wrapper"
            >
              <table className="text-xs text-left">
                <caption id={tableHeadingId} className="visually-hidden">
                  {isVi ? 'Bảng sổ cái xác minh SHA-256' : 'SHA-256 verification ledger table'}
                </caption>
                <thead>
                  <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">{isVi ? 'Ngày UTC' : 'UTC Date'}</th>
                    <th className="py-2.5 px-3 text-right">Spot ($)</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Biến động đầu vào' : 'Volatility input'}</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Điểm' : 'Score'}</th>
                    <th className="py-2.5 px-3 text-right">30D P15–P85</th>
                    <th className="py-2.5 px-3 text-right">P(R30 ≤ −15%)</th>
                    <th className="py-2.5 px-3">SHA-256 Entry Hash</th>
                    <th className="py-2.5 px-3 text-center">{isVi ? 'Trạng thái' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-card)]">
                  {(showAllLedger ? entries : entries.slice(0, 10)).map((row) => {
                    const rowDate = (row.timestampUtc || '').slice(0, 10);
                    const isSelected = selectedEntry?.index === row.index;
                    const isBroken = localResult?.brokenIndex === row.index;
                    return (
                      <tr
                        key={row.index}
                        onClick={() => setSelectedDate(rowDate)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#2563EB]/10'
                            : 'hover:bg-[var(--bg-elevated)]/70'
                        }`}
                      >
                        <th className="py-2.5 px-3 font-mono text-[var(--text-muted)]">#{row.index}</th>
                        <td className="py-2.5 px-3 font-mono font-bold text-[var(--text-primary)] whitespace-nowrap">
                          <button type="button" onClick={() => setSelectedDate(rowDate)} aria-pressed={isSelected}>{rowDate}</button>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                          ${Math.round(row.currentPrice).toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.dvol.toFixed(1)}% · {row.events.volatilitySource ?? (isVi ? 'chưa rõ nguồn' : 'source unknown')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#2563EB]">
                          {row.confluenceScore.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          ${Math.round(row.quantiles30D.p15).toLocaleString('en-US')}–$
                          {Math.round(row.quantiles30D.p85).toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.events?.pDrawdownOver15Pct30D != null && Number.isFinite(row.events.pDrawdownOver15Pct30D)
                            ? (row.events.pDrawdownOver15Pct30D * 100).toFixed(1) + '%' : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{row.entryHash.slice(0, 16)}…{row.entryHash.slice(-6)}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCopy(`hash-${row.index}`, row.entryHash);
                              }}
                              aria-label={`Copy hash #${row.index}`}
                              className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[#2563EB] cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {!isBroken && !localResult?.verified ? <span>—</span> : isBroken ? (
                            <span className="inline-flex items-center gap-1 text-[#DC5757] font-bold text-[11px]">
                              <XCircle className="w-3.5 h-3.5" /> FAIL
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#16865C] font-bold text-[11px]">
                              <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {entries.length > 10 && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAllLedger((v) => !v)}
                  className="px-3.5 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  {showAllLedger
                    ? isVi ? 'Thu gọn về 10 bản ghi mới nhất' : 'Show latest 10 entries'
                    : isVi ? `Xem toàn bộ ${entries.length} bản ghi` : `Show all ${entries.length} entries`}
                </button>
              </div>
            )}

            {selectedEntry && (
              <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 text-xs font-mono space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="font-sans text-[var(--text-primary)]">
                    {isVi
                      ? `Chi Tiết Niêm Phong Phiên #${selectedEntry.index} (${selectedEntry.timestampUtc})`
                      : `Sealed Entry #${selectedEntry.index} Cryptographic Proof (${selectedEntry.timestampUtc})`}
                  </strong>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Model: {selectedEntry.modelVerHash}
                  </span>
                </div>
                <div className="font-sans text-[var(--text-secondary)]">
                  <p>{isVi ? 'P10–P90 đã lưu · 80% danh nghĩa, chưa xác minh độ phủ' : 'Stored P10–P90 · nominal 80%, coverage unverified'}</p>
                  {([30, 90] as const).map(days => {
                    const bounds = storedCentral80(selectedEntry[`quantiles${days}D`]);
                    return <p key={days}>{days}D · {bounds
                      ? bounds.map(price => '$' + price.toLocaleString('en-US')).join(' – ')
                      : isVi ? 'Thiếu hoặc không hợp lệ' : 'Missing or invalid'}</p>;
                  })}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] break-all">
                  <strong>prevEntryHash:</strong> {selectedEntry.prevEntryHash}
                </div>
                <div className="text-[11px] text-[#16865C] dark:text-emerald-400 break-all">
                  <strong>entryHash (SHA-256):</strong> {selectedEntry.entryHash}
                </div>
              </div>
            )}
          </div>
        )}
      </SectionCard>
          )}

          {activeTab === 'gates' && (
      <SectionCard
        data-testid="strategy-gate-sha256-card"
        title={
          isVi
            ? 'Sổ Cái Chuyển Trạng Thái Khóa An Toàn (Hard Gate v6.1 · SHA-256)'
            : 'Strategy Hard Gate Transition Ledger (v6.1 · SHA-256)'
        }
        subtitle={
          isVi
            ? 'Ghi lại thay đổi trạng thái hoặc hệ số phân bổ và liên kết với sổ dự báo khi có bản ghi.'
            : 'Records changes to the state or allocation multiplier and links to the forecast ledger when available.'
        }
        action={
          <TrafficLightBadge
            tone={
              gateEvents.length === 0
                ? 'info'
                : gateVerifiedCount === gateEvents.length
                ? 'positive'
                : 'negative'
            }
          >
            {gateEvents.length === 0
              ? isVi
                ? 'Chưa có bản ghi để kiểm tra'
                : 'No records to verify'
              : `${isVi ? 'WebCrypto Khớp' : 'WebCrypto Verified'} ${gateVerifiedCount}/${gateEvents.length}`}
          </TrafficLightBadge>
        }
      >
        {gateEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-card)] bg-[var(--bg-elevated)] px-4 py-4 text-xs text-[var(--text-secondary)]">
            {isVi
              ? 'Chưa nhận được bản ghi từ API. Chưa thể xác định lần thay đổi gần nhất.'
              : 'No records received from the API. The most recent change is unknown.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-card)] text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                  <th className="py-2 px-3">{isVi ? 'Thời gian (UTC)' : 'Time (UTC)'}</th>
                  <th className="py-2 px-3">{isVi ? 'Trạng thái Hard Gate' : 'Hard Gate Label'}</th>
                  <th className="py-2 px-3 text-right">Spot</th>
                  <th className="py-2 px-3 text-right">MVRV</th>
                  <th className="py-2 px-3 text-right">Kelly → Gate</th>
                  <th className="py-2 px-3">Event SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {gateEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[var(--bg-elevated)]/60">
                    <td className="py-2 px-3 font-mono text-[11px] text-[var(--text-primary)] whitespace-nowrap">
                      {ev.timestamp_utc.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="py-2 px-3 text-[var(--text-primary)] font-semibold">
                      {ev.gate_label_vi}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      ${Math.round(ev.spot_price).toLocaleString('en-US')}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {ev.mvrv.toFixed(2)}×
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {ev.raw_kelly.toFixed(2)}× →{' '}
                      <strong className="text-[#2563EB] dark:text-blue-400">
                        {ev.applied_multiplier.toFixed(2)}×
                      </strong>
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      {ev.event_hash.slice(0, 14)}…{ev.event_hash.slice(-6)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
          )}

          {activeTab === 'v2' && <LedgerV2VerifierCard isVi={isVi} />}
        </div>
      </section>
    </div>
  );
};
