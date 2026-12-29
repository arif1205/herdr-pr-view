// The remote holding a PR's base repo: its base can be upstream, not origin.
export function baseRemote(remotes, prUrl) {
  const repo = /^https?:\/\/([^/]+\/[^/]+\/[^/]+)\/pull\/\d+/.exec(prUrl)?.[1].toLowerCase();
  if (!repo) return null;
  for (const line of remotes.split("\n")) {
    const [, name, url] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? [];
    if (!name) continue;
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

// The panel fetches without a click, so a planted .git/config must not choose what runs.
// Takes `git config --list --show-scope -z`; the person's own global settings are trusted.
export function runsPrograms(config) {
  const fields = config.split("\0");
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] !== "local" && fields[i] !== "worktree") continue;
    if (/^(core\.(sshcommand|gitproxy|askpass|alternaterefscommand)|credential\.(.*\.)?helper|remote\..*\.(uploadpack|vcs)|protocol\..*)$/is.test(fields[i + 1].split("\n")[0])) return true;
  }
  return false;
}
