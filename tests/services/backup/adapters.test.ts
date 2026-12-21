import { describe, expect, it } from "vitest";
import { DEFAULT_GLOBAL_STAT_WEIGHTS } from "@/domain/build/artifact/scoring/constants";
import { getDefaultBuildPresetId } from "@/domain/build/buildPresetRegistry";
import { DEFAULT_COMPUTE_OPTIONS } from "@/domain/build/computeFilters";
import type { ArtifactData, Build, WeaponData } from "@/domain/models";
import type { TeamInvestmentConfig } from "@/domain/team/types";
import {
  type AccountCloudSnapshot,
  accountFromCloud,
  accountToCloud,
} from "@/services/backup/adapters/accountAdapter";
import {
  type BuildsCloudSnapshot,
  buildsFromCloud,
  buildsToCloud,
} from "@/services/backup/adapters/buildsAdapter";
import {
  type TeamCloudSnapshot,
  teamFromCloud,
  teamToCloud,
} from "@/services/backup/adapters/teamAdapter";
import {
  type CharacterTierListSnapshot,
  type GenericTierListSnapshot,
  tiersFromCloud,
  tiersToCloud,
} from "@/services/backup/adapters/tierAdapter";
import {
  createEnvelope,
  verifyEnvelopePayload,
} from "@/services/backup/payload";

describe("account cloud adapter", () => {
  it("partitions profiles, game data, artifacts, and disposable weapons", () => {
    const equippedWeapon: WeaponData = {
      id: "weapon-1",
      key: "black_tassel",
      level: 1,
      refinement: 1,
      lock: false,
    };
    const disposableWeapon: WeaponData = {
      id: "weapon-2",
      key: "black_tassel",
      level: 1,
      refinement: 1,
      lock: false,
    };
    const firstArtifact = artifact("artifact-1");
    firstArtifact.substatRollCounts = { cr: 1, cd: 1 };
    const duplicateArtifact = artifact("artifact-2");
    const snapshot: AccountCloudSnapshot = {
      activeAccountId: 0,
      freezesByProfileId: {
        0: {
          reuseMode: "forceReuse",
          frozenArtifactIds: ["artifact-1"],
          frozenTeamLoadouts: {},
        },
      },
      triageByProfileId: { 0: { triageMode: "strict" } },
      resourcesByProfileId: { 0: { panelOpen: true } },
      recommendationsByProfileId: { 0: { allowPoolArtifactSteals: false } },
      accounts: {
        0: {
          id: 0,
          name: "Default",
          lastUpdate: 100,
          data: {
            characters: [
              {
                key: "amber",
                level: 80,
                constellation: 2,
                talent: { auto: 6, skill: 7, burst: 8 },
                weapon: equippedWeapon,
                artifacts: { flower: firstArtifact },
              },
            ],
            extraWeapons: [disposableWeapon],
            extraArtifacts: [duplicateArtifact],
          },
        },
        600000001: {
          id: 600000001,
          name: "UID",
          lastUpdate: 200,
          data: { characters: [], extraWeapons: [], extraArtifacts: [] },
        },
      },
    };

    const partitions = accountToCloud(snapshot);

    expect(
      partitions.map((partition) => [
        partition.namespace,
        partition.partitionKey,
      ])
    ).toEqual([
      ["profile.app", "0"],
      ["profile.game", "0"],
      ["profile.artifacts", "0"],
      ["profile.app", "600000001"],
      ["profile.game", "600000001"],
      ["profile.artifacts", "600000001"],
    ]);
    expect(
      partitions.filter((partition) => partition.namespace === "profile.app")
    ).toHaveLength(2);
    const weaponPayload = partitions.find(
      (partition) =>
        partition.namespace === "profile.game" && partition.partitionKey === "0"
    )?.payload as { weapons: { key: string }[] };
    expect(weaponPayload.weapons).toEqual([
      {
        id: expect.any(String),
        identity: expect.any(Object),
        key: "black_tassel",
        level: 1,
        refinement: 1,
        lock: false,
        equippedCharacterId: "amber",
      },
    ]);

    const artifactPayload = partitions.find(
      (partition) =>
        partition.namespace === "profile.artifacts" &&
        partition.partitionKey === "0"
    )?.payload as {
      artifacts: {
        id: string;
        identity: { occurrence: number };
        equippedCharacterId?: string;
      }[];
    };
    expect(artifactPayload.artifacts).toHaveLength(2);
    expect(artifactPayload.artifacts[0].equippedCharacterId).toBe("amber");
    expect(new Set(artifactPayload.artifacts.map((item) => item.id)).size).toBe(
      2
    );
    expect(
      artifactPayload.artifacts.map((item) => item.identity.occurrence)
    ).toEqual([0, 1]);

    const restored = accountFromCloud(partitions);
    expect(restored.accounts[0].name).toBe("Default");
    expect(restored.accounts[0].data.characters[0].weapon?.key).toBe(
      "black_tassel"
    );
    expect(restored.accounts[0].data.extraWeapons).toEqual([]);
    expect(restored.accounts[0].data.extraArtifacts).toHaveLength(1);
    expect(
      restored.accounts[0].data.characters[0].artifacts.flower
        ?.substatRollCounts
    ).toEqual(firstArtifact.substatRollCounts);
    expect(
      restored.accounts[0].data.extraArtifacts[0].substatRollCounts
    ).toBeUndefined();
    expect(restored.accounts[600000001].name).toBe("UID");
    expect(restored.freezesByProfileId[0].frozenArtifactIds).toEqual([
      artifactPayload.artifacts[0].id,
    ]);
    expect(restored.triageByProfileId[0]).toEqual({ triageMode: "strict" });
    expect(restored.resourcesByProfileId[0]).toEqual({ panelOpen: true });
    expect(restored.recommendationsByProfileId[0]).toEqual({
      allowPoolArtifactSteals: false,
    });
  });

  it("serializes and restores the active account selection", () => {
    const snapshot: AccountCloudSnapshot = {
      activeAccountId: 600000001,
      accounts: {
        0: {
          id: 0,
          name: "Default",
          lastUpdate: 100,
          data: { characters: [], extraWeapons: [], extraArtifacts: [] },
        },
        600000001: {
          id: 600000001,
          name: "UID",
          lastUpdate: 200,
          data: { characters: [], extraWeapons: [], extraArtifacts: [] },
        },
      },
    };

    const partitions = accountToCloud(snapshot);
    const appPayloads = new Map(
      partitions
        .filter((partition) => partition.namespace === "profile.app")
        .map((partition) => [
          partition.partitionKey,
          partition.payload as Record<string, unknown>,
        ])
    );

    expect(appPayloads.get("600000001")).toMatchObject({ isActive: true });
    expect(appPayloads.get("0")).not.toHaveProperty("isActive");
    expect(accountFromCloud(partitions)).toMatchObject({
      activeAccountId: 600000001,
    });
  });
});

