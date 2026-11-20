# BTC Macro Terminal — Institutional Quant Integration Status (`v5.0.0 Execution-Ready @AtorynBot v8.0 & Dynamic Proof-of-Forecast OG Card`)

## Architecture
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Zustand + TradingView Lightweight Charts + Dedicated Web Worker (`src/workers/quantWorker.ts`), deployed via Cloudflare Workers Static Assets at `https://btc.thunderkill016.workers.dev`
- **Backend Edge BFF:** Modular Cloudflare Worker (`worker/src/index.ts`, `worker/src/services/*` — `20` modular domain services) + Cloudflare D1 (`btc-macro-db`, `16` tables) + Cloudflare Workers AI, deployed at `https://btc-macro-edge-worker.thunderkill016.workers.dev`
- **Telegram Bot:** `@AtorynBot` Execution v8.0 (Zero-Knowledge hardened, 3-Tier Limit Execution Plan `/kehoach`, Automated Limit Tier 2/3 Touch Sniper, Watch-Only Cold Wallet `/vilanh` + UTXO consolidation fee estimator, and `/share` Proof-of-Forecast Card)

---

## v5.0.0 Release — Execution-Ready `@AtorynBot v8.0` & Dynamic Bitcoin Block OG Share Card

- **Telegram Limit Tier 2/3 Touch Sniper & `/kehoach` (`worker/src/telegram/telegramExecutionRenderers.ts`, `worker/src/cron/pipelines.ts`):**
  - Wired `computeSharedAllocation()` 1:1 on the Edge Worker for `/kehoach` (`/plan`, `cb:plan`) displaying exact Market Spot (T1), Long Liquidation Magnet / `-4%` Limit (T2), and Deep On-Chain Floor Limit (T3) tranches in USD & VND.
  - Added daily `00:05 UTC` canonical Limit Anchor (`v3_limit_targets_v1`) and 15-min Cron push alerts (`evaluateLimitTierTrigger`) with persistent 12h D1 cooldowns and personalized budget sizing via single-query `LEFT JOIN user_profiles`.
- **Zero-Knowledge Watch-Only Cold Wallet Tracker `/vilanh` (`worker/migrations/v50_watch_wallets.sql`, `userRepo.ts`, `telegramExecutionRenderers.ts`):**
  - Added D1 table #16 `user_watch_wallets` (max 5 public mainnet addresses per chat; strictly rejects `xpub/ypub/zpub` for on-chain privacy).
  - Supports `/vilanh <bc1q.../bc1p.../1.../3...> [Label]`, `/vilanh xoa <Label|all>`, live 60s SWR Mempool.space balance checks, and exact SegWit P2WPKH UTXO consolidation fee estimation (`N×68 + 42 vB × halfHourFee`).
- **Dynamic Proof-of-Forecast OG Share Card (`worker/src/services/ogCardService.ts`, `GET /api/v1/og-card`, `index.html`, `ShareCardModal.tsx`, Telegram `/share`):**
  - Built zero-dependency `1200×630` institutional SVG card endpoint (`?lang=vi|en&theme=dark|light&format=svg|json`) stamped with live Spot, 6-Pillar Score, Markov 4-State, 90D OU Cone, SHA-256 Merkle Root, and confirmed **Bitcoin Mainnet Block** (`OpenTimestamps`).
  - Added Open Graph / Twitter Card meta tags to `index.html`, Bitcoin Block stamp + Live OG Card copy/open buttons to `ShareCardModal.tsx`, and upgraded `TelegramAlertModal.tsx` to `@AtorynBot v8.0`.

---

## v4.5.0 Release — Frontend Monolith Modularization (`quantAiAgent`, `masterCycleEngine`, `InteractiveCycleChart`)

- **Modularized AI Quant Agent (`src/infrastructure/ai/quantAiAgent.ts`: `1,603` → `465` LOC):**
  - Split cleanly into acyclic modules: `aiTypesAndSession.ts` (`151` LOC), `aiTelemetryBuilder.ts` (`320` LOC), `aiToolExecutor.ts` (`704` LOC), and `quantAiAgent.ts` (`465` LOC ReAct/SSE orchestrator + WebMCP + 100% backward-compatible barrel).
- **Modularized Master Cycle Engine (`src/domain/quant/engines/masterCycleEngine.ts`: `1,377` → `304` LOC):**
  - Split cleanly into `masterCycleTypes.ts` (`304` LOC), `cyclePillarCalculators.ts` (`489` LOC), `cycleSignalsAndScaleOut.ts` (`320` LOC), and `masterCycleEngine.ts` (`304` LOC `computeQuantMetrics` + backward-compatible barrel), eliminating type-level circular reference from `scaleOutAndDesk.ts`.
- **Modularized Interactive Cycle Chart (`src/features/market/InteractiveCycleChart.tsx`: `1,476` → `557` LOC):**
  - Extracted pure chart series factory & datasets under `src/features/market/chart/`: `cycleChartTypes.ts` (`63` LOC), `cycleChartSeriesFactory.ts` (`337` LOC), `cycleChartDataBuilder.ts` (`572` LOC), and `useOscillatorSubChart.ts` (`253` LOC two-way synced sub-pane hook), strictly preserving the `P0-06` O(1) 1Hz live-tick `.update()` invariant and fixing Candle-mode crosshair HUD synchronization.
