import { expect, it, vi } from "vitest";
import preset from "@/config/presets/builds/[GGArtifact] 全角色配装 AllCharacterBuilds.json";
import { BUILTIN_BUILD_PRESET_ID } from "@/config/presets/ids";
import { loadBuildPreset } from "@/services/builds/loadBuildPreset";

vi.mock("@/domain/build/buildPresetRegistry", async () => {
  const { default: payload } = await import(
    "@/config/presets/builds/[GGArtifact] 全角色配装 AllCharacterBuilds.json"
  );
  for (const build of Object.values(payload.builds)) Object.freeze(build);
  Object.freeze(payload);
  return {
    buildPresetModules: {
      "builtin:builds:all-characters": async () => ({ default: payload }),
    },
    getCachedBuildPreset: () => null,
    cacheBuildPreset: vi.fn(),
  };
});

it("loads concurrent presets from frozen JSON without mutating bundled inputs", async () => {
  const before = JSON.stringify(preset);
  const [first, second] = await Promise.all([
    loadBuildPreset(BUILTIN_BUILD_PRESET_ID),
    loadBuildPreset(BUILTIN_BUILD_PRESET_ID),
  ]);
  expect(first.version).toBe(5);
  expect(first.builds.FeFiQU8).toBeDefined();
  expect(first).not.toBe(preset);
  expect(second).not.toBe(first);
  expect(second).toEqual(first);
  expect(JSON.stringify(preset)).toBe(before);
});

it("loads visible Empyrean Sojourn alternatives through the character index", async () => {
  const { builds, characterBuilds } = await loadBuildPreset(
    BUILTIN_BUILD_PRESET_ID
  );
  for (const [characterId, element] of Object.entries({
    chongyun: "cryo%",
    ganyu: "cryo%",
    xingqiu: "hydro%",
    yelan: "hydro%",
    yae_miko: "electro%",
  })) {
    const options = characterBuilds[characterId].map((id) => builds[id]);
    expect(options[0].artifactSet).not.toBe("artifact_15050");
    expect(options).toContainEqual(
      expect.objectContaining({
        characterId,
        visible: true,
        composition: "4pc",
        artifactSet: "artifact_15050",
        gobletWeights: [{ stat: element, weight: 100 }],
      })
    );
  }
});

it("indexes visible Epochal Advent builds for Cryo Stellar damage dealers", async () => {
  const { builds, characterBuilds } = await loadBuildPreset(
    BUILTIN_BUILD_PRESET_ID
  );
  for (const characterId of [
    "anastasya",
    "sandrone",
    "odette",
    "wriothesley",
    "traveler_cryo",
  ]) {
    const options = characterBuilds[characterId]
      .map((id) => builds[id])
      .filter(
        (b) =>
          b.artifactSet === "artifact_15049" &&
          b.visible &&
          b.composition === "4pc" &&
          b.characterId === characterId
      );
    expect(options.length, characterId).toBeGreaterThan(0);
    for (const build of options) {
      expect(build.circletWeights?.map((w) => w.stat)).not.toContain("cr");
    }
    if (characterId === "anastasya") {
      const mainStats = [
        { stat: "atk%", weight: 100 },
        { stat: "em", weight: 100 },
      ];
      expect(options[0]).toMatchObject({
        sandsWeights: mainStats,
        gobletWeights: mainStats,
        circletWeights: [{ stat: "cd", weight: 100 }],
      });
    }
    if (characterId === "odette") {
      expect(
        options.flatMap((b) => b.sandsWeights?.map((w) => w.stat))
      ).toEqual(expect.arrayContaining(["atk%", "er"]));
    }
  }
});
