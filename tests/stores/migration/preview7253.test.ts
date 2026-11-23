import { afterEach, describe, expect, it } from "vitest";
import { getLocalCloudSnapshots } from "@/contexts/backup/storeAdapters";
import {
  getBuffInstanceKey,
  ScalingBuff,
  StatBuff,
} from "@/domain/combat/damage/core/statBuff";
import type { BuffActivationMap } from "@/domain/combat/damage/types";
import type { TeamSetupConfig } from "@/domain/team/types";
import {
  teamFromCloud,
  teamToCloud,
} from "@/services/backup/adapters/teamAdapter";
import { useTeamResultCacheStore } from "@/stores/useTeamResultCacheStore";
import { useTeamStore } from "@/stores/useTeamStore";

function toast(scale: number, opener: boolean) {
  return getBuffInstanceKey(
    new ScalingBuff(
      {
        type: "character",
        id: "danica",
        origin: "C2",
        triggers: ["E"],
        ...(opener ? {} : { maxStacks: 5 }),
      },
      {
        receiver: opener ? "self" : "team",
        ...(opener ? {} : { charId: "danica" }),
        filter: { reactions: ["stellarConduct"] },
      },
      [],
      "atk",
      "baseDmg",
      scale
    ),
    "danica"
  );
}

function decree(refinement: number, enhanced: boolean, provider = "beidou") {
  const value = [0.2, 0.25, 0.3, 0.35, 0.4][refinement - 1];
  return getBuffInstanceKey(
    new StatBuff(
      {
        type: "weapon",
        id: "torrents_of_spring",
        origin: `R${refinement}`,
        noStackId: "torrents-of-spring-decree",
        triggers: enhanced
          ? ["electro-hit", "stellarConduct"]
          : ["electro-hit"],
      },
      { receiver: "teamOnField", filter: { reactions: ["stellarConduct"] } },
      [{ key: "reactionDmg%", value: value * (enhanced ? 2 : 1) }]
    ),
    provider
  );
}

function fixture() {
  const buffs: BuffActivationMap = {
    [toast(3.5, false)]: { 0: 0, 1: 0.5 },
    [toast(3.5, true)]: { 0: 0.25 },
    opaque: { 0: 0.7 },
  };
  for (let refinement = 1; refinement <= 5; refinement++) {
    for (const provider of ["beidou", "razor"]) {
      buffs[decree(refinement, false, provider)] = { 0: 0, 1: 0.5 };
    }
  }
  const config: TeamSetupConfig = {
    combatOptions: { danica: "battle" },
    damage: {
      combo: {
        id: "authored",
        label: { en: "Saved", zh: "保存" },
        lines: [{ charId: "danica", formulaId: "danica-e2-first", count: 4 }],
        buffOverrides: { 0: buffs },
      },
    },
    investment: { legacyCountOverrides: { "danica|2|danica-e2-first": 7 } },
  };
  return {
    activePresetId: null,
    compDeltas: [
      {
        kind: "custom" as const,
        id: "saved",
        value: {
          id: "saved",
          name: "Saved",
          reactions: [],
          slots: [
            {
              charId: "danica",
              weaponId: "torrents_of_spring",
              artifactSet: null,
            },
            {
              charId: "beidou",
              weaponId: "torrents_of_spring",
              artifactSet: null,
            },
            { charId: "qiqi", weaponId: null, artifactSet: null },
          ],
        },
      },
    ],
    configsByTeamId: { saved: config },
    author: "Player",
    description: "Authored",
    updatedAt: 123,
  };
}

