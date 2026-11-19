/**
 * ==============================================================================
 * OpenTimestamps (.ots) Bitcoin Blockchain Merkle Root Anchoring Service
 * ==============================================================================
 * - Submits the 32-byte SHA-256 Forecast Ledger Merkle Root to public free
 *   OpenTimestamps calendar pools (`$0/month`), receiving a verifiable
 *   cryptographic commitment anchored into Bitcoin blocks.
 * - Produces a standard OpenTimestamps v1 `.ots` binary proof file compatible
 *   with `ots verify` and https://opentimestamps.org/.
 */

import type { D1Database } from '@cloudflare/workers-types';

// Standard OpenTimestamps v1 file magic header (31 bytes):
// \x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94
export const OTS_HEADER_MAGIC = new Uint8Array([
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73,
  0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
]);
export const OTS_VERSION_1 = 0x01;
export const OTS_OP_SHA256 = 0x08;

const OTS_CALENDAR_SERVERS = [
  'https://a.pool.opentimestamps.org/digest',
  'https://b.pool.opentimestamps.org/digest',
  'https://finney.calendar.eternitywall.com/digest',
] as const;

export interface OtsAnchorRecord {
  merkle_root: string;
  anchored_date_utc: string;
  leaf_count: number;
  calendar_url: string;
  ots_proof_b64: string;
  status: string;
  created_at: number;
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
          'User-Agent': 'BTCQuantAnalytics/4.1',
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
