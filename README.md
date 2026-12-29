# PR View for Herdr

![PR View](preview.png)

A **PR View** button beside Files and Changes in the [Herdr desktop app](https://github.com/herdrdev/herdr-app). It shows what the current branch's open pull request changes, compared with the PR's base branch. Changes goes empty once you commit; PR View doesn't.

- Changed files with line counts, and the diff of the file you pick.
- GitHub's own "Viewed" checkbox per file, synced both ways with the web.
- Click the PR number to open it on GitHub.
- The PR's description and CI checks, folded until you open them.
- Buttons to mark the PR ready or draft, close, reopen and merge it. Close and merge ask first.
- Each space's PR is cached, so switching back is instant.

## Needs

`git`, and the [GitHub CLI](https://cli.github.com) logged in (`gh auth login`), on the machine the space runs on.

## Install

```sh
git clone https://github.com/arif1205/herdr-pr-view.git
cd herdr-pr-view
cp -Rn mods/pr-view mods/pr-tabs ~/.config/herdr-app/mods/
cp -n layouts/pr-view.json ~/.config/herdr-app/layouts/
herdr-app do layout.switch '{"name":"pr-view"}'
```

`ctrl-shift-l` switches back to your own layout.

To use it in a layout you already have, one with a `panel-body` stack and the `tabs` mod: change that mod to `pr-tabs`, and add this to the children of `panel-body`:

```json
{ "id": "pr-view", "type": "block", "content": { "mod": "pr-view" } }
```

## What it runs

- `gh pr view` and `gh api graphql`, about once a minute while the panel is open.
- `git fetch` of the PR's base branch, only when your branch or the base moved. This updates that one remote-tracking branch. It is skipped, with a warning, if the repository's own git config has settings not known to be safe (such as `core.sshCommand` or a proxy).
- The status buttons run `gh pr ready`, `gh pr close`, `gh pr reopen` and `gh pr merge`, only when clicked. They change the real pull request.
- Ticking a file saves "Viewed" to your GitHub account.

Tested on macOS only.

## License

Apache-2.0. `pr-view` and `pr-tabs` are modified copies of the `changes` and `tabs` mods from [herdr-app](https://github.com/herdrdev/herdr-app).
