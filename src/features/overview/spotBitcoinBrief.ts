import {publicLabel} from '../../domain/quant/publicLabels';
import { currentStrategy, formatReference, isStale, LEVEL_KEYS, validTime, type CanonicalSnapshot, type Reference } from '../../domain/quant/canonicalSnapshot';
import { separateLenses } from '../../domain/quant/canonicalLenses';
import { DEFAULT_MAX_AGE_MS } from '../../domain/quant/dataContractGuards';
import { auditLines } from '../../domain/quant/phase2Audit';
import type { InstitutionalDerivativesResponse } from '../../infrastructure/api/institutionalQuantClient';
import { formatNumber, formatSignedPct } from '../../lib/formatters';
import { quoteText, type spotStatus } from '../../lib/spotStatus';
import type { CandlestickData } from '../../types';
import { overviewDailyCloses } from './overviewDailyCloses';

export const anchorLabels = { dca200d:'DCA 200D', ma200w:'MA 200W', realized:'Realized Price', tmm:'TMM' };

export function overviewLenses(snapshot: CanonicalSnapshot | null) {
  const {leading, standalone} = snapshot?.lenses ?? separateLenses({}, 0);
  return {
    leading: [
      ['Macro', leading.macro],
      ['Capital Flows', leading.capitalFlows],
      ['Investor Behaviour', leading.investorBehaviour.primary],
      ['On-Chain Activity', leading.onChainActivity],
    ] as const,
    standalone: [
      ['Cycle Position', standalone.cyclePosition],
      ['Derivatives', standalone.derivatives],
      ['Vietnam & Cross-Asset', standalone.vietnamCrossAsset],
    ] as const,
    nupl: leading.investorBehaviour.referenceOnly,
  };
}

type Lens = ReturnType<typeof overviewLenses>['leading'][number][1];
export function lensValue(lens: Lens) {
  const obs = lens.observation;
  if (!obs) return '—';
  if (lens.unit === 'ratio') return formatNumber(obs.value) + '×';
  return obs.value.toLocaleString('en-US', {maximumFractionDigits:2}) +
    (lens.unit === '%' ? '%' : ' ' + lens.unit);
}

export function utcStamp(asOf: string) {
  return asOf.slice(0,16).replace('T',' ') + ' UTC';
}

export function marketStance(snapshot: CanonicalSnapshot | null, now:number, vi:boolean) {
  const strategy = currentStrategy(snapshot,now);
  if (!strategy || strategy.regimeFallback || strategy.effective.frozenByMissingData || !snapshot?.etf7d ||
      !validTime(snapshot.etf7d.asOf,now) || now-Date.parse(snapshot.etf7d.asOf)>DEFAULT_MAX_AGE_MS.etf_flows) return null;
  const {layer2Flow,layer3Trend} = strategy.effective.v61Decision;
  const flow = {NEGATIVE_FLOW:-1, NEUTRAL_STABILIZING:0, POSITIVE_FLOW:1}[layer2Flow];
  const trend = {BEARISH_UNCONFIRMED:-1, NEUTRAL_CONSOLIDATING:0, BULLISH_CONFIRMED:1}[layer3Trend];
  const index = 2 + flow + trend;
  if (!Number.isInteger(index) || index<0 || index>4) return null;
  const dir = vi ? ['tiêu cực','trung tính','tích cực'] : ['negative','neutral','positive'];
  return {index, reason:vi ? 'Dòng vốn '+dir[flow+1]+' · Xu hướng '+dir[trend+1]
    : 'Flows '+dir[flow+1]+' · Trend '+dir[trend+1], asOf:snapshot.spot!.asOf};
}

export function counterRatios(snapshot: CanonicalSnapshot | null, now:number, vi:boolean) {
  const spot = snapshot?.spot;
  return (['realized','ma200w'] as const).map(key => {
    const point = snapshot?.levels[key];
    const ratio = spot && point && spot.unit === point.unit && validTime(spot.asOf,now) &&
      validTime(point.asOf,now) && spot.value > 0 && point.value > 0 && Number.isFinite(spot.value/point.value)
        ? spot.value/point.value : null;
    const stale = ratio != null && (isStale(point!,key,now) || now-Date.parse(spot!.asOf)>DEFAULT_MAX_AGE_MS.spot);
    return {key, label:key==='realized'?'Spot / RP':'Spot / MA 200W', ratio,
      value:ratio == null ? '—' : formatNumber(ratio,3)+'×',
      asOf:ratio == null ? null : 'Spot '+utcStamp(spot!.asOf)+' · '+anchorLabels[key]+' '+utcStamp(point!.asOf)+
        (stale ? (vi?' · Cũ':' · Stale') : '')+(point!.estimated ? (vi?' · Ước tính':' · Estimated') : '')};
  });
}

export function closeReturn7d(candles: CandlestickData[], now:number) {
  const {source,points} = overviewDailyCloses(candles,now,8);
  const last = points[7];
  return last ? {pct:100*(last.close/points[0].close-1), source, asOf:last.time} : null;
}

