/**
 * ==============================================================================
 * Zero-Knowledge Watch-Only Cold Wallet Service (Mempool.space Public API)
 * ==============================================================================
 * - Single-socket fetch per address (`https://mempool.space/api/address/<addr>`).
 * - Strictly validates Bitcoin mainnet address syntax (Bech32/Bech32m, P2PKH, P2SH).
 * - Never transmits or stores private keys or extended public keys (`xpub`/`ypub`/`zpub`).
 */

export type BitcoinAddressValidationKind = 'bech32' | 'p2pkh' | 'p2sh' | 'xpub' | 'invalid';

export interface BitcoinWatchValidationResult {
  valid: boolean;
  kind: BitcoinAddressValidationKind;
  normalized: string;
  reason?: string;
}

export interface WatchOnlyWalletSnapshot {
  address: string;
  addressKind: 'bech32' | 'p2pkh' | 'p2sh';
  confirmedSats: number;
  unconfirmedSats: number;
  totalSats: number;
  confirmedBtc: number;
  unconfirmedBtc: number;
  totalBtc: number;
  utxoCount: number;
  txCount: number;
  totalReceivedBtc: number;
  totalSpentBtc: number;
  explorerUrl: string;
  source: 'mempool_space_live';
  fetchedAtUtc: string;
}

const BECH32_MAINNET_RE = /^(bc1q[ac-hj-np-z02-9]{38,58}|bc1p[ac-hj-np-z02-9]{58})$/;
const P2PKH_MAINNET_RE = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const P2SH_MAINNET_RE = /^3[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const XPUB_RE = /^(xpub|ypub|zpub|tpub)[1-9A-HJ-NP-Za-km-z]{90,120}$/;

export function validateBitcoinWatchAddress(raw: string): BitcoinWatchValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > 128) {
    return { valid: false, kind: 'invalid', normalized: trimmed, reason: 'Empty or oversized address' };
  }

  if (XPUB_RE.test(trimmed)) {
    return {
      valid: false,
      kind: 'xpub',
      normalized: trimmed,
      reason:
        'Extended public keys (xpub/ypub/zpub) are blocked from server relay for on-chain privacy. Track individual vault addresses instead.',
    };
  }

  const lower = trimmed.toLowerCase();
  if (BECH32_MAINNET_RE.test(lower)) {
    return { valid: true, kind: 'bech32', normalized: lower };
  }
  if (P2PKH_MAINNET_RE.test(trimmed)) {
    return { valid: true, kind: 'p2pkh', normalized: trimmed };
  }
  if (P2SH_MAINNET_RE.test(trimmed)) {
    return { valid: true, kind: 'p2sh', normalized: trimmed };
  }

  return {
    valid: false,
    kind: 'invalid',
    normalized: trimmed,
    reason: 'Invalid Bitcoin mainnet address (expected bc1q..., bc1p..., 1..., or 3...)',
  };
}

interface MempoolAddressApiResponse {
  address?: string;
  chain_stats?: {
    funded_txo_count?: number;
    funded_txo_sum?: number;
    spent_txo_count?: number;
    spent_txo_sum?: number;
    tx_count?: number;
  };
  mempool_stats?: {
    funded_txo_count?: number;
    funded_txo_sum?: number;
    spent_txo_count?: number;
    spent_txo_sum?: number;
    tx_count?: number;
  };
}

export async function fetchWatchOnlyAddressStats(
  rawAddress: string,
  timeoutMs = 5500
): Promise<WatchOnlyWalletSnapshot> {
  const validation = validateBitcoinWatchAddress(rawAddress);
  if (!validation.valid || validation.kind === 'xpub' || validation.kind === 'invalid') {
    throw new Error(validation.reason || 'Invalid Bitcoin address');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://mempool.space/api/address/${encodeURIComponent(validation.normalized)}`,
      {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BTCQuantAnalytics/4.0',
        },
      }
    );
    if (!res.ok) {
      throw new Error(`Mempool API returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as MempoolAddressApiResponse;
    const cs = json.chain_stats || {};
    const ms = json.mempool_stats || {};

    const fundedChain = Number(cs.funded_txo_sum || 0);
    const spentChain = Number(cs.spent_txo_sum || 0);
    const confirmedSats = Math.max(0, fundedChain - spentChain);

    const fundedMempool = Number(ms.funded_txo_sum || 0);
    const spentMempool = Number(ms.spent_txo_sum || 0);
    const unconfirmedSats = fundedMempool - spentMempool;

    const totalSats = Math.max(0, confirmedSats + unconfirmedSats);
    const chainUtxos = Math.max(0, Number(cs.funded_txo_count || 0) - Number(cs.spent_txo_count || 0));
    const mempoolUtxos = Number(ms.funded_txo_count || 0) - Number(ms.spent_txo_count || 0);
    const utxoCount = Math.max(0, chainUtxos + mempoolUtxos);
    const txCount = Math.max(0, Number(cs.tx_count || 0) + Number(ms.tx_count || 0));

    return {
      address: validation.normalized,
      addressKind: validation.kind,
      confirmedSats,
      unconfirmedSats,
      totalSats,
      confirmedBtc: Number((confirmedSats / 1e8).toFixed(8)),
      unconfirmedBtc: Number((unconfirmedSats / 1e8).toFixed(8)),
      totalBtc: Number((totalSats / 1e8).toFixed(8)),
      utxoCount,
      txCount,
      totalReceivedBtc: Number(((fundedChain + fundedMempool) / 1e8).toFixed(8)),
      totalSpentBtc: Number(((spentChain + spentMempool) / 1e8).toFixed(8)),
      explorerUrl: `https://mempool.space/address/${validation.normalized}`,
      source: 'mempool_space_live',
      fetchedAtUtc: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
