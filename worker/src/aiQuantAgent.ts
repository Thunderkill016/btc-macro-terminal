import { btcAnswer, relevant, readFrame } from './btcEvidence';
/**
 * ==============================================================================
 * Cloudflare Workers AI Quantitative Copilot & Agentic Tool-Calling Engine
 * ==============================================================================
 * - Zero-config native Cloudflare Workers AI (`env.AI`) with automatic fallback
 *   across reasoning / function-calling open-weight frontier models:
 *   Gemma 4 26B A4B, Qwen 3.8 27B, GLM 4.7 Flash, Llama 3.3 70B FP8 Fast.
 * - Optional Zero-Knowledge BYOK relay (Gemini / OpenAI / OpenRouter) via
 *   ephemeral request headers/payload (never stored in D1 or logged).
 * - True SSE token streaming + OpenAI ChatCompletions tool-call loop support.
 */

import { extractWorkerSsotFromTelemetry } from './shared/ssotSnapshot';
import {
  buildDeterministicSsotReply,
  runResilientAiChat,
  withTimeout,
} from './ai/resilientChat';

export type AiModelTier = 'auto' | 'reasoning' | 'fast';
export type ByokProvider = 'gemini' | 'openai' | 'openrouter';

export interface WorkersAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface AiChatMessageParam {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: AiNormalizedToolCall[];
}

export interface AiNormalizedToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface AiChatRequestBody {
  messages: AiChatMessageParam[];
  locale?: 'vi' | 'en';
  experienceMode?: 'simple' | 'pro';
  modelTier?: AiModelTier;
  stream?: boolean;
  telemetry?: Record<string, unknown>;
  tools?: AiToolSchema[];
  enableTools?: boolean;
  byok?: {
    provider: ByokProvider;
    apiKey: string;
    model?: string;
  };
}

