import assert from "node:assert/strict";
import {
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
import { tickets } from "./tickets.mjs";
import { replies } from "./replies.mjs";

const site = "feedback_" + "1".repeat(32);
const item = {
  part: 1,
  priority: 1,
  topic: "Export",
  nextStep: "Check mobile download",
  reviewOn: "2027-01-02",
  status: "planned",
  revision: 0,
};
function setup(t) {
  const db = new DatabaseSync(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "ticket-sources-"));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  for (const path of ["runs", "maintenance/intake", "maintenance/tickets"])
    mkdirSync(join(dir, path), { recursive: true });
  const write = (path, data) =>
    writeFileSync(join(dir, path + ".json"), JSON.stringify(data));
  write("runs/first", { rows: [{ id: site, createdAtMs: 1, game: "GI" }] });
  db.exec(
    "CREATE TABLE feedback_submissions(id TEXT PRIMARY KEY, game TEXT, created_at INTEGER)"
  );
  db.prepare("INSERT INTO feedback_submissions VALUES (?, 'GI',1)").run(site);
  const migrate = (file) =>
    db.exec(
      readFileSync(
        new URL("../../../../migrations/" + file + ".sql", import.meta.url),
        "utf8"
      )
    );
  migrate("0011_feedback_replies");
  migrate("0012_feedback_tickets");
  db.prepare(
    "INSERT INTO feedback_tickets VALUES (?,1,'Export',1,'planned','Check mobile download','2027-01-02',3,123)"
  ).run(site);
  migrate("0013_ticket_sources");
  const options = {
    dir,
    machine: "MainPC",
    today: "2027-01-01",
    query: (sql) => db.prepare(sql).all(),
  };
  const run = (...args) => tickets(args, options);
  function add(channel, game = "GI", locator = "local-context/message-1") {
    write("maintenance/intake/sample", {
      channel,
      game,
      created: 2,
      locator,
      summary: "Download failed",
    });
    return run("register", "sample").id;
  }
  const save = (id, items, created = 2) => {
    write("maintenance/tickets/" + id, { id, game: "GI", created, items });
    run("preview", id);
    return run("save", id);
  };
  return { db, run, add, save, options };
}

test("preserve historical plans, deduplicate scoped origins and share one work item without sharing replies", (t) => {
  const { db, run, add, save, options } = setup(t);
  const [old] = run("list");
  assert.equal(old.channel, "site");
  assert.equal(old.revision, 3);
  assert.equal(old.reviewOn, item.reviewOn);
  const origins = [
    "qq",
    "discord",
    "video",
    "github-issue",
    "github-pr",
    "internal",
  ].map((c) => add(c));
  assert.equal(add("qq"), origins[0]);
  assert.equal(new Set(origins).size, 6);
  assert.equal(run("due").length, 6);
  for (const origin of origins) {
    run("link", origin, "1", String(old.workId), "3");
  }
  assert.equal(run("list").length, 7);
  assert.equal(new Set(run("list").map((r) => r.workId)).size, 1);
  assert.deepEqual(run("due"), []);
  assert.equal(JSON.stringify(run("list")).includes("local-context"), false);
  const update = { ...item, status: "resolved", reviewOn: null, revision: 3 };
  save(origins[0], [update]);
  assert.ok(
    run("list").every((r) => r.status === "resolved" && r.revision === 4)
  );
  assert.equal(run("due").length, 6);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM feedback_submissions").get().n,
    1
  );
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM feedback_replies").get().n,
    0
  );
  assert.throws(
    () => replies(["publish", origins[0]], options),
    /Unknown post/
  );
  assert.throws(
    () => save(origins[1], [update, { ...item, part: 2 }]),
    /stale/
  );
  assert.equal(run("list").length, 7);
  db.prepare("DELETE FROM feedback_submissions WHERE id=?").run(site);
  assert.equal(run("list").length, 6);
  assert.equal(run("list")[0].workId, old.workId);
});

test("deleting the final post preserves the work without a reply target", (t) => {
  const { db, run, save } = setup(t);
  const [before] = run("list");
  db.prepare("DELETE FROM feedback_submissions WHERE id=?").run(site);
  const [after] = run("list");
  assert.equal(after.workId, before.workId);
  assert.equal(after.channel, "internal");
  assert.notEqual(after.id, site);
  assert.throws(() => run("link", after.id, "2", String(after.workId), "3"));
  assert.throws(() => save(after.id, [item]));
  save(
    after.id,
    [{ ...item, status: "resolved", reviewOn: null, revision: 3 }],
    after.created
  );
  assert.deepEqual(run("due"), []);
  assert.equal(run("list")[0].revision, 4);
});

test("standalone tickets split by part, link back to a website and fail closed on bad targets", (t) => {
  const { run, add, save, db } = setup(t);
  const pr = add("github-pr");
  save(pr, [item, { ...item, part: 2, topic: "Sort", status: "ready" }]);
  const work = String(
    run("list").find((r) => r.id === pr && r.part === 2).workId
  );
  assert.equal(run("due").length, 1);
  assert.throws(() => run("link", site, "2", work, "2"));
  assert.throws(() => run("link", site, "1", work, "1"));
  run("link", site, "2", work, "1");
  assert.equal(run("due").length, 2);
  assert.equal(
    db.prepare("SELECT status FROM feedback_tickets WHERE part=2").get().status,
    "ready"
  );
  assert.throws(() => run("link", site, "3", work, "1"));
  const other = add("discord", "HSR");
  assert.throws(() => run("link", other, "1", work, "1"));
  assert.throws(() => add("discord", "GI"));
  assert.throws(() => add("site"));
  assert.throws(() => add("video", "GI", "Download failed"));
  assert.throws(() => run("register", "../sample"));
  assert.throws(() => run("link", other, "1", "1 OR TRUE", "1"));
  assert.throws(() => run("recover", pr));
  assert.equal(run("list").filter((r) => r.id === pr).length, 2);
});
