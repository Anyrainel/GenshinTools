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
import test from "node:test";
import { pending, record, run } from "./inbox.mjs";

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
  record(dir, id(1), "verified", sha, 100);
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
