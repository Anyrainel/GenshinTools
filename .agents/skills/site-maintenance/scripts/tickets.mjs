import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const channels = [
  "qq",
  "discord",
  "video",
  "github-issue",
  "github-pr",
  "internal",
  "other",
];
const originId = (channel, locator) =>
  "origin_" +
  createHash("sha256")
    .update(JSON.stringify([channel, locator]))
    .digest("hex");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

function register(dir, key, query) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key))
    throw new Error("Invalid intake name");
  const { channel, locator, game, created, summary } = read(
    join(dir, "maintenance", "intake", key + ".json")
  );
  if (
    !channels.includes(channel) ||
    !["GI", "HSR"].includes(game) ||
    !Number.isSafeInteger(created) ||
    created <= 0 ||
    created > 8640000000000000 ||
    !validText(summary, 160) ||
    typeof locator !== "string" ||
    !locator.trim() ||
    locator !== locator.trim() ||
    locator.length > 512 ||
    /[\p{Cc}]/u.test(locator) ||
    summary.includes(locator)
  )
    throw new Error(
      "Check intake channel, scoped locator, game, timestamp and private summary"
    );
  // The original locator stays on MainPC. Never send it to D1 or display it
  // on the review board. A retry must refer to exactly the same source.
  const id = originId(channel, locator);
  const directory = join(dir, "maintenance", "sources");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, id + ".json");
  const source = { id, channel, locator, game, created, summary };
  if (existsSync(path)) {
    if (JSON.stringify(read(path)) !== JSON.stringify(source))
      throw new Error("Conflicting source metadata");
  } else writeFileSync(path, JSON.stringify(source, null, 2), { flag: "wx" });
  query(`INSERT INTO maintenance_origins(id,channel,game,created_at,summary)
    VALUES ('${id}','${channel}','${game}',${created},${literal(summary)})
    ON CONFLICT(id) DO NOTHING`);
  const [match] =
    query(`SELECT id FROM maintenance_origins WHERE id='${id}' AND channel='${channel}'
    AND game='${game}' AND created_at=${created} AND summary=${literal(summary)}`);
  if (!match) throw new Error("Conflicting source metadata");
  return { id, channel };
}

function source(dir, id) {
  if (/^feedback_[a-f0-9]{32}$/.test(id))
    return history(dir).find((row) => row.id === id);
  if (!/^origin_[a-f0-9]{64}$/.test(id)) return;
  const post = read(join(dir, "maintenance", "sources", id + ".json"));
  if (
    post.id === id &&
    channels.includes(post.channel) &&
    originId(post.channel, post.locator) === id &&
    ["GI", "HSR"].includes(post.game) &&
    Number.isSafeInteger(post.created)
  )
    return post;
}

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
  if (action === "register" && args.length === 2)
    return register(dir, id, query);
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
    // Start with all sources so new posts and reports missed by the local
    // incremental cursor remain visible even without a ticket row.
    const rows = query(`SELECT f.id, f.game, f.channel, f.created_at AS created,
      t.part, t.work_id AS workId, COALESCE(t.topic, f.summary) AS topic, t.priority, COALESCE(t.status, 'new') AS status,
      t.next_step AS nextStep, t.review_on AS reviewOn, t.revision,
      r.feedback_id IS NOT NULL AS answered
      FROM maintenance_sources f
      LEFT JOIN maintenance_plan t ON t.source_id = f.id
      LEFT JOIN feedback_replies r ON r.feedback_id = f.id
      ORDER BY t.priority, t.review_on, f.created_at, f.id, t.part`);
    return action === "list"
      ? rows
      : rows.filter(
          (row) =>
            row.status === "new" ||
            row.status === "ready" ||
            (row.reviewOn && row.reviewOn <= today) ||
            (row.channel !== "internal" &&
              !row.answered &&
              ["resolved", "declined"].includes(row.status))
        );
  }
  if (
    action === "link"
      ? args.length !== 5
      : !["preview", "save"].includes(action) || args.length !== 2
  )
    throw new Error(
      "Use list, due, register <key>, recover/preview/save <id> or link <id> <part> <workId> <revision>"
    );
  const unlinked = /^unlinked_[1-9]\d*$/.test(id);
  const post =
    unlinked && action !== "link"
      ? query(
          `SELECT id,game,created_at AS created FROM maintenance_sources WHERE id='${id}'`
        )[0]
      : source(dir, id);
  if (!post) throw new Error("Unknown feedback");
  const target = `f.id = '${id}' AND f.game = '${post.game}' AND f.created_at = ${post.created}`;
  if (action === "link") {
    const numbers = args.slice(2);
    if (
      !numbers.every(
        (n) => /^[1-9]\d*$/.test(n) && Number.isSafeInteger(Number(n))
      )
    )
      throw new Error("Invalid link");
    const [part, workId, revision] = numbers;
    const [linked] =
      query(`INSERT INTO maintenance_links(feedback_id,origin_id,part,work_id)
      SELECT CASE WHEN f.channel='site' THEN f.id END,CASE WHEN f.channel<>'site' THEN f.id END,${part},i.id
      FROM maintenance_sources f JOIN maintenance_items i ON i.game=f.game
      WHERE ${target} AND i.id=${workId} AND i.revision=${revision}
      ON CONFLICT DO NOTHING RETURNING part,work_id AS workId`);
    if (!linked)
      throw new Error("Missing, mismatched, stale or already linked target");
    return linked;
  }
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
      (unlinked && (part !== 1 || revision === 0)) ||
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
  // Compare revisions and write all parts of a plan in a single statement.
  const values = draft.items
    .map(
      ({ part, topic, priority, status, nextStep, reviewOn, revision }) =>
        `(${part},${literal(topic)},${priority},'${status}',${literal(nextStep)},${reviewOn ? "'" + reviewOn + "'" : "NULL"},${revision})`
    )
    .join(",");
  const saved =
    query(`WITH plan(part, topic, priority, status, next_step, review_on, previous) AS (VALUES ${values})
    INSERT INTO maintenance_plan (source_id,part,work_id,game,topic,priority,status,next_step,review_on,revision,updated_at)
    SELECT f.id,p.part,current.work_id,f.game,p.topic,p.priority,p.status,p.next_step,p.review_on,p.previous+1,${Date.now()}
    FROM maintenance_sources f CROSS JOIN plan p LEFT JOIN maintenance_plan current
      ON current.source_id=f.id AND current.part=p.part WHERE ${target}
    AND NOT EXISTS (SELECT 1 FROM plan wanted LEFT JOIN maintenance_plan old
      ON old.source_id = f.id AND old.part = wanted.part
      WHERE COALESCE(old.revision, 0) <> wanted.previous)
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
