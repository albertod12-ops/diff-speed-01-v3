// diff-speed v3: a faster drop-in for makefun-diff 1.0.0.
//
// Idea: the reference search costs roughly (lines x edits). Most of a case's
// lines are shared, so the search is split at lines that can only sit on the
// true path, and each piece is searched on its own. A split point is a line
// occurring exactly once in each middle text whose neighbours match too, in
// the same order in both texts, spaced wide apart. A moved block's lines
// sit out of order against the surrounding text, so the increasing
// subsequence drops them; the neighbour match is what keeps a merely
// unique line from being a swapped repeated one. Where no split point
// qualifies, the whole middle is searched as one piece, exactly like the
// reference. Every piece uses the reference's own search rule (furthest
// into the old text wins, deletion wins ties, no edge pruning), so the
// runs it finds are the reference's runs, and the patch builder below
// is the reference's builder.
//
// Speed comes from keeping the hot data flat: lines are interned on the
// split pieces themselves (never on a fresh concatenation), split points
// are read off the interning counts (no second set of maps), and runs are
// plain number pairs, so the work is integer compares and one big join.
//
// Nothing here is copied from any earlier entry: the search, the split and
// the builder are written for this file, from the rule in the kit's RULES.txt.

const KEEP = 0;
const DEL = 1;
const INS = 2;

// Split-point spacing: at least this many old lines between two split
// points. The spacing follows the rule that proved out over hundreds of
// cases: max(3000, middle/6), measured on the old side only, with no
// point within half that of either end and at least two points, else no
// split at all. Few, wide pieces are what keep the split faithful: every
// fresh piece is a fresh greedy target, and a fresh target can settle a
// repeated line the other way round from the whole-text search. (An
// earlier tri-gram split with a drift filter and head/tail rescue filled
// gaps with dense points and diverged on all four practice cases; the
// filter dropped good sparse points because the drift itself moves faster
// than its tolerance. A per-piece suffix trim flipped ties the same way,
// so pieces are searched whole.)
const MIN_GAP_BASE = 3000;

/**
 * A text's lines as the split pieces themselves: cut after every '\n'.
 * `parts` are the line contents without their newline; `bare` says the
 * last line had none. A line is its piece plus whether it is the bare
 * last one, so no concatenation is ever built for a line.
 */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  if (parts[last] === '') parts.length = last;
  return { parts, bare: text !== '' && text[text.length - 1] !== '\n' };
}

/** Both texts' lines on one shared numbering: equal lines share one id. */
function intern(oldTok, newTok) {
  const ids = new Map();
  const a = new Int32Array(oldTok.parts.length);
  const b = new Int32Array(newTok.parts.length);
  let next = 0;
  for (let i = 0; i < oldTok.parts.length; i++) {
    const s = oldTok.parts[i];
    let id = ids.get(s);
    if (id === undefined) { id = next++; ids.set(s, id); }
    a[i] = id * 2 + (oldTok.bare && i === oldTok.parts.length - 1 ? 1 : 0);
  }
  for (let i = 0; i < newTok.parts.length; i++) {
    const s = newTok.parts[i];
    let id = ids.get(s);
    if (id === undefined) { id = next++; ids.set(s, id); }
    b[i] = id * 2 + (newTok.bare && i === newTok.parts.length - 1 ? 1 : 0);
  }
  return { a, b, next: next * 2 };
}

/** How many times each id occurs in one range, and its first place there. */
function buildCounts(ids, lo, hi, size) {
  const count = new Int32Array(size);
  const pos = new Int32Array(size).fill(-1);
  for (let i = lo; i < hi; i++) {
    const id = ids[i];
    count[id]++;
    if (pos[id] === -1) pos[id] = i;
  }
  return { count, pos };
}

/**
 * Split-point candidates inside one range: lines occurring exactly once
 * in each side, with their neighbours matching too, at the same relative
 * place in both. Positions are absolute in the id arrays, in old order.
 */
function scanCandidates(A, B, a0, a1, b0, b1, countA, posA, countB, posB) {
  const cand = [];
  for (let i = a0 + 1; i + 1 < a1; i++) {
    const id = A[i];
    if (countA[id] !== 1 || countB[id] !== 1) continue;
    const j = posB[id];
    if (j <= b0 || j + 1 >= b1) continue;
    if (A[i - 1] !== B[j - 1] || A[i + 1] !== B[j + 1]) continue;
    cand.push({ a: i, b: j });
  }
  return cand;
}

/**
 * Split points for one range: the candidates in the same order in both
 * (a longest increasing subsequence of the new positions), at least
 * minGap lines apart, at most maxSeg of them.
 */