- **Verification:** `0` TypeScript errors, `19/19` Vitest suites (`141/141` tests) PASS, `0` Vite/Rollup circular chunk warnings, and `dist/assets/index-*.js` entry bundle remains `116.9 kB` gzip (`<= 140 kB` CI budget).

---

## v4.4.0 Release — Plain-Language Metric Glossary Drawer & 1-Tap `ⓘ` KPI Explainers

- **Bilingual Beginner-Friendly Glossary (`src/data/metricGlossary.ts`, `src/lib/glossaryEvents.ts`):** Authored 25 everyday VI/EN indicator cards across 6 intuitive categories (`Bắt đầu`, `Rẻ hay đắt`, `Đòn bẩy`, `Dòng tiền lớn`, `Rủi ro & mô hình`, `Kiểm chứng`) with Green/Red threshold guidance and automatic KPI-label-to-glossary resolution (`inferGlossaryIdFromLabel`).
- **Lazy Slide-Over Drawer & 1-Tap `ⓘ` Buttons (`MetricGlossaryDrawer.tsx`, `GlossaryHost.tsx`, `InstitutionalPrimitives.tsx`, `WorkspaceShell.tsx`):**
  - Added header **`Sổ tay`** button + mobile drawer entry + automatic 1-tap `ⓘ` explainer icons on matching `MetricKpiCard` widgets across all 9 pages.
  - Includes a built-in **2-Minute Weekly Playbook**, instant search, category tabs, direct jump-to-page action, and 1-click **"Hỏi AI theo số hôm nay"** deep-link into the AI Copilot.
  - Lazy-loaded as an isolated `30.5 kB` (`12.3 kB` gzip) chunk (`index.js` remains `117.7 kB` gzip, well within the `140 kB` CI budget).

---

## v4.3.0 Release — Global `0` Console Errors (Geo-Block Immunity), `-28%` Initial JS Bundle & Automated GitHub Actions CI/CD

- **Global Zero-Console-Error Edge Routing (`worker/src/services/networkMicrostructureService.ts`, `worker/src/index.ts`, `derivativesRest.ts`, `realDataService.ts`, `binanceOrderbook.ts`, `binanceWebSocket.ts`, `services/api.ts`, `public/_headers`):**
  - Added 60s–120s D1 SWR-cached Edge endpoints `GET /api/v1/network/mempool` (Mempool fees, difficulty & Hash Ribbons) and `GET /api/v1/derivatives/microstructure` (OKX Rubik Whale-vs-Retail Positioning & Perp Taker Flow with Binance fallback).
  - Eliminated 100% of direct browser REST fetches to geo-blocked hosts (`api.binance.com`, `fapi.binance.com`, `api.bybit.com`) and flaky direct `mempool.space/api` polling — routing spot market data via globally CORS-enabled `data-api.binance.vision` / `wss://data-stream.binance.vision` and futures/mempool via Edge Worker.
  - Tightened `public/_headers` CSP `connect-src` accordingly (removed `api.binance.com`, `fapi.binance.com`, `api.bybit.com`, `https://mempool.space`; added `wss://data-stream.binance.vision`).
- **Initial JS Bundle Optimization (`CommandPalette.tsx`, `vite.config.ts`, `App.tsx`):**
  - Converted `CommandPalette.tsx` into a lightweight `Cmd+K` listener shell lazily loading `AiCommandDrawer` (`94.8 kB` / `29.3 kB` gzip) on first open (with background idle prefetch) and isolated `quant-research-lab` chunk cleanly with zero circular warnings.
  - Cut main entry `dist/assets/index-*.js` from **`461.99 kB` (`158.92 kB` gzip) → `331.42 kB` (`116.37 kB` gzip)** (`-130.6 kB` / `-28.3%` raw).
- **Automated GitHub Actions CI/CD (`.github/workflows/ci-and-deploy.yml`):**
  - Automated `quality-gate` running Frontend `tsc`, Edge Worker strict `tsc`, full Vitest suite (`19/19` suites, `140` tests), Static Geo-Block Guard, and `< 140 KB` gzip entry bundle budget guard, plus gated Cloudflare deployment on `main`.

---

## v4.2.0 Release — Cross-Asset Historical Exogenous PiT (2021–2026), GARCH-EVT Expected Shortfall & Auto-Upgraded OpenTimestamps Bitcoin Block Proofs

- **OpenTimestamps (`.ots`) Full Binary VM & Auto-Upgrade to Confirmed Bitcoin Block Header (`worker/src/services/otsAnchorService.ts`, `worker/migrations/v42_ots_upgrade.sql`, `VerifyProofPage.tsx`):**
  - Implemented zero-dependency pure-WebCrypto OpenTimestamps v1 binary VM (`parseOtsProof`, `spliceUpgradedOtsProof`) executing `OP_APPEND`, `OP_PREPEND`, `OP_SHA256`, `OP_SHA1`, `OP_REVERSE`, `OP_HEXLIFY`, and DAG forks (`0xff`).
  - Automated calendar upgrade (`GET <calendar>/timestamp/<commitment_hex>`) via Cron and `POST /api/v1/verify/ots/upgrade` verifying the reversed Bitcoin block header Merkle root directly against `mempool.space/api/block-height/<H>`.
  - **Live Verified on Bitcoin Mainnet:** Forecast Ledger Merkle Root `d3de0fab...` upgraded from `272 B` pending receipt to **`1,146 B` self-contained `BITCOIN_BLOCK_CONFIRMED` proof** verified inside **Bitcoin Block `#976,596`** (`bitcoinHeaderVerified: true`).
