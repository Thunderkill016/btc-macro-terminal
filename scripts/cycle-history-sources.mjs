// Download public research inputs into an explicit external directory. No keys or cookies.
// Do not bundle the raw research series into the application.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = process.argv[2];
if (!dir || !isAbsolute(dir) || !relative(root, dir).startsWith('..')) {
  throw new Error('Pass an absolute path outside the project for the local research cache');
}
await mkdir(dir, { recursive: true });
async function readOnce(file, url) {
  const path = resolve(dir, file);
  try { return await readFile(path, 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  await pause(1100);
  const r = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'error', credentials: 'omit' });
  if (!r.ok) throw new Error(file + ' HTTP ' + r.status);
  const body = await r.text();
  if (file.endsWith('.json')) JSON.parse(body);
  else if (!/seasonally adjusted/i.test(body)) throw new Error('Unexpected H.6 release for ' + file);
  await writeFile(path, body, { flag: 'wx' });
  return body;
}

const fed = 'https://www.federalreserve.gov/releases/h6/';
const index = JSON.parse(await readOnce('releaseDates.json', fed + 'releaseDates.json'));
const releases = index.flatMap(year => year.Months.map(month =>
  month.Dates.map(d => d.slice(0,8)).sort().at(-1)))
  .filter(d => /^\d{8}$/.test(d) && d >= '20180101' && d <= '20261031').sort();
const missing = [];
for (const day of releases) {
  try { await readOnce(day + '.html', fed + day + '/'); }
  catch (e) {
    console.warn(day, e.message);
    if (/HTTP (403|429)/.test(e.message)) throw e;
    missing.push(day);
  }
}
if (missing.length) throw new Error('Missing H.6 releases: ' + missing.join(', '));
await readOnce('early-price.json', 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD&frequency=1d&start_time=2013-01-01&end_time=2016-12-31&page_size=5000');
await readOnce('price.json', 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD&frequency=1d&start_time=2017-01-01&end_time=2026-11-07&page_size=5000');
await readOnce('miners.json', 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=IssTotUSD,HashRate&frequency=1d&start_time=2017-01-01&end_time=2026-11-07&page_size=5000');
await readOnce('profit_loss.json', 'https://charts.bgeometrics.com/files/profit_loss.json');
await readOnce('fear.json', 'https://api.alternative.me/fng/?limit=0&format=json');
for (const metric of ['true_market_mean', 'realized_price']) {
  await readOnce(metric + '.json', 'https://charts.bgeometrics.com/files/' + metric + '.json');
}
console.log('H.6 releases:', releases.length, 'plus 7 daily files');
