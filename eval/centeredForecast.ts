// Exploratory forecast of an increase. Fit a single nonnegative slope on
// mature observations, anchoring the mean historical valuation at p=0.5.
// Minimize squared error plus H*slope^2. No intercept learned from overlapping
// bull/bear runs. Compare with the same learner using the old miner proxies.
export class CenteredForecast {
  private n=0;
  private sum=0;
  private squares=0;
  private up=0;
  private upSum=0;

  constructor(private readonly h:number) {
    if (!Number.isInteger(h) || h<1) throw Error('Invalid horizon');
  }

  private scale(score:number) {
    if (!Number.isInteger(score) || score<0 || score>100) throw Error('Invalid cycle score');
    return (score-50)/50;
  }

  observe(score:number, up:boolean) {
    const x=this.scale(score);
    this.n++;
    this.sum+=x;
    this.squares+=x*x;
    if(up) { this.up++; this.upSum+=x; }
  }

  predict(score:number) {
    const x=this.scale(score);
    if(!this.n) return .5;
    const mean=this.sum/this.n;
    const numerator=this.upSum-mean*this.up;
    const slope=Math.max(0,numerator/(this.squares-mean*this.sum+this.h));
    return Math.max(0,Math.min(1,.5+slope*(x-mean)));
  }
}
