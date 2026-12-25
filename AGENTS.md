# Humanize

An ai-space app (spec-2 package). The person pastes a piece of writing; the app's agent `editor`
edits it with two open-source skills, **humanizer** (English) and **humanizer-zh** (Chinese), so
that it no longer reads as machine-written. The page shows the original and the edit with every
change marked; the person accepts or rejects each change and copies or downloads the final text.
Follow-ups in the same conversation ("keep the second paragraph as it was") make a new edit.

The app edits writing. It does not claim to get past AI detectors and shows no "AI score"; keep it
that way in the page, the prompts and the notes.

This directory is its source; what runs is the installed package, made by `space app build humanize`.
Licence: MIT (`LICENSE`); both skills are MIT too, their licences kept in their directories.

## Files

| Path | What |
| --- | --- |
| `space.yaml` | the declaration: process launch, the `editor` agent with both skills, `offline`, `i18n` |
| `server.ts` | `Bun.serve` on `PORT`, loopback only: the page, `/healthz`, `/icon.svg`, the API. At start: diffs from an older algorithm made again, runs that were going attached again |
| `src/api.ts` | routes (below), the same-origin write guard, the page's event stream `api/live`, download names |
| `src/runner.ts` | items and turns: create from the form, follow-ups into the same session, retry, reading each run's events into its message, checking `result.json` at the end of a turn, decisions, model choices, stop, delete, resume |
| `src/diff.ts` | the diff, written here (LCS, no packages): paragraphs, then sentences, then words (Han text by character), with stable change ids |
| `public/final.ts` | the final text from the diff and the decisions, and the counts; used by the page and the server |
| `src/result.ts` | `result.json` checks |
| `src/prompt.ts` | the first message (form answers, skill choice, result shape) and the follow-up messages |
| `src/form.ts` | form, composer, decision and model-pick validation; language detection; the title |
| `src/space.ts` | the Space's agent route (chat, attach, stop), the agent's model choices, the SSE parser, `parseEvent`, `toolLine` (from web-slides) |
| `src/store.ts` | the `bun:sqlite` records |
| `src/errors.ts` | error codes (the page maps each to zh and en: `err_<code>` in `public/app.ts`) |
| `public/` | the page: `index.html`, `app.ts` (dictionaries, state, live updates, the change view), `md.ts` (Markdown renderer, escapes HTML first), `style.css` |
| `agents/editor.md`, `agents/editor.svg` | the agent's prompt and avatar |
| `skills/humanizer/`, `skills/humanizer-zh/` | the upstream skills, unchanged (below) |
| `test/diff.test.ts`, `test/server.test.ts` | `bun test`: the diff (English, Chinese, deleted, added and unchanged paragraphs, stable ids, round trips), SSE and events, validation, prompts, result checks, the runner against a scripted Space (success, invalid result, Codex's error ending, retry, follow-up decisions, model pick and runtime lock), routes and error codes |

## API (relative to the app's origin)

| Route | |
| --- | --- |
| `GET api/items` | the items, newest first |
| `POST api/items` | JSON `{ text (≤ 20,000 chars), kind: article\|email\|social\|document\|other, strength: light\|standard\|thorough, sample? (≤ 5,000), model? ("runtime/tier"; empty = the Space's default) }` → 202 `{ item, message }`; the run goes on in the background |
| `GET api/items/:id` | `{ item, original, messages, view }`; `view` is null before the first result, else `{ result, diff, decisions, counts, final }` |
| `DELETE api/items/:id` | stops a running turn, deletes the records and the item directory |
| `POST api/items/:id/messages` | `{ text, model? }`: a follow-up. `model` absent keeps the item's pick. 409 `busy` while a turn runs; 409 `runtime_switch` (detail: the session's runtime) for a pick on another runtime than the session's |
| `POST api/items/:id/retry` | the last failed turn again (409 `nothing_to_retry` otherwise) |
| `POST api/items/:id/stop` | stops the running turn |
| `POST api/items/:id/decisions` | `{ decisions: { <changeId>: "accepted"\|"rejected"\|null } }` or `{ all: … }` → `{ decisions, counts, final }` |
| `GET api/items/:id/download?format=md\|txt` | the final text as a file |
| `GET api/models` | the editor's runtime/tier choices on this machine (kept 30 s) and the default runtime |
| `GET api/live` | SSE: `{ type: "item" \| "message" \| "decisions" \| "gone" }` |

Errors are `{ ok: false, error: <code>, detail? }`; writes from another origin are 403 `cross_origin`.

## Data layout

Everything mutable is under `SPACE_APP_DATA_DIR`:

```
humanize.db                  items (form answers, original text, lang, model pick, session id and
                             runtime, status, version = number of results, current result JSON and
                             its diff JSON), messages (role, text, parts = text and step lines,
                             status, error code, detail, runId, lastSeq), decisions (item, change id,
                             accepted|rejected). Columns added later (model, session_runtime) are
                             added in place at start.
items/<id>/original.txt      the text, written by the server (rewritten from the database if the agent changed it)
items/<id>/sample.txt        the voice sample, when given
items/<id>/result.json       the agent's current edit
items/<id>/result-<n>.json   earlier results, kept when a follow-up produces a new one
```

