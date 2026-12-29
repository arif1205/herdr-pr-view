// node --test mods/pr-view/diff.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { baseRemote, changedFiles, checkList, repoConfig } from "./diff.js";

test("baseRemote finds the PR's base repo in any URL form", () => {
  const pr = "https://github.com/Acme/app/pull/7";
  for (const url of ["git@github.com:acme/app.git", "https://github.com/Acme/app", "https://tok@github.com/acme/app.git", "ssh://git@github.com:22/acme/app.git"]) {
    assert.equal(baseRemote(`origin\tgit@github.com:me/app.git (fetch)\nupstream\t${url} (fetch)\n`, pr), "upstream", url);
  }
  assert.equal(baseRemote("origin\tgit@github.com:me/app.git (fetch)\n", pr), null);
  assert.equal(baseRemote("origin\tgit@github.com:acme/app-two.git (fetch)\n", pr), null);
});

test("changedFiles joins status and counts", () => {
  assert.deepEqual(changedFiles("M\0a b.js\0A\0logo.png\0D\0old\0", "3\t1\ta b.js\0-\t-\tlogo.png\0" + "0\t9\told\0"), [
    { status: "M", path: "a b.js", add: 3, del: 1, binary: false },
    { status: "A", path: "logo.png", add: 0, del: 0, binary: true },
    { status: "D", path: "old", add: 0, del: 9, binary: false },
  ]);
  assert.deepEqual(changedFiles("", ""), []);
});

test("baseRemote skips a remote name git would read as an option", () => {
  assert.equal(baseRemote("--upload-pack=evil\tgit@github.com:acme/app.git (fetch)\n", "https://github.com/acme/app/pull/7"), null);
});

test("repoConfig trusts only known repository settings", () => {
  const safe = (scope, key) => repoConfig(`${scope}\0${key}\nx\0`).safe;
  for (const key of ["core.sshcommand", "core.askpass", "credential.helper", "credential.https://github.com.helper", "remote.origin.uploadpack", "remote.origin.proxy",
    "protocol.ext.allow", "hook.x.command", "http.proxy", "http.https://github.com.sslverify", "url.x.insteadof", "made.up"]) {
    assert.equal(safe("local", key), false, key);
    assert.equal(safe("worktree", key), false, key);
    assert.equal(safe("global", key), true, key);
  }
  for (const key of ["core.bare", "core.hookspath", "remote.my/fork.url", "branch.fix/a.b.merge", "branch.x.vscode-merge-base", "lfs.repositoryformatversion", "user.email"]) assert.equal(safe("local", key), true, key);
  for (const entry of ["remote.--upload-pack=evil.promisor\ntrue", "extensions.partialclone\n--upload-pack=evil", "extensions.partialclone"]) {
    assert.deepEqual(repoConfig(`local\0${entry}\0`), { safe: false, lazy: true }, entry);
  }
  assert.deepEqual(repoConfig("local\0extensions.partialclone\norigin\0"), { safe: true, lazy: true });
  assert.deepEqual(repoConfig("local\0remote.origin.promisor\ntrue\0"), { safe: true, lazy: true });
});

test("checkList reads both kinds of check, failures first", () => {
  const run = (name, status, conclusion) => ({ __typename: "CheckRun", workflowName: "ci", name, status, conclusion, detailsUrl: "https://x/" + name });
  const list = checkList([run("a", "COMPLETED", "SUCCESS"), run("b", "IN_PROGRESS", ""), run("c", "COMPLETED", "SKIPPED"), run("d", "COMPLETED", "TIMED_OUT"),
    { __typename: "StatusContext", context: "deploy", state: "ERROR", targetUrl: "https://y" }, { __typename: "StatusContext", context: "e", state: "PENDING" }]);
  assert.deepEqual(list.map(c => `${c.state} ${c.name}`), ["failed ci / d", "failed deploy", "running ci / b", "running e", "passed ci / a", "skipped ci / c"]);
  assert.deepEqual(list.map(c => c.url).slice(0, 2), ["https://x/d", "https://y"]);
});
