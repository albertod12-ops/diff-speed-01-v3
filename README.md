# Diff-Speed v3 — Anchor split + V-array Myers

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/albertod12-ops/diff-speed-01-v3/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/albertod12-ops/diff-speed-01-v3/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: the same patch, byte for byte, in
less CPU time.

## How it works

The reference search costs roughly (lines × edits). Most of a case's lines
are shared, so v3 splits the search at lines that can only sit on the true
path, and searches each piece on its own:

- **Split points** are lines occurring exactly once in each middle text,
  inside a run of three consecutive matching lines (the line itself and its
  immediate neighbours equal in both texts), in the same order in both
  texts: the earliest longest increasing subsequence of their new positions.
  Points are spread ≥ max(3000, middle/6) old lines apart, none within
  1500 lines of either end, and at least two must qualify.
- **Moved blocks are thrown out**: a moved block's lines cannot join a
  longest increasing run in the same order, so they never become split
  points.
- **Each piece** runs the reference's own search rule (furthest into the old
  text wins, deletion wins ties, no edge pruning) over the whole piece —
  the piece is searched untrimmed, because trimming its tail changes the
  search's bounds and flips a repeated line's tie. Where no split point
  qualifies, the whole middle is searched as one piece, exactly like the
  reference.

## Files

- `main.ts` — the driver: reads `/input/cases.json`, answers each case with
  `run`, writes `/output/answers.json`.
- `solve.js` — the solver: `run(input)` returns makefun-diff 1.0.0's patch
  of `{ old, new }` as one JSON string.
- `package.json` — `{"type": "module"}`.

## License

MIT. See `LICENSE`.
