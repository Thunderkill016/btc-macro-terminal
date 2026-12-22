# BTC Spot · Nghiên cứu và hướng dẫn review

Ngày 22/12/2026 · Mốc đối chiếu [34bfbde](https://github.com/Thunderkill016/btc-macro-terminal/tree/34bfbde21837998579c4ede8d938b991a44c3a62) · Trạng thái **chờ review**

## Quyết định sản phẩm

Giữ mục đích theo dõi BTC Spot cho cá nhân. Người dùng kiểm tra ba điều trước khi tự quyết định ghi giao dịch.

1. Giá, định giá và dòng tiền ETF được ghi nhận lúc nào?
2. Quy tắc nào đang giới hạn phần ngân sách có thể dùng?
3. Sau chi phí, kỳ này còn bao nhiêu tiền mặt và lượng BTC mô phỏng là bao nhiêu?

Điểm chu kỳ cao mô tả mức định giá thấp theo mô hình. Điểm 88/100 không tương ứng với xác suất giá tăng 88%. Chưa có bằng chứng đủ mạnh để chuyển hệ thống sang phát tín hiệu mua bán. Giữ mức công bố `VALUATION_AND_CONTEXT_ONLY`. Mọi con số về ngân sách dưới đây là giả định kiểm thử.

## Các phát hiện có thể kiểm tra lại

| Phát hiện | Thay đổi trên nhánh | Điều cần lưu ý |
|---|---|---|
| Bộ đọc cũ tìm mọi bộ sáu giá trị trong cùng tệp nên nhận 6.357 dòng, gồm 795 nến tuần. Giá đóng cửa tuần mang ngày đầu tuần có thể đưa thông tin tương lai vào đặc trưng và làm sai kỳ hạn. | [Bộ đọc mới](../eval/walkforward.py) chỉ nhận đúng một mảng ngày, từ chối thiếu ngày, lặp ngày, đảo thứ tự, giá vô lý và khối lượng âm. | 5.562 ngày liên tiếp từ 18/08/2011 đến 08/11/2026. Dữ liệu lịch sử kết thúc trước ngày review. |
| Bản HTML, trình duyệt và dịch vụ có đường tính hệ số riêng. Các lần quan sát ngày 22/12 ghi nhận 0,80× và 0,58× ở hai thời điểm khác nhau. | [Bộ đọc bản ghi](../src/domain/quant/spotSnapshot.ts) so khớp hệ số và trạng thái giữa các trường của cùng phản hồi. Thanh giá Tổng quan dùng cùng nguồn. | Hai lần quan sát riêng không đủ kết luận có sai lệch đồng thời. Kiểm thử tạo sai lệch trong cùng một phản hồi để xác minh cách xử lý. |
| Hệ số cũ đã lưu có thể lấn át mức mới thấp hơn. Đổi hệ số mà cùng tên trạng thái từng bị bỏ qua. | [Bộ hợp nhất](../src/domain/quant/effectiveGateBuilder.ts) ưu tiên giảm rủi ro. [Quy tắc chuyển trạng thái](../worker/src/services/strategyGateLedgerService.ts) kiểm tra cả mức tiền, giữ thời gian chờ 6 giờ khi nới. | Đây là quy tắc giới hạn ngân sách, chưa được tối ưu hóa bằng lợi nhuận. |
| Công bố độ phủ từ thí nghiệm EWMA cho một hàm tạo dải giá khác. | Tách [dải đang dùng](../src/domain/quant/canonicalForwardBand.ts) và [số liệu ngoại tuyến](../src/domain/quant/researchResults.ts). Giữ mã mô hình cũ để đọc lịch sử. | Chỉ đánh giá dải đang dùng trên các dự báo được ghi trước và đã đến hạn. |
| Ảnh chụp API lúc 05:50 UTC có 40 ngày ghi sổ, 10 kết quả đủ 30 ngày. Vốn mua theo điểm là 7.040 USD, vốn mua đều là 4.000 USD. | [So sánh cùng vốn](../src/domain/quant/fundedDca.ts) dùng hệ số đã ghi, giữ cả tiền chưa dùng và cộng chi phí. | Chỉ số cũ giữ để đối chiếu giá vốn. Chênh lệch của hai danh mục có vốn khác nhau chưa chứng minh lợi thế. |

Nguồn đối chiếu trực tiếp gồm [trang đang chạy](https://btc.thunderkill016.workers.dev/), [bản ghi công khai](https://btc.thunderkill016.workers.dev/api/v1/public/snapshot) và [sổ dự báo](https://btc.thunderkill016.workers.dev/api/forecast-ledger). Các đường dẫn này thay đổi theo thời gian. Không lưu bản sao phản hồi sản xuất trong kho mã.

## Bằng chứng định lượng sau khi sửa

[Báo cáo mô hình](../model_card.json) và [nghiên cứu dải giá](../goi2_calibration.json) được tạo lại bằng [mã đánh giá 67eced1](https://github.com/Thunderkill016/btc-macro-terminal/commit/67eced1b9e82c2cfaf511df7bf00bb06adc1acc0). Mỗi lần huấn luyện chỉ dùng quá khứ, loại nhãn chồng lên thời điểm dự báo và chừa khoảng cách giữa tập học và tập đánh giá. Khoảng tin cậy được ước lượng bằng 500 lần lấy mẫu lại theo khối.

Brier Skill Score (BSS) đo mức giảm sai số dự báo xác suất so với tần suất lịch sử. Giá trị 0 là ngang mốc so sánh. Cột kỳ không chồng lấn chỉ ước lượng theo độ dài thời gian, không đảm bảo các kỳ độc lập.

| Sự kiện và mô hình | Cửa sổ | Kỳ không chồng lấn | BSS | Khoảng 95% |
|---|---:|---:|---:|---:|
| Giá tăng sau 30 ngày, 4 biến giá | 3.037 | 101 | −0,0112 | [−0,1154, +0,0839] |
| Giá tăng sau 90 ngày, 4 biến giá | 2.977 | 33 | −0,0072 | [−0,2570, +0,2076] |
| Giá thấp nhất 90 ngày giảm hơn 20% so với giá gốc, khoảng cách tới MA 200 tuần | 2.977 | 33 | +0,0730 | [−0,0480, +0,2005] |
| Giá tăng sau 90 ngày, chỉ dùng MVRV | 1.426 | 15 | −0,0160 | [−0,1275, +0,0990] |
| Giá tăng sau 90 ngày, 7 biến có dữ liệu bên ngoài | 1.426 | 15 | −0,1634 | [−0,4614, +0,1387] |

Mọi khoảng trên đều chứa 0. Hai hàng cuối có cùng mẫu ngắn hơn. Chưa có cơ sở ưu tiên mô hình phức tạp hơn. Cần xác minh thời điểm công bố và các lần sửa số liệu vĩ mô trước khi dựa vào kết quả này để ra quyết định.

Dải P10–P90 của mô hình bước đi ngẫu nhiên với biến động EWMA đạt **67,52%** ở kỳ hạn 90 ngày, thấp hơn mục tiêu 12,48 điểm phần trăm. Kết quả 80,62% cũ bị ảnh hưởng bởi lỗi đọc dữ liệu. Hiệu chỉnh thích nghi cho độ phủ 78,20% toàn mẫu nhưng chỉ 68,77% trong 365 quan sát cuối. Chưa gắn nhãn đã hiệu chuẩn cho dải giá trực tuyến.

## Dữ liệu và cách tính

- Worker tổng hợp dữ liệu và áp quy tắc giới hạn. Trình duyệt lấy bản ghi mỗi hai phút khi trang hiển thị, kiểm tra lại tuổi dữ liệu sau mỗi 15 giây và khi người dùng quay lại. Giá và thời điểm tạo phản hồi có hạn 10 phút, ETF 72 giờ. Cuối tuần dài có thể tạm ngừng mô phỏng. Thời điểm thay đổi trạng thái có thể cũ hơn giá thị trường.
- Thiếu giá hợp lệ, MVRV, ETF, sai phiên bản, hệ số bất nhất hoặc lỗi tải sẽ ẩn phần mô phỏng trên Tổng quan. Dòng tiền ETF bằng 0 là một giá trị hợp lệ. Biểu đồ 7/30 ngày dùng các điểm có trong sổ, có thể thưa ngày.
- Mô phỏng một kỳ dùng ngân sách tháng chia 30 hoặc 4,33 cho ngày hoặc tuần, làm tròn xuống tới cent. Giới hạn bằng ngân sách một kỳ. Chi phí gộp do người dùng nhập theo điểm cơ bản. Quy đổi VND dùng tỷ giá tham khảo khi có. Lịch này chỉ là quy đổi trung bình.
- Đánh giá lịch sử nạp 100 USD vào mỗi danh mục cho mỗi cặp ngày UTC liên tiếp hợp lệ. Dùng hệ số đã ghi ngày trước, giá quan sát ngày sau. Mua đều dùng 100 USD. Phương án có giới hạn được dùng thêm tiền giữ lại từ trước, tối đa bằng tiền đang có. Trừ phí 10 điểm cơ bản, tăng giá khớp giả định 5 điểm cơ bản. Định giá cuối kỳ bằng BTC nhân giá tham chiếu cộng tiền mặt. Chưa tính lãi tiền mặt, thuế, phí bán và phí rút.
- Cặp thiếu ngày, giá hay hệ số bị loại cho cả hai danh mục. Ngày trùng làm phép so sánh thất bại. Kiểm tra số kỳ bị loại khi đọc kết quả. Trong 30 mục API trả về lúc khảo sát chưa có đủ trường hệ số và P10/P90. Không điền ngược dự báo. Sổ mới lưu thêm P10/P90. Quy tắc hiện hữu dùng quan sát đầu tiên từ ngày 30 đến ngày 33 khi thiếu ngày đích. Số kết quả đến hạn và số mẫu đủ dải được đếm riêng trong [bộ chấm điểm](../src/domain/quant/ledgerOutcomes.ts).

## Phạm vi chín trang

| Trang | Phạm vi nhánh | Điều kiện kiểm tra tiếp |
|---|---|---|
| Tổng quan | Thiết kế lại trên máy tính và điện thoại, tiếng Việt và tiếng Anh, kiểm tra giá, ngân sách, phí, lịch sử và hộp thoại ghi thủ công. | So sánh trình duyệt với phản hồi cùng thời điểm trên staging. |
| Thị trường | Giữ đồ thị chi tiết và điều hướng. | Đối chiếu đơn vị USD/USDT, khung nến và mốc đóng nến theo nguồn. |
| On-chain | Giữ phân tích chu kỳ, đưa MVRV và giá vốn vào Tổng quan. | Kiểm tra ngày quan sát và độ trễ riêng của từng chỉ báo. |
| Phái sinh | Giữ trang bối cảnh rủi ro. | Kiểm thử trường hợp thiếu sàn và dữ liệu tổng hợp quá hạn. |
| Mô hình | Hiển thị số liệu sinh từ kết quả tính lại và tách dải mô phỏng. | Chỉ gắn độ phủ thực sau khi có dự báo đúng phiên bản đã đáo hạn. |
| Nghiên cứu | Giữ dữ liệu vĩ mô và tin tức hiện có. | Lưu ngày công bố, phiên bản dữ liệu và thời điểm tiếp nhận từng nguồn. |
| Xác minh | Bổ sung trường cho bản ghi mới và thống nhất cách chấm phía dịch vụ. | Chạy kiểm tra nối chuỗi với cả bản ghi cũ và mới trên D1 thử nghiệm. |
| Danh mục | Giữ sổ cá nhân, mở hộp thoại ghi từ Tổng quan. | Kiểm tra lưu, nhập, xuất và khôi phục bằng tài khoản thử riêng. |
| Cài đặt | Tái sử dụng cấu hình ngân sách và chu kỳ. | Kiểm tra chuyển ngôn ngữ và lưu qua lần mở lại trên thiết bị thực. |

## Chạy kiểm tra

Dùng Node.js 22 hoặc 24, Python 3.12 và Chromium. Kiểm thử trình duyệt bên dưới dùng dữ liệu giả lập riêng trong tiến trình kiểm thử, chặn kết nối ngoài và không cần bí mật Cloudflare.

```bash
npm ci
npx tsc --noEmit
for app in worker/src/index.ts frontend-worker/index.ts; do
  npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler --strict --skipLibCheck --lib ES2022 --types @cloudflare/workers-types "$app"
done
npm test
npm run test:contracts
python -m unittest discover -s eval -p 'test_*.py'
node scripts/research-summary.mjs --check
npm run build
npx playwright install chromium
node scripts/check-spot-overview.mjs
```

Có thể đặt biến môi trường `CHROMIUM_PATH` để dùng trình duyệt đã cài. Kiểm tra bốn chiều rộng 320, 390, 1.024, 1.400 px, đổi khoảng thời gian, chi phí, hộp thoại, mất kết nối, giá quá hạn, hệ số sai và phục hồi. Tám trang phụ chỉ kiểm tra mở đúng đường dẫn, có nội dung chính và không phát sinh ngoại lệ JavaScript khi mở.

Để tái lập nghiên cứu trên bản sao làm việc, chạy các lệnh sau. Bước này ghi lại hai tệp JSON và bản tóm tắt TypeScript. Thời điểm chạy và mã commit có thể thay đổi. Đối chiếu kết quả thống kê và mã băm dữ liệu.

```bash
python eval/walkforward.py --out model_card.json --bootstrap 500
python -m eval.goi2_calibration --out goi2_calibration.json
node scripts/research-summary.mjs
node scripts/research-summary.mjs --check
```

## Điều kiện phát hành

1. **Đạt kiểm tra cục bộ.** 311 ca Vitest, trong đó có bộ hợp đồng được chạy lại riêng, 12 ca Python, kiểm tra kiểu cho ba điểm vào, bản build và kiểm tra Chromium. Đã thử thêm phản hồi API công khai được phát lại với đồng hồ cố định. Đây chưa phải lần chạy Worker trên hạ tầng thật.
2. **Chờ môi trường thử riêng.** Dùng D1 và cấu hình tách khỏi sản xuất, tắt gửi thông báo thật. Chạy lại lịch hai lần cùng ngày, xác nhận chỉ có một bản ghi mới, kiểm tra nối chuỗi, so khớp hệ số giữa API, HTML, trình duyệt và nội dung Telegram thử. Mô phỏng nguồn quá hạn, giới hạn giảm ngay và tăng sau thời gian chờ. Nếu bất kỳ bước nào sai, dừng phát hành. Khi cần quay lại, phục hồi phiên bản hai Worker đã xác minh, giữ nguyên sổ đã ghi và kiểm tra đọc ngược các trường tùy chọn.
3. **Chưa đạt điều kiện công bố lợi thế.** Chốt trước mô hình, kỳ hạn, mốc so sánh và chi phí. Chỉ xem xét nâng mức công bố khi có mẫu tương lai độc lập, cận dưới khoảng 95% của BSS lớn hơn 0 sau kiểm soát nhiều thử nghiệm, độ phủ ổn định qua nhiều giai đoạn và phép so sánh cùng vốn sau chi phí đứng vững. Điểm dự báo tốt tự nó chưa chứng minh lợi nhuận đầu tư.

## Tài liệu đối chiếu

- [Forecasting: Principles and Practice, đánh giá cuốn chiếu](https://otexts.com/fpptr/tscv.html) và [Freqtrade, kiểm tra việc dùng dữ liệu tương lai](https://docs.freqtrade.io/en/2026.3/lookahead-analysis/) hướng dẫn tách dữ liệu theo thời gian.
- [scikit-learn, hiệu chuẩn xác suất](https://scikit-learn.org/stable/modules/calibration) và [Bailey và cộng sự, nguy cơ khớp quá mức trong kiểm thử lịch sử](https://papers.ssrn.com/sol3/Papers.cfm?abstract_id=2326253) là cơ sở đọc điểm số cùng độ bất định và số mô hình đã thử.
- [FRED và ALFRED, dữ liệu tại từng thời điểm](https://fred.stlouisfed.org/docs/api/fred/realtime_period.html) hướng dẫn xác minh phiên bản của chuỗi vĩ mô.
- [Investor.gov, nguyên tắc mua đều](https://www.investor.gov/introduction-investing/investing-basics/glossary/dollar-cost-averaging) là mốc định nghĩa phương án đối chứng. Chi phí trong repo là giả định.
- [Cloudflare Workers, sự kiện theo lịch](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/) phục vụ kiểm tra ghi sổ trong môi trường thử.
