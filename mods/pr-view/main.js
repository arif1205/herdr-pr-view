// Shipped `changes` mod, comparing the branch with its open PR's base instead of the working tree.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, layout, theme, settings, window, props } from "herdr";
import { baseRemote, changedFiles, checkList, repoConfig } from "./diff.js";

const HEAD_MS = 5000, PR_MS = 60000, MAX_FILES = 1000, CACHED = 30;
// What a space's folder shows, kept while another one is on screen.
const KEPT = ["context", "root", "on", "head", "from", "sha", "stale", "pr", "sections", "gone", "viewed", "files", "total", "add", "del", "open", "closed", "error", "note", "warning", "rows", "longest", "gutterChars"];

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

const VIEWED = `query($owner:String!,$name:String!,$number:Int!,$endCursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){
  files(first:100,after:$endCursor){nodes{path viewerViewedState} pageInfo{hasNextPage endCursor}}}}}`;
const mark = name => `mutation($id:ID!,$path:String!){${name}(input:{pullRequestId:$id,path:$path}){clientMutationId}}`;
const METHODS = [["mergeCommitAllowed", "--merge", "Merge commit"], ["squashMergeAllowed", "--squash", "Squash"], ["rebaseMergeAllowed", "--rebase", "Rebase"]];
// Anyone can write a PR: its links open web pages, never a local file or app.
const webLink = url => /^https?:\/\//i.test(url);
const find = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, child) => hit ?? find(child, id), null);

// Timers keep running while the panel is closed: don't call GitHub then.
function showing() {
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  return window()?.active !== false && !(panel && (panel.hidden || body?.active !== "pr-view"));
}

export default class PrView extends View {
  init(_props, cx) {
    this.cache = new Map();
    this.reset();
    this.refreshIfDue(cx);
    cx.timer.every(1000, cx => this.refreshIfDue(cx));
  }

  reset() {
    for (const field of KEPT) this[field] = null;
    this.marks = 0; this.asking = null; this.pr = null; this.viewed = null; this.files = []; this.total = 0; this.open = null; this.closed = false;
    this.error = null; this.note = null; this.warning = null; this.loading = false;
    this.setLines([]);
  }

  keep() {
    const context = this.context;
    if (!context) return;
    // Leaving mid-load: what is shown may be behind, so ask again next time.
    if (this.loading || (this.open && !this.rows.length)) context.prAt = 0;
    this.cache.delete(context.key);
    this.cache.set(context.key, Object.fromEntries(KEPT.map(field => [field, this[field]])));
    if (this.cache.size > CACHED) this.cache.delete(this.cache.keys().next().value);
  }

  current(context) { return this.context === context && key() === context.key; }

  refreshIfDue(cx) {
    if (!showing()) return;
    if (this.context?.key !== key()) {
      this.keep();
      this.reset();
      const kept = this.cache.get(key());
      if (kept) Object.assign(this, kept);
      // A new object, so work left over from the last visit can't land. HEAD is checked again at once.
      this.context = { prAt: 0, ...kept?.context, key: key(), headAt: 0 };
    }
    const context = this.context, now = Date.now();
    if (this.loading || now < Math.min(context.prAt, context.headAt)) return;
    this.loading = true;
    cx.spawn(async cx => {
      let changed = true;
      try { changed = await this.refresh(context, cx); }
      catch (e) {
        if (this.current(context)) {
          const message = String(e?.message ?? e);
          // Offline for a moment: keep the diff on screen if it is still this branch's.
          if (this.pr && this.head === context.head) this.warning = `Could not refresh: ${message}`;
          else this.clear(message);
          context.prAt = Date.now() + PR_MS;
        }
      }
      finally {
        if (this.context === context) { this.loading = false; context.headAt = Date.now() + HEAD_MS; }
        if (changed) cx.notify();
      }
    });
  }

  clear(error) {
    this.pr = null; this.sections = null; this.gone = null; this.asking = null; this.viewed = null; this.files = []; this.total = 0; this.open = null; this.warning = null; this.note = null;
    this.setLines([]); this.error = error;
  }

