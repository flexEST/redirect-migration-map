# Redirect Migration Map

Audit an old-to-new website redirect map against the new site inventory before it goes live. Find loops, stale destinations, extra hops, and redirects that collide with live routes, then review a conservative set of proposed shortcuts. No server or network connection is involved.

## Try it

Requires Node.js 20+; no dependencies.

```sh
node redirect-map.mjs examples/site-migration.json
node --test
```

The fixture resembles a documentation site migration. The old getting-started page can skip a permanent hop and point directly to the install guide. The sign-in-help chain is flagged but not flattened because it mixes temporary and permanent rules. An obsolete printer guide points outside the live route inventory, and a pair of contact routes loops.

## Input format

One JSON object:

- `live_paths`: known content routes from an independent export or sitemap conversion. Redirect entries are evaluated before this inventory; a path in both places is flagged as a collision.
- `redirects`: exact-match `{"from":"/old","to":"/new","status":301}` rules, with one unique source per rule. Codes 301, 302, 303, 307, and 308 are supported.
- `max_hops`: positive integer, defaults to 1. Counts actual redirects before the terminal route.

Paths are case-sensitive and keep trailing slashes. Use canonical, single-origin ASCII paths only: no external URLs, queries, fragments, percent escapes, repeated slashes, or dot segments. Rewrite patterns and dynamic server behavior are outside the model.

## Report and use

The JSON lists every redirect, terminal path and hop count (when finite), plus report totals and `flatten_proposals`. A loop report names a canonical cycle ID, shows the cycle once, and distinguishes member routes from routes that feed it. Counts are by starting redirect, not by unique underlying issues. A destination missing from inventory is a finding about the input model, not an observed HTTP response.

Only chains that end on a known live route, have no inventory collisions, and use the same permanent status throughout (all 301 or all 308) receive proposals. The tool does not modify files or generate deployable rules. Review any proposal against actual routing, authentication, query propagation, and intermediate response behavior before changing production.

Exit codes: `0` clean audit, `1` findings in a valid audit, `2` malformed input or usage error.

MIT.
