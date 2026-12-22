// Offline only. The series have different reuse conditions. Never publish raw inputs.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { resolve, isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url)), dir = process.argv[2];
if (!dir || !isAbsolute(dir) || !relative(root, dir).startsWith('..'+sep)) throw Error('Use the external cache path');
export async function loadCycleCache() {
  const input = {};
  const read = async file => {
    const raw = await readFile(resolve(dir, file));
    input[file] = createHash('sha256').update(raw).digest('hex');
    return raw.toString('utf8');
  };
  const json = async name => JSON.parse(await read(name + '.json'));
  const bundle = await build({ absWorkingDir:root, format:'esm', platform:'node', write:false, bundle:true,
    stdin:{ resolveDir:root, contents:`
      export * from './eval/cycleSources';
      export * from './eval/cycleReplay';
      export * from './eval/cycleComparison';
      export * from './eval/minerComparison';
      export * from './eval/minerSources';
      export * from './eval/minerAttribution';
      export * from './eval/liquiditySources';
      export * from './eval/liquidityForecast';
      export * from './eval/derivativeHistory';
      export * from './eval/marketRegime';
      export * from './eval/regimeStudy';
    ` } });
  const api =
    await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  const {parseDaily,releaseDates,parseH6}=api;
  const miners = await json('miners');
  const releases = [];
  for (const date of releaseDates(await json('releaseDates'))) releases.push(parseH6(date, await read(date+'.html')));
  const load = async name => parseDaily(name,await json(name));
  const early = parseDaily('price', await json('early-price'));
  const recent = await load('price');
  const price = new Map([...early, ...recent]);
  if (price.size !== early.size + recent.size) throw Error('Overlapping BTC/USD archives');
  const panel = {
    price, tmm: await load('true_market_mean'), realized: await load('realized_price'),
    fear: await load('fear'), profit:await load('profit_loss'), issuance:parseDaily('miners',miners,'IssTotUSD'),
    hash:parseDaily('miners',miners,'HashRate'), releases,
  };
  return {api,panel,input,dir,releases,json};
}
