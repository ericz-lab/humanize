/**
 * The diff between the original and the edited text, computed here, never by the model.
 *
 * 1. Both texts are normalised (CRLF to LF, trimmed) and split into paragraphs at blank lines.
 * 2. Paragraphs are aligned: equal ones by LCS, then inside each gap the most similar original and
 *    edited paragraphs are paired (character-bigram Dice similarity, order kept); the rest are
 *    deleted or added paragraphs.
 * 3. Inside a changed paragraph: sentences (Intl.Segmenter) by LCS; inside each changed run of
 *    sentences, the sentences are paired the same way as paragraphs, and each pair is diffed by
 *    word (Intl.Segmenter), with Han text split into single characters so that a
 *    Chinese edit is a run of characters. Changes separated by only spaces or punctuation, or by
 *    one or two Han characters, are merged so that the result reads as edits, not as noise.
 *
 * The result is a list of blocks (one per output paragraph), each a list of segments: text both
 * sides share, or a change `{ id, before, after, paragraph }`. Joining the blocks with a blank line
 * after taking `after` for each change gives the edited text; `before` gives the original.
 * A change id is a hash of its before/after pair and how many times that pair occurred before it,
 * so the same change gets the same id when the diff is computed again for a new edit.
 */

import type { Change, Diff, Segment } from "../public/final.ts";
export type { Change, Diff, Segment };

type Op = { op: "eq"; a: number; b: number } | { op: "del"; a: number } | { op: "ins"; b: number };

/** Raised when the algorithm changes: stored diffs are made again at the next start (Runner.refreshDiffs). */
export const DIFF_VERSION = 3;

/** Above this many DP cells a run is not diffed finer: it becomes one change. */
const MAX_CELLS = 4_000_000;
/** Two paragraphs are the same paragraph, edited, when their similarity reaches this. */
const PAIR_AT = 0.3;

export const normalise = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

export function paragraphs(s: string): string[] {
  const n = normalise(s);
  return n ? n.split(/\n[ \t]*\n\s*/) : [];
}

/**
 * Longest common subsequence of `a` and `b` as edit operations, in order; a common prefix and suffix
 * are taken off first. Inside a gap the deletions come before the insertions. Null when the table
 * would be larger than `maxCells`.
 */
export function lcs<T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean = (x, y) => x === y, maxCells = MAX_CELLS): Op[] | null {
  let pre = 0;
  while (pre < a.length && pre < b.length && eq(a[pre]!, b[pre]!)) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && eq(a[a.length - 1 - suf]!, b[b.length - 1 - suf]!)) suf++;
  const n = a.length - pre - suf;
  const m = b.length - pre - suf;
  const ops: Op[] = [];
  for (let i = 0; i < pre; i++) ops.push({ op: "eq", a: i, b: i });
  if (n > 0 && m > 0) {
    if ((n + 1) * (m + 1) > maxCells) return null;
    // dp[i][j] = LCS length of a[pre+i..] and b[pre+j..] (suffix form, so the walk goes forwards).
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = eq(a[pre + i]!, b[pre + j]!) ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    const gapDel: Op[] = [];
    const gapIns: Op[] = [];
    const flush = () => {
      ops.push(...gapDel, ...gapIns);
      gapDel.length = 0;
      gapIns.length = 0;
    };
    while (i < n && j < m) {
      if (eq(a[pre + i]!, b[pre + j]!) && dp[i * w + j] === dp[(i + 1) * w + j + 1]! + 1) {
        flush();
        ops.push({ op: "eq", a: pre + i, b: pre + j });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) gapDel.push({ op: "del", a: pre + i++ });
      else gapIns.push({ op: "ins", b: pre + j++ });
    }
    while (i < n) gapDel.push({ op: "del", a: pre + i++ });
    while (j < m) gapIns.push({ op: "ins", b: pre + j++ });
    flush();
  } else {
    for (let i = 0; i < n; i++) ops.push({ op: "del", a: pre + i });
    for (let j = 0; j < m; j++) ops.push({ op: "ins", b: pre + j });
  }
  for (let k = 0; k < suf; k++) ops.push({ op: "eq", a: a.length - suf + k, b: b.length - suf + k });
  return ops;
}

// ---- similarity of two paragraphs ----

const STOP = new Set("a an and are as at be by for from has have in is it its of on or that the this to was were will with".split(" "));

/** Words for Latin text (lower case, without the commonest words), character pairs for Han text. */
function features(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const add = (k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const w of s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(w)) {
      const chars = Array.from(w.replace(/[^\p{Script=Han}]/gu, ""));
      if (chars.length === 1) add(chars[0]!);
      for (let i = 0; i + 1 < chars.length; i++) add(chars[i]! + chars[i + 1]!);
      const rest = w.replace(/\p{Script=Han}/gu, " ").trim();
      for (const r of rest.split(/\s+/)) if (r && !STOP.has(r)) add(r);
    } else if (!STOP.has(w)) add(w);
  }
  return m;
}

