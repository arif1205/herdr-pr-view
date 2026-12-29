# PR View

A Herdr window with a third side panel beside Files and Changes: the current branch's open GitHub pull request, as a file list and a diff against the PR's base, with GitHub's "Viewed" ticks.

![PR View](preview.png)

## What you see

- **Tab row** (42 px): the shipped `tabs` row, with a PR View button (14 px pull request icon and label) after Files and Changes.
- **Side panel** (368 px, resizable from 280 to 900): Files, Changes or PR View, hidden until opened.
- **PR View, top to bottom:**
  - Header (42 px): `PR #7`, a `2/8 viewed` badge, `→ base · title`, total added and removed lines.
  - Status row: `Draft` or `Open` (or `Conflicts`), then Ready for review or Make draft, Close, Merge…
  - Description and Checks: one 28 px line each, folded, with a count of failed, running, passed and skipped checks. Opened, each scrolls within 240 px.
  - A warning line, only when there is something to warn about.
  - File rows (28 px): status letter, dimmed folder, name, line counts, a 14 px checkbox. Viewed files are at half opacity.
  - The picked file's diff, with line numbers and tinted added and removed rows.

## How it behaves

- The first file's diff opens by itself. Click a row to show or close its diff.
- Click a checkbox to mark the file viewed on GitHub, again to unmark. It changes at once and reverts with a note if GitHub refuses.
- Ready for review and Make draft act at once. Close and Merge… first ask on a line of their own under the buttons; Merge… offers the methods the repository allows. A closed PR shows Reopen.
- Click the PR number to open the PR in the browser.
- Click Description or Checks to unfold it. Click a check to open its page in the browser. Without any, the line says `none`.
- Switching space shows that folder's last PR at once, with the same file open, then checks it in the background.
- No open PR, no repository, or a failing `gh` shows a line of text instead of the list.
- Agent statuses look as they do in the shipped `tabs`, `spaces` and `agents` mods.

## Built from

- `layouts/pr-view.json`: sidebar, tab row, terminals, side panel, status row. `panel-body` is a stack of `files`, `changes` and `pr-view`.
- `mods/pr-view`: a modified copy of the shipped `changes` mod. `diff.js` holds the parsing, `diff.test.mjs` its test.
- `mods/pr-tabs`: a copy of the shipped `tabs` mod plus the button.
- Shipped mods: `workspace-chrome`, `spaces`, `agents`, `pane`, `files`, `changes`, `workspace-status`.
- From `herdr`: `exec`, `spaces`, `panes`, `focused`, `layout`, `theme`, `settings`, `window`, `props`.
- Programs: `git` and `gh`, on the space's machine.
  - `gh pr view --json` finds the PR, its base and its state.
  - `git fetch` of the base from the remote that matches the PR's repo, then `git merge-base` and `git diff` from there to local `HEAD`.
  - `gh pr ready`, `close`, `reopen` and `merge`, given the PR's URL; `gh repo view --json` for the allowed merge methods.
  - `gh api graphql`: `viewerViewedState`, `markFileAsViewed`, `unmarkFileAsViewed`.

## Watch out

- The panel runs git without a click. Fetch only when every repository-level git setting is on the known-safe list in `diff.js`, or a planted `.git/config` could run a program.
- The base can live on `upstream`, not `origin`: match remotes by the PR's URL.
- `gh pr view` also returns closed and merged PRs: check the state.
- Timers run while the panel is hidden. Do nothing then, or every space keeps calling GitHub.
- `herdr-app check` renders only the empty panel. Check a copy preloaded with files too: a wrong role name (`checkbox` instead of `check_box`) only fails there.
- Fetch and diff again only when HEAD, the base name or the base commit changed.
- A tick made while GitHub is answering must not be overwritten by that answer.
- Merge with `--match-head-commit`, so commits the person hasn't seen can't be merged, and only while local HEAD is the PR's head. Check the base branch again right before. Drop an open question when the PR or the space changes.
- Anyone can write a PR's text: open only `http(s)` links from it, never a file or an app link.
- Some tokens can't read checks, which fails the whole `gh pr view`: ask again without `statusCheckRollup`.
- A finished look redraws, and a redraw may start a look: always set when the next one is due, also outside a repository, or it loops.
- Uncommitted work is not shown; that is what Changes is for.
- Limits: 1,000 files, 1,500 diff lines per file, 30 cached folders (in memory).
- Renames show as a delete and an add. The deleted half has no checkbox, because GitHub lists only the new path.

## Done when

- File count and line totals match the PR's "Files changed" tab on GitHub, for a PR without renames and a branch with nothing unpushed.
- A tick here shows on the web after a reload, and a web tick shows here within about a minute.
- Switching to another space and back shows the PR with no "Loading PR…".
- A branch without an open PR says "No open PR for this branch".