- **Real 5.5-Year Cross-Asset Exogenous PiT Pipeline (`scripts/backfill_exogenous_history.ts`, `src/data/historicalExogenousPit.ts`, `exogenousTailRiskModel.ts`, `scripts/run_v3_ablation.ts`):**
  - Backfilled `2,149` daily zero-lookahead PiT bars (`2021-01-01` → `2026-11-19`) from 4 free keyless sources: Deribit daily DVOL (`2,067` bars), FRED `BAMLH0A0HYM2` (US HY OAS) & `VIXCLS` & True Fed Net Liquidity (`WALCL − WTREGEN − RRPONTSYD`), DefiLlama Global Stablecoin Liquidity (`30D RoC %`), and CoinMetrics daily MVRV.
  - Upgraded `evaluateExogenousTailRiskWalkForward` with exponential recency weighting (`365D` half-life), Campbell & Thompson (2008, *RFS*) economic sign priors on directional stress covariates (`VRP`, `VIX`, `Stablecoin Contraction`, `Fed NetLiq Drain`), and causal **GARCH-EVT Peaks-Over-Threshold GPD** Expected Shortfall (`30D 95% VaR = 26.7%`, `95% CVaR = 33.5%`).
  - **Empirical Out-of-Sample Result (`1,988` windows, `2021-05-01 → 2026-11-08`):** 30D Tail BSS improved **9.3×** from `+0.003` → **`+0.028`**, while Conformal PID Anti-Windup achieved **`80.2%`** empirical coverage (target `80.0%`).
- **Live Macro Credit Stress & Crypto Dry-Powder Feeds (`fredMacroService.ts`, `stablecoinLiquidityService.ts`, `GlobalM2LiquidityTracker.tsx`):**
  - Added live `BAMLH0A0HYM2` (US High-Yield OAS + 30D delta bps), `VIXCLS`, and DefiLlama Global Stablecoin Liquidity (`$285.2B`, 7D/30D/90D RoC) to `/api/macro-live` (`macro_live_v7`), D1 `pit_feature_snapshots` (`MACRO` domain), and the `/research` Macro Liquidity UI.

---

## v4.1 Release — 100% Audit Closure: Real OpenTimestamps `.ots`, Conformal PID + 30D Purge Gap, Modular Edge & Vietnam Multi-Asset Rebalancer

- **Real OpenTimestamps (`.ots`) Bitcoin Mainnet Anchoring (`worker/src/services/otsAnchorService.ts`, `worker/schema.sql`, `VerifyProofPage.tsx`):** Added D1 `ots_anchors` table, automatic Sunday/initial submission of the 32-byte SHA-256 Merkle Root to public free OpenTimestamps calendars (`a.pool.opentimestamps.org` / failover), and binary `.ots` proof download endpoint `GET /api/v1/verify/ots?root=...` surfaced directly on `/verify`.
- **Purge Gap 30D & Conformal PID Control (`exogenousTailRiskModel.ts`, `worker/src/services/forecastLedgerService.ts`):** Inserted a strict 30-day purge gap (`split - 30`) inside inner chronological `(lambda, shrinkage)` tuning and upgraded Online ACI to Conformal PID Control (`gamma = 0.05` + bounded integral feedback) for tighter 80% coverage under 30D delayed feedback.
- **`P2-01` & `P2-02` Final Closure:** Upgraded `scanRecentIndicatorSignals` (`masterCycleEngine.ts`) to canonical `5.65` Mod-AHR999, wired genuine CoinMetrics `IssTotUSD / MA365` Puell Multiple in both `masterCycleEngine.ts` and Telegram daily brief (`380D` CoinMetrics window replacing `45D`), replaced N+1 Telegram subscriber queries with single-query `LEFT JOIN user_profiles`, and enabled all-regime alerts (`Score < 30` Overheat Warning + Capitulation Gate transition alerts).
- **Modular Edge Architecture (`P3-02`):** Refactored monoliths `worker/src/forecastQuantEdge.ts` (`1,605` LOC) and `worker/src/institutionalQuantApi.ts` (`2,117` LOC) into clean domain services (`fredMacroService`, `deribitOptionsService`, `vietnamFxService`, `forecastLedgerService`, `instSharedHelpers`, `instDataHealthService`, `instOnchainHybridService`, `instDerivativesService`, `instResearchStorageService`) with zero-breakage barrel re-exports.
- **Vietnam Multi-Asset Counter-Cyclical Rebalancer & Global `USD/VND` (`multiAssetVnAllocator.ts`, `PortfolioCustodyPage.tsx`, `MarketAnalyticsPage.tsx`, `DerivativesRiskPage.tsx`):** Added MVRV-adaptive rebalancing across `BTC Spot / Vàng SJC / Tiền gửi VND / USD Dry Powder` and extended `USD/VND` formatting to Market & Derivatives views.

---

## v3.3 & v4.0 Release — UX Polish, Web Worker ML Offload, AI Hypothesis Copilot, Public `/verify` SHA-256 Proof & Watch-Only Cold Wallet

