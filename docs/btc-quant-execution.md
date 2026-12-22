# BTC QUANT · Kế hoạch kiểm tra và nhật ký thực thi

## 0. Mốc ban đầu

- Trước lần sửa đầu, Git chỉ có `eval/__pycache__/` chưa theo dõi. Giữ nguyên. Đối chiếu `git status --short`, `git diff --stat`, `git diff --check` và liệt kê riêng file mới trước bàn giao. Không stage.
- React/Vite trong `src/app` và `src/features`, store tại `src/store`, HTTP/WebSocket tại `src/infrastructure` và `src/services`, Worker/D1 tại `worker/src`. Dữ liệu tĩnh tại `src/data`, mô hình tại `src/domain/quant`, kiểm tra lịch sử tại `eval`, công cụ tại `scripts`. Khớp domain, route và tên sản phẩm là bằng chứng liên hệ, chưa đối chứng build ID bản triển khai.
- Baseline Python 6 test đạt. Vitest ban đầu có 5 lỗi hiệu năng/timeout dưới tải. Retest độc lập rồi chạy tuần tự. Không tải thêm phần mềm, gọi Binance, gửi cảnh báo, đổi khóa, xóa dữ liệu, ghi sổ thật hoặc triển khai.

## 1. Ma trận ưu tiên

P0 có thể thay đổi kết luận hoặc gây nhầm trạng thái tiền. P1 ảnh hưởng khả năng đọc và vận hành. Mỗi dòng chỉ hoàn tất khi đủ test, kiểm giao diện và đối chiếu diff. Xem trạng thái thực hiện cuối tài liệu.

|Trang và phụ thuộc|Bằng chứng ban đầu và tác động|Thay đổi và fixture|Điều kiện đạt|
|---|---|---|---|
|Tổng quan · ticker, macro, định giá|P0. OverviewPage ghi cố định BSS và ACI, giá có seed|Tách tuổi từng luồng và hạn chế lời khuyên. Mất WS, snapshot cũ, thiếu đánh giá|Nguồn và tuổi đọc được. Không gọi số chưa rõ mẫu là live|
|Chu kỳ · hybrid, cointime, D1|P0. Thẻ dùng ngày STH cho SOPR, matrix đếm proxy|Gắn ngày với giá trị, cohort, delayed ba trạng thái, LKG. Thử sai ngày, thiếu, tương lai, proxy, biên|Không kết luận từ đầu vào bị loại. Đếm đúng mẫu|
|Danh mục · sổ tay, ví, giao dịch|P0. Cùng màn hình có kịch bản và tiền thật|Gắn nhãn chế độ, phí và giả định theo phép tính. Thử tài khoản trống, phí, nhập giả lập|Không gửi lệnh, không ghi nhầm giao dịch|
|Xác minh · ledger, SHA, settlement|P0. Bảng ghi T+7, T+30, MTM và kiểm định cũ|Truy giá đầu/cuối, thời điểm phát hành, dải gốc, kỳ, hash. Thử thiếu giá, trễ, sai kỳ, chưa đáo hạn|Chỉ tính điểm khi đủ bằng chứng. Tách kiểm tra toàn vẹn|
|Thị trường · kline, ticker, depth, edge|P0. Ticker từng ghi đè nến cuối|Thử wick thật, duplicate, tuần biên, gap, volume, fallback, viewport, phím|Không sửa OHLC bằng ticker. Ghi venue, cutoff và trạng thái nến|
|Phái sinh · OI, funding, liquidation|P0. Cần kiểm nguồn và độ phủ từng venue|So mẫu sàn, đơn vị và thời gian. Thử thiếu venue, lỗi API, không có OI|Không diễn giải thiếu thành 0 hoặc số toàn thị trường|
|Quant · OU, ACI, ledger|P0. P50 bị gọi là mode|Tách trung vị, dải danh nghĩa, kiểm định, BSS. Fixture mẫu thiếu, không có P10/90|Không gán coverage sai mô hình hoặc kỳ|
|Nghiên cứu · macro, PIT, báo cáo|P1. Cần tách ngày quan sát và ngày công bố|Nêu vintage, giới hạn hồi cứu. Thử nguồn chậm, thiếu dữ liệu|Không ngụ ý đã biết trước lúc công bố|
|Cài đặt · local state, kết nối|P1. Điều khiển nhạy cảm|Tách tùy chọn đọc khỏi kết nối và thao tác gửi. Kiểm tra focus không kích hoạt|Không để lộ bí mật hay gọi hành động bên ngoài|
|Chung · shell, cache, API, lưu trữ|P0. Thời điểm lưu có thể mới hơn quan sát|Giữ nguồn, ngày và giá trị cùng nhau. Thử cache cũ, lỗi, dữ liệu chậm, chế độ tối/sáng|Trạng thái rõ ràng ở 390 và 1440 px, dùng được bàn phím|

