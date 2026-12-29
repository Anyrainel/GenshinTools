import { describe, expect, it, vi } from "vitest";
import type { AccountData } from "@/domain/models";
import {
  convertGOODToAccountData,
  type GOODData,
} from "@/providers/scanner/formats/goodConversion";
import { prepareContinuousImport } from "@/services/game-account/continuousImport";

const good: GOODData = {
  format: "GOOD",
  version: 3,
  source: "GOODScanner",
  characters: [
    {
      key: "Amber",
      level: 80,
      ascension: 5,
      constellation: 2,
      talent: { auto: 8, skill: 7, burst: 6 },
    },
  ],
  weapons: [
    {
      key: "FavoniusWarbow",
      level: 80,
      ascension: 5,
      refinement: 2,
      location: "Amber",
      lock: true,
    },
  ],
  artifacts: [
    {
      setKey: "GladiatorsFinale",
      slotKey: "flower",
      level: 0,
      rarity: 5,
      mainStatKey: "hp",
      location: "Amber",
      lock: true,
      substats: [
        { key: "critRate_", value: 3.9 },
        { key: "critDMG_", value: 7.8 },
        { key: "atk_", value: 5.8 },
      ],
    },
  ],
};

describe("continuous snapshot import", () => {
  it("remaps retained gear without mutating the account when structuredClone is unavailable", () => {
    const existing = convertGOODToAccountData(good).data;
    const flower = existing.characters[0].artifacts.flower!;
    flower.id = "artifact-42";
    vi.stubGlobal("structuredClone", undefined);
    try {
      const result = prepareContinuousImport(
        { ...good, artifacts: undefined, weapons: [] },
        existing
      );
      const updated = result.data.characters[0];
      expect(updated.weapon).toBeUndefined();
      expect(updated.artifacts.flower).toEqual({ ...flower, id: "artifact-0" });
      expect(result.artifactIdMap.get("artifact-42")).toBe("artifact-0");
      expect(flower.id).toBe("artifact-42");
      expect(existing.characters[0].weapon?.lock).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("replaces inventory repeatedly without duplicates and preserves missing talents and sections", () => {
    const existing = convertGOODToAccountData(good).data;
    const packet = {
      ...good,
      characters: good.characters!.map((c) => ({
        ...c,
        level: 90,
        talent: undefined,
      })),
      weapons: undefined,
      artifacts: undefined,
    };
    const before = structuredClone(existing);
    const first = prepareContinuousImport(packet, existing);
    const second = prepareContinuousImport(packet, first.data);
    expect(second.data).toEqual(first.data);
    expect(second.data.characters[0]).toMatchObject({
      level: 90,
      talent: { auto: 8, skill: 7, burst: 6 },
      weapon: existing.characters[0].weapon,
      artifacts: existing.characters[0].artifacts,
    });
    expect(existing).toEqual(before);
    expect(second.earnedAchievementIds).toBeUndefined();
  });
  it("preserves omitted optional artifact metadata and remaps frozen references one-to-one", () => {
    const existing = convertGOODToAccountData(good).data;
    const art = existing.characters[0].artifacts.flower!;
    art.id = "artifact-42";
    art.astralMark = true;
    art.elixirCrafted = true;
    art.totalRolls = 8;
    art.initialValues = { cr: 3.9 };
    art.substatRollCounts = { cr: 1, cd: 1 };
    const result = prepareContinuousImport(good, existing);
    expect(result.artifactIdMap.get("artifact-42")).toBe("artifact-0");
    expect(result.data.characters[0].artifacts.flower).toMatchObject({
      astralMark: true,
      elixirCrafted: true,
      totalRolls: 8,
      initialValues: { cr: 3.9 },
      substatRollCounts: { cr: 1, cd: 1 },
    });
    expect(prepareContinuousImport(good, result.data).data).toEqual(
      result.data
    );
  });
  it("honors explicitly empty inventories without erasing omitted inventory or achievements", () => {
    const existing = convertGOODToAccountData(good).data;
    const result = prepareContinuousImport(
      { format: "GOOD", version: 3, source: "GOODScanner", artifacts: [] },
      existing
    );
    expect(result.data.characters[0].artifacts).toEqual({});
    expect(result.data.characters[0].weapon).toEqual(
      existing.characters[0].weapon
    );
    expect(result.earnedAchievementIds).toBeUndefined();
  });
  it("invalidates a deleted frozen ID before a surviving item reuses its index", () => {
    const first = { ...good.artifacts![0], location: "" };
    const second = { ...first, level: 4 };
    const old = convertGOODToAccountData({
      ...good,
      artifacts: [first, second],
    }).data;
    const result = prepareContinuousImport(
      { ...good, artifacts: [second] },
      old
    );
    expect(result.artifactIdMap.get("artifact-0")).toBe("");
    expect(result.artifactIdMap.get("artifact-1")).toBe("artifact-0");
    expect(result.data.extraArtifacts).toHaveLength(1);
    expect(result.data.extraArtifacts[0]?.level).toBe(4);
  });
  it("does not collapse physically distinct identical items", () => {
    const empty: AccountData = {
      characters: [],
      extraArtifacts: [],
      extraWeapons: [],
    };
    const packet = {
      ...good,
      artifacts: [good.artifacts![0], { ...good.artifacts![0], location: "" }],
    };
    const result = prepareContinuousImport(packet, empty);
    expect(result.data.extraArtifacts).toHaveLength(1);
    expect(result.data.characters[0].artifacts.flower).toBeDefined();
  });
});

it("does not transfer freezes between reordered physical copies", () => {
  const a = {
    ...good.artifacts![0],
    location: "",
    substats: [
      { key: "critRate_", value: 3.9 },
      { key: "critDMG_", value: 7.8 },
    ],
  };
  const b = { ...a, substats: [...a.substats].reverse() };
  const old = convertGOODToAccountData({ ...good, artifacts: [a, b] }).data;
  old.extraArtifacts[0].astralMark = true;
  const result = prepareContinuousImport({ ...good, artifacts: [b, a] }, old);
  expect(result.artifactIdMap.get("artifact-0")).toBe("artifact-1");
  expect(result.data.extraArtifacts[1].astralMark).toBe(true);
});

it("retains both loose occurrences and their frozen references across repeated snapshots", () => {
  const a = { ...good.artifacts![0], location: "" };
  const snapshot = { ...good, artifacts: [a, { ...a }] };
  const old = convertGOODToAccountData(snapshot).data;
  old.extraArtifacts[1].astralMark = true;
  const result = prepareContinuousImport(snapshot, old);
  expect(result.artifactIdMap.get("artifact-1")).toBe("artifact-1");
  expect(result.data.extraArtifacts[1].astralMark).toBe(true);
  expect(result.data.extraArtifacts[0].astralMark).not.toBe(true);
});
