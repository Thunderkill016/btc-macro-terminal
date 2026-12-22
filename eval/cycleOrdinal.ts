// Secondary research run. One regressor and a penalized intercept. The fixed
// penalty is equivalent to scaling overlapping log likelihoods by 1 / horizon.
// Binning by the actual displayed integer retains exactly the same objective.
const feature = (score: number) => {
  if (!Number.isInteger(score) || score < 0 || score > 100) throw Error('Invalid displayed score');
  return (score - 50) / 50;
};
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export class OrdinalForecast {
  private readonly counts = new Map<number,{ up: number; n: number }>();
  private a = 0;
  private b = 0;

  constructor(private readonly h: number) {
    if (!Number.isInteger(h) || h < 1) throw Error('Invalid horizon');
  }

  observe(score: number, up: boolean) {
    const x = feature(score);
    const totals = this.counts.get(x) ?? { up:0, n:0 };
    totals.up += Number(up);
    totals.n++;
    this.counts.set(x, totals);
  }

  predict(score: number) {
    const x = feature(score);
    // Two-dimensional Newton steps, starting at the previous fit. Both
    // coefficients have a zero-centred L2 penalty. Each horizon has its own fit.
    for (let i=0; i<30; i++) {
      let ga = this.h*this.a, gb = this.h*this.b;
      let aa = this.h, ab = 0, bb = this.h;
      for (const [z, {n,up}] of this.counts) {
        const p = sigmoid(this.a + this.b*z);
        const error = n*p-up, w = n*p*(1-p);
        ga += error;
        gb += z*error;
        aa += w;
        ab += w*z;
        bb += w*z*z;
      }
      const det = aa*bb-ab*ab;
      const da = (bb*ga-ab*gb)/det, db = (aa*gb-ab*ga)/det;
      this.a -= da;
      this.b -= db;
      if (Math.max(Math.abs(da),Math.abs(db)) < 1e-10) return sigmoid(this.a + this.b*x);
    }
    throw Error('Cycle forecast failed to converge');
  }
}

// Fraction of positive-negative pairs ordered correctly, half credit for ties.
// Pooled across origins, so this is descriptive, not a trading performance test.
export function rankAuc(rows: { score: number; y: number }[]) {
  const sorted = [...rows].sort((a,b) => a.score-b.score);
  let pairs = 0, positives = 0, negatives = 0;
  for (let i=0; i<sorted.length;) {
    let pos=0, neg=0;
    const score = sorted[i].score;
    if (!Number.isFinite(score)) throw Error('Invalid rank');
    while (i<sorted.length && sorted[i].score===score) {
      const {y} = sorted[i++];
      if (y===1) pos++;
      else if (y===0) neg++;
      else throw Error('Invalid outcome');
    }
    pairs += pos*(neg/2 + negatives);
    negatives += neg;
    positives += pos;
  }
  return positives && negatives ? Number((pairs/(positives*negatives)).toFixed(6)) : null;
}