/** Dice coefficient over words (Han: character pairs), 0..1; text with none of either compares equal only to itself. */
export function similarity(x: string, y: string): number {
  if (x.trim() === y.trim()) return 1;
  const a = features(x);
  const b = features(y);
  let na = 0;
  let nb = 0;
  let both = 0;
  for (const v of a.values()) na += v;
  for (const [g, v] of b) {
    nb += v;
    both += Math.min(v, a.get(g) ?? 0);
  }
  return na + nb ? (2 * both) / (na + nb) : 0;
}

/**
 * Inside one gap of the paragraph alignment: pair deleted with added paragraphs, order kept, to
 * maximise the summed similarity of the pairs (only pairs at PAIR_AT or more count).
 */
type GapOp = { op: "pair"; a: number; b: number } | { op: "del"; a: number } | { op: "ins"; b: number };
function pairGap(dels: string[], ins: string[], leftovers = true): GapOp[] {
  const n = dels.length;
  const m = ins.length;
  if (!n || !m) return [...dels.map((_, a) => ({ op: "del" as const, a })), ...ins.map((_, b) => ({ op: "ins" as const, b }))];
  const sim: number[][] = dels.map((d) => ins.map((e) => (n * m > 2500 ? 0 : similarity(d, e))));
  // Large gaps: pair in order, one to one, by position only where similar enough.
  if (n * m > 2500) for (let k = 0; k < Math.min(n, m); k++) sim[k]![k] = similarity(dels[k]!, ins[k]!);
  const w = m + 1;
  const best = new Float64Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = sim[i]![j]!;
      const pair = s >= PAIR_AT ? s + best[(i + 1) * w + j + 1]! : -1;
      best[i * w + j] = Math.max(pair, best[(i + 1) * w + j]!, best[i * w + j + 1]!);
    }
  }
  const out: GapOp[] = [];
  let i = 0;
  let j = 0;
  const pendDel: GapOp[] = [];
  const pendIns: GapOp[] = [];
  // Unpaired deletions and additions side by side: with `leftovers`, the first ones are replacements.
  const flush = () => {
    const k = leftovers ? Math.min(pendDel.length, pendIns.length) : 0;
    for (let x = 0; x < k; x++) out.push({ op: "pair", a: (pendDel[x] as { a: number }).a, b: (pendIns[x] as { b: number }).b });
    out.push(...pendDel.slice(k), ...pendIns.slice(k));
    pendDel.length = 0;
    pendIns.length = 0;
  };
  while (i < n && j < m) {
    const s = sim[i]![j]!;
    const here = best[i * w + j]!;
    if (s >= PAIR_AT && Math.abs(here - (s + best[(i + 1) * w + j + 1]!)) < 1e-9) {
      flush();
      out.push({ op: "pair", a: i++, b: j++ });
    } else if (Math.abs(here - best[(i + 1) * w + j]!) < 1e-9) pendDel.push({ op: "del", a: i++ });
    else pendIns.push({ op: "ins", b: j++ });
  }
  while (i < n) pendDel.push({ op: "del", a: i++ });
  while (j < m) pendIns.push({ op: "ins", b: j++ });
  flush();
  return out;
}

// ---- tokens ----

const HAN = /\p{Script=Han}/u;
const segLocale = (s: string) => (HAN.test(s) ? "zh" : "en");

/** Sentences, each followed by its trailing white space as a token of its own. */
export function sentences(s: string): string[] {
  if (!s) return [];
  const seg = new Intl.Segmenter(segLocale(s), { granularity: "sentence" });
  const out: string[] = [];
  for (const x of seg.segment(s)) {
    const m = /^([\s\S]*?)(\s*)$/.exec(x.segment)!;
    if (m[1]) out.push(m[1]);
    if (m[2]) out.push(m[2]);
  }
  return out;
}

/** Words and the space and punctuation between them; Han text one character a token. */
export function words(s: string): string[] {
  if (!s) return [];
  const seg = new Intl.Segmenter(segLocale(s), { granularity: "word" });
  const out: string[] = [];
  for (const x of seg.segment(s)) {
    if (HAN.test(x.segment)) for (const ch of x.segment) out.push(ch);
    else out.push(x.segment);
  }
  return out;
}

// ---- building the changes ----

/** `brk`: a boundary between two sentence pairs; changes on either side of it stay apart. */
type Piece = { kind: "same"; text: string } | { kind: "chg"; before: string; after: string } | { kind: "brk" };

