"""Independent reference implementation and post-hoc shrinkage diagnostic."""
import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from math import log, sqrt
from pathlib import Path
from statistics import fmean, stdev
import sys

DAY = timedelta(days=1)
DAY_MS = 86_400_000
HOUR = 3_600_000


def verify(folder):
    def read(name):
        return json.loads((folder / (name + '.json')).read_text(encoding='utf8'))

    def windows(name):
        for path in sorted(folder.glob(f'perp-{name}-*.json')):
            yield read(path.stem)['result']

    px = {}
    for name in ['early-price', 'price', 'liq-bridge-price', 'liq-outcomes']:
        data = read(name)
        for x in data.get('body', data)['data']:
            d, value = date.fromisoformat(x['time'][:10]), float(x['PriceUSD'])
            assert px.get(d, value) == value
            px[d] = value
    dv = {r[0]: r[4] for x in windows('dvol') for r in x['data']}
    oi = {int(r['timestamp']): int(r['singleOpenInterest']) for x in windows('oi') for r in x['list']}
    funding = {r['timestamp']: r for seq in windows('funding') for r in seq}
    assert len(funding) == 51576
    # Select the first qualifying maturity from all listed expiries,
    # independent of the calendar algorithm used to request the windows.
    expiry = sorted(x['expiration_timestamp'] for x in windows('contract'))
    futures = {}
    for c, chart in zip(windows('contract'), windows('futures')):
        for stamp, vol, p in zip(chart['ticks'], chart['volume'], chart['close']):
            if (stamp + HOUR) % DAY_MS == 0 and vol > 0:
                futures[stamp + HOUR] = (p, c['expiration_timestamp'])
    first = date(2013, 1, 1) + 199 * DAY
    states, flags, annual = {}, {}, {}
    for i in range((date(2026, 11, 20) - first).days + 1):
        d = first + i * DAY
        close = [px[d - k * DAY] for k in range(200)]
        p, avg, old = close[0], fmean(close), close[90]
        trend = 'up' if p > max(avg, old) else 'down' if p < min(avg, old) else 'mixed'
        returns = [log(a / b) for a, b in zip(close[:90], close[1:91])]
        rv = stdev(returns[:30])
        annual[d] = sqrt(365) * rv
        states[d] = trend + ('-higher' if rv > stdev(returns) else '-lowerOrEqual')
        u = d - 2 * DAY
        ms = (u - date(1970, 1, 1)).days * DAY_MS
        end = ms + DAY_MS
        if ms not in dv or end not in futures:
            continue
        price, due = futures[end]
        assert due == min(x for x in expiry if x >= end + 30 * DAY_MS)
        hours = [funding[end - i * HOUR]['interest_1h'] for i in range(168)]
        flags[d] = [sum(hours) > 0, dv[ms] / 100 > annual[u],
                    price > funding[end]['index_price'], oi[ms] > oi[ms - 7 * DAY_MS]]
    assert len(flags) == 2062
    report = read('regime-summary')
    old = read('liq-history-predictions')['main']
    later = read('liq-bridge-predictions')['bridge']
    for run, totals in zip(read('regime-forecasts'), report['results']):
        h = run['h']
        references = {date.fromisoformat(r['day']): r for batch in old + later
                      if batch['h'] == h for r in batch['predictions']}
        prior, wins = Counter(), Counter()
        outcomes = defaultdict(list)
        origin = first
        checked = 0
        samples = {date.fromisoformat(row['day']): row for row in run['rows']}
        for d, state in states.items():
            if d + h * DAY > date(2026, 12, 20):
                break
            while origin + h * DAY < d:
                won = px[origin + h * DAY] > px[origin]
                st = states[origin]
                keys = ['all', st]
                if origin in flags:
                    keys += ['complete', (st, 'complete')]
                    keys += [(st, k, side) for k, side in enumerate(flags[origin])]
                prior.update(keys)
                if won:
                    wins.update(keys)
                origin += DAY
            # Missing C/D inputs remove a paired evaluation, not an
            # independently available past training label for R or E.
            if prior['complete'] < 365 or d not in flags or d not in references:
                assert d not in samples
                continue
            row = samples[d]
            assert row['c'] == references[d]['c'] and row['d'] == references[d]['d']
            assert row['state'] == state and row['signals']['flags'] == flags[d]
            assert row['eligible'] == prior['complete'] and row['lastLabel'] == (d - DAY).isoformat()
            checked += 1
            u = (wins['all'] + h) / (prior['all'] + 2 * h)
            w = 6 * h
            r = (wins[state] + w * u) / (prior[state] + w)
            bucket = (state, 'complete')
            n = prior[bucket]
            s = (wins[bucket] + w * r) / (n + w)
            choices = [(state, k, side) for k, side in enumerate(flags[d])]
            e = fmean((wins[key] + w * r) / (prior[key] + w) for key in choices)
            # S has a larger sample and therefore less shrinkage than E.
            # For each branch keep its sample size, replace its win rate by
            # the overall complete-case rate for the same regime.
            neutral = fmean((prior[k] * wins[bucket] / n + w * r) / (prior[k] + w)
                            if n else r for k in choices)
            y = int(px[d + h * DAY] > px[d])
            assert row['y'] == y
            for key, value in [('u', u), ('regime', r), ('sameEra', s), ('e', e)]:
                assert abs(row[key] - value) < 1e-12
                outcomes[key].append((value - y) ** 2)
            outcomes['neutral'].append((neutral - y) ** 2)
        assert checked == totals['n'] == len(samples)
        for key in ['u', 'regime', 'sameEra']:
            assert round(fmean(outcomes[key]), 6) == totals['scores'][key]['brier']
        assert round(fmean(outcomes['e']), 6) == totals['e']
        print(h, 'days verified', checked, 'E', round(fmean(outcomes['e']), 6),
              'matching shrinkage', round(fmean(outcomes['neutral']), 6))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    verify(Path(sys.argv[1]))
