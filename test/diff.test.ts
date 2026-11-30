import { describe, expect, test } from "bun:test";
import { diffTexts, hash, lcs, paragraphs, sentences, similarity, words } from "../src/diff.ts";
import { counts, finalText, type Decision, type Diff } from "../public/final.ts";

const all = (d: Diff, s: Decision) => Object.fromEntries(d.changes.map((c) => [c.id, s]));
/** Every diff must give back the edit when all is accepted and the original when all is rejected. */
function roundTrip(original: string, edited: string): Diff {
  const d = diffTexts(original, edited);
  expect(finalText(d, {})).toBe(paragraphs(edited).join("\n\n"));
  expect(finalText(d, all(d, "accepted"))).toBe(paragraphs(edited).join("\n\n"));
  expect(finalText(d, all(d, "rejected"))).toBe(paragraphs(original).join("\n\n"));
  // Blocks only point at changes that exist, and each change is used once.
  const used = d.blocks.flat().filter((s) => s.kind === "change").map((s) => (s as { id: string }).id);
  expect(new Set(used).size).toBe(used.length);
  expect(used.sort()).toEqual(d.changes.map((c) => c.id).sort());
  return d;
}

describe("lcs", () => {
  test("operations in order, deletions before insertions in a gap", () => {
    const ops = lcs("abcd".split(""), "axcy".split(""))!;
    expect(ops).toEqual([
      { op: "eq", a: 0, b: 0 },
      { op: "del", a: 1 },
      { op: "ins", b: 1 },
      { op: "eq", a: 2, b: 2 },
      { op: "del", a: 3 },
      { op: "ins", b: 3 },
    ]);
  });
  test("empty sides and too large a table", () => {
    expect(lcs([], ["a"])).toEqual([{ op: "ins", b: 0 }]);
    expect(lcs(["a"], [])).toEqual([{ op: "del", a: 0 }]);
    expect(lcs(["a", "b"], ["c", "d"], undefined, 3)).toBeNull();
  });
});

describe("tokens", () => {
  test("sentences keep their trailing space as a token", () => {
    expect(sentences("One. Two three. Four")).toEqual(["One.", " ", "Two three.", " ", "Four"]);
    expect(sentences("第一句。第二句！").join("")).toBe("第一句。第二句！");
  });
  test("words; Han text one character a token", () => {
    expect(words("Hello, world")).toEqual(["Hello", ",", " ", "world"]);
    expect(words("我们测试")).toEqual(["我", "们", "测", "试"]);
  });
  test("paragraphs split at blank lines, CRLF and trailing spaces normalised", () => {
    expect(paragraphs("a\r\nb  \r\n\r\n\r\nc\n \nd\n")).toEqual(["a\nb", "c", "d"]);
    expect(paragraphs("  \n ")).toEqual([]);
  });
  test("similarity", () => {
    expect(similarity("the same text", "the same text")).toBe(1);
    expect(similarity("abc def", "xyz uvw")).toBeLessThan(0.1);
    expect(similarity("团队周三开放了导出", "团队在周三开放了文件导出")).toBeGreaterThan(0.5);
  });
});