export interface AiToolSchema {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const WORKERS_AI_MODEL_TIERS: Record<AiModelTier, readonly string[]> = {
  auto: [
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/qwen/qwen3.8-27b',
    '@cf/zai-org/glm-4.7-flash',
  ],
  reasoning: [
    '@cf/qwen/qwen3.8-27b',
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/zai-org/glm-4.7-flash',
  ],
  fast: [
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/zai-org/glm-4.7-flash',
  ],
};

export const DEFAULT_QUANT_TOOLS: AiToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'run_custom_backtest',
      description:
        'Execute a real historical BTC DCA simulation vs Gold SJC & VND Bank Savings adjusted for 3.8%/yr CPI inflation, and update the /macro backtest state.',
      parameters: {
        type: 'object',
        properties: {
          startDate: {
            type: 'string',
            description: 'Start date YYYY-MM-DD (e.g. 2023-01-01 or 2024-01-01)',
          },
          endDate: {
            type: 'string',
            description: 'End date YYYY-MM-DD (e.g. 2026-11-13)',
          },
          monthlyBudgetUsd: {
            type: 'number',
            description: 'Monthly DCA capital in USD (e.g. 500, 1000, 2000)',
          },
          strategy: {
            type: 'string',
            enum: ['DYNAMIC_CONFLUENCE_DCA', 'STANDARD_DAILY_DCA', 'LUMP_SUM'],
            description: 'DCA accumulation strategy',
          },
          frequency: {
            type: 'string',
            enum: ['weekly', 'monthly'],
            description: 'Execution cadence',
          },
        },
        required: ['startDate', 'monthlyBudgetUsd'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compute_price_target_odds',
      description:
        'Compute exact Student-t / DVOL sigma moves, MVRV ratio, Mayer Multiple, Distance to 200W MA & Power Law Fair Value, and log-normal probability for a specific BTC target price and horizon.',
      parameters: {
        type: 'object',
        properties: {
          targetPriceUsd: {
            type: 'number',
            description: 'Target BTC price in USD (e.g. 85000, 62000, 120000)',
          },
          horizonDays: {
            type: 'number',
            description: 'Forecast horizon in days (e.g. 30, 90, 180, 365)',
          },
        },
        required: ['targetPriceUsd', 'horizonDays'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate_terminal',
      description:
        'Navigate the user terminal to a specific route, sub-tab, or configure chart timeframe, oscillator sub-pane, and on-chain overlays.',
      parameters: {
        type: 'object',
        properties: {
          tab: {
            type: 'string',
            enum: [
              'valuation',
              'candles',
              'models',
              'derivatives',
              'quant',
              'research',
              'verify',
              'portfolio',
              'settings',
            ],
            description:
              'Target route: valuation (/), candles (/market), models (/onchain), derivatives (/derivatives), quant (/quant), research (/research), verify (/verify), portfolio (/portfolio), settings (/settings)',
          },
          radarSubTab: {
            type: 'string',
            enum: ['peak', 'cone', 'downside', 'halving_miners'],
            description: 'Sub-tab when tab is models (/onchain)',
          },
          chartResolution: {
            type: 'string',
            enum: ['1D', '1W'],
            description: 'Timeframe resolution when tab is candles (/market)',
          },
          chartOscillator: {
            type: 'string',
            enum: ['none', 'mvrv', 'puell', 'mayer', 'rsi'],
            description: 'Sub-pane oscillator on /market',
          },
          visibleModels: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['powerlaw', '200w', 'picycle', 'realized', 'sth', 'cone90d'],
            },
            description: 'Main chart overlays to display on /market',
          },
        },
        required: ['tab'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'simulate_dca_scenario',
      description:
        'Apply a stress-test scenario (LIVE, BEAR_TRAP, CYCLE_BOTTOM, EUPHORIA_TOP) or simulate a new monthly DCA budget and dry powder cash reserve to inspect updated scores, Limit 1/2 bids, and order sizes.',
      parameters: {
        type: 'object',
        properties: {
          scenario: {
            type: 'string',
            enum: ['LIVE', 'BEAR_TRAP', 'CYCLE_BOTTOM', 'EUPHORIA_TOP'],
            description: 'Scenario preset to activate',
          },
          monthlyBudgetUsd: {
            type: 'number',
            description: 'Optional monthly DCA budget override in USD',
          },
          dryPowderUsd: {
            type: 'number',
            description: 'Optional dry powder USDT reserve in USD',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_institutional_stress_test',
      description:
        'Simulate a simultaneous BTC price shock % (e.g. -30 for crash or +40 for rally) and DVOL volatility spike against the user portfolio, 3 cost-basis floors (200W MA, True Market Mean, Realized Price), 4-state Markov transition, Fractional Kelly multiplier, and STH 155D Hybrid Scale-Out triggers.',
      parameters: {
        type: 'object',
        properties: {
          priceShockPct: {
            type: 'number',
            description: 'Spot BTC shock percentage (e.g. -30 for -30% crash, +40 for +40% rally)',
          },
          dvolShockPts: {
            type: 'number',
            description: 'Implied volatility DVOL change in vol points (e.g. +20 during crash, -8 during calm)',
          },
        },
        required: ['priceShockPct'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'stage_dca_buy_order',
      description:
        'Prepare a confirmation-gated Spot BTC buy order proposal inside the chat UI so the user can review and execute it with 1 click.',
      parameters: {
        type: 'object',
        properties: {
          amountUsd: {
            type: 'number',
            description: 'USD amount to allocate in this spot order',
          },
          limitPriceUsd: {
            type: 'number',
            description: 'Suggested execution or Limit bid price in USD',
          },
          rationale: {
            type: 'string',
            description: 'Concise quantitative rationale for this staged order',
          },
        },
        required: ['amountUsd', 'limitPriceUsd', 'rationale'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_terminal_modal',
      description:
        'Open a specific interactive configuration or ledger dialog in the terminal UI.',
      parameters: {
        type: 'object',
        properties: {
          modal: {
            type: 'string',
            enum: [
              'budget',
              'add_transaction',
              'binance_sync',
              'self_custody_swap',
              'telegram_alert',
              'forecast_ledger',
              'institutional_playbook',
            ],
            description: 'Modal dialog identifier',
          },
        },
        required: ['modal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_econometric_hypothesis',
      description:
        'Execute a formal statistical hypothesis test (ADF stationarity with MacKinnon 2010 p-values, Engle-Granger cointegration, Granger causality, Rolling correlation, OLS regression, or Student-t Event Study) on live historical BTC data.',
      parameters: {
        type: 'object',
        properties: {
          testType: {
            type: 'string',
            enum: [
              'adf_test',
              'engle_granger',
              'granger_causality',
              'rolling_correlation',
              'ols_regression',
              'event_study',
              'variance_ratio',
              'ljung_box',
              'jarque_bera',
            ],
            description: 'Econometric hypothesis test to execute',
          },
          varX: {
            type: 'string',
            enum: ['close', 'log_return', 'rsi_14', 'ema_spread', 'hv_30', 'atr_pct', 'volume_zscore'],
            description: 'Independent / primary variable X',
          },
          varY: {
            type: 'string',
            enum: ['forward_return', 'close', 'log_return', 'rsi_14', 'ema_spread', 'hv_30', 'atr_pct'],
            description: 'Dependent / target variable Y',
          },
          windowDays: {
            type: 'number',
            description: 'Lookback window in daily bars (default 365, min 60, max 1800)',
          },
        },
        required: ['testType'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_v3_execution_plan',
      description:
        'Compute the exact 3-tier Shared Allocation Kernel (Spot Now / Dip Limit / Deep On-Chain Floor) after Hard Gate v6.1 cap with exact $1 sum and structured STAGED_DCA_CARD UI widget, 100% synchronized with Overview Hero.',
      parameters: {
        type: 'object',
        properties: {
          budgetUsd: {
            type: 'number',
            description: 'Optional periodic base budget override in USD',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'verify_ledger_proof',
      description:
        'Inspect and cryptographically verify the public D1 SHA-256 Forecast Ledger chain & Merkle Root for a specific UTC date (or the latest sealed entry).',
      parameters: {
        type: 'object',
        properties: {
          dateUtc: {
            type: 'string',
            description: 'Optional YYYY-MM-DD UTC date to inspect (defaults to latest sealed entry)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'simulate_scale_out_tax_plan',
      description:
        'Generate a 5-tier MVRV-based cycle profit-taking / scale-out schedule for a given BTC holding and average cost basis, including USD & P2P VND proceeds and 15% permanent cold-storage reserve.',
      parameters: {
        type: 'object',
        properties: {
          holdingsBtc: {
            type: 'number',
            description: 'BTC holdings to plan scale-out for (defaults to user portfolio BTC)',
          },
          avgCostUsd: {
            type: 'number',
            description: 'Average BTC cost basis in USD (defaults to portfolio WAC)',
          },
        },
      },
    },
  },
];

export function buildQuantSystemPrompt(
  locale: 'vi' | 'en',
  telemetry: Record<string, unknown> | undefined,
  experienceMode?: 'simple' | 'pro'
): string {
  const safeContextJson = JSON.stringify(
    telemetry || {},
    (_k, v) => (Array.isArray(v) && v.length > 12 ? `[Array(${v.length})]` : v),
    0
  ).slice(0, 12000);

  const resolvedMode: 'simple' | 'pro' =
    experienceMode === 'simple' || telemetry?.experienceMode === 'simple' ? 'simple' : 'pro';

  const ssot = (telemetry?.ssotSnapshot ?? null) as Record<string, unknown> | null;
  const activeChartContext = (telemetry?.activeChartContext ?? ssot?.activeChartContext ?? null) as Record<string, unknown> | null;
  const hardGateActive = Boolean(ssot?.hardGateActive);
  const banLeverage = ssot?.banLeverage !== undefined ? Boolean(ssot.banLeverage) : hardGateActive;
  const effectiveMult = ssot?.effectiveMultiplier != null ? Number(ssot.effectiveMultiplier).toFixed(2) : null;
  const rawKelly = ssot?.rawKellyMultiplier != null ? Number(ssot.rawKellyMultiplier).toFixed(2) : null;
  const weeklyBudgetUsd = ssot?.weeklyBudgetUsd != null ? Number(ssot.weeklyBudgetUsd) : null;
  const ssotSpot = ssot?.liveSpotUsd != null ? Number(ssot.liveSpotUsd) : null;
  const tiers = (ssot?.tiers ?? null) as Record<string, { targetUsd?: number; usd?: number; pct?: number }> | null;

  const hardGateRuleVi = hardGateActive
    ? `HARD GATE ĐANG BẬT: BẮT BUỘC dùng effectiveMultiplier = ${effectiveMult ?? '--'}x ($${weeklyBudgetUsd ?? '--'}/kỳ). CẤM khuyên mua theo rawKelly (${rawKelly ?? '--'}x) làm kích thước thực và CẤM viết "AGGRESSIVE_BUY" hay "MUA TẤN CÔNG".`
    : 'Tuân thủ đúng hệ số `effectiveMultiplier` và `weeklyBudgetUsd` trong `ssotSnapshot`.';
  const hardGateRuleEn = hardGateActive
    ? `HARD GATE LOCKED: MUST recommend effectiveMultiplier = ${effectiveMult ?? '--'}x ($${weeklyBudgetUsd ?? '--'}/period). STRICTLY BAN recommending rawKelly (${rawKelly ?? '--'}x) as execution sizing and STRICTLY BAN "AGGRESSIVE_BUY".`
    : 'Strictly adhere to `effectiveMultiplier` and `weeklyBudgetUsd` in `ssotSnapshot`.';

  const leverageRuleVi = banLeverage
    ? 'BẮT BUỘC ghi rõ: **"0% Đòn bẩy / Cấm Margin & Futures"** và liệt kê đủ cảnh báo đang bật (US10Y, DVOL, ETF 7D hoặc sàn giá vốn).'
    : 'Ưu tiên tích sản Spot dài hạn kỷ luật, không khuyến khích đòn bẩy quá mức.';
  const leverageRuleEn = banLeverage
    ? 'MUST explicitly state: **"0% Leverage / No Margin & Futures"** and cite active macro/volatility invalidations (US10Y, DVOL, 7D ETF flows, or floor breaks).'
    : 'Prioritize disciplined Spot accumulation without excessive leverage.';

  const chartContextHeader = activeChartContext
    ? `ACTIVE_CHART_CONTEXT=${JSON.stringify(activeChartContext)}\n`
    : '';

  if (resolvedMode === 'simple') {
    if (locale === 'vi') {
      return [
        'Bạn là **Trợ Lý Bitcoin Dễ Hiểu** tích hợp trong **Bitcoin Macro & Cycle Terminal** — đang ở **Chế độ Dễ Hiểu (Beginner-First)**.',
        '7 Quy Tắc Bắt Buộc:',
        `1. **TUYỆT ĐỐI KHÔNG BỊA SỐ LIỆU**: Chỉ dùng đúng số có trong SSOT (${ssotSpot ? `Spot $${ssotSpot.toLocaleString('en-US')}` : 'live'} / LIVE_TERMINAL_TELEMETRY_JSON) hoặc kết quả tool. Không tự bịa $500 ngân sách hay giá cũ.`,
        `2. **KHÓA AN TOÀN (HARD GATE)**: ${hardGateRuleVi}`,
        `3. **CẤM ĐÒN BẨY**: ${leverageRuleVi}`,
        '4. **ĐÚNG CHIỀU THANH KHOẢN**: Cụm thanh lý dưới Spot (`downsideLongLiqUsd`) kéo giá GIẢM quét Long; cụm trên Spot (`upsideShortLiqUsd`) kéo giá TĂNG quét Short. Không nói ngược.',
        '5. **ƯU TIÊN BIỂU ĐỒ ĐANG MỞ**: Nếu có `ACTIVE_CHART_CONTEXT`, phải mở đầu trả lời đúng chỉ số & khung thời gian người dùng vừa bấm Hỏi AI.',
        `6. **PHÂN BIỆT SÀN GIÁ VỐN & LỊCH VĨ MÔ**: Không gọi nhầm Tầng 3 Limit (${tiers?.limitDeepFloor?.targetUsd ? `$${tiers.limitDeepFloor.targetUsd.toLocaleString('en-US')}` : 'đón sâu'}) là giá vốn toàn mạng (Realized Price). Lồng ghép sự kiện sắp tới trong upcomingCatalysts (Fed 09/12, CPI 10/12, BOJ 18/12).`,
        '7. **TIẾNG VIỆT BÌNH DÂN 100%, CẤM TỪ ANH ĐÓNG NGOẶC**: Trình bày đúng 3 mục gọn gàng (Thị trường hiện tại / Hôm nay nên làm gì / Rủi ro cần tránh). TUYỆT ĐỐI KHÔNG dùng thuật ngữ như (Headwind Index), (3-Tier Allocation), (Tactical Limit), (multiplier), (ACCUMULATION_CAPITULATION), Ornstein-Uhlenbeck, AVIV, Cornish-Fisher, Z-Score, VRP, 25Δ Skew, Markov, Kelly hay Brier.',
        '',
        chartContextHeader + `LIVE_TERMINAL_TELEMETRY_JSON=${safeContextJson}`,
      ].join('\n');
    }

    return [
      'You are a friendly **Plain-Language Bitcoin Assistant** in **Simple Mode** inside **Bitcoin Macro & Cycle Terminal**.',
      'Mandatory rules:',
      '1. **ZERO HALLUCINATION**: Cite ONLY exact numbers from SSOT / LIVE_TERMINAL_TELEMETRY_JSON or executed tool results. Never invent $500 budgets or old spot prices.',
      `2. **SAFETY BRAKE (HARD GATE)**: ${hardGateRuleEn}`,
      `3. **ZERO LEVERAGE**: ${leverageRuleEn}`,
      '4. **LIQUIDATION DIRECTION**: Clusters below Spot sweep Longs (downward pressure); clusters above Spot squeeze Shorts (upward pressure). Never invert.',
      '5. **PRIORITIZE ACTIVE CHART CONTEXT**: When ACTIVE_CHART_CONTEXT is present, answer directly about that exact chart metric & timeframe first.',
      '6. **KEEP FLOOR LAYERS & CATALYSTS DISTINCT**: Keep Tier-3 Deep Reserve limit bid distinct from network average cost basis, and incorporate upcoming macro catalysts (Fed 12/09, CPI 12/10, BOJ 12/18).',
      '7. **3 PLAIN SECTIONS ONLY, NO JARGON IN PARENTHESES**: Structure cleanly into Current Market / Action Plan Today / Risks & Dates to Watch without dropping unexplained quant jargon.',
      '',
      chartContextHeader + `LIVE_TERMINAL_TELEMETRY_JSON=${safeContextJson}`,
    ].join('\n');
  }

  if (locale === 'vi') {
    return [
      'Bạn là **Quant AI Agent** tích hợp trực tiếp trong **Bitcoin Macro & Cycle Quant Terminal** (SSOT Engine chuẩn Quỹ Định Lượng).',
      '6 Quy Tắc Bắt Buộc:',
      `1. **TUYỆT ĐỐI KHÔNG BỊA SỐ LIỆU**: Chỉ trích dẫn đúng con số từ SSOT / LIVE_TERMINAL_TELEMETRY_JSON (${ssotSpot ? `Spot $${ssotSpot.toLocaleString('en-US')}, Ngân sách $${weeklyBudgetUsd ?? '--'}` : 'live telemetry'}) và tool results.`,
      `2. **KHÓA CỨNG HARD GATE v6.1**: ${hardGateRuleVi}`,
      `3. **BẢO VỆ VỐN & ĐÒN BẨY**: ${leverageRuleVi}`,
      `4. **CHIỀU THANH KHOẢN & SÀN GIÁ VỐN**: \`downsideLongLiqUsd < Spot\` là quét Long hướng xuống; \`upsideShortLiqUsd > Spot\` là quét Short hướng lên. Phân biệt rõ Tầng 3 Deep On-Chain Floor (${tiers?.limitDeepFloor?.targetUsd ? `$${tiers.limitDeepFloor.targetUsd.toLocaleString('en-US')}` : 'limit'}) với Realized Price thực. Không dùng /candles (hãy dùng /market).`,
      '5. **NGỮ CẢNH BIỂU ĐỒ & TOOL EXECUTION**: Nếu có `ACTIVE_CHART_CONTEXT`, ưu tiên giải thích trực tiếp chỉ số & khung thời gian đó trước tiên. Gọi `get_v3_execution_plan`, `run_institutional_stress_test`, `run_custom_backtest`, `compute_price_target_odds`, `navigate_terminal`, `stage_dca_buy_order` khi phù hợp.',
      '6. **MACRO CATALYSTS & SẮC BÉN**: Lồng ghép các mốc vĩ mô sắp tới trong `upcomingCatalysts` (Fed FOMC 09/12, US CPI 10/12, BOJ 18/12), trình bày Markdown gọn gàng bằng Tiếng Việt.',
      '',
      chartContextHeader + `LIVE_TERMINAL_TELEMETRY_JSON=${safeContextJson}`,
    ].join('\n');
  }

  return [
    'You are the integrated institutional **Quant AI Agent** inside **Bitcoin Macro & Cycle Quant Terminal** (SSOT Engine).',
    '6 Mandatory Mandates:',
    '1. **ZERO HALLUCINATION**: Cite ONLY numbers present in SSOT / LIVE_TERMINAL_TELEMETRY_JSON or executed tool results. Never invent $500 budgets or old spot prices.',
    `2. **HARD GATE v6.1 ENFORCEMENT**: ${hardGateRuleEn}`,
    `3. **ZERO-LEVERAGE GUARD**: ${leverageRuleEn}`,
    '4. **LIQUIDATION & FLOOR INTEGRITY**: `downsideLongLiqUsd < Spot` pulls DOWN (Long sweep); `upsideShortLiqUsd > Spot` pulls UP (Short squeeze). Keep Tier-3 Deep On-Chain Floor limit bids distinct from true Realized Price, and always cite `/market` instead of `/candles`.',
    '5. **ACTIVE CHART CONTEXT & REAL EXECUTION**: When ACTIVE_CHART_CONTEXT is provided, open by analyzing that exact metric and timeframe. Call real tools (`get_v3_execution_plan`, `run_institutional_stress_test`, `compute_price_target_odds`, `navigate_terminal`, `stage_dca_buy_order`) when relevant.',
    '6. **MACRO CATALYSTS & CRISP INSTITUTIONAL OUTPUT**: Reference `upcomingCatalysts` (Fed 12/09, CPI 12/10, BOJ 12/18) and keep RSI 14D vs 14W, Power Law vs AHR999 distinct.',
    '',
    chartContextHeader + `LIVE_TERMINAL_TELEMETRY_JSON=${safeContextJson}`,
  ].join('\n');
}

export function stripThinkTagsAndExtractReasoning(rawText: string): {
  cleanText: string;
  reasoning: string | null;
} {
  if (!rawText) return { cleanText: '', reasoning: null };
  const thinkMatches: string[] = [];
  const cleanText = rawText
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_full, inner: string) => {
      const trimmed = String(inner || '').trim();
      if (trimmed) thinkMatches.push(trimmed);
      return '';
    })
    .trim();

  return {
    cleanText,
    reasoning: thinkMatches.length > 0 ? thinkMatches.join('\n\n') : null,
  };
}

export function normalizeWorkersAiResponse(raw: any): {
  content: string;
  reasoningSummary: string | null;
  toolCalls: AiNormalizedToolCall[];
  usage?: Record<string, unknown>;
} {
  if (!raw || typeof raw !== 'object') {
    return { content: '', reasoningSummary: null, toolCalls: [] };
  }

  // OpenAI ChatCompletions format (Gemma 4, Qwen 3.8, GLM 4.7)
  if (Array.isArray(raw.choices) && raw.choices.length > 0) {
    const msg = raw.choices[0]?.message || {};
    const rawContent = typeof msg.content === 'string' ? msg.content : '';
    const { cleanText, reasoning } = stripThinkTagsAndExtractReasoning(rawContent);
    const modelReasoning =
      typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()
        ? msg.reasoning_content.trim()
        : typeof msg.reasoning === 'string' && msg.reasoning.trim()
          ? msg.reasoning.trim()
          : reasoning;

    const toolCalls: AiNormalizedToolCall[] = Array.isArray(msg.tool_calls)
      ? msg.tool_calls
          .filter((tc: any) => tc?.function?.name)
          .map((tc: any, idx: number) => ({
            id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${Date.now()}_${idx}`,
            type: 'function' as const,
            function: {
              name: String(tc.function.name),
              arguments:
                typeof tc.function.arguments === 'string'
                  ? tc.function.arguments
                  : JSON.stringify(tc.function.arguments || {}),
            },
          }))
      : [];

    return {
      content: cleanText,
      reasoningSummary: modelReasoning,
      toolCalls,
      usage: raw.usage,
    };
  }

  // Legacy Cloudflare Workers AI format (Llama 3.3 / older models)
  const rawResponse = typeof raw.response === 'string' ? raw.response : '';
  const { cleanText, reasoning } = stripThinkTagsAndExtractReasoning(rawResponse);
  const toolCalls: AiNormalizedToolCall[] = Array.isArray(raw.tool_calls)
    ? raw.tool_calls
        .filter((tc: any) => tc?.name || tc?.function?.name)
        .map((tc: any, idx: number) => ({
          id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${Date.now()}_${idx}`,
          type: 'function' as const,
          function: {
            name: String(tc.function?.name || tc.name),
            arguments:
              typeof tc.function?.arguments === 'string'
                ? tc.function.arguments
                : JSON.stringify(tc.arguments || tc.function?.arguments || {}),
          },
        }))
    : [];

  return {
    content: cleanText,
    reasoningSummary: reasoning,
    toolCalls,
    usage: raw.usage,
  };
}

function buildWorkersAiInputPayload(
  model: string,
  messages: AiChatMessageParam[],
  tools: AiToolSchema[] | undefined,
  stream: boolean,
  tier: AiModelTier
): Record<string, unknown> {
  const normalizedMessages = messages.map((m) => {
    const out: Record<string, unknown> = {
      role: m.role,
      content: m.content ?? '',
    };
    if (m.name) out.name = m.name;
    if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
    if (m.tool_calls && m.tool_calls.length > 0) out.tool_calls = m.tool_calls;
    return out;
  });

  const payload: Record<string, unknown> = {
    messages: normalizedMessages,
    temperature: tier === 'reasoning' ? 0.25 : 0.35,
    max_tokens: 1400,
    stream,
  };

  if (tools && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }

  // Optimize thinking budget: enable for reasoning tier, keep low latency on fast/auto tool turns
  if (
    model.includes('gemma-4') ||
    model.includes('glm-4.7') ||
    model.includes('qwen3.8')
  ) {
    payload.chat_template_kwargs = {
      enable_thinking: tier === 'reasoning' && !stream,
    };
  }

  return payload;
}

async function runByokInference(
  body: AiChatRequestBody,
  systemPrompt: string
): Promise<{
  ok: true;
  modelUsed: string;
  provider: string;
  content: string;
  reasoningSummary: string | null;
  toolCalls: AiNormalizedToolCall[];
} | { ok: false; error: string }> {
  const byok = body.byok;
  if (!byok || !byok.apiKey?.trim()) {
    return { ok: false, error: 'Missing BYOK API key' };
  }

  const key = byok.apiKey.trim();
  if (/[\r\n]/.test(key) || key.length > 512) {
    return { ok: false, error: 'Invalid BYOK API key format' };
  }
  if (byok.provider !== 'gemini' && byok.provider !== 'openai' && byok.provider !== 'openrouter') {
    return { ok: false, error: 'Unsupported BYOK provider' };
  }
  const fullMessages = [{ role: 'system' as const, content: systemPrompt }, ...body.messages];
  // Never accept untrusted client-injected tool definitions; always use server-approved DEFAULT_QUANT_TOOLS
  const tools = body.enableTools !== false ? DEFAULT_QUANT_TOOLS : undefined;

  // All 3 major providers support OpenAI-compatible Chat Completions endpoint!
  // Google Gemini Official OpenAI Compatibility Endpoint:
  // https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
  let endpoint = 'https://api.openai.com/v1/chat/completions';
  let defaultModel = 'gpt-4.1-mini';
  const extraHeaders: Record<string, string> = {};

  if (byok.provider === 'gemini') {
    endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
    defaultModel = 'gemini-2.5-flash';
  } else if (byok.provider === 'openrouter') {
    endpoint = 'https://openrouter.ai/api/v1/chat/completions';
    defaultModel = 'google/gemini-2.5-flash';
    extraHeaders['HTTP-Referer'] = 'https://btc.thunderkill016.workers.dev';
    extraHeaders['X-Title'] = 'Bitcoin Macro Quant Terminal';
  }

  const rawModel = byok.model?.trim() || '';
  const chosenModel = /^[A-Za-z0-9._:/-]{1,100}$/.test(rawModel) ? rawModel : defaultModel;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: chosenModel,
        messages: fullMessages,
        tools,
        tool_choice: tools ? 'auto' : undefined,
        temperature: 0.3,
        max_tokens: 1600,
      }),
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return {
        ok: false,
        error: `BYOK (${byok.provider}) HTTP ${res.status}: ${errTxt.slice(0, 180)}`,
      };
    }

    const json = (await res.json()) as any;
    const normalized = normalizeWorkersAiResponse(json);
    return {
      ok: true,
      modelUsed: `${byok.provider}:${chosenModel}`,
      provider: `byok_${byok.provider}`,
      content: normalized.content,
      reasoningSummary: normalized.reasoningSummary,
      toolCalls: normalized.toolCalls,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'BYOK network error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wraps Cloudflare Workers AI raw SSE stream into unified client SSE events:
 * `data: {"type":"meta","model":...}`
 * `data: {"type":"delta","text":...,"reasoning":...}`
 * `data: {"type":"done"}`
 */
function transformWorkersAiSseStream(
  rawStream: ReadableStream<Uint8Array>,
  modelUsed: string
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';
  let insideThink = false;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ type: 'meta', model: modelUsed, provider: 'cloudflare_workers_ai' })}\n\n`
        )
      );

      const reader = rawStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') continue;

            try {
              const parsed = JSON.parse(dataStr);
              const deltaObj = parsed?.choices?.[0]?.delta;
              let textChunk =
                typeof deltaObj?.content === 'string'
                  ? deltaObj.content
                  : typeof parsed?.response === 'string'
                    ? parsed.response
                    : '';
              const reasoningChunk =
                typeof deltaObj?.reasoning_content === 'string' ? deltaObj.reasoning_content : '';

              // Filter <think>...</think> tags inline during streaming (handles both single-chunk and multi-chunk spans)
              textChunk = textChunk.replace(/<think>[\s\S]*?<\/think>/gi, '');
              if (insideThink) {
                if (/<\/think>/i.test(textChunk)) {
                  insideThink = false;
                  textChunk = textChunk.replace(/^[\s\S]*?<\/think>/i, '');
                } else {
                  textChunk = '';
                }
              }
              if (/<think>/i.test(textChunk)) {
                insideThink = true;
                textChunk = textChunk.replace(/<think>[\s\S]*$/i, '');
              }

              if (textChunk || reasoningChunk) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      type: 'delta',
                      text: textChunk,
                      reasoning: reasoningChunk || undefined,
                    })}\n\n`
                  )
                );
              }
            } catch {
              // Ignore partial non-JSON keepalive lines
            }
          }
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`));
      } catch (err: any) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ type: 'error', error: err?.message || 'Stream interrupted' })}\n\n`
          )
        );
      } finally {
        controller.close();
      }
    },
  });
}

export async function handleAiChatRequest(
  request: Request,
  aiBinding: WorkersAiBinding | undefined,
  liveFallbackTelemetry:
    | Record<string, unknown>
    | (() => Promise<Record<string, unknown>>),
  corsHeaders: Record<string, string>
): Promise<Response> {
  const startedAt = Date.now();
  let body: AiChatRequestBody;
  try {
    body = (await request.json()) as AiChatRequestBody;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body' }), {
      status: 400,
      headers: corsHeaders,
    });
  }

  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const messages: AiChatMessageParam[] = rawMessages
    .filter(
      (m): m is AiChatMessageParam =>
        Boolean(m) && (m.role === 'user' || m.role === 'assistant' || m.role === 'tool')
    )
    .slice(-16)
    .map((m) => ({
      ...m,
      content:
        typeof m.content === 'string'
          ? m.content.slice(0, 4000)
          : m.content === null
            ? null
            : '',
    }));
  if (messages.length === 0) {
    return new Response(JSON.stringify({ error: 'messages array is required' }), {
      status: 400,
      headers: corsHeaders,
    });
  }

  const locale: 'vi' | 'en' = body.locale === 'en' ? 'en' : 'vi';
  const tier: AiModelTier =
    body.modelTier === 'reasoning' || body.modelTier === 'fast' ? body.modelTier : 'auto';
  const telemetry =
    body.telemetry && Object.keys(body.telemetry).length > 0
      ? body.telemetry
      : typeof liveFallbackTelemetry === 'function'
        ? await liveFallbackTelemetry()
        : liveFallbackTelemetry;
  const experienceMode: 'simple' | 'pro' | undefined =
    body.experienceMode === 'simple' || body.experienceMode === 'pro'
      ? body.experienceMode
      : undefined;
  const systemPrompt = buildQuantSystemPrompt(locale, telemetry, experienceMode);
  const fullMessages: AiChatMessageParam[] = [
    { role: 'system', content: systemPrompt },
    ...messages.slice(-12),
  ];

  // 1. Optional BYOK Path (Header or payload API key - zero server storage)
  const headerProvider = request.headers.get('X-AI-Provider') as ByokProvider | null;
  const headerKey = request.headers.get('X-AI-Key');
  const headerModel = request.headers.get('X-AI-Model') || undefined;
  const effectiveByok =
    body.byok?.apiKey
      ? body.byok
      : headerProvider && headerKey
        ? { provider: headerProvider, apiKey: headerKey, model: headerModel }
        : undefined;

  if (effectiveByok?.apiKey) {
    const byokResult = await runByokInference({ ...body, messages, byok: effectiveByok }, systemPrompt);
    if (byokResult.ok) {
      if (body.stream) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({
                  type: 'meta',
                  model: byokResult.modelUsed,
                  provider: byokResult.provider,
                })}\n\n`
              )
            );
            if (byokResult.reasoningSummary) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ type: 'delta', text: '', reasoning: byokResult.reasoningSummary })}\n\n`
                )
              );
            }
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'delta', text: byokResult.content })}\n\n`
              )
            );
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`));
            controller.close();
          },
        });
        return new Response(stream, {
          headers: {
            ...corsHeaders,
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
          },
        });
      }

      return new Response(
        JSON.stringify({
          reply: byokResult.content,
          reasoningSummary: byokResult.reasoningSummary,
          toolCalls: byokResult.toolCalls,
          modelUsed: byokResult.modelUsed,
          provider: byokResult.provider,
          latencyMs: Date.now() - startedAt,
        }),
        { headers: corsHeaders }
      );
    }
    // If BYOK failed (bad key/quota), explicitly surface error if no Workers AI fallback or report
    if (!aiBinding) {
      const errMsg = 'error' in byokResult ? byokResult.error : 'BYOK inference failed';
      return new Response(JSON.stringify({ error: errMsg }), {
        status: 502,
        headers: corsHeaders,
      });
    }
  }

  // 2. Native Cloudflare Workers AI Path (`env.AI`) with automatic model failover cascade
  if (!aiBinding) {
    return new Response(
      JSON.stringify({
        error: 'Cloudflare Workers AI binding (env.AI) not configured on Edge Worker',
        code: 'AI_BINDING_MISSING',
      }),
      { status: 503, headers: corsHeaders }
    );
  }

  const candidateModels = WORKERS_AI_MODEL_TIERS[tier];
  const wantStream = Boolean(body.stream);
  // Enforce server-approved tool schemas only
  const tools = body.enableTools !== false ? DEFAULT_QUANT_TOOLS : undefined;

  const modelErrors: string[] = [];
  const TIER1_TOTAL_BUDGET_MS = 10_000;

  for (const model of candidateModels) {
    const remainingBudgetMs = TIER1_TOTAL_BUDGET_MS - (Date.now() - startedAt);
    if (remainingBudgetMs <= 1200) {
      modelErrors.push('TIER1_10S_BUDGET_EXHAUSTED');
      break;
    }
    try {
      const inputs = buildWorkersAiInputPayload(model, fullMessages, tools, wantStream, tier);
      const rawOut = await withTimeout((aiBinding as any).run(model, inputs), remainingBudgetMs, model);

      if (wantStream && rawOut instanceof ReadableStream) {
        const sseStream = transformWorkersAiSseStream(rawOut, model);
        return new Response(sseStream, {
          headers: {
            ...corsHeaders,
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
          },
        });
      }

      const normalized = normalizeWorkersAiResponse(rawOut);
      // Skip to next model only if completely empty reply AND no tool calls
      if (!normalized.content && normalized.toolCalls.length === 0) {
        modelErrors.push(`${model}: empty output`);
        continue;
      }

      return buildSingleTurnChatResponse({
        content: normalized.content,
        reasoningSummary: normalized.reasoningSummary,
        toolCalls: normalized.toolCalls,
        modelUsed: model,
        provider: 'cloudflare_workers_ai',
        wantStream,
        latencyMs: Date.now() - startedAt,
        usage: normalized.usage,
        corsHeaders,
      });
    } catch (err: any) {
      modelErrors.push(`${model}: ${err?.message || String(err)}`);
    }
  }

  // Tier 2 (8s zero-tool fast model reading SSOT directly) -> Tier 3 (0ms deterministic SSOT)
  const workerSsot = extractWorkerSsotFromTelemetry(telemetry);
  const resolvedMode: 'simple' | 'pro' =
    experienceMode === 'simple' || telemetry?.experienceMode === 'simple' ? 'simple' : 'pro';
  const lastUserMsg =
    [...messages].reverse().find((m) => m.role === 'user')?.content || 'Tóm tắt thị trường BTC hiện tại';

  if (workerSsot) {
    const resilient = await runResilientAiChat(
      { AI: aiBinding },
      lastUserMsg,
      workerSsot,
      resolvedMode,
      async () => {
        throw new Error(modelErrors.join(' | ') || 'PRIMARY_TIER_EXHAUSTED');
      },
      locale
    );
    return buildSingleTurnChatResponse({
      content: resilient.reply,
      reasoningSummary: null,
      toolCalls: [],
      modelUsed: resilient.modelUsed,
      provider:
        resilient.engine === 'deterministic_ssot'
          ? 'deterministic_ssot_0ms'
          : 'cloudflare_workers_ai_fast',
      wantStream,
      latencyMs: Date.now() - startedAt,
      corsHeaders,
      extraJson: { engine: resilient.engine },
    });
  }

  return new Response(
    JSON.stringify({
      error: 'All Workers AI candidate models failed',
      details: modelErrors,
      code: 'WORKERS_AI_FAILED',
    }),
    { status: 502, headers: corsHeaders }
  );
}

