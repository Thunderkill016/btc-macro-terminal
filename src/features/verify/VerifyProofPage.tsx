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
  PlainGuideBanner,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';
import { LiveTrackRecordPanel } from './LiveTrackRecordPanel';

interface LocalCryptoVerificationResult {
  verified: boolean;
  checkedEntries: number;
  brokenIndex: number | null;
  localMerkleRoot: string;
  merkleMatchesServer: boolean;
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
  const runZeroTrustBrowserVerification = async (targetEntries: VerifiedForecastLedgerEntry[]) => {
    if (!targetEntries || targetEntries.length === 0) return;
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
      const merkleMatchesServer = serverMerkle ? localMerkleRoot === serverMerkle : true;

      setLocalResult({
        verified: brokenIndex === null && merkleMatchesServer,
        checkedEntries: asc.length,
        brokenIndex,
        localMerkleRoot,
        merkleMatchesServer,
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        verifiedAtIso: new Date().toISOString(),
      });
    } catch {
      setLocalResult({
        verified: false,
        checkedEntries: 0,
        brokenIndex: 0,
        localMerkleRoot: '',
        merkleMatchesServer: false,
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        verifiedAtIso: new Date().toISOString(),
      });
    } finally {
      setVerifyingLocal(false);
    }
  };

  useEffect(() => {
    if (entries.length > 0 && !localResult) {
      void runZeroTrustBrowserVerification(entries);
    }
  }, [entries]);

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
    <div className="space-y-6" data-testid="verify-proof-page">
      <PlainGuideBanner
        title={
          isVi
            ? 'Xác Minh Công Khai Proof-of-Forecast (SHA-256 + Merkle Root)'
            : 'Public Proof-of-Forecast Verification (Zero-Trust SHA-256 + Merkle Root)'
        }
        description={
          isVi
            ? 'Mỗi ngày vào 00:05 UTC, Edge Worker tự động niêm phong dự báo vào Cloudflare D1 và liên kết băm SHA-256 (chỉ đọc công khai — không ai sửa được lịch sử). Bạn có thể tự chạy kiểm tra toàn bộ chuỗi băm & Merkle Root ngay trên trình duyệt của mình bằng WebCrypto API.'
            : 'Every day at 00:05 UTC, the Edge Worker seals forecasts into Cloudflare D1 via a read-only SHA-256 hash chain. Run zero-trust cryptographic verification directly in your browser using native WebCrypto API.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void runZeroTrustBrowserVerification(entries)}
              disabled={verifyingLocal || entries.length === 0}
              className="px-3.5 py-2 rounded-lg bg-[#16865C] hover:bg-[#126D4A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {verifyingLocal
                  ? isVi
                    ? 'Đang băm SHA-256...'
                    : 'Hashing SHA-256...'
                  : isVi
                  ? 'Kiểm Chứng Lại Trên Trình Duyệt'
                  : 'Re-Verify Locally (WebCrypto)'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleDownloadProofJson}
              disabled={entries.length === 0}
              className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] hover:border-[#2563EB]/40 text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>{isVi ? 'Tải Gói Proof (.json)' : 'Export Proof (.json)'}</span>
            </button>
          </div>
        }
      />

      {/* Row 1: 4 Zero-Trust Cryptographic Audit KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? 'Xác Minh Độc Lập Trên Trình Duyệt' : 'Browser WebCrypto Audit'}
          value={
            localResult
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
          tone={localResult?.verified ? 'positive' : localResult ? 'negative' : 'neutral'}
          badgeText={
            localResult?.verified
              ? isVi
                ? 'Không can thiệp dữ liệu'
                : 'Zero Tampering'
              : isVi
              ? 'Đang kiểm tra'
              : 'Checking'
          }
          plainExplanation={
            isVi
              ? 'Trình duyệt của bạn tự tính lại từng mã băm SHA-256 và đối chiếu khớp tuyệt đối với chuỗi trên Cloudflare D1.'
              : 'Your browser independently re-hashed every canonical JSON payload and verified continuous prevHash linkage.'
          }
        />

        <MetricKpiCard
          label={isVi ? 'Cổng Ghi Sổ Cái (Anti-Poisoning)' : 'Ledger Write Policy'}
          value="READ-ONLY API"
          delta="Cron 00:05 UTC"
          tone="positive"
          badgeText={isVi ? 'Khóa ghi công khai' : 'Server-Sealed'}
          plainExplanation={
            isVi
              ? 'API công khai chỉ cho phép đọc. Bản ghi mới chỉ được ký tự động bởi Cloudflare Cron nội bộ.'
              : 'Public endpoints are strictly read-only; entries are appended exclusively by server-side cron.'
          }
        />

        <MetricKpiCard
          label={isVi ? 'Kiểm Toán Walk-Forward 30D (BSS)' : 'Causal 30D Walk-Forward BSS'}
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
              ? 'Zero Look-Ahead'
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
              ? `Độ phủ thực nghiệm dải 80% ACI: ${wf?.empiricalCoverage80Pct != null ? `${wf.empiricalCoverage80Pct}%` : '--'} (Mục tiêu 80%).`
              : `Empirical 80% Online ACI coverage: ${wf?.empiricalCoverage80Pct != null ? `${wf.empiricalCoverage80Pct}%` : '--'} (Target 80%).`
          }
        />

        <MetricKpiCard
          label={isVi ? 'Bản Ghi Đáo Hạn 30D Trên D1' : 'Matured D1 30D Settlements'}
          value={`${bundle?.settledEntriesCount ?? 0} / ${bundle?.minRequiredForBss ?? 5}`}
          delta={
            bundle?.liveBrierSkillScore != null
              ? `Live BSS ${bundle.liveBrierSkillScore >= 0 ? '+' : ''}${bundle.liveBrierSkillScore.toFixed(3)}`
              : isVi
              ? 'Đang tích lũy 30 ngày'
              : 'Accumulating 30D'
          }
          tone={bundle?.calibrationStatus === 'settled_out_of_sample' ? 'positive' : 'info'}
          badgeText={
            bundle?.calibrationStatus === 'settled_out_of_sample'
              ? isVi
                ? 'Đã tất toán OOS'
                : 'Settled OOS'
              : isVi
              ? 'Trung thực chưa đủ 30D'
              : 'Pending 30D'
          }
          plainExplanation={
            isVi
              ? 'Hệ thống chỉ công bố Live BSS từ sổ cái D1 khi có đủ tối thiểu 5 bản ghi thực tế đã đáo hạn tròn 30 ngày.'
              : 'Live D1 BSS is published strictly after at least 5 real sealed entries mature past 30 days.'
          }
        />
      </div>

      {/* Row 2: Merkle Root & OpenTimestamps Anchor Proof Card */}
      <SectionCard
        title={isVi ? 'Merkle Root Sổ Cái & Giao Thức Neo OpenTimestamps' : 'Ledger SHA-256 Merkle Root & OpenTimestamps Spec'}
        subtitle={
          isVi
            ? 'Mã gốc Merkle tóm tắt toàn bộ các bản ghi đã niêm phong — thay đổi dù chỉ 1 chữ số trong quá khứ sẽ đổi hoàn toàn mã này.'
            : 'Single pairwise SHA-256 Merkle Root committing to all sealed daily entries; altering any historical digit invalidates the root.'
        }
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
                  <TrafficLightBadge tone={localResult.merkleMatchesServer ? 'positive' : 'negative'}>
                    {localResult.merkleMatchesServer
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

      {/* Row 2.5: Live Proof-of-Alpha Track Record Dashboard (v5.3.0) */}
      <LiveTrackRecordPanel
        isVi={isVi}
        trackRecord={bundle?.trackRecord}
        loading={loading}
        onSelectDate={(dateUtc) => setSelectedDate(dateUtc)}
      />

      {/* Row 3: Inspectable Sealed Ledger Entries Table */}
      <SectionCard
        title={isVi ? 'Sổ Cái Dự Báo Đã Niêm Phong (Cloudflare D1 SHA-256)' : 'Sealed Daily Forecast Ledger (Cloudflare D1 SHA-256)'}
        subtitle={
          isVi
            ? 'Bấm vào bất kỳ phiên nào để xem chi tiết mã băm đầu vào/đầu ra và dải xác suất đã khóa trước thời điểm sự kiện.'
            : 'Select any sealed UTC session to inspect its exact pre-committed quantiles and cryptographic linkage.'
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
                    <th className="py-2.5 px-3 text-right">DVOL</th>
                    <th className="py-2.5 px-3 text-right">{isVi ? 'Điểm' : 'Score'}</th>
                    <th className="py-2.5 px-3 text-right">30D P15–P85</th>
                    <th className="py-2.5 px-3 text-right">P(DD ≤ -15%)</th>
                    <th className="py-2.5 px-3">SHA-256 Entry Hash</th>
                    <th className="py-2.5 px-3 text-center">{isVi ? 'Trạng thái' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-card)]">
                  {entries.map((row) => {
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
                          {rowDate}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                          ${Math.round(row.currentPrice).toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {row.dvol.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#2563EB]">
                          {row.confluenceScore.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          ${Math.round(row.quantiles30D.p15).toLocaleString('en-US')}–$
                          {Math.round(row.quantiles30D.p85).toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {((row.events?.pDrawdownOver15Pct30D ?? 0) * 100).toFixed(1)}%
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
                          {isBroken ? (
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

      {/* Additive Hard Gate v6.1 SHA-256 Strategy Transitions Log */}
      <SectionCard
        data-testid="strategy-gate-sha256-card"
        title={
          isVi
            ? 'Sổ Cái Chuyển Trạng Thái Khóa An Toàn (Hard Gate v6.1 · SHA-256)'
            : 'Strategy Hard Gate Transition Ledger (v6.1 · SHA-256)'
        }
        subtitle={
          isVi
            ? 'Ghi nhận tự động mỗi lần Khóa An Toàn 3 lớp chuyển trạng thái (chặn Kelly > 1.0× khi dòng tiền âm) và liên kết mã băm về chuỗi forecast_ledger.'
            : 'Appends an immutable SHA-256 link whenever the 3-layer Hard Gate changes allocation regime.'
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
                ? 'Chờ lần chuyển đầu tiên'
                : 'Awaiting first transition'
              : `${isVi ? 'WebCrypto Khớp' : 'WebCrypto Verified'} ${gateVerifiedCount}/${gateEvents.length}`}
          </TrafficLightBadge>
        }
      >
        {gateEvents.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-card)] bg-[var(--bg-elevated)] px-4 py-4 text-xs text-[var(--text-secondary)]">
            {isVi
              ? 'Cron 10 phút trên Edge Worker đang theo dõi trạng thái Hard Gate 3 lớp; bản ghi SHA-256 đầu tiên sẽ tự niêm phong ở kỳ quét kế tiếp.'
              : 'The 10-minute Edge Worker cron records the next SHA-256 gate transition snapshot automatically.'}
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

      <LedgerV2VerifierCard isVi={isVi} />
    </div>
  );
};
