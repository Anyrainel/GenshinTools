import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { planProfile, profileLabel } from "@/domain/game-account/profilePolicy";

// Updated by GGStarRail/scripts/sync-profile-policy.mjs.
const digest =
  "1aa25f404b5dc037bf9742a60c749caf84e8b23211fd9f16eb3b19596c0130e9";

it("ships the reviewed shared profile policy", () => {
  const source = readFileSync(
    resolve("src/domain/game-account/profilePolicy.ts"),
    "utf8"
  );
  expect(
    createHash("sha256").update(source.replaceAll("\r\n", "\n")).digest("hex")
  ).toBe(digest);
});

it("prefers exact identity, then unbound Default, then creation", () => {
  expect(planProfile(42, 0, () => 99)).toEqual({ kind: "match", key: 42 });
  expect(planProfile(undefined, 0, () => 99)).toEqual({ kind: "bind", key: 0 });
  expect(planProfile(undefined, "default", () => "new").kind).toBe("bind");
  expect(planProfile(undefined, undefined, () => "new").kind).toBe("create");
});

it("reserves Default for anonymous profiles across both locales", () => {
  const uid = "800000001";
  for (const nickname of [
    "默认账号",
    "默认档案",
    "Default",
    "Default Account",
    "<默认账号>",
    "  ",
  ]) {
    expect(profileLabel({ uid, nickname })).toBe(uid);
    expect(profileLabel({ uid, nickname }, { nickname: "Last known" })).toBe(
      "Last known"
    );
  }
  expect(profileLabel({ uid, nickname: "New" }, { customName: "Main" })).toBe(
    "Main"
  );
  expect(profileLabel({ uid, nickname: "New" }, { nickname: "Old" })).toBe(
    "New"
  );
});
