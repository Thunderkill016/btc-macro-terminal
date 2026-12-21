import { describe, expect, it } from 'vitest';
import {
  generateEd25519KeyPair,
  signLedgerV2Record,
  verifyLedgerV2Chain,
  verifyLedgerV2Record,
  type LedgerV2RecordPayload,
} from '../domain/quant/ledgerV2Ed25519';

function samplePayload(prevHash: string, asOf: string, p50: number): LedgerV2RecordPayload {
  return {
    schema_version: 'ledger.v2',
    as_of_utc: asOf,
    quantiles: { p10: -0.25, p25: -0.1, p50, p75: 0.25, p90: 0.45 },
    probs: { p_r30_up: 0.52, p_r90_up: 0.54, p_max_dd90_lt_neg20: 0.31 },
    state: 'DEEP_DISCOUNT_UNCONFIRMED',
    applied_multiplier: 0.8,
    model_version: 'goi-2.v1',
    code_commit_sha: 'e781ffb',
    data_snapshot_hash: 'a'.repeat(64),
    config_hash: '0f4557fc660fe4be',
    prev_hash: prevHash,
  };
}

describe('Gói 4: Ledger v2 WebCrypto Ed25519 & SHA-256 Chain', () => {
  it('signs and verifies a valid 2-record Ed25519 hash chain and catches tampering', async () => {
    const kp = await generateEd25519KeyPair();
    const rec1 = await signLedgerV2Record(
      samplePayload('0'.repeat(64), '2026-12-20T00:00:00Z', 0.05),
      kp
    );
    const rec2 = await signLedgerV2Record(
      samplePayload(rec1.record_hash, '2026-12-21T00:00:00Z', 0.06),
      kp
    );

    const v1 = await verifyLedgerV2Record(rec1);
    expect(v1.ok).toBe(true);
    expect(v1.hashOk).toBe(true);
    expect(v1.signatureOk).toBe(true);

    const chainOk = await verifyLedgerV2Chain([rec1, rec2]);
    expect(chainOk.ok).toBe(true);
    expect(chainOk.checked).toBe(2);

    // Tamper with a single quantile field
    const tampered = { ...rec1, applied_multiplier: 1.5 };
    const tamperedRes = await verifyLedgerV2Record(tampered);
    expect(tamperedRes.ok).toBe(false);
    expect(tamperedRes.hashOk).toBe(false);
    expect(tamperedRes.signatureOk).toBe(false);

    const brokenChain = await verifyLedgerV2Chain([tampered, rec2]);
    expect(brokenChain.ok).toBe(false);
    expect(brokenChain.brokenAtIndex).toBe(0);
  });

  it('serves /api/v1/ledger/v2 JSONL both unsigned and Ed25519-signed via JWK secret', async () => {
    const { handleLedgerV2Endpoint } = await import('../../worker/src/services/ledgerV2Service');
    const sampleRows = [
      {
        idx: 1,
        date_utc: '2026-12-20',
        timestamp_utc: '2026-12-20T00:05:00Z',
        model_ver_hash: 'v4.2-test',
        prev_entry_hash: '0'.repeat(64),
        entry_hash: 'b'.repeat(64),
        spot_price: 45000,
        dvol: 55,
        confluence_score: 88,
        calibrated_prob_90d: 0.56,
        brier_skill_score: 0,
        quantiles_30d_json: JSON.stringify({ p5: 38000, p15: 40000, p50: 45500, p85: 52000, p95: 56000 }),
        quantiles_90d_json: JSON.stringify({ p5: 30000, p15: 35000, p50: 48000, p85: 62000, p95: 70000 }),
        events_json: JSON.stringify({ pCloseBelow200w30D: 0.2, pDrawdownOver15Pct30D: 0.25, pReturnOver20Pct90D: 0.35 }),
      },
    ];
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          all: async () => ({ results: sampleRows }),
        }),
      }),
    };

    const unsignedRes = await handleLedgerV2Endpoint(
      new URL('https://edge.internal/api/v1/ledger/v2?format=json&limit=5'),
      { DB: mockDb } as any,
      { 'Content-Type': 'application/json' }
    );
    const unsignedBody = (await unsignedRes.json()) as any;
    expect(unsignedBody.signature_mode).toBe('unsigned_pending_secret');
    expect(unsignedBody.count).toBe(1);

    const kp = await generateEd25519KeyPair();
    const privJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const signedRes = await handleLedgerV2Endpoint(
      new URL('https://edge.internal/api/v1/ledger/v2?format=jsonl&limit=5'),
      { DB: mockDb, LEDGER_ED25519_PRIVATE_KEY_JWK: JSON.stringify(privJwk) } as any,
      { 'Content-Type': 'application/json' }
    );
    const line = (await signedRes.text()).trim();
    const parsed = JSON.parse(line);
    expect(parsed.signature_status).toBe('ed25519_signed');
    const { signature_status: _s, legacy_v1_entry_hash: _v, ...verifiable } = parsed;
    const check = await verifyLedgerV2Record(verifiable);
    expect(check.ok).toBe(true);
  });
});
