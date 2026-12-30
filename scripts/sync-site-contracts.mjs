// Refresh both copies together. Neither build needs a sibling checkout.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = resolve(process.argv[2] ?? resolve(root, "../GGStarRail"));
const pkg = JSON.parse(readFileSync(resolve(target, "package.json"), "utf8"));
if (pkg.name !== "ggstarrail") throw new Error("Expected GGStarRail checkout");

const files = ["feedback.ts", "siteSession.ts", "scannerJob.ts", "bundleCache.ts", "homeArt.ts"];
const hash = createHash("sha256");
const sources = files.map((name) => {
  const source = readFileSync(resolve(root, "contracts", name), "utf8")
    .replaceAll("\r\n", "\n");
  hash.update(source);
  return { name, source };
});
const digest = hash.digest("hex");
const test = "tests/contracts/sitePolicy.test.ts";
const fixture = readFileSync(resolve(root, test), "utf8").replace(
  /const digest =\s*"[a-f0-9]{64}";/,
  `const digest =\n  "${digest}";`
);
if (!fixture.includes(digest)) throw new Error("Missing contract digest");

mkdirSync(resolve(target, "contracts"), { recursive: true });
for (const { name, source } of sources) {
  writeFileSync(resolve(target, "contracts", name), source);
}
for (const site of [root, target]) writeFileSync(resolve(site, test), fixture);
