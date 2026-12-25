import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const feedbackId = /^feedback_[a-f0-9]{32}$/;
const revision = /^[a-f0-9]{40}$/;
const week = 7 * 86400000;

// Free text is untrusted. Omit log lines and reduce accidental disclosure.
// These excerpts stay private, even after filtering.
function excerpt(value) {
  return String(value ?? "")
    .split(/\r?\n/)
    .filter(
      (line) =>
        !/^\s*(?:\d\d:\d\d:\d\d|at\s|\[|[{}])|cookie|password|token|authorization|secret|密钥|密码/i.test(
          line
        )
    )
    .filter(
      (line) =>
        !/(?:微信|联系方式|手机号|邮箱|\b(?:qq|wechat|discord|contact|uid|tel|phone)\b)\s*[:：=]/i.test(
          line
        )
    )
    .join(" ")
    .replace(
      /(?:https?:\/\/|www\.)\S+|[^\s@]*@\S+|(?:[A-Z]:\\|\/(?:home|Users)\/)\S+|\d(?:[\s.()-]*\d){6,}|[a-z0-9_-]{24,}/gi,
      "[removed]"
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

export function history(dir) {
  const runs = join(dir, "runs");
  const rows = new Map();
  // Replaying files rather than just the fetch cursor recovers interrupted runs.
  for (const name of readdirSync(runs)
    .filter((n) => n.endsWith(".json"))
    .sort()) {
    for (const row of read(join(runs, name)).rows) {
      if (!feedbackId.test(row.id) || !Number.isSafeInteger(row.createdAtMs)) {
        throw new Error("Invalid feedback record in " + name);
      }
      const game = row.game ?? "GI";
      if (game !== "HSR" && game !== "GI")
        throw new Error("Unknown game in " + name);
      rows.set(row.id, {
        id: row.id,
        game,
        created: row.createdAtMs,
        suggestion: excerpt(row.suggestion),
        bug: excerpt(row.bugReport),
      });
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.created - a.created || a.id.localeCompare(b.id)
  );
}

export function pending(dir, now = Date.now()) {
  const closedPath = join(dir, "closed-feedback.json");
  const closed = existsSync(closedPath) ? read(closedPath) : {};
  const items = [];
  for (const row of history(dir)) {
    if (closed[row.id]) continue;
    const path = join(dir, "maintenance", row.id + ".json");
    if (existsSync(path)) {
      const receipt = read(path);
      if (receipt.status === "verified" && revision.test(receipt.commit))
        continue;
      if (receipt.status !== "deferred" || !Number.isSafeInteger(receipt.at)) {
        throw new Error("Invalid maintenance receipt for " + row.id);
      }
      if (now < receipt.at + week) continue;
    }
    items.push(row);
  }
  return items;
}

function findCommit(dir, game, commit) {
  // A linked worktree's hook exports GIT_DIR and index paths for its own
  // checkout. Resolve each receipt against the target repository instead.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  );
  const site = game === "GI" ? "GenshinTools" : "GGStarRail";
  for (const repo of [site, "GGScanner", "GOODScanner", "HoyoData"]) {
    const cwd =
      repo === "GenshinTools"
        ? resolve(dir, "..")
        : resolve(dir, "../..", repo);
    if (!existsSync(join(cwd, ".git"))) continue;
    try {
      const sha = execFileSync(
        "git",
        ["rev-parse", "--verify", commit + "^{commit}"],
        {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          env: { ...env, GIT_NO_LAZY_FETCH: "1" },
        }
      ).trim();
      if (sha === commit) return repo;
    } catch {
      // A cross-repo fix may live in the scanner or data producer.
    }
  }
  throw new Error("No matching local commit for " + game);
}

export function record(dir, id, status, commit, now = Date.now()) {
  const item = pending(dir, now).find((item) => item.id === id);
  if (!item) throw new Error("Expected a pending ID");
  if (
    status === "verified"
      ? !revision.test(commit)
      : status !== "deferred" || commit !== undefined
  ) {
    throw new Error(
      "Use verified with a full commit SHA or deferred without a SHA"
    );
  }
  const repo =
    status === "verified" ? findCommit(dir, item.game, commit) : undefined;
  const receipts = join(dir, "maintenance");
  mkdirSync(receipts, { recursive: true });
  const file = join(receipts, id + ".json");
  const tmp = file + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify({ status, repo, commit, at: now }) + "\n");
  renameSync(tmp, file);
}

export function run(
  args,
  {
    machine = hostname(),
    dir = join(root, "feedback-reports"),
    execute = execFileSync,
  } = {}
) {
  const [action = "start", ...rest] = args;
  if (action !== "preview" && machine.toLowerCase() !== "mainpc") {
    throw new Error("Scheduled maintenance runs only on MainPC");
  }
  if (action === "record" && (rest.length === 2 || rest.length === 3)) {
    return record(dir, ...rest);
  }
  if (rest.length || !["preview", "start"].includes(action)) {
    throw new Error(
      "Use start, preview, or record <id> verified <sha> | record <id> deferred"
    );
  }
  if (action === "start") {
    execute(
      process.execPath,
      [resolve(root, "scripts/dev/fetch-feedback-report.js")],
      { cwd: root, stdio: ["ignore", "ignore", "inherit"] }
    );
  }
  const items = pending(dir);
  return ["HSR", "GI"].map((game) => {
    const queue = items.filter((item) => item.game === game);
    return { game, pending: queue.length, items: queue };
  });
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const result = run(process.argv.slice(2));
  if (result) console.log(JSON.stringify(result, null, 2));
}
