import type { SsotAiSnapshot } from '../shared/ssotSnapshot';
import { buildAiSystemPrompt } from './systemPrompt';

export interface WorkerAiBindingEnv {
  AI: { run: (model: string, input: Record<string, unknown>) => Promise<any> };
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`TIMEOUT:${label}:${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

export function buildDeterministicSsotReply(
  ssot: SsotAiSnapshot,
  locale: 'vi' | 'en' = 'vi',
  mode: 'simple' | 'pro' = 'pro'
): string {
  const { tiers, liquidityClusters: liq, macro } = ssot;
  const longText =
    liq.downsideLongLiqUsd != null
      ? `$${liq.downsideLongLiqUsd.toLocaleString('en-US')}`
      : '--';
  const shortText =
    liq.upsideShortLiqUsd != null
      ? `$${liq.upsideShortLiqUsd.toLocaleString('en-US')}`
      : '--';
  const us10yText = macro.us10yPct != null ? `${macro.us10yPct}%` : '--';
  const dvolText = macro.dvolPct != null ? `${macro.dvolPct}%` : '--';
  const etfText =
    macro.etf7dNetFlowM != null ? `${macro.etf7dNetFlowM}M` : '--';

  if (locale === 'en') {
    const invListEn = ssot.activeInvalidations.length
      ? ssot.activeInvalidations.map((x, i) => `${i + 1}. ${x}`).join('\n')
      : 'No active invalidations triggered.';
    return [
      `⚡ **Instant SSOT Fallback (Workers AI busy):**`,
      ...(ssot.activeChartContext
        ? [
            `- **Active Chart (${ssot.activeChartContext.chartTitle}):** \`${ssot.activeChartContext.metricName}\` = **${ssot.activeChartContext.metricValue}** (\`${ssot.activeChartContext.timeframe}\`)`,
          ]
        : []),
      `- **Live Spot:** $${ssot.liveSpotUsd.toLocaleString('en-US')} · **Score:** ${ssot.confluenceScore}/100 · **MVRV:** ${ssot.mvrv}×`,
      `- **Hard Gate Brake:** **${ssot.effectiveMultiplier}×** (${ssot.hardGateActive ? 'Defensive Lock Active' : 'Normal'}) · **Period Budget:** **$${ssot.weeklyBudgetUsd}**`,
      `- **3-Tier Exact Split:** Spot $${tiers.spotNow.usd} (@ $${tiers.spotNow.price.toLocaleString('en-US')}) · Dip Limit $${tiers.limitPullback.usd} (@ $${tiers.limitPullback.price.toLocaleString('en-US')}) · Deep Floor $${tiers.limitDeepFloor.usd} (@ $${tiers.limitDeepFloor.price.toLocaleString('en-US')})`,
      `- **Liquidity Magnets:** Downside Long sweep **${longText}** · Upside Short squeeze **${shortText}**`,
      `- **Macro & Risk:** US10Y **${us10yText}** · DVOL **${dvolText}** · ETF 7D **${etfText}** · ${ssot.banLeverage ? '**0% Leverage / Ban Margin & Futures**' : 'Low leverage'}`,
      `\n**Active Invalidations:**\n${invListEn}`,
    ].join('\n');
  }

  const invList = ssot.activeInvalidations.length
    ? ssot.activeInvalidations.map((x, i) => `${i + 1}. ${x}`).join('\n')
    : 'Chưa có điều kiện vô hiệu nào kích hoạt.';

  if (mode === 'simple') {
    return [
      `⚡ **Tóm tắt nhanh từ dữ liệu trực tiếp (AI đám mây đang quá tải):**`,
      ...(ssot.activeChartContext
        ? [
            `- **Biểu đồ bạn đang xem:** ${ssot.activeChartContext.metricName} = **${ssot.activeChartContext.metricValue}** (khung ${ssot.activeChartContext.timeframe})`,
          ]
        : []),
      `- **1) Thị trường hiện tại:** Giá BTC đang ở **$${ssot.liveSpotUsd.toLocaleString('en-US')}**, điểm cơ hội **${ssot.confluenceScore}/100**, trạng thái bộ phanh an toàn đang giữ ở **${ssot.effectiveMultiplier}×**.`,
      `- **2) Hôm nay nên làm gì:** Chia **$${ssot.weeklyBudgetUsd}/kỳ** thành 3 bước: Mua ngay **$${tiers.spotNow.usd}** (@ $${tiers.spotNow.price.toLocaleString('en-US')}), chờ giảm nhẹ **$${tiers.limitPullback.usd}** (@ $${tiers.limitPullback.price.toLocaleString('en-US')}), dự phòng sâu **$${tiers.limitDeepFloor.usd}** (@ $${tiers.limitDeepFloor.price.toLocaleString('en-US')}).`,
      `- **3) Rủi ro cần tránh:** **${ssot.banLeverage ? '0% Đòn bẩy / Cấm Margin & Futures' : 'Không dùng đòn bẩy cao'}** (Lãi suất Mỹ ${us10yText} · Biến động ${dvolText} · Quỹ ETF 7 ngày ${etfText}).`,
    ].join('\n');
  }

  return [
    `⚡ **Phản hồi tức thì từ SSOT (Workers AI đang quá tải):**`,
    ...(ssot.activeChartContext
      ? [
          `- **Ngữ cảnh biểu đồ (${ssot.activeChartContext.chartTitle}):** \`${ssot.activeChartContext.metricName}\` = **${ssot.activeChartContext.metricValue}** (\`${ssot.activeChartContext.timeframe}\`)`,
        ]
      : []),
    `- **Spot Live:** $${ssot.liveSpotUsd.toLocaleString('en-US')} · **Điểm hội tụ:** ${ssot.confluenceScore}/100 · **MVRV:** ${ssot.mvrv}×`,
    `- **Bộ phanh Hard Gate:** **${ssot.effectiveMultiplier}×** (${ssot.hardGateActive ? 'Đang khóa phanh phòng thủ' : 'Bình thường'}) · **Ngân sách tuần:** **$${ssot.weeklyBudgetUsd}**`,
    `- **Chia 3 tầng:** Spot $${tiers.spotNow.usd} (@ $${tiers.spotNow.price.toLocaleString('en-US')}) · Limit 1 $${tiers.limitPullback.usd} (@ $${tiers.limitPullback.price.toLocaleString('en-US')}) · Limit 2 $${tiers.limitDeepFloor.usd} (@ $${tiers.limitDeepFloor.price.toLocaleString('en-US')})`,
    `- **Cụm thanh khoản:** Quét Long kéo xuống quanh **${longText}** · Quét Short kéo lên quanh **${shortText}**`,
    `- **Vĩ mô & Rủi ro:** US10Y **${us10yText}** · DVOL **${dvolText}** · ETF 7D **${etfText}** · ${ssot.banLeverage ? '**0% Đòn bẩy / Cấm Margin & Futures**' : 'Đòn bẩy thấp'}`,
    `\n**Điều kiện vô hiệu đang bật:**\n${invList}`,
  ].join('\n');
}

