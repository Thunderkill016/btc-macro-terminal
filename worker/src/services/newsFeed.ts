import { activeNews } from './newsDelivery';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { runInBatches } from '../core/security';

export const NEWS_CACHE_KEY = 'news_feed_v4';
export const NEWS_TR_DICT_CACHE_KEY = 'btc_news_tr_dict_v1';
export const THUNDERFEED_BRIDGE_CACHE_KEY = 'thunderfeed_macro_bridge_v1';
const NEWS_TTL_MS = 10 * 60_000;
const THUNDERFEED_BRIEF_URL =
  'https://thunderfeed.thunderkill016.workers.dev/api/v1/brief?limit=30';

// Patch 4.1: Strict Unicode-safe 2-layer filter (Hard Denylist + Topic Allowlist)
const uw = (body: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'iu');

export const NOISE_DENY_REGEX = uw(
  'động đất|earthquake|vụ cháy|cháy nhà|cháy lớn|cháy dữ dội|cháy cây xăng|cây xăng|bùng cháy|dập lửa|chữa cháy|pccc|cứu nạn|cứu hộ|hỏa hoạn|tai nạn|tử vong|phim|movie|dune|noel|giáng sinh|suv|ô tô|xe hơi|ra mắt xe|gìn giữ hòa bình|hội hữu nghị|quả mọng|cây chinar|kashmir|showbiz|bóng đá|thể thao|hoa hậu|ca sĩ|diễn viên|el nino|gold smuggling|buôn lậu vàng|nhập lậu vàng|smuggl\\w*'
);

export const STRICT_TOPIC_RULES = {
  bitcoin: uw(
    'bitcoin|btc|etf|on-chain|hashrate|stablecoin|usdt|usdc|cbdc|e-cny|crypto|tiền mã hóa|tài sản số|sec|pboc|deribit|binance|microstrategy|blackrock|ibit|fbtc|gbtc|coinbase|mining|miner|halving'
  ),
  macro_global: uw(
    'fed|fomc|ecb|boj|pboc|lãi suất|lạm phát|cpi|pce|gdp|nonfarm|nfp|trái phiếu|us10y|dxy|dầu brent|brent|wti|dầu thô|vàng|xau|thuế quan|tariff|tariffs|imf|world bank|swift|thanh khoản|opec|ngân hàng trung ương|suy thoái|powell|treasury|yield|recession|liquidity|dollar|interest rate|inflation'
  ),
};

import { isExplicitCorrection, isVerifiedItem, isNonAction, isMarketShock, broaderMacro, entertainment, marketRisk } from './marketRisk';
export { isMarketShock } from './marketRisk';

const BILATERAL_GSP_NOISE_REGEX = uw(
  'hệ thống ưu đãi thuế quan phổ cập|ưu đãi thuế quan phổ cập|xuất khẩu phi dầu mỏ|theo sức mua|nền kinh tế lớn thứ'
);

export function passesStrictCatalystFilter(title: string, description = ''): boolean {
  const combined = `${title || ''} ${description || ''}`.trim();
  if (!combined) return false;
  if (entertainment.test(combined)) return false;
  if (isMarketShock(combined)) return true;
  if (NOISE_DENY_REGEX.test(combined)) return false;
  if (BILATERAL_GSP_NOISE_REGEX.test(combined)) return false;
  return (
    broaderMacro.test(combined) || STRICT_TOPIC_RULES.bitcoin.test(combined) ||
    STRICT_TOPIC_RULES.macro_global.test(combined)
  );
}

export type CatalystCategory =
  | 'FED_MACRO'
  | 'ETF_INSTITUTIONAL'
  | 'ONCHAIN_MINING'
  | 'REGULATION_SEC'
  | 'BITCOIN_MARKET';

export type CatalystImpactLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type CatalystOrigin = 'btc_rss' | 'thunderfeed';

export type CatalystAxisBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface CatalystQuantAxes {
  macroLiquidity: { bias: CatalystAxisBias; noteVi: string };
  etfInstitutional: { bias: CatalystAxisBias; noteVi: string };
  derivativesLeverage: { bias: CatalystAxisBias; noteVi: string };
  onchainSupply: { bias: CatalystAxisBias; noteVi: string };
  transmissionSummaryVi: string;
}

export interface InstitutionalNewsItem {
  id: string;
  title: string;
  titleVi?: string;
  link: string;
  pubDate: string;
  timeMs: number;
  description: string;
  descriptionVi?: string;
  source: string;
  sources: string[];
  sourcesCount: number;
  category: CatalystCategory;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  impactLevel: CatalystImpactLevel;
  origin: CatalystOrigin;
  risk?: ReturnType<typeof marketRisk>;
  quantAxes?: CatalystQuantAxes;
}

const ALLOWED_NEWS_HOSTS = [
  'bbc.co.uk',
  'bbc.com',
  'cointelegraph.com',
  'bitcoinmagazine.com',
  'coindesk.com',
  'theblock.co',
  'decrypt.co',
  'blockworks.co',
  'federalreserve.gov',
  'sec.gov',
  'thunderfeed.thunderkill016.workers.dev',
];

