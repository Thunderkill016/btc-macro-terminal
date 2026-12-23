import audit from './phase2Results.json';
export { audit };

export function auditLines(vi = true) {
  const {conformal:c, dsr, pbo} = audit;
  const pct = (v:number) => (v*100).toFixed(1)+'%';
  const insufficient = vi ? 'Chưa đủ mẫu' : 'Insufficient sample';
  function statistic(name:string, x:{n:number; minimum:number; value:number|null}) {
    const state = x.value != null ? pct(x.value) : x.n < x.minimum || audit.trials < 2
      ? insufficient : vi ? 'Không xác định' : 'Undefined';
    return name+' · '+state+' · n='+x.n+' / min '+x.minimum;
  }
  const last = c.last as {origin:string; target:string; low:number; high:number} | null;
  const result = last && c.n ? [
    vi ? 'Độ phủ lịch sử' : 'Historical coverage',
    c.hits+'/'+c.n+' ('+pct(c.hits/c.n)+')',
    c.first+' → '+last.target,
    (vi ? 'Lợi suất kỳ cuối ' : 'Last return interval ')+last.origin+' → '+last.target+
      ' ['+pct(last.low)+', '+pct(last.high)+']',
  ].join(' · ') : insufficient+' · n='+c.n;
  return [
    'Purged walk-forward · BTC '+audit.horizonDays+'D · embargo '+audit.embargoDays+'D',
    statistic('DSR',dsr), statistic('PBO',pbo),
    (vi ? 'Chiến lược sau phí' : 'Net strategies')+' · '+audit.trials+
      (audit.source ? ' · '+audit.source+' · '+audit.selected+' · '+audit.first+' → '+audit.last : '')+
      ' · DSR '+(vi ? 'giả định thử nghiệm độc lập' : 'assumes independent trials')+
      ' · PBO (CSCV, n='+pbo.used+')',
    'Conformal 80% · RW/EWMA · '+result,
    c.source+' · '+(vi ? 'Dữ liệu local. Đây là đường cơ sở lịch sử, chưa kiểm chứng Shadow hay độ phủ live.'
      : 'Local historical baseline. Shadow and live coverage remain unverified.'),
  ];
}
