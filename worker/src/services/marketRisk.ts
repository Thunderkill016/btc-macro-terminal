const uw = (body: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'iu');

// Market shocks can precede any mention of affected assets.
const military = uw('air ?strikes?|missile attacks?|bombardment|invasion|không kích|oanh tạc|phóng tên lửa|tên lửa đạn đạo|ballistic missiles?|drone strikes?|xâm lược|chiến sự');
const conflict = uw('iran|iranian|israel|israeli|ukraine|russia|nga|taiwan|đài loan|china|trung quốc|military|quân sự|quân đội|nuclear|hạt nhân');
const escalation = uw('strikes?|struck|attacks?|attacked|bombs?|bombed|blockade|ceasefire|tấn công|đáp trả|retaliates?|đánh bom|phong tỏa|ngừng bắn');
const supply = uw('hormuz|suez|red sea|biển đỏ|oil exports?|oil supply|refiner(?:y|ies)|gas pipeline|oil pipeline|shipping lanes?|xuất khẩu dầu|nguồn cung dầu|nhà máy lọc dầu|đường ống dẫn dầu|tuyến hàng hải');
const disruption = uw('clos(?:e|es|ed|ure)|halts?|halted|shut(?:s|down)?|blocked|disrupt(?:s|ed|ion)?|đóng cửa|gián đoạn|đình chỉ|ngừng|tê liệt');
const systemic = uw('bank runs?|bank collapse|bank failures?|sovereign default|debt default|capital controls|oil embargo|banking crisis|vỡ nợ quốc gia|khủng hoảng ngân hàng|ngân hàng phá sản|cấm vận dầu mỏ|kiểm soát vốn');
export const broaderMacro = uw('gold prices?|spot gold|gold futures|bullion|crude oil|oil prices?|natural gas|sanctions|export controls|trade war|supply chain|unemployment|jobless claims|central banks?|trừng phạt kinh tế|chiến tranh thương mại|chuỗi cung ứng|thất nghiệp|giá dầu|khí đốt');
export const entertainment = uw('movie|film|game|phim|bóng đá|thể thao|showbiz');
const disputed = uw('tin đồn|chưa xác nhận|chưa được xác nhận|phủ nhận|bác bỏ|rumou?rs?|unconfirmed|unverified|denies|denied|did not|has not|no evidence of');
const commentary = uw('họp báo về|bình luận về|phân tích về|press conference (?:about|on)|commentary on|analysis of');
const explicitAction = uw('xác nhận đã|đã tiến hành|vừa tiến hành|confirms? (?:a |the )?(?:new |fresh )?(?:attack|strike|airstrike)|has launched|launched');
export function isExplicitCorrection(text: string): boolean {
  return /^\s*(?:đính chính|cải chính|rút lại|correction|retraction)(?=\s|[:–—-]|$)/iu.test(text);
}

function uncertain(text: string): boolean {
  if (disputed.test(text) || (commentary.test(text) && !explicitAction.test(text))) return true;
  if (/(?:không|chưa) (?:hề |tiến hành |thực hiện )?(?:tấn công|không kích|phóng tên lửa)|\bno (?:air ?strikes?|attack|invasion)\b/iu.test(text)) return true;
  return false;
}

export function isNonAction(title: string): boolean {
  return isExplicitCorrection(title) || (uncertain(title) && !isMarketShock(title));
}

function reportsShock(text: string): boolean {
  if (uncertain(text)) return false;
  return military.test(text) || systemic.test(text) ||
    (conflict.test(text) && escalation.test(text)) ||
    (supply.test(text) && (disruption.test(text) || escalation.test(text)));
}

export function isMarketShock(text: string): boolean {
  if (isExplicitCorrection(text) || entertainment.test(text)) return false;
  // A separate confirmed action can coexist with a denial of a different one.
  return text.split(/(?:[;!?]|[.]\s+(?=[A-ZÀ-Ỹ])|,?\s+(?:nhưng|but)\s+)/u).some(reportsShock);
}

const TIER1_SOURCES = new Set([
  "reuters",
  "bloomberg",
  "ap",
  "associated press",
  "financial times",
  "wsj",
  "wall street journal",
  "bbc",
  "bbc world",
  "new york times",
  "cnbc",
  "nikkei asia",
  "scmp",
  "federal reserve",
  "ecb",
  "sec",
  "baochinhphu",
  "báo chính phủ",
  "vietnamplus",
  "vneconomy",
  "coindesk",
  "the block",
]);

export function isVerifiedItem(sources: string[]): boolean {
  if (new Set(sources.map(s => s.trim().toLowerCase()).filter(Boolean)).size >= 2) return true;
  return sources.some((s) => TIER1_SOURCES.has(s.toLowerCase().trim()));
}

// Severity, reach, exposure, urgency and observed reaction. Unknown reaction earns zero.
export function marketRisk(text: string, base: number, sources: string[], reaction = 0) {
  const shock = isMarketShock(text);
  const verified = isVerifiedItem(sources);
  const broad = systemic.test(text) || supply.test(text) || conflict.test(text);
  const score = shock ? Math.min(100, 30 + (broad ? 25 : 15) + 20 + 15 + Math.max(0, Math.min(10, reaction))) :
    Math.min(100, Math.max(0, Number(base) || 0));
  const level = score >= 90 && verified ? 'CRITICAL' : score >= 70 ? 'HIGH' :
    score >= 45 ? 'MEDIUM' : score >= 20 ? 'LOW' : 'INFO';
  return { score, level, verified, shock, policy: 'market-v1' };
}