const RSS_SOURCES: Array<{ name: string; url: string; tier: 1 | 2 }> = [
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', tier: 1 },
  { name: 'BBC Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', tier: 1 },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss/tag/bitcoin', tier: 2 },
  { name: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/.rss/full/', tier: 2 },
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', tier: 1 },
  { name: 'The Block', url: 'https://www.theblock.co/rss.xml', tier: 1 },
  { name: 'Decrypt', url: 'https://decrypt.co/feed', tier: 2 },
  { name: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml', tier: 1 },
  { name: 'U.S. SEC', url: 'https://www.sec.gov/news/pressreleases.rss', tier: 1 },
];

export function classifyNewsSentiment(rawText: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const fullText = String(rawText || '').toLowerCase();
  // Strip tax/tariff-relief, rate-cut & cost-reduction phrases before matching bearish verbs like "giảm".
  // Note: Must use Unicode word boundaries (?<![\p{L}\p{N}]) instead of ASCII \b because Vietnamese words like "thuế" end in non-ASCII letters.
  const sanitizedForBearish = fullText.replace(
    /(?<![\p{L}\p{N}])(?:giảm(?: hoặc miễn)? thuế|miễn thuế|ưu đãi thuế(?: quan)?|cắt giảm lãi suất|giảm lãi suất|cắt giảm chi phí|giảm chi phí|giảm áp lực|giảm lạm phát|tax\s+(?:cut|cuts|relief|exemption)|tariff\s+(?:cut|cuts|relief|exemption|reduction)|lower\s+tariffs?|duty[- ]free)(?![\p{L}\p{N}])/giu,
    ' '
  );
  let sentimentScore = 0;
  if (
    /\b(record outflow|largest outflow|heavy outflow|net outflow|flash crash|market crash|sell-off|selloff|price drop|drops below|falls below|slips below|sinks below|dips below|breaks below|wipes?\s+out|erases?\s+(?:weekend\s+)?gains?|khủng hoảng|bán tháo|lao dốc|giảm xuống dưới|rơi xuống dưới|xóa sạch đà tăng)\b/i.test(
      sanitizedForBearish
    ) ||
    /\b(rally|gains?|surge|bounce|rebound)\b.{0,24}\b(fades?|faded|fading|vanishes?|vanished|evaporat\w*|fizzl\w*|revers\w*|erased|wiped|biến mất|hụt hơi)\b/i.test(
      sanitizedForBearish
    ) ||
    /\b(?:is\s+done|done|stops?|stopped|halts?|halted|ends?|ended|pauses?|paused|quits?|finished)\s+(?:buying|purchasing|accumulating)\b|ngừng mua|dừng mua|kết thúc mua/i.test(
      sanitizedForBearish
    )
  ) {
    sentimentScore -= 3;
  }
  if (
    /\b(record inflow|net inflow|all-time high|etf approval|rate cut|institutional buying|strategic reserve|hút ròng|đỉnh lịch sử|cắt giảm lãi suất)\b/i.test(
      fullText
    )
  ) {
    sentimentScore += 3;
  }
  if (
    /\b(surge|surges|jump|jumps|inflow|inflows|accumulat\w*|profit|gain|gains|bull|bullish|breakthrough|rally|rallies|approval|rise|rises|ath|soar|soars|breakout|boost|tăng mạnh|tích lũy|bứt phá)\b/i.test(
      fullText
    )
  ) {
    sentimentScore += 1;
  }
  if (
    /\b(drop|drops|fall|falls|fell|slip|slips|dip|dips|sink|sinks|retreat|retreats|tumble|tumbles|fade|fades|faded|pullback|crash|crashes|dump|dumps|outflow|outflows|fear|ban|bans|banned|lawsuit|hack|hacked|exploit|plunge|plunges|hike|hikes|liquidat\w*|panic|collapse|recession|decline|declines|slump|loss|losses|sụt giảm|giảm|rơi xuống|thanh lý|tấn công|kiện|rút ròng|suy thoái|biến mất|hụt hơi)\b/i.test(
      sanitizedForBearish
    )
  ) {
    sentimentScore -= 1;
  }
  return sentimentScore >= 1 ? 'BULLISH' : sentimentScore <= -1 ? 'BEARISH' : 'NEUTRAL';
}

export function classifyCatalystCategory(rawText: string, sourceName = ''): CatalystCategory {
  if (isMarketShock(rawText) || broaderMacro.test(rawText)) return 'FED_MACRO';
  const t = String(rawText || '').toLowerCase();
  const s = sourceName.toLowerCase();
  // Strip corporate crypto balance-sheet "treasury" phrases so they don't falsely match U.S. Treasury / FED_MACRO.
  const tMacroClean = t.replace(
    /\b(?:bitcoin|btc|ether|eth|crypto|digital\s+asset)\s+treasury\b|\btreasury\s+(?:holdings?|compan(?:y|ies)|strateg(?:y|ies)|firms?|reserves?)\b/gi,
    ' '
  );
  if (
    s.includes('sec') ||
    /\b(sec\b|cftc|lawsuit|enforcement|subpoena|mica|regulation|regulatory|stablecoin bill|congress|senate|ban\b|pháp lý|quản lý|khởi kiện)\b/i.test(
      t
    )
  ) {
    return 'REGULATION_SEC';
  }
  if (
    s.includes('federal reserve') ||
    /\b(fed\b|federal reserve|fomc|powell|cpi\b|pce\b|inflation|rate cut|rate hike|interest rate|yield|treasury|macro|dollar|dxy|recession|liquidity|boj\b|ecb\b|imf\b|world bank|gdp\b|tariff|tariffs|ieepa|customs|trade war|lãi suất|lạm phát|vĩ mô|ngân hàng trung ương|trái phiếu|thuế quan|hoàn thuế)\b/i.test(
      tMacroClean
    )
  ) {
    return 'FED_MACRO';
  }
  if (
    /\b(etf\b|blackrock|fidelity|ibit|fbtc|gbtc|inflow|outflow|institutional|saylor|strategy|microstrategy|spot btc|custody|treasury company|dòng tiền|quỹ etf)\b/i.test(
      t
    )
  ) {
    return 'ETF_INSTITUTIONAL';
  }
  if (
    /\b(hashrate|mempool|sat\/vb|mining|miner|difficulty|halving|utxo|ordinals|node|fee|lightning|taproot|thợ đào|độ khó)\b/i.test(
      t
    )
  ) {
    return 'ONCHAIN_MINING';
  }
  return 'BITCOIN_MARKET';
}

export function computeCatalystImpact(
  rawText: string,
  sourcesCount: number,
  sourceName = ''
): CatalystImpactLevel {
  const t = rawText.toLowerCase();
  const s = sourceName.toLowerCase();
  const isOfficial = s.includes('federal reserve') || s.includes('sec');
  const isHighKeyword =
    /\b(fomc|rate cut|rate hike|powell|cpi\b|record inflow|record outflow|etf approval|blackrock|liquidation|flash crash|hack|exploit|ban|emergency|bank|crisis|default|tariff|war|strike|khủng hoảng|lãi suất|lạm phát|chiến sự|phong tỏa|bán tháo)\b/i.test(
      t
    );
  if (isOfficial || sourcesCount >= 3 || isHighKeyword || isMarketShock(t)) return 'HIGH';
  if (sourcesCount >= 2 || /\b(etf|bitcoin|btc|macro|yield|dxy|treasury|mining|sec|cftc)\b/i.test(t)) {
    return 'MEDIUM';
  }
  return 'LOW';
}

export function isSafeRssArticleUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_NEWS_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

function decodeBasicXmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function hasVietnameseChars(text: string): boolean {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
    text || ''
  );
}

/**
 * Parses both RSS 2.0 (<item>) and Atom (<entry>) XML feeds cleanly.
 * Exported for deterministic unit testing.
 */
export function parseFeedXml(xml: string, source: string, maxItems = 12): InstitutionalNewsItem[] {
  const items: InstitutionalNewsItem[] = [];
  if (!xml) return items;

  const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
  const blockRx = isAtom ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRx.exec(xml)) !== null && items.length < maxItems) {
    const block = match[1];
    const titleRaw =
      (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block))?.[1] || '';
    const linkRaw = isAtom
      ? (/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block))?.[1] || ''
      : (/<link[^>]*>([\s\S]*?)<\/link>/i.exec(block))?.[1] || '';
    const dateRaw =
      (/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block) ||
        /<updated[^>]*>([\s\S]*?)<\/updated>/i.exec(block) ||
        /<published[^>]*>([\s\S]*?)<\/published>/i.exec(block))?.[1] || '';
    const descRaw =
      (/<description[^>]*>([\s\S]*?)<\/description>/i.exec(block) ||
        /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(block) ||
        /<content[^>]*>([\s\S]*?)<\/content>/i.exec(block))?.[1] || '';

    const title = decodeBasicXmlEntities(titleRaw);
    const link = linkRaw.replace(/&amp;/g, "&").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
    const pubDate = decodeBasicXmlEntities(dateRaw);
    const description = decodeBasicXmlEntities(descRaw).slice(0, 240);

    if (!title || !link || !isSafeRssArticleUrl(link)) continue;
    // Allow official Federal Reserve & SEC releases directly; apply strict filter on media RSS feeds
    const isOfficialSource = /federal reserve|sec\b/i.test(source);
    if (!isOfficialSource && !passesStrictCatalystFilter(title, description)) continue;
    const parsedTime = pubDate ? new Date(pubDate).getTime() : Date.now();
    const timeMs = Number.isFinite(parsedTime) ? parsedTime : Date.now();
    const fullText = `${title} ${description}`;
    const category = classifyCatalystCategory(fullText, source);
    const sentiment = classifyNewsSentiment(fullText);
    const impactLevel = computeCatalystImpact(fullText, 1, source);

    items.push({
      id: source.startsWith('BBC ')
        ? `bbc-${new URL(link).pathname}`
        : `${source.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${items.length}-${timeMs}`,
      title,
      link,
      pubDate: pubDate || new Date(timeMs).toISOString(),
      timeMs,
      description,
      source,
      sources: [source],
      sourcesCount: 1,
      category,
      sentiment,
      impactLevel,
      risk: marketRisk(fullText, impactLevel === 'HIGH' ? 75 : impactLevel === 'MEDIUM' ? 50 : 25, [source]),
      origin: 'btc_rss',
    });
  }
  return items;
}