export async function runResilientAiChat(
  env: WorkerAiBindingEnv,
  userMessage: string,
  ssot: SsotAiSnapshot,
  mode: 'simple' | 'pro',
  runWithToolsFn: () => Promise<string>,
  locale: 'vi' | 'en' = 'vi'
): Promise<{
  reply: string;
  engine: 'primary_tools' | 'fast_ssot' | 'deterministic_ssot';
  modelUsed: string;
}> {
  // Tầng 1: Model chính + Tool-calling (Timeout cứng 10s)
  try {
    const reply = await withTimeout(runWithToolsFn(), 10_000, 'PRIMARY_AI');
    if (reply && reply.trim().length > 10) {
      return { reply: reply.trim(), engine: 'primary_tools', modelUsed: 'primary_tools' };
    }
  } catch (err) {
    console.warn('[AI Tầng 1 fallback]:', String(err));
  }

  // Tầng 2: Bỏ tool-calling, gọi thẳng model nhanh đọc trực tiếp SSOT JSON (Timeout 8s)
  try {
    const systemPrompt = buildAiSystemPrompt(ssot, mode, locale);
    const fastModel = '@cf/meta/llama-3.1-8b-instruct-fast';
    const res = await withTimeout(
      env.AI.run(fastModel, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
        max_tokens: 650,
        temperature: 0.2,
      }),
      8_000,
      'FAST_SSOT_AI'
    );
    const text = String(res?.response ?? res?.choices?.[0]?.message?.content ?? '').trim();
    if (text.length > 10) {
      return { reply: text, engine: 'fast_ssot', modelUsed: fastModel };
    }
  } catch (err) {
    console.warn('[AI Tầng 2 fallback]:', String(err));
  }

  // Tầng 3: Trả lời tức thì 0ms trực tiếp từ SSOT (không bao giờ treo UI)
  return {
    reply: buildDeterministicSsotReply(ssot, locale, mode),
    engine: 'deterministic_ssot',
    modelUsed: 'deterministic-ssot-0ms',
  };
}
