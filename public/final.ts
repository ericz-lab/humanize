/**
 * The text that results from the person's decisions, shared by the page (live, as they click) and
 * the server (copy, download, the API). A change is rejected only when the person rejected it:
 * undecided changes count as accepted, since the edit is the proposal.
 */
export type Decision = "accepted" | "rejected";
export type Change = { id: string; before: string; after: string; paragraph: number };
export type Segment = { kind: "same"; text: string } | { kind: "change"; id: string };
/** `v`: the version of the server's diff algorithm that made it (src/diff.ts DIFF_VERSION). */
export type Diff = { blocks: Segment[][]; changes: Change[]; v?: number };

export function finalText(diff: Diff, decisions: Record<string, Decision | undefined>): string {
  const byId = new Map(diff.changes.map((c) => [c.id, c]));
  const out: string[] = [];
  for (const block of diff.blocks) {
    let s = "";
    for (const seg of block) {
      if (seg.kind === "same") s += seg.text;
      else {
        const c = byId.get(seg.id);
        if (c) s += decisions[c.id] === "rejected" ? c.before : c.after;
      }
    }
    // Paragraphs are stored without space at their start or line ends (src/diff.ts normalise), so a
    // space left over where an accepted and a rejected change meet is trimmed.
    s = s.replace(/^\s+/, "").replace(/[ \t]+$/gm, "");
    // A deleted paragraph that stays deleted, or an added one that was rejected, leaves no gap.
    if (s.trim()) out.push(s);
  }
  return out.join("\n\n");
}

export type Counts = { changes: number; accepted: number; rejected: number };
export function counts(diff: Diff, decisions: Record<string, Decision | undefined>): Counts {
  let accepted = 0;
  let rejected = 0;
  for (const c of diff.changes) {
    if (decisions[c.id] === "accepted") accepted++;
    else if (decisions[c.id] === "rejected") rejected++;
  }
  return { changes: diff.changes.length, accepted, rejected };
}
