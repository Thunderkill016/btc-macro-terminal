"""Reproduce the /market directional panel. Run python -B eval/market_audit.py."""
import argparse
import json
import walkforward as wf


def audit(rows, horizon, cfg):
    features = wf.build_candle_features(rows, cfg.ewma_lambda)
    target = wf.compute_forward_targets(rows, horizon)["up"]
    keys = ("ahr999_log", "dist_200w_ma", "mayer_multiple", "weekly_rsi_norm")

    def run(mode):
        return wf.evaluate_binary_walkforward(
            range(1400, len(rows) - horizon),
            lambda t: [features[k][t] for k in keys],
            target, horizon, cfg.full_min_train_days, horizon, horizon,
            cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps,
            mode=mode, ewma_vols=features["ewma_vol"],
        )

    dates, pred, labels = run("logistic")
    if len(dates) < horizon:
        return None
    ref_dates, climate, ref_y = run("climatology")
    rw_dates, walk, rw_y = run("random_walk")
    if dates != ref_dates or dates != rw_dates or labels != ref_y or labels != rw_y:
        raise ValueError("Mismatched out-of-sample origins")
    if wf.brier_score(climate, labels) == 0:
        return None
    skill = wf.circular_block_bootstrap_bss_ci(
        pred, climate, labels, horizon, cfg.bootstrap_draws, cfg.seed
    )
    return dict(days=horizon, origins=len(dates), first=rows[dates[0]].date,
                last=rows[dates[-1]].date, through=rows[dates[-1] + horizon].date,
                brier=round(wf.brier_score(pred, labels), 5),
                climate=round(wf.brier_score(climate, labels), 5),
                walk=round(wf.brier_score(walk, labels), 5),
                skill=skill["point"], low=skill["ci95_low"], high=skill["ci95_high"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Compare against the saved panel without writing")
    args = parser.parse_args()
    cfg = wf.EvalConfig()
    # No completeness flag on the final archived day. Do not score its partial close.
    rows = wf.load_candles()[:-1]
    output = wf.REPO_ROOT / "src/data/marketAudit.json"
    result = dict(config=wf.config_hash(cfg), archive=wf.sha256_file(wf.CANDLES_PATH),
                  results=[audit(rows, h, cfg) for h in (30, 90)])
    if args.check:
        if result != json.loads(output.read_text(encoding="utf-8")):
            raise SystemExit("Market audit differs from the saved panel. Check archive, config and results.")
    else:
        output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(result)