const TITLE_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'over',
  'amid',
  'after',
  'says',
  'said',
  'will',
  'about',
  'more',
  'than',
  'just',
  'new',
  'bitcoin',
  'btc',
  'crypto',
  'market',
  'price',
  'news',
  'report',
  'today',
]);

function titleTokens(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/(\d)[.,](\d{3})\b/g, '$1$2')
    .replace(/[^a-z0-9\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !TITLE_STOP_WORDS.has(w));
  return new Set(words);
}

function buildCorporateBuyFingerprint(text: string): string | null {
  const norm = text.toLowerCase().replace(/(\d)[.,](\d{3})\b/g, '$1$2');
  const entityMatch = norm.match(/\b(strategy|microstrategy|mstr|metaplanet|bitmine|strive|marathondigital|mara)\b/);
  const qtyMatch = norm.match(/\b(\d{2,7})\s*(btc|bitcoin|eth|ether)\b/);
  if (!entityMatch || !qtyMatch) return null;
  const entity = ['strategy', 'microstrategy', 'mstr'].includes(entityMatch[1]) ? 'strategy' : entityMatch[1];
  const asset = qtyMatch[2].startsWith('eth') ? 'eth' : 'btc';
  return `${entity}:${qtyMatch[1]}:${asset}`;
}

/**
 * Deduplicates and clusters cross-source stories covering the same headline.
 * Exported for deterministic unit testing.
 */
export function clusterCatalystNewsItems(
  rawItems: InstitutionalNewsItem[]
): InstitutionalNewsItem[] {
  const sorted = [...rawItems].sort((a, b) => b.timeMs - a.timeMs);
  const clusters: Array<{
    item: InstitutionalNewsItem;
    tokens: Set<string>;
    urlKey: string;
    buyFp: string | null;
  }> = [];

  for (const cand of sorted) {
    const urlKey = cand.link.toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '');
    const canonTitle = cand.title || cand.titleVi || '';
    const tokens = titleTokens(canonTitle);
    const buyFp = buildCorporateBuyFingerprint(canonTitle);
    let matched: (typeof clusters)[number] | undefined;

    for (const existing of clusters) {
      if (existing.urlKey === urlKey) {
        matched = existing;
        break;
      }
      if (existing.item.origin !== cand.origin) continue;
      if (Math.abs(existing.item.timeMs - cand.timeMs) > 48 * 3600_000) continue;
      if (buyFp && existing.buyFp && buyFp === existing.buyFp) {
        matched = existing;
        break;
      }
      if (Math.abs(existing.item.timeMs - cand.timeMs) > 36 * 3600_000) continue;
      if (tokens.size >= 3 && existing.tokens.size >= 3) {
        let overlap = 0;
        for (const t of tokens) {
          if (existing.tokens.has(t)) overlap++;
        }
        const jaccard = overlap / (tokens.size + existing.tokens.size - overlap);
        if (overlap >= 4 || jaccard >= 0.5) {
          matched = existing;
          break;
        }
      }
    }

    if (matched) {
      for (const s of cand.sources) {
        if (!matched.item.sources.includes(s)) {
          matched.item.sources.push(s);
        }
      }
      matched.item.sourcesCount = matched.item.sources.length;
      if (!matched.item.description && cand.description) {
        matched.item.description = cand.description;
      }
      matched.item.impactLevel = computeCatalystImpact(
        `${matched.item.title} ${matched.item.description}`,
        matched.item.sourcesCount,
        matched.item.source
      );
    } else {
      clusters.push({
        item: { ...cand, sources: [...cand.sources] },
        tokens,
        urlKey,
        buyFp,
      });
    }
  }

  return clusters.map((c) => c.item);
}

