import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const good = new URL("../public/good/", import.meta.url);
const read = async (name) => JSON.parse(await readFile(new URL(name, good)));
const shared = await read("genshin_scanner_data.json");
const { mappings, capture } = shared;
assert.deepEqual(Object.keys(shared).sort(), ["capture", "formatVersion", "mappings", "sourceRevision"]);
assert.equal(shared.formatVersion, 1);
assert.equal(shared.sourceRevision, capture.git_hash);
assert.equal(capture.version, 1);
assert.ok(shared.sourceRevision);
for (const section of ["character_map", "weapon_map", "artifact_map", "affix_map", "property_map", "set_map", "skill_type_map"]) {
  assert.ok(Object.keys(capture[section]).length, `Empty capture table: ${section}`);
}
assert.ok(Object.keys(capture.artifact_map).length >= 100);
const normalize = (key) => key.replace(/[^a-z0-9]/gi, "").toLowerCase();
for (const [section, table] of [
  ["characters", capture.character_map],
  ["weapons", capture.weapon_map],
  ["artifactSets", capture.set_map],
]) {
  const names = new Set(Object.values(table).map((row) => normalize(row.name ?? row)));
  const entries = mappings[section];
  assert.ok(entries.length, `Empty mappings: ${section}`);
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);
  for (const entry of entries) {
    assert.ok(entry.id && entry.n.zh);
    assert.ok(names.has(normalize(entry.id)), `Missing capture name for ${section}: ${entry.id}`);
  }
}

// The scanner groups same-title chains. Compare the expanded IDs in progression order.
const achievementMap = await read("mapping_achievements.json");
const logic = await read("../../src/generated/catalog/achievements.json");
const zh = await read("../../src/generated/catalog/achievements_zh.json");
assert.equal(achievementMap.schemaVersion, 3);
assert.equal(achievementMap.categories.length, logic.categories.length);
for (const category of logic.categories) {
  const mapped = achievementMap.categories.find((entry) => entry.id === category.id);
  assert.ok(mapped?.name.zh, `Missing achievement category ${category.id}`);
  const ids = mapped.achievements.flatMap((row) =>
    (row.stages ?? [row]).map(({ id }) => {
      assert.equal(row.name.zh, zh.achievements[id].name, `Achievement ${id}`);
      return id;
    })
  );
  assert.deepEqual(ids, category.achievements.flat().map(({ id }) => id), `Category ${category.id}`);
}
for (const oldFile of ["mappings.json", "data_cache.json"]) {
  await assert.rejects(stat(new URL(oldFile, good)), { code: "ENOENT" });
}
console.log("Verified Genshin OCR, capture and achievement mappings.");
