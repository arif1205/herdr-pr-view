// git would read a remote name with a leading dash as an option.
const NAME = /^\w[\w./-]*$/;

// The remote holding a PR's base repo: its base can be upstream, not origin.
export function baseRemote(remotes, prUrl) {
  const repo = /^https?:\/\/([^/]+\/[^/]+\/[^/]+)\/pull\/\d+/.exec(prUrl)?.[1].toLowerCase();
  if (!repo) return null;
  for (const line of remotes.split("\n")) {
    const [, name, url] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? [];
    if (!name || !NAME.test(name)) continue;
    const path = url.toLowerCase().replace(/^[a-z+]+:\/\//, "").replace(/^[^@/]*@/, "")
      .replace(/^([^/:]+):(?:\d+\/)?/, "$1/").replace(/\/$/, "").replace(/\.git$/, "");
    if (path === repo) return name;
  }
  return null;
}

// Joins `git diff --name-status -z` with `git diff --numstat -z` (both --no-renames).
export function changedFiles(nameStatus, numstat) {
  const stats = new Map();
  for (const entry of numstat.split("\0")) {
    const [a, d, ...parts] = entry.split("\t");
    if (parts.length) stats.set(parts.join("\t"), { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" });
  }
  const fields = nameStatus.split("\0"), files = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    files.push({ status: fields[i], path: fields[i + 1], ...(stats.get(fields[i + 1]) ?? { add: 0, del: 0, binary: false }) });
  }
  return files;
}

// The panel runs git without a click, so a planted .git/config must not choose what runs or where a login goes.
// Only these repository settings are known to be harmless to a fetch; anything else counts as unsafe.
const SAFE = new RegExp("^(" + [
  "core\\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|excludesfile|worktree|hookspath|sparsecheckout|sparsecheckoutcone|untrackedcache|fsmonitor|longpaths)",
  "extensions\\.(objectformat|refstorage|worktreeconfig|partialclone|relativeworktrees)",
  "remote\\..*\\.(url|pushurl|fetch|push|tagopt|prune|mirror|promisor|partialclonefilter|gh-resolved|glab-resolved-head)",
  "(branch|user|author|committer|pull|push|merge|rebase|rerere|commit|init|advice|color|column|gui|gc|maintenance|lfs)\\..*",
  "submodule\\..*\\.(url|active|ignore|branch)",
  "include\\.path", "includeif\\..*\\.path", // what they pull in is listed too
].join("|") + ")$", "is");

// Takes `git config --list --show-scope -z`; the person's own global settings are trusted.
// `lazy`: a partial clone, where even a diff can fetch.
export function repoConfig(config) {
  const fields = config.split("\0"), found = { safe: true, lazy: false };
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] !== "local" && fields[i] !== "worktree") continue;
    const [key, value = ""] = fields[i + 1].split(/\n(.*)/s);
    // A partial clone's own fetches use these names, whichever remote the PR is on.
    const remote = /^remote\.(.*)\.[^.]*$/is.exec(key)?.[1] ?? (/^extensions\.partialclone$/i.test(key) ? value : null);
    if (!SAFE.test(key) || (remote !== null && !NAME.test(remote))) found.safe = false;
    if (/^(remote\..*\.(promisor|partialclonefilter)|extensions\.partialclone)$/is.test(key)) found.lazy = true;
  }
  return found;
}

// gh's statusCheckRollup mixes check runs (status, conclusion) and commit statuses (state). Failures come first.
export function checkList(rollup) {
  const order = ["failed", "running", "passed", "skipped"];
  return rollup.map(c => {
    const word = c.__typename === "StatusContext" ? c.state : c.status === "COMPLETED" ? c.conclusion : "PENDING";
    const state = word === "SUCCESS" ? "passed" : word === "PENDING" || word === "EXPECTED" ? "running" : word === "SKIPPED" || word === "NEUTRAL" ? "skipped" : "failed";
    return { name: [c.workflowName, c.name ?? c.context].filter(Boolean).join(" / "), state, url: c.detailsUrl ?? c.targetUrl ?? "" };
  }).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}