describe("cloud source adapters", () => {
  it("round-trips builds without derived runtime or validation fields", () => {
    const build: Build = {
      id: "custom-build",
      characterId: "amber",
      visible: true,
      name: "Amber",
      composition: "4pc",
      artifactSet: "gladiators_finale",
      substats: [],
      sandsWeights: [],
      gobletWeights: [],
      circletWeights: [],
      normalizer: 0,
    };
    const snapshot = {
      activePresetId: "preset-a",
      deltas: [{ kind: "custom", id: build.id, value: build }],
      characterWeapons: { amber: ["black_tassel"] },
      computeOptions: { normalizeFlatStats: true },
      artifactScore: { global: { flatAtk: 1, flatHp: 2, flatDef: 3 } },
      author: "author",
      description: "description",
      updatedAt: 100,
      validationErrors: { "custom-build": ["local only"] },
      activePresetPayload: { local: true },
    } satisfies BuildsCloudSnapshot & Record<string, unknown>;

    const [partition] = buildsToCloud(snapshot);
    expect(partition).toMatchObject({
      namespace: "builds",
      partitionKey: "all",
      schemaVersion: 4,
      conflictPolicy: "explicit-choice",
    });
    expect(partition.payload).not.toHaveProperty("validationErrors");
    expect(partition.payload).not.toHaveProperty("activePresetPayload");
    expect(buildsFromCloud([partition])).toEqual({
      activePresetId: "preset-a",
      deltas: snapshot.deltas,
      characterWeapons: { amber: ["black_tassel"] },
      computeOptions: { normalizeFlatStats: true },
      artifactScore: snapshot.artifactScore,
      author: "author",
      description: "description",
      updatedAt: 100,
    });
  });

  it("treats preset-only builds as default local state for first restore", () => {
    const defaultPresetId = getDefaultBuildPresetId();
    const [partition] = buildsToCloud({
      activePresetId: defaultPresetId,
      deltas: [],
      characterWeapons: {},
      computeOptions: DEFAULT_COMPUTE_OPTIONS,
      artifactScore: { global: DEFAULT_GLOBAL_STAT_WEIGHTS },
      author: "",
      description: "",
      updatedAt: 100,
    });

    expect(partition.isDefaultState).toBe(true);
    expect(partition.payload).not.toHaveProperty("activePresetId");
    expect(buildsFromCloud([partition]).activePresetId).toBe(defaultPresetId);
  });

  it("treats empty builds with no preset selection as default local state for first restore", () => {
    const [partition] = buildsToCloud({
      activePresetId: null,
      deltas: [],
      characterWeapons: {},
      computeOptions: DEFAULT_COMPUTE_OPTIONS,
      artifactScore: { global: DEFAULT_GLOBAL_STAT_WEIGHTS },
      author: "",
      description: "",
      updatedAt: 100,
    });

    expect(partition.isDefaultState).toBe(true);
    expect(partition.payload).not.toHaveProperty("activePresetId");
    expect(buildsFromCloud([partition]).activePresetId).toBe(
      getDefaultBuildPresetId()
    );
  });

  it("reads legacy build character metadata from schema version one", () => {
    const build = customBuild();
    const restored = buildsFromCloud([
      {
        namespace: "builds",
        partitionKey: "all",
        schemaVersion: 1,
        conflictPolicy: "explicit-choice",
        payload: {
          activePresetId: null,
          deltas: [{ kind: "custom", id: build.id, value: build }],
          characterMetadata: {
            amber: {
              hidden: true,
              weaponIds: ["black_tassel"],
            },
          },
        },
      },
    ]);

    expect(restored.characterWeapons).toEqual({
      amber: ["black_tassel"],
    });
    expect(restored.deltas).toContainEqual({
      kind: "custom",
      id: build.id,
      value: expect.objectContaining({ visible: false }),
    });
  });

  it("round-trips teams without result cache fields", () => {
    const snapshot = {
      activePresetId: null,
      compDeltas: [
        {
          kind: "custom",
          id: "team-1",
          value: {
            id: "team-1",
            name: "Team",
            slots: [
              {
                charId: "amber",
                weaponId: "black_tassel",
                artifactSet: { type: "4pc", setId: "gladiators_finale" },
              },
            ],
            reactions: ["vaporize"],
          },
        },
      ],
      configsByTeamId: {
        "team-1": {
          combatOptions: { aura: "pyro" },
          charConfigs: { amber: { minEr: 120 } },
        },
      },
      author: "author",
      description: "description",
      updatedAt: 200,
      resultsByTeamId: { "team-1": { optimizationResult: {} } },
    } satisfies TeamCloudSnapshot & Record<string, unknown>;

    const partitions = teamToCloud(snapshot);
    expect(partitions).toHaveLength(1);
    expect(partitions[0]).toMatchObject({
      namespace: "teams",
      partitionKey: "all",
      schemaVersion: 11,
    });
    expect(partitions[0].payload).not.toHaveProperty("resultsByTeamId");
    expect(teamFromCloud(partitions)).toEqual({
      buffIdentityVersion: 1,
      activePresetId: null,
      compDeltas: snapshot.compDeltas,
      configsByTeamId: snapshot.configsByTeamId,
      author: "author",
      description: "description",
      updatedAt: 200,
    });
  });

  it("migrates legacy formula units restored from v1 team backups", () => {
    const snapshot: TeamCloudSnapshot = {
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {},
      author: "",
      description: "",
      updatedAt: 200,
    };
    const [legacyPartition] = teamToCloud(snapshot);
    legacyPartition.schemaVersion = 1;
    legacyPartition.payload = {
      ...legacyPartition.payload,
      configsByTeamId: {
        legacy: {
          combatOptions: {},
          damage: {
            combo: {
              id: "legacy",
              label: { en: "Legacy", zh: "旧版" },
              lines: [
                {
                  charId: "yae_miko",
                  formulaId: "yae_miko-skill",
                  count: 15,
                },
                { charId: "cyno", formulaId: "cyno-c6-bolts", count: 6 },
              ],
            },
          },
        },
      },
    };

    expect(
      teamFromCloud([legacyPartition]).configsByTeamId.legacy?.damage?.combo
        ?.lines
    ).toMatchObject([{ count: 1 }, { count: 1 }]);

    legacyPartition.schemaVersion = 2;
    expect(
      teamFromCloud([legacyPartition]).configsByTeamId.legacy?.damage?.combo
        ?.lines
    ).toMatchObject([{ count: 15 }, { count: 6 }]);
  });

  it("hydrates v2 Skirk combos through the v3 shared-stack migration", () => {
    const snapshot: TeamCloudSnapshot = {
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {},
      author: "",
      description: "",
      updatedAt: 200,
    };
    const [legacyPartition] = teamToCloud(snapshot);
    legacyPartition.schemaVersion = 2;
    legacyPartition.payload = {
      ...legacyPartition.payload,
      configsByTeamId: {
        legacy: {
          combatOptions: {},
          damage: {
            combo: {
              id: "legacy-skirk",
              label: { en: "Legacy Skirk", zh: "旧版丝柯克" },
              lines: [
                {
                  charId: "skirk",
                  formulaId: "skirk-c6-burst-coord",
                  count: 1,
                },
                {
                  charId: "skirk",
                  formulaId: "skirk-c6-normal-coord",
                  count: 4,
                },
                { charId: "furina", formulaId: "furina-burst", count: 1 },
              ],
              buffOverrides: {
                1: { removed: { 0: 1 } },
                2: { retained: { 0: 1 } },
              },
            },
          },
          investment: {
            comboOverrides: {
              "skirk|6|skirk-c6-normal-coord": 4,
            },
          } as unknown as TeamInvestmentConfig,
        },
      },
    };

    const restored = teamFromCloud([legacyPartition]).configsByTeamId.legacy;
    expect(restored.damage?.combo?.lines).toEqual([
      {
        charId: "skirk",
        formulaId: "skirk-c6-burst-coord",
        count: 1,
      },
      { charId: "furina", formulaId: "furina-burst", count: 1 },
    ]);
    expect(restored.damage?.combo?.buffOverrides).toEqual({
      1: { retained: { 0: 1 } },
    });
    expect(restored.investment?.legacyCountOverrides).toEqual({});

    legacyPartition.schemaVersion = 3;
    const current = teamFromCloud([legacyPartition]).configsByTeamId.legacy;
    expect(current.damage?.combo?.lines[1]).toMatchObject({
      formulaId: "skirk-c6-normal-coord",
      count: 4,
    });
  });

  it("omits default team config rows from the cloud payload", () => {
    const [partition] = teamToCloud({
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {
        empty: { combatOptions: {} },
        configured: { combatOptions: { aura: "pyro" } },
      },
      author: "",
      description: "",
      updatedAt: 200,
    });

    expect(partition.isDefaultState).toBe(false);
    expect(partition.payload).toMatchObject({
      configsByTeamId: {
        configured: { combatOptions: { aura: "pyro" } },
      },
    });
    expect(
      (
        partition.payload as {
          configsByTeamId: Record<string, unknown>;
        }
      ).configsByTeamId.empty
    ).toBeUndefined();
  });

  it("treats preset-only teams as default local state for first restore", () => {
    const [partition] = teamToCloud({
      activePresetId: "preset-a",
      compDeltas: [],
      configsByTeamId: { empty: { combatOptions: {} } },
      author: "preset author",
      description: "preset description",
      updatedAt: 200,
    });

    expect(partition.isDefaultState).toBe(true);
  });

  it("treats fully cleared teams as default local state for first restore", () => {
    const [partition] = teamToCloud({
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {},
      author: "",
      description: "",
      updatedAt: 200,
    });

    expect(partition.isDefaultState).toBe(true);
    expect(partition.payload).toMatchObject({
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {},
    });
  });

  it("does not treat user-authored empty team metadata as default state", () => {
    const [partition] = teamToCloud({
      activePresetId: null,
      compDeltas: [],
      configsByTeamId: {},
      author: "local author",
      description: "",
      updatedAt: 200,
    });

    expect(partition.isDefaultState).toBe(false);
  });

  it("round-trips combined character, weapon, and artifact tier lists", () => {
    const characterSnapshot: CharacterTierListSnapshot = {
      activeTierListId: 1,
      nextId: 3,
      updatedAt: 300,
      tierLists: {
        1: tierList(1, { linkedAccountId: 0 }),
        2: tierList(2, { linkedAccountId: null }),
      },
    };
    const genericSnapshot: GenericTierListSnapshot = {
      activeTierListId: 1,
      nextId: 2,
      updatedAt: 400,
      tierLists: { 1: tierList(1) },
    };

    const partitions = tiersToCloud({
      character: characterSnapshot,
      weapon: genericSnapshot,
      artifact: genericSnapshot,
    });
    expect(partitions).toHaveLength(1);
    expect(partitions[0]).toMatchObject({
      namespace: "tiers",
      partitionKey: "all",
    });
    expect(tiersFromCloud(partitions).character.tierLists[1]).toEqual(
      characterSnapshot.tierLists[1]
    );
    expect(tiersFromCloud(partitions).weapon.tierLists[1]).toEqual(
      genericSnapshot.tierLists[1]
    );
    expect(tiersFromCloud(partitions).artifact.tierLists[1]).toEqual(
      genericSnapshot.tierLists[1]
    );
  });

  it("treats untouched tier-list defaults as default local state for first restore", () => {
    const defaultCharacter: CharacterTierListSnapshot = {
      activeTierListId: 1,
      nextId: 2,
      updatedAt: 300,
      tierLists: {
        1: {
          id: 1,
          tierAssignments: {},
          tierCustomization: {},
          customTitle: "",
          author: "",
          description: "",
          linkedAccountId: null,
        },
      },
    };
    const defaultGeneric: GenericTierListSnapshot = {
      activeTierListId: 1,
      nextId: 2,
      updatedAt: 400,
      tierLists: {
        1: {
          id: 1,
          tierAssignments: {},
          tierCustomization: {},
          customTitle: "",
          author: "",
          description: "",
        },
      },
    };

    const [partition] = tiersToCloud({
      character: defaultCharacter,
      weapon: defaultGeneric,
      artifact: defaultGeneric,
    });

    expect(partition.isDefaultState).toBe(true);
  });

  it("creates verifiable cloud payload envelopes", async () => {
    const [partition] = buildsToCloud({
      activePresetId: null,
      deltas: [],
      characterWeapons: {},
      computeOptions: {},
      artifactScore: { global: { flatAtk: 1, flatHp: 2, flatDef: 3 } },
      author: "",
      description: "",
      updatedAt: 100,
    });
    const envelope = await createEnvelope(partition, {
      rev: "rev-test",
      createdAt: 1,
    });
    expect(envelope.contentHash).toMatch(/^sha256:/);
    await expect(verifyEnvelopePayload(envelope)).resolves.toBe(true);
  });
});

function artifact(id: string): ArtifactData {
  return {
    id,
    setKey: "gladiators_finale",
    slotKey: "flower",
    level: 20,
    rarity: 5,
    mainStatKey: "hp",
    lock: false,
    substats: { cr: 3.9, cd: 7.8 },
  };
}

function customBuild(): Build {
  return {
    id: "custom-build",
    characterId: "amber",
    visible: true,
    name: "Custom",
    composition: "4pc",
    artifactSet: "gladiators_finale",
    substats: [],
    sandsWeights: [],
    gobletWeights: [],
    circletWeights: [],
    normalizer: 0,
  };
}

function tierList(id: number): GenericTierListSnapshot["tierLists"][number];
function tierList<TExtra extends object>(
  id: number,
  extra: TExtra
): GenericTierListSnapshot["tierLists"][number] & TExtra;
function tierList<TExtra extends object>(id: number, extra?: TExtra) {
  return {
    id,
    tierAssignments: {
      amber: { tier: "A" as const, position: 0 },
    },
    tierCustomization: {
      A: { displayName: "A", hidden: false },
    },
    customTitle: `List ${id}`,
    author: "author",
    description: "description",
    ...(extra ?? {}),
  };
}
