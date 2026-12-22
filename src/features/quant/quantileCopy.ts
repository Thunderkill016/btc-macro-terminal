export function quantileCopy(vi: boolean) {
  return vi ? {
    median: 'Trung vị (P50)',
    badge: 'Phân vị 50',
    definition: 'Theo mô hình, một nửa xác suất nằm mỗi phía của P50. Trung vị có thể khác giá trị trung bình và mốt (đỉnh mật độ).',
    interval: 'P10–P90 là khoảng dự báo trung tâm 80% danh nghĩa của mô hình cho giá sau 90 ngày. Độ phủ thực nghiệm là tỷ lệ kết quả đáo hạn nằm trong các khoảng đã phát hành.',
    evidence: 'Chưa kiểm chứng độ phủ, độ rộng trung bình và điểm khoảng OU 90 ngày trên dữ liệu live. Sổ D1 lưu P5, P15, P50, P85, P95. P10 và P90 trong bản xuất v2 là nội suy. Chưa có cặp dự báo gốc và baseline cùng kỳ để chấm.',
    audit: 'Độ phủ ACI 30 ngày · lịch sử',
  } : {
    median: 'Median (P50)',
    badge: '50th percentile',
    definition: 'Under the model, half the probability lies on each side of P50. The median may differ from the mean and the mode (density peak).',
    interval: 'P10–P90 is the nominal central 80% model prediction interval for the price in 90 days. Empirical coverage measures the fraction of matured outcomes inside previously issued intervals.',
    evidence: 'Live coverage, mean width and interval score for the 90-day OU band remain unverified. D1 stores P5, P15, P50, P85 and P95. The v2 export interpolates P10 and P90. Original bands and a matched baseline are missing.',
    audit: 'Historical 30-day ACI coverage',
  };
}
