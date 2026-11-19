/**
 * ==============================================================================
 * OpenTimestamps (.ots) Bitcoin Blockchain Merkle Root Anchoring & Auto-Upgrade
 * ==============================================================================
 * v4.2 Full-Lifecycle Protocol Implementation ($0/month, 0 external deps):
 *  1. Submits the 32-byte SHA-256 Forecast Ledger Merkle Root to free public
 *     OpenTimestamps calendar pools, producing a standard v1 `.ots` receipt.
 *  2. Pure WebCrypto OpenTimestamps v1 binary VM (`parseOtsProof`) executing
 *     `OP_APPEND`, `OP_PREPEND`, `OP_SHA256`, `OP_SHA1`, `OP_REVERSE`, `OP_HEXLIFY`
 *     and DAG forks (`0xff`) to extract `PendingAttestation` commitments and
 *     `BitcoinBlockHeaderAttestation` block heights + expected Bitcoin block Merkle roots.
 *  3. Automated Calendar Upgrade (`GET <calendar>/timestamp/<commitment_hex>`):
 *     - Parses live Bitcoin TxID while waiting for 6 confirmations (`IN_BITCOIN_TX_CONFIRMING`).
 *     - Splices complete Bitcoin Merkle proof once confirmed (`200 OK`) and verifies
 *       the computed block Merkle root directly against `mempool.space/api/block-height/<H>`
 *       -> `BITCOIN_BLOCK_CONFIRMED`.
 */

import type { D1Database } from '@cloudflare/workers-types';

// Standard OpenTimestamps v1 file magic header (31 bytes):
// \x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94
export const OTS_HEADER_MAGIC = new Uint8Array([
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73,
  0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
]);
export const OTS_VERSION_1 = 0x01;
export const OTS_OP_SHA1 = 0x02;
export const OTS_OP_RIPEMD160 = 0x03;
export const OTS_OP_SHA256 = 0x08;
export const OTS_OP_APPEND = 0xf0;
export const OTS_OP_PREPEND = 0xf1;
export const OTS_OP_REVERSE = 0xf2;
export const OTS_OP_HEXLIFY = 0xf3;
export const OTS_FORK = 0xff;
export const OTS_ATTESTATION = 0x00;

export const OTS_PENDING_ATTESTATION_TAG = '83dfe30d2ef90c8e';
export const OTS_BITCOIN_HEADER_ATTESTATION_TAG = '0588960d73d71901';

const OTS_CALENDAR_SERVERS = [
  'https://a.pool.opentimestamps.org/digest',
  'https://b.pool.opentimestamps.org/digest',
  'https://finney.calendar.eternitywall.com/digest',
] as const;

const ALLOWED_OTS_CALENDAR_HOST_SUFFIXES = [
  '.opentimestamps.org',
  '.eternitywall.com',
  '.catallaxy.com',
] as const;

export interface OtsAnchorRecord {
  merkle_root: string;
  anchored_date_utc: string;
  leaf_count: number;
  calendar_url: string;
  ots_proof_b64: string;
  status: string;
  created_at: number;
  bitcoin_txid?: string | null;
  bitcoin_block_height?: number | null;
  bitcoin_block_hash?: string | null;
  bitcoin_block_time_utc?: string | null;
  upgraded_at?: number | null;
}

export interface ParsedPendingAttestation {
  kind: 'pending';
  calendarUri: string;
  commitmentHex: string;
  attestationStartOffset: number;
  attestationEndOffset: number;
}

export interface ParsedBitcoinAttestation {
  kind: 'bitcoin';
  blockHeight: number;
  expectedBlockMerkleRootHex: string;
}

export interface ParsedOtsProof {
  validHeader: boolean;
  merkleRootHex: string;
  pendingAttestations: ParsedPendingAttestation[];
  bitcoinAttestations: ParsedBitcoinAttestation[];
}

