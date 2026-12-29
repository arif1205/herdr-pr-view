// node --test mods/pr-view/diff.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { baseRemote, changedFiles, runsPrograms } from "./diff.js";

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

test("runsPrograms distrusts only the repository's own config", () => {
  for (const key of ["core.sshcommand", "credential.helper", "credential.https://github.com.helper", "remote.origin.uploadpack", "protocol.ext.allow"]) {
    assert.equal(runsPrograms(`local\0${key}\nx\0`), true, key);
    assert.equal(runsPrograms(`global\0${key}\nx\0`), false, key);
  }
  assert.equal(runsPrograms("worktree\0core.sshcommand\nx\0"), true);
  assert.equal(runsPrograms("local\0remote.origin.url\ngit@github.com:a/b.git\0local\0core.hookspath\n.husky\0"), false);
});
