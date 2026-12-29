import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { authors, target } from "./bili.mjs";

const files = [
  "src/config/presets/builds/[GGArtifact] 全角色配装 AllCharacterBuilds.json",
  "src/config/presets/teams/[GGArtifact] 战舰队伍 Flagship Teams.json",
];
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const load = (rev) =>
  files.map((f) => (rev ? JSON.parse(git("show", `${rev}:${f}`)) : json(f)));

function entries([payload, teams]) {
  const rows = new Map();
  const indexed = new Set();
  for (const [character, ids] of Object.entries(payload.characterBuilds)) {
    for (const id of ids) {
      if (
        indexed.has(id) ||
        payload.builds[id]?.characterId !== character ||
        payload.builds[id]?.id !== id
      )
        throw Error(`Invalid build index: ${character}/${id}`);
      indexed.add(id);
    }
  }
  if (indexed.size !== Object.keys(payload.builds).length)
    throw Error("Unindexed build");
  if (new Set(teams.teams.map((t) => t.id)).size !== teams.teams.length)
    throw Error("Duplicate team ID");
  for (const [key, value] of Object.entries(payload.builds))
    rows.set(`build/${key}`, value);
  for (const team of teams.teams) rows.set(`team/${team.id}`, team);
  for (const [key, value] of Object.entries(payload.characterBuilds))
    rows.set(`order/${key}`, value);
  for (const [key, value] of Object.entries(payload.characterWeapons))
    rows.set(`weapon/${key}`, value);
  rows.set(
    "team-order",
    teams.teams.map((t) => t.id)
  );
  rows.set("compute-options", payload.computeOptions);
  return rows;
}

export function changes(before, after) {
  const a = entries(before),
    b = entries(after),
    out = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(key),
      next = b.get(key);
    if (JSON.stringify(old) === JSON.stringify(next)) continue;
    if (key.startsWith("order/") || key === "team-order") {
      const common = (x, y) => (x ?? []).filter((id) => y?.includes(id));
      if (
        JSON.stringify(common(old, next)) === JSON.stringify(common(next, old))
      )
        continue;
    }
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([key, old, next]))
      .digest("hex");
    const row = next ?? old;
    out.push({
      key,
      fingerprint,
      label: [
        !next ? "delete" : !old ? "add" : "edit",
        row?.characterId,
        row?.artifactSet,
        row?.characters?.join("/"),
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return out;
}

export function verified(item, evidence, read = json) {
  const e = evidence[item.key];
  if (!e || e.fingerprint !== item.fingerprint || e.checked !== true)
    return false;
  if (
    !["version", "source", "scope", "finding", "mapping"].every(
      (k) => typeof e[k] === "string" && e[k].trim()
    )
  )
    return false;
  if (e.kind === "owner") return true;
  if (e.kind === "guide")
    return (
      /^https:\/\/\S+$/.test(e.source) &&
      Boolean(e.author?.trim() && e.location?.trim())
    );
  if (e.kind !== "bili" || !Number.isInteger(e.second) || e.second < 0)
    return false;
  try {
    const v = target(e.source);
    const data = read(`.preset-review/${v.bv}-p${v.part}/data.json`);
    return (
      authors.has(data.mid) &&
      data.mid === e.mid &&
      data.cid === e.cid &&
      e.second < data.duration
    );
  } catch {
    return false;
  }
}

function main() {
  const [base = "HEAD", to] = process.argv.slice(2);
  const resolve = (ref) =>
    git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
  const edits = changes(load(resolve(base)), load(to ? resolve(to) : null));
  mkdirSync(".preset-review", { recursive: true });
  const file = ".preset-review/evidence.json";
  const evidence = existsSync(file) ? json(file) : {};
  const missing = edits.filter((item) => !verified(item, evidence));
  const template = {};
  for (const item of missing) {
    console.log(item.key, item.label);
    template[item.key] = {
      ...item,
      kind: "bili",
      version: "",
      source: "",
      mid: null,
      cid: null,
      second: null,
      scope: "",
      finding: "",
      mapping: "",
      checked: false,
    };
  }
  writeFileSync(
    ".preset-review/pending.json",
    `${JSON.stringify(template, null, 2)}\n`
  );
  console.log(
    "变更",
    edits.length,
    "待核对",
    missing.length,
    ".preset-review/pending.json"
  );
  if (missing.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