export function trimAtWordBoundary(raw: string, maxLen = 240): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLen * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[\s,.;:–—-]+$/, '')}…`;
}

export function isDomesticVnRetailGoldNoise(text: string): boolean {
  const t = String(text || '');
  if (!t) return false;
  if (/\b(?:xau|fed|fomc|btc|bitcoin|cpi|iran|israel|dxy)\b/i.test(t)) return false;
  return /\b(?:sjc|pnj|doji|bảo tín minh châu|bảo tín mạnh hải|phú quý)\b|vàng miếng|vàng nhẫn(?:\s*9999)?/i.test(t);
}

/**
 * Converts ThunderFeed `/api/v1/brief` payload into BTC-relevant macro/geopolitics catalyst items.
 */
export function convertThunderFeedBriefToCatalysts(brief: any): InstitutionalNewsItem[] {
  const out: InstitutionalNewsItem[] = [];
  const rawEvents = Array.isArray(brief?.items)
    ? brief.items
    : Array.isArray(brief?.events)
    ? brief.events
    : [];
  for (const ev of rawEvents.slice(0, 30)) {
    const title = String(ev?.title || '').trim();
    const url = String(ev?.url || '').trim();
    if (!title || !url || !isSafeRssArticleUrl(url)) continue;

    const categoryRaw = String(ev?.category || '');
    const correction = isExplicitCorrection(title);
    if (!correction && isNonAction(title)) continue;
    const summary = !correction && typeof ev?.summary === 'string' ? ev.summary.trim() : '';
    if (!correction && isDomesticVnRetailGoldNoise(`${title} ${summary}`)) continue;
    if (!correction && !passesStrictCatalystFilter(title, summary)) continue;
    const sources: string[] =
      Array.isArray(ev?.sources) && ev.sources.length > 0
        ? ev.sources.map((s: unknown) => String(s)).filter(Boolean)
        : ['ThunderFeed'];
    const sourcesCount = Math.max(sources.length, Number(ev?.sourcesCount) || 1);
    if (correction && (!ev?.id || !isVerifiedItem(sources))) continue;
    if ((correction || isMarketShock(title + ' ' + summary)) && !Number.isFinite(Date.parse(ev?.detectedAt))) continue;
    const parsedTime = ev?.detectedAt ? new Date(String(ev.detectedAt)).getTime() : Date.now();
    const timeMs = Number.isFinite(parsedTime) ? parsedTime : Date.now();
    const combined = `${title} ${summary} ${categoryRaw}`;
    const cat = classifyCatalystCategory(combined, 'ThunderFeed');
    const finalCat: CatalystCategory =
      cat === 'BITCOIN_MARKET' && /vĩ mô|lãi suất|địa chính trị|vàng|dầu|tỷ giá|macro|geopolit/i.test(combined)
        ? 'FED_MACRO'
        : cat;
    const score = Number(ev?.score) || 0;
    const impactLevel: CatalystImpactLevel =
      score >= 70 || sourcesCount >= 3 || isMarketShock(combined) ? 'HIGH' : score >= 45 || sourcesCount >= 2 ? 'MEDIUM' : 'LOW';
    const cleanDesc = trimAtWordBoundary(summary, 240);

    out.push({
      id: `tf-${String(ev?.id || out.length)}`,
      title,
      titleVi: hasVietnameseChars(title) ? title : undefined,
      link: url,
      pubDate: new Date(timeMs).toISOString(),
      timeMs,
      description: cleanDesc,
      descriptionVi: cleanDesc && hasVietnameseChars(cleanDesc) ? cleanDesc : undefined,
      source: sources[0] ? `ThunderFeed · ${sources[0]}` : 'ThunderFeed',
      sources: sources.slice(0, 5),
      sourcesCount,
      category: finalCat,
      sentiment: classifyNewsSentiment(combined),
      impactLevel,
      risk: marketRisk(title + ' ' + summary, score, sources),
      origin: 'thunderfeed',
    });
  }
  return out;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTranslationKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function evaluateBtcCatalystAxes(
  item: Pick<
    InstitutionalNewsItem,
    'title' | 'titleVi' | 'description' | 'descriptionVi' | 'category' | 'sentiment' | 'impactLevel'
  >
): CatalystQuantAxes {
  const dir: CatalystAxisBias = item.sentiment === 'BULLISH' ? 'BULLISH' : item.sentiment === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
  const opp: CatalystAxisBias = dir === 'BULLISH' ? 'BEARISH' : dir === 'BEARISH' ? 'BULLISH' : 'NEUTRAL';

  if (isMarketShock(item.title + ' ' + item.description)) {
    return {
      macroLiquidity:{bias:'NEUTRAL',noteVi:'Đối chiếu dầu Brent, vàng, DXY và lợi suất Mỹ theo thời điểm báo giá.'},
      etfInstitutional:{bias:'NEUTRAL',noteVi:'Chờ dòng vốn ETF được công bố trước khi kết luận.'},
      derivativesLeverage:{bias:'NEUTRAL',noteVi:'Kiểm tra biến động, funding và OI để đánh giá áp lực giảm đòn bẩy.'},
      onchainSupply:{bias:'NEUTRAL',noteVi:'Chưa có bằng chứng về thay đổi nguồn cung BTC từ tiêu đề.'},
      transmissionSummaryVi:'Rủi ro nguồn cung hoặc tài chính có thể làm thay đổi nhu cầu trú ẩn và đòn bẩy BTC. Cần đối chiếu giá thực tế.'
    };
  }
  switch (item.category) {
    case 'FED_MACRO':
      return {
        macroLiquidity: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Tín hiệu nới lỏng hoặc hạ nhiệt lạm phát hỗ trợ thanh khoản ròng Fed & tài sản rủi ro.'
              : dir === 'BEARISH'
              ? 'Rủi ro lãi suất neo cao/thắt chặt thanh khoản USD tạo sức ép lên hệ số định giá BTC.'
              : 'Theo dõi tác động gián tiếp lên lợi suất US 10Y, DXY và thanh khoản ròng Fed.',
        },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Dòng tiền tổ chức thường tăng phân bổ Spot ETF khi điều kiện tài chính nới lỏng.'
              : dir === 'BEARISH'
              ? 'Rủi ro chững lại hoặc rút ròng ngắn hạn trên các quỹ Spot ETF Mỹ.'
              : 'Phụ thuộc vào phản ứng của chứng khoán Mỹ (S&P 500) sau thông tin vĩ mô.',
        },
        derivativesLeverage: {
          bias: item.impactLevel === 'HIGH' ? 'NEUTRAL' : dir,
          noteVi:
            item.impactLevel === 'HIGH'
              ? 'Tin vĩ mô tác động mạnh thường gây quét thanh lý 2 đầu trước khi hình thành xu hướng.'
              : 'Tác động đòn bẩy vừa phải; đối chiếu Funding 8h và DVOL.',
        },
        onchainSupply: {
          bias: 'NEUTRAL',
          noteVi: 'Tác động chậm hơn tới hành vi ví dài hạn (LTH); cần kiểm chứng qua giá vốn STH.',
        },
        transmissionSummaryVi:
          'Truyền dẫn từ chính sách tiền tệ & thanh khoản USD → lợi suất trái phiếu Mỹ → khẩu vị rủi ro của dòng tiền Spot ETF và phái sinh BTC.',
      };
    case 'ETF_INSTITUTIONAL':
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Không thay đổi trực tiếp bảng cân đối Fed nhưng phản ánh nhu cầu tài sản thay thế USD.' },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Lực cầu tổ chức trực tiếp hấp thụ nguồn cung lưu thông (~450 BTC/ngày sau Halving).'
              : dir === 'BEARISH'
              ? 'Áp lực rút ròng từ ETF tạo nguồn cung thực trực tiếp trên thị trường giao ngay.'
              : 'Cần xác nhận số liệu dòng tiền ròng cuối phiên Mỹ từ bảng theo dõi ETF.',
        },
        derivativesLeverage: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Dòng vốn Spot bền vững giúp giảm sự phụ thuộc vào đòn bẩy Perpetual.'
              : dir === 'BEARISH'
              ? 'Rủi ro basis thu hẹp và các vị thế Long đòn bẩy cao bị xả hàng.'
              : 'Giữ kỷ luật theo dõi tỷ lệ chênh lệch Futures Basis.',
        },
        onchainSupply: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Bồi đắp xu hướng rút BTC khỏi sàn giao dịch vào lưu ký tổ chức.'
              : 'Tăng lượng BTC luân chuyển qua ví lưu ký thanh khoản cao.',
        },
        transmissionSummaryVi:
          'Dòng vốn ETF và kho bạc doanh nghiệp tác động trực tiếp nhất tới cân bằng cung–cầu giao ngay (Spot) và cấu trúc hỗ trợ dài hạn của Bitcoin.',
      };
    case 'REGULATION_SEC':
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Tác động pháp lý tập trung vào kênh tiếp cận vốn thay vì lãi suất cơ bản.' },
        etfInstitutional: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Rõ ràng pháp lý mở đường cho ngân hàng và quỹ hưu trí tham gia lưu ký.'
              : dir === 'BEARISH'
              ? 'Bất định pháp lý khiến các tổ chức lớn tạm hoãn mở rộng quy mô phân bổ.'
              : 'Chờ văn bản hướng dẫn thi hành hoặc phán quyết chính thức tiếp theo.',
        },
        derivativesLeverage: {
          bias: item.impactLevel === 'HIGH' ? opp : 'NEUTRAL',
          noteVi: 'Tin pháp lý bất ngờ thường nâng biến động ngụ ý (IV / DVOL) ngắn hạn.',
        },
        onchainSupply: {
          bias: 'NEUTRAL',
          noteVi: 'Thúc đẩy tự lưu ký hoặc dịch chuyển thanh khoản giữa các sàn theo khu vực pháp lý.',
        },
        transmissionSummaryVi:
          'Yếu tố pháp lý định hình biên độ chấp nhận của tổ chức tài chính truyền thống và mức phí rủi ro tuân thủ đối với thị trường crypto.',
      };
    case 'ONCHAIN_MINING':
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Yếu tố nội tại mạng lưới Bitcoin, độc lập với chu kỳ lãi suất ngắn hạn.' },
        etfInstitutional: { bias: 'NEUTRAL', noteVi: 'Cung cấp bối cảnh sức khỏe hạ tầng bảo mật cho nhà đầu tư dài hạn.' },
        derivativesLeverage: { bias: 'NEUTRAL', noteVi: 'Ít gây biến động thanh lý tức thời trừ khi xảy ra áp lực bán thợ đào diện rộng.' },
        onchainSupply: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Củng cố bảo mật mạng lưới, Hash Ribbons hoặc giảm áp lực phát hành thợ đào.'
              : dir === 'BEARISH'
              ? 'Rủi ro áp lực bán ngắn hạn từ thợ đào hoặc tắc nghẽn phí giao dịch mempool.'
              : 'Theo dõi độ khó khai thác (Difficulty) và doanh thu phát hành ngày (Puell).',
        },
        transmissionSummaryVi:
          'Tác động nền tảng tới áp lực bán của thợ đào (~3.150 BTC/tuần), chi phí sản xuất biên và sức khỏe bảo mật mạng lưới Bitcoin.',
      };
    default:
      return {
        macroLiquidity: { bias: 'NEUTRAL', noteVi: 'Diễn biến nội tại thị trường BTC; đối chiếu chéo với DXY và VIX.' },
        etfInstitutional: { bias: dir, noteVi: 'Ảnh hưởng tâm lý ngắn hạn tới dòng tiền giao dịch phiên Mỹ.' },
        derivativesLeverage: {
          bias: dir,
          noteVi:
            dir === 'BULLISH'
              ? 'Cần kiểm tra xem đà tăng dẫn dắt bởi Spot hay đòn bẩy Long quá nóng.'
              : dir === 'BEARISH'
              ? 'Quan sát tín hiệu xả đòn bẩy (OI giảm, Funding nén) để tìm điểm cân bằng.'
              : 'Theo dõi Open Interest đa sàn Live và cụm thanh lý gần giá Spot.',
        },
        onchainSupply: { bias: 'NEUTRAL', noteVi: 'Đối chiếu với MVRV và giá vốn nhóm nắm giữ ngắn hạn (STH).' },
        transmissionSummaryVi: (() => {
          const titleShort = (item.titleVi || item.title || '').slice(0, 72);
          if (dir === 'BULLISH') {
            return `Tín hiệu tích cực ngắn hạn xoay quanh "${titleShort}" — cần xác nhận bằng dòng tiền ETF & Spot trước khi mở rộng vị thế.`;
          }
          if (dir === 'BEARISH') {
            return `Áp lực rủi ro ngắn hạn từ "${titleShort}" — theo dõi OI/Funding và hỗ trợ Realized Price khi thị trường phản ứng.`;
          }
          return `Chưa đủ xung lực rõ rệt từ "${titleShort}" — giữ trạng thái quan sát cùng biến động DXY, lợi suất thực và dòng tiền Spot.`;
        })(),
      };
  }
}

interface CachedTrEntry {
  titleVi: string;
  descriptionVi?: string;
  ts: number;
}

export function sanitizeTranslatedHeadlineVi(origEn: string, translatedVi: string): string | null {
  const orig = String(origEn || '').trim();
  const vi = String(translatedVi || '').trim();
  if (!vi || !hasVietnameseChars(vi)) return null;

  // Polarity guard: reject blatant semantic inversions (e.g. "bullish" translated as "tồi tệ")
  const hasBullish = /\bbullish\b/i.test(orig) && !/\b(?:not|never|less|no longer|hardly)\s+bullish\b/i.test(orig);
  if (hasBullish && /(tồi tệ|xấu cho bitcoin|tiêu cực cho bitcoin|giảm giá mạnh)/i.test(vi)) {
    return null;
  }
  const hasBearish = /\bbearish\b/i.test(orig) && !/\b(?:not|never|less|no longer)\s+bearish\b/i.test(orig);
  if (hasBearish && /(rất tích cực|tốt cho bitcoin|tăng giá mạnh|lạc quan cho bitcoin)/i.test(vi)) {
    return null;
  }

  // Proper-noun guard for crypto L2 / protocol names commonly mangled by MT
  let fixed = vi;
  if (/\bBase\b/.test(orig) && /\bArbitrum\b/i.test(orig)) {
    fixed = fixed.replace(/cơ sở và trọng tài/gi, 'Base và Arbitrum');
  }
  if (/\bArbitrum\b/i.test(orig)) {
    fixed = fixed.replace(/\btrọng tài\b/gi, 'Arbitrum');
  }
  if (/\bBase\b/.test(orig) && /mạng lưới cơ sở/i.test(fixed)) {
    fixed = fixed.replace(/mạng lưới cơ sở/gi, 'mạng lưới Base');
  }
  // Proper-noun & financial-idiom guards for Strategy (MSTR) and "rally"
  if (/\b(Strategy|MSTR)\b/i.test(orig) || /Chiến lược\s*\(\s*MSTR\s*\)/i.test(fixed)) {
    fixed = fixed
      .replace(/Chiến lược\s*\(\s*MSTR\s*\)/gi, 'Strategy (MSTR)')
      .replace(
        /Chiến lược(?=\s+(?:mua|tích lũy|bán|của|nắm giữ|huy động|phát hành|đầu tư|chi|chi tiêu|nâng|mở rộng|công bố|cho biết|tiếp tục|tăng|giảm|đẩy|rót|bổ sung|gọi vốn|đạt|chốt|triển khai|dự kiến|báo cáo)\b)/gi,
        'Strategy'
      );
    if (/^Strategy\b/.test(orig) && /^Chiến lược\b/.test(fixed)) {
      fixed = fixed.replace(/^Chiến lược\b/, 'Strategy');
    }
  }
  if ((/\brall(?:y|ies|ied|ying)\b/i.test(orig) || (!/\bprotest/i.test(orig) && /\bbiểu tình\b/i.test(fixed)))) {
    fixed = fixed
      .replace(/cuộc\s+biểu\s+tình/gi, 'nhịp tăng')
      .replace(/(?<![\p{L}\p{N}])biểu\s+tình(?![\p{L}\p{N}])/giu, 'nhịp tăng');
  }
  if (/\bpower\s+games?\b/i.test(orig) || /trò\s+chơi\s+điện/i.test(fixed)) {
    fixed = fixed.replace(/trò\s+chơi\s+điện(?:\s+lực)?/gi, 'cuộc chơi quyền lực');
  }
  return fixed.slice(0, 160);
}

async function translateItemsWithWorkersAi(
  items: InstitutionalNewsItem[],
  ai?: Ai,
  db?: D1Database,
  options?: { skipAiCall?: boolean }
): Promise<InstitutionalNewsItem[]> {
  if (items.length === 0) return items;

  const dictCached = db
    ? await readD1EdgeCache<Record<string, CachedTrEntry>>(db, NEWS_TR_DICT_CACHE_KEY).catch(() => null)
    : null;
  const dict: Record<string, CachedTrEntry> =
    dictCached?.data && typeof dictCached.data === 'object' ? { ...dictCached.data } : {};
  let dictDirty = false;

  const next = items.map((item) => {
    if (item.origin !== 'btc_rss') return item;
    const key = normalizeTranslationKey(item.title);
    const hit = dict[key];
    if (hit?.titleVi) {
      const cleanTitleVi = sanitizeTranslatedHeadlineVi(item.title, hit.titleVi) || hit.titleVi;
      const cleanDescVi = hit.descriptionVi
        ? sanitizeTranslatedHeadlineVi(item.description, hit.descriptionVi) || hit.descriptionVi
        : hit.descriptionVi;
      return {
        ...item,
        titleVi: item.titleVi ? sanitizeTranslatedHeadlineVi(item.title, item.titleVi) || item.titleVi : cleanTitleVi,
        descriptionVi: item.descriptionVi
          ? sanitizeTranslatedHeadlineVi(item.description, item.descriptionVi) || item.descriptionVi
          : cleanDescVi,
      };
    }
    return item;
  });

  if (!ai || options?.skipAiCall) return next;

  const targets = next
    .map((item, idx) => ({ item, idx }))
    .filter(
      ({ item }) =>
        item.origin === 'btc_rss' &&
        (!item.titleVi || (!item.descriptionVi && item.description && item.description.length > 15)) &&
        !hasVietnameseChars(item.title)
    )
    .slice(0, 8);

  const runAiWithTimeout = async <T,>(promise: Promise<T>, ms = 4500): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('AI_TRANSLATE_TIMEOUT')), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  if (targets.length > 0) {
    const sys = [
      'Bạn là biên tập viên tài chính Bitcoin & Vĩ mô chuyên nghiệp.',
      'Dịch chính xác tiêu đề (vi) và tóm tắt ngắn 1 câu (descVi) từ tiếng Anh sang tiếng Việt tự nhiên, KHÔNG ĐẢO NGHĨA (bullish = tích cực/tăng giá, bearish = tiêu cực/giảm giá).',
      'Giữ NGUYÊN tên riêng mạng lưới/giao thức/tổ chức: Strategy, MSTR, Base, Arbitrum, Optimism, Solana, Ethereum, Tripwire, Waystone, Hyperliquid, Deribit, MicroStrategy, BlackRock, UTXO Management (TUYỆT ĐỐI không dịch Strategy thành "Chiến lược").',
      'Thuật ngữ chuẩn: "Spot Bitcoin ETF" -> "ETF Bitcoin giao ngay", "rally" -> "nhịp tăng" (TUYỆT ĐỐI không dịch là "cuộc biểu tình"), "Funding Rate" -> "Funding Rate", "liquidation" -> "thanh lý đòn bẩy", "hawkish" -> "diều hâu", "dovish" -> "ôn hòa", "Fed" -> "Fed", "SEC" -> "SEC".',
      'Trả về DUY NHẤT JSON: {"items":[{"idx":0,"vi":"...","descVi":"..."}]}',
    ].join('\n');

    // Bounded to at most 2 small chunks of 4 (<= 8 headlines/tick) so cron never hits CPU/neuron ceilings
    let primaryAiFailed = false;
    for (let offset = 0; offset < targets.length; offset += 4) {
      const chunk = targets.slice(offset, offset + 4);
      try {
        const userLines = chunk.map(({ item }, i) => {
          const cleanTitle = (item.title || '').replace(/<[^>]*>/g, ' ').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
          const desc = (item.description || '').replace(/<[^>]*>/g, ' ').replace(/"/g, "'").replace(/\s+/g, ' ').trim().slice(0, 200);
          return `[${i}] TITLE: ${cleanTitle}${desc ? ` | DESC: ${desc}` : ''}`;
        });
        const resp: any = await runAiWithTimeout(
          ai.run('@cf/meta/llama-3.1-8b-instruct-fast', {
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: userLines.join('\n') },
            ],
            max_tokens: 900,
            temperature: 0.1,
          }),
          5000
        );

        const rawText = String(
          typeof resp === 'string' ? resp : resp?.response || resp?.result?.response || ''
        ).replace(/```(?:json)?/gi, '');
        const objMatch = rawText.match(/\{[\s\S]*\}/);
        if (objMatch) {
          const parsed = JSON.parse(objMatch[0]);
          const list: Array<{ idx?: number; vi?: string; descVi?: string }> = Array.isArray(parsed?.items)
            ? parsed.items
            : [];
          for (const entry of list) {
            const i = Number(entry?.idx);
            const vi = typeof entry?.vi === 'string' ? entry.vi.trim() : '';
            const descVi = typeof entry?.descVi === 'string' ? entry.descVi.trim() : '';
            if (!Number.isInteger(i) || i < 0 || i >= chunk.length) continue;
            const origIdx = chunk[i].idx;
            const prevItem = next[origIdx];
            const cleanTitleVi = sanitizeTranslatedHeadlineVi(prevItem.title, vi) || prevItem.titleVi;
            const cleanDescVi = descVi && hasVietnameseChars(descVi) ? (sanitizeTranslatedHeadlineVi(prevItem.description, descVi) || descVi.slice(0, 280)) : prevItem.descriptionVi;
            if (cleanTitleVi) {
              next[origIdx] = { ...prevItem, titleVi: cleanTitleVi, descriptionVi: cleanDescVi };
              const k = normalizeTranslationKey(prevItem.title);
              dict[k] = { titleVi: cleanTitleVi, descriptionVi: cleanDescVi, ts: Date.now() };
              dictDirty = true;
            }
          }
        }
      } catch {
        primaryAiFailed = true;
      }
    }

    // Retry up to 2 untranslated titles with a compact single-headline prompt ONLY when primary AI succeeded
    const missing = !primaryAiFailed
      ? targets.filter(({ idx }) => !next[idx].titleVi).slice(0, 2)
      : [];
    if (missing.length > 0) {
      await runInBatches(
        missing.map(({ item, idx }) => async () => {
          try {
            const mtResp: any = await runAiWithTimeout(
              ai.run('@cf/meta/llama-3.1-8b-instruct-fast', {
                messages: [
                  {
                    role: 'system',
                    content:
                      'Dịch tiêu đề tin tài chính BTC/vĩ mô sang tiếng Việt tự nhiên, ngắn gọn. Chỉ trả về DUY NHẤT câu tiếng Việt đã dịch, giữ nguyên tên riêng tổ chức/giao thức (Strategy, BlackRock, Fed, SEC, Deribit, Hyperliquid).',
                  },
                  { role: 'user', content: item.title },
                ],
                max_tokens: 120,
                temperature: 0.1,
              }),
              4000
            );
            const vi = String(
              typeof mtResp === 'string'
                ? mtResp
                : mtResp?.response || mtResp?.result?.response || ''
            )
              .replace(/^["'\s]+|["'\s]+$/g, '')
              .trim();
            if (vi && hasVietnameseChars(vi)) {
              const descVi = next[idx].descriptionVi;
              const cleanVi = sanitizeTranslatedHeadlineVi(item.title, vi);
              if (cleanVi) {
                next[idx] = { ...next[idx], titleVi: cleanVi, descriptionVi: descVi };
                dict[normalizeTranslationKey(item.title)] = { titleVi: cleanVi, descriptionVi: descVi, ts: Date.now() };
                dictDirty = true;
              }
            }
          } catch {
            // Keep original English gracefully
          }
        }),
        2
      );
    }
  }

  if (db && dictDirty) {
    // Trim dict to 250 most recent entries to stay compact in D1
    const entries = Object.entries(dict)
      .sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0))
      .slice(0, 250);
    await writeD1EdgeCache(db, NEWS_TR_DICT_CACHE_KEY, Object.fromEntries(entries)).catch(() => {});
  }

  return next;
}