## 2–7. Chu trình thực thi

1. Truy từng field từ schema nguồn qua chuẩn hóa, cache, Worker, store đến nơi diễn giải. Ghi đơn vị, ngày UTC, lúc nhận, TTL đúng phạm vi và fallback. Giữ thiếu là thiếu.
2. Với mỗi số dự báo, ghi model/vintage, biến cố, kỳ, thời gian và mẫu đủ hạn, baseline cùng fold, chi phí nếu mô phỏng giao dịch. So ngày phát hành với kết quả. Không dùng điểm lịch sử để khẳng định hiệu quả live.
3. Thứ tự UI chung gồm câu hỏi chính, số/nguồn, trạng thái, công cụ, chi tiết mở rộng. So với chức năng cũ. Kiểm tab, Enter, Space, Escape và tràn ngang, lỗi console, mất mạng.
4. Đối chiếu tài liệu gốc và giới hạn tại [nhật ký nguồn](market-data-audit.md). Phân biệt tài liệu với hành vi thực đo. Chỉ tham khảo ý tưởng kiểm thử. Trước khi dùng mã ngoài phải kiểm license và ghi phiên bản. Chưa nhập mã ngoài.
5. Theo [Claude Code](https://code.claude.com/docs/en/how-claude-code-works) và [best practices](https://code.claude.com/docs/en/best-practices), tái hiện, sửa hẹp, kiểm lại và review diff. Tách hàm thuần khi có nhiều nơi dùng hoặc cần đo độc lập. Không xóa tệp chưa rõ.
6. Chạy lần lượt Python -B unittest, Vitest một worker, tsc Worker, build vào thư mục tạm riêng, Chrome chặn mạng ngoài. Ghi lỗi, nguyên nhân đã xác minh, số liệu, giới hạn và việc tiếp theo. Không đánh dấu đạt khi chỉ đọc code.

## GitHub và ranh giới thay đổi

Đã đối chiếu bằng GitHub CLI với [main 34bfbde](https://github.com/Thunderkill016/btc-macro-terminal/commit/34bfbde21837998579c4ede8d938b991a44c3a62) và [CI chính](https://github.com/Thunderkill016/btc-macro-terminal/actions/runs/50965508932). Cùng SHA với local ban đầu. Workflow trên main có bước deploy khi push. Không đẩy lên nhánh.

[Nhánh đang review a3e79f1](https://github.com/Thunderkill016/btc-macro-terminal/compare/34bfbde...a3e79f1) đi trước 6 commit, không phải baseline local. [Tài liệu](https://github.com/Thunderkill016/btc-macro-terminal/blob/a3e79f1/docs/BTC_SPOT_REBUILD.md) và module spotSnapshot, ledgerOutcomes, researchResults có phần trùng phạm vi. Đã xem phần liên quan, không checkout hoặc áp chồng. [Staging review](https://github.com/Thunderkill016/btc-macro-terminal/actions/runs/50991375917) thất bại ở bước chạy D1 staging. Chưa kiểm dữ liệu môi trường đó.

Khi tích hợp cần so từng thay đổi ở parser Python, loại ngày cuối chưa chắc hoàn tất, min_train sau purge và embargo, logic BSS, vùng hiển thị Tổng quan, Worker và trang Quant. Nhánh review ghi 3.037/2.977 cửa sổ 30/90, local ghi 2.976/2.796. Không gộp hai kết quả. Cần kiểm chứng snapshot ETF và trạng thái cổng ngân sách từ cùng một phản hồi trước khi bật khuyến nghị. So sánh hiệu quả vốn chỉ có ý nghĩa khi cùng ngân sách, tính số dư, phí và trượt giá tương đương.

## Trạng thái từng lát cắt

|Trang|Đã xử lý trên local|Còn kiểm|
|---|---|---|
|Tổng quan|Tách giá, nhận nến, Fed, ETF. Gỡ 3 số cũ, thu gọn lịch và kịch bản, hoãn đề xuất khi thiếu giờ ETF|Đồng bộ phiên bản với Worker và SSR, rà các thẻ phụ thuộc seed. Chưa có luồng ETF kèm timestamp ở đường này|
|Chu kỳ|Tách cohort, delayed và LKG, lọc ma trận, bỏ proxy giả từ giá, gắn nhãn ước tính ETF|Kiểm trả về thật sau chuyển schema, nguồn từng lớp chỉ báo và các điểm ước tính lịch sử khác|
|Danh mục|Tách sổ tay và mô phỏng. Phí 140 vB và giả định demo. Giảm giá vốn khi bán một phần trong nhánh đối soát ví lạnh|Chưa thử tài khoản thật, nhập file, địa chỉ thật, phí rút thực tế, trùng ví và giao dịch cùng ngày|
|Xác minh|Chặn số thiếu chứng cứ, đếm ngày khớp, phân biệt hash và chất lượng dự báo, MTM và các kỳ|Thiếu độc lập về thời gian công bố, giá đóng cửa có nguồn, P10/90 nguyên bản và baseline. Chưa kiểm neo Bitcoin thật|
|Thị trường|Ngày/tuần, độ trễ, giữ nguyên wick, thanh công cụ và kiểm định logistic. Marker mua theo tuần chứa giao dịch, bỏ nhãn mua cho lệnh bán|Chưa đối chiếu Binance. Không kết luận nguyên nhân của từng ảnh live. Chưa kéo bằng chuột đồng thời nhận nến thật|
|Phái sinh|Funding trung bình sàn đủ điều kiện, thiếu Put/Call hiển thị trống, công bố lúc nhận và giới hạn OI|Chưa xác nhận từng snapshot venue và mọi nhánh fallback IV, OI, thanh lý|
|Quant|Đổi P50, dải danh nghĩa OU, tách mô hình lịch sử và live|Không đủ dữ liệu hậu kiểm OU, chưa chứng minh hiệu chuẩn|
|Nghiên cứu|Ghi rõ mô phỏng 24 quý trong mã, lãi suất 1% mỗi quý, thêm điều hướng phím|Chưa tái lập tất cả phép thống kê và vintage vĩ mô|
|Cài đặt|Liên kết tới từng nhóm, thay số quota viết cứng bằng trạng thái thiếu telemetry|Không thử kết nối tài khoản, gửi tin, ghi cấu hình hay billing|
|Chung|Menu đến mục theo heading đang hiển thị, điều hướng bàn phím, độ tương phản và chữ, clock dùng chung|Chưa chứng nhận WCAG hoặc kiểm toàn bộ trình duyệt, tài khoản, chế độ ngôn ngữ|

## Cách chạy preview

Sau build vào thư mục mới theo [nhật ký](market-data-audit.md), chạy `node scripts/preview-offline.cjs <thư-mục-build>`. Chỉ dùng loopback [127.0.0.1:4173](http://127.0.0.1:4173/market), không proxy API, CSP chặn kết nối ngoài. Dữ liệu fixture phục vụ kiểm thử Chrome riêng, không ghi vào bản preview.

## Nhật ký kiểm tra

- Python unittest 13/13. Vitest ban đầu có timeout khi tải cao. Benchmark 3Y vượt 15 ms trong một lượt, chạy riêng còn 9,919 ms. Giữ nguyên ngưỡng. Đã cập nhật test chính sách delayed và dải 30D khi đo ngày thứ 7. Regression marker tuần ở chuỗi cũ tái hiện được, đã sửa phép ghép marker vào nến đang chứa sự kiện. Lượt đầy đủ tiếp theo đạt 340/340 trên 56 tệp, 83,15 giây.
- TypeScript strict cho worker và frontend-worker đạt. Build frontend thành công. Bộ lọc Geo-Block Guard không phát hiện lời gọi vi phạm trong src. Chưa chạy workflow GitHub, D1 staging hoặc môi trường production.
- Chrome headless, desktop 1440×950 và mobile 390×844. Chặn HTTP ngoài, WebSocket và service worker, dùng fixture On-chain và Verify. Không tràn ngang cấp trang. Mở mục lục và Esc trả focus trên 9 trang. Market kiểm tra thêm phím và trạng thái aria. Đã kiểm fixture proxy 21/12, STH delayed 15/12, không trộn ngày 14/12. Verify có T+7 đúng ngày, T+30 lệch một ngày, T+90 đang chờ, không hiện tỷ lệ cũ. Portfolio đổi demo bằng Space. Research đổi tab bằng mũi tên phải. Quant hiện Trung vị P50. Không gửi alert hay kích hoạt tiền thật.
- Đã sửa chồng nút điều hướng, giảm mốc chu kỳ mặc định trên mobile và tách tiêu đề khỏi nhóm nút. Ảnh kiểm tra được lưu bên ngoài Git. Preview sử dụng bản build tĩnh và CSP. Lỗi nguồn mạng trong preview là hành vi cố ý.

### Đối chiếu công cụ biểu đồ

|Điều khiển trước|Vị trí sau sửa|Kiểm tra|
|---|---|---|
|1D, 1W|Thanh chính, ghi mốc 1W bên dưới|Enter, trạng thái chọn, nhãn thứ Hai UTC|
|90D, 1Y, 4Y, ALL|Thanh chính|Đổi đủ bốn khoảng|
|Log, tuyến tính, vùng, nến|Thanh chính|Space / Enter, focus hiển thị|
|Fullscreen|Đầu chart|Mở và Esc|
|Chu kỳ, mốc lịch sử|Công cụ|Cycle 4, Modern, Bear Floor, bật/tắt mốc|
|Các đường ước tính, dải OU|Công cụ|6 checkbox đổi và trả lại, chưa có dữ liệu live cho OU|
|MVRV, Puell, Mayer, RSI|Công cụ trong Chuyên sâu|Đổi từng loại và tắt|
|Thông tin và nguồn|Cách đọc và mục nguồn|Enter và mở chi tiết|
|PNG và CSV|Công cụ|Kiểm tra tạo URL tải đúng loại, không ghi file người dùng|
|Cảnh báo, AI, refresh ngoài|Vẫn có điều khiển|Không gửi hoặc gọi dịch vụ thật|
|Kéo, zoom, thêm nến|Canvas|Unit test giữ viewport đã kéo. Chưa E2E đồng thời append và giữ chuột|

### Bản preview cuối

Sau lượt đầy đủ 340 test, điều chỉnh bố cục tiêu đề nhỏ và mô tả giá vốn. Chạy lại 25/25 test liên quan trên 5 file gồm contracts. Build cuối đạt, JS entry gzip 138.263 byte dưới giới hạn 140.000 byte của CI. Kiểm tra lại 9/9 route trả HTTP 200 với CSP offline và render trên Chrome ở 1440 và 390 px, thêm Market 320 px. Đã kiểm mở mục lục, Esc, trả focus, nút header không chồng và không tràn chiều ngang cấp trang. Kiểm mẫu đã mở ở bước trước, không chạy toàn bộ kịch bản tài khoản, chế độ tối của app, thiết bị vật lý hoặc mọi trạng thái mạng. Không coi đó là chứng nhận hoàn tất toàn site.

## Đối chiếu nhánh GitHub ngày 22/12/2026

Mốc local `main` tại `34bfbde`. Trước lượt này đã có 44 file tracked thay đổi (+1.182/−2.474), 24 file mới và thư mục cache Python. So sánh [sáu commit](https://github.com/Thunderkill016/btc-macro-terminal/compare/34bfbde...a3e79f1) với mã đang sửa, giữ nguyên nhánh, index, dữ liệu và báo cáo JSON. Không áp dụng cả nhánh.

| Commit | Phạm vi | Quyết định và bằng chứng |
|---|---|---|
| `67eced1b9` | Nến ngày, kiểm tra OHLCV, provenance | Bản local đã tách 1D và kiểm ngày liên tiếp. Bổ sung kiểm tra toàn bộ từng dòng, kể cả lỗi ở đầu/cuối. Ghi tên chuỗi, hash nguồn và mã đánh giá khi sinh báo cáo lần tới. |
| `60f2d9417` | Báo cáo và dải theo biến động | Bỏ gán độ phủ EWMA cho kịch bản dùng hệ số cố định. Giữ modelId cũ để tương thích, đặt isBacktested=false. Ẩn bảng số cũ trên /methodology. Không thay kết quả local do khác tập ngày và cách chia mẫu. |
| `794894285` | Tổng quan, phân bổ, ledger, DCA | Lấy quy tắc giảm ngay, tăng có điều kiện, phân biệt tuổi ETF và lưu P10/P90. Giữ UI, ngân sách và kiểm tra ngày phát hành hiện có. Chưa đưa vào so sánh DCA ghép theo vốn, store snapshot hoặc luồng chọn ngân sách mới. |
| `9b76cee0d` | Tài liệu, kiểm nguồn, trình duyệt | Chuyển cách kiểm tra báo cáo sang `python -B eval/market_audit.py --check`. Tái tính và so sánh cả hash, cấu hình, kỳ, kết quả mà không ghi file. Không chạy script kiểm UI của nhánh trên giao diện khác. |
| `ec27b0363` | Kiểm D1 với hai bảng cách ly | Dùng fixture SQL trong RAM với schema dự án, hai service thật, khóa truy vấn chỉ đọc, ghi trùng ngày, nối bản ghi cũ/mới và liên kết gate. Không lấy mã tạo hoặc dọn bảng từ xa. |
| `a3e79f193` | Tách cấu hình staging, thử D1 tạm | Đối chiếu log đã lọc và lớp kiểm tra đầu vào. Không lấy workflow tự cài Miniflare hoặc có quyền tạo cơ sở dữ liệu. |

### D1 và giới hạn bằng chứng

- [Job cũ](https://github.com/Thunderkill016/btc-macro-terminal/actions/runs/50989274159/job/157415684411) dừng ở assertion yêu cầu thông tin Cloudflare. Phép kiểm gộp token và định dạng account nên chưa phân biệt được nguyên nhân cụ thể.
- [Job sau](https://github.com/Thunderkill016/btc-macro-terminal/actions/runs/50991375917/job/157422502373) qua build và fixture D1 local. Bước staging thiếu cả `CF_D1_STAGING_TOKEN` lẫn `CF_D1_STAGING_ACCOUNT_ID`. Đây chỉ là tên biến. [Mã kiểm tra](https://github.com/Thunderkill016/btc-macro-terminal/blob/a3e79f1/scripts/check-d1.mjs) dừng trước yêu cầu API đầu tiên. Không có bằng chứng về lỗi câu SQL, quyền Cloudflare, hay sự tồn tại của DB staging.
- Nếu sau này được phép chạy staging, cần xác minh phạm vi hai biến dành riêng staging, binding và cách ly DB trước. Workflow nhánh đặt `CREATE_STAGING=true`. Không dùng cấu hình production để thay thế. SQLite của Node không tái hiện quyền, giới hạn hay nhất quán của D1 từ xa.

### Kết quả đối chiếu cục bộ

- Trước sửa, cùng trạng thái làm Worker bỏ qua thay đổi 0,80× xuống 0,58×. Sau sửa, giảm ngay và không ghi trùng. Tăng cần dữ liệu ETF và đủ 6 giờ theo chính sách cũ. Khi thiếu ngày, ngày sai, tương lai hay quá 72 giờ, luồng Worker loại số ETF khỏi đầu vào hiện tại. Nguồn ngày chỉ chính xác tới ngày UTC, không phải giờ nhận hay giờ công bố.
- Sổ mới lưu thêm P10/P90 ở mỗi kỳ 30 và 90 ngày trong chính JSON được băm. Không suy ngược từ P15/P85, không sửa lịch sử. Đã kiểm đọc bản ghi cũ và tính lại hash theo phía trình duyệt. Chưa có chuỗi kết quả thật đủ điều kiện để báo độ phủ, độ rộng hay interval score với baseline. Kiểm tra hash không chứng minh thời gian công bố độc lập.
- Python đạt 14 test. Lệnh `--check` khớp bản local, bỏ ngày cuối chưa xác nhận hoàn tất. Qua 07/11/2026 UTC, 30D có 2.976 mốc chồng lấn, BSS −0,0159 so với tần suất trong tập huấn luyện. 90D có 2.796 mốc, BSS −0,0354. Cả hai khoảng 95% chứa 0. Đây là kiểm định lịch sử hướng giá, tách khỏi điểm live của ledger. Không cập nhật các JSON nghiên cứu cũ.
- Vitest cuối đạt 352/352 trên 58 file, TypeScript hai Worker và build thành công. JS chính gzip 138.458 byte. Chrome offline ở 1440 và 390 px đã kiểm tra chart /market, focus và chọn ngày bằng Enter trên /verify với dữ liệu giả lập cũ và mới. Chưa kiểm trên thiết bị vật lý hay D1 từ xa.
