/**
 * ==============================================================================
 * Metric Glossary (v4.4) — plain-language definitions for every quant indicator
 * ==============================================================================
 * Bilingual (VI/EN), beginner-first. Zones are reference heuristics drawn from the
 * thresholds already used in the engines; they are NOT financial advice.
 * Loaded lazily with the GlossaryDrawer chunk so it never bloats the entry bundle.
 */

import type { ActiveTab } from '../types';

export type GlossaryCategory = 'start' | 'valuation' | 'derivatives' | 'macro' | 'quant' | 'proof';

export interface GlossaryEntry {
  id: string;
  category: GlossaryCategory;
  nameVi: string;
  nameEn: string;
  /** One-sentence everyday explanation */
  plainVi: string;
  plainEn: string;
  /** Reading that is favourable / cheap / safe */
  goodVi: string;
  goodEn: string;
  /** Reading that signals caution / expensive / risk */
  riskVi: string;
  riskEn: string;
  /** Optional practical tip or common pitfall */
  tipVi?: string;
  tipEn?: string;
  /** Page where this metric is displayed */
  tab: ActiveTab;
  keywords: string;
}

export const GLOSSARY_CATEGORIES: ReadonlyArray<{
  id: GlossaryCategory;
  labelVi: string;
  labelEn: string;
}> = [
  { id: 'start', labelVi: 'Bắt đầu', labelEn: 'Start here' },
  { id: 'valuation', labelVi: 'Rẻ hay đắt', labelEn: 'Cheap vs expensive' },
  { id: 'derivatives', labelVi: 'Đòn bẩy', labelEn: 'Leverage' },
  { id: 'macro', labelVi: 'Dòng tiền lớn', labelEn: 'Big money' },
  { id: 'quant', labelVi: 'Rủi ro & mô hình', labelEn: 'Risk & models' },
  { id: 'proof', labelVi: 'Kiểm chứng', labelEn: 'Proof' },
];

