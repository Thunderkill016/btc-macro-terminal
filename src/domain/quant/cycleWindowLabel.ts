// The Gaussian score is symmetric. Only elapsed UTC days distinguish the two sides.
export function cycleWindowLabel(days:number|null|undefined,vi:boolean) {
  if (typeof days!=='number' || !Number.isFinite(days) || days<0) return '—';
  const delta = Math.round(days)-380;
  if (delta===0) return vi?'Đúng tâm 380D':'At 380D midpoint';
  if (delta>0) return vi?'Đã qua tâm 380D (+'+delta+' ngày)':'Past 380D midpoint (+'+delta+' days)';
  return vi?'Chưa tới tâm 380D (còn '+(-delta)+' ngày)':'Before 380D midpoint ('+(-delta)+' days left)';
}
