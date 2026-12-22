import audit from '../../data/marketAudit.json';
import { SectionCard } from '../../shared/ui/InstitutionalPrimitives';

export function ForecastAudit({ isVi }: { isVi: boolean }) {
  const results = audit.results.filter(Boolean);
  const inconclusive = results.length === 2 && results.every(r => r.low <= 0 && r.high >= 0);
  return (
    <SectionCard
      title={isVi ? 'Dự báo hướng giá · Kiểm định ngoài mẫu' : 'Directional forecasts · Out-of-sample audit'}
      subtitle={isVi
        ? 'Xác suất giá đóng cửa tăng sau 30 hoặc 90 ngày. Hồi quy logistic dùng AHR999, khoảng cách MA 200 tuần, Mayer và RSI tuần.'
        : 'Probability of a higher close in 30 or 90 days. Logistic regression on AHR999, 200-week MA distance, Mayer and weekly RSI.'}
    >
      <div className="space-y-3 text-xs leading-relaxed text-[var(--text-secondary)]" data-testid="market-audit">
        <p>{isVi
          ? 'Brier thấp hơn nghĩa là sai số xác suất tổng thể thấp hơn trên cùng các tập kiểm tra. Điểm này gộp hiệu chuẩn, khả năng phân giải và bất định, nên không tự chứng minh hiệu chuẩn tốt hơn. BSS so với tần suất tăng trong tập huấn luyện.'
          : 'Lower Brier means lower overall probability error on identical folds. It combines reliability, resolution and uncertainty and cannot establish better calibration alone. BSS is relative to the training up-rate.'}</p>
        {inconclusive && <p>{isVi ? 'Cả hai khoảng 95% chứa 0. Chưa xác nhận lợi thế.' : 'Both 95% intervals include zero. No demonstrated edge.'}</p>}
        {results.length < 2 && <p>{isVi ? 'Thiếu dữ liệu kiểm định.' : 'Insufficient evaluation data.'}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {results.map(row => (
            <div key={row.days} className="rounded-lg border border-[var(--border-card)] p-3 tabular-nums">
              <div className="font-semibold text-[var(--text-primary)]">
                {row.days}D · BSS {row.skill.toFixed(4)} · 95% [{row.low}, {row.high}]
              </div>
              <div>{isVi ? 'Brier mô hình' : 'Model Brier'} {row.brier.toFixed(5)} · {isVi ? 'Tần suất' : 'Up-rate'} {row.climate.toFixed(5)} · 50/50 {row.walk.toFixed(5)}</div>
              <div>{row.origins.toLocaleString(isVi ? 'vi-VN' : 'en-US')} {isVi ? 'mốc chồng lấn' : 'overlapping origins'} · {row.first} → {row.last}</div>
              <div>{isVi ? 'Kết quả đến' : 'Outcomes through'} {row.through} UTC</div>
            </div>
          ))}
        </div>
        <p>{isVi
          ? 'Walk-forward trên nến ngày lưu trữ. Huấn luyện lại mỗi 30 ngày, tối thiểu 1.095 mẫu sau khi tách nhãn và cách ly thêm một kỳ dự báo. Bootstrap 500 lần theo khối bằng kỳ hạn.'
          : 'Archived daily walk-forward. Refit every 30 days using at least 1,095 rows after label purge and an extra horizon of embargo. 500 horizon-length block bootstrap draws.'}</p>
        <p>{isVi
          ? 'Chưa kiểm chứng dự báo trực tiếp hay độ bao phủ dải OU. Đây là điểm xác suất lịch sử, chưa mô phỏng phí, trượt giá hay lợi nhuận giao dịch.'
          : 'Live forecasts and OU coverage remain unverified. Historical probability scores only. Fees, slippage and trading returns are not simulated.'}</p>
      </div>
    </SectionCard>
  );
}