export function hexToBytes32(hex: string): Uint8Array {
  const clean = (hex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error('Expected 64-character lowercase SHA-256 hex digest');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function reverseBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.byteLength);
  for (let i = 0; i < bytes.byteLength; i++) {
    out[i] = bytes[bytes.byteLength - 1 - i];
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function readVarUint(buf: Uint8Array, offsetRef: { pos: number }): number {
  let value = 0;
  let shift = 0;
  while (offsetRef.pos < buf.byteLength) {
    const byte = buf[offsetRef.pos++];
    value += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) {
      return value;
    }
    shift += 7;
    if (shift > 49) throw new Error('OTS varuint overflow');
  }
  throw new Error('Unexpected EOF reading OTS varuint');
}

function isAllowedOtsCalendarUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_OTS_CALENDAR_HOST_SUFFIXES.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

/**
 * Pure WebCrypto OpenTimestamps v1 Binary VM Parser.
 * Walks all branches from the root SHA-256 digest and returns both pending calendar
 * commitments and upgraded Bitcoin Block Header attestations with computed Merkle roots.
 */
export async function parseOtsProof(otsBytes: Uint8Array): Promise<ParsedOtsProof> {
  const empty: ParsedOtsProof = {
    validHeader: false,
    merkleRootHex: '',
    pendingAttestations: [],
    bitcoinAttestations: [],
  };
  if (otsBytes.byteLength < OTS_HEADER_MAGIC.length + 34) return empty;
  for (let i = 0; i < OTS_HEADER_MAGIC.length; i++) {
    if (otsBytes[i] !== OTS_HEADER_MAGIC[i]) return empty;
  }
  const ref = { pos: OTS_HEADER_MAGIC.length };
  const version = readVarUint(otsBytes, ref);
  if (version !== OTS_VERSION_1) return empty;
  const hashOp = otsBytes[ref.pos++];
  if (hashOp !== OTS_OP_SHA256) return empty;
  const rootDigest = otsBytes.slice(ref.pos, ref.pos + 32);
  ref.pos += 32;

  const pendingAttestations: ParsedPendingAttestation[] = [];
  const bitcoinAttestations: ParsedBitcoinAttestation[] = [];

  const walkBranch = async (msg: Uint8Array, depth: number): Promise<void> => {
    if (depth > 64) return;
    let current = msg;

    while (ref.pos < otsBytes.byteLength) {
      const startPos = ref.pos;
      const tag = otsBytes[ref.pos++];

      if (tag === OTS_FORK) {
        await walkBranch(current, depth + 1);
        // Continue walking sibling branch with the same `current` message
        continue;
      }

      if (tag === OTS_ATTESTATION) {
        if (ref.pos + 8 > otsBytes.byteLength) return;
        const attTagHex = bytesToHex(otsBytes.slice(ref.pos, ref.pos + 8));
        ref.pos += 8;
        const payloadLen = readVarUint(otsBytes, ref);
        const payload = otsBytes.slice(ref.pos, ref.pos + payloadLen);
        ref.pos += payloadLen;
        const endPos = ref.pos;

        if (attTagHex === OTS_PENDING_ATTESTATION_TAG && payload.byteLength >= 2) {
          const pRef = { pos: 0 };
          const uriLen = readVarUint(payload, pRef);
          const uriBytes = payload.slice(pRef.pos, pRef.pos + uriLen);
          const calendarUri = new TextDecoder().decode(uriBytes).trim();
          pendingAttestations.push({
            kind: 'pending',
            calendarUri,
            commitmentHex: bytesToHex(current),
            attestationStartOffset: startPos,
            attestationEndOffset: endPos,
          });
        } else if (attTagHex === OTS_BITCOIN_HEADER_ATTESTATION_TAG && payload.byteLength >= 1) {
          const pRef = { pos: 0 };
          const blockHeight = readVarUint(payload, pRef);
          if (current.byteLength === 32 && Number.isFinite(blockHeight) && blockHeight > 0) {
            bitcoinAttestations.push({
              kind: 'bitcoin',
              blockHeight,
              // Bitcoin block header Merkle roots are displayed in big-endian (byte-reversed) hex
              expectedBlockMerkleRootHex: bytesToHex(reverseBytes(current)),
            });
          }
        }
        return;
      }

      if (tag === OTS_OP_APPEND) {
        const len = readVarUint(otsBytes, ref);
        const arg = otsBytes.slice(ref.pos, ref.pos + len);
        ref.pos += len;
        current = concatBytes(current, arg);
      } else if (tag === OTS_OP_PREPEND) {
        const len = readVarUint(otsBytes, ref);
        const arg = otsBytes.slice(ref.pos, ref.pos + len);
        ref.pos += len;
        current = concatBytes(arg, current);
      } else if (tag === OTS_OP_SHA256) {
        const digest = await crypto.subtle.digest('SHA-256', current.buffer.slice(current.byteOffset, current.byteOffset + current.byteLength) as ArrayBuffer);
        current = new Uint8Array(digest);
      } else if (tag === OTS_OP_SHA1) {
        const digest = await crypto.subtle.digest('SHA-1', current.buffer.slice(current.byteOffset, current.byteOffset + current.byteLength) as ArrayBuffer);
        current = new Uint8Array(digest);
      } else if (tag === OTS_OP_REVERSE) {
        current = reverseBytes(current);
      } else if (tag === OTS_OP_HEXLIFY) {
        current = new TextEncoder().encode(bytesToHex(current));
      } else {
        // Unsupported op (e.g. RIPEMD160/KECCAK256 not used in standard Bitcoin OTS paths)
        return;
      }
    }
  };

  try {
    await walkBranch(rootDigest, 0);
  } catch {
    // Gracefully return any attestations parsed before error
  }

  return {
    validHeader: true,
    merkleRootHex: bytesToHex(rootDigest),
    pendingAttestations,
    bitcoinAttestations,
  };
}

/**
 * Splices an upgraded calendar continuation stream over a pending attestation slice
 * to produce a complete self-contained `.ots` file containing `BitcoinBlockHeaderAttestation`.
 */
export function spliceUpgradedOtsProof(
  originalOts: Uint8Array,
  pending: ParsedPendingAttestation,
  continuationBytes: Uint8Array
): Uint8Array {
  const prefix = originalOts.slice(0, pending.attestationStartOffset);
  const suffix = originalOts.slice(pending.attestationEndOffset);
  const out = new Uint8Array(prefix.byteLength + continuationBytes.byteLength + suffix.byteLength);
  out.set(prefix, 0);
  out.set(continuationBytes, prefix.byteLength);
  out.set(suffix, prefix.byteLength + continuationBytes.byteLength);
  return out;
}

/**
 * Wraps raw OpenTimestamps calendar commitment bytes in the official `.ots` v1 file envelope.
 */
export function buildStandardOtsProofBytes(
  merkleRootHex: string,
  calendarCommitmentBytes: Uint8Array
): Uint8Array {
  const digestBytes = hexToBytes32(merkleRootHex);
  const totalLen = OTS_HEADER_MAGIC.length + 1 + 1 + digestBytes.length + calendarCommitmentBytes.length;
  const out = new Uint8Array(totalLen);
  let offset = 0;
  out.set(OTS_HEADER_MAGIC, offset);
  offset += OTS_HEADER_MAGIC.length;
  out[offset++] = OTS_VERSION_1;
  out[offset++] = OTS_OP_SHA256;
  out.set(digestBytes, offset);
  offset += digestBytes.length;
  out.set(calendarCommitmentBytes, offset);
  return out;
}

/**
 * Cryptographically verifies an upgraded Bitcoin Block Header Attestation against
 * public Mempool.space Bitcoin Mainnet block headers (`merkle_root` exact match).
 */
export async function verifyBitcoinBlockHeaderViaMempool(
  blockHeight: number,
  expectedBlockMerkleRootHex: string,
  timeoutMs = 5000
): Promise<{
  verified: boolean;
  blockHash: string | null;
  blockTimeUtc: string | null;
  chainMerkleRoot: string | null;
}> {
  if (!Number.isInteger(blockHeight) || blockHeight <= 0) {
    return { verified: false, blockHash: null, blockTimeUtc: null, chainMerkleRoot: null };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const hashRes = await fetch(`https://mempool.space/api/block-height/${blockHeight}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'BTCQuantAnalytics/4.2' },
    });
    if (!hashRes.ok) {
      return { verified: false, blockHash: null, blockTimeUtc: null, chainMerkleRoot: null };
    }
    const blockHash = (await hashRes.text()).trim();
    if (!/^[0-9a-f]{64}$/i.test(blockHash)) {
      return { verified: false, blockHash: null, blockTimeUtc: null, chainMerkleRoot: null };
    }

    const blkRes = await fetch(`https://mempool.space/api/block/${blockHash}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'BTCQuantAnalytics/4.2' },
    });
    if (!blkRes.ok) {
      return { verified: false, blockHash, blockTimeUtc: null, chainMerkleRoot: null };
    }
    const blk = (await blkRes.json()) as { merkle_root?: string; timestamp?: number };
    const chainMerkleRoot = typeof blk.merkle_root === 'string' ? blk.merkle_root.trim().toLowerCase() : null;
    const blockTimeUtc =
      typeof blk.timestamp === 'number' && Number.isFinite(blk.timestamp)
        ? new Date(blk.timestamp * 1000).toISOString()
        : null;

    return {
      verified: Boolean(
        chainMerkleRoot && chainMerkleRoot === expectedBlockMerkleRootHex.trim().toLowerCase()
      ),
      blockHash,
      blockTimeUtc,
      chainMerkleRoot,
    };
  } catch {
    return { verified: false, blockHash: null, blockTimeUtc: null, chainMerkleRoot: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMempoolTxConfirmation(
  txid: string,
  timeoutMs = 4500
): Promise<{ blockHeight: number | null; blockHash: string | null; blockTimeUtc: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://mempool.space/api/tx/${txid}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'BTCQuantAnalytics/4.2' },
    });
    if (!res.ok) return { blockHeight: null, blockHash: null, blockTimeUtc: null };
    const json = (await res.json()) as {
      status?: { confirmed?: boolean; block_height?: number; block_hash?: string; block_time?: number };
    };
    const st = json.status;
    return {
      blockHeight: st?.confirmed && Number.isFinite(st.block_height) ? Number(st.block_height) : null,
      blockHash: st?.confirmed && typeof st.block_hash === 'string' ? st.block_hash : null,
      blockTimeUtc:
        st?.confirmed && typeof st.block_time === 'number'
          ? new Date(st.block_time * 1000).toISOString()
          : null,
    };
  } catch {
    return { blockHeight: null, blockHash: null, blockTimeUtc: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Attempts to upgrade a pending OpenTimestamps anchor record in D1:
 *  - Queries `GET <calendarUri>/timestamp/<commitmentHex>`
 *  - If 200 OK: splices Bitcoin Merkle proof into `.ots`, verifies block header Merkle root on
 *    Mempool.space, and persists `BITCOIN_BLOCK_CONFIRMED`.
 *  - If 404 with TxID waiting for 6 confirmations: extracts real Bitcoin TxID & queries Mempool.space
 *    tx confirmation status -> persists `IN_BITCOIN_TX_CONFIRMING`.
 */
export async function upgradeOtsAnchorRecord(
  db: D1Database,
  record: OtsAnchorRecord,
  timeoutMs = 5500
): Promise<OtsAnchorRecord> {
  if (!record?.ots_proof_b64) return record;
  if (record.status === 'BITCOIN_BLOCK_CONFIRMED' && record.bitcoin_block_height) {
    return record;
  }

  let otsBytes: Uint8Array;
  try {
    otsBytes = base64ToBytes(record.ots_proof_b64);
  } catch {
    return record;
  }

  const parsed = await parseOtsProof(otsBytes);
  if (!parsed.validHeader) return record;

  // Case A: Proof already carries a BitcoinBlockHeaderAttestation -> verify header on Mempool.space
  if (parsed.bitcoinAttestations.length > 0) {
    const att = parsed.bitcoinAttestations[0];
    const check = await verifyBitcoinBlockHeaderViaMempool(
      att.blockHeight,
      att.expectedBlockMerkleRootHex
    );
    const updated: OtsAnchorRecord = {
      ...record,
      status: check.verified ? 'BITCOIN_BLOCK_CONFIRMED' : 'UPGRADED_PENDING_HEADER_CHECK',
      bitcoin_block_height: att.blockHeight,
      bitcoin_block_hash: check.blockHash ?? record.bitcoin_block_hash ?? null,
      bitcoin_block_time_utc: check.blockTimeUtc ?? record.bitcoin_block_time_utc ?? null,
      upgraded_at: Date.now(),
    };
    await persistOtsUpgradeFields(db, updated);
    return updated;
  }

  // Case B: Query calendar server for pending attestation upgrade
  for (const pending of parsed.pendingAttestations) {
    if (!isAllowedOtsCalendarUri(pending.calendarUri)) continue;
    const upgradeUrl = `${pending.calendarUri.replace(/\/+$/, '')}/timestamp/${pending.commitmentHex}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(upgradeUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.opentimestamps.v1',
          'User-Agent': 'BTCQuantAnalytics/4.2',
        },
      });

      if (res.ok) {
        const continuation = new Uint8Array(await res.arrayBuffer());
        if (continuation.byteLength >= 10) {
          const upgradedBytes = spliceUpgradedOtsProof(otsBytes, pending, continuation);
          const reParsed = await parseOtsProof(upgradedBytes);
          const btcAtt = reParsed.bitcoinAttestations[0];
          if (btcAtt) {
            const check = await verifyBitcoinBlockHeaderViaMempool(
              btcAtt.blockHeight,
              btcAtt.expectedBlockMerkleRootHex
            );
            const updated: OtsAnchorRecord = {
              ...record,
              ots_proof_b64: bytesToBase64(upgradedBytes),
              status: check.verified ? 'BITCOIN_BLOCK_CONFIRMED' : 'UPGRADED_PENDING_HEADER_CHECK',
              bitcoin_block_height: btcAtt.blockHeight,
              bitcoin_block_hash: check.blockHash ?? record.bitcoin_block_hash ?? null,
              bitcoin_block_time_utc: check.blockTimeUtc ?? record.bitcoin_block_time_utc ?? null,
              upgraded_at: Date.now(),
            };
            await persistOtsUpgradeFields(db, updated);
            return updated;
          }
        }
      } else if (res.status === 404) {
        // OTS calendar reports e.g. "Timestamped by transaction <txid>; waiting for 6 confirmations"
        const bodyText = await res.text().catch(() => '');
        const txMatch = bodyText.match(/transaction\s+([0-9a-f]{64})/i);
        if (txMatch) {
          const txid = txMatch[1].toLowerCase();
          const txStatus = await fetchMempoolTxConfirmation(txid);
          const updated: OtsAnchorRecord = {
            ...record,
            status: 'IN_BITCOIN_TX_CONFIRMING',
            bitcoin_txid: txid,
            bitcoin_block_height: txStatus.blockHeight ?? record.bitcoin_block_height ?? null,
            bitcoin_block_hash: txStatus.blockHash ?? record.bitcoin_block_hash ?? null,
            bitcoin_block_time_utc: txStatus.blockTimeUtc ?? record.bitcoin_block_time_utc ?? null,
            upgraded_at: Date.now(),
          };
          await persistOtsUpgradeFields(db, updated);
          return updated;
        }
      }
    } catch {
      // Non-fatal: calendar temporarily unreachable
    } finally {
      clearTimeout(timer);
    }
  }

  return record;
}

async function persistOtsUpgradeFields(db: D1Database, rec: OtsAnchorRecord): Promise<void> {
  try {
    await db
      .prepare(
        `UPDATE ots_anchors
         SET ots_proof_b64 = ?,
             status = ?,
             bitcoin_txid = ?,
             bitcoin_block_height = ?,
             bitcoin_block_hash = ?,
             bitcoin_block_time_utc = ?,
             upgraded_at = ?
         WHERE merkle_root = ?`
      )
      .bind(
        rec.ots_proof_b64,
        rec.status,
        rec.bitcoin_txid ?? null,
        rec.bitcoin_block_height ?? null,
        rec.bitcoin_block_hash ?? null,
        rec.bitcoin_block_time_utc ?? null,
        rec.upgraded_at ?? Date.now(),
        rec.merkle_root
      )
      .run();
  } catch {
    // Graceful fallback if optional upgrade columns haven't been altered yet in a local test DB
    try {
      await db
        .prepare(`UPDATE ots_anchors SET ots_proof_b64 = ?, status = ? WHERE merkle_root = ?`)
        .bind(rec.ots_proof_b64, rec.status, rec.merkle_root)
        .run();
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Scans up to 2 recent unconfirmed anchors in D1 and attempts automatic calendar upgrade.
 * Designed for low-budget Cloudflare Workers Cron slots (sequential, <= 2 sockets).
 */
export async function upgradePendingOtsAnchors(db: D1Database): Promise<OtsAnchorRecord[]> {
  const upgraded: OtsAnchorRecord[] = [];
  try {
    const res = await db
      .prepare(
        `SELECT * FROM ots_anchors
         WHERE status != 'BITCOIN_BLOCK_CONFIRMED'
         ORDER BY created_at DESC
         LIMIT 2`
      )
      .all<OtsAnchorRecord>();
    for (const row of res.results ?? []) {
      const next = await upgradeOtsAnchorRecord(db, row);
      upgraded.push(next);
    }
  } catch {
    // Non-fatal
  }
  return upgraded;
}

/**
 * Submits a 32-byte SHA-256 Merkle Root sequentially (1 outbound socket at a time)
 * to public OpenTimestamps calendar servers until one returns a valid commitment.
 */
export async function submitMerkleRootToOpenTimestamps(
  merkleRootHex: string,
  timeoutMs = 5500
): Promise<{ calendarUrl: string; otsProofBytes: Uint8Array; otsProofB64: string } | null> {
  const digestBytes = hexToBytes32(merkleRootHex);

  for (const calendarUrl of OTS_CALENDAR_SERVERS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(calendarUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.opentimestamps.v1',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'BTCQuantAnalytics/4.2',
        },
        body: digestBytes.buffer as ArrayBuffer,
      });
      if (res.ok) {
        const commitment = new Uint8Array(await res.arrayBuffer());
        if (commitment.byteLength >= 8) {
          const otsProofBytes = buildStandardOtsProofBytes(merkleRootHex, commitment);
          return {
            calendarUrl,
            otsProofBytes,
            otsProofB64: bytesToBase64(otsProofBytes),
          };
        }
      }
    } catch {
      // Fail over cleanly to the next calendar pool
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function readOtsAnchor(
  db: D1Database,
  merkleRoot?: string
): Promise<OtsAnchorRecord | null> {
  try {
    if (merkleRoot && /^[0-9a-f]{64}$/i.test(merkleRoot.trim())) {
      const exact = await db
        .prepare('SELECT * FROM ots_anchors WHERE merkle_root = ? LIMIT 1')
        .bind(merkleRoot.trim().toLowerCase())
        .first<OtsAnchorRecord>();
      if (exact) return exact;
    }
    const latest = await db
      .prepare('SELECT * FROM ots_anchors ORDER BY created_at DESC LIMIT 1')
      .first<OtsAnchorRecord>();
    return latest ?? null;
  } catch {
    return null;
  }
}

export async function anchorAndPersistOtsMerkleRoot(
  db: D1Database,
  merkleRootHex: string,
  leafCount: number,
  anchoredDateUtc: string
): Promise<OtsAnchorRecord | null> {
  const cleanRoot = (merkleRootHex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanRoot) || leafCount <= 0) return null;

  const existing = await readOtsAnchor(db, cleanRoot);
  if (existing && existing.merkle_root === cleanRoot) {
    return existing;
  }

  const submitted = await submitMerkleRootToOpenTimestamps(cleanRoot);
  if (!submitted) return null;

  const record: OtsAnchorRecord = {
    merkle_root: cleanRoot,
    anchored_date_utc: anchoredDateUtc.slice(0, 10),
    leaf_count: leafCount,
    calendar_url: submitted.calendarUrl,
    ots_proof_b64: submitted.otsProofB64,
    status: 'SUBMITTED_PENDING_BITCOIN_BLOCK',
    created_at: Date.now(),
    bitcoin_txid: null,
    bitcoin_block_height: null,
    bitcoin_block_hash: null,
    bitcoin_block_time_utc: null,
    upgraded_at: null,
  };

  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO ots_anchors
         (merkle_root, anchored_date_utc, leaf_count, calendar_url, ots_proof_b64, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.merkle_root,
        record.anchored_date_utc,
        record.leaf_count,
        record.calendar_url,
        record.ots_proof_b64,
        record.status,
        record.created_at
      )
      .run();
  } catch {
    // Non-fatal if table not yet migrated in local test D1
  }

  return record;
}