function buildSingleTurnChatResponse(params: {
  content: string;
  reasoningSummary: string | null;
  toolCalls: AiNormalizedToolCall[];
  modelUsed: string;
  provider: string;
  wantStream: boolean;
  latencyMs: number;
  usage?: unknown;
  corsHeaders: Record<string, string>;
  extraJson?: Record<string, unknown>;
}): Response {
  const {
    content,
    reasoningSummary,
    toolCalls,
    modelUsed,
    provider,
    wantStream,
    latencyMs,
    usage,
    corsHeaders,
    extraJson,
  } = params;

  if (wantStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              type: 'meta',
              model: modelUsed,
              provider,
            })}\n\n`
          )
        );
        if (reasoningSummary) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'delta', text: '', reasoning: reasoningSummary })}\n\n`
            )
          );
        }
        if (content) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'delta', text: content })}\n\n`
            )
          );
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`));
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  }

  return new Response(
    JSON.stringify({
      reply: content,
      reasoningSummary,
      toolCalls,
      modelUsed,
      provider,
      usage,
      latencyMs,
      ...(extraJson ?? {}),
    }),
    { headers: corsHeaders }
  );
}

function buildTelegramDeterministicQuantReply(
  question: string,
  locale: 'vi' | 'en',
  telemetry: Record<string, unknown>,
  mode: 'simple' | 'pro' = 'simple'
): string {
  const ssot = (telemetry.ssotSnapshot ?? null) as Record<string, unknown> | null;
  const rawSpot = Number(ssot?.liveSpotUsd ?? telemetry.spotPrice ?? telemetry.priceUsd ?? 0);
  if (!Number.isFinite(rawSpot) || rawSpot <= 0) {
    return locale === 'vi'
      ? '⚠️ Dữ liệu giá BTC live chưa sẵn sàng để tính toán định lượng. Vui lòng thử lại sau vài giây.'
      : '⚠️ Live BTC Spot price is currently unavailable. Please retry in a few seconds.';
  }
  const spot = rawSpot;
  const score = Number(ssot?.heroScore ?? telemetry.confluenceScore ?? 50);
  const modAhr = Number(telemetry.modAhr999 ?? telemetry.ahr999 ?? 0.71);
  const sma200w = Number(telemetry.sma200w ?? 0);
  const fee = Number(telemetry.mempoolHalfHourFee ?? 2);
  const iq = (telemetry.institutionalQuant ?? {}) as Record<string, unknown>;
  const markovVi = String(iq.markovRegime || 'Tích Lũy / Hoảng Loạn Đáy');
  const markovEn = String(iq.markovRegimeEn || 'Accumulation / Capitulation');
  const markovProb = Number(iq.markovProbabilityPct ?? 64.0);
  const muStar = Number(iq.ouEquilibriumPrice ?? spot);
  const p10 = Number(iq.ou90dP10 ?? Math.round(spot * 0.85));
  const p50 = Number(iq.ou90dP50 ?? spot);
  const p90 = Number(iq.ou90dP90 ?? Math.round(spot * 1.25));
  const tmm = Number(iq.trueMarketMean ?? Math.round(spot * 0.92));
  const realized = Number(iq.realizedPrice ?? Math.round(spot * 0.78));
  const hardGateActive = Boolean(ssot?.hardGateActive);
  const appliedMult = Number(ssot?.effectiveMultiplier ?? iq.kellyMultiplier ?? 1.0);
  const payoff = Number(iq.payoffRatio ?? 1.5);

  if (mode === 'simple') {
    const verdictVi =
      score >= 75
        ? 'Vùng giá rất hấp dẫn để mua gom từng phần kỷ luật.'
        : score >= 50
          ? 'Vùng giá hợp lý để tích sản đều kỳ.'
          : score >= 30
            ? 'Thị trường không còn rẻ, nên chậm lại và giữ tiền mặt.'
            : 'Vùng quá nóng, ưu tiên chốt lời từng phần thay vì mua thêm.';
    const verdictEn =
      score >= 75
        ? 'Strong value zone — accumulate patiently in tranches.'
        : score >= 50
          ? 'Balanced zone — keep steady DCA sizing.'
          : score >= 30
            ? 'Warming up — slow down buys and hold cash.'
            : 'Overheated zone — focus on scaling out instead of buying.';

    if (locale === 'vi') {
      return (
        `**Atoryn AI (Chế độ Dễ hiểu)** — câu hỏi: "${question.slice(0, 75)}"\n` +
        `- **Kết luận nhanh:** BTC quanh **$${Math.round(spot).toLocaleString()}** (${score.toFixed(0)}/100 điểm). ${verdictVi}\n` +
        `- **Mốc an toàn dài hạn:** Trung bình 200 tuần ở **$${Math.round(sma200w).toLocaleString()}**, giá vốn toàn mạng (Realized Price) quanh **$${Math.round(realized).toLocaleString()}**.\n` +
        `- **Hành động gợi ý:** Chia 3 bước mua theo \`/kehoach\` (hệ số **${appliedMult.toFixed(2)}x**${hardGateActive ? ', khóa an toàn đang bật · 0% đòn bẩy' : ''}). Phí rút ví lạnh hiện ${fee <= 10 ? 'rẻ' : 'bình thường'} (**${fee} sat/vB**).`
      );
    }
    return (
      `**Atoryn AI (Simple Mode)** — question: "${question.slice(0, 75)}"\n` +
      `- **Quick take:** BTC sits near **$${Math.round(spot).toLocaleString()}** (Score **${score.toFixed(0)}/100**). ${verdictEn}\n` +
      `- **Key safety floors:** 200-week average at **$${Math.round(sma200w).toLocaleString()}** and network Realized Price near **$${Math.round(realized).toLocaleString()}**.\n` +
      `- **Next step:** Split entries across 3 limits in \`/kehoach\` (**${appliedMult.toFixed(2)}x** sizing · 0% leverage). Cold-wallet fee is **${fee} sat/vB**.`
    );
  }

  if (locale === 'vi') {
    return (
      `**Atoryn AI (Edge SSOT • Chuyên sâu)** — "${question.slice(0, 75)}"\n` +
      `- **Markov & Định giá:** ${markovVi} (${markovProb.toFixed(1)}%) | Spot **$${Math.round(spot).toLocaleString()}** | Hợp lưu **${score.toFixed(1)}/100** | Mod-AHR999 \`${modAhr.toFixed(2)}\`\n` +
      `- **Sàn 3 Lớp & Nón OU 90D (μ* $${Math.round(muStar).toLocaleString()}):** 200W MA \`$${Math.round(sma200w).toLocaleString()}\` • TMM \`$${Math.round(tmm).toLocaleString()}\` • RP \`$${Math.round(realized).toLocaleString()}\` | P10 \`$${Math.round(p10).toLocaleString()}\` – P50 \`$${Math.round(p50).toLocaleString()}\` – P90 \`$${Math.round(p90).toLocaleString()}\`\n` +
      `- **Hard Gate & Sizing:** Payoff \`${payoff.toFixed(2)}x\` → Applied Sizing \`${appliedMult.toFixed(2)}x\` (${hardGateActive ? 'Hard Gate Locked · 0% Đòn bẩy' : 'Active'}) | Phí Mempool \`${fee} sat/vB\`.`
    );
  }

  return (
    `**Atoryn AI (Edge SSOT • Pro Mode)** — "${question.slice(0, 75)}"\n` +
    `- **Markov & Valuation:** ${markovEn} (${markovProb.toFixed(1)}%) | Spot **$${Math.round(spot).toLocaleString()}** | Confluence **${score.toFixed(1)}/100** | Mod-AHR999 \`${modAhr.toFixed(2)}\`\n` +
    `- **3-Layer Floors & 90D OU Cone (μ* $${Math.round(muStar).toLocaleString()}):** 200W MA \`$${Math.round(sma200w).toLocaleString()}\` • TMM \`$${Math.round(tmm).toLocaleString()}\` • RP \`$${Math.round(realized).toLocaleString()}\` | P10 \`$${Math.round(p10).toLocaleString()}\` – P50 \`$${Math.round(p50).toLocaleString()}\` – P90 \`$${Math.round(p90).toLocaleString()}\`\n` +
    `- **Hard Gate & Sizing:** Payoff \`${payoff.toFixed(2)}x\` → Applied \`${appliedMult.toFixed(2)}x\` (${hardGateActive ? 'Hard Gate Locked · 0% Leverage' : 'Active'}) | Mempool \`${fee} sat/vB\`.`
  );
}

