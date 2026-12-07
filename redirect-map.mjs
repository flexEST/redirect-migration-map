#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const fail = (message) => { throw new Error(message); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const allowed = new Set([301, 302, 303, 307, 308]);
const permanent = new Set([301, 308]);
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Use canonical ASCII route paths; don't silently alter URL semantics.
function route(value, label) {
  if (typeof value !== 'string' || !/^\/[A-Za-z0-9._~/-]*$/.test(value) ||
      value.includes('//') || value.split('/').some((part) => part === '.' || part === '..')) {
    fail(`${label}: expected a canonical same-site path without query or fragment`);
  }
  return value;
}

function normalize(spec) {
  if (!object(spec) || !Array.isArray(spec.redirects) || !Array.isArray(spec.live_paths))
    fail('expected redirects and live_paths arrays');
  const limit = spec.max_hops ?? 1;
  if (!Number.isInteger(limit) || limit < 1) fail('max_hops must be a positive integer');
  const live = new Set(spec.live_paths.map((p, i) => route(p, `live_paths[${i}]`)));
  const edges = new Map();
  spec.redirects.forEach((r, i) => {
    if (!object(r)) fail(`redirects[${i}] must be an object`);
    const from = route(r.from, `redirects[${i}].from`);
    const to = route(r.to, `redirects[${i}].to`);
    if (!allowed.has(r.status)) fail(`redirects[${i}].status must be 301, 302, 303, 307, or 308`);
    if (edges.has(from)) fail(`duplicate redirect source: ${from}`);
    edges.set(from, { from, to, status: r.status });
  });
  return { limit, live, edges };
}

function resolve(edges, live) {
  const resolved = new Map();
  for (const origin of [...edges.keys()].sort(cmp)) {
    if (resolved.has(origin)) continue;
    let node = origin;
    const pending = [];
    const index = new Map();
    while (edges.has(node) && !resolved.has(node) && !index.has(node)) {
      index.set(node, pending.length);
      pending.push(node);
      node = edges.get(node).to;
    }
    if (index.has(node)) {
      // Canonical representative keeps the cycle stable regardless of traversal order.
      const at = index.get(node);
      const ring = pending.slice(at);
      const start = ring.reduce((min, item, i) => cmp(item, ring[min]) < 0 ? i : min, 0);
      const cycle = [...ring.slice(start), ...ring.slice(0, start)];
      cycle.push(cycle[0]);
      const result = { kind: 'loop', cycle, distance_to_loop: 0 };
      ring.forEach((p) => resolved.set(p, result));
      pending.length = at;
      if (pending.length === 0) continue;
    }
    let next = resolved.get(node) ??
      { kind: live.has(node) ? 'live' : 'missing', terminal: node, hops: 0, status: null, uniform: true, shadows: false };
    while (pending.length) {
      const p = pending.pop(), edge = edges.get(p);
      if (next.kind === 'loop') {
        next = { ...next, distance_to_loop: next.distance_to_loop + 1 };
      } else {
        next = { ...next, hops: next.hops + 1,
          uniform: next.uniform && (next.status === null || next.status === edge.status),
          status: edge.status, shadows: next.shadows || live.has(p) };
      }
      resolved.set(p, next);
    }
  }
  return resolved;
}

function audit(spec) {
  const { limit, live, edges } = normalize(spec);
  const results = resolve(edges, live), routes = [], proposals = [];
  const counts = { redirects: edges.size, loops: 0, missing_targets: 0, over_limit: 0,
    inventory_collisions: 0, flatten_proposals: 0 };
  for (const [from, result] of results) {
    // Report the full ring only at its representative, to avoid quadratic reports.
    const row = { ...edges.get(from) };
    if (live.has(from)) {
      row.inventory_collision = true;
      counts.inventory_collisions++;
    }
    if (result.kind === 'loop') {
      row.outcome = 'loop';
      row.cycle_id = result.cycle[0];
      if (row.cycle_id === from) row.cycle = result.cycle;
      row.distance_to_loop = result.distance_to_loop;
      counts.loops++;
    } else {
      Object.assign(row, { outcome: result.kind, terminal: result.terminal, hops: result.hops });
      if (result.hops > limit) { row.over_hop_limit = true; counts.over_limit++; }
      if (result.kind === 'missing') counts.missing_targets++;
      if (result.kind === 'live' && result.hops > 1) {
        if (result.shadows) row.flatten_blocker = 'chain redirects a path also listed as live';
        else if (!result.uniform) row.flatten_blocker = 'mixed redirect statuses';
        else if (!permanent.has(result.status)) row.flatten_blocker = 'non-permanent redirect chain';
        else proposals.push({ from, to: result.terminal, status: result.status, replaces_hops: result.hops });
      }
    }
    routes.push(row);
  }
  counts.flatten_proposals = proposals.length;
  routes.sort((a, b) => cmp(a.from, b.from));
  proposals.sort((a, b) => cmp(a.from, b.from));
  const ok = !counts.loops && !counts.missing_targets && !counts.over_limit && !counts.inventory_collisions;
  return { ok, max_hops: limit, counts, routes, flatten_proposals: proposals };
}

const usage = 'Usage: node redirect-map.mjs SPEC.json';
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) console.log(usage);
  else {
    if (args.length !== 1) fail(usage);
    const result = audit(JSON.parse(readFileSync(args[0], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 2;
}
