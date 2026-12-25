import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pending, record, run } from "./inbox.mjs";
import { replies } from "./replies.mjs";
import { tickets } from "./tickets.mjs";

const id = (n) => "feedback_" + n.toString(16).padStart(32, "0");
const row = (n, game) => ({ id: id(n), createdAtMs: n, game });
function fixture(t, rows) {
  const base = mkdtempSync(join(tmpdir(), "site-inbox-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, "GenshinTools", "feedback-reports");
  mkdirSync(join(dir, "runs"), { recursive: true });
  writeFileSync(join(dir, "runs", "a.json"), JSON.stringify({ rows }));
  return dir;
}
test("preview includes unreviewed history after empty pulls, deduplicates by ID and respects current closures", (t) => {
  const dir = fixture(t, [row(1), row(2, "HSR"), row(3, "GI")]);
  writeFileSync(
    join(dir, "runs", "b.json"),
    JSON.stringify({ rows: [row(2, "HSR")] })
  );
  writeFileSync(join(dir, "runs", "c.json"), JSON.stringify({ rows: [] }));
  writeFileSync(
    join(dir, "closed-feedback.json"),
    JSON.stringify({ [id(3)]: true })
  );
  const result = run(["preview"], { machine: "BigPC", dir });
  assert.deepEqual(
    result.map((q) => [q.game, q.pending, q.items[0].id]),
    [
      ["HSR", 1, id(2)],
      ["GI", 1, id(1)],
    ]
  );
  assert.equal(existsSync(join(dir, "maintenance")), false);
});
test("reply history includes closed and deferred posts, preview is offline, publish is scoped and idempotent", (t) => {
  const dir = fixture(t, [row(1, "GI"), row(2, "HSR")]);
  writeFileSync(
    join(dir, "closed-feedback.json"),
    JSON.stringify({ [id(1)]: true })
  );
  record(dir, id(2), "deferred");
  assert.deepEqual(pending(dir), []);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE feedback_submissions (id TEXT PRIMARY KEY, game TEXT, created_at INTEGER)"
  );
  db.exec(
    readFileSync(
      new URL(
        "../../../../migrations/0011_feedback_replies.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  db.prepare("INSERT INTO feedback_submissions VALUES (?, 'HSR', 2)").run(
    id(2)
  );
  db.exec(
    readFileSync(
      new URL(
        "../../../../migrations/0012_feedback_tickets.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  db.exec(
    readFileSync(
      new URL(
        "../../../../migrations/0013_ticket_sources.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  const options = {
    machine: "MainPC",
    dir,
    query: (sql) => db.prepare(sql).all(),
  };
  assert.equal(replies(["queue"], options).length, 2);
  const folder = join(dir, "maintenance", "replies");
  mkdirSync(folder);
  const path = join(folder, id(2) + ".json");
  const draft = {
    id: id(2),
    created: 2,
    game: "HSR",
    body: "已修复 'filters'。",
    evidence: "Verified release",
  };
  const save = (changes) =>
    writeFileSync(path, JSON.stringify({ ...draft, ...changes }));
  const publish = () => replies(["publish", id(2)], options);
  for (const invalid of [
    { game: "GI" },
    { created: 1 },
    { body: " " },
    { body: "a".repeat(281) },
    { body: "123 456 789" },
    { evidence: "" },
  ]) {
    save(invalid);
    assert.throws(publish, /Check reply/);
  }
  save({});
  assert.throws(
    () => replies(["publish", id(2)], { ...options, machine: "other" }),
    /MainPC/
  );
  assert.equal(
    replies(["preview", id(2)], { ...options, query: assert.fail }).body,
    draft.body
  );
  assert.throws(publish, /ENOENT/);
  const approvals = join(dir, "maintenance", "approvals");
  mkdirSync(approvals);
  const approve = (body, approved = true) =>
    writeFileSync(
      join(approvals, id(2) + ".json"),
      JSON.stringify({
        ...draft,
        body,
        approved,
        ownerDecision: "Test decision",
      })
    );
  approve(draft.body, false);
  assert.throws(publish, /approval/);
  approve(draft.body);
  assert.throws(publish, /could not be verified/);
  const plans = join(dir, "maintenance", "tickets");
  mkdirSync(plans);
  const plan = (items) =>
    writeFileSync(
      join(plans, id(2) + ".json"),
      JSON.stringify({ id: id(2), created: 2, game: "HSR", items })
    );
  const savePlan = () => tickets(["save", id(2)], options);
  const due = (today) =>
    tickets(["due"], { ...options, today }).map((t) => t.status);
  assert.deepEqual(due("2026-01-01"), ["new"]);
  const open = {
    part: 1,
    topic: "Filters",
    status: "planned",
    priority: 2,
    nextStep: "Test persistence",
    reviewOn: "2026-02-01",
    revision: 0,
  };
  plan([{ ...open, reviewOn: null }]);
  assert.throws(savePlan, /fields/);
  plan([open, { ...open, part: 2, topic: "Sort", status: "design" }]);
  assert.equal(savePlan().length, 2);
  assert.deepEqual(due("2026-01-31"), []);
  assert.deepEqual(due("2026-02-01"), ["planned", "design"]);
  assert.throws(savePlan, /stale/);
  const fixed = {
    ...open,
    revision: 1,
    status: "resolved",
    reviewOn: null,
    nextStep: "Release tested",
  };
  plan([fixed]);
  savePlan();
  assert.throws(publish, /could not be verified/);
  plan([
    {
      ...fixed,
      part: 2,
      topic: "Sort",
      status: "declined",
      nextStep: "Incompatible with manual ordering",
    },
  ]);
  savePlan();
  assert.deepEqual(due("2026-02-01"), ["resolved", "declined"]);
  assert.equal(publish().alreadyPresent, false);
  assert.deepEqual(due("2026-02-01"), []);
  assert.equal(publish().alreadyPresent, true);
  assert.deepEqual(
    replies(["queue"], options).map((item) => item.id),
    [id(1)]
  );
  save({ body: "Replacement" });
  assert.throws(publish, /approval/);
  approve("Replacement");
  assert.throws(publish, /differs/);
  assert.equal(
    db.prepare("SELECT body FROM feedback_replies").get().body,
    draft.body
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM feedback_submissions").get().n,
    1
  );
});

test("recover a missed post without copying contact fields or changing the cursor", (t) => {
  const dir = fixture(t, []);
  const options = {
    dir,
    machine: "MainPC",
    query: (sql) => {
      assert.match(sql, /^SELECT id, game/);
      assert.doesNotMatch(sql, /user_id|email|metadata/);
      return [{ ...row(3, "HSR"), suggestion: "Test" }];
    },
  };
  assert.throws(() => tickets(["recover", "invalid"], options), /missing/);
  tickets(["recover", id(3)], options);
  assert.equal(pending(dir)[0].suggestion, "Test");
  assert.throws(() => tickets(["recover", id(3)], options), /missing/);
  assert.equal(existsSync(join(dir, "index.json")), false);
});

test("older safety reports stay visible on both sites when the inbox is busy", (t) => {
  const dir = fixture(t, [
    row(1, "HSR"),
    ...Array.from({ length: 8 }, (_, i) => row(i + 2, "GI")),
  ]);
  const [hsr, gi] = run(["preview"], { dir });
  assert.equal(hsr.items.length, 1);
  assert.equal(gi.pending, 8);
  assert.deepEqual(
    gi.items.map((r) => r.id),
    [9, 8, 7, 6, 5, 4, 3, 2].map(id)
  );
});
test("do not send identity fields, logs, contact details and common secrets to the queue", (t) => {
  const dir = fixture(t, [
    {
      ...row(1),
      userId: "private",
      metadata: { email: "private" },
      displayName: "private",
      contactMethod: "private",
      bugReport:
        "Lost gear 1800000001 me@example.org\n22:14:29 private\nAuthorization: private",
      suggestion: "Check https://private.test/ or C:\\Users\\private\\data",
    },
  ]);
  const result = JSON.stringify(pending(dir));
  assert.match(result, /Lost gear/);
  assert.doesNotMatch(result, /private|1800000001|example\.org/);
});
test("quarantines contact lines, handles and spaced player IDs", (t) => {
  const dir = fixture(t, [
    {
      ...row(1),
      bugReport:
        "Wrong lock\n微信: demo-user QQ: 123 456 7890 UID: 600 000 001 contact: @demo-person\n@demo-alt 600 000 002",
    },
  ]);
  const [item] = pending(dir);
  assert.match(item.bug, /Wrong lock/);
  assert.doesNotMatch(item.bug, /demo|600|123/);
});
test("only real commits for the target can mark a report verified, deferrals expire and source state stays intact", (t) => {
  const dir = fixture(t, [row(1), row(2, "HSR")]);
  // Tooling tests also run inside Git hooks with the caller's index exported.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  );
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: join(dir, ".."),
      env,
      input: "",
      encoding: "utf8",
    }).trim();
  git("init", "-q");
  const sha = git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "-c",
    "commit.gpgSign=false",
    "commit-tree",
    git("mktree"),
    "-m",
    "fixture"
  );
  const before = readFileSync(join(dir, "runs", "a.json"), "utf8");
  assert.throws(() => record(dir, id(1), "verified", "short"), /full commit/);
  assert.throws(
    () => record(dir, id(1), "verified", "0".repeat(40)),
    /No matching local commit/
  );
  assert.throws(
    () => record(dir, id(2), "verified", sha),
    /No matching local commit/
  );
  assert.throws(() => record(dir, "../invalid", "deferred"), /pending ID/);
  assert.throws(() => record(dir, id(1), "closed"), /verified/);
  const previousDir = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = join(dir, "unrelated-worktree");
    record(dir, id(1), "verified", sha, 100);
  } finally {
    if (previousDir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = previousDir;
  }
  assert.equal(
    JSON.parse(readFileSync(join(dir, "maintenance", id(1) + ".json"), "utf8"))
      .repo,
    "GenshinTools"
  );
  record(dir, id(2), "deferred", undefined, 100);
  assert.deepEqual(pending(dir, 101), []);
  assert.deepEqual(
    pending(dir, 100 + 7 * 86400000).map((r) => r.id),
    [id(2)]
  );
  assert.equal(readFileSync(join(dir, "runs", "a.json"), "utf8"), before);
  assert.equal(existsSync(join(dir, "closed-feedback.json")), false);
});
test("other hosts cannot initiate fetches or write dispositions", (t) => {
  const dir = fixture(t, [row(1)]);
  const options = { machine: "BigPC", dir };
  assert.throws(() => run(["start"], options), /MainPC/);
  assert.throws(() => run(["record", id(1), "deferred"], options), /MainPC/);
  run(["record", id(1), "deferred"], { machine: "MAINPC", dir });
  assert.equal(pending(dir).length, 0);
});
test("the scheduled entry point fetches once, replays pending history and propagates a failed fetch", (t) => {
  const dir = fixture(t, [row(1)]);
  let calls = 0;
  const options = {
    machine: "MainPC",
    dir,
    execute: (command, args) => {
      calls++;
      assert.equal(command, process.execPath);
      assert.match(args[0], /fetch-feedback-report\.js$/);
      writeFileSync(
        join(dir, "runs", "next.json"),
        JSON.stringify({ rows: [row(2, "HSR")] })
      );
    },
  };
  assert.deepEqual(
    run([], options).map((q) => q.pending),
    [1, 1]
  );
  assert.equal(calls, 1);
  assert.throws(
    () =>
      run([], {
        ...options,
        execute: () => {
          throw new Error("offline");
        },
      }),
    /offline/
  );
});
