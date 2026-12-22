"""Independent Python check of model C. Read-only. No TypeScript or third-party libraries."""
import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path
from statistics import mean


def check(directory: Path) -> None:
    def load(name):
        return json.loads((directory / (name + ".json")).read_text(encoding="utf-8"))

    def bitview(key):
        return load("bitview-" + key)["body"]["data"]

    source = load("liq-history-predictions")
    more = load("liq-bridge-predictions")
    report = load("liq-summary")
    prices = {}
    for file in ("price", "liq-bridge-price", "liq-outcomes"):
        data = load(file)
        for record in data.get("body", data)["data"]:
            day = date.fromisoformat(record["time"][:10])
            price = float(record["PriceUSD"])
            assert price > 0 and prices.get(day, price) == price
            prices[day] = price

    # Second price provider. Compare direction only, never splice, replace
    # or fit against a close from the other provider.
    calendar = load("liq-check-date")
    second = load("liq-check-price_close")
    assert calendar["height"] == second["height"] and second["height"] > 0
    axis = calendar["body"]
    quotes = second["body"]
    assert quotes["type"] == "Dollars" and axis["type"] == "Date"
    for k in ("index", "start", "end"):
        assert axis[k] == quotes[k]
    dates = [date.fromisoformat(s) for s in axis["data"]]
    assert dates == [date(2026, 5, 12) + timedelta(days=i) for i in range(223)]
    assert len(quotes["data"]) == len(dates) and min(quotes["data"]) > 0
    reference = dict(zip(dates, quotes["data"]))
    deviations = sorted(abs(reference[d] / prices[d] - 1) for d in dates)
    print("Secondary price check", second["height"], "median and max relative gap",
          deviations[len(deviations) // 2], deviations[-1])

    # Recompute the changed miner contribution from the raw secondary series
    # and five original contributions. The next 13 origins share only the
    # input scores with TypeScript. Their probabilities are fitted here.
    def clamp(x):
        return min(100, max(0, x))

    indexes = {date.fromisoformat(d): i for i, d in enumerate(bitview("date"))}
    fast, slow = bitview("hashrate_sma_1m"), bitview("hashrate_sma_2m")
    puell, sec = bitview("puell_multiple"), bitview("seller_exhaustion")
    sample = []
    for raw in load("extended-replay"):
        day = date.fromisoformat(raw["day"])
        i = indexes[day - timedelta(days=2)]
        cross = fast[i] > slow[i] and fast[i - 1] <= slow[i - 1]
        miner = 0.4 * clamp((1.2 - puell[i]) * 100 / 0.7)
        miner += 0.35 * clamp((0.5 - sec[i] * math.sqrt(365 / 30)) * 100 / 0.35) + 25 * cross
        components = raw["contributions"]
        components[3] = 0.15 * miner
        sample.append((day, math.floor(round(sum(components), 1) + 0.5)))
    sample.extend((date.fromisoformat(r["day"]), r["score"]) for r in more["bridgeScores"])
    assert len(sample) == 3193 and sample == sorted(sample)
    for past, extra, stats in zip(source["main"], more["bridge"], report["results"]):
        h = past["h"]
        assert h == extra["h"] == stats["h"]
        period = timedelta(days=h)
        observed = {r["day"]: r for r in past["predictions"] + extra["predictions"]}
        train = sx = sx2 = sy = sxy = count = 0
        worst = 0
        agreed = 0
        higher = 0
        losses = {"history": [], "newTargets": [], "newOrigins": [], "all": []}
        for day, score in sample:
            while sample[train][0] + period < day:
                origin, x = sample[train]
                y = int(prices[origin + period] > prices[origin])
                train += 1
                sx += x
                sx2 += x * x
                sy += y
                sxy += x * y
            if train < 365:
                continue
            # Integer normal equations on raw 0..100 scores. No shared
            # centering code or learned parameters from the JS implementation.
            slope = max(0, train * sxy - sx * sy) / (train * (sx2 + 2500 * h) - sx * sx)
            prob = min(1, max(0, 0.5 + slope * (score - sx / train)))
            row = observed[day.isoformat()]
            assert row["lastLabel"] == (sample[train - 1][0] + period).isoformat()
            assert row["train"] == train and row["due"] == (day + period).isoformat()
            worst = max(worst, abs(prob - row["c"]))
            count += 1
            if day + period > date.fromisoformat(report["outcomeEnd"]):
                continue
            y = int(prices[day + period] > prices[day])
            loss = (prob - y) ** 2
            losses["all"].append(loss)
            losses["history" if row["due"] <= report["historyEnd"] else "newTargets"].append(loss)
            if row["due"] > report["historyEnd"]:
                second_y = int(reference[day + period] > reference[day])
                higher += second_y
                agreed += int(second_y == y)
            if row["day"] > report["historyEnd"]:
                losses["newOrigins"].append(loss)
        assert count == len(observed) and worst < 1e-10
        for name, values in losses.items():
            if not values:
                assert stats[name] is None
                continue
            assert len(values) == stats[name]["n"]
            assert round(mean(values), 6) == stats[name]["c"]
        print("New target directions matching Coin Metrics", agreed, "/", len(losses["newTargets"]),
              "positive on Bitview", higher)
        print(f"{h} days, {count} checked, {len(losses['all'])} mature, max error {worst:.3g}")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    check(Path(sys.argv[1]))
