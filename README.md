# Humanize（去 AI 味）

Paste a piece of writing and get an edit that removes machine-written patterns, with every change shown for you to accept or reject.

粘贴一段文字，得到一份去掉机器写作痕迹的修改稿，每处改动都标出来，由你逐条接受或拒绝。

An app for [ai-space](https://github.com/ericz-lab/ai-space): an open-source agent skill with a page, so the work happens in a window instead of a terminal.

## Skill source

This app is built on work by other people. The skill is theirs; this repository adds the page and the server around it.

| Skill | Author | Licence | Commit used | Where it is here | Changes |
| --- | --- | --- | --- | --- | --- |
| [humanizer](https://github.com/blader/humanizer) | blader | MIT | `a32f244` | skills/humanizer/ | unchanged copy; used for English text |
| [Humanizer-zh](https://github.com/op7418/Humanizer-zh) | op7418 | MIT | `f4518a8` | skills/humanizer-zh/ | unchanged copy; used for Chinese text |

The upstream licence file is kept with each copy. Every AI capability (the agent, text, pictures, speech) goes through the Space's own interfaces; the app holds no model key.

## Install

```sh
space app install humanize
```

or from the app catalog in the Space's panel.

## What it needs

An agent runtime on the Space (Claude Code or Codex). The app edits writing; it does not claim to defeat AI detectors.

## Develop

`AGENTS.md` describes the files, the data layout and the checks. `bun test` runs the tests.

## Licence

MIT. See `LICENSE`.
