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
});