export const METRIC_GLOSSARY: readonly GlossaryEntry[] = [
  // ------------------------------- START HERE -------------------------------
  {
    id: 'contrarian_score',
    category: 'start',
    nameVi: 'Điểm Định Giá Tích Sản (0–100)',
    nameEn: 'Accumulation Valuation Score (0–100)',
    plainVi:
      'Con số quan trọng nhất ở trang chủ. Điểm càng cao nghĩa là Bitcoin càng RẺ so với giá trị dài hạn, nên đáng mua nhiều hơn.',
    plainEn:
      'The single most important number on the home page. A higher score means Bitcoin is cheaper versus long-term value, so it deserves a larger buy.',
    goodVi: '70–100: rẻ → tăng tiền mua (khoảng 1.5×–2.5× ngân sách tuần).',
    goodEn: '70–100: cheap → buy more (about 1.5×–2.5× your weekly budget).',
    riskVi: '0–44: nóng/đắt → mua ít lại (0.25×–0.5×) hoặc giữ tiền mặt.',
    riskEn: '0–44: hot/expensive → buy less (0.25×–0.5×) or hold cash.',
    tipVi: '45–69 là vùng hợp lý: mua đều tay (1.0×). Đây là điểm NGƯỢC chiều với đà giá: giá đang giảm thường làm điểm tăng.',
    tipEn: '45–69 is fair value: buy steadily (1.0×). It runs OPPOSITE to price momentum: falling prices usually raise the score.',
    tab: 'valuation',
    keywords: 'diem dinh gia contrarian score multiplier kernel',
  },
  {
    id: 'three_tier_plan',
    category: 'start',
    nameVi: 'Kế hoạch 3 tầng',
    nameEn: '3-Tier Execution Plan',
    plainVi:
      'Cách chia một khoản tiền mua thành 3 phần để không phải đoán đáy: một phần mua ngay, hai phần đặt lệnh chờ ở giá thấp hơn.',
    plainEn:
      'A way to split one purchase into three parts so you never have to guess the bottom: one part now, two parts as resting limit orders below.',
    goodVi: 'Tầng 1 (~40%) mua ngay · Tầng 2 đặt thấp hơn ~3–4% · Tầng 3 đặt sâu hơn ~8–12%.',
    goodEn: 'Tier 1 (~40%) buy now · Tier 2 about 3–4% lower · Tier 3 about 8–12% lower.',
    riskVi: 'Lệnh chờ không khớp sau 14 ngày sẽ được cộng dồn vào tuần sau, không bị mất.',
    riskEn: 'Limit orders that do not fill within 14 days roll into the next week; nothing is lost.',
    tipVi: 'Chỉ dùng tiền nhàn rỗi, giao ngay (Spot). Không dùng đòn bẩy.',
    tipEn: 'Use idle money only, on Spot. No leverage.',
    tab: 'valuation',
    keywords: 'ke hoach 3 tang limit tier execution pacing',
  },
  {
    id: 'composite_q',
    category: 'start',
    nameVi: 'Composite Q(t) (−100 đến +100)',
    nameEn: 'Composite Q(t) (−100 to +100)',
    plainVi:
      'Đo ĐÀ XU HƯỚNG hiện tại của thị trường. Khác với Điểm Định Giá, đây là chỉ số theo đà, không phải mua ngược.',
    plainEn:
      'Measures the CURRENT TREND momentum. Unlike the Valuation Score, this follows momentum rather than buying against it.',
    goodVi: 'Dương: xu hướng ngắn hạn đang tăng.',
    goodEn: 'Positive: short-term trend is rising.',
    riskVi: 'Âm: xu hướng ngắn hạn đang giảm.',
    riskEn: 'Negative: short-term trend is falling.',
    tipVi: 'Thấy Định Giá cao (rẻ) mà Q(t) âm là bình thường: chính đà giảm tạo ra giá rẻ để tích sản.',
    tipEn: 'A high Valuation Score (cheap) alongside a negative Q(t) is normal: the decline is what creates the discount.',
    tab: 'quant',
    keywords: 'composite q(t) momentum xu huong trend',
  },

  // ------------------------------- VALUATION -------------------------------
  {
    id: 'wma200',
    category: 'valuation',
    nameVi: '200W MA (đường trung bình 200 tuần)',
    nameEn: '200-Week Moving Average',
    plainVi: '"Giá sàn lịch sử" khoảng 4 năm của Bitcoin. Gần như mọi đáy lớn đều nằm quanh đường này.',
    plainEn: 'The roughly 4-year "historical floor". Nearly every major bottom has formed near this line.',
    goodVi: 'Giá thấp hơn hoặc sát đường này: vùng rất rẻ.',
    goodEn: 'Price below or near it: deeply cheap zone.',
    riskVi: 'Giá cao hơn khoảng 2.5 lần đường này: nóng.',
    riskEn: 'Price about 2.5× above it: overheated.',
    tab: 'candles',
    keywords: '200w ma 200 tuan sma floor sàn',
  },
  {
    id: 'mvrv',
    category: 'valuation',
    nameVi: 'MVRV',
    nameEn: 'MVRV',
    plainVi:
      'Giá thị trường chia cho giá vốn trung bình của cả mạng lưới. MVRV = 1.2 nghĩa là toàn thị trường đang lời trung bình +20%.',
    plainEn:
      'Market price divided by the network’s average cost basis. MVRV = 1.2 means the whole market is up about 20% on average.',
    goodVi: 'Dưới ~1.2: rất rẻ, ít người có lãi để chốt.',
    goodEn: 'Below ~1.2: very cheap, few holders have profits to sell.',
    riskVi: 'Trên ~2.8–3.5: ai cũng lời lớn, dễ bị xả mạnh.',
    riskEn: 'Above ~2.8–3.5: everyone is deeply in profit, heavy selling risk.',
    tab: 'models',
    keywords: 'mvrv realized price on-chain',
  },
  {
    id: 'aviv',
    category: 'valuation',
    nameVi: 'True Market Mean / AVIV',
    nameEn: 'True Market Mean / AVIV',
    plainVi:
      'Giá vốn thực của những nhà đầu tư còn hoạt động (đã loại coin bị mất vĩnh viễn). Chính xác hơn MVRV truyền thống.',
    plainEn:
      'Cost basis of investors who are still active (excluding permanently lost coins). More accurate than classic MVRV.',
    goodVi: 'Giá dưới hoặc gần True Market Mean.',
    goodEn: 'Price at or below the True Market Mean.',
    riskVi: 'Giá cao hơn khoảng 2 lần.',
    riskEn: 'Price about 2× above it.',
    tab: 'models',
    keywords: 'aviv true market mean utxo cointime',
  },
  {
    id: 'sth_cost_basis',
    category: 'valuation',
    nameVi: 'STH Cost Basis (giá vốn người mới)',
    nameEn: 'Short-Term Holder Cost Basis',
    plainVi:
      'Giá vốn trung bình của người mới mua trong ~5 tháng gần đây. Là ranh giới tâm lý giữa lạc quan và hoảng loạn ngắn hạn.',
    plainEn:
      'Average cost of buyers from roughly the last 5 months. It is the psychological line between short-term optimism and panic.',
    goodVi: 'Giá dưới STH: người mới đang lỗ, thường là vùng gom ngược đám đông.',
    goodEn: 'Price below STH: newcomers are underwater, often a contrarian accumulation zone.',
    riskVi: 'Giá vượt STH khoảng +40%: hưng phấn.',
    riskEn: 'Price about +40% above STH: euphoria.',
    tab: 'models',
    keywords: 'sth short term holder cost basis',
  },
  {
    id: 'mod_ahr999',
    category: 'valuation',
    nameVi: 'Mod-AHR999',
    nameEn: 'Modified AHR999',
    plainVi:
      'Chỉ số kết hợp độ rẻ so với trung bình 200 ngày và đường tăng trưởng dài hạn (Power Law).',
    plainEn:
      'Combines how cheap price is versus the 200-day average and the long-term Power Law growth curve.',
    goodVi: 'Dưới 0.45: đáy cực sâu · 0.45–1.2: vùng DCA tốt.',
    goodEn: 'Below 0.45: extreme bottom · 0.45–1.2: good DCA zone.',
    riskVi: 'Trên 2.0–4.0: bong bóng.',
    riskEn: 'Above 2.0–4.0: bubble territory.',
    tab: 'models',
    keywords: 'ahr999 power law dca',
  },
  {
    id: 'puell',
    category: 'valuation',
    nameVi: 'Puell Multiple',
    nameEn: 'Puell Multiple',
    plainVi: 'Thu nhập hôm nay của thợ đào so với mức trung bình 1 năm qua.',
    plainEn: 'Today’s miner revenue compared with its 1-year average.',
    goodVi: 'Dưới ~0.7: thợ đào áp lực bán cạn kiệt, gần đáy.',
    goodEn: 'Below ~0.7: miner selling pressure exhausted, near a bottom.',
    riskVi: 'Trên ~2.5–4.0: thợ đào lãi quá lớn, gần đỉnh.',
    riskEn: 'Above ~2.5–4.0: miners extremely profitable, near a top.',
    tab: 'models',
    keywords: 'puell multiple miner tho dao issuance',
  },
  {
    id: 'mayer',
    category: 'valuation',
    nameVi: 'Mayer Multiple',
    nameEn: 'Mayer Multiple',
    plainVi: 'Giá hiện tại chia cho đường trung bình 200 ngày. Cho biết giá đang cách xa trung bình bao nhiêu.',
    plainEn: 'Current price divided by the 200-day average. Shows how stretched price is from its mean.',
    goodVi: 'Dưới 1.0: giá thấp hơn trung bình 200 ngày.',
    goodEn: 'Below 1.0: price under its 200-day average.',
    riskVi: 'Trên 2.4: giãn quá xa, rủi ro điều chỉnh.',
    riskEn: 'Above 2.4: overstretched, correction risk.',
    tab: 'models',
    keywords: 'mayer multiple sma200d',
  },
  {
    id: 'power_law',
    category: 'valuation',
    nameVi: 'Power Law (đường tăng trưởng dài hạn)',
    nameEn: 'Power Law Fair Value',
    plainVi: 'Mô hình giá "hợp lý" theo thời gian kể từ ngày Bitcoin ra đời, dùng làm mốc tham chiếu dài hạn.',
    plainEn: 'A long-run "fair price" model based on days since Bitcoin’s genesis, used as a reference anchor.',
    goodVi: 'Giá dưới đường hợp lý: có xu hướng bị kéo về đường.',
    goodEn: 'Price below fair value: tends to be pulled back toward it.',
    riskVi: 'Giá vượt xa dải trên: bong bóng.',
    riskEn: 'Price far above the upper band: bubble.',
    tab: 'candles',
    keywords: 'power law fair value genesis',
  },

  // ------------------------------- DERIVATIVES -------------------------------
  {
    id: 'funding_rate',
    category: 'derivatives',
    nameVi: 'Funding Rate (mỗi 8 giờ)',
    nameEn: 'Funding Rate (per 8h)',
    plainVi: 'Lãi suất mà phe Long trả cho phe Short trên sàn phái sinh. Cho biết phe nào đang đông hơn.',
    plainEn: 'The fee Longs pay Shorts on perpetual futures. It shows which side is crowded.',
    goodVi: '≤ 0%: phe đánh xuống đông, dễ bật tăng ép Short.',
    goodEn: '≤ 0%: shorts are crowded, prone to a squeeze higher.',
    riskVi: 'Trên +0.03%/8h: quá đông Long dùng đòn bẩy, dễ bị quét.',
    riskEn: 'Above +0.03%/8h: too many leveraged Longs, flush risk.',
    tab: 'derivatives',
    keywords: 'funding rate lai suat phai sinh perp',
  },
  {
    id: 'open_interest',
    category: 'derivatives',
    nameVi: 'Open Interest (OI)',
    nameEn: 'Open Interest (OI)',
    plainVi: 'Tổng số tiền đang đặt cược trên hợp đồng tương lai ở 13 sàn.',
    plainEn: 'Total money currently staked on futures contracts across 13 venues.',
    goodVi: 'OI giảm mạnh sau một cú rũ: đòn bẩy đã được dọn sạch.',
    goodEn: 'OI drops sharply after a flush: leverage has been cleared.',
    riskVi: 'OI tăng vọt cùng Funding cao: bom nổ chậm.',
    riskEn: 'OI spikes alongside high Funding: a ticking bomb.',
    tab: 'derivatives',
    keywords: 'open interest oi hop dong tuong lai',
  },
  {
    id: 'dvol',
    category: 'derivatives',
    nameVi: 'DVOL (chỉ số biến động Bitcoin)',
    nameEn: 'DVOL (Bitcoin Volatility Index)',
    plainVi: '"Chỉ số sợ hãi" của riêng Bitcoin cho 30 ngày tới, lấy từ giá quyền chọn trên Deribit.',
    plainEn: 'Bitcoin’s own "fear gauge" for the next 30 days, derived from Deribit options prices.',
    goodVi: '35–55: biến động bình thường.',
    goodEn: '35–55: normal volatility.',
    riskVi: 'Trên 70: thị trường kỳ vọng biến động rất mạnh.',
    riskEn: 'Above 70: the market expects violent moves.',
    tab: 'derivatives',
    keywords: 'dvol deribit implied volatility bien dong',
  },
  {
    id: 'vrp',
    category: 'derivatives',
    nameVi: 'VRP (DVOL − biến động thực)',
    nameEn: 'VRP (DVOL − realized volatility)',
    plainVi: 'Chênh lệch giữa biến động được kỳ vọng (DVOL) và biến động thực tế. Cho biết giới tay to đang trả bao nhiêu để mua bảo hiểm.',
    plainEn: 'The gap between expected volatility (DVOL) and realized volatility. It shows how much big players pay for insurance.',
    goodVi: 'Gần 0 hoặc âm nhẹ: bảo hiểm rẻ, tâm lý bình tĩnh.',
    goodEn: 'Near 0 or slightly negative: insurance is cheap, sentiment calm.',
    riskVi: 'Dương rất cao (trên +10): tay to mua bảo hiểm giảm giá rất đắt.',
    riskEn: 'Very positive (above +10): big players are paying up for downside protection.',
    tab: 'derivatives',
    keywords: 'vrp variance risk premium dvol realized',
  },
  {
    id: 'skew_25d',
    category: 'derivatives',
    nameVi: '25D Put–Call Skew',
    nameEn: '25D Put–Call Skew',
    plainVi: 'Giá bảo hiểm chống giảm (Put) trừ giá cược tăng (Call). Cho biết đám đông sợ giảm hay mong tăng.',
    plainEn: 'The price of downside insurance (Puts) minus upside bets (Calls). It shows whether the crowd fears a drop or hopes for a rally.',
    goodVi: '≤ 0%: tâm lý cân bằng hoặc lạc quan.',
    goodEn: '≤ 0%: balanced or optimistic sentiment.',
    riskVi: '+5% đến +10% trở lên: đám đông sợ hãi, tranh mua bảo hiểm giảm giá.',
    riskEn: '+5% to +10% or more: fearful crowd rushing for downside insurance.',
    tab: 'derivatives',
    keywords: 'skew 25d put call options',
  },
  {
    id: 'liq_magnet',
    category: 'derivatives',
    nameVi: 'Liquidation Magnet (nam châm thanh lý)',
    nameEn: 'Liquidation Magnet',
    plainVi: 'Vùng giá có nhiều lệnh đòn bẩy sắp cháy nhất. Giá thường bị "hút" về đó để quét thanh khoản.',
    plainEn: 'The price zone holding the most leveraged positions about to be liquidated. Price is often "pulled" there to sweep liquidity.',
    goodVi: 'Dùng Long Magnet làm điểm đặt lệnh mua chờ Tầng 2.',
    goodEn: 'Use the Long Magnet as the resting buy level for Tier 2.',
    riskVi: 'Đừng đặt cắt lỗ sát ngay vùng nam châm.',
    riskEn: 'Do not place stop-losses right next to the magnet.',
    tab: 'derivatives',
    keywords: 'liquidation magnet heatmap thanh ly',
  },
  {
    id: 'atr14',
    category: 'derivatives',
    nameVi: 'ATR 14',
    nameEn: 'ATR 14',
    plainVi: 'Biên độ dao động trung bình mỗi ngày của Bitcoin trong 14 ngày qua (ví dụ ±4% hay khoảng 2,500 USD).',
    plainEn: 'Bitcoin’s average daily trading range over the last 14 days (for example ±4%, about 2,500 USD).',
    goodVi: 'Giúp bạn biết dao động ±4%/ngày là chuyện bình thường, đỡ hoảng.',
    goodEn: 'Helps you accept a ±4% daily swing as normal and stay calm.',
    riskVi: 'ATR phình trên ~7%/ngày: giảm tốc độ vào lệnh.',
    riskEn: 'ATR above ~7%/day: slow down your entries.',
    tab: 'candles',
    keywords: 'atr 14 wilder bien do dao dong',
  },
  {
    id: 'hash_ribbons',
    category: 'derivatives',
    nameVi: 'Hash Ribbons (thợ đào)',
    nameEn: 'Hash Ribbons',
    plainVi: 'So sánh sức đào trung bình 30 ngày với 60 ngày để nhận ra lúc thợ đào đầu hàng rồi hồi phục.',
    plainEn: 'Compares 30-day and 60-day average hashrate to spot miner capitulation and recovery.',
    goodVi: 'Recovery Cross (30D vượt lên 60D) sau giai đoạn đầu hàng: tín hiệu mua lịch sử.',
    goodEn: 'Recovery Cross (30D back above 60D) after capitulation: a historical buy signal.',
    riskVi: 'Capitulation (30D dưới 60D): thợ đào đang chịu áp lực, có thể còn rung lắc.',
    riskEn: 'Capitulation (30D below 60D): miners are stressed, more shakeouts possible.',
    tab: 'models',
    keywords: 'hash ribbons hashrate miner',
  },

  // ------------------------------- MACRO -------------------------------
  {
    id: 'fed_netliq',
    category: 'macro',
    nameVi: 'Fed Net Liquidity',
    nameEn: 'Fed Net Liquidity',
    plainVi: 'Lượng tiền mặt thực sự chảy ra thị trường từ Fed (bảng cân đối Fed trừ tài khoản kho bạc và quỹ RRP).',
    plainEn: 'Cash actually flowing into markets from the Fed (balance sheet minus the Treasury account and reverse repo).',
    goodVi: 'Thay đổi 4 tuần dương (RoC > 0%): bơm tiền.',
    goodEn: 'Positive 4-week change (RoC > 0%): liquidity is being added.',
    riskVi: 'Giảm mạnh (dưới −2%): hút tiền khỏi hệ thống.',
    riskEn: 'Sharp drop (below −2%): liquidity is being drained.',
    tab: 'research',
    keywords: 'fed net liquidity walcl tga rrp thanh khoan',
  },
  {
    id: 'us_m2',
    category: 'macro',
    nameVi: 'US M2 (YoY)',
    nameEn: 'US M2 (YoY)',
    plainVi: 'Tốc độ tăng cung tiền của nước Mỹ so với cùng kỳ năm trước.',
    plainEn: 'Growth rate of the US money supply versus a year earlier.',
    goodVi: 'Trên +3%/năm: cung tiền mở rộng.',
    goodEn: 'Above +3%/yr: money supply is expanding.',
    riskVi: 'Dưới 0%: thắt chặt tiền tệ.',
    riskEn: 'Below 0%: monetary tightening.',
    tab: 'research',
    keywords: 'm2 cung tien money supply fred',
  },
  {
    id: 'etf_flow',
    category: 'macro',
    nameVi: 'Dòng tiền Spot Bitcoin ETF',
    nameEn: 'Spot Bitcoin ETF Flows',
    plainVi: 'Tiền thật của các quỹ Phố Wall (BlackRock IBIT, Fidelity FBTC…) mua hoặc bán Bitcoin mỗi ngày.',
    plainEn: 'Real money from Wall Street funds (BlackRock IBIT, Fidelity FBTC…) buying or selling Bitcoin each day.',
    goodVi: 'Dòng vào ròng 7D/30D dương: hấp thụ nhiều hơn lượng mới đào.',
    goodEn: 'Positive 7D/30D net inflows: absorbing more than new supply.',
    riskVi: 'Rút ròng liên tục nhiều tuần.',
    riskEn: 'Net outflows for many weeks in a row.',
    tab: 'research',
    keywords: 'etf flow ibit fbtc spot dong tien',
  },
  {
    id: 'stablecoin',
    category: 'macro',
    nameVi: 'Thanh khoản Stablecoin (30 ngày)',
    nameEn: 'Stablecoin Liquidity (30D)',
    plainVi: 'Tổng lượng USDT/USDC đang lưu thông, chính là "đạn dự trữ" sẵn sàng mua Bitcoin.',
    plainEn: 'Total USDT/USDC in circulation, the "dry powder" ready to buy Bitcoin.',
    goodVi: 'Mở rộng trên +1.5%/30 ngày.',
    goodEn: 'Expanding above +1.5% over 30 days.',
    riskVi: 'Thu hẹp dưới −1%/30 ngày: tiền đang rút khỏi crypto.',
    riskEn: 'Contracting below −1% over 30 days: money is leaving crypto.',
    tab: 'research',
    keywords: 'stablecoin usdt usdc defillama thanh khoan',
  },
  {
    id: 'hy_oas',
    category: 'macro',
    nameVi: 'US HY OAS (chênh lệch tín dụng)',
    nameEn: 'US High-Yield OAS (credit spread)',
    plainVi: 'Nhiệt kế căng thẳng tín dụng của Mỹ: mức lãi phụ trội trái phiếu doanh nghiệp rủi ro cao phải trả so với trái phiếu chính phủ.',
    plainEn: 'US credit-stress thermometer: the extra yield risky corporate bonds pay over government bonds.',
    goodVi: 'Dưới ~4.0%: êm ả.',
    goodEn: 'Below ~4.0%: calm.',
    riskVi: 'Trên ~4.5%: căng thẳng tín dụng, dễ kéo Bitcoin rung lắc theo.',
    riskEn: 'Above ~4.5%: credit stress, which can drag Bitcoin into volatility.',
    tab: 'research',
    keywords: 'hy oas credit spread tin dung bamlh0a0hym2',
  },
  {
    id: 'vix',
    category: 'macro',
    nameVi: 'VIX (chỉ số sợ hãi chứng khoán Mỹ)',
    nameEn: 'VIX (US equity fear index)',
    plainVi: 'Mức biến động mà thị trường kỳ vọng cho chứng khoán Mỹ. VIX tăng thường kéo Bitcoin biến động theo.',
    plainEn: 'The volatility the market expects for US stocks. A rising VIX often pulls Bitcoin into volatility too.',
    goodVi: 'Dưới ~18: êm ả.',
    goodEn: 'Below ~18: calm.',
    riskVi: 'Từ 24 trở lên: chứng khoán hoảng loạn, rủi ro lan sang Bitcoin.',
    riskEn: '24 or higher: equity panic, risk can spill into Bitcoin.',
    tab: 'research',
    keywords: 'vix volatility chung khoan vixcls',
  },

  // ------------------------------- QUANT & RISK -------------------------------
  {
    id: 'var_cvar',
    category: 'quant',
    nameVi: 'VaR 95% & CVaR 95%',
    nameEn: 'VaR 95% & CVaR 95%',
    plainVi:
      'Trong 5% kịch bản xấu nhất của 30 ngày tới, Bitcoin có thể giảm khoảng bao nhiêu (VaR) và trung bình ở vùng xấu nhất là bao nhiêu (CVaR).',
    plainEn:
      'In the worst 5% of scenarios over the next 30 days, how far Bitcoin may fall (VaR) and the average loss within that tail (CVaR).',
    goodVi: 'Dùng để chuẩn bị tâm lý và giữ đủ tiền mặt dự phòng.',
    goodEn: 'Use it to prepare mentally and keep enough cash in reserve.',
    riskVi: 'Tuyệt đối không vay margin: cú rơi 25–35% hoàn toàn có thể xảy ra.',
    riskEn: 'Never borrow on margin: a 25–35% drop is entirely possible.',
    tab: 'derivatives',
    keywords: 'var cvar expected shortfall garch evt rui ro duoi',
  },
  {
    id: 'bss',
    category: 'quant',
    nameVi: 'BSS (Brier Skill Score)',
    nameEn: 'BSS (Brier Skill Score)',
    plainVi: 'Điểm đo mô hình xác suất giỏi hơn bao nhiêu so với đoán theo tỷ lệ trung bình lịch sử.',
    plainEn: 'A score showing how much better a probability model is than simply guessing the historical average.',
    goodVi: 'Lớn hơn 0: tốt hơn đoán mò. Càng cao càng tốt.',
    goodEn: 'Above 0: better than guessing. Higher is better.',
    riskVi: 'Bằng hoặc dưới 0: mô hình không có lợi thế.',
    riskEn: 'At or below 0: the model has no edge.',
    tab: 'verify',
    keywords: 'bss brier skill score calibration',
  },
  {
    id: 'conformal',
    category: 'quant',
    nameVi: 'Dải dự báo Conformal 80%',
    nameEn: 'Conformal 80% Interval',
    plainVi: 'Dải giá [P10, P90] được hiệu chỉnh để thực tế rơi vào trong dải khoảng 80% số lần.',
    plainEn: 'A [P10, P90] price band calibrated so reality lands inside it about 80% of the time.',
    goodVi: 'Độ phủ thực nghiệm gần 80%: dải đáng tin.',
    goodEn: 'Empirical coverage near 80%: the band is trustworthy.',
    riskVi: 'Độ phủ lệch xa 80%: dải đang quá chặt hoặc quá rộng.',
    riskEn: 'Coverage far from 80%: the band is too tight or too wide.',
    tab: 'verify',
    keywords: 'conformal 80 coverage aci interval',
  },
  {
    id: 'xirr',
    category: 'quant',
    nameVi: 'XIRR',
    nameEn: 'XIRR',
    plainVi: 'Lãi suất kép thực hàng năm, tính đúng theo từng lần bạn nạp tiền DCA. Giống so sánh lãi suất gửi ngân hàng.',
    plainEn: 'The true annualized return, computed from each individual DCA deposit date. Comparable to a bank savings rate.',
    goodVi: 'Dùng để so sánh công bằng Bitcoin với Vàng SJC và Tiết kiệm VND.',
    goodEn: 'Use it to compare Bitcoin fairly against SJC Gold and VND savings.',
    riskVi: 'Kết quả quá khứ không bảo đảm tương lai.',
    riskEn: 'Past results do not guarantee future returns.',
    tab: 'research',
    keywords: 'xirr backtest lai suat dca',
  },
  {
    id: 'capitulation_gate',
    category: 'quant',
    nameVi: 'Capitulation Gate (cổng đầu hàng)',
    nameEn: 'Capitulation Gate',
    plainVi: 'Cơ chế mở trần mua từ 1.85× lên 2.50× khi nhiều chỉ báo on-chain cùng báo đáy sâu.',
    plainEn: 'A rule that raises the buy cap from 1.85× to 2.50× when several on-chain signals agree on a deep bottom.',
    goodVi: 'Cổng mở (2.50×): vùng đáy rất hiếm, đáng tăng mạnh tiền mua.',
    goodEn: 'Gate open (2.50×): a rare deep-bottom zone worth buying heavily.',
    riskVi: 'Cổng đóng (1.85×): chưa đủ bằng chứng đáy.',
    riskEn: 'Gate closed (1.85×): not enough bottom evidence yet.',
    tab: 'valuation',
    keywords: 'capitulation gate 2.50 1.85 utxo',
  },

  // ------------------------------- PROOF -------------------------------
  {
    id: 'merkle_ots',
    category: 'proof',
    nameVi: 'SHA-256, Merkle Root & OpenTimestamps (.ots)',
    nameEn: 'SHA-256, Merkle Root & OpenTimestamps (.ots)',
    plainVi:
      'Mỗi ngày hệ thống khóa dự báo vào một chuỗi băm và khắc dấu thời gian lên blockchain Bitcoin. Không thể sửa quá khứ để khoe lãi ảo.',
    plainEn:
      'Every day the system locks its forecast into a hash chain and stamps it onto the Bitcoin blockchain. History cannot be rewritten to fake performance.',
    goodVi: 'KHỚP 100% trên trang Xác Minh và có số Bitcoin Block đi kèm.',
    goodEn: 'A 100% match on the Verify page together with a Bitcoin block number.',
    riskVi: 'Hiển thị lệch (MISMATCH): dữ liệu đã bị thay đổi, đừng tin.',
    riskEn: 'A MISMATCH: the data was altered, do not trust it.',
    tab: 'verify',
    keywords: 'sha256 merkle opentimestamps ots verify bitcoin block',
  },
];

export function getGlossaryEntry(id: string): GlossaryEntry | undefined {
  return METRIC_GLOSSARY.find((e) => e.id === id);
}