/** Adjacent pieces of the same kind as one. */
function compact(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    if (p.kind === "brk") {
      if (out.length && out[out.length - 1]!.kind !== "brk") out.push(p);
      continue;
    }
    if (p.kind === "same" && !p.text) continue;
    if (p.kind === "chg" && !p.before && !p.after) continue;
    const last = out[out.length - 1];
    if (last && last.kind === "same" && p.kind === "same") last.text += p.text;
    else if (last && last.kind === "chg" && p.kind === "chg") {
      last.before += p.before;
      last.after += p.after;
    } else out.push({ ...p });
  }
  return out;
}

/** Shared text too small to stand between two changes: spaces, punctuation, one short Latin word, one or two Han characters. */
function glue(text: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(text)) return true;
  // One short Latin word ("and", "the", "of") between two changes.
  if (/^[\s\p{P}]*[A-Za-z]{1,3}[\s\p{P}]*$/u.test(text)) return true;
  const han = Array.from(text).filter((c) => HAN.test(c)).length;
  const other = text.replace(/\p{Script=Han}/gu, "");
  return han > 0 && han <= 2 && !/[\p{L}\p{N}]/u.test(other);
}

/** Merge change, small shared text, change into one change. */
function mergeNear(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (let k = 0; k < pieces.length; k++) {
    const p = pieces[k]!;
    const prev = out[out.length - 1];
    const next = pieces[k + 1];
    if (p.kind === "same" && prev?.kind === "chg" && next?.kind === "chg" && glue(p.text)) {
      prev.before += p.text + next.before;
      prev.after += p.text + next.after;
      k++;
      continue;
    }
    if (p.kind === "chg" && prev?.kind === "chg") {
      prev.before += p.before;
      prev.after += p.after;
      continue;
    }
    out.push({ ...p });
  }
  return out;
}

/** A change's leading and trailing text both sides share moves out into the shared text. */
function trimShared(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    if (p.kind !== "chg" || !p.before || !p.after) {
      out.push(p);
      continue;
    }
    const b = Array.from(p.before);
    const a = Array.from(p.after);
    let s = 0;
    while (s < b.length && s < a.length && b[s] === a[s] && /\s/.test(b[s]!)) s++;
    let e = 0;
    while (e < b.length - s && e < a.length - s && b[b.length - 1 - e] === a[a.length - 1 - e] && /\s/.test(b[b.length - 1 - e]!)) e++;
    if (s) out.push({ kind: "same", text: b.slice(0, s).join("") });
    out.push({ kind: "chg", before: b.slice(s, b.length - e).join(""), after: a.slice(s, a.length - e).join("") });
    if (e) out.push({ kind: "same", text: b.slice(b.length - e).join("") });
  }
  return compact(out);
}

/** Word level: one run of changed sentences. */
function diffWords(before: string, after: string): Piece[] {
  const a = words(before);
  const b = words(after);
  const ops = lcs(a, b);
  if (!ops) return [{ kind: "chg", before, after }];
  const pieces: Piece[] = [];
  let shared = 0;
  for (const o of ops) {
    if (o.op === "eq") {
      pieces.push({ kind: "same", text: a[o.a]! });
      if (/[\p{L}\p{N}]/u.test(a[o.a]!)) shared += a[o.a]!.length;
    } else if (o.op === "del") pieces.push({ kind: "chg", before: a[o.a]!, after: "" });
    else pieces.push({ kind: "chg", before: "", after: b[o.b]! });
  }
  // Mostly rewritten: one change reads better than confetti.
  const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "").length;
  if (shared < 0.35 * Math.max(letters(before), letters(after))) return [{ kind: "chg", before, after }];
  return mergeNear(compact(pieces));
}

/** Sentences with the white space after each, as units. */
function units(s: string): string[] {
  const out: string[] = [];
  for (const tok of sentences(s)) {
    if (!tok.trim() && out.length) out[out.length - 1] += tok;
    else out.push(tok);
  }
  return out;
}

const trailing = (s: string) => /\s*$/.exec(s)![0];

/**
 * Sentence level: units (a sentence and the space after it) aligned by LCS on their text; inside
 * each changed run, sentences paired by similarity and each pair diffed by word.
 */