- **Public `/verify` Proof-of-Forecast Page & SHA-256 Merkle Root (`VerifyProofPage.tsx`, `worker/src/forecastQuantEdge.ts`, `worker/src/index.ts`):**
  - Added deterministic pairwise SHA-256 Merkle Root (`computeMerkleRootSha256`) with 100% byte-for-byte parity between Edge Worker and browser WebCrypto (`src/domain/quant/modernForecastModels.ts`).
  - Added read-only `GET /api/v1/verify/proof` returning chain status, Merkle Root, OpenTimestamps weekly anchor spec, and 30D causal Walk-Forward BSS.
  - Built public `/verify` page with 1-click zero-trust browser WebCrypto verification (yielding via `yieldToMain()` / `scheduler.yield()` for 60 FPS) and `.json` Proof Bundle export.
- **Zero-Knowledge Watch-Only Cold Wallet Tracker (`worker/src/services/coldWalletService.ts`, `PortfolioCustodyPage.tsx`, `portfolioBinanceSlice.ts`):**
  - Added rate-limited, 60s D1 SWR-cached `GET /api/v1/wallet/watch?address=...` querying `mempool.space` in 1 outbound socket; strictly validates mainnet `bc1q`/`bc1p`/`1...`/`3...` and blocks `xpub`/`ypub`/`zpub` for on-chain privacy.
  - Added accessible Watch-Only Cold Wallet UI (`:user-invalid`/`:user-valid`, hint above input, conditional `aria-describedby`, polite live region, UTXO consolidation fee calculator) + **15-minute idle RAM auto-lock** (`lockVaultNow`) for WebCrypto Binance vault.
- **AI Hypothesis & Execution Copilot (`worker/src/aiQuantAgent.ts`, `src/infrastructure/ai/quantAiAgent.ts`):**
  - Added 4 grounded quantitative tools: `run_econometric_hypothesis` (MacKinnon 2010 ADF/EG, Granger, OLS, Student-t Event Study), `get_v3_execution_plan` (1:1 Overview V3 Shared Kernel parity), `verify_ledger_proof`, and `simulate_scale_out_tax_plan`, plus `/verify` route navigation.
- **Web Worker Offloading & 60 FPS Main-Thread Relief (`quantWorker.ts`, `quantWorkerClient.ts`, `QuantModelsCalibrationPanel.tsx`, `realtimeQuantSlice.ts`):**
  - Offloaded `EVALUATE_MODEL_REGISTRY` (5 ML model families + Baum-Welch 3-State HMM), `RUN_STATISTICAL_EXPERIMENT`, and spot-tick `COMPUTE_CONFLUENCE_FULL` via latest-only `runLatestQuantWorkerTask`.
- **Simple vs Pro UX, Mobile Controls, Wilder ATR(14) & Static Leak Purge:**
  - Surfaced `USD/VND`, `VI/EN`, Theme, Live Spot & Alerts inside mobile `<dialog>` drawer (`WorkspaceShell.tsx`).
  - Wired `dcaFrequency` (`daily`/`weekly`/`monthly`) into `BudgetConfigDialog.tsx` and `OverviewPage.tsx`, cleaned Simple Mode jargon (`content-first-noise-reduction`), added `formatSignedPct` (`formatters.ts`), and upgraded `MarketAnalyticsPage.tsx` to true **14-day Wilder ATR** (`calculateWilderAtr14`).
  - Wired live `fredMacro.m2History24M` directly into `GlobalM2LiquidityTracker.tsx` chart (with `US M2 FRED Live` vs `G4 Benchmark` toggle), guarded Tier-2 aggregate-only ETF feeds in `UsSpotEtfFlowDashboard.tsx`, centralized Edge URL in `src/lib/edgeConfig.ts`, tightened CSP `connect-src` in `public/_headers`, and removed frozen `public/api/*.json` snapshots.

---

## v3.2 Release — Server-Authoritative PiT Feature Store & Full 11-Venue SSOT (`18/18` Suites, `127/127` Tests, `0` TS Errors)

- **D1 Point-in-Time Feature Store (`pit_feature_snapshots`):** Added `upsertD1PitFeatureSnapshot` & `readD1PitFeatureSnapshots` (`worker/src/core/edgeCache.ts`), wired all 5 exogenous domains (`MACRO`, `ETF`, `ONCHAIN`, `DERIVATIVES`, `LIQUIDATION`) into `worker/src/cron/pipelines.ts` with explicit `feature_date` & `available_at_utc` timestamps, and exposed read-only `GET /api/v1/features/pit?days=90` (`worker/src/index.ts`).
- **Live Data Quality Audit Logging (`data_quality_events`):** Added hourly-deduplicated `recordD1DataQualityEvent` inside `handleDataHealthEndpoint` so `/api/v1/system/data-health` populates live `recent_events`.
- **Deribit 30D Constant-Maturity 25Δ Skew & Nearest-Major-Expiry Max Pain:** Upgraded `parseDeribitOptionBooks` (`worker/src/forecastQuantEdge.ts`) to parse UTC expiry codes, filter `20–45 DTE` with Black-76 `sqrt(T)` log-moneyness for 25Δ skew (`skewTenorLabel: '30D_CM_25D'`), and compute Max Pain strictly on the nearest major settlement (`2–45 DTE`, `nearestExpiryLabel`) instead of blending 0DTE–1Y maturities.
- **Dynamic 4-Year Cycle ATH Peak (Defused `2025-10-06` Pillar 5 Time-Bomb):** Added `detectDynamicCyclePeakMs` (`src/domain/quant/sharedCoreMath.ts`) and wired it into `calculateMasterCycleConfluence` (`src/domain/quant/engines/masterCycleEngine.ts`) so Pillar 5 automatically rolls forward across future cycles.
- **Global Zustand SSOT for 11-Venue Derivatives & Live `LongMagnet`:** Moved `institutionalDerivatives` into `useQuantTerminalStore` (hydrated on boot in `fetchRealData` and shared by `DerivativesRiskPage`), wiring live `top_long_magnet.priceUsd` and `put_call_25d_skew_pct` directly into `OverviewPage`'s `computeSharedAllocation` (all 4 real-time Axis B Headwind signals active) and AI Copilot telemetry (`quantAiAgent.ts`).

