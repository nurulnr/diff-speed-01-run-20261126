// fast-diff: an exact, faster reimplementation of makefun-diff 1.0.0's diffPatch.
//
// The answer for one case's input { old, new } is make.fun's own patch of the
// two texts, as one string. This module returns exactly that answer for every
// input, and nothing else; it only has to do it with less CPU time than the
// house baseline, which does the same work with a fresh object per path step.
//
// How it stays exact. Lines are cut after every "\n" only (a "\r" is part of
// its line) and a last line with no "\n" is a line too; two lines are equal
// only when they are the same code units, newline or its absence included.
// Every line is interned once to a small integer id, so the search compares
// integers instead of strings, and equal lines in the two texts share one id.
// The common prefix of lines is kept, then the common suffix of the lines
// left. Between them Myers's greedy search runs from the first lines: for
// d = 0, 1, 2, ... edits and each diagonal k = x - y from -d to d in steps of
// 2 (x old lines and y new lines consumed), the furthest point a path of d
// edits reaches on k is either one old line past the furthest (d-1)-point on
// diagonal k - 1 (a deletion) or one new line past the furthest (d-1)-point
// on diagonal k + 1 (an insertion), whichever lies further into the old text,
// and the deletion when both reach the same point; a move past the end of
// either text is no candidate, no edge diagonal is pruned, and from that
// point the path follows every run of lines equal in both as far as it goes.
// The first path to reach the ends of both texts, in ascending k, is the
// script. The patch is then rendered with the reference's own hunk rules:
// a header line, up to 3 kept lines before and after each change run, runs
// at most 6 kept lines apart sharing a hunk, deletions before insertions in
// each run, and a "%" line after a line that ends its text with no newline.
//
// How it goes faster. The search keeps its furthest-x values in one flat
// typed array, one layer per edit count (layer d sits at offset d*d and holds
// 2d+1 entries, a sentinel where no path reaches), instead of one linked path
// object per diagonal per edit count; the array is 16-bit while both texts
// have under 65,535 lines, which halves the trace's memory traffic. The
// script is recovered by walking that trace backwards, re-applying the same
// deletion-wins-ties choice at each step, so the recovered runs are the
// reference's runs. No work is shared between cases: each call to run()
// builds its own tables and forgets them.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds, as small integers so the search and the renderer share them. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** The runs of the edit script of the middle lines, [{ kind, count }], in order. */
function editRuns(A, B) {
  const N = A.length;
  const M = B.length;

  // The trace: layer d at flat offset d*d, entry k at +k+d, SENT where no path
  // reaches. SENT is the largest int32, so the "a line is left" tests below
  // fail for it on their own and no separate defined-ness test is needed.
  // It grows by doubling when the search outruns it.
  // The furthest x fits in 16 bits whenever both texts have under 65,535
  // lines (the generator caps them at 40,000), so the trace is a Uint16Array
  // then: half the memory traffic. The sentinel is 0xffff, past any real x.
  const wide = N > 65534 || M > 65534;
  const SENT = wide ? 0x7fffffff : 0xffff;
  let capD = 4096;
  let V = wide ? new Int32Array((capD + 1) * (capD + 1)) : new Uint16Array((capD + 1) * (capD + 1));
  const growTrace = (needD) => {
    let next = capD * 2;
    while (next < needD) next *= 2;
    const grown = wide ? new Int32Array((next + 1) * (next + 1)) : new Uint16Array((next + 1) * (next + 1));
    grown.set(V.subarray(0, (capD + 1) * (capD + 1)));
    V = grown;
    capD = next;
  };

  // d = 0: the path from the first lines, following equal lines as far as it goes.
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  V[0] = x;
  let D = -1;
  let kFin = 0;
  if (x >= N && y >= M) {
    D = 0;
  } else {
    for (let d = 1; D < 0; d++) {
      if (d > capD) growTrace(d);
      const base = d * d;
      const prev = (d - 1) * (d - 1);
      // One layer, in three parts: the edge diagonals k = -d and k = d have a
      // single candidate each (an insertion, a deletion), and the interior
      // diagonals have both. Splitting the edges out keeps the interior loop
      // free of range tests, which is where nearly all of the time goes.
      // The move's landing x, or -1 where the move has no line to take: a
      // deletion lands one old line past rm, an insertion at ad. The further
      // landing wins, the deletion's on a tie (rm + 1 >= ad).
      {
        const ad = V[prev];
        const adC = ad - 1 + d < M ? ad : -1;
        if (adC < 0) {
          V[base] = SENT;
        } else {
          let xx = adC;
          let yy = xx + d;
          while (xx < N && yy < M && A[xx] === B[yy]) {
            xx++;
            yy++;
          }
          V[base] = xx;
          if (xx >= N && yy >= M) {
            D = d;
            kFin = -d;
          }
        }
      }
      if (D < 0) {
        let ri = prev;
        let ai = prev + 2;
        let wi = base + 2;
        for (let k = -d + 2; k <= d - 2; k += 2) {
          const rm = V[ri];
          const ad = V[ai];
          const rmC = rm < N ? rm + 1 : -1;
          const adC = ad - 1 - k < M ? ad : -1;
          const xs = rmC >= adC ? rmC : adC;
          if (xs < 0) {
            V[wi] = SENT;
          } else {
            // Follow every run of lines equal in both as far as it goes.
            let xx = xs;
            let yy = xx - k;
            while (xx < N && yy < M && A[xx] === B[yy]) {
              xx++;
              yy++;
            }
            V[wi] = xx;
            if (xx >= N && yy >= M) {
              D = d;
              kFin = k;
              break;
            }
          }
          ri += 2;
          ai += 2;
          wi += 2;
        }
      }
      if (D < 0) {
        const rm = V[prev + 2 * d - 2];
        const rmC = rm < N ? rm + 1 : -1;
        if (rmC < 0) {
          V[base + 2 * d] = SENT;
        } else {
          let xx = rmC;
          let yy = xx - d;
          while (xx < N && yy < M && A[xx] === B[yy]) {
            xx++;
            yy++;
          }
          V[base + 2 * d] = xx;
          if (xx >= N && yy >= M) {
            D = d;
            kFin = d;
          }
        }
      }
    }
  }

  // Walk the trace backwards from the first reaching path, re-applying the
  // same choice at each step, and collect the runs in reverse. The snake
  // before each move is measured, not re-walked: it runs from the position
  // just after the move to the current position, so repeated lines beside a
  // move cannot stretch it past where the search actually stopped.
  const rev = [];
  const pushRev = (kind, count) => {
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let d = D;
  let k = kFin;
  x = V[D * D + kFin + D];
  while (d > 0) {
    const prev = (d - 1) * (d - 1);
    const dm1 = d - 1;
    const rm = k === -d ? SENT : V[prev + (k - 1) + dm1];
    const ad = k === d ? SENT : V[prev + (k + 1) + dm1];
    const canRemove = rm < N;
    const canAdd = ad - 1 - k < M;
    let prevX;
    let deletion;
    if (canRemove && (!canAdd || rm >= ad - 1)) {
      deletion = true;
      prevX = rm;
    } else {
      deletion = false;
      prevX = ad;
    }
    // The snake this step ends in: from just after the move to here.
    const afterX = deletion ? prevX + 1 : prevX;
    const snake = x - afterX;
    if (snake > 0) pushRev(KEEP, snake);
    pushRev(deletion ? DELETE : INSERT, 1);
    x = prevX;
    k = deletion ? k - 1 : k + 1;
    d--;
  }
  // The d = 0 snake, from the first lines to here (k is 0, so y equals x).
  if (x > 0) pushRev(KEEP, x);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every line to a small integer id; equal lines share one id, so the
  // search below compares integers. The '\n' (or its absence) is part of the
  // line, so a line ending a text and the same words ending in "\n" differ.
  const ids = new Map();
  let nextId = 0;
  const ai = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const line = a[i];
    let id = ids.get(line);
    if (id === undefined) {
      ids.set(line, nextId);
      id = nextId++;
    }
    ai[i] = id;
  }
  const bi = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    const line = b[j];
    let id = ids.get(line);
    if (id === undefined) {
      ids.set(line, nextId);
      id = nextId++;
    }
    bi[j] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(ai.subarray(prefix, n - suffix), bi.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
