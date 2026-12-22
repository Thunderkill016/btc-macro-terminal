// Execute the production service worker with in-memory responses only.
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const origin = 'https://local.invalid';
const worker = readFileSync('public/sw.js', 'utf8');
const mock = (type, body = type) => new Response(body, { headers: { 'Content-Type': type } });
async function simulate(path, cached, responses) {
  let handler, result, calls = 0, saved;
  runInNewContext(worker, {
    URL,
    self: { location: { origin }, addEventListener(name, cb) { if (name === 'fetch') handler = cb; } },
    caches: { open: async () => ({
      match: async () => cached,
      put: async (_request, response) => { saved = await response.text(); },
    }) },
    fetch: async () => responses[calls++],
  });
  handler({ request: new Request(origin + path), respondWith(res) { result = res; } });
  const response = await result;
  return { body: await response?.text(), calls, saved };
}
const js = '/assets/index-fixture.js';
assert.deepEqual(await simulate(js, mock('text/html'), [mock('application/javascript; charset=utf-8', 'ok')]),
  { body: 'ok', calls: 1, saved: 'ok' });
assert.deepEqual(await simulate(js, null, [mock('text/html'), mock('text/html')]),
  { body: 'text/html', calls: 2, saved: undefined });
assert.deepEqual(await simulate(js, mock('text/javascript', 'stored'), []),
  { body: 'stored', calls: 0, saved: undefined });
assert.deepEqual(await simulate('/assets/test.css', null, [mock('text/html'), mock('text/css', 'css')]),
  { body: 'css', calls: 2, saved: 'css' });
assert.deepEqual(await simulate('/api/health', null, []),
  { body: undefined, calls: 0, saved: undefined });
console.log('PASS 5 service worker cache cases');
