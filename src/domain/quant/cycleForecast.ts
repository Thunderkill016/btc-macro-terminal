// Research candidate. Does not size orders, change the 0-100 valuation score
// or turn that score into a percentage. Predictions use matured labels only.
export type CycleState = {
  trend: 'reclaim' | 'below' | 'above' | 'lost';
  band: 'deep' | 'discount' | 'neutral' | 'hot';
  miner: string;
  mvrv: number;
  price: number;
  sma200w: number;
};

const groups = (r: CycleState) => [
  'trend:' + r.trend, 'band:' + r.band, 'miner:' + r.miner,
  'mvrv:' + (r.mvrv < 1), 'weekly:' + (r.price < r.sma200w),
];

export class CycleFrequencyModel {
  private readonly bins = new Map<string, { up: number; n: number }>();
  private n = 0;
  private up = 0;
  constructor(private readonly horizon: number) {
    if (!Number.isInteger(horizon) || horizon < 1) throw Error('Invalid horizon');
  }

  observe(x: CycleState, up: boolean) {
    this.n++;
    this.up += Number(up);
    for (const key of groups(x)) {
      const bin = this.bins.get(key) ?? { up: 0, n: 0 };
      bin.up += Number(up);
      bin.n++;
      this.bins.set(key, bin);
    }
  }

  predict(x: CycleState) {
    if (this.n < 365) return null;
    const base = this.up / this.n;
    const [trend, score, miner, mvrv, weekly] = groups(x).map(key => {
      const { up, n } = this.bins.get(key) ?? { up: 0, n: 0 };
      return {
        raw: n ? up / n : base,
        // Shrink sparse conditions by one horizon of observations. Adjacent
        // h-day labels overlap heavily; this is a heuristic, not a fitted prior.
        pooled: (up + this.horizon * base) / (n + this.horizon),
      };
    });
    return {
      base, coinFlip: 0.5, trend: trend.raw, score: score.raw, mvrv: mvrv.raw, weekly: weekly.raw,
      // Fixed-weight ablations replace the omitted component with the base rate.
      noMiner: (2 * base + trend.pooled + score.pooled) / 4,
      noScore: (2 * base + trend.pooled + miner.pooled) / 4,
      candidate: (base + trend.pooled + score.pooled + miner.pooled) / 4,
      // Sensitivity check added after the shorter exploratory run. Treat a
      // horizon's worth of overlapping outcomes as one observation per prior side.
      conservative: [null, ...groups(x).slice(0,3)].reduce<number>((sum,key) => {
        const { up, n } = key === null ? { up:this.up, n:this.n } : this.bins.get(key) ?? { up:0, n:0 };
        return sum + (up + this.horizon) / (n + 2*this.horizon);
      }, 0) / 4,
    };
  }
}