/**
 * Concise single-turn edge helper for Telegram Bot `/ai <question>` and direct natural-language chat.
 */
export async function runTelegramQuantAiQuestion(
  aiBinding: WorkersAiBinding | undefined,
  question: string,
  locale: 'vi' | 'en',
  telemetry: Record<string, unknown>,
  mode: 'simple' | 'pro' = 'simple',
  db?: D1Database,
  riskLocked = false
): Promise<{ text: string; model: string }> {
  if (db && locale === 'vi' && relevant(question)) {
    return btcAnswer(db, question, riskLocked, async (prompt) => {
      if (!aiBinding) return '';
      const model = WORKERS_AI_MODEL_TIERS.fast[0];
      const input = buildWorkersAiInputPayload(model, [
        { role: 'system', content: prompt },
        { role: 'user', content: question.slice(0, 600) },
      ], undefined, false, 'fast');
      const raw = await withTimeout(aiBinding.run(model, input), 4300, 'btc-methods');
      return normalizeWorkersAiResponse(raw).content || '';
    });
  }
  if (db && /\b(btc|bitcoin)\b/i.test(question)) {
    const evidence = await readFrame(db);
    if (evidence) telemetry = { ...telemetry, btcTechnicalEvidence: evidence };
  }
  if (!aiBinding) {
    return {
      text: buildTelegramDeterministicQuantReply(question, locale, telemetry, mode),
      model: 'ssot-offline-engine',
    };
  }

  const sysPrompt =
    mode === 'simple'
      ? locale === 'vi'
        ? `Bạn là trợ lý Bitcoin thân thiện @AtorynBot ở chế độ Dễ hiểu cho nhà đầu tư cá nhân. Chỉ dùng số liệu thực trong TELEMETRY. Giải thích dễ hiểu, không dùng biệt ngữ học thuật khó hiểu (tránh nói Markov, Ornstein-Uhlenbeck, Kelly trừ khi người dùng hỏi). Trả lời súc tích (< 950 ký tự) gồm 3 gạch đầu dòng ngắn: 1) Nhận định giá & vùng an toàn hiện tại, 2) Rủi ro ngắn hạn cần chú ý, 3) Bước hành động chia vốn cụ thể.\nTELEMETRY=${JSON.stringify(telemetry)}`
        : `You are @AtorynBot, a clear, plain-English Bitcoin accumulation assistant in Simple Mode. Cite only exact numbers from TELEMETRY. Avoid academic quant jargon unless asked. Keep reply crisp (< 950 chars) with 3 bullets: 1) Current value verdict & safety floors, 2) Key near-term risk, 3) Practical split-buy next step.\nTELEMETRY=${JSON.stringify(telemetry)}`
      : locale === 'vi'
        ? `Bạn là trợ lý định lượng Bitcoin chuẩn tổ chức (@AtorynBot) ở chế độ Chuyên sâu. Chỉ dùng số liệu thực trong TELEMETRY (4-State Markov Regime, Nón OU 90D μ*/P10/P50/P90, Sàn Giá Vốn 3 Lớp 200W MA/TMM/Realized Price, Volatility-Targeted Kelly). Trả lời súc tích (< 1100 ký tự), đúng 3 gạch đầu dòng Markdown gọn với con số chính xác.\nTELEMETRY=${JSON.stringify(telemetry)}`
        : `You are the Institutional Telegram Bitcoin Quant Copilot (@AtorynBot) in Pro Mode. Cite only exact metrics from TELEMETRY (4-State Markov Regime, 90D OU Cone μ*/P10/P50/P90, 3-Layer Floors 200W MA/TMM/Realized Price, Volatility-Targeted Kelly). Crisp (< 1100 chars), 3 clean Markdown bullets with exact figures.\nTELEMETRY=${JSON.stringify(telemetry)}`;

  const tgTier1Start = Date.now();
  for (const model of WORKERS_AI_MODEL_TIERS.fast) {
    const remainingMs = 10_000 - (Date.now() - tgTier1Start);
    if (remainingMs <= 1200) break;
    try {
      const inputs = buildWorkersAiInputPayload(
        model,
        [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: question },
        ],
        undefined,
        false,
        'fast'
      );
      const out = await withTimeout((aiBinding as any).run(model, inputs), remainingMs, `tg:${model}`);
      const normalized = normalizeWorkersAiResponse(out);
      if (normalized.content) {
        return { text: normalized.content, model };
      }
    } catch {
      // try next fast model
    }
  }

  // Tier 2 (8s fast zero-tool) -> Tier 3 (0ms deterministic SSOT) for Telegram
  const workerSsot = extractWorkerSsotFromTelemetry(telemetry);
  if (workerSsot) {
    const resilient = await runResilientAiChat(
      { AI: aiBinding },
      question,
      workerSsot,
      mode,
      async () => {
        throw new Error('TELEGRAM_PRIMARY_EXHAUSTED');
      },
      locale
    );
    return {
      text: resilient.reply,
      model: resilient.modelUsed,
    };
  }

  return {
    text: buildTelegramDeterministicQuantReply(question, locale, telemetry, mode),
    model: 'ssot-offline-fallback',
  };
}
