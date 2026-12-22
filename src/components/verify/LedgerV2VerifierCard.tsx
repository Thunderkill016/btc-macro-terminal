import React, { useState } from 'react';
import {
  verifyLedgerV2Chain,
  sha256Hex,
  canonicalLedgerV2Json,
  type LedgerV2RecordPayload,
  type SignedLedgerV2Record,
} from '../../domain/quant/ledgerV2Ed25519';

import { EDGE_WORKER_BASE } from '../../lib/edgeConfig';

const EDGE_LEDGER_V2_URL = `${EDGE_WORKER_BASE}/api/v1/ledger/v2?format=jsonl&limit=30`;

interface VerificationState {
  checked: number;
  hashChainOk: boolean;
  signedCount: number;
  ed25519Ok: boolean | null;
  errors: string[];
  latestHash: string | null;
}

export const LedgerV2VerifierCard: React.FC<{ isVi: boolean }> = ({ isVi }) => {
  const [rawJsonl, setRawJsonl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VerificationState | null>(null);

  const verifyJsonlText = async (text: string) => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setResult({
        checked: 0,
        hashChainOk: false,
        signedCount: 0,
        ed25519Ok: null,
        errors: [isVi ? 'Không có dòng JSONL nào để xác minh.' : 'No JSONL records provided.'],
        latestHash: null,
      });
      return;
    }

    const parsed: any[] = [];
    for (let i = 0; i < lines.length; i++) {
      try {
        parsed.push(JSON.parse(lines[i]));
      } catch {
        setResult({
          checked: i,
          hashChainOk: false,
          signedCount: 0,
          ed25519Ok: null,
          errors: [`Line ${i + 1}: invalid JSON`],
          latestHash: null,
        });
        return;
      }
    }

    // Verify canonical SHA-256 chain (handles both signed and unsigned_pending_secret records honestly)
    const errors: string[] = [];
    let prev = '0'.repeat(64);
    let signedCount = 0;
    let hashChainOk = true;

    for (let i = 0; i < parsed.length; i++) {
      const rec = parsed[i];
      if (rec.prev_hash !== prev) {
        hashChainOk = false;
        errors.push(`Chain break at line ${i + 1}: prev_hash mismatch`);
        break;
      }
      const {
        record_hash,
        public_key_spki_b64,
        signature_b64,
        signature_status: _st,
        legacy_v1_entry_hash: _v1,
        ...payload
      } = rec;
      const expected = await sha256Hex(canonicalLedgerV2Json(payload as LedgerV2RecordPayload));
      if (expected !== record_hash) {
        hashChainOk = false;
        errors.push(`Line ${i + 1}: record_hash mismatch`);
        break;
      }
      if (public_key_spki_b64 && signature_b64) signedCount++;
      prev = record_hash;
    }

    let ed25519Ok: boolean | null = null;
    if (hashChainOk && signedCount === parsed.length && signedCount > 0) {
      const cleanSigned: SignedLedgerV2Record[] = parsed.map((rec) => {
        const { signature_status: _st, legacy_v1_entry_hash: _v1, ...rest } = rec;
        return rest as SignedLedgerV2Record;
      });
      const sigRes = await verifyLedgerV2Chain(cleanSigned);
      ed25519Ok = sigRes.ok;
      if (!sigRes.ok) errors.push(...sigRes.errors);
    }

    setResult({
      checked: parsed.length,
      hashChainOk,
      signedCount,
      ed25519Ok,
      errors,
      latestHash: parsed[parsed.length - 1]?.record_hash ?? null,
    });
  };

  const handleLoadAndVerify = async () => {
    setBusy(true);
    try {
      const res = await fetch(EDGE_LEDGER_V2_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      setRawJsonl(text);
      await verifyJsonlText(text);
    } catch (err: any) {
      setResult({
        checked: 0,
        hashChainOk: false,
        signedCount: 0,
        ed25519Ok: null,
        errors: [String(err?.message || err)],
        latestHash: null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 bg-white dark:bg-slate-900/50 p-4 text-xs shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-[var(--text-primary)]">
            {isVi
              ? 'Xác Minh Độc Lập Ledger v2 JSONL (WebCrypto SHA-256 + Ed25519)'
              : 'Independent Ledger v2 JSONL Verifier (WebCrypto SHA-256 + Ed25519)'}
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {isVi
              ? 'Tải JSONL từ Edge Worker hoặc dán dữ liệu để trình duyệt tự kiểm tra chuỗi băm và chữ ký Ed25519 (không tin máy chủ).'
              : 'Fetch JSONL or paste lines to verify canonical SHA-256 chain links and Ed25519 signatures directly in your browser.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/status"
            className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            /status
          </a>
          <a
            href="/methodology"
            className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            /methodology
          </a>
          <button
            type="button"
            disabled={busy}
            onClick={handleLoadAndVerify}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
          >
            {busy
              ? isVi
                ? 'Đang xác minh…'
                : 'Verifying…'
              : isVi
              ? 'Tải & Xác Minh JSONL'
              : 'Fetch & Verify JSONL'}
          </button>
        </div>
      </div>

      <textarea
        value={rawJsonl}
        onChange={(e) => setRawJsonl(e.target.value)}
        rows={4}
        placeholder={
          isVi
            ? 'Dán các dòng JSONL từ /api/v1/ledger/v2?format=jsonl hoặc bấm nút phía trên...'
            : 'Paste JSONL lines from /api/v1/ledger/v2?format=jsonl or click the button above...'
        }
        className="mt-3 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-2.5 font-mono text-[11px] text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={!rawJsonl.trim()}
          onClick={() => verifyJsonlText(rawJsonl)}
          className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/50 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          {isVi ? 'Xác minh nội dung đã dán' : 'Verify Pasted JSONL'}
        </button>
        {result && (
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <span
              className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                result.hashChainOk
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
              }`}
            >
              {result.hashChainOk
                ? `SHA-256 Chain PASS (${result.checked})`
                : `SHA-256 FAIL`}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                result.ed25519Ok === true
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : result.ed25519Ok === false
                  ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                  : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {result.ed25519Ok === true
                ? `Ed25519 VERIFIED (${result.signedCount})`
                : result.ed25519Ok === false
                ? 'Ed25519 INVALID'
                : isVi
                ? 'Chưa nạp khóa Ed25519 trên Worker'
                : 'Unsigned (pending Ed25519 secret)'}
            </span>
          </div>
        )}
      </div>
      {result?.errors.length ? (
        <ul className="mt-2 list-disc pl-4 text-[11px] text-rose-400">
          {result.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
