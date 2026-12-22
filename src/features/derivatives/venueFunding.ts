import type { InstitutionalDerivativesResponse } from '../../infrastructure/api/institutionalQuantClient';

export function venueFunding(data: InstitutionalDerivativesResponse | null | undefined) {
  const values = (data?.exchanges ?? []).filter(e => e.status === 'live' && Number.isFinite(e.funding_8h_pct));
  const mean = data?.mode === 'live' && values.length
    ? values.reduce((n, e) => n + e.funding_8h_pct!, 0) / values.length : null;
  return { mean, included: values.map(e => e.exchange), total: data?.exchanges?.length ?? 0 };
}
