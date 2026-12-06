import type { DataHealthResponse } from '../../infrastructure/api/institutionalQuantClient';
import type { SignalTone } from '../../shared/ui/InstitutionalPrimitives';

export interface CrossExchangeBadgeEvaluation {
  valueText: string;
  tone: SignalTone;
  badgeText: string;
  validCount: number;
}

/**
 * Evaluates cross-exchange price spread and only reports "Synced" when at least
 * two independent spot/index venues return valid quotes (> $1,000).
 */
export function evaluateCrossExchangeStatus(
  crossEx: DataHealthResponse['cross_exchange_consistency'] | null | undefined,
  isVi: boolean
): CrossExchangeBadgeEvaluation {
  const candidates = [
    crossEx?.coinbase_spot_usd,
    crossEx?.okx_spot_usd,
    crossEx?.deribit_index_usd,
    crossEx?.kraken_spot_usd,
  ];
  const validCount = candidates.filter(
    (px): px is number => typeof px === 'number' && Number.isFinite(px) && px > 1000
  ).length;

  const spreadPct = crossEx?.spread_pct;
  if (validCount < 2 || spreadPct == null || !Number.isFinite(spreadPct)) {
    return {
      valueText: '—',
      tone: 'neutral',
      badgeText: isVi ? 'Đang chờ dữ liệu' : 'Awaiting Data',
      validCount,
    };
  }

  const formatted = `${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(3)}%`;
  if (Math.abs(spreadPct) > 0.5) {
    return {
      valueText: formatted,
      tone: 'warning',
      badgeText: isVi ? 'Lệch cao' : 'Wide spread',
      validCount,
    };
  }

  return {
    valueText: formatted,
    tone: 'positive',
    badgeText: isVi ? 'Đồng bộ tốt' : 'Synced',
    validCount,
  };
}
