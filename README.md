# fast-diff — a faster drop-in for makefun-diff 1.0.0

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/nurulnr/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/nurulnr/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Entry for the make.fun bounty
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126)
($100, entries close 29 Nov 2026).

`solve.js` is an exact, faster reimplementation of makefun-diff 1.0.0's
`diffPatch`: for every input `{ old, new }` it returns make.fun's own patch of
the two texts, as one string — the same patch format, the same Myers
tie-breaking (deletion wins ties), the same hunk rules. `main.ts` (Node 22,
standard library only) reads every case from `/input/cases.json`, answers each
one alone with `run`, and writes `/output/answers.json`.

How it stays exact:

- Lines are cut after every `\n` only (a `\r` is part of its line); a last
  line with no `\n` is a line too, and two lines are equal only when they are
  the same code units, newline or its absence included.
- The common prefix of lines is kept, then the common suffix of the lines
  left. Between them Myers's greedy search runs from the first lines, keeping
  on each diagonal the path reaching furthest into the old text, the deletion
  when a deletion and an insertion reach the same point, never moving past
  either text's end, pruning no edge diagonal, and following every run of
  lines equal in both as far as it goes. The first path to reach both ends,
  in ascending diagonal, is the script.
- The patch renders with the reference's own hunk rules: up to 3 kept lines
  before and after each change run, runs at most 6 kept lines apart sharing a
  hunk, deletions before insertions in each run, and a `%` line after a line
  that ends its text with no newline. Identical texts are the header line
  alone.

How it goes faster (about 3x the house baseline's CPU time on the practice
set, with identical answers on every practice case):

- Every line is interned once to a small integer id, so the search compares
  integers instead of strings.
- The search keeps its furthest-x values in one flat typed array, one layer
  per edit count, instead of one linked path object per diagonal per edit
  count; the array is 16-bit while both texts have under 65,535 lines. The
  script is recovered by walking that trace backwards, re-applying the same
  deletion-wins-ties choice at each step.
- Each layer is computed in three parts — the two edge diagonals, which have
  a single candidate each, and the interior, which has both — so the hot
  interior loop carries no range tests.

Nothing is cached from one case to the next: each call to `run` builds its own
tables and forgets them. Same input gives the same output bytes every run.
