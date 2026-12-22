import { staleSthBasis } from '../../domain/quant/dataContractGuards';

export const EXPLORE21_CHART = 'https://charts.explore21.com/bitcoin-realized-price';
export const STH_REFERENCE_PATH = '/api/overview/sth-reference';

export interface SthReference {
  source: 'Explore21';
  methodVersion: 2;
  cohortDays: 155;
  date: string;
  usdPerBtc: number;
  asOfBlock: number;
  license: 'CC BY 4.0';
}

// The day is the observation date, never the HTTP receipt time or block time.
export function readSthReference(value: unknown, now: number): SthReference | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<SthReference>;
  if (row.source !== 'Explore21' || row.methodVersion !== 2 || row.cohortDays !== 155 ||
      row.license !== 'CC BY 4.0' || typeof row.asOfBlock !== 'number' ||
      !Number.isSafeInteger(row.asOfBlock) || row.asOfBlock <= 0 ||
      typeof row.usdPerBtc !== 'number' || !Number.isFinite(row.usdPerBtc) || row.usdPerBtc <= 0 ||
      typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
      !Number.isFinite(now) || Date.parse(row.date) + 86400_000 > now ||
      staleSthBasis({ sthRealizedPriceDate: row.date }, now)) return null;
  return row as SthReference;
}

export function newerSthReference(value: unknown, primaryDate: string | null | undefined, now: number) {
  const ref = readSthReference(value, now);
  return ref && (!primaryDate || ref.date > primaryDate) ? ref : null;
}