export async function refreshInstitutionalNewsFeed(
  db?: D1Database,
  ai?: Ai,
  thunderfeedService?: Fetcher,
  options?: { skipAiTranslation?: boolean }
): Promise<InstitutionalNewsItem[]> {
  const fetchTasks = [
    ...RSS_SOURCES.map((src) => async () => {
      try {
        const res = await fetchWithTimeout(
          src.url,
          { headers: { 'User-Agent': 'BTCMacroTerminal/6.1 (+https://btc.thunderkill016.workers.dev)' } },
          4000
        );
        if (!res.ok) return [] as InstitutionalNewsItem[];
        const xml = await res.text();
        return parseFeedXml(xml, src.name, 10);
      } catch {
        return [] as InstitutionalNewsItem[];
      }
    }),
    async () => {
      try {
        const res =
          thunderfeedService && typeof thunderfeedService.fetch === 'function'
            ? await thunderfeedService.fetch('https://thunderfeed.internal/api/v1/brief?limit=30', {
                headers: { Accept: 'application/json' },
              })
            : await fetchWithTimeout(
                THUNDERFEED_BRIEF_URL,
                { headers: { Accept: 'application/json', 'User-Agent': 'BTCMacroTerminal/6.1' } },
                4000
              );
        if (!res.ok) return [] as InstitutionalNewsItem[];
        const brief = await res.json();
        if (db && brief && typeof brief === 'object') {
          await writeD1EdgeCache(db, THUNDERFEED_BRIDGE_CACHE_KEY, brief).catch(() => {});
        }
        return convertThunderFeedBriefToCatalysts(brief);
      } catch {
        return [] as InstitutionalNewsItem[];
      }
    },
  ];

  // Bounded batches of <= 4 concurrent outbound sockets (Cloudflare Workers 6-socket cap)
  const batchResults = await runInBatches(fetchTasks, 4);
  const flat: InstitutionalNewsItem[] = [];
  for (const list of batchResults) {
    if (Array.isArray(list)) flat.push(...list);
  }

  const current = db ? await activeNews(db,flat) : flat.filter(i=>!isExplicitCorrection(i.title));
  const allClustered = clusterCatalystNewsItems(current.filter(i=>!isNonAction(i.title)));
  for (const i of allClustered) {
    i.risk = marketRisk(i.title + ' ' + i.description, i.risk?.score ?? 0, i.sources);
  }
  allClustered.sort((a,b) => Number(!!b.risk?.shock) - Number(!!a.risk?.shock));
  // Reserve balanced slots so high-volume English RSS never evicts ThunderFeed Vietnamese macro events
  const tfItems = allClustered.filter((i) => i.origin === 'thunderfeed').slice(0, 12);
  const rssItems = allClustered.filter((i) => i.origin === 'btc_rss').slice(0, 40 - tfItems.length);
  const balanced = [...tfItems, ...rssItems].sort((a, b) => b.timeMs - a.timeMs);

  // Persist fresh RSS + ThunderFeed items to D1 FIRST so news freshness NEVER stalls if AI translation fails/times out
  const baselineEnriched = balanced.map((item) => ({
    ...item,
    quantAxes: evaluateBtcCatalystAxes(item),
  }));
  if (db && baselineEnriched.length > 0 && !options?.skipAiTranslation) {
    await writeD1EdgeCache(db, NEWS_CACHE_KEY, baselineEnriched).catch(() => {});
  }

  // Always hydrate cached Vietnamese translations from D1 dictionary (0ms, zero AI neurons),
  // skipping only the Workers AI call itself on cold HTTP misses.
  const translated = await translateItemsWithWorkersAi(balanced, ai, db, {
    skipAiCall: options?.skipAiTranslation,
  }).catch(() => balanced);
  const enriched = translated.map((item) => ({
    ...item,
    quantAxes: evaluateBtcCatalystAxes(item),
  }));

  if (db && (enriched.length > 0 || current.length < flat.length)) {
    await writeD1EdgeCache(db, NEWS_CACHE_KEY, enriched).catch(() => {});
  }
  return enriched;
}

