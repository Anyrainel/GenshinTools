import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { history } from "./inbox.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

export function remote(sql) {
  const out = execFileSync(
    process.execPath,
    [
      resolve(root, "node_modules/wrangler/bin/wrangler.js"),
      "d1",
      "execute",
      "ggartifact-backup",
      "--remote",
      "--json",
      "--command",
      sql,
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  const [result] = JSON.parse(out);
  if (!result?.success || !Array.isArray(result.results))
    throw new Error("Reply query failed");
  return result.results;
}

// Match the reviewed post including site and timestamp. No text from players
// enters SQL. The unique key also protects retries after an interrupted write.
export function replies(
  args,
  {
    dir = join(root, "feedback-reports"),
    machine = hostname(),
    query = remote,
  } = {}
) {
  const [action, id] = args;
  if (action === "history" && args.length === 1) return history(dir);
  if (machine.toLowerCase() !== "mainpc") throw new Error("MainPC only");
  if (action === "queue" && args.length === 1) {
    const answered = new Set(
      query("SELECT feedback_id FROM feedback_replies").map(
        (row) => row.feedback_id
      )
    );
    return history(dir).filter((row) => !answered.has(row.id));
  }
  if (!["preview", "publish"].includes(action) || args.length !== 2)
    throw new Error("Use history, queue, preview <id> or publish <id>");
  const post = history(dir).find((row) => row.id === id);
  if (!post) throw new Error("Unknown post");
  const draft = JSON.parse(
    readFileSync(join(dir, "maintenance", "replies", id + ".json"), "utf8")
  );
  const { body, evidence } = draft;
  if (
    draft.id !== id ||
    draft.game !== post.game ||
    draft.created !== post.created ||
    typeof evidence !== "string" ||
    !evidence.trim() ||
    typeof body !== "string" ||
    !body.trim() ||
    body !== body.trim() ||
    [...body].length > 280 ||
    /[\p{Cc}<>@]|https?:\/\/|(?:\d[ .()-]*){7}|微信|联系方式|邮箱|\b(?:uid|qq|discord|wechat)\b/iu.test(
      body
    )
  )
    throw new Error(
      "Check reply target, release evidence and short plain text"
    );
  if (action === "preview") return { post, body, evidence };

  // Only record an approval after the owner explicitly approves the exact
  // post and text. A draft or ticket disposition alone never authorizes sending.
  const approval = JSON.parse(
    readFileSync(join(dir, "maintenance", "approvals", id + ".json"), "utf8")
  );
  if (
    approval.approved !== true ||
    approval.id !== id ||
    approval.game !== post.game ||
    approval.created !== post.created ||
    approval.body !== body ||
    typeof approval.ownerDecision !== "string" ||
    !approval.ownerDecision.trim()
  )
    throw new Error("Missing owner approval for this exact post and reply");
  const target = `f.id = '${id}' AND f.game = '${post.game}' AND f.created_at = ${post.created}`;
  const encoded = Buffer.from(body, "utf8").toString("hex");
  const read = () =>
    query(`SELECT r.body FROM feedback_submissions f
    LEFT JOIN feedback_replies r ON r.feedback_id = f.id WHERE ${target}`)[0];
  const before = read();
  if (!before) throw new Error("Original post missing or changed");
  if (before.body === null) {
    query(`INSERT INTO feedback_replies (feedback_id, body, created_at)
      SELECT f.id, CAST(X'${encoded}' AS TEXT), ${Date.now()} FROM feedback_submissions f
      WHERE ${target}
        AND EXISTS (SELECT 1 FROM feedback_tickets WHERE feedback_id = f.id AND status IN ('resolved', 'declined'))
        AND NOT EXISTS (SELECT 1 FROM feedback_tickets WHERE feedback_id = f.id AND status NOT IN ('resolved', 'declined', 'ignored'))
      ON CONFLICT(feedback_id) DO NOTHING`);
  }
  if (read()?.body !== body)
    throw new Error(
      "Reply differs or could not be verified. Do not overwrite."
    );
  return { id, verified: true, alreadyPresent: before.body !== null };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  console.log(JSON.stringify(replies(process.argv.slice(2)), null, 2));
}