  // Returns whether anything may look different.
  async refresh(context, cx) {
    const { cwd, on } = location();
    // Without a repository there is no HEAD to remember: set the next look here, or every redraw starts one.
    const nothing = error => {
      const same = this.error === error && !this.pr;
      context.prAt = Date.now() + PR_MS; context.head = null;
      this.clear(error);
      return !same;
    };
    if (!cwd) return nothing("No folder");
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
    if (!this.current(context)) return false;
    if (top.code !== 0) return nothing("Not a git repository");
    const root = top.stdout.trim();
    const git = async (args, timeout) => {
      const r = await exec("git", [...READ, ...args], { cwd: root, on, timeout });
      if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed`);
      return r.stdout;
    };
    const head = (await git(["rev-parse", "HEAD", "--abbrev-ref", "HEAD"])).trim();
    if (!this.current(context)) return false;
    if (head === context.head && root === this.root && Date.now() < context.prAt) return false;
    if (this.head && this.head.split("\n")[1] !== head.split("\n")[1]) { this.clear(null); cx.notify(); } // another branch's PR
    context.head = head; context.prAt = Date.now() + PR_MS; this.root = root; this.on = on;

    const fields = "id,number,title,url,state,isDraft,mergeable,baseRefName,baseRefOid,headRefOid,body";
    let view = await exec("gh", ["pr", "view", "--json", `${fields},statusCheckRollup`], { cwd: root, on });
    // Some tokens may read a PR but not its checks.
    if (view.code !== 0 && /not accessible|statusCheckRollup/i.test(view.stderr)) view = await exec("gh", ["pr", "view", "--json", fields], { cwd: root, on });
    if (!this.current(context)) return false;
    const missing = view.code !== 0 && /no (open )?pull requests? found/i.test(view.stderr);
    if (view.code !== 0 && !missing) throw new Error(view.stderr.trim() || "gh pr view failed");
    const pr = missing ? null : JSON.parse(view.stdout);
    if (pr?.state !== "OPEN") {
      this.clear(pr ? `PR #${pr.number} is ${pr.state.toLowerCase()}` : "No open PR for this branch");
      if (pr?.state === "CLOSED") this.gone = pr;
      return true;
    }

    const sha = head.split("\n")[0], last = this.pr;
    let { from, stale } = this, files = null;
    // The diff can only change when the branch or its base moves.
    if (!last || stale || this.head !== head || last.baseRefName !== pr.baseRefName || last.baseRefOid !== pr.baseRefOid) {
      const remote = baseRemote(await git(["remote", "-v"]), pr.url);
      if (!remote) throw new Error(`No git remote points to the base repo of PR #${pr.number}`);
      const base = `refs/remotes/${remote}/${pr.baseRefName}`;
      stale = false;
      const { safe, lazy } = repoConfig(await git(["config", "--list", "--show-scope", "-z"]));
      if (!safe && lazy) throw new Error("This partial clone has git settings PR View does not trust");
      if (!safe) stale = "Base not fetched: this repository has git settings PR View does not trust";
      else try { await git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-maintenance", "--end-of-options", remote, `+refs/heads/${pr.baseRefName}:${base}`], 60000); }
      catch { stale = `Could not fetch ${pr.baseRefName}: comparing with the last fetched copy`; }
      // Same as GitHub's "Files changed": from where the branch left the base.
      from = (await git(["merge-base", base, sha])).trim();
      const range = ["--no-renames", "--no-ext-diff", "--no-textconv", "-z", from, sha, "--"];
      files = changedFiles(await git(["diff", "--name-status", ...range]), await git(["diff", "--numstat", ...range]));
    }
    let warning = stale ? stale : pr.headRefOid !== sha ? "Local commits differ from the pushed PR" : null;
    const marks = this.marks;
    let viewed = null;
    try { viewed = await this.loadViewed(pr, root, on); }
    catch { warning ??= "Could not load viewed files from GitHub"; }
    if (!this.current(context)) return false;

    const moved = this.from !== from || this.sha !== sha;
    // A tick made while GitHub was answering is newer than that answer.
    if (this.pr?.id !== pr.id || (viewed && marks === this.marks && !this.marking)) this.viewed = viewed;
    // A question about an older version of the PR no longer stands.
    if (this.pr?.id !== pr.id || this.pr.headRefOid !== pr.headRefOid || this.pr.isDraft !== pr.isDraft || this.pr.baseRefName !== pr.baseRefName || this.head !== head) this.asking = null;
    this.pr = pr; this.gone = null; this.head = head; this.from = from; this.sha = sha; this.warning = warning; this.error = null;
    this.stale = stale;
    if (files) {
      this.total = files.length; this.files = files.slice(0, MAX_FILES);
      this.add = files.reduce((n, f) => n + f.add, 0); this.del = files.reduce((n, f) => n + f.del, 0);
    }
    if (this.open && !this.files.some(f => f.path === this.open)) { this.open = null; this.setLines([]); }
    if (!this.open && !this.closed && this.files.length) this.open = this.files[0].path;
    if (this.open && (moved || !this.rows.length)) {
      try { await this.load(this.open, context); }
      catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
    }
    return true;
  }

  // GitHub's own per-person state, so ticks match the web. Path -> viewed; deleted halves of renames are absent.
  async loadViewed(pr, root, on) {
    const [, host, owner, name] = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)/.exec(pr.url);
    const r = await exec("gh", ["api", "graphql", "--hostname", host, "--paginate", "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`, "-f", `query=${VIEWED}`,
      "--jq", ".data.repository.pullRequest.files.nodes[]|[.path,.viewerViewedState]|tojson"], { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr);
    return new Map(r.stdout.split("\n").filter(Boolean).map(line => { const [path, state] = JSON.parse(line); return [path, state === "VIEWED"]; }));
  }

  // Changes the PR on GitHub. The URL names it whatever repository or branch is on screen by then.
  act(pr, doing, args, cx) {
    if (this.acting) return;
    const { context, root, on } = this;
    this.acting = { url: pr.url, doing }; this.asking = null; this.note = null;
    cx.spawn(async cx => {
      let failed = null;
      try {
        if (args[0] === "merge") {
          // --match-head-commit covers the commits, but nothing covers a base changed since the question.
          const now = await exec("gh", ["pr", "view", pr.url, "--json", "baseRefName", "--jq", ".baseRefName"], { cwd: root, on });
          if (now.code !== 0) throw new Error(now.stderr.trim() || "could not check the base branch");
          if (now.stdout.trim() !== pr.baseRefName) throw new Error(`the base branch is now ${now.stdout.trim()}, not ${pr.baseRefName}`);
        }
        const r = await exec("gh", ["pr", args[0], pr.url, ...args.slice(1)], { cwd: root, on, timeout: 60000 });
        if (r.code !== 0) failed = r.stderr.trim() || r.stdout.trim() || "gh failed";
      } catch (e) { failed = String(e?.message ?? e); }
      this.acting = null;
      // Ask GitHub what is true now, also after a failure: a timeout may still have gone through.
      context.prAt = 0;
      if (this.context?.key === context.key) {
        this.context.prAt = 0;
        if (failed) this.note = `${doing} failed: ${failed}`;
      }
      this.refreshIfDue(cx);
      cx.notify();
    });
    cx.notify();
  }

  askMerge(cx) {
    const { pr, context, root, on } = this, asking = { what: "merge", methods: null };
    this.asking = asking; this.note = null;
    cx.spawn(async cx => {
      try {
        const r = await exec("gh", ["repo", "view", pr.url.replace(/\/pull\/\d+$/, ""), "--json", METHODS.map(m => m[0]).join(",")], { cwd: root, on });
        if (r.code !== 0) throw new Error(r.stderr.trim());
        const allowed = JSON.parse(r.stdout);
        asking.methods = METHODS.filter(([field]) => allowed[field]);
      } catch (e) {
        if (this.asking === asking) { this.asking = null; if (this.current(context)) this.note = `Could not read the repository's merge methods: ${e?.message ?? e}`; }
      }
      cx.notify();
    });
    cx.notify();
  }

  progress(pr) { return this.acting?.url === pr.url ? `${this.acting.doing}…` : ""; }

  button(id, label, t, action, { solid = false, off = null } = {}) {
    const enabled = !off && !this.acting;
    return div().id(`pr-${id}`).h(24).px(9).flex().flex_none().items_center().rounded(6).text_size(11)
      .role("button").accessibility_label(label)
      .bg(solid && enabled ? t.solid : t.raised).text_color(!enabled ? t.dim : solid ? t.solid_foreground : t.foreground)
      .when(Boolean(off), el => el.tooltip(off))
      .when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.85)).on_click((_e, cx) => action(cx)))
      .child(label);
  }

  statusRow(pr, t) {
    const conflict = pr.mergeable === "CONFLICTING";
    return h_flex().flex_none().px(14).py(7).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_size(11).font_medium().text_color(pr.isDraft ? t.muted : t.ansi2).child(pr.isDraft ? "Draft" : "Open"))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(this.progress(pr) ? t.muted : t.ansi1).child(this.progress(pr) || (conflict ? "Conflicts" : "")))
      .child(pr.isDraft
        ? this.button("ready", "Ready for review", t, cx => this.act(pr, "Marking ready", ["ready"], cx))
        : this.button("draft", "Make draft", t, cx => this.act(pr, "Making draft", ["ready", "--undo"], cx)))
      .child(this.button("close", "Close", t, cx => { this.asking = { what: "close" }; this.note = null; cx.notify(); }))
      .child(this.button("merge", "Merge…", t, cx => this.askMerge(cx), { off: pr.isDraft ? "Drafts can't be merged" : conflict ? "Resolve the conflicts first" : pr.headRefOid !== this.sha ? "Push or pull first: this shows your local commits, not the PR's" : null }));
  }

  // One collapsed line, opened by a click when there is something to show.
  section(id, title, summary, t, content) {
    const open = Boolean(content && this.sections?.[id]);
    return v_flex().flex_none().border_b(1).border_color(t.border)
      .child(h_flex().id(`pr-section-${id}`).h(28).px(14).gap(6).items_center().text_size(11.5)
        .when(Boolean(content), el => el.role("button").accessibility_label(`${title}, ${open ? "hide" : "show"}`).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.sections = { ...this.sections, [id]: !open }; cx.notify(); }))
        .child(div().size(12).flex_none().when(Boolean(content), el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).text_color(t.muted))))
        .child(div().flex_1().child(title)).child(summary))
      .when(open, el => el.child(div().relative().w_full()
        .child(v_flex().id(`pr-section-${id}-body`).w_full().max_h(240).overflow_y_scroll().px(14).pb(10).text_size(12).child(content?.()))
        .child(Scrollbar.vertical(`pr-section-${id}-body`).absolute().inset_0())));
  }

  checks(pr, t) {
    const list = pr.statusCheckRollup ? checkList(pr.statusCheckRollup) : null;
    const color = { failed: t.ansi1, running: t.working, passed: t.ansi2, skipped: t.dim };
    const summary = h_flex().gap(8).text_size(11)
      .when(!list?.length, el => el.child(div().text_color(t.dim).child(list ? "none" : "no access")))
      .children(Object.keys(color).map(state => [state, list?.filter(c => c.state === state).length]).filter(([, n]) => n)
        .map(([state, n]) => div().text_color(color[state]).child(`${n} ${state}`)));
    return this.section("checks", "Checks", summary, t, list?.length ? () => v_flex().w_full().children(list.map((c, i) => {
      const link = webLink(c.url);
      return h_flex().id(`pr-check-${i}`).h(24).flex_none().gap(8).items_center().rounded(5)
        .when(link, el => el.role("link").accessibility_label(`${c.name}, ${c.state}`).cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => cx.open_url(c.url)))
        .child(div().flex_1().min_w(0).truncate().child(c.name)).child(div().flex_none().text_size(11).text_color(color[c.state]).child(c.state));
    })) : null);
  }

  description(pr, t) {
    const body = (pr.body ?? "").replace(/\r\n/g, "\n").trim();
    return this.section("body", "Description", div().text_size(11).text_color(t.dim).child(body ? "" : "none"), t,
      body ? () => TextView.markdown(`pr-body-${pr.id}`, body).selectable(true).on_link_click((url, cx) => { if (webLink(url)) cx.open_url(url); }) : null);
  }

  // On its own line under the buttons, so a double-click can't confirm.
  question(pr, t) {
    const { what, methods } = this.asking;
    const text = what === "close" ? `Close PR #${pr.number} without merging?`
      : `Merge PR #${pr.number} into ${pr.baseRefName}? This can't be undone.`;
    return v_flex().flex_none().px(14).py(9).gap(8).border_b(1).border_color(t.border).bg(t.raised).text_size(12)
      .child(div().w_full().child(text))
      .child(h_flex().gap(6).items_center()
        .child(this.button("cancel", "Cancel", t, cx => { this.asking = null; cx.notify(); }))
        .when(what === "close", el => el.child(this.button("close-yes", "Close PR", t, cx => this.act(pr, "Closing", ["close"], cx), { solid: true })))
        .when(what === "merge" && !methods, el => el.child(div().text_size(11).text_color(t.dim).child("Checking merge methods…")))
        // GitHub refuses if the PR got commits since this panel last looked.
        .children((methods ?? []).map(([, flag, label]) => this.button(`merge${flag}`, label, t, cx => this.act(pr, "Merging", ["merge", flag, "--match-head-commit", pr.headRefOid], cx), { solid: true }))));
  }

  toggleViewed(path, cx) {
    const { pr, viewed, context } = this, now = !viewed.get(path);
    if (this.marking) return;
    this.marking = path; this.marks++; this.note = null;
    viewed.set(path, now);
    cx.spawn(async cx => {
      try {
        const r = await exec("gh", ["api", "graphql", "--hostname", pr.url.split("/")[2], "-f", `id=${pr.id}`, "-f", `path=${path}`, "-f", `query=${mark(now ? "markFileAsViewed" : "unmarkFileAsViewed")}`], { cwd: this.root, on: this.on });
        if (r.code !== 0) throw new Error(r.stderr.trim());
      } catch (e) {
        viewed.set(path, !now);
        if (this.current(context)) this.note = `Could not update viewed on GitHub: ${e?.message ?? e}`;
      } finally { this.marking = null; cx.notify(); }
    });
    cx.notify();
  }

  viewedBox(path, t) {
    const on = this.viewed.get(path), label = on ? "Viewed: click to unmark" : "Mark as viewed";
    return div().id(`viewed-${path}`).size(20).flex_none().flex().items_center().justify_center().cursor_pointer()
      .role("check_box").accessibility_label(label).tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleViewed(path, cx); })
      .child(div().size(14).rounded(4).border_1().border_color(on ? t.accent : t.dim).flex().items_center().justify_center()
        .when(on, el => el.child(svg("mods/workspace-chrome/check.svg").size(11).text_color(t.accent))));
  }

  async load(path, context) {
    const file = this.files.find(f => f.path === path);
    if (!file) return;
    const r = await exec("git", ["--literal-pathspecs", ...READ, "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", this.from, this.sha, "--", path], { cwd: this.root, on: this.on });
    if (r.code !== 0) throw new Error(r.stderr);
    const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex(l => l.startsWith("@@"));
    const lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    const shown = lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line);
    if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more lines not shown`);
    if (this.current(context) && this.open === path) this.setLines(shown);
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, pr = this.pr;
    const bare = props()?.bare === true;
    return v_flex().id("pr-view").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).id("pr-number").flex_none().child(pr ? `PR #${pr.number}` : "PR View")
          .when(webLink(pr?.url), el => el.role("link").accessibility_label(`Open PR #${pr?.number} in the browser`).tooltip("Open in browser")
            .cursor_pointer().hover(s => s.text_color(t.accent)).on_click((_e, cx) => cx.open_url(pr.url))))
        .when(Boolean(pr), el => el
          .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).flex_none().text_size(10).text_color(t.muted).child(this.viewed ? `${this.files.filter(f => this.viewed.get(f.path)).length}/${this.total} viewed` : `${this.total} files`))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`→ ${pr?.baseRefName} · ${pr?.title}`))
          .child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${this.add}`)).child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${this.del}`))))
      .when(Boolean(pr), el => el.child(this.statusRow(pr, t)))
      .when(Boolean(pr && this.asking), el => el.child(this.question(pr, t)))
      .when(Boolean(pr), el => el.child(this.description(pr, t)).child(this.checks(pr, t)))
      .when(Boolean(this.gone), el => el.child(h_flex().flex_none().px(14).py(7).border_b(1).border_color(t.border)
        .child(this.button("reopen", this.progress(this.gone) || "Reopen", t, cx => this.act(this.gone, "Reopening", ["reopen"], cx)))))
      .when(Boolean(this.warning), el => el.child(div().flex_none().px(14).py(4).text_size(11).text_color(t.blocked).child(this.warning)))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(this.files.length * 28 + 12).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("pr-list").absolute().inset_0().overflow_y_scroll().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop();
        return h_flex().id(`change-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.path, cx))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).opacity(this.viewed?.get(f.path) ? 0.5 : 1).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)))
          .when(Boolean(this.viewed), e => e.child(this.viewed.has(f.path) ? this.viewedBox(f.path, t) : div().w(20).flex_none()));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (pr ? "No changes in this PR" : "Loading PR…")))))
        .child(Scrollbar.vertical("pr-list").absolute().inset_0()))
      .when(this.total > MAX_FILES, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("pr-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("pr-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
        .child(Scrollbar.vertical("pr-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)));
  }
}
