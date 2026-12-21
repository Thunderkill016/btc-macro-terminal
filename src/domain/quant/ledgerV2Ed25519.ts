/**
 * Goi 4: Ledger v2 Canonical SHA-256 Hash-Chain & Ed25519 Signature Verification.
 * Pure WebCrypto (globalThis.crypto.subtle) — works identically in Browser (/verify),
 * Cloudflare Workers, and Node.js 22 tests with zero external dependencies.
 */

export interface LedgerV2RecordPayload {
  schema_version: 'ledger.v2';
  as_of_utc: string;
  quantiles: { p10: number; p25: number; p50: number; p75: number; p90: number };
  probs: { p_r30_up: number; p_r90_up: number; p_max_dd90_lt_neg20: number };
  state: string;
  applied_multiplier: number;
  model_version: string;
  code_commit_sha: string;
  data_snapshot_hash: string;
  config_hash: string;
  prev_hash: string;
}

export interface SignedLedgerV2Record extends LedgerV2RecordPayload {
  record_hash: string;
  public_key_spki_b64: string;
  signature_b64: string;
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSortValue);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = stableSortValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalLedgerV2Json(payload: LedgerV2RecordPayload): string {
  return JSON.stringify(stableSortValue(payload));
}

function bytesToHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(digest);
}

export async function generateEd25519KeyPair(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
}

export async function signLedgerV2Record(
  payload: LedgerV2RecordPayload,
  keyPair: CryptoKeyPair
): Promise<SignedLedgerV2Record> {
  const canonical = canonicalLedgerV2Json(payload);
  const msgBytes = new TextEncoder().encode(canonical);
  const recordHash = await sha256Hex(canonical);
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, keyPair.privateKey, msgBytes);
  const spki = (await crypto.subtle.exportKey('spki', keyPair.publicKey)) as ArrayBuffer;
  return {
    ...payload,
    record_hash: recordHash,
    public_key_spki_b64: bytesToBase64(spki),
    signature_b64: bytesToBase64(sig),
  };
}

export async function verifyLedgerV2Record(record: SignedLedgerV2Record): Promise<{
  ok: boolean;
  hashOk: boolean;
  signatureOk: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  const { record_hash, public_key_spki_b64, signature_b64, ...rest } = record;
  const canonical = canonicalLedgerV2Json(rest as LedgerV2RecordPayload);
  const expectedHash = await sha256Hex(canonical);
  const hashOk = expectedHash === record_hash;
  if (!hashOk) errors.push(`record_hash mismatch: expected ${expectedHash}, got ${record_hash}`);

  let signatureOk = false;
  try {
    const spki = base64ToBytes(public_key_spki_b64);
    const sig = base64ToBytes(signature_b64);
    const pubKey = await crypto.subtle.importKey(
      'spki',
      spki.buffer.slice(spki.byteOffset, spki.byteOffset + spki.byteLength) as ArrayBuffer,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    signatureOk = await crypto.subtle.verify(
      { name: 'Ed25519' },
      pubKey,
      sig.buffer.slice(sig.byteOffset, sig.byteOffset + sig.byteLength) as ArrayBuffer,
      new TextEncoder().encode(canonical)
    );
    if (!signatureOk) errors.push('Ed25519 signature verification failed');
  } catch (err) {
    errors.push(`Ed25519 verify error: ${String(err)}`);
  }

  return { ok: hashOk && signatureOk, hashOk, signatureOk, errors };
}

export async function verifyLedgerV2Chain(records: readonly SignedLedgerV2Record[]): Promise<{
  ok: boolean;
  checked: number;
  brokenAtIndex: number | null;
  errors: string[];
}> {
  const errors: string[] = [];
  let prev = '0'.repeat(64);
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.prev_hash !== prev) {
      errors.push(`Chain break at index ${i}: prev_hash=${rec.prev_hash} != ${prev}`);
      return { ok: false, checked: i + 1, brokenAtIndex: i, errors };
    }
    const check = await verifyLedgerV2Record(rec);
    if (!check.ok) {
      return { ok: false, checked: i + 1, brokenAtIndex: i, errors: check.errors };
    }
    prev = rec.record_hash;
  }
  return { ok: true, checked: records.length, brokenAtIndex: null, errors: [] };
}