---

## v3.1 Hardening Release (Top 5 P0/P1 Security, Reliability, 60 FPS & Quant Math Fixes)

### Verification Status
- **TypeScript (`npx tsc --noEmit`):** `0` errors
- **Test Suite (`npx vitest run`):** `18/18` suites PASS (`126/126` tests, including v3.1 P0 security, D1 cooldown, 6-socket batching, MacKinnon ADF, Student-t, XIRR & Tier-2 regression suites)
- **Production Build (`npm run build`):** PASS (`1,697` modules transformed, `dist/` clean)
- **Performance Benchmarks:**
  - `ForecastModelSSOT`: `0.073 ms/run` (budget `< 1.0 ms`)
  - `Backtester 3Y Weekly` (Horner-form XIRR + Shared Kernel): `9.353 ms/run` (budget `< 15.0 ms` / 60 FPS)
  - `Ledger Hash Chain Verification`: `0.0535 ms/run` (budget `< 0.1 ms`)

### Completed v3.1 Hardening Fixes
1. **P0 Edge Security & Immutable Ledger Protection:**
   - Fixed Telegram webhook auth bypass (`worker/src/telegram/webhookHandler.ts`): fail-closed `401` whenever `X-Telegram-Bot-Api-Secret-Token` is missing or mismatched.
   - Enforced strict **Zero-Knowledge** on Telegram `/ketnoi`: disabled plaintext D1 Binance secret storage, auto-deletes chat messages containing pasted keys, and scrubs legacy plaintext columns.
   - Locked `GET /api/forecast-ledger` (`worker/src/index.ts`, `worker/src/forecastQuantEdge.ts`) to strict **READ-ONLY** (ignoring client `spot`/`dvol`/`score` query params so public callers can never poison the D1 SHA-256 chain).
   - Added D1-backed IP rate limiting (`checkEdgeRateLimit`), `32 KB` experiment payload cap, admin-gated `?nocache=1`, whitelisted read-only `POST /sapi/v1/asset/getUserAsset` on `/api/binance/proxy`, and AES-GCM AAD binding + clamped PBKDF2 iterations (`300k–1M`) in `webCryptoVault.ts`.
2. **P0 Edge 6-Socket Compliance, Anti-Spam & Cron Staggering:**
   - Added `runInBatches` (`<= 4` concurrent outbound sockets) across `newsFeed.ts` (was 16 + added D1 cache), `institutionalQuantApi.ts` (was `7/7/8` -> `6x <= 4`), `binancePrivate.ts` (was `9+9`, added in-flight `/api/v3/time` deduplication), and `telegramRenderers.ts` (was 9).
   - Persisted `alert_cooldowns` in D1 (`BEAR_TRAP:global` 12h with `fundingRate < 0`; `FEE_SNIPER:<chatId>` 24h), staggered heavy `*/10` pre-warms across 2 alternating slots, fixed `rsi14 !== 48` cache bug, and added `telemetry_snapshots` + `pit_feature_snapshots` + `edge_rate_limits` to `worker/schema.sql`.
   - Fixed inverted Deribit 25D Skew interpretation on Telegram `/macro` (`> 0` = Put-skewed defensive).
3. **P0 60 FPS Chart Stability & Main-Thread Relief:**
   - Removed 1Hz `livePrice` & volatile object dependencies from full-history `.setData()` / `fitContent()` effects in both `TradingViewAccumulationSplineChart.tsx` and `InteractiveCycleChart.tsx`, replacing with O(1) `series.update()` so user zoom/pan is never wiped at 1Hz.
   - Deferred heavy Monte Carlo recomputation in `realtimeQuantSlice.ts` (`> 0.8%` move, `30s` throttle, `requestIdleCallback`).
