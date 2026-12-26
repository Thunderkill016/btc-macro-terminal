import { buildCanonical, type CanonicalStrategy } from '../domain/quant/canonicalSnapshot';
import { calculateInstitutionalCommandDesk, buildDefaultInstitutionalInput } from '../domain/quant/institutionalQuantEngine';
import { buildEffectiveGate } from '../domain/quant/effectiveGateBuilder';

export function canonicalFixture(mult = 0.65, now = Date.now() - 1000, spotPrice = 46404) {
  const model = calculateInstitutionalCommandDesk(buildDefaultInstitutionalInput({spotPrice}));
  const desk = { regimeResult: model.regimeResult, kellyMultiplier: 1.47, payoffRatio: model.payoffRatio };
  const hmmBearishProb = desk.regimeResult.probabilities.DISTRIBUTION_BEAR / 100;
  const effective = buildEffectiveGate({
    sma200d:47000, sthCostBasis:49000, oiUsd:1e9, powerLawFairValue:60000, coinbasePremiumPct:0,
    spotPrice, mvrv: 0.93, realizedPrice: 49900, sma200w:44100, etfNetFlow7dUsdM:-660.6,
    rawPillarMultiplier:2, rawKellyMultiplier:desk.kellyMultiplier, rawCapitulationUnlocked:true,
    hmmBearishProb, persistedGate:{gateState:'DEEP_DISCOUNT_UNCONFIRMED', appliedMultiplier:mult,isHardGateLocked:true},
  });
  const strategy: CanonicalStrategy = {source:'edge-v6.1', spotTime:now, desk, hmmBearishProb, bmaProbUpPct:null, regimeFallback:true, effective};
  const snapshot = buildCanonical({live:{price:spotPrice,timestamp:now,spotSources:['Kraken']},quant:{strategy}},null,now);
  snapshot.limits={dateUtc:new Date(now).toISOString().slice(0,10),anchoredAtUtc:new Date(now).toISOString(),
    basis:{date:new Date(now-86400000).toISOString().slice(0,10),close:50000,venue:'Coinbase',unit:'USD'},
    tier2LimitUsd:48000,tier3LimitUsd:44000};
  return snapshot;
}
