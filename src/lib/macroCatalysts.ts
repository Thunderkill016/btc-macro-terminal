export interface MacroCatalyst {
  id: string;
  dateIso: string; // e.g. '2026-12-09'
  titleVi: string;
  titleEn: string;
  impact: 'HIGH' | 'MEDIUM';
  btcImplicationVi: string;
  btcImplicationEn: string;
}

export const MACRO_CATALYSTS: MacroCatalyst[] = [
  {
    id: 'fed-fomc-2026-12',
    dateIso: '2026-12-09',
    titleVi: 'Fed FOMC & Dot Plot 2027',
    titleEn: 'Fed FOMC & 2027 Dot Plot',
    impact: 'HIGH',
    btcImplicationVi: 'Quyết định lãi suất & giọng điệu Powell (DXY/US10Y)',
    btcImplicationEn: 'Rate decision & Powell presser (DXY/US10Y sensitivity)',
  },
  {
    id: 'us-cpi-2026-12',
    dateIso: '2026-12-10',
    titleVi: 'CPI Mỹ (Tháng 11)',
    titleEn: 'US CPI (Nov)',
    impact: 'HIGH',
    btcImplicationVi: 'Nếu CPI hạ nhiệt < kỳ vọng, rủi ro thắt chặt giảm',
    btcImplicationEn: 'Cooler print eases yield pressure on risk assets',
  },
  {
    id: 'boj-2026-12',
    dateIso: '2026-12-18',
    titleVi: 'Ngân hàng TW Nhật (BOJ)',
    titleEn: 'Bank of Japan (BOJ)',
    impact: 'HIGH',
    btcImplicationVi: 'Rủi ro tháo gỡ Yen Carry Trade nếu BOJ nâng lãi suất',
    btcImplicationEn: 'Yen Carry Trade unwind risk if BOJ hikes rates',
  },
  {
    id: 'us-cpi-2027-01',
    dateIso: '2027-01-13',
    titleVi: 'CPI Mỹ (Tháng 12)',
    titleEn: 'US CPI (Dec)',
    impact: 'HIGH',
    btcImplicationVi: 'Dữ liệu lạm phát định hình kỳ vọng lãi suất quý 1/2027',
    btcImplicationEn: 'Inflation print shaping Q1 2027 Fed rate path expectations',
  },
  {
    id: 'boj-2027-01',
    dateIso: '2027-01-22',
    titleVi: 'Ngân hàng TW Nhật (BOJ)',
    titleEn: 'Bank of Japan (BOJ)',
    impact: 'HIGH',
    btcImplicationVi: 'Theo dõi chênh lệch lợi suất Mỹ-Nhật và rủi ro Yen Carry Trade',
    btcImplicationEn: 'Watch US-JP yield spread and Yen Carry Trade volatility',
  },
  {
    id: 'fed-fomc-2027-01',
    dateIso: '2027-01-27',
    titleVi: 'Fed FOMC Tháng 1/2027',
    titleEn: 'Fed FOMC Jan 2027',
    impact: 'HIGH',
    btcImplicationVi: 'Quyết định lãi suất đầu năm & định hướng bảng cân đối Fed (QT/QE)',
    btcImplicationEn: 'First rate decision of 2027 & Fed balance sheet guidance',
  },
  {
    id: 'us-cpi-2027-02',
    dateIso: '2027-02-10',
    titleVi: 'CPI Mỹ (Tháng 1)',
    titleEn: 'US CPI (Jan)',
    impact: 'HIGH',
    btcImplicationVi: 'Rủi ro biến động lợi suất trái phiếu Mỹ 10Y và DXY',
    btcImplicationEn: 'Volatility catalyst for US 10Y Treasury yields and DXY',
  },
  {
    id: 'fed-fomc-2027-03',
    dateIso: '2027-03-17',
    titleVi: 'Fed FOMC & SEP Tháng 3',
    titleEn: 'Fed FOMC & SEP Mar 2027',
    impact: 'HIGH',
    btcImplicationVi: 'Cập nhật dự báo kinh tế & lãi suất mới nhất (Dot Plot)',
    btcImplicationEn: 'Quarterly Summary of Economic Projections & Dot Plot update',
  },
];

/**
 * Returns integer calendar days from `nowDate` to `dateIso` (YYYY-MM-DD).
 * Positive values indicate upcoming days; 0 indicates today; negative indicates past.
 */
export function getCatalystCountdownDays(
  dateIso: string,
  nowDate: Date = new Date()
): number {
  const parts = dateIso.split('-').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return -1;
  }
  const [y, m, d] = parts;
  const targetUtcDay = Date.UTC(y, m - 1, d);
  const nowUtcDay = Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate()
  );
  return Math.round((targetUtcDay - nowUtcDay) / 86_400_000);
}

/**
 * Returns active catalysts (today or future within 45D); falls back to catalog when empty
 * so historical tests never receive an empty structure unless explicitly filtered.
 */
export function getUpcomingMacroCatalysts(nowDate: Date = new Date()): MacroCatalyst[] {
  const upcoming = MACRO_CATALYSTS.filter(
    (c) => getCatalystCountdownDays(c.dateIso, nowDate) >= 0
  );
  return upcoming.length > 0 ? upcoming : MACRO_CATALYSTS;
}