4. **P0/P1 Data Integrity, True Fed Net Liquidity & Honesty:**
   - Fixed 30-day-old Fear & Greed array indexing bug (`quantFearGreed[0]` in `useQuantTerminalStore.ts`) and MVRV Z-Score `+1.0` offset.
   - Implemented live FRED `WTREGEN` (TGA) & `RRPONTSYD` (ON RRP) to compute genuine **Fed Net Liquidity (`WALCL - WTREGEN - RRPONTSYD`)**, wired into `GlobalM2LiquidityTracker.tsx` alongside live `usM2YoYPct`, and passed live D1 FRED/ETF overrides into `marketSnapshot.ts`.
   - Purged hardcoded `BSS = 0.165` (`leakageAudit.ts`, `forecastModelSSOT.ts`), eliminated free `1.25x` leverage from the tearsheet (`institutionalQuantEngine.ts` now spot-only `0.35x–1.00x`), aligned AI Copilot telemetry to `computeSharedAllocation` + Student-t/Reflection Principle odds, and expanded Command Palette (`AiCommandDrawer.tsx`) to all 8 routes.
5. **P1 Quant Math Hardening:**
   - Rewrote 3-State HMM (`quantModelFamilies.ts`) to true scaled Forward-Backward Baum–Welch with gamma-weighted state variances and simultaneous row/column transition-matrix permutation.
   - Replaced shifted-Gaussian ADF/EG p-values with **MacKinnon (2010) response-surface probit interpolation**, added exact **Student-$t$ CDF** for small-sample Event Studies, and uncapped Newey–West lags to `H - 1`.
   - Upgraded `backtester.ts` to exact Horner-form **Newton–Raphson XIRR**, synced SJC Gold summary with `timeline[last]`, honored custom `startDate` & `LUMP_SUM`, removed fabricated ETF/Skew proxies, fixed `runBlockBootstrap(candles, 4, 120)` args (CI `1.58% [-0.01%, 9.84%]`), and fixed Tier-2 bull-market limit (`0.96 * Spot`) & live PiT date handling in `exogenousFeatures.ts`.

### Updated Empirical Out-of-Sample Ablation Results (Zero Look-Ahead, Horner XIRR, No Force-Fitting)
- **Sample:** `2011-08-18 -> 2026-11-08` (`5,562` daily bars) | **Stationary Block Bootstrap 95% CI Alpha:** `+1.58% [-0.01%, +9.84%]`

| Variant | Avg Buy ($) | XIRR (%) | MaxDD (%) | Sortino | DSR (%) | Alpha vs Fixed (%) | 30D Tail BSS | ACI 80% Cov (%) | Gate |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **Baseline_0** | $43,117 | 23.09% | 46.5% | 0.55 | 43.5% | 0% | — | — | `REFERENCE` |
| **Baseline_1** | $43,117 | 23.09% | 46.5% | 0.55 | 43.5% | 0% | +0.005 | 77.0% | `REFERENCE` |
| **V3_A** | $39,991 | 28.11% | 44.6% | 0.89 | 68.4% | +7.82% | — | — | `PASS` |
| **V3_B** | $42,936 | 29.24% | 40.9% | 1.07 | 71.8% | +0.42% | — | — | `PASS` |
| **V3_C** | — | — | — | — | — | — | +0.003 | 75.0% | `OBSERVED_BELOW_TARGET` |

---

## v2.1 -> v3.0 Cross-Domain Decision Engine Rollout (Phases A–E Archive)

### Verification Status
- **TypeScript (`npx tsc --noEmit`):** `0` errors
- **Test Suite (`npx vitest run`):** `18/18` suites PASS (`124/124` tests, including `phase12V3CrossDomainEngine.test.ts` and `workerParity.test.ts` 185+ day SHA-256 chain test)
- **Production Build (`npm run build`):** PASS (`1,696` modules transformed, `dist/` clean)
- **Performance Benchmarks:**
  - `ForecastModelSSOT`: `0.072 ms/run` (budget `< 1.0 ms`)
  - `Backtester 3Y Weekly`: `8.097 ms/run` (budget `< 15.0 ms` / 60 FPS)
  - `Ledger Hash Chain Verification`: `0.0311 ms/run` (budget `< 0.1 ms`)

### Phase A — SSOT Lock, Cron Priority & 180-Day SHA-256 Chain Hardening
- **SSOT Store & Selector Consolidation:**
  - Moved shared fallback constants (`SHARED_INSTITUTIONAL_FALLBACKS`) into zero-dependency `src/domain/quant/sharedCoreMath.ts` (re-exported by `src/lib/metricsSelector.ts` and consumed by `src/domain/quant/engines/pillarInspection.ts`), eliminating contradictory `m2MomentumYoYPct` / `etfNetFlow7dUsdM` fallbacks and circular imports.
  - Fixed race condition in `src/store/slices/realtimeQuantSlice.ts` (`initRealtimeQuantPipeline` preserves existing UTXO `trueMarketMeanPrice`, `sthRealizedPrice`, and `realizedPrice` when a concurrent fetch returns `null`; `updateSpotTicker` prioritizes live UTXO `realizedPrice`).
  - Eliminated shallow-patching of `quantMaster` in `src/store/useQuantTerminalStore.ts` (`fetchRealData`, `setActiveScenario`) and `src/domain/quant/engines/pillarInspection.ts` (`useQuantTerminalData`), invoking full `calculateMasterCycleConfluence(...)` whenever UTXO TMM or Realized Price updates. Synced `macro.fearGreedIndex` / `fearGreedLabel` from live `quantFearGreed`.
  - Unified STH Cost Basis (`resolvedSthCostBasis` prefers `liveCoinMetrics.sthRealizedPrice` over `155D VWAP`), replaced hardcoded Pillar 5 Gauss text with dynamic `${380 - 45}–${380 + 45} Ngày` (`335–425 Ngày`), and wired Pillar 6 to live FRED US M2 (`US M2 $XX.XXT (+X.X% YoY FRED)`) and live 7D ETF net flow (zero static `$108.6T / +1.2% YoY`).