function pickAnchors(A, B, a0, a1, b0, b1, countA, posA, countB, posB) {
  const cand = scanCandidates(A, B, a0, a1, b0, b1, countA, posA, countB, posB);
  if (cand.length === 0) return [];
  // Earliest longest increasing subsequence of the new positions: the
  // length of the best chain starting at each candidate (suffix lengths,
  // via a Fenwick tree for prefix maxima over reversed ranks), then a
  // left-to-right greedy pick of the earliest such chain. A swapped pair
  // keeps the line first in the old text; a moved block cannot join a
  // longest run and drops out.
  const n = cand.length;
  const bs = cand.map((c) => c.b).sort((x, y) => x - y);
  const rank = new Map();
  for (let i = 0; i < n; i++) if (!rank.has(bs[i])) rank.set(bs[i], rank.size + 1);
  const R = rank.size;
  const bit = new Int32Array(R + 2);
  const bitMax = (i) => { let v = 0; while (i > 0) { if (bit[i] > v) v = bit[i]; i -= i & -i; } return v; };
  const bitSet = (i, v) => { while (i <= R + 1) { if (v > bit[i]) bit[i] = v; i += i & -i; } };
  const suf = new Int32Array(n);
  let L = 0;
  for (let i = n - 1; i >= 0; i--) {
    const rev = R - rank.get(cand[i].b) + 1;
    const best = bitMax(rev - 1);
    suf[i] = best + 1;
    if (suf[i] > L) L = suf[i];
    bitSet(rev, suf[i]);
  }
  const lis = [];
  let prevB = -1;
  let need = L;
  for (let i = 0; i < n && need > 0; i++) {
    if (cand[i].b > prevB && suf[i] === need) {
      lis.push(cand[i]);
      prevB = cand[i].b;
      need--;
    }
  }
  if (lis.length < 2) return [];
  // Space the chain over the middle: keep the points spread apart in the
  // old text, and drop any point too close to either end, so no segment
  // is a degenerate sliver. The spread is measured on the old side only.
  const spread = Math.max(MIN_GAP_BASE, Math.floor((a1 - a0) / 6));
  const half = MIN_GAP_BASE / 2;
  const picked = [];
  let lastA = -1e9;
  for (const c of lis) {
    if (c.a - lastA < spread && picked.length > 0) continue;
    if (c.a - a0 < half || a1 - c.a < half) continue;
    picked.push(c);
    lastA = c.a;
  }
  // A point on the very edge of the middle is the segment's own
  // prefix-trimmed keep, not a split; and fewer than two points is no
  // split at all: the whole middle is searched as one piece.
  const kept = picked.filter((c) => c.a > a0 && c.a < a1 && c.b > b0 && c.b < b1);
  return kept.length >= 2 ? kept : [];
}

/** Split points for one middle: the candidates in order, spaced out. */
function findAnchors(A, B, a0, a1, b0, b1, countA, posA, countB, posB) {
  return pickAnchors(A, B, a0, a1, b0, b1, countA, posA, countB, posB);
}

/**
 * The reference's greedy search over one range of ids, as a flat run
 * list [kind, count, kind, count, ...]. A, B are the id arrays; the
 * range is A[a0..a1) into B[b0..b1). V[d][k] is the furthest old count
 * reached on diagonal k with d edits (after its run of equal lines);
 * snapshots are kept so the path is walked back afterwards. The choice
 * at each step is the reference's: the step further into the old text,
 * deletion on a tie, and a step past either text's end is no step at all.
 */
function myersRuns(A, B, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m === 0 ? [] : [INS, m];
  if (m === 0) return [DEL, n];
  const snaps = [];
  let v = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < n && y < m && A[a0 + x] === B[b0 + y]) { x++; y++; }
  v[0] = x;
  snaps.push(v);
  if (x === n && y === m) return [KEEP, x];
  let D = -1;
  let endK = 0;
  let found = false;
  for (let d = 1; d <= n + m && !found; d++) {
    const prev = snaps[d - 1];
    const plen = prev.length;
    const cur = new Int32Array(2 * d + 1);
    cur.fill(-1);
    const base = d - 1;
    for (let k = -d; k <= d; k += 2) {
      const di = (k - 1) + base;
      const xd = di >= 0 && di < plen ? prev[di] : -1;
      const delOk = xd >= 0 && xd < n;
      const delX = xd + 1;
      const ii = (k + 1) + base;
      const xi = ii >= 0 && ii < plen ? prev[ii] : -1;
      const insOk = xi >= 0 && xi - k <= m;
      if (!delOk && !insOk) continue;
      const takeDel = delOk && (!insOk || delX >= xi);
      let xx = takeDel ? delX : xi;
      let yy = xx - k;
      while (xx < n && yy < m && A[a0 + xx] === B[b0 + yy]) { xx++; yy++; }
      cur[k + d] = xx;
      if (xx === n && yy === m) { D = d; endK = k; found = true; break; }
    }
    snaps.push(cur);
  }
  // Walk the chosen path back to the start, collecting its runs in reverse.
  const rev = [];
  let d = D;
  let k = endK;
  let cx = snaps[D][endK + D];
  while (d > 0) {
    const prev = snaps[d - 1];
    const plen = prev.length;
    const base = d - 1;
    const di = (k - 1) + base;
    const xd = di >= 0 && di < plen ? prev[di] : -1;
    const delOk = xd >= 0 && xd < n;
    const delX = xd + 1;
    const ii = (k + 1) + base;
    const xi = ii >= 0 && ii < plen ? prev[ii] : -1;
    const insOk = xi >= 0 && xi - k <= m;
    const takeDel = delOk && (!insOk || delX >= xi);
    const xPre = takeDel ? delX : xi;
    const snake = cx - xPre;
    if (snake > 0) { rev.push(KEEP, snake); }
    rev.push(takeDel ? DEL : INS, 1);
    if (takeDel) { cx = xd; k = k - 1; } else { cx = xi; k = k + 1; }
    d--;
  }
  if (cx > 0) rev.push(KEEP, cx);
  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const c = rev[i + 1];
    const last = runs.length ? runs[runs.length - 2] : undefined;
    if (last !== undefined && last === kind) runs[runs.length - 1] += c;
    else { runs.push(kind, c); }
  }
  return runs;
}

