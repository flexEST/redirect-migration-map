import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
function run(file) {
  return spawnSync(process.execPath, [path('redirect-map.mjs'), file], { encoding: 'utf8' });
}
function fixture(t, data) {
  const root = mkdtempSync(join(tmpdir(), 'redirect-map-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'data.json');
  writeFileSync(file, JSON.stringify(data));
  return file;
}
const edge = (from, to, status = 301) => ({ from, to, status });
const spec = (redirects, live_paths = ['/live'], max_hops = 1) => ({ redirects, live_paths, max_hops });
test('demo reports a safe proposal, a blocked proposal, loop and broken target', () => {
  const result = run(path('examples/site-migration.json'));
  assert.equal(result.status, 1, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.counts, { redirects: 9, loops: 3, missing_targets: 1, over_limit: 2,
    inventory_collisions: 0, flatten_proposals: 1 });
  assert.deepEqual(data.flatten_proposals, [{ from: '/docs/getting-started', to: '/kb/install', status: 301, replaces_hops: 2 }]);
  assert.equal(data.routes.find((r) => r.from === '/sign-in-help').flatten_blocker, 'mixed redirect statuses');
});
test('loop members and incoming feeders have separate distances', (t) => {
  const result = run(fixture(t, spec([
    edge('/0', '/1'), edge('/1', '/z'), edge('/z', '/y'), edge('/y', '/z'), edge('/self', '/self')
  ])));
  assert.equal(result.status, 1);
  const { routes } = JSON.parse(result.stdout);
  const rows = Object.fromEntries(routes.map((v) => [v.from, v]));
  assert.equal(rows['/0'].distance_to_loop, 2);
  assert.deepEqual(rows['/y'].cycle, ['/y', '/z', '/y']);
  assert.equal(rows['/z'].cycle_id, '/y');
  assert.deepEqual(rows['/self'].cycle, ['/self', '/self']);
});
test('honors higher hop limits and supports permanent 308 proposals', (t) => {
  const result = run(fixture(t, spec([
    edge('/a', '/b', 308), edge('/b', '/live', 308)
  ], ['/live'], 2)));
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).flatten_proposals[0].status, 308);
});
test('temporary redirects do not get rewritten, even if every code matches', (t) => {
  const result = run(fixture(t, spec([edge('/a', '/b', 307), edge('/b', '/live', 307)])));
  const data = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.equal(data.routes[0].flatten_blocker, 'non-permanent redirect chain');
  assert.deepEqual(data.flatten_proposals, []);
});
test('an inventory collision blocks a proposal and fails the audit', (t) => {
  const result = run(fixture(t, spec([edge('/a', '/b'), edge('/b', '/live')], ['/live', '/b'], 2)));
  const data = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.equal(data.routes[1].inventory_collision, true);
  assert.equal(data.routes[0].flatten_blocker, 'chain redirects a path also listed as live');
  assert.equal(data.flatten_proposals.length, 0);
});
test('rejects multiple rules for the same source', (t) => {
  const result = run(fixture(t, spec([edge('/a', '/b'), edge('/a', '/live')])));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /duplicate redirect source/);
});
test('rejects offsite, queried, noncanonical and unsupported rules', (t) => {
  for (const bad of ['//off.example/b', 'https://off.example/a', '/live?q=1', '/live#x', '/b/../live', '/b%2fa']) {
    const result = run(fixture(t, spec([edge('/a', bad)])));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /canonical same-site path/);
  }
  const result = run(fixture(t, spec([edge('/a', '/live', 200)])));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /must be 301, 302, 303, 307, or 308/);
});
test('slash and case remain significant rather than silently canonicalized', (t) => {
  const result = run(fixture(t, spec([
    edge('/old1', '/Live'), edge('/old2', '/live/'), edge('/old3', '/live')
  ])));
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout).routes.map((r) => r.outcome), ['missing', 'missing', 'live']);
});
