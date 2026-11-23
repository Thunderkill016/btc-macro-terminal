
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { runInBatches } from '../core/security';

const NEWS_CACHE_KEY = 'news_feed_v2';
const NEWS_TTL_MS = 10 * 60_000;

export function classifyNewsSentiment(rawText: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const fullText = String(rawText || '').toLowerCase();
  let sentimentScore = 0;
  if (/\b(record outflow|largest outflow|heavy outflow|net outflow|flash crash|market crash|sell-off|selloff|price drop)\b/i.test(fullText)) {
    sentimentScore -= 3;
  }
  if (/\b(record inflow|net inflow|all-time high|etf approval|rate cut|institutional buying|strategic reserve)\b/i.test(fullText)) {
    sentimentScore += 3;
  }
  if (/\b(surge|surges|jump|jumps|inflow|inflows|accumulat\w*|profit|gain|gains|bull|bullish|breakthrough|rally|rallies|approval|rise|rises|ath|soar|soars|breakout|boost)\b/i.test(fullText)) {
    sentimentScore += 1;
  }
  if (/\b(drop|drops|crash|crashes|dump|dumps|outflow|outflows|fear|ban|bans|banned|lawsuit|hack|hacked|exploit|plunge|plunges|hike|hikes|liquidat\w*|panic|collapse|recession|decline|declines|slump|loss|losses)\b/i.test(fullText)) {
    sentimentScore -= 1;
  }
  return sentimentScore >= 1 ? 'BULLISH' : sentimentScore <= -1 ? 'BEARISH' : 'NEUTRAL';
}

export function isSafeRssArticleUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'cointelegraph.com' ||
      host.endsWith('.cointelegraph.com') ||
      host === 'bitcoinmagazine.com' ||
      host.endsWith('.bitcoinmagazine.com')
    );
  } catch {
    return false;
  }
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

export async function handleNewsFeedRequest(
  corsHeaders: Record<string, string>,
  db?: D1Database
): Promise<Response> {
  try {
    // Serve from D1 cache when fresh to avoid repeatedly calling Google Translate & RSS
    if (db) {
      const cached = await readD1EdgeCache<any[]>(db, NEWS_CACHE_KEY);
      if (cached && Array.isArray(cached.data) && cached.data.length > 0 && Date.now() - cached.updatedAt < NEWS_TTL_MS) {
        return new Response(JSON.stringify(cached.data), {
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=180',
            'X-Cache-Status': 'D1-HIT',
          },
        });
      }
    }

    const [ctRes, bmRes] = await Promise.allSettled([
      fetchWithTimeout(
        'https://cointelegraph.com/rss/tag/bitcoin',
        { headers: { 'User-Agent': 'CloudflareWorker-BTCTerminal' } },
        4500
      ),
      fetchWithTimeout(
        'https://bitcoinmagazine.com/.rss/full/',
        { headers: { 'User-Agent': 'CloudflareWorker-BTCTerminal' } },
        4500
      ),
    ]);

        const ctXml = ctRes.status === 'fulfilled' && ctRes.value.ok ? await ctRes.value.text() : '';
        const bmXml = bmRes.status === 'fulfilled' && bmRes.value.ok ? await bmRes.value.text() : '';

        function parseRss(xml: string, source: string) {
          const items: any[] = [];
          if (!xml) return items;
          const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
          let match;

          while ((match = itemRegex.exec(xml)) !== null && items.length < 15) {
            const itemStr = match[1];
            let title =
              (/<title><!\[CDATA\[(.*?)\]\]><\/title>/i.exec(itemStr) ||
                /<title>(.*?)<\/title>/i.exec(itemStr))?.[1]?.trim() || '';
            let link =
              (/<link><!\[CDATA\[(.*?)\]\]><\/link>/i.exec(itemStr) ||
                /<link>(.*?)<\/link>/i.exec(itemStr))?.[1]?.trim() || '';
            const pubDate = (/<pubDate>(.*?)<\/pubDate>/i.exec(itemStr))?.[1]?.trim() || '';
            let desc =
              (/<description><!\[CDATA\[(.*?)\]\]><\/description>/i.exec(itemStr) ||
                /<description>(.*?)<\/description>/i.exec(itemStr))?.[1]
                ?.replace(/<[^>]*>/g, '')
                .trim() || '';

            link = link.replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim();
            title = title.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

            if (title && link && isSafeRssArticleUrl(link)) {
              const fullText = (title + ' ' + desc).toLowerCase();

              // Categorize into 4 Institutional Pillars
              let category = 'BITCOIN_MARKET';
              if (/fed|federal reserve|powell|cpi|inflation|rate cut|rate hike|yield|treasury|macro|dollar|dxy|recession|liquidity/i.test(fullText)) {
                category = 'FED_MACRO';
              } else if (/etf|blackrock|fidelity|ibit|inflow|outflow|institutional|saylor|microstrategy|sec|spot btc/i.test(fullText)) {
                category = 'ETF_INSTITUTIONAL';
              } else if (/hashrate|mempool|sat\/vb|mining|miner|difficulty|halving|utxo|ordinals|node|fee/i.test(fullText)) {
                category = 'ONCHAIN_MINING';
              }

              // Net-weighted Sentiment Classification (avoids false positives on e.g. "record outflow")
              const sentiment = classifyNewsSentiment(fullText);

              items.push({
                id: `${source.toLowerCase().replace(/\s+/g, '-')}-${items.length}-${pubDate ? new Date(pubDate).getTime() : Date.now()}`,
                title,
                link,
                pubDate,
                timeMs: pubDate ? new Date(pubDate).getTime() : Date.now(),
                description: desc.slice(0, 200),
                source,
                category,
                sentiment,
              });
            }
          }
          return items;
        }

        const ctItems = parseRss(ctXml, 'Cointelegraph');
        const bmItems = parseRss(bmXml, 'Bitcoin Magazine');
        const combined = [...ctItems, ...bmItems]
          .sort((a, b) => b.timeMs - a.timeMs)
          .slice(0, 16);

        // Translate headlines in bounded batches of <= 4 sockets with strict 3.5s timeouts
        // (honors Cloudflare Workers' 6-connection concurrent outbound cap)
        const translatedItems = await runInBatches(
          combined.map((item) => async () => {
            try {
              const transRes = await fetchWithTimeout(
                `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=${encodeURIComponent(item.title)}`,
                {},
                3500
              );
              if (transRes.ok) {
                const transJson: any = await transRes.json();
                if (Array.isArray(transJson) && Array.isArray(transJson[0])) {
                  const titleVi = transJson[0].map((p: any) => p[0]).join('');
                  return { ...item, titleVi };
                }
              }
            } catch {}
            return item;
          }),
          4
        );

        if (db && translatedItems.length > 0) {
          await writeD1EdgeCache(db, NEWS_CACHE_KEY, translatedItems);
        }

        return new Response(JSON.stringify(translatedItems), {
          headers: {
            ...corsHeaders,
            'Cache-Control': 'public, max-age=180', // 3 minutes edge cache
            'X-Cache-Status': 'MISS',
          },
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: corsHeaders,
        });
      }
}