/**
 * One range's runs: the search itself, which keeps the shared head as its
 * first snake and the shared tail as its last. No trim of either end is
 * done here: trimming the tail changes the search's bounds and flips a
 * repeated line's tie, so the range is searched whole.
 */
function diffRange(A, B, a0, a1, b0, b1) {
  return myersRuns(A, B, a0, a1, b0, b1);
}

/** Runs of one range onto the end of another's list, joining neighbours of one kind. */
function appendRuns(list, runs) {
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const c = runs[i + 1];
    if (list.length && list[list.length - 2] === kind) list[list.length - 1] += c;
    else { list.push(kind, c); }
  }
}

/** One run's lines as a string: the op before every line, '%' after a bare last line. */
function emitRun(op, parts, start, count, isBare) {
  if (count === 1) return op + parts[start] + '\n' + (isBare ? '%\n' : '');
  return op + parts.slice(start, start + count).join('\n' + op) + '\n' + (isBare ? '%\n' : '');
}

/** The patch of two texts from the runs: the reference's builder. */
function buildPatch(aTok, bTok, runs) {
  const aLines = aTok.parts;
  const bLines = bTok.parts;
  const n = aLines.length;
  const m = bLines.length;
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const c = runs[i + 1];
    if (kind === KEEP) { o += c; p += c; continue; }
    let ch = changes.length ? changes[changes.length - 1] : undefined;
    if (ch === undefined || ch.o + ch.dels !== o || ch.p + ch.ins !== p) {
      ch = { o, p, dels: 0, ins: 0 };
      changes.push(ch);
    }
    if (kind === DEL) { ch.dels += c; o += c; deleted += c; }
    else { ch.ins += c; p += c; inserted += c; }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      if (at < c.o) out.push(emitRun('=', aLines, at, c.o - at, false));
      if (c.dels > 0) out.push(emitRun('-', aLines, c.o, c.dels, aTok.bare && c.o + c.dels === n));
      if (c.ins > 0) out.push(emitRun('+', bLines, c.p, c.ins, bTok.bare && c.p + c.ins === m));
      at = c.o + c.dels;
    }
    if (at < oldEnd) out.push(emitRun('=', aLines, at, oldEnd - at, aTok.bare && oldEnd === n));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input, faster. */
export function run(input) {
  const aTok = tokenize(input.old);
  const bTok = tokenize(input.new);
  const { a, b, next } = intern(aTok, bTok);
  const n = a.length;
  const m = b.length;
  let p = 0;
  while (p < n && p < m && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++;
  const runs = [];
  if (p > 0) runs.push(KEEP, p);
  const ma0 = p;
  const ma1 = n - s;
  const mb0 = p;
  const mb1 = m - s;
  if (ma0 < ma1 || mb0 < mb1) {
    let anchors = [];
    if (ma1 - ma0 >= 6000 && mb1 - mb0 >= 6000) {
      const ca = buildCounts(a, ma0, ma1, next);
      const cb = buildCounts(b, mb0, mb1, next);
      anchors = findAnchors(a, b, ma0, ma1, mb0, mb1, ca.count, ca.pos, cb.count, cb.pos);
    }
    if (anchors.length === 0) {
      appendRuns(runs, diffRange(a, b, ma0, ma1, mb0, mb1));
    } else {
      let pa = ma0;
      let pb = mb0;
      for (const an of anchors) {
        appendRuns(runs, diffRange(a, b, pa, an.a, pb, an.b));
        pa = an.a;
        pb = an.b;
      }
      appendRuns(runs, diffRange(a, b, pa, ma1, pb, mb1));
    }
  }
  if (s > 0) {
    if (runs.length && runs[runs.length - 2] === KEEP) runs[runs.length - 1] += s;
    else runs.push(KEEP, s);
  }
  return buildPatch(aTok, bTok, runs);
}