describe("diffTexts", () => {
  test("unchanged text has no changes", () => {
    const t = "First paragraph here.\n\nSecond one, unchanged.";
    const d = roundTrip(t, t);
    expect(d.changes).toEqual([]);
    expect(d.blocks).toEqual([[{ kind: "same", text: "First paragraph here." }], [{ kind: "same", text: "Second one, unchanged." }]]);
    expect(counts(d, {})).toEqual({ changes: 0, accepted: 0, rejected: 0 });
  });

  test("a word replaced inside a sentence is one small change", () => {
    const d = roundTrip("The report is a crucial step for the team.", "The report is an important step for the team.");
    expect(d.changes.map((c) => [c.before, c.after])).toEqual([["a crucial", "an important"]]);
  });

  test("an unchanged sentence stays shared, a changed one is diffed by word", () => {
    const o = "Caching cuts repeat work. Additionally, it plays a pivotal role in speed. Retries hide outages.";
    const e = "Caching cuts repeat work. It also makes pages faster. Retries hide outages.";
    const d = roundTrip(o, e);
    const shared = d.blocks[0]!.filter((s) => s.kind === "same").map((s) => (s as { text: string }).text).join("");
    expect(shared).toContain("Caching cuts repeat work.");
    expect(shared).toContain("Retries hide outages.");
    expect(d.changes.every((c) => c.paragraph === 0)).toBe(true);
  });

  test("a deleted paragraph is one change with no after", () => {
    const o = "Intro stays.\n\nIn conclusion, the future looks bright.\n\nLast stays.";
    const e = "Intro stays.\n\nLast stays.";
    const d = roundTrip(o, e);
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0]).toMatchObject({ before: "In conclusion, the future looks bright.", after: "", paragraph: 1 });
    // Rejecting it brings the paragraph back in its place.
    expect(finalText(d, { [d.changes[0]!.id]: "rejected" })).toBe(o);
  });

  test("an added paragraph is one change with no before", () => {
    const o = "One.\n\nThree.";
    const e = "One.\n\nTwo is new here.\n\nThree.";
    const d = roundTrip(o, e);
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0]).toMatchObject({ before: "", after: "Two is new here.", paragraph: 1 });
    expect(finalText(d, { [d.changes[0]!.id]: "rejected" })).toBe(o);
  });

  test("an edited paragraph next to a deleted one is paired with its own original", () => {
    const o = "Teams that communicate well are more productive, and they share ideas.\n\nThis is a testament to the power of words.\n\nEnd.";
    const e = "Teams that talk well get more done, and they share ideas.\n\nEnd.";
    const d = roundTrip(o, e);
    const del = d.changes.find((c) => c.before.startsWith("This is a testament"));
    expect(del?.after).toBe("");
    // The first paragraph was diffed inside, not replaced whole.
    expect(d.blocks[0]!.some((s) => s.kind === "same" && s.text.includes("share ideas"))).toBe(true);
  });

  test("Chinese: edits are runs of characters, small gaps merged", () => {
    const o = "在当今快速发展的时代背景下，人工智能技术正在深刻地改变着我们的生活。我们正在对系统进行全面测试。";
    const e = "人工智能正在改变我们的生活。我们正在全面测试系统。";
    const d = roundTrip(o, e);
    expect(d.changes[0]).toMatchObject({ before: "在当今快速发展的时代背景下，", after: "" });
    expect(d.changes.length).toBeLessThanOrEqual(5);
    for (const c of d.changes) expect(c.paragraph).toBe(0);
  });

  test("Chinese with a deleted closing paragraph and an unchanged one", () => {
    const o = "这次更新新增导出、搜索和批量重命名。\n\n离线编辑计划在下一版推出。\n\n总而言之，让我们拭目以待。";
    const e = "这次更新新增导出、搜索和批量重命名。\n\n离线编辑计划在下一版推出，目前尚未完成测试。";
    const d = roundTrip(o, e);
    expect(d.blocks[0]).toEqual([{ kind: "same", text: "这次更新新增导出、搜索和批量重命名。" }]);
    expect(d.changes.find((c) => c.before === "总而言之，让我们拭目以待。")?.after).toBe("");
  });

  test("a sentence dropped at the end of a paragraph keeps its space with it", () => {
    const d = roundTrip("Keep this. Drop this one.", "Keep this.");
    expect(d.changes.map((c) => [c.before, c.after])).toEqual([[" Drop this one.", ""]]);
  });

  test("mostly rewritten text is one change, not confetti", () => {
    const d = roundTrip("It is not just a tool, it is a revolution in how we work.", "We use it every day for invoices.");
    expect(d.changes).toHaveLength(1);
  });

  test("ids are stable across diffs and count repeats of the same pair", () => {
    const o = "A very good plan. A very good team.";
    const e = "A good plan. A good team.";
    const d1 = diffTexts(o, e);
    const d2 = diffTexts(o, e);
    expect(d1.changes.map((c) => c.id)).toEqual(d2.changes.map((c) => c.id));
    expect(d1.changes).toHaveLength(2);
    expect(d1.changes[0]!.id).not.toBe(d1.changes[1]!.id);
    // A new edit that keeps the first change and drops the second keeps the first change's id.
    const d3 = diffTexts(o, "A good plan. A very good team.");
    expect(d3.changes.map((c) => c.id)).toEqual([d1.changes[0]!.id]);
  });

  test("hash is deterministic", () => {
    expect(hash("abc")).toBe(hash("abc"));
    expect(hash("abc")).not.toBe(hash("abd"));
  });

  test("a long text diffs quickly", () => {
    const para = (i: number) => `Paragraph ${i} plays a pivotal role in the evolving landscape, and it is a testament to the team's commitment.`;
    const o = Array.from({ length: 120 }, (_, i) => para(i)).join("\n\n");
    const e = Array.from({ length: 120 }, (_, i) => (i % 3 ? para(i) : `Paragraph ${i} matters to the team.`)).join("\n\n");
    const t0 = performance.now();
    const d = roundTrip(o, e);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(d.changes.length).toBe(40);
  });
});

describe("finalText", () => {
  test("no stray space where a rejected sentence meets an accepted deletion", () => {
    const d = diffTexts("First one here. Second one goes.\n\nNext.", "Merged first and second.\n\nNext.");
    const first = d.changes[0]!;
    const out = finalText(d, { [first.id]: "rejected" });
    expect(out.split("\n\n")[0]!.endsWith(" ")).toBe(false);
    expect(out.startsWith("First one here.")).toBe(true);
  });
});
