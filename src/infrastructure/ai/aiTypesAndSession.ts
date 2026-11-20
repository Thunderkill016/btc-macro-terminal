export type AiModelTier = 'auto' | 'reasoning' | 'fast';
export type ByokProvider = 'gemini' | 'openai' | 'openrouter';

export interface ByokSessionConfig {
  provider: ByokProvider;
  apiKey: string;
  model?: string;
}

export interface AiToolTraceItem {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  summary: string;
  data?: Record<string, unknown>;
}

export interface StagedDcaOrderProposal {
  id: string;
  amountUsd: number;
  limitPriceUsd: number;
  btcEstimated: number;
  rationale: string;
  status: 'pending' | 'executed' | 'dismissed';
  executedAt?: number;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string | null;
  modelUsed?: string;
  provider?: string;
  latencyMs?: number;
  isStreaming?: boolean;
  isOfflineFallback?: boolean;
  toolTraces?: AiToolTraceItem[];
  stagedOrder?: StagedDcaOrderProposal;
  timestamp: number;
}

export interface ClientToolExecutionOutput {
  summary: string;
  data: Record<string, unknown>;
  stagedOrder?: StagedDcaOrderProposal;
}

export interface WorkerChatApiMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }[];
}

export interface RunQuantAiTurnOptions {
  history: AiChatMessage[];
  userPrompt: string;
  locale: 'vi' | 'en';
  modelTier: AiModelTier;
  abortSignal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  onToolTrace?: (trace: AiToolTraceItem) => void;
  onStagedOrder?: (order: StagedDcaOrderProposal) => void;
  onMeta?: (meta: { model: string; provider: string }) => void;
}

export interface RunQuantAiTurnResult {
  content: string;
  reasoning: string | null;
  modelUsed: string;
  provider: string;
  latencyMs: number;
  isOfflineFallback: boolean;
  toolTraces: AiToolTraceItem[];
  stagedOrder?: StagedDcaOrderProposal;
}

const SESSION_BYOK_STORAGE_KEY = 'btc_terminal_ephemeral_byok_v1';

export function getSessionByokConfig(): ByokSessionConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_BYOK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ByokSessionConfig>;
    if (!parsed.apiKey?.trim()) return null;
    const provider: ByokProvider =
      parsed.provider === 'openai' || parsed.provider === 'openrouter'
        ? parsed.provider
        : 'gemini';
    return {
      provider,
      apiKey: parsed.apiKey.trim(),
      model: parsed.model?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

export function setSessionByokConfig(cfg: ByokSessionConfig): void {
  if (typeof window === 'undefined') return;
  try {
    if (!cfg.apiKey.trim()) {
      window.sessionStorage.removeItem(SESSION_BYOK_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(
      SESSION_BYOK_STORAGE_KEY,
      JSON.stringify({
        provider: cfg.provider,
        apiKey: cfg.apiKey.trim(),
        model: cfg.model?.trim() || undefined,
      })
    );
  } catch {
    // Ignore storage quota issues in strict privacy contexts
  }
}

export function clearSessionByokConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SESSION_BYOK_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Standard Normal CDF approximation (Abramowitz & Stegun 7.1.26, error < 1.5e-7).
 */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}
