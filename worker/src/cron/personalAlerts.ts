/**
 * ==============================================================================
 * Personal High-Signal Event-Driven Telegram Alerts (Zero Migration D1 State)
 * ==============================================================================
 * Evaluates 4 high-signal personal trading alerts strictly for the owner DM:
 *  1. GEX_GAMMA_FLIP_NEG      — Spot < Gamma Flip * 0.995 & Negative GEX (30m dwell, 12h CD)
 *  2. STH_RP_CLOSE_BREAK      — H4 bucket close crossing fresh STH-RP ±1% (24h CD)
 *  3. CB_PREMIUM_PERSIST_FLIP — 6h persistent Coinbase Premium + 24h avg >= ±0.03% (24h CD)
 *  4. OI_BTC_EXTREME_SPIKE    — OI-BTC 24h >= +8% w/ hot funding or <= -10% flush (12h CD)
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import type { Env } from '../core/types';
import { sendTelegramMessage } from '../telegram/telegramClient';

export const PERSONAL_ALERTS_STATE_KEY = 'atoryn_personal_alerts_v1';
const DEFAULT_OWNER_CHAT_ID = '1962417775';

const GEX_DWELL_MS = 30 * 60_000;
const GEX_COOLDOWN_MS = 12 * 3600_000;
const STH_COOLDOWN_MS = 24 * 3600_000;
const CB_COOLDOWN_MS = 24 * 3600_000;
const OI_COOLDOWN_MS = 12 * 3600_000;
const H4_MS = 4 * 3600_000;

export interface PersonalAlertInputs {
  spotUsd: number;
  priceChange24hPct: number | null;
  gammaFlipUsd: number | null;
  gammaRegime: 'POSITIVE_DAMPENING' | 'NEGATIVE_AMPLIFYING' | 'NEUTRAL' | null;
  sthRealizedPriceUsd: number | null;
  sthStale: boolean;
  cbPremiumAvg24hPct: number | null;
  cbPremiumHourly: Array<{ premiumPct?: number | null }> | null;
  oiChange24hUsdPct: number | null;
  funding8hPct: number | null;
}

export interface PersonalAlertsState {
  gex: {
    armed: boolean;
    pendingSinceMs: number | null;
    lastFiredMs: number | null;
  };
  sth: {
    lastSide: 'ABOVE' | 'BELOW' | null;
    lastCheckedH4Bucket: number | null;
    lastFiredMs: number | null;
  };
  cb: {
    armed: boolean;
    lastDir: 'BULL' | 'BEAR' | null;
    lastFiredMs: number | null;
  };
  oi: {
    armed: boolean;
    lastKind: 'OVERHEATED' | 'FLUSH' | null;
    lastFiredMs: number | null;
  };
  lastEvaluatedAtUtc: string;
  lastSummary: {
    spotUsd: number;
    gammaFlipUsd: number | null;
    gammaRegime: string | null;
    sthRealizedPriceUsd: number | null;
    sthStale: boolean;
    cbPremiumAvg24hPct: number | null;
    oiBtcChg24hPct: number | null;
    fundingAnnPct: number | null;
  };
}

export interface PersonalAlertMessage {
  ruleId: 'GEX_GAMMA_FLIP_NEG' | 'STH_RP_CLOSE_BREAK' | 'CB_PREMIUM_PERSIST_FLIP' | 'OI_BTC_EXTREME_SPIKE';
  textHtml: string;
}

function defaultState(nowMs: number): PersonalAlertsState {
  return {
    gex: { armed: true, pendingSinceMs: null, lastFiredMs: null },
    sth: { lastSide: null, lastCheckedH4Bucket: null, lastFiredMs: null },
    cb: { armed: true, lastDir: null, lastFiredMs: null },
    oi: { armed: true, lastKind: null, lastFiredMs: null },
    lastEvaluatedAtUtc: new Date(nowMs).toISOString(),
    lastSummary: {
      spotUsd: 0,
      gammaFlipUsd: null,
      gammaRegime: null,
      sthRealizedPriceUsd: null,
      sthStale: true,
      cbPremiumAvg24hPct: null,
      oiBtcChg24hPct: null,
      fundingAnnPct: null,
    },
  };
}

function fmtUsd(v: number): string {
  return '$' + Math.round(v).toLocaleString('en-US');
}

function fmtSigned(v: number, digits = 2, suffix = '%'): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${suffix}`;
}

export function computeOiBtcChange24h(
  oiChange24hUsdPct: number | null,
  priceChange24hPct: number | null
): number | null {
  if (oiChange24hUsdPct == null || !Number.isFinite(oiChange24hUsdPct)) return null;
  if (priceChange24hPct != null && Number.isFinite(priceChange24hPct) && priceChange24hPct > -95) {
    return Number((((1 + oiChange24hUsdPct / 100) / (1 + priceChange24hPct / 100) - 1) * 100).toFixed(2));
  }
  return Number(oiChange24hUsdPct.toFixed(2));
}

export function evaluatePersonalAlertsStep(
  prev: PersonalAlertsState | null,
  inputs: PersonalAlertInputs,
  nowMs = Date.now()
): { nextState: PersonalAlertsState; alerts: PersonalAlertMessage[] } {
  const base = prev ?? defaultState(nowMs);
  const next: PersonalAlertsState = {
    gex: { ...base.gex },
    sth: { ...base.sth },
    cb: { ...base.cb },
    oi: { ...base.oi },
    lastEvaluatedAtUtc: new Date(nowMs).toISOString(),
    lastSummary: { ...base.lastSummary },
  };
  const alerts: PersonalAlertMessage[] = [];
  const spot = Number(inputs.spotUsd);
  const oiBtcChg24h = computeOiBtcChange24h(inputs.oiChange24hUsdPct, inputs.priceChange24hPct);
  const fundingAnnPct =
    inputs.funding8hPct != null && Number.isFinite(inputs.funding8hPct)
      ? Number((inputs.funding8hPct * 3 * 365).toFixed(2))
      : null;

  next.lastSummary = {
    spotUsd: Number.isFinite(spot) ? Math.round(spot) : 0,
    gammaFlipUsd: inputs.gammaFlipUsd,
    gammaRegime: inputs.gammaRegime,
    sthRealizedPriceUsd: inputs.sthRealizedPriceUsd,
    sthStale: inputs.sthStale,
    cbPremiumAvg24hPct: inputs.cbPremiumAvg24hPct,
    oiBtcChg24hPct: oiBtcChg24h,
    fundingAnnPct,
  };

  if (!(spot > 1000)) {
    return { nextState: next, alerts };
  }

  // 1. GEX_GAMMA_FLIP_NEG (30m dwell, 12h cooldown, hysteresis reset above Flip +0.5% or Positive GEX)
  if (inputs.gammaFlipUsd != null && inputs.gammaFlipUsd > 1000 && inputs.gammaRegime != null) {
    const flip = inputs.gammaFlipUsd;
    const isTrigger = spot < flip * 0.995 && inputs.gammaRegime === 'NEGATIVE_AMPLIFYING';
    const isReset = spot > flip * 1.005 || inputs.gammaRegime === 'POSITIVE_DAMPENING';
    if (isReset) {
      next.gex.armed = true;
      next.gex.pendingSinceMs = null;
    } else if (isTrigger) {
      if (next.gex.pendingSinceMs == null) next.gex.pendingSinceMs = nowMs;
      const heldLongEnough = nowMs - next.gex.pendingSinceMs >= GEX_DWELL_MS;
      const cdOk = next.gex.lastFiredMs == null || nowMs - next.gex.lastFiredMs >= GEX_COOLDOWN_MS;
      if (next.gex.armed && heldLongEnough && cdOk) {
        next.gex.armed = false;
        next.gex.lastFiredMs = nowMs;
        const distPct = ((spot - flip) / flip) * 100;
        alerts.push({
          ruleId: 'GEX_GAMMA_FLIP_NEG',
          textHtml:
            `⚠️ <b>GEX ÂM · PHÁ VỠ GAMMA FLIP</b>\n` +
            `Spot: <b>${fmtUsd(spot)}</b> (${fmtSigned(distPct, 2)} so với Flip <b>${fmtUsd(flip)}</b>)\n` +
            `Chế độ: <b>NEGATIVE_AMPLIFYING</b> (duy trì ≥ 30 phút)\n` +
            `Hành động: <b>Siết SL theo Mark Price, giảm size, không bắt đáy cảm tính.</b>`,
        });
      }
    } else {
      next.gex.pendingSinceMs = null;
    }
  }

  // 2. STH_RP_CLOSE_BREAK (H4 bucket boundary crossing ±1%, ignored when STH is stale)
  if (!inputs.sthStale && inputs.sthRealizedPriceUsd != null && inputs.sthRealizedPriceUsd > 1000) {
    const sthRp = inputs.sthRealizedPriceUsd;
    const h4Bucket = Math.floor(nowMs / H4_MS);
    const curSide: 'ABOVE' | 'BELOW' | null =
      spot >= sthRp * 1.01 ? 'ABOVE' : spot <= sthRp * 0.99 ? 'BELOW' : null;
    if (next.sth.lastCheckedH4Bucket == null) {
      next.sth.lastCheckedH4Bucket = h4Bucket;
      if (curSide) next.sth.lastSide = curSide;
    } else if (h4Bucket > next.sth.lastCheckedH4Bucket) {
      const prevSide = next.sth.lastSide;
      next.sth.lastCheckedH4Bucket = h4Bucket;
      if (curSide) {
        const cdOk = next.sth.lastFiredMs == null || nowMs - next.sth.lastFiredMs >= STH_COOLDOWN_MS;
        if (prevSide && prevSide !== curSide && cdOk) {
          next.sth.lastFiredMs = nowMs;
          const distPct = ((spot - sthRp) / sthRp) * 100;
          const title =
            curSide === 'BELOW' ? '🔴 <b>ĐÓNG NẾN H4 MẤT STH-RP</b>' : '🟢 <b>ĐÓNG NẾN H4 LẤY LẠI STH-RP</b>';
          const action =
            curSide === 'BELOW'
              ? 'Ưu tiên phòng thủ / Cash, không DCA ngược giá vốn STH.'
              : 'Phe ngắn hạn lấy lại giá vốn — chờ retest giữ vững rồi mới lên kế hoạch Long.';
          alerts.push({
            ruleId: 'STH_RP_CLOSE_BREAK',
            textHtml:
              `${title}\n` +
              `Spot: <b>${fmtUsd(spot)}</b> vs STH-RP: <b>${fmtUsd(sthRp)}</b> (${fmtSigned(distPct, 2)})\n` +
              `Hành động: <b>${action}</b>`,
          });
        }
        next.sth.lastSide = curSide;
      }
    }
  }

  // 3. CB_PREMIUM_PERSIST_FLIP (6 consecutive hourly bars > +0.015% or < -0.015% + avg24h >= ±0.03%)
  const cbAvg = inputs.cbPremiumAvg24hPct;
  const last6 = Array.isArray(inputs.cbPremiumHourly)
    ? inputs.cbPremiumHourly.slice(-6).map((x) => Number(x?.premiumPct)).filter((v) => Number.isFinite(v))
    : [];
  if (cbAvg != null && Number.isFinite(cbAvg) && last6.length === 6) {
    const allBull6h = last6.every((v) => v > 0.015) && cbAvg >= 0.03;
    const allBear6h = last6.every((v) => v < -0.015) && cbAvg <= -0.03;
    if (Math.abs(cbAvg) <= 0.015) {
      next.cb.armed = true;
    } else if (allBull6h || allBear6h) {
      const dir: 'BULL' | 'BEAR' = allBull6h ? 'BULL' : 'BEAR';
      const flipped = next.cb.lastDir != null && next.cb.lastDir !== dir;
      const cdOk = next.cb.lastFiredMs == null || nowMs - next.cb.lastFiredMs >= CB_COOLDOWN_MS;
      if ((next.cb.armed || flipped) && cdOk) {
        next.cb.armed = false;
        next.cb.lastDir = dir;
        next.cb.lastFiredMs = nowMs;
        const icon = dir === 'BULL' ? '🟢' : '🔴';
        const label = dir === 'BULL' ? 'SPOT MỸ MUA RÒNG ≥ 6H' : 'SPOT MỸ BÁN RÒNG ≥ 6H';
        alerts.push({
          ruleId: 'CB_PREMIUM_PERSIST_FLIP',
          textHtml:
            `${icon} <b>COINBASE PREMIUM · ${label}</b>\n` +
            `TB 24h: <b>${fmtSigned(cbAvg, 4)}</b> · Spot: <b>${fmtUsd(spot)}</b>\n` +
            `6h liên tiếp đều ${dir === 'BULL' ? '> +0.015%' : '< -0.015%'}.\n` +
            `Hành động: <b>${dir === 'BULL' ? 'Xác nhận cầu Mỹ thật — ưu tiên Setup Long thuận GEX.' : 'Cầu Mỹ rút — cẩn trọng bẫy bull-trap.'}</b>`,
        });
      }
    }
  }

  // 4. OI_BTC_EXTREME_SPIKE (OI-BTC >= +8% w/ extreme funding OR <= -10% flush)
  if (oiBtcChg24h != null && Number.isFinite(oiBtcChg24h)) {
    const isOverheated =
      oiBtcChg24h >= 8 && fundingAnnPct != null && (fundingAnnPct >= 25 || fundingAnnPct <= -10);
    const isFlush = oiBtcChg24h <= -10;
    if (Math.abs(oiBtcChg24h) <= 4) {
      next.oi.armed = true;
    } else if (isOverheated || isFlush) {
      const kind: 'OVERHEATED' | 'FLUSH' = isFlush ? 'FLUSH' : 'OVERHEATED';
      const switched = next.oi.lastKind != null && next.oi.lastKind !== kind;
      const cdOk = next.oi.lastFiredMs == null || nowMs - next.oi.lastFiredMs >= OI_COOLDOWN_MS;
      if ((next.oi.armed || switched) && cdOk) {
        next.oi.armed = false;
        next.oi.lastKind = kind;
        next.oi.lastFiredMs = nowMs;
        alerts.push({
          ruleId: 'OI_BTC_EXTREME_SPIKE',
          textHtml:
            kind === 'FLUSH'
              ? `🧹 <b>QUÉT THANH LÝ · OI THEO BTC SỤP MẠNH</b>\n` +
                `OI-BTC 24h: <b>${fmtSigned(oiBtcChg24h, 2)}</b> · Funding năm: <b>${fundingAnnPct != null ? fmtSigned(fundingAnnPct, 1) : '—'}</b>\n` +
                `Spot: <b>${fmtUsd(spot)}</b>\n` +
                `Hành động: <b>Đợi biến động hạ nhiệt trước khi đánh hồi.</b>`
              : `🔥 <b>ĐÒN BẨY QUÁ NÓNG · OI THEO BTC TĂNG VỌT</b>\n` +
                `OI-BTC 24h: <b>${fmtSigned(oiBtcChg24h, 2)}</b> · Funding năm: <b>${fundingAnnPct != null ? fmtSigned(fundingAnnPct, 1) : '—'}</b>\n` +
                `Spot: <b>${fmtUsd(spot)}</b>\n` +
                `Hành động: <b>Không đuổi lệnh — nguy cơ quét 2 đầu rất cao.</b>`,
        });
      }
    }
  }

  return { nextState: next, alerts };
}

export async function evaluatePersonalAlertsCron(
  env: Env,
  inputs: PersonalAlertInputs,
  nowMs = Date.now()
): Promise<{ sentCount: number; ruleIds: string[] }> {
  const prevRow = await readD1EdgeCache<PersonalAlertsState>(env.DB, PERSONAL_ALERTS_STATE_KEY).catch(() => null);
  const { nextState, alerts } = evaluatePersonalAlertsStep(prevRow?.data ?? null, inputs, nowMs);
  await writeD1EdgeCache(env.DB, PERSONAL_ALERTS_STATE_KEY, nextState).catch(() => {});

  if (!alerts.length || !env.TELEGRAM_BOT_TOKEN) {
    return { sentCount: 0, ruleIds: [] };
  }
  let sentCount = 0;
  for (const a of alerts) {
    const ok = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, DEFAULT_OWNER_CHAT_ID, a.textHtml).catch(
      () => false
    );
    if (ok) sentCount++;
  }
  return { sentCount, ruleIds: alerts.map((a) => a.ruleId) };
}
