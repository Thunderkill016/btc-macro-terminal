# Chu kỳ Bitcoin trên Tổng quan

Kiểm tra ngày 22/12/2026. Phạm vi gồm giao diện Tổng quan, quy tắc đọc giá và đánh giá ngoại tuyến. Không thay trọng số điểm, điều kiện giao dịch, hạn mức hay dữ liệu lịch sử.

## Ba câu hỏi khác nhau

1. **Định giá chu kỳ** dùng điểm 6 trụ hiện có. Nếu mô hình trên máy chưa sẵn sàng, giao diện dùng bản Edge có thời gian và nguồn. Nhãn theo `score_calibration_note` của [bản công khai](https://btc.thunderkill016.workers.dev/api/v1/public/snapshot). Bốn vùng là 0–39, 40–59, 60–79, 80–100. Thang màu có độ dài tương ứng. Nhãn chỉ mô tả điểm.
2. **Tín hiệu đảo chiều** dựa trên hai lần đóng cửa UTC gần nhất so với trung bình cộng 200 giá đóng cửa tương ứng. Vượt lại khi ngày trước đóng ở hoặc dưới trung bình và ngày sau đóng trên trung bình. Phân biệt vượt lại, ở trên, mất mốc và ở dưới. Cần 201 ngày liên tục cùng nguồn, ngày cuối là hôm qua UTC, có thời điểm nhận sau đóng cửa. Nến đang hình thành, chuỗi đứt, chỉ có kho cũ hoặc thiếu giá sẽ không xác nhận. Chỉ báo giá không đo trực tiếp lực bán.
3. **Độ tin cậy dữ liệu** công bố số luồng đạt các điều kiện sẵn có trên Tổng quan gồm giá, nến ngày, Fed, ETF, STH và OI. Xem `src/shared/ui/SourceSummary.tsx`. Đây là số kiểm tra đạt, không đo xác suất mô hình đúng hay độ mới của cả 6 trụ định giá. Một luồng nến có thể vừa cập nhật nhưng chưa đủ 201 phiên.

Khi có chuỗi nến đủ điều kiện, định giá có thêm khoảng cách so với DCA 200 ngày, tức trung bình nhân 200 giá đóng cửa mà biểu đồ dự án dùng. Đây là một đầu vào của mô hình định giá. Phép đo riêng cho đầu vào này không khái quát được cho cả mô hình.

## Bằng chứng còn thiếu cho điểm 6 trụ

Công thức trong `src/domain/quant/sharedCoreMath.ts` và `src/domain/quant/engines/scaleOutAndDesk.ts` dùng AHR999 25%, các mốc giá vốn 20%, AVIV và MVRV 15%, thợ đào 15%, thời gian từ đỉnh 15%, tâm lý và M2 10%. Một số biến được dùng lặp lại. Phiên bản Edge ước lượng các chỉ báo thợ đào và có đỉnh dự phòng cố định. Phiên bản trên máy có thể suy ra đỉnh từ lịch sử. Không dùng đỉnh xác định về sau để gán ngược điểm quá khứ.

[API bằng chứng công khai](https://btc.thunderkill016.workers.dev/api/v1/verify/proof) trả 30 mục từ 23/11 đến 22/12/2026 trong lần đọc, không mục nào có thời điểm tạo bản ghi riêng. Chưa đủ một cặp cách 30 ngày. Số cặp đủ điều kiện sơ bộ cho cả bốn kỳ đều bằng 0. Phản hồi này không xác định tổng số dòng D1. Cần lưu đúng phiên bản điểm, thời điểm ghi và phát hành, giá và nguồn hai đầu, các đầu vào khả dụng khi tính điểm, rồi xác minh tính toàn vẹn từng bản. Không lấy điểm tính lại bằng dữ liệu mới thay cho bản đã phát hành. Chưa có cơ sở gắn phần trăm chính xác cho mức 88/100.

## Kiểm định lịch sử

- Dùng 3.233 ngày trong `src/data/historicalMultiCycleCandles.ts` từ 01/01/2018 đến 07/11/2026. Theo ghi chú trong kho, đây là giai đoạn Binance. Không ghép với Bitstamp hoặc năm chuyển tiếp 2017. Loại 08/11 vì chưa có bằng chứng đóng nến. Không gọi sàn. Chưa xác minh độc lập từng nến hay bản công bố ban đầu.
- Cần đủ 200 tuần Thứ Hai–Chủ Nhật đã đóng để đối chiếu MA200 tuần. Ngày quan sát đầu tiên 31/10/2021. Đích là giá đóng cửa cao hơn sau đúng H ngày. Các kết quả tỷ lệ tăng và lợi suất dùng tất cả ngày đã đáo hạn. Giảm sâu nhất đo từ đỉnh trước đó đến đáy tiếp theo trên chuỗi giá đóng cửa trong từng kỳ.
- Dựa trên [kiểm định theo thời gian của Hyndman và Athanasopoulos](https://otexts.com/fpp3/tscv.html) và [khoảng cách giữa tập học và kiểm tra](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit.html). Với mỗi ngày t, chỉ dùng nhãn của ngày i nếu i + H < t. Sau 365 nhãn chung, dự báo tỷ lệ tăng từ tần suất tích lũy trong cùng trạng thái. Chưa có nhãn cùng trạng thái thì dùng tần suất chung. Không tối ưu lại quy tắc theo kết quả.
- Đối chứng cùng ngày gồm tần suất tăng chung, vị trí trên hoặc dưới MA200 tuần và MVRV dưới 1 so với phần còn lại. MVRV chỉ chạy trong báo cáo nội bộ, theo bản Coin Metrics đã dịch một ngày ở kho `historicalExogenousPit.ts`. Dữ liệu này có thể được giữ lại tối đa 5 ngày theo mã chuẩn bị nguồn. [Định nghĩa MVRV](https://docs.glassnode.com/guides-and-tutorials/metric-guides/mvrv/mvrv-ratio) giải thích mốc giá vốn. Mốc này không xác nhận đáy.
- BSS = 1 − Brier của phương pháp / Brier của tần suất chung. Giá trị âm cho biết sai số xác suất cao hơn mốc so sánh. [Tài liệu scikit-learn](https://scikit-learn.org/stable/modules/calibration.html) giải thích Brier còn phản ánh khả năng phân biệt và tính bất định. Không suy ra hiệu chuẩn từ riêng BSS.
- Tham khảo [nghiên cứu về kiểm định BTC và chi phí giao dịch](https://arxiv.org/abs/2606.00060). Đối chiếu mua một lần tại giá mở cửa kế tiếp với chia đều vốn mua mỗi ngày từ t+1 đến t+H. Bán cùng giá đóng cửa cuối kỳ. Chi phí giả định 0,1% mỗi lượt mua và bán, bỏ qua trượt giá, thuế, lãi tiền chờ. Đây là mô phỏng các sự kiện riêng lẻ. Không cộng dồn các giao dịch chồng lấn.

| H | Sau vượt MA200 | Kỳ không chồng lấn | Tăng mọi ngày | Số dự báo ngoài mẫu | BSS MA200 ngày | BSS DCA 200 ngày | BSS MA200 tuần | BSS MVRV nội bộ |
|---|---|---|---|---|---|---|---|---|
| 30 | 9/19 | 11 | 947/1.804 | 1.409 | −0,0764 | −0,0697 | +0,0153 | −0,0374 |
| 90 | 13/18 | 7 | 909/1.744 | 1.289 | −0,1097 | −0,0975 | −0,0676 | −0,0765 |
| 180 | 13/18 | 6 | 992/1.654 | 1.109 | −0,1364 | −0,1255 | −0,3187 | −0,2714 |
| 365 | 8/18 | 4 | 892/1.469 | 739 | −0,4311 | −0,4258 | −0,2959 | −0,2189 |

Tỷ lệ sau vượt là thống kê của một tập con. BSS đo dự báo hàng ngày trên cả bốn trạng thái MA200 sau thời gian tích lũy nhãn. Hai số trả lời hai câu hỏi khác nhau. Các cửa sổ chồng lấn mạnh. Số kỳ tách biệt đếm theo thứ tự từ sớm nhất, không chứng minh độc lập thống kê. Chưa có bằng chứng để biến tín hiệu thành lệnh hay áp dụng một xác suất lịch sử cho ngày hiện tại.

## Tái lập

- `node scripts/check-cycle.mjs` kiểm tra bản tổng hợp hiển thị, không ghi tệp. Thêm `--proof` để đọc bằng chứng công khai, không gửi khóa. Chỉ dùng `--write` khi chủ đích cập nhật bản tổng hợp. Bản lưu chứa dấu kiểm tra đầu vào, kỳ, mốc dữ liệu, số mẫu, lợi suất, giảm sâu và mô phỏng chi phí.
- `npm test -- src/tests/cycleSignals.test.ts` kiểm tra biên, tính nhân quả và điều kiện ghép sổ. `npm run build` rồi `node scripts/check-overview.mjs` kiểm thử giao diện. Preview bằng `node scripts/preview-overview.mjs`.