export function normalizeInstitutionalNewsItem(item: InstitutionalNewsItem): InstitutionalNewsItem {
  const nextSentiment = classifyNewsSentiment(
    `${item.title || ''} ${item.description || ''} ${item.titleVi || ''}`
  );
  const nextCategory = classifyCatalystCategory(
    `${item.title || ''} ${item.description || ''}`,
    item.source || ''
  );
  const nextTitleVi = item.titleVi
    ? sanitizeTranslatedHeadlineVi(item.title, item.titleVi) || item.titleVi
    : item.titleVi;
  const nextDescVi = item.descriptionVi
    ? sanitizeTranslatedHeadlineVi(item.description, item.descriptionVi) || item.descriptionVi
    : item.descriptionVi;
  if (
    nextSentiment === item.sentiment &&
    nextCategory === item.category &&
    nextTitleVi === item.titleVi &&
    nextDescVi === item.descriptionVi
  ) {
    return item;
  }
  const patched: InstitutionalNewsItem = {
    ...item,
    sentiment: nextSentiment,
    category: nextCategory,
    titleVi: nextTitleVi,
    descriptionVi: nextDescVi,
  };
  return nextSentiment !== item.sentiment || nextCategory !== item.category
    ? { ...patched, quantAxes: evaluateBtcCatalystAxes(patched) }
    : patched;
}

