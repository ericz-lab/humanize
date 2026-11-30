/**
 * What the server says to the editor agent. The form answers everything the skills would ask (what
 * the text is, how far to go, a sample of the person's voice), so the agent starts at once. The
 * standing rules live in agents/editor.md; each message repeats the item directory, because it is
 * the only place the agent may write, and the language, because it picks the skill.
 */
import type { Item } from "./store.ts";

export const SKILL = {
  en: "humanizer (skills/humanizer/SKILL.md)",
  zh: "humanizer-zh (skills/humanizer-zh/SKILL.md)",
} as const;

const KIND = {
  article: "an article or blog post",
  email: "an email",
  social: "a social media post",
  document: "a document (report, notes, documentation)",
  other: "not stated; judge the kind of text from the text itself",
} as const;

export const STRENGTH = {
  light:
    "light. Fix only clear tells: the skill's strongest patterns (section A and chatbot leftovers) and anything that plainly reads as machine-written. Leave every sentence that already reads well exactly as it is, and keep the paragraphs and their order.",
  standard:
    "standard. Follow the skill's process as written. Keep the paragraphs and their order unless a paragraph exists only to restate another.",
  thorough:
    "thorough. Follow the skill's full process and rewrite freely where it helps: reorder or merge sentences, merge or split paragraphs. Still keep every fact, name, number, claim and its certainty.",
} as const;

const langLine = (item: Item) =>
  item.lang === "zh"
    ? `Language: mainly Chinese, so use the ${SKILL.zh} skill. Write the edit in Chinese.`
    : `Language: English (not mainly Chinese), so use the ${SKILL.en} skill. Write the edit in the text's own language.`;

const resultSpec = (dir: string) => [
  `Write your edit to ${dir}/result.json, a JSON object with exactly these keys:`,
  '{ "language": "zh" or "en", "edited": "<the whole edited text>", "patterns": [ { "name": "<the pattern\'s name as the skill writes it>", "count": <how many times in the original>, "example": "<a short quote from the original>" } ], "notes": "<two or three sentences: what you changed, and what you left alone on purpose>" }',
  "- `edited` is the complete text, not a fragment or a list of changes. Separate paragraphs with one blank line; keep a paragraph where the original has it unless the strength allows otherwise. Plain text as the person wrote it: keep their Markdown if they used it, add none.",
  "- `patterns` lists the patterns you found in the original, strongest first; an empty list if there were none. Use the skill's own names (the heading text, without the number).",
  "- If the text has no tells, `edited` is the original unchanged and `notes` says so.",
  "- Write valid JSON (escape quotes and line breaks inside strings). Write the file in one go with your Write tool; do not write anything else anywhere.",
];

export function firstMessage(item: Item, dir: string): string {
  return [
    "[Humanize] Edit a piece of writing so it no longer reads as machine-written. The person filled in the app's form, which answers the skill's questions: do not ask anything, start now.",
    "",
    `Item directory (absolute; write only here): ${dir}`,
    `The text: ${dir}/original.txt. Read it whole. Do not change it.`,
    "",
    langLine(item),
    `What the text is: ${KIND[item.kind]}.`,
    `How strongly to edit: ${STRENGTH[item.strength]}`,
    item.hasSample
      ? `A sample of the person's own writing: ${dir}/sample.txt. Read it first and match its voice as the skill says (sentence length, word choice, punctuation, openings). Take no facts, experiences or opinions from it into the edit.`
      : "No sample of the person's writing: keep the register of the text itself.",
    "",
    "The skill's \"What to return\" section does not apply here: no first draft, no list in your reply. The only output is result.json, below.",
    "",
    ...resultSpec(dir),
    "",
    "Then end the turn with the same two or three sentences as `notes`, in the language of the text. Nothing else.",
  ].join("\n");
}

const request = (text: string) => ["The person's message:", "<<<", text.trim(), ">>>"];

/** A follow-up from the composer, into the same session. */
export function followUpMessage(item: Item, dir: string, text: string): string {
  return [
    `[Humanize] A follow-up on the edit in ${dir} (write only in that directory).`,
    `Read ${dir}/original.txt and your current ${dir}/result.json first. Then write a new ${dir}/result.json with the same keys, edited again from original.txt as the person asks below. \`edited\` is always the whole text. Where they ask to keep something as it was, copy the original's wording there exactly, character for character.`,
    "",
    ...request(text),
    "",
    `Keep everything else as in your current edit, with the ${item.lang === "zh" ? SKILL.zh : SKILL.en} skill's rules (no new facts, same meaning and certainty). Then end the turn with two or three sentences on what changed, in the language of the person's message. Nothing else.`,
  ].join("\n");
}

/** A follow-up with no session to continue (the first turn failed before it began): the form again. */
export function freshMessage(item: Item, dir: string, text: string): string {
  return `${firstMessage(item, dir)}\n\nThe person also wrote, after the form:\n<<<\n${text.trim()}\n>>>`;
}
