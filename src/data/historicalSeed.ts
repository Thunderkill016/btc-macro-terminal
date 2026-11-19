import { MacroData } from '../types';
import { CANONICAL_P2P_FX_BENCHMARKS } from '../domain/quant/sharedCoreMath';
export {
  BITCOIN_GENESIS_EPOCH,
  getDaysSinceGenesis,
  calculatePowerLawAtDate,
  getMonotonic200WMA,
} from '../domain/quant/cycleModelMath';

/**
 * Realistic Macro & Liquidity seed data
 */
export const SEED_MACRO_DATA: MacroData = {
  dxy: 103.9,
  dxyChange30d: 0.8,
  us10y: 5.08,
  us10yChange30d: 0.24,
  globalM2YoY: 1.2, // Percentage expansion (synchronized with CURRENT_GLOBAL_M2_STATS)
  etfNetInflow7dUsd: -1180.4, // -$1.18B 7D net outflow (-$2.35B 30D November 2026 Farside benchmark)
  fearGreedIndex: 12, // Extreme Fear (Nov 17-19, 2026 benchmark)
  fearGreedLabel: 'Extreme Fear',
  btcGoldRatio: 18.3,
  btcGoldSma200D: 17.09,
  btcGoldMayer: 1.07,
  hashSma30D: 1035.3,
  hashSma60D: 996.5,
  hashRibbonsStatus: 'EXPANSION',
  hashRibbonsStatusVi: 'Mạng Lưới Mở Rộng Ổn Định',
  hashRibbonsDiffPct: 3.9,
};

/**
 * Historical Vietnam Financial Benchmarks (SJC Gold & Bank Savings — November 2026)
 */
export const VIETNAM_FINANCIAL_BENCHMARKS = {
  sjcGoldPriceTrieuVndPerLuong: 137.5, // 137.5 triệu VND / lượng (Tháng 11/2026: Mua 134.5tr - Bán 137.5tr)
  sjcGoldAnnualCagr: 0.142, // ~14.2% historical annualized return
  sjcPhysicalSpreadRate: 0.015, // 1.5% buy-sell spread deduction
  vndBankSavingsAnnualRateDefault: 0.06, // 6.0% default APY
  vndInflationRateAnnual: 0.038, // 3.8% annual CPI inflation rate
  p2pUsdtVndRate: CANONICAL_P2P_FX_BENCHMARKS.p2pUsdtVndRate,
  officialUsdVndRate: CANONICAL_P2P_FX_BENCHMARKS.officialUsdVndRate,
};