function expectMigrated(config: TeamSetupConfig) {
  const buffs = config.damage!.combo!.buffOverrides![0];
  expect(buffs[toast(5, false)]).toEqual({ 0: 0, 1: 0.5 });
  expect(buffs[toast(5, true)]).toEqual({ 0: 0.25 });
  expect(buffs).not.toHaveProperty(toast(3.5, false));
  expect(buffs).not.toHaveProperty(toast(3.5, true));
  for (let refinement = 1; refinement <= 5; refinement++) {
    for (const provider of ["beidou", "razor"]) {
      expect(buffs[decree(refinement, false, provider)]).toEqual({
        0: 0,
        1: 0.5,
      });
      expect(buffs[decree(refinement, true, provider)]).toEqual({
        0: 0,
        1: 0.5,
      });
    }
  }
  expect(buffs.opaque).toEqual({ 0: 0.7 });
  expect(config.damage!.combo!.lines[0].count).toBe(4);
  expect(config.investment!.legacyCountOverrides).toEqual({
    "danica|2|danica-e2-first": 7,
  });
}

afterEach(() => {
  useTeamStore.getState().clearTeams();
  localStorage.removeItem("team-builder-storage");
  localStorage.removeItem("team-result-cache");
});

describe("7.2.53 authored buff activation migration", () => {
  it("hydrates realistic pre-change v27 configs and retains current-key collisions", async () => {
    const state = fixture();
    localStorage.setItem(
      "team-builder-storage",
      JSON.stringify({ version: 27, state })
    );
    await useTeamStore.persist.rehydrate();
    expectMigrated(useTeamStore.getState().configsByTeamId.saved);
    expect(
      JSON.parse(localStorage.getItem("team-builder-storage")!).version
    ).toBe(28);

    state.configsByTeamId.saved.damage!.combo!.buffOverrides![0][
      toast(5, true)
    ] = { 0: 0.9 };
    state.configsByTeamId.saved.damage!.combo!.buffOverrides![0][
      decree(1, true)
    ] = { 0: 0.3 };
    useTeamStore
      .getState()
      .replaceSourceState(JSON.parse(JSON.stringify(state)));
    const buffs =
      useTeamStore.getState().configsByTeamId.saved.damage!.combo!
        .buffOverrides![0];
    expect(buffs[toast(5, true)]).toEqual({ 0: 0.9 });
    expect(buffs[decree(1, true)]).toEqual({ 0: 0.3 });
  });

  it("migrates serialized source imports and cloud v9 once, preserving deletion on current round trips", async () => {
    useTeamStore
      .getState()
      .replaceSourceState(JSON.parse(JSON.stringify(fixture())));
    expectMigrated(useTeamStore.getState().configsByTeamId.saved);
    const old = {
      ...teamToCloud(fixture())[0],
      schemaVersion: 9,
      payload: fixture(),
    };
    const restored = teamFromCloud([old]);
    expectMigrated(restored.configsByTeamId.saved);
    useTeamStore.getState().replaceSourceState(restored);
    const snapshot = structuredClone(getLocalCloudSnapshots().teams);
    delete snapshot.configsByTeamId.saved.damage!.combo!.buffOverrides![0][
      decree(1, true)
    ];
    const exported = teamToCloud(snapshot);
    expect(exported[0].schemaVersion).toBe(10);
    const current = teamFromCloud(exported);
    useTeamStore.getState().replaceSourceState(current);
    await useTeamStore.persist.rehydrate();
    const buffs =
      useTeamStore.getState().configsByTeamId.saved.damage!.combo!
        .buffOverrides![0];
    expect(buffs).not.toHaveProperty(decree(1, true));
    expect(buffs[decree(1, false)]).toEqual({ 0: 0, 1: 0.5 });
    expect(
      teamToCloud(getLocalCloudSnapshots().teams)[0].payload.configsByTeamId
        .saved.damage!.combo!.buffOverrides![0]
    ).not.toHaveProperty(decree(1, true));
  });

  it("invalidates pre-change derived results through public hydration", async () => {
    localStorage.setItem(
      "team-result-cache",
      JSON.stringify({
        version: 11,
        state: {
          resultsByTeamId: { saved: { investmentResult: { stale: true } } },
        },
      })
    );
    await useTeamResultCacheStore.persist.rehydrate();
    expect(useTeamResultCacheStore.getState().resultsByTeamId).toEqual({});
  });
});