- **Cron Reliability & 180-Day SHA-256 Ledger Chain Defusal:**
  - `worker/src/forecastQuantEdge.ts`: Replaced `ORDER BY idx ASC LIMIT 180` with `ORDER BY idx DESC LIMIT 180` reversed in memory so the true chain tail (`idx`, `entry_hash`) is preserved indefinitely beyond day 180 (verified in Vitest with 185 seeded rows -> day 186). Explicitly binds `idx` in `INSERT OR IGNORE INTO forecast_ledger`, seals with true `nowIso`, and accepts live `sma200wFloor`.
  - `worker/src/cron/pipelines.ts`: Promoted the Self-Healing Forecast Ledger Guard in `handle15MinCron` out of `ctx.waitUntil` to run immediately via `await` with cached `dvolIndex` and live `sma200w`; wrapped `fetchLiveFredMacroSeries` and `fetchLiveDeribitOptionsSurface` with individual `.catch(() => null)` guards in `handleDaily0005Cron`.
  - `worker/src/services/cointimeUtxoService.ts`: Separated granular `tmmAgeDays` (`T-1 LIVE`), `lthAgeDays` (`T-2`), and `sthAgeDays` (`T-7 FREE TIER`) freshness metadata (`freshnessBreakdown`).

### Phase B — Cross-Domain Exogenous Feature Matrix (`src/domain/quant/v3/exogenousFeatures.ts`)
- Implemented all 8 orthogonal exogenous factors (`EX_AVIV_Z`, `EX_STH_STRESS`, `EX_ETF_ABSORB_7D`, `EX_NETFLOW_Z`, `EX_VRP_SPREAD`, `EX_SKEW_25D`, `EX_LIQ_ASYM`, `EX_FED_NETLIQ`).
- Enforced strict Point-in-Time availability shifts (`addPublicationLagDays`, `filterPointInTimeAvailable`: `T-1`, `T-2`, `T-7`, `T+1`), causal robust Z-score (`1.4826 * MAD`, clipped `[-3, +3]`), and staleness weight decay / active weight re-normalization to `1.0` (zero silent zero-imputation).

### Phase C — Shared Allocation Kernel (`src/domain/quant/v3/sharedAllocationKernel.ts` & `src/domain/quant/backtester.ts`)
- Decoupled **Axis A (Valuation Sizing)** `M_val(t) = min(M_pillar, M_Kelly, M_gate)` with hard `1.85x` Capitulation Gate lock (`MVRV > 1.05 && RSI_14W > 35`) from **Axis B (Microstructure Execution Pacing)** Headwind Index `H(t)` across 4 active signals (`HMM_BEARISH`, `ETF_OUTFLOW`, `LIQ_MAGNET_NEAR`, `SKEW_25D`) -> deterministic 3-tier order split (`MARKET_SPOT`, `LIMIT_LIQUIDATION`, `LIMIT_ONCHAIN_FLOOR`).
- Wired `computeSharedAllocation` 1:1 into `src/domain/quant/backtester.ts` (`Live == Backtest`, `0%` divergence verified in unit tests) with zero-lookahead 14-day daily-low limit order fills, dry-powder reserve recycling, and `MULTI_CYCLE_CORE` / `ETF_ERA_CROSS_DOMAIN` modes.

### Phase D — Exogenous 30D Tail-Risk Model & Honest Zero-Lookahead Ablation Study
- Built strictly causal `exogenous_tail_l2` (`src/domain/quant/v3/exogenousTailRiskModel.ts` & `worker/src/forecastQuantEdge.ts`) targeting 30D tail crashes (`Close(t+30)/Close(t) - 1 <= -15%`) with inner chronological `(lambda, shrinkage)` tuning and Gibbs–Candès (2021) Online ACI (`gamma = 0.04`).
- Labeled 1D directional classifiers (`logistic_l2`, `boosted_stumps`) as **Research Benchmark (Direction)** in `src/domain/quant/research/quantModelFamilies.ts`.
- Executed reproducible CLI ablation runner (`npx tsx scripts/run_v3_ablation.ts`) on `5,562` real daily BTC candles (`2011-08-18 -> 2026-11-08`, 5-year weekly DCA evaluation `2021-01-01 -> 2026-11-18`, 1,010 causal 30D tail windows `2024-01-04 -> 2026-11-08`, Stationary Block Bootstrap 95% CI Alpha `+1.58%`).

#### Empirical Out-of-Sample Ablation Results (Zero Look-Ahead, No Force-Fitting)

| Variant | Avg Buy ($) | CAGR (%) | MaxDD (%) | Sortino | DSR (%) | Alpha vs Fixed (%) | 30D Tail BSS | ACI 80% Cov (%) | Gate |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **Baseline_0** | $43,117 | 11.99% | 46.5% | 0.23 | 43.5% | 0% | — | — | `REFERENCE` |
| **Baseline_1** | $43,117 | 11.99% | 46.5% | 0.23 | 43.5% | 0% | +0.005 | 77.0% | `REFERENCE` |
| **V3_A** | $39,991 | 13.68% | 44.6% | 0.36 | 68.4% | +7.82% | — | — | `PASS` |
| **V3_B** | $44,404 | 11.33% | 38.2% | 0.35 | 75.0% | -2.90% | — | — | `OBSERVED_BELOW_TARGET` |
| **V3_C** | — | — | — | — | — | — | +0.003 | 75.0% | `OBSERVED_BELOW_TARGET` |