function diffParagraph(before: string, after: string): Piece[] {
  const a = units(before);
  const b = units(after);
  const ops = lcs(a, b, (x, y) => x.trim() === y.trim()) ?? [...a.map((_, i) => ({ op: "del" as const, a: i })), ...b.map((_, j) => ({ op: "ins" as const, b: j }))];
  const pieces: Piece[] = [];
  let dels: string[] = [];
  let ins: string[] = [];
  const flush = () => {
    if (dels.length && ins.length) pieces.push({ kind: "brk" }, ...diffSentences(dels, ins), { kind: "brk" });
    else if (dels.length || ins.length) pieces.push({ kind: "chg", before: dels.join(""), after: ins.join("") });
    dels = [];
    ins = [];
  };
  for (const o of ops) {
    if (o.op === "eq") {
      flush();
      const x = a[o.a]!;
      const y = b[o.b]!;
      const tx = trailing(x);
      const ty = trailing(y);
      pieces.push({ kind: "same", text: x.slice(0, x.length - tx.length) });
      // Only the space after it differs (a sentence now last, or one added after it): that space
      // belongs to the neighbouring change, so rejecting it gives the original spacing back.
      pieces.push(tx === ty ? { kind: "same", text: tx } : { kind: "chg", before: tx, after: ty });
    } else if (o.op === "del") dels.push(a[o.a]!);
    else ins.push(b[o.b]!);
  }
  flush();
  // A change of white space alone, with no change beside it, is not worth a decision.
  const merged = trimShared(mergeNear(compact(pieces)));
  const tidy = merged.map((p): Piece => (p.kind === "chg" && !p.before.trim() && !p.after.trim() ? { kind: "same", text: p.after } : p));
  // The boundaries go; shared text joins up, changes from different sentences stay apart.
  const out: Piece[] = [];
  for (const p of tidy) {
    if (p.kind === "brk") continue;
    const last = out[out.length - 1];
    if (p.kind === "same" && last?.kind === "same") last.text += p.text;
    else if (p.kind === "same" && !p.text) continue;
    else out.push({ ...p });
  }
  return out;
}

/**
 * A run of changed sentences: paired by similarity (order kept), each pair diffed by word, so every
 * rewritten sentence is a decision of its own. Sentences with no counterpart that sit together are
 * one change: pairing unrelated sentences would let a decision drop or repeat content.
 */
function diffSentences(a: string[], b: string[]): Piece[] {
  if (a.length === 1 && b.length === 1) return diffWords(a[0]!, b[0]!);
  const out: Piece[] = [];
  let dels = "";
  let ins = "";
  const flush = () => {
    if (dels || ins) {
      if (out.length) out.push({ kind: "brk" });
      out.push({ kind: "chg", before: dels, after: ins });
    }
    dels = "";
    ins = "";
  };
  for (const g of pairGap(a, b, false)) {
    if (g.op === "pair") {
      flush();
      if (out.length) out.push({ kind: "brk" });
      out.push(...trimShared(diffWords(a[g.a]!, b[g.b]!)));
    } else if (g.op === "del") dels += a[g.a]!;
    else ins += b[g.b]!;
  }
  flush();
  return out;
}

/** cyrb53: a 53-bit string hash, the same on every machine. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function diffTexts(original: string, edited: string): Diff {
  const a = paragraphs(original);
  const b = paragraphs(edited);
  const top = lcs(a, b) ?? [...a.map((_, i) => ({ op: "del" as const, a: i })), ...b.map((_, j) => ({ op: "ins" as const, b: j }))];
  // Paragraph ops with the gaps paired.
  const ops: GapOp[] = [];
  let gapA: number[] = [];
  let gapB: number[] = [];
  const flush = () => {
    for (const g of pairGap(gapA.map((i) => a[i]!), gapB.map((j) => b[j]!))) {
      if (g.op === "pair") ops.push({ op: "pair", a: gapA[g.a]!, b: gapB[g.b]! });
      else if (g.op === "del") ops.push({ op: "del", a: gapA[g.a]! });
      else ops.push({ op: "ins", b: gapB[g.b]! });
    }
    gapA = [];
    gapB = [];
  };
  for (const o of top) {
    if (o.op === "eq") {
      flush();
      ops.push({ op: "pair", a: o.a, b: o.b });
    } else if (o.op === "del") gapA.push(o.a);
    else gapB.push(o.b);
  }
  flush();

  const blocks: Segment[][] = [];
  const changes: Change[] = [];
  const seen = new Map<string, number>();
  const add = (paragraph: number, before: string, after: string): Segment => {
    const key = `${before}\u0000${after}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const id = hash(`${key}\u0000${n}`);
    changes.push({ id, before, after, paragraph });
    return { kind: "change", id };
  };
  for (const o of ops) {
    const p = blocks.length;
    if (o.op === "del") blocks.push([add(p, a[o.a]!, "")]);
    else if (o.op === "ins") blocks.push([add(p, "", b[o.b]!)]);
    else if (a[o.a] === b[o.b]) blocks.push([{ kind: "same", text: a[o.a]! }]);
    else blocks.push(diffParagraph(a[o.a]!, b[o.b]!).flatMap((x): Segment[] => (x.kind === "same" ? [x] : x.kind === "chg" ? [add(p, x.before, x.after)] : [])));
  }
  return { blocks, changes, v: DIFF_VERSION };
}