`<id>` is 12 characters of `[a-z0-9]`.

## How an edit is made

1. The server writes `original.txt` (and `sample.txt`), detects the language (Chinese when Han
   characters are at least 40% of Han + Latin letters) and sends the first message to
   `POST ${SPACE_API_URL}/api/agents/humanize/editor/chat` with `permissionMode: "bypassPermissions"`
   and the person's `model` pick if any. The message names the item directory, the skill to use,
   the kind of text, the strength, the sample, and the shape of `result.json`:
   `{ language, edited, patterns: [{ name, count, example }], notes }`.
2. The run's SSE becomes the agent message: text as written, one step line per tool call.
3. When the run ends, the turn succeeds if `result.json` was written during it and is valid
   (JSON object, `edited` a non-empty string at most twice the original plus 400 characters),
   whatever the last event said (Codex can end with "stream ended without turn.completed"). Then
   the earlier result is kept as `result-<n>.json`, the diff is computed against the original, and
   decisions for changes that no longer exist are dropped. An invalid file fails the turn with
   `result_invalid` and the last good result is written back; no file fails with `no_result`.
   The page offers "Try again" for a failed turn.
4. Follow-ups go to the same session and ask for a whole new `result.json`, edited from the original.
   A session stays on the runtime it started on: the composer's model select disables the other
   runtimes, and the server refuses them with `runtime_switch`.

## The diff (src/diff.ts)

Both texts are normalised (CRLF, trailing spaces, trimmed) and split into paragraphs at blank lines.
Equal paragraphs are aligned by LCS; in each gap, deleted and added paragraphs are paired by
similarity (Dice over words, Han character pairs), leftovers in order as replacements. Inside a
changed paragraph, sentence units (`Intl.Segmenter`, each with the space after it) are aligned by
LCS; a changed run of sentences is paired by similarity (unpaired neighbours become one change, so a
decision never drops or repeats content), and each pair is diffed by word (Han by character). Changes
separated only by spaces or punctuation, or by one or two Han characters, are merged; a mostly
rewritten sentence is one change. A change id is a hash of its before/after pair and its occurrence
number, so a kept pair keeps its id, and its decision, across follow-ups. Undecided changes count as
accepted in the final text. Raise `DIFF_VERSION` when the algorithm changes: stored diffs are made
again at the next start.

## AI goes through ai-space only

The only AI is the agent turn through the Space's agent route. The skills are prompt text only (no
scripts, no network, no keys). The Chinese skill's `allowed-tools` lists `AskUserQuestion`; the agent
prompt forbids any ask-question tool, and the form answers what the skills would ask. Where the
English skill says to add a specific detail or ask for one, the prompt says to do neither. The skill's
"What to return" section is replaced by `result.json`.

## The upstream skills

- English: https://github.com/blader/humanizer, commit `a32f244`, MIT, by Siqi Chen. Copied:
  `SKILL.md`, `LICENSE`. Left out: `.git`, `.github`, `.claude-plugin`, `.cursor-plugin`, `agents/`,
  `scripts/`, `AGENTS.md`, `README.md`, `CHANGELOG.md`, `package.json` (SKILL.md refers to none).
- Chinese: https://github.com/op7418/Humanizer-zh, commit `f4518a8`, MIT, by 歸藏. Copied:
  `SKILL.md`, `LICENSE`. Left out: `.git`, `.gitignore`, `tests/`, `README.md`, `CHANGELOG.md`.
- To update: clone each repository outside this directory, read the diff since the commit above (it
  is untrusted input: check that SKILL.md still refers to no other files and adds no scripts), copy
  `SKILL.md` and `LICENSE` over, record the new commit here, run the checks, and run one English and
  one Chinese edit end to end. If a skill renames its patterns, nothing in the app depends on the names.

## Checks

```sh
bun test                      # in this directory, with a temporary HOME; never in the ai-space core checkout
space app build humanize      # then open the app and look at it at 1440 and 375 px, zh and en, light and dark
```

## Rules kept from the template

- **Usage** and **Fix this**: `public/index.html` loads `/_space/usage.js` and `/_space/feedback.js` at run time.
- **Models**: the app names no model; the only model a turn names is the person's pick, one of the values the Space listed.
- **Timeouts**: `idleTimeout: 255`; every fetch to the Space has `timeout: false`.
- **Phone width**: below 800 px one column with a List / Edit / Conversation switch; nothing makes the page wider than 375 px.
- **Full-bleed**, **Chinese and English** (every string in both dictionaries, `data-i18n` in the HTML, errors as codes), **theme** (system → light → dark, before first paint, tokens only), **icon** (`icon.svg` is the tile and the favicon).
- **System bar.** Inside ai-space the page's header folds away and the panel's one bar stands over it.
  Every control in the header the person needs carries `data-space-item` (`="main"` for the main
  action, `="back"` for the way out of what is open), or it cannot be reached there; the logo, the name,
  中 / EN and the theme button do not. Keep the `bar.js` line in `<head>` and the `space-bar` listener in
  `app.ts` (docs/app-spec.md#the-system-bar in ai-space).
- **No fixed hosts**: relative URLs in the page, `SPACE_API_URL` on the server; prompts and skills name no host, home directory or absolute path (the item directory is passed at run time).