#### Honest Empirical Findings & Active Configuration Decision
- **`V3_A` (ACTIVE DEFAULT in Backtester — `PASS`):** Unifying `SharedAllocationKernel` (`Live == Backtest`) with the `1.85x` hard UTXO Capitulation Gate lowers average cost basis from `$43,117` to `$39,991` (`-$3,126`), lifts CAGR from `11.99%` to `13.68%`, reduces MaxDD from `46.5%` to `44.6%`, boosts Sortino from `0.23` to `0.36` (`DSR 68.4%`), and generates `+7.82%` alpha over Fixed DCA. Kept as the default active `DYNAMIC_CONFLUENCE_DCA` configuration (`enableV3LimitPacing = false`).
- **`V3_B` (SELECTABLE OPT-IN — `OBSERVED_BELOW_TARGET` on Avg Buy / Alpha):** Adding 14-day limit pacing substantially cuts MaxDD (`38.2%` vs `44.6%`, `-6.4 pp`) and yields the highest Deflated Sharpe (`75.0%`), but during strong bull expansions (`Spot >> SMA200W`) where historical liquidation magnets are unavailable, Tier 2 (`min(Spot*0.96, SMA200W*0.96)`) sits far below market and recycles cash into dry powder until terminal close, lifting Avg Buy to `$44,404` (`-2.90%` vs Fixed). Kept un-fitted and selectable via `enableV3LimitPacing: true`; live Overview UI displays the full 3-Tier Execution Plan anchored to real-time `LongMagnet`.
- **`V3_C` (`exogenous_tail_l2` — `OBSERVED_BELOW_TARGET` vs `+0.030` stretch gate, improved over v2.1):** Across `1,010` zero-lookahead 30D windows (`2024-01-04 -> 2026-11-08`, realized crash rate `9.2%`, model Brier `0.0860` vs climatology `0.0863`), `exogenous_tail_l2` turns Brier Skill Score positive (`+0.003` in local multi-regime engine, `+0.005` in Edge Worker audit) versus v2.1's negative `-0.050`, while Gibbs–Candès ACI achieves `75.0%`–`77.0%` empirical coverage under 30-day delayed feedback without force-fitting.

### Phase E — UI Transparency, Polarity Labels & Audit Unification
- **Overview (`OverviewPage.tsx`):** Integrated `computeSharedAllocation` into live **Kế Hoạch Thực Thi 3 Tầng (V3.0 Shared Kernel)** card (Market Spot / Tactical Limit 14D / Floor Limit 14D with USD, live P2P VND, BTC, trigger prices, Headwind `H(t)` badge, and `min(Pillar, Half-Kelly, GateCap)` breakdown), explicit **Điểm Định Giá Tích Sản (Contrarian)** polarity label, and live UTXO vs estimate chart subtitle sync.
- **Quant Models & Research Ledger (`QuantModelsPage.tsx`, `QuantModelsCalibrationPanel.tsx`, `PublicForecastLedgerSection.tsx`):** Explicitly labeled `Composite Q(t)` as **Điểm Xu Hướng Ngắn Hạn Q(t) (Short-Term Momentum Regime)** with inverse-polarity explanation, labeled Track 2 as **Kiểm toán Rủi ro Đuôi 30D (Drawdown <= -15% & Phủ 80% ACI)**, and labeled Web Worker audit as **Kiểm toán Phân phối 30D (Hướng giá & Split-Conformal CRPS)**.
- **Data Health (`worker/src/institutionalQuantApi.ts`, `ResearchReportsAndHealthPanel.tsx`):** Wired `CONSISTENCY` check to live secondary exchange prices (`coinbase_spot_usd ?? okx_spot_usd ?? markPrice`) and rendered granular `T-1 LIVE` / `T-7 FREE TIER` freshness badges.

---

## Integrated Institutional Quant Analytics Modules (Phase 10 Preserved)
1. **Pure TypeScript Institutional Quant Engine (`src/domain/quant/institutionalResearchEngine.ts`)**
   - 10 Econometric Tests, Tail Risk Analytics (Historical/Parametric/Cornish-Fisher VaR & CVaR), 5-Model Purged Walk-Forward Registry, Configurable `Q(t)`, 6-Check Data Quality Audit & 180D Volume Profile.
2. **Cloudflare Worker Institutional Endpoints (`/api/v1/*`) & D1 Schema**
   - `/api/v1/system/data-health`, `/api/v1/onchain/hybrid`, `/api/v1/derivatives/institutional`, `/api/v1/reports`, `/api/v1/experiments`.
3. **Optional Paid Provider Secrets (`worker/wrangler.toml`)**
   - `GLASSNODE_API_KEY`, `CRYPTOQUANT_API_KEY`, `COINGLASS_API_KEY`, `FRED_API_KEY` (*Strict Policy:* missing credentials always show explicit `UNAVAILABLE` in Live mode and are never fabricated).