export function normalizeInstitutionalNewsList(items: InstitutionalNewsItem[]): InstitutionalNewsItem[] {
  if (!Array.isArray(items)) return [];
  const filtered = items
    .map(normalizeInstitutionalNewsItem)
    .filter((item) =>
      passesStrictCatalystFilter(
        `${item.title || ''} ${item.titleVi || ''}`,
        `${item.description || ''} ${item.descriptionVi || ''}`
      )
    );
  return clusterCatalystNewsItems(filtered);
}

export function filterNewsItems(
  items: InstitutionalNewsItem[],
  requestUrl?: URL
): InstitutionalNewsItem[] {
  const cleaned = normalizeInstitutionalNewsList(items);
  if (!requestUrl) return cleaned;
  const cat = (requestUrl.searchParams.get('category') || '').trim().toUpperCase();
  const origin = (requestUrl.searchParams.get('origin') || '').trim().toLowerCase();
  const source = (requestUrl.searchParams.get('source') || '').trim().toLowerCase();
  const q = (requestUrl.searchParams.get('q') || '').trim().toLowerCase();
  const limitRaw = Number(requestUrl.searchParams.get('limit') || '40');
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 40;

  return cleaned
    .filter((item) => {
      if (cat && cat !== 'ALL' && item.category !== cat) return false;
      if (origin && origin !== 'all' && item.origin !== origin) return false;
      if (source && !item.sources.some((s) => s.toLowerCase().includes(source)) && !item.source.toLowerCase().includes(source)) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.titleVi || ''} ${item.description} ${item.source} ${item.sources.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit);
}

export async function handleNewsFeedRequest(
  corsHeaders: Record<string, string>,
  db?: D1Database,
  ai?: Ai,
  requestUrl?: URL,
  thunderfeedService?: Fetcher
): Promise<Response> {
  try {
    let staleFallback: InstitutionalNewsItem[] | null = null;
    if (db) {
      const cached = await readD1EdgeCache<InstitutionalNewsItem[]>(db, NEWS_CACHE_KEY);
      if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
        if (Date.now() - cached.updatedAt < NEWS_TTL_MS) {
          const filtered = filterNewsItems(cached.data, requestUrl);
          return new Response(JSON.stringify(filtered), {
            headers: {
              ...corsHeaders,
              'Cache-Control': 'public, max-age=180',
              'X-Cache-Status': 'D1-HIT',
            },
          });
        }
        staleFallback = cached.data;
      }
    }

    if (staleFallback) {
      // Serve Last-Known-Good immediately so HTTP /api/news never blocks on RSS/AI cold refresh (cron updates D1 every 10m)
      const filtered = filterNewsItems(staleFallback, requestUrl);
      return new Response(JSON.stringify(filtered), {
        headers: {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=60',
          'X-Cache-Status': 'D1-STALE-LKG',
        },
      });
    }

    const items = await refreshInstitutionalNewsFeed(db, ai, thunderfeedService, {
      skipAiTranslation: true,
    });
    const filtered = filterNewsItems(items, requestUrl);
    return new Response(JSON.stringify(filtered), {
      headers: {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=180',
        'X-Cache-Status': 'MISS-FAST',
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'News feed error' }), {
      status: 500,
      headers: corsHeaders,
    });
  }
}
