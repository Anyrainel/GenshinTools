import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { history } from "./inbox.mjs";
import { remote } from "./replies.mjs";

const reports = fileURLToPath(
  new URL("../../../../feedback-reports", import.meta.url)
);
const terminal = ["resolved", "declined", "ignored"];
const statuses = ["ready", "planned", "investigate", "design", ...terminal];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const literal = (text) =>
  `CAST(X'${Buffer.from(text).toString("hex")}' AS TEXT)`;
const validText = (text, max) =>
  typeof text === "string" &&
  text.trim() &&
  [...text].length <= max &&
  !/[\p{Cc}@]|https?:\/\/|(?:\d[ .()-]*){7}/u.test(text);

export function tickets(
  args,
  {
    dir = reports,
    machine = hostname(),
    query = remote,
    today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Los_Angeles",
    }).format(new Date()),
  } = {}
) {
  if (machine.toLowerCase() !== "mainpc") throw new Error("MainPC only");
  const [action, id] = args;
  if (action === "recover" && args.length === 2) {
    if (
      !/^feedback_[a-f0-9]{32}$/.test(id) ||
      history(dir).some((row) => row.id === id)
    )
      throw new Error("Expected a missing feedback ID");
    const [row] = query(`SELECT id, game, created_at AS createdAtMs, suggestion,
      bug_report AS bugReport FROM feedback_submissions WHERE id = '${id}'`);
    if (
      !row ||
      row.id !== id ||
      !["GI", "HSR"].includes(row.game) ||
      !Number.isSafeInteger(row.createdAtMs)
    )
      throw new Error("Missing or invalid submission");
    writeFileSync(
      join(dir, "runs", "recovered-" + id + ".json"),
      JSON.stringify({ rows: [row] }),
      { flag: "wx" }
    );
    return { id, recovered: true };
  }
  if (args.length === 1 && ["list", "due"].includes(action)) {
    // Start with submissions so new posts and reports missed by the local
    // incremental cursor remain visible even without a ticket row.
    const rows = query(`SELECT f.id, f.game, f.created_at AS created,
      t.part, t.topic, t.priority, COALESCE(t.status, 'new') AS status,
      t.next_step AS nextStep, t.review_on AS reviewOn, t.revision,
      r.feedback_id IS NOT NULL AS answered
      FROM feedback_submissions f
      LEFT JOIN feedback_tickets t ON t.feedback_id = f.id
      LEFT JOIN feedback_replies r ON r.feedback_id = f.id
      ORDER BY t.priority, t.review_on, f.created_at, f.id, t.part`);
    return action === "list"
      ? rows
      : rows.filter(
          (row) =>
            row.status === "new" ||
            row.status === "ready" ||
            (row.reviewOn && row.reviewOn <= today) ||
            (!row.answered && ["resolved", "declined"].includes(row.status))
        );
  }
  if (!["preview", "save"].includes(action) || args.length !== 2)
    throw new Error("Use list, due, recover <id>, preview <id> or save <id>");
  const post = history(dir).find((row) => row.id === id);
  if (!post) throw new Error("Unknown feedback");
  const draft = JSON.parse(
    readFileSync(join(dir, "maintenance", "tickets", id + ".json"), "utf8")
  );
  if (
    draft.id !== post.id ||
    draft.game !== post.game ||
    draft.created !== post.created ||
    !Array.isArray(draft.items) ||
    !draft.items.length
  )
    throw new Error("Check ticket target");
  const parts = new Set();
  for (const item of draft.items) {
    const { part, topic, priority, status, nextStep, reviewOn, revision } =
      item;
    if (
      !Number.isSafeInteger(part) ||
      part < 1 ||
      parts.has(part) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !validText(topic, 80) ||
      !validText(nextStep, 400) ||
      ![1, 2, 3].includes(priority) ||
      !statuses.includes(status) ||
      (terminal.includes(status)
        ? reviewOn !== null
        : !datePattern.test(reviewOn) ||
          !Number.isFinite(Date.parse(reviewOn)) ||
          new Date(reviewOn).toISOString().slice(0, 10) !== reviewOn)
    )
      throw new Error("Check ticket fields, revision and review date");
    parts.add(part);
  }
  if (action === "preview") return draft;
  const target = `f.id = '${id}' AND f.game = '${post.game}' AND f.created_at = ${post.created}`;
  // Compare revisions and write all parts of a plan in a single statement.
  const values = draft.items
    .map(
      ({ part, topic, priority, status, nextStep, reviewOn, revision }) =>
        `(${part},${literal(topic)},${priority},'${status}',${literal(nextStep)},${reviewOn ? "'" + reviewOn + "'" : "NULL"},${revision})`
    )
    .join(",");
  const saved =
    query(`WITH plan(part, topic, priority, status, next_step, review_on, previous) AS (VALUES ${values})
    INSERT INTO feedback_tickets (feedback_id, part, topic, priority, status, next_step, review_on, revision, updated_at)
    SELECT f.id, p.part, p.topic, p.priority, p.status, p.next_step, p.review_on, p.previous+1, ${Date.now()}
    FROM feedback_submissions f CROSS JOIN plan p WHERE ${target}
    AND NOT EXISTS (SELECT 1 FROM plan wanted LEFT JOIN feedback_tickets old
      ON old.feedback_id = f.id AND old.part = wanted.part
      WHERE COALESCE(old.revision, 0) <> wanted.previous)
    ON CONFLICT(feedback_id, part) DO UPDATE SET
      topic=excluded.topic, priority=excluded.priority, status=excluded.status,
      next_step=excluded.next_step, review_on=excluded.review_on,
      revision=excluded.revision, updated_at=excluded.updated_at
    RETURNING part,revision`);
  if (saved.length !== draft.items.length)
    throw new Error("Missing post or stale plan. Read list before retrying.");
  return saved;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  console.log(JSON.stringify(tickets(process.argv.slice(2)), null, 2));
}
