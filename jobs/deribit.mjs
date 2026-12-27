// GitHub Actions only. BTC inverse. Spot shock with sticky strike IV and fixed F/spot.
// Return gross USD delta change per 1% move, scenario (+calls, -puts), and UI summary levels.
const HOUR = 3600000;
const positive = (x) => Number.isFinite(x) && x > 0;

function component(row, s) {
  const d1 = Math.log((row.ratio * s) / row.k) / row.v + 0.5 * row.v;
  return (0.01 * s * row.oi * Math.exp(-0.5 * d1 * d1)) / (Math.sqrt(2 * Math.PI) * row.v);
}

function computeUiLevels(ok, spot) {
  const callByStrike = new Map();
  const putByStrike = new Map();
  const strikes = new Set();
  const otmPutIvs = [];
  const otmCallIvs = [];

  for (const r of ok) {
    strikes.add(r.k);
    if (r.type === 'call') callByStrike.set(r.k, (callByStrike.get(r.k) ?? 0) + r.oi);
    else if (r.type === 'put') putByStrike.set(r.k, (putByStrike.get(r.k) ?? 0) + r.oi);

    if (Number.isFinite(r.markIv) && r.markIv > 5 && r.markIv < 200) {
      const mny = r.k / spot;
      if (r.type === 'put' && mny >= 0.8 && mny <= 0.93) otmPutIvs.push(r.markIv);
      if (r.type === 'call' && mny >= 1.07 && mny <= 1.2) otmCallIvs.push(r.markIv);
    }
  }

  const allCalls = [...callByStrike.entries()].filter(([, oi]) => oi > 0);
  const aboveCalls = allCalls.filter(([k]) => k >= spot);
  const topCall = (aboveCalls.length ? aboveCalls : allCalls).sort((a, b) => b[1] - a[1])[0];
  const callWallUsd = topCall ? topCall[0] : null;

  const allPuts = [...putByStrike.entries()].filter(([, oi]) => oi > 0);
  const belowPuts = allPuts.filter(([k]) => k <= spot);
  const topPut = (belowPuts.length ? belowPuts : allPuts).sort((a, b) => b[1] - a[1])[0];
  const putWallUsd = topPut ? topPut[0] : null;

  let maxPainUsd = null;
  let minPayout = Infinity;
  for (const cand of strikes) {
    let payout = 0;
    for (const [k, oi] of callByStrike) {
      if (cand > k) payout += (cand - k) * oi;
    }
    for (const [k, oi] of putByStrike) {
      if (cand < k) payout += (k - cand) * oi;
    }
    if (payout < minPayout) {
      minPayout = payout;
      maxPainUsd = cand;
    }
  }

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const avgPut = avg(otmPutIvs);
  const avgCall = avg(otmCallIvs);
  const skew25d = avgPut !== null && avgCall !== null ? Number((avgPut - avgCall).toFixed(2)) : null;

  return { callWallUsd, putWallUsd, maxPainUsd, skew25d };
}

function slice(rows, spot, now) {
  if (!rows.length || rows.some((r) => !Number.isFinite(r.oi) || r.oi < 0)) return null;
  const ok = rows.filter(
    (r) => r.oi > 0 && positive(r.v) && positive(r.ratio) && positive(r.k) && ['call', 'put'].includes(r.type)
  );
  const total = (rs) => rs.reduce((a, b) => a + b.oi, 0);
  const coverage = total(ok) / total(rows);
  if (!(coverage >= 0.95)) return null;
  const byStrike = new Map();
  let gross = 0;
  for (const r of ok) {
    const g = component(r, spot);
    byStrike.set(r.k, (byStrike.get(r.k) ?? 0) + g);
    gross += g;
  }
  if (!(gross > 0)) return null;
  const grid = (s) => {
    let net = 0;
    let weight = 0;
    for (const r of ok) {
      const g = component(r, s);
      weight += g;
      net += r.type === 'call' ? g : -g;
    }
    return weight >= 0.01 * gross ? net / weight : null;
  };
  const roots = [];
  let prev;
  for (let i = 0; i <= 80; i++) {
    const s = spot * (0.8 + i / 200);
    const y = grid(s);
    if (y === null) {
      prev = null;
      continue;
    }
    if (Math.abs(y) < 1e-10) continue;
    if (prev && y * prev.y < 0) {
      let lo = prev.s;
      let hi = s;
      for (let j = 0; j < 22; j++) {
        const mid = (lo + hi) / 2;
        const f = grid(mid);
        if (f === null) {
          lo = NaN;
          break;
        }
        if (f * prev.y > 0) lo = mid;
        else hi = mid;
      }
      if (Number.isFinite(lo)) roots.push((lo + hi) / 2);
    }
    prev = { s, y };
  }
  const top = [...byStrike.entries()].sort((a, b) => b[1] - a[1])[0];
  const near = ok.some((r) => r.expiry - now <= 8 * HOUR);
  const { callWallUsd, putWallUsd, maxPainUsd, skew25d } = computeUiLevels(ok, spot);
  return {
    coverage,
    gross,
    topStrike: top[0],
    rootCount: roots.length,
    scenarioFlip: roots.length === 1 && !near ? roots[0] : null,
    near,
    callWallUsd,
    putWallUsd,
    maxPainUsd,
    skew25d,
  };
}

export function build(instruments, summaries, spot, now) {
  if (!positive(spot) || !Number.isSafeInteger(now)) throw Error('spot/time');
  const book = new Map(summaries.map((r) => [r.instrument_name, r]));
  if (book.size !== summaries.length) throw Error('duplicate ticker');
  const active = instruments.filter(
    (m) =>
      m.kind === 'option' &&
      m.settlement_currency === 'BTC' &&
      m.base_currency === 'BTC' &&
      m.state === 'open' &&
      m.expiration_timestamp > now
  );
  if (new Set(active.map((m) => m.instrument_name)).size !== active.length) throw Error('duplicate instrument');
  const rows = active.map((m) => {
    const b = book.get(m.instrument_name);
    const expiry = m.expiration_timestamp;
    return {
      expiry,
      k: m.strike,
      type: m.option_type,
      oi: b?.open_interest,
      markIv: b?.mark_iv,
      ratio: b?.underlying_price / spot,
      v: (b?.mark_iv / 100) * Math.sqrt((expiry - now) / (365 * 24 * HOUR)),
    };
  });
  const fridays = rows.map((r) => r.expiry).filter((t) => new Date(t).getUTCDay() === 5);
  const friday = fridays.length ? Math.min(...fridays) : null;
  const all = slice(rows, spot, now);
  const front = slice(
    rows.filter((r) => r.expiry === friday),
    spot,
    now
  );
  return {
    source: 'deribit_inverse_btc',
    mode: 'SHADOW_ONLY',
    oiDelayHours: 8,
    fetchedAt: now,
    oiAsOfApprox: now - 8 * HOUR,
    friday,
    front,
    all,
    concentration: all && front ? front.gross / all.gross : null,
    callWallUsd: all?.callWallUsd ?? null,
    putWallUsd: all?.putWallUsd ?? null,
    maxPainUsd: all?.maxPainUsd ?? null,
    skew25d: all?.skew25d ?? null,
  };
}