type BriefInput = {
  snapshot:CanonicalSnapshot|null; spot:ReturnType<typeof spotStatus>; change24h:number;
  candles:CandlestickData[]; surface?:InstitutionalDerivativesResponse['options_surface']|null;
  now:number; vi:boolean;
};

export function buildSpotBrief({snapshot,spot,change24h,candles,surface,now,vi}:BriefInput) {
  const lenses = overviewLenses(snapshot), weekly = closeReturn7d(candles,now);
  const gate = currentStrategy(snapshot,now)?.effective, seen = spot.event ?? spot.received;
  const msg = vi ? 'Chưa có dữ liệu' : 'Unavailable';
  const dated = (p:Reference|null|undefined, stale:boolean) => p
    ? formatReference(p)+' · '+p.source+' · as-of '+utcStamp(p.asOf)+
      (p.estimated ? (vi?' · Ước tính':' · Estimated') : '')+(stale ? (vi?' · Cũ':' · Stale') : '')
    : msg;
  const quoteAt = seen && spot.price != null ? new Intl.DateTimeFormat('en-GB',{
    timeZone:'Asia/Ho_Chi_Minh', dateStyle:'short', timeStyle:'medium',
  }).format(new Date(seen.utc.replace(' ','T').replace(' UTC','Z'))) + ' GMT+7' : msg;
  const lensLine = (title:string,lens:Lens) => {
    const o=lens.observation;
    return '- '+title+' · '+lens.series+' '+lensValue(lens)+(o
      ? ' · '+publicLabel(o.source)+' · '+(o.clock==='received'?'received ':'as-of ')+utcStamp(o.asOf)+(o.delayed?' · '+(vi?'Trễ':'Delayed'):'')
      : '');
  };
  const observedOptions = surface?.source==='deribit_public_v2' && surface.freshness_status==='live' &&
    validTime(surface.fetched_at_utc,now) && now-Date.parse(surface.fetched_at_utc)<=DEFAULT_MAX_AGE_MS.oi_aggregated;
  const formula = (n:number|null|undefined,ok:boolean,suffix:string) => ok && typeof n==='number' && Number.isFinite(n)
    ? formatNumber(n)+suffix : '—';
  return [
    '## Spot Bitcoin · @spotbtc9999',
    '- BTC Spot '+quoteText(spot)+' · '+spot.source+' · as-of '+quoteAt+
      (seen?.stale ? (vi?' · Cũ':' · Stale') : ''),
    '- 24h '+(spot.feed && spot.price!=null && seen && Number.isFinite(change24h) ? formatSignedPct(change24h,2) : '—')+
      ' · 7D '+(weekly ? formatSignedPct(weekly.pct,2)+' ('+(vi?'đóng 1D UTC':'UTC daily closes')+
        ' · '+weekly.source+' · '+weekly.asOf+')' : '—'),
    '### '+(vi?'4 mốc giá vốn':'4 cost anchors'),
    ...LEVEL_KEYS.map(key=>'- '+anchorLabels[key]+' · '+dated(snapshot?.levels[key],
      !!snapshot?.levels[key] && isStale(snapshot.levels[key]!,key,now))),
    '### Leading Lenses',
    ...lenses.leading.map(([title,lens])=>lensLine(title,lens)),
    lensLine(vi?'Tham khảo':'Reference',lenses.nupl),
    '- STH · '+dated(snapshot?.sth,!!snapshot?.sth && isStale(snapshot.sth,'sth',now)),
    '### Standalone Lenses',
    ...lenses.standalone.map(([title,lens])=>lensLine(title,lens)),
    '- Deribit · DVOL '+formula(surface?.dvol_index,!!observedOptions && !!surface?.dvol_observed,'%')+
      ' · Skew 25Δ '+formula(surface?.put_call_25d_skew_pct,!!observedOptions && !!surface?.skew_observed,'%')+
      ' · Max Pain '+formula(surface?.max_pain_usd,!!observedOptions && !!surface && surface.max_pain_usd>0 &&
        surface.total_options_oi_btc>0,' USD')+(observedOptions?' · received '+utcStamp(surface!.fetched_at_utc!):''),
    '### Hard Gate v6.1',
    '- '+(gate ? formatNumber(gate.appliedMultiplier)+'× · '+(vi?gate.labelVi:gate.labelEn)+
      ' · as-of '+utcStamp(snapshot!.spot!.asOf) : msg),
    ...counterRatios(snapshot,now,vi).map(r=>'- '+r.label+' · '+r.value+(r.asOf?' · '+r.asOf:'')),
    vi ? '- Vô hiệu hóa hồi phục nhanh nếu Spot thủng 85% mốc thấp hơn giữa RP và MA 200W. Xác nhận tăng riêng khi đóng tuần trên MA 200W.'
      : '- Rapid recovery invalidated below 85% of the lower of RP and MA 200W. Separate upside confirmation on a weekly close above MA 200W.',
    '### OOS · Shadow Mode',
    ...auditLines(vi).filter((_,i)=>i===1 || i===2 || i===4).map(line=>'- '+line),
    vi ? '- Shadow chỉ ghi log. Chưa kiểm chứng hiệu quả live.' : '- Shadow logs only. Live performance remains unverified.',
  ].join('\n');
}
