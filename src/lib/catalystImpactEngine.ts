import type { CatalystQuantAxes, RealNewsItem } from '../infrastructure/api/realDataService';

type Bias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export function computeClientCatalystAxes(item: RealNewsItem): CatalystQuantAxes {
  if (item.quantAxes) return item.quantAxes;

  const dir: Bias =
    item.sentiment === 'BULLISH' ? 'BULLISH' : item.sentiment === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
  const opp: Bias = dir === 'BULLISH' ? 'BEARISH' : dir === 'BEARISH' ? 'BULLISH' : 'NEUTRAL';

  switch (item.category) {
    case 'FED_MACRO':
      return {
        macroLiquidity: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Hỗ trợ thanh khoản USD và kỳ vọng hạ nhiệt lãi suất thực.'
              : dir === 'BEARISH'
              ? 'Áp lực thắt chặt thanh khoản USD và lợi suất US 10Y.'
              : 'Theo dõi tác động gián tiếp lên DXY, US 10Y và Fed Net Liquidity.',
        },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Khẩu vị rủi ro tích cực hỗ trợ dòng tiền Spot ETF.'
              : dir === 'BEARISH'
              ? 'Rủi ro tổ chức giảm phân bổ rủi ro ngắn hạn.'
              : 'Chờ xác nhận phản ứng của phiên Mỹ.',
        },
        derivativesLeverage: {
          bias: item.impactLevel === 'HIGH' ? 'NEUTRAL' : dir,
          noteVi:
            item.impactLevel === 'HIGH'
              ? 'Biến động hai chiều dễ xảy ra quanh tin vĩ mô quan trọng.'
              : 'Đối chiếu Funding 8h và DVOL.',
        },
        onchainSupply: {
          bias: 'NEUTRAL',
          noteVi: 'Tác động chậm hơn tới ví dài hạn (LTH).',
        },
        transmissionSummaryVi:
          'Chính sách tiền tệ & thanh khoản USD → lợi suất Mỹ → khẩu vị rủi ro ETF và phái sinh BTC.',
      };
    case 'ETF_INSTITUTIONAL':
      return {
        macroLiquidity: {
          bias: 'NEUTRAL',
          noteVi: 'Phản ánh nhu cầu phân bổ tài sản thay thế USD từ tổ chức.',
        },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Lực mua giao ngay hấp thụ nguồn cung phát hành hàng ngày (~450 BTC/ngày).'
              : dir === 'BEARISH'
              ? 'Áp lực rút ròng ETF tạo cung thực trên thị trường giao ngay.'
              : 'Theo dõi số liệu dòng tiền ETF ròng cuối phiên Mỹ.',
        },
        derivativesLeverage: {
          bias: dir,
          noteVi: 'Dòng tiền Spot bền vững giảm rủi ro phình to đòn bẩy quá mức.',
        },
        onchainSupply: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Hỗ trợ xu hướng rút BTC về lưu ký lạnh của tổ chức.'
              : 'Cần theo dõi lưu chuyển BTC qua ví ETF.',
        },
        transmissionSummaryVi:
          'Dòng vốn ETF tác động trực tiếp nhất tới cân bằng cung–cầu giao ngay (Spot) của Bitcoin.',
      };
    case 'REGULATION_SEC':
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Ảnh hưởng kênh tiếp cận vốn hơn là lãi suất.' },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Mở rộng hành lang pháp lý cho ngân hàng và quỹ lớn.'
              : dir === 'BEARISH'
              ? 'Bất định pháp lý làm tăng tâm lý chờ đợi của tổ chức.'
              : 'Chờ văn bản hướng dẫn tiếp theo.',
        },
        derivativesLeverage: {
          bias: item.impactLevel === 'HIGH' ? opp : 'NEUTRAL',
          noteVi: 'Tin pháp lý lớn thường đẩy biến động ngụ ý (DVOL) lên cao.',
        },
        onchainSupply: { bias: 'NEUTRAL', noteVi: 'Thúc đẩy tự lưu ký hoặc luân chuyển giữa các sàn.' },
        transmissionSummaryVi:
          'Pháp lý quyết định tốc độ chấp nhận của tổ chức tài chính truyền thống.',
      };
    case 'ONCHAIN_MINING':
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Độc lập với chu kỳ lãi suất ngắn hạn.' },
        etfInstitutional: { bias: 'NEUTRAL', noteVi: 'Củng cố dữ liệu hạ tầng bảo mật mạng lưới.' },
        derivativesLeverage: { bias: 'NEUTRAL', noteVi: 'Ít gây thanh lý tức thời trên thị trường futures.' },
        onchainSupply: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Củng cố sức khỏe mạng lưới và giảm áp lực bán thợ đào.'
              : dir === 'BEARISH'
              ? 'Rủi ro áp lực bán ngắn hạn từ thợ đào hoặc phí mempool tăng.'
              : 'Theo dõi độ khó và Puell Multiple.',
        },
        transmissionSummaryVi:
          'Tác động nền tảng tới áp lực bán thợ đào (~3.150 BTC/tuần) và độ an toàn mạng lưới.',
      };
    default:
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Đối chiếu chéo với DXY và VIX.' },
        etfInstitutional: { bias: dir, noteVi: 'Tác động tâm lý giao dịch ngắn hạn phiên Mỹ.' },
        derivativesLeverage: {
          bias: dir,
          noteVi: 'Kiểm chứng qua Funding 8h và biến động Open Interest 11 sàn.',
        },
        onchainSupply: { bias: 'NEUTRAL', noteVi: 'So sánh với MVRV và giá vốn STH.' },
        transmissionSummaryVi:
          'Luôn kiểm chứng tin nóng bằng dữ liệu định lượng thực trên Terminal trước khi hành động.',
      };
  }
}
