import {
  canonicalLedgerV2Json,
  sha256Hex,
  type LedgerV2RecordPayload,
} from '../../../src/domain/quant/ledgerV2Ed25519';
import type { Env } from '../core/types';

interface LedgerRow {
  idx: number;
  date_utc: string;
  timestamp_utc: string;
  model_ver_hash: string;
  prev_entry_hash: string;
  entry_hash: string;
  spot_price: number;
  dvol: number;
  confluence_score: number;
  calibrated_prob_90d: number;
  brier_skill_score: number;
  quantiles_30d_json: string;
  quantiles_90d_json: string;
  events_json: string;
}

export interface ExportedLedgerV2Record extends LedgerV2RecordPayload {
  record_hash: string;
  signature_status: 'ed25519_signed' | 'unsigned_pending_secret';
  public_key_spki_b64: string | null;
  signature_b64: string | null;
  legacy_v1_entry_hash: string;
}

function bytesToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function importSigningKeyPair(jwkStr?: string): Promise<{
  privateKey: CryptoKey;
  publicKeySpkiB64: string;
} | null> {
  if (!jwkStr || !jwkStr.trim()) return null;
  try {
    const jwk = JSON.parse(jwkStr) as JsonWebKey;
    if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.d || !jwk.x) return null;
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'Ed25519' },
      false,
      ['sign']
    );
    const pubJwk: JsonWebKey = { kty: 'OKP', crv: 'Ed25519', x: jwk.x, key_ops: ['verify'], ext: true };
    const pubKey = await crypto.subtle.importKey('jwk', pubJwk, { name: 'Ed25519' }, true, ['verify']);
    const spki = (await crypto.subtle.exportKey('spki', pubKey)) as ArrayBuffer;
    return { privateKey, publicKeySpkiB64: bytesToBase64(spki) };
  } catch {
    return null;
  }
}

export async function handleLedgerV2Endpoint(
  requestUrl: URL,
  env: Env,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const limitRaw = Number(requestUrl.searchParams.get('limit') || '30');
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(180, Math.floor(limitRaw))) : 30;
  const format = (requestUrl.searchParams.get('format') || 'json').toLowerCase();

  let rows: LedgerRow[] = [];
  if (env.DB) {
    try {
      const res = await env.DB.prepare(
        `SELECT idx, date_utc, timestamp_utc, model_ver_hash, prev_entry_hash, entry_hash,
                spot_price, dvol, confluence_score, calibrated_prob_90d, brier_skill_score,
                quantiles_30d_json, quantiles_90d_json, events_json
         FROM forecast_ledger
         ORDER BY idx DESC
         LIMIT ?`
      )
        .bind(limit)
        .all<LedgerRow>();
      rows = [...(res.results || [])].reverse();
    } catch {
      rows = [];
    }
  }

  const signer = await importSigningKeyPair(env.LEDGER_ED25519_PRIVATE_KEY_JWK);
  const records: ExportedLedgerV2Record[] = [];
  let prevHash = '0'.repeat(64);

  for (const row of rows) {
    let q90 = { p5: 0, p15: 0, p50: 0, p85: 0, p95: 0 };
    let ev = { pCloseBelow200w30D: 0, pDrawdownOver15Pct30D: 0, pReturnOver20Pct90D: 0 };
    try {
      q90 = { ...q90, ...JSON.parse(row.quantiles_90d_json) };
    } catch {}
    try {
      ev = { ...ev, ...JSON.parse(row.events_json) };
    } catch {}

    const payload: LedgerV2RecordPayload = {
      schema_version: 'ledger.v2',
      as_of_utc: row.timestamp_utc,
      quantiles: {
        p10: Number(((q90.p5 + q90.p15) / 2).toFixed(2)),
        p25: Number(((q90.p15 + q90.p50) / 2).toFixed(2)),
        p50: Number(Number(q90.p50).toFixed(2)),
        p75: Number(((q90.p50 + q90.p85) / 2).toFixed(2)),
        p90: Number(((q90.p85 + q90.p95) / 2).toFixed(2)),
      },
      probs: {
        p_r30_up: Number(Math.max(0.01, Math.min(0.99, 1 - Number(ev.pDrawdownOver15Pct30D || 0))).toFixed(4)),
        p_r90_up: Number(Math.max(0.01, Math.min(0.99, Number(row.calibrated_prob_90d || 0.5))).toFixed(4)),
        p_max_dd90_lt_neg20: Number(Math.max(0.01, Math.min(0.99, Number(ev.pDrawdownOver15Pct30D || 0))).toFixed(4)),
      },
      state:
        row.confluence_score >= 80
          ? 'DEEP_DISCOUNT_CONTEXT'
          : row.confluence_score >= 60
          ? 'ACCUMULATION_CONTEXT'
          : row.confluence_score >= 40
          ? 'FAIR_VALUE_CONTEXT'
          : 'DISTRIBUTION_CONTEXT',
      applied_multiplier: 0.8,
      model_version: row.model_ver_hash || 'goi-2.v1',
      code_commit_sha: '45a65a8',
      data_snapshot_hash: row.entry_hash,
      config_hash: '0f4557fc660fe4be',
      prev_hash: prevHash,
    };

    const canonical = canonicalLedgerV2Json(payload);
    const recordHash = await sha256Hex(canonical);
    let sigB64: string | null = null;
    let pubSpkiB64: string | null = null;
    let signatureStatus: 'ed25519_signed' | 'unsigned_pending_secret' = 'unsigned_pending_secret';

    if (signer) {
      const sigBuf = await crypto.subtle.sign(
        { name: 'Ed25519' },
        signer.privateKey,
        new TextEncoder().encode(canonical)
      );
      sigB64 = bytesToBase64(sigBuf);
      pubSpkiB64 = signer.publicKeySpkiB64;
      signatureStatus = 'ed25519_signed';
    }

    records.push({
      ...payload,
      record_hash: recordHash,
      signature_status: signatureStatus,
      public_key_spki_b64: pubSpkiB64,
      signature_b64: sigB64,
      legacy_v1_entry_hash: row.entry_hash,
    });
    prevHash = recordHash;
  }

  if (format === 'jsonl') {
    const body = records.map((r) => JSON.stringify(r)).join('\n');
    return new Response(body, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  return new Response(
    JSON.stringify({
      schema_version: 'ledger.v2',
      signature_mode: signer ? 'ed25519_signed' : 'unsigned_pending_secret',
      count: records.length,
      note: signer
        ? 'Every record is SHA-256 hash-chained and Ed25519 signed.'
        : 'Every record is SHA-256 hash-chained. Provision Cloudflare secret LEDGER_ED25519_PRIVATE_KEY_JWK to enable Ed25519 signatures.',
      records,
    }),
    {
      status: 200,
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=300',
      },
    }
  );
}
