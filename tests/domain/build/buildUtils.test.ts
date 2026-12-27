import { describe, expect, it } from "vitest";
import { createBuildExportPayloadV5 } from "@/domain/build/buildUtils";
import type { Build, BuildGroup, ComputeOptions } from "@/domain/models";

const mockComputeOptions: ComputeOptions = {
  expandElementalGoblet: true,
};

describe("createBuildExportPayloadV5", () => {
  it("generates stable IDs for 4pc builds", () => {
    const build: Build = {
      id: "temp-1",
      characterId: "varka",
      name: "Varka Build",
      visible: true,
      composition: "4pc",
      artifactSet: "crimson_witch_of_flames",
      styles: [],
      roles: [],
      minCons: 0,
      sandsWeights: [{ stat: "atk%", weight: 100 }],
      gobletWeights: [{ stat: "pyro%", weight: 100 }],
      circletWeights: [{ stat: "cr", weight: 100 }],
      normalizer: 0,
      substats: [],
    };

    const group: BuildGroup = {
      characterId: "varka",
      builds: [build],
      hidden: false,
      weapons: [],
    };

    const payload = createBuildExportPayloadV5(
      [group],
      mockComputeOptions,
      "Test",
      "Test"
    );
    const newId = Object.keys(payload.builds)[0];

    expect(newId).toBeDefined();
    expect(newId).not.toBe("temp-1");
    expect(typeof newId).toBe("string");
  });

  it("generates IDs for 2pc+2pc builds", () => {
    const build: Build = {
      id: "temp-2",
      characterId: "varka",
      name: "Mix Build",
      visible: true,
      composition: "2pc+2pc",
      halfSet1: "cryo%-15",
      halfSet2: "hp%-20",
      styles: [],
      roles: [],
      minCons: 0,
      sandsWeights: [],
      gobletWeights: [],
      circletWeights: [],
      normalizer: 0,
      substats: [],
    };

    const group: BuildGroup = {
      characterId: "varka",
      builds: [build],
      hidden: false,
      weapons: [],
    };
    const payload = createBuildExportPayloadV5(
      [group],
      mockComputeOptions,
      "Test",
      "Test"
    );
    const newId = Object.keys(payload.builds)[0];

    expect(newId).toBeDefined();
    expect(newId).not.toBe("temp-2");
  });

  it("keeps distinct unnamed builds in character order even when their ID prefixes match", () => {
    const first: Build = {
      id: "custom-a",
      characterId: "varka",
      visible: true,
      name: "",
      composition: "4pc",
      artifactSet: "crimson_witch_of_flames",
      sandsWeights: [{ stat: "atk%", weight: 100 }],
      gobletWeights: [],
      circletWeights: [],
      normalizer: 0,
      substats: [],
    };
    const second: Build = {
      ...first,
      id: "custom-b",
      sandsWeights: [{ stat: "er", weight: 100 }],
    };
    const group = { characterId: "varka", builds: [second, first] };
    const payload = createBuildExportPayloadV5(
      [group],
      mockComputeOptions,
      "Test",
      "Test"
    );
    const ids = payload.characterBuilds.varka;
    expect(new Set(ids).size).toBe(2);
    expect(ids.map((id) => payload.builds[id].sandsWeights)).toEqual([
      second.sandsWeights,
      first.sandsWeights,
    ]);
    expect(ids.map((id) => payload.builds[id].name)).toEqual(["", ""]);
    expect(() =>
      createBuildExportPayloadV5(
        [
          {
            ...group,
            builds: [first, second, { ...first, id: "copy", name: " " }],
          },
        ],
        mockComputeOptions,
        "Test",
        "Test"
      )
    ).toThrow(/Duplicate build definition detected/);
  });

  it("throws on duplicate build definitions", () => {
    const build1: Build = {
      id: "temp-1",
      characterId: "varka",
      name: "Same Name",
      visible: true,
      composition: "4pc",
      artifactSet: "crimson_witch_of_flames",
      styles: [],
      roles: [],
      minCons: 0,
      sandsWeights: [],
      gobletWeights: [],
      circletWeights: [],
      normalizer: 0,
      substats: [],
    };

    const build2: Build = {
      ...build1,
      id: "temp-2",
    };

    const group: BuildGroup = {
      characterId: "varka",
      builds: [build1, build2],
      hidden: false,
      weapons: [],
    };

    expect(() => {
      createBuildExportPayloadV5([group], mockComputeOptions, "Test", "Test");
    }).toThrow(/Duplicate build definition detected/);
  });

  it("assigns different IDs for same settings but different names", () => {
    const build1: Build = {
      id: "temp-1",
      characterId: "varka",
      name: "Build A",
      visible: true,
      composition: "4pc",
      artifactSet: "crimson_witch_of_flames",
      styles: [],
      roles: [],
      minCons: 0,
      sandsWeights: [],
      gobletWeights: [],
      circletWeights: [],
      normalizer: 0,
      substats: [],
    };

    const build2: Build = {
      ...build1,
      id: "temp-2",
      name: "Build B",
    };

    const group: BuildGroup = {
      characterId: "varka",
      builds: [build1, build2],
      hidden: false,
      weapons: [],
    };
    const payload = createBuildExportPayloadV5(
      [group],
      mockComputeOptions,
      "Test",
      "Test"
    );

    const ids = Object.keys(payload.builds);
    expect(ids.length).toBe(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
