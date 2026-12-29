import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MIN_SCORE_DIFF,
  DEFAULT_TIER_THRESHOLDS,
} from "@/domain/game-account/resourceTips";
import { DEFAULT_SCORE_UP_SETTINGS } from "@/domain/game-account/scoreUpSettings";
import { DEFAULT_TRIAGE_SETTINGS } from "@/domain/game-account/triage/constants";
import type { AccountData, CharacterData } from "@/domain/models";
import { applyAccountImport } from "@/stores/applyAccountImport";
import { migrateAccountStore } from "@/stores/migration/account";
import { useAccountScoreCacheStore } from "@/stores/useAccountScoreCacheStore";
import { useAccountStore } from "@/stores/useAccountStore";
import { useAchievementStore } from "@/stores/useAchievementStore";
import { useFreezeStore } from "@/stores/useFreezeStore";
import {
  getActiveResourceRecSettings,
  useResourceRecStore,
} from "@/stores/useResourceRecStore";
import {
  getActiveScoreUpSettings,
  useScoreUpSettingsStore,
} from "@/stores/useScoreUpSettingsStore";
import { useTierStore } from "@/stores/useTierStore";
import {
  getActiveTriageSettings,
  useTriageStore,
} from "@/stores/useTriageStore";
import { createArtifactData, createArtifactScoreResult } from "../fixtures";

// Reset store before each test
beforeEach(() => {
  useAccountStore.getState().clearAccounts();
  useAccountScoreCacheStore.getState().clearAllScores();
  const triageSettings = structuredClone(DEFAULT_TRIAGE_SETTINGS);
  useTriageStore.setState({
    settingsByProfileId: {
      0: triageSettings,
    },
  });
  const resourceSettings = {
    thresholds: { ...DEFAULT_TIER_THRESHOLDS },
    minScoreDiff: structuredClone(DEFAULT_MIN_SCORE_DIFF),
    panelOpen: false,
    showCraft: true,
    showReroll: true,
    showLevelup: true,
  };
  useResourceRecStore.setState({
    settingsByProfileId: {
      0: structuredClone(resourceSettings),
    },
  });
  useScoreUpSettingsStore.setState({
    settingsByProfileId: {
      0: structuredClone(DEFAULT_SCORE_UP_SETTINGS),
    },
  });
  useFreezeStore.setState({
    frozenTeamLoadouts: {},
    frozenTeams: {},
    reuseMode: "sameChar",
    frozenArtifactIds: [],
    freezesByProfileId: {
      0: {
        frozenTeamLoadouts: {},
        reuseMode: "sameChar",
        frozenArtifactIds: [],
      },
    },
  });
  useTierStore.setState({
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
    activeTierListId: 1,
    nextId: 2,
    showWeapons: true,
    showTravelers: false,
    showManekin: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

// Helper to create sample account data
function createSampleAccountData(
  overrides: Partial<AccountData> = {}
): AccountData {
  return {
    characters: [],
    extraArtifacts: [],
    extraWeapons: [],
    ...overrides,
  };
}

// Helper to create sample character data
function createSampleCharacter(
  overrides: Partial<CharacterData> = {}
): CharacterData {
  return {
    key: "kaedehara_kazuha",
    constellation: 0,
    level: 90,
    talent: { auto: 10, skill: 10, burst: 10 },
    artifacts: {},
    ...overrides,
  };
}

describe("useAccountStore", () => {
  describe("initial state", () => {
    it("starts with null activeAccountId", () => {
      const state = useAccountStore.getState();
      expect(state.activeAccountId).toBeNull();
    });

    it("starts with empty accounts object", () => {
      const state = useAccountStore.getState();
      expect(state.accounts).toEqual({});
    });
  });

  describe("addOrUpdateAccount", () => {
    it("adds initial account data", () => {
      const data = createSampleAccountData({
        characters: [createSampleCharacter()],
      });

      useAccountStore.getState().addOrUpdateAccount(0, { data });

      const state = useAccountStore.getState();
      expect(state.accounts[0].data).toEqual(data);
      expect(state.accounts[0].data.characters.length).toBe(1);
      expect(state.activeAccountId).toBe(0);
    });

    it("replaces existing account data", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData({
          characters: [createSampleCharacter({ key: "venti" })],
        }),
      });

      const newData = createSampleAccountData({
        characters: [
          createSampleCharacter({ key: "kaedehara_kazuha" }),
          createSampleCharacter({ key: "xingqiu" }),
        ],
      });
      useAccountStore.getState().addOrUpdateAccount(0, { data: newData });

      const state = useAccountStore.getState();
      expect(state.accounts[0].data.characters.length).toBe(2);
      expect(state.accounts[0].data.characters[0].key).toBe("kaedehara_kazuha");
    });
  });

  describe("applyAccountImport", () => {
    it("replaces achievements only when the import section is present", () => {
      const data = createSampleAccountData();
      useAchievementStore.getState().replaceEarnedIds(0, [101]);

      applyAccountImport({ accountId: 0, data });
      expect(useAchievementStore.getState().earnedIdsByProfileId[0]).toEqual([
        101,
      ]);

      applyAccountImport({
        accountId: 0,
        data,
        earnedAchievementIds: [],
      });
      expect(useAchievementStore.getState().earnedIdsByProfileId[0]).toEqual(
        []
      );
    });

    it("stamps imports with the current time", () => {
      const now = new Date("2026-04-28T12:00:00Z");
      vi.useFakeTimers();
      vi.setSystemTime(now);

      const data = createSampleAccountData({
        characters: [createSampleCharacter()],
      });

      applyAccountImport({ accountId: 0, data, name: "Default" });

      expect(useAccountStore.getState().accounts[0].lastUpdate).toBe(
        now.getTime()
      );
    });

    it("preserves an explicit import timestamp", () => {
      const importedAt = 1_777_777_777_000;
      const data = createSampleAccountData();

      applyAccountImport({
        accountId: 0,
        data,
        lastUpdate: importedAt,
      });

      expect(useAccountStore.getState().accounts[0].lastUpdate).toBe(
        importedAt
      );
    });

    it("starts a new profile from default view settings", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData(),
      });
      useAccountStore.getState().setActiveAccount(0);
      useTriageStore.getState().updateSettings({ mainStatThreshold: 88 });
      useResourceRecStore.getState().setPanelOpen(true);
      useScoreUpSettingsStore.getState().setAllowPoolArtifactSteals(false);

      const result = applyAccountImport({
        accountId: 800000001,
        data: createSampleAccountData(),
        name: "Main",
        setAsActive: 800000001,
      });

      expect(result).toEqual({});
      expect(
        useTriageStore.getState().settingsByProfileId[800000001]
      ).toBeUndefined();
      expect(
        useResourceRecStore.getState().settingsByProfileId[800000001]
      ).toBeUndefined();
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[800000001]
      ).toBeUndefined();
      expect(getActiveTriageSettings()).toEqual(DEFAULT_TRIAGE_SETTINGS);
      expect(getActiveResourceRecSettings().panelOpen).toBe(false);
      expect(getActiveScoreUpSettings()).toEqual(DEFAULT_SCORE_UP_SETTINGS);
    });

    it("does not materialize default settings for a new profile", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData(),
      });
      useAccountStore.getState().setActiveAccount(0);

      const result = applyAccountImport({
        accountId: 800000002,
        data: createSampleAccountData(),
        setAsActive: 800000002,
      });

      expect(result).toEqual({});
      expect(
        useTriageStore.getState().settingsByProfileId[800000002]
      ).toBeUndefined();
      expect(
        useResourceRecStore.getState().settingsByProfileId[800000002]
      ).toBeUndefined();
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[800000002]
      ).toBeUndefined();
      expect(getActiveTriageSettings()).toEqual(DEFAULT_TRIAGE_SETTINGS);
      expect(getActiveResourceRecSettings().thresholds).toEqual(
        DEFAULT_TIER_THRESHOLDS
      );
      expect(getActiveScoreUpSettings()).toEqual(DEFAULT_SCORE_UP_SETTINGS);
    });

    it("does not overwrite settings when importing into an existing profile", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData(),
      });
      useAccountStore.getState().addOrUpdateAccount(800000003, {
        data: createSampleAccountData(),
      });
      useAccountStore.getState().setActiveAccount(0);
      useTriageStore.getState().updateSettings({ mainStatThreshold: 90 });
      useResourceRecStore.getState().setPanelOpen(true);
      useScoreUpSettingsStore.getState().setAllowPoolArtifactSteals(false);
      useTriageStore.setState((state) => ({
        settingsByProfileId: {
          ...state.settingsByProfileId,
          800000003: {
            ...structuredClone(DEFAULT_TRIAGE_SETTINGS),
            mainStatThreshold: 70,
          },
        },
      }));
      useResourceRecStore.setState((state) => ({
        settingsByProfileId: {
          ...state.settingsByProfileId,
          800000003: {
            thresholds: { ...DEFAULT_TIER_THRESHOLDS },
            minScoreDiff: structuredClone(DEFAULT_MIN_SCORE_DIFF),
            panelOpen: false,
            showCraft: true,
            showReroll: true,
            showLevelup: true,
          },
        },
      }));
      useScoreUpSettingsStore.setState((state) => ({
        settingsByProfileId: {
          ...state.settingsByProfileId,
          800000003: {
            ...structuredClone(DEFAULT_SCORE_UP_SETTINGS),
            allowPoolArtifactSteals: true,
            luckExpectationByTier: {
              ...DEFAULT_SCORE_UP_SETTINGS.luckExpectationByTier,
              S: "cautious",
            },
          },
        },
      }));

      const result = applyAccountImport({
        accountId: 800000003,
        data: createSampleAccountData(),
        setAsActive: 800000003,
      });

      expect(result).toEqual({});
      expect(
        useTriageStore.getState().settingsByProfileId[800000003]
          .mainStatThreshold
      ).toBe(70);
      expect(
        useResourceRecStore.getState().settingsByProfileId[800000003].panelOpen
      ).toBe(false);
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[800000003]
          .allowPoolArtifactSteals
      ).toBe(true);
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[800000003]
          .luckExpectationByTier.S
      ).toBe("cautious");
    });

    it("promotes profile-scoped state before activating a UID import", () => {
      const sourceArtifact = createArtifactData({
        id: "old-artifact",
        slotKey: "flower",
      });
      const promotedArtifact = createArtifactData({
        id: "new-artifact",
        slotKey: "flower",
      });
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData({ extraArtifacts: [sourceArtifact] }),
      });
      useAccountStore.getState().setActiveAccount(0);
      useTriageStore.getState().updateSettings({ mainStatThreshold: 91 });
      useResourceRecStore.getState().setPanelOpen(true);
      useScoreUpSettingsStore.getState().setAllowPoolArtifactSteals(false);
      useFreezeStore.setState({
        frozenTeamLoadouts: {
          "team-1": {
            frozenCharIds: ["hu_tao"],
            artifactIdsByChar: { hu_tao: { flower: "old-artifact" } },
          },
        },
        frozenTeams: {},
        reuseMode: "forceReuse",
        frozenArtifactIds: ["old-artifact"],
        freezesByProfileId: {
          0: {
            frozenTeamLoadouts: {
              "team-1": {
                frozenCharIds: ["hu_tao"],
                artifactIdsByChar: { hu_tao: { flower: "old-artifact" } },
              },
            },
            reuseMode: "forceReuse",
            frozenArtifactIds: ["old-artifact"],
          },
        },
      });
      useTierStore.getState().linkAccount(1, 0);

      const result = applyAccountImport({
        accountId: 0,
        data: createSampleAccountData({ extraArtifacts: [promotedArtifact] }),
        setAsActive: 800000001,
        promoteToId: 800000001,
        artifactIdMap: new Map([["old-artifact", "new-artifact"]]),
      });

      expect(result).toEqual({});
      expect(useAccountStore.getState().accounts[0]).toBeUndefined();
      expect(useAccountStore.getState().accounts[800000001]).toBeDefined();
      expect(useAccountStore.getState().activeAccountId).toBe(800000001);
      expect(useTriageStore.getState().settingsByProfileId[0]).toBeUndefined();
      expect(
        useTriageStore.getState().settingsByProfileId[800000001]
          .mainStatThreshold
      ).toBe(91);
      expect(getActiveTriageSettings().mainStatThreshold).toBe(91);
      expect(
        useResourceRecStore.getState().settingsByProfileId[0]
      ).toBeUndefined();
      expect(
        useResourceRecStore.getState().settingsByProfileId[800000001].panelOpen
      ).toBe(true);
      expect(getActiveResourceRecSettings().panelOpen).toBe(true);
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[0]
      ).toBeUndefined();
      expect(
        useScoreUpSettingsStore.getState().settingsByProfileId[800000001]
          .allowPoolArtifactSteals
      ).toBe(false);
      expect(getActiveScoreUpSettings().allowPoolArtifactSteals).toBe(false);
      expect(useFreezeStore.getState().freezesByProfileId[0]).toBeUndefined();
      expect(
        useFreezeStore.getState().freezesByProfileId[800000001]
          .frozenArtifactIds
      ).toEqual(["new-artifact"]);
      expect(
        useFreezeStore.getState().freezesByProfileId[800000001]
          .frozenTeamLoadouts["team-1"].artifactIdsByChar.hu_tao.flower
      ).toBe("new-artifact");
      expect(
        useFreezeStore.getState().getFrozenTeam("team-1")?.artifactsByChar
          .hu_tao.flower?.id
      ).toBe("new-artifact");
      expect(useTierStore.getState().findTierListByAccount(0)).toBeNull();
      expect(useTierStore.getState().findTierListByAccount(800000001)).toBe(1);
    });
  });

  describe("setActiveAccount", () => {
    it("sets the active account ID", () => {
      useAccountStore
        .getState()
        .addOrUpdateAccount(123456789, { data: createSampleAccountData() });
      useAccountStore.getState().setActiveAccount(123456789);

      const state = useAccountStore.getState();
      expect(state.activeAccountId).toBe(123456789);
    });
  });

  describe("promoteToUid", () => {
    it("renames storage key, id field, and updates activeAccountId", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData({
          characters: [createSampleCharacter()],
        }),
      });
      useAccountStore.getState().setActiveAccount(0);

      useAccountStore.getState().promoteToUid(0, 800000001);

      const state = useAccountStore.getState();
      expect(state.accounts[800000001]).toBeDefined();
      expect(state.accounts[800000001].id).toBe(800000001);
      expect(state.accounts[0]).toBeUndefined();
      expect(state.activeAccountId).toBe(800000001);
    });
  });

  describe("clearAccounts", () => {
    it("clears accounts dictionary", () => {
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData({
          characters: [createSampleCharacter()],
        }),
      });

      useAccountStore.getState().clearAccounts();

      const state = useAccountStore.getState();
      expect(state.accounts).toEqual({});
      expect(state.activeAccountId).toBeNull();
    });
  });
});

// ─── Score staleness tests ────────────────────────────────────────────────────

describe("account score cache integration", () => {
  const sampleData = createSampleAccountData({
    characters: [
      createSampleCharacter({ key: "hu_tao" }),
      createSampleCharacter({ key: "xiangling" }),
      createSampleCharacter({ key: "xingqiu" }),
    ],
  });

  beforeEach(() => {
    useAccountStore.getState().addOrUpdateAccount(1, { data: sampleData });
    useAccountStore.getState().setActiveAccount(1);
    // addOrUpdateAccount marks profile 1 stale; clear it for targeted tests.
    useAccountScoreCacheStore.getState().setScores(1, {
      hu_tao: null,
      xiangling: null,
      xingqiu: null,
    });
  });

  describe("invalidateScores", () => {
    it("marks all stale when called without args", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1);
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toBe(true);
    });

    it("marks specific characters stale", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual(["hu_tao"]);
    });

    it("accumulates multiple per-character invalidations", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      useAccountScoreCacheStore.getState().invalidateScores(1, ["xiangling"]);
      const stale =
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1];
      expect(stale).toEqual(expect.arrayContaining(["hu_tao", "xiangling"]));
      expect((stale as string[]).length).toBe(2);
    });

    it("deduplicates repeated invalidation of same character", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual(["hu_tao"]);
    });

    it("per-character invalidation is no-op when already fully stale", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1); // all stale
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toBe(true);
    });

    it("global invalidation overrides per-character list", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1, ["hu_tao"]);
      useAccountScoreCacheStore.getState().invalidateScores(1); // all stale
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toBe(true);
    });

    it("global invalidation marks every cached profile", () => {
      useAccountScoreCacheStore.getState().setScores(2, { raiden: null });

      useAccountScoreCacheStore
        .getState()
        .invalidateScores(undefined, ["hu_tao"]);

      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual(["hu_tao"]);
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[2]
      ).toEqual(["hu_tao"]);
    });
  });

  describe("mergeScores", () => {
    it("merges partial scores with existing", () => {
      const mockScore = createArtifactScoreResult();
      useAccountScoreCacheStore.getState().mergeScores(1, {
        hu_tao: mockScore,
      });
      const scores = useAccountScoreCacheStore.getState().scoresByProfileId[1];
      expect(scores.hu_tao).toEqual(mockScore);
      // Other scores preserved
      expect(scores.xiangling).toBeNull();
      expect(scores.xingqiu).toBeNull();
    });

    it("clears per-character staleness only for scored characters", () => {
      useAccountScoreCacheStore
        .getState()
        .invalidateScores(1, ["hu_tao", "xiangling"]);
      useAccountScoreCacheStore.getState().mergeScores(1, {
        hu_tao: createArtifactScoreResult(),
      });
      // hu_tao cleared, xiangling remains stale
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual(["xiangling"]);
    });

    it("clears full staleness (true) to empty after scoring", () => {
      useAccountScoreCacheStore.getState().invalidateScores(1); // true
      useAccountScoreCacheStore.getState().mergeScores(1, {
        hu_tao: createArtifactScoreResult(),
        xiangling: null,
        xingqiu: null,
      });
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual([]);
    });

    it("is a no-op on empty stale list", () => {
      const before =
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1];
      useAccountScoreCacheStore.getState().mergeScores(1, { hu_tao: null });
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual(before);
    });
  });

  describe("addOrUpdateAccount", () => {
    it("marks all stale when data changes", () => {
      // Clear staleness first
      useAccountScoreCacheStore.getState().setScores(1, {});
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual([]);

      // Update with new data object → marks all stale
      const newData = createSampleAccountData({
        characters: [createSampleCharacter({ key: "venti" })],
      });
      useAccountStore.getState().addOrUpdateAccount(1, { data: newData });
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toBe(true);
    });

    it("does not change staleness when data is same reference", () => {
      // Clear staleness
      useAccountScoreCacheStore.getState().setScores(1, {});
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual([]);

      // Same data reference → no stale change
      const existingData = useAccountStore.getState().accounts[1].data;
      useAccountStore.getState().addOrUpdateAccount(1, { data: existingData });
      expect(
        useAccountScoreCacheStore.getState().staleScoreCharIdsByProfileId[1]
      ).toEqual([]);
    });

    it("renames score cache when profile 0 is promoted to a UID", () => {
      useAccountScoreCacheStore.getState().setScores(0, {
        hu_tao: createArtifactScoreResult(),
      });
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: createSampleAccountData(),
      });

      useAccountStore.getState().promoteToUid(0, 800000001);

      expect(
        useAccountScoreCacheStore.getState().scoresByProfileId[0]
      ).toBeUndefined();
      expect(
        useAccountScoreCacheStore.getState().scoresByProfileId[800000001].hu_tao
      ).toBeDefined();
    });

    it("removes score cache when account profiles are deleted or cleared", () => {
      useAccountScoreCacheStore.getState().setScores(1, {
        hu_tao: createArtifactScoreResult(),
      });

      useAccountStore.getState().deleteAccount(1);
      expect(
        useAccountScoreCacheStore.getState().scoresByProfileId[1]
      ).toBeUndefined();

      useAccountStore.getState().addOrUpdateAccount(2, {
        data: createSampleAccountData(),
      });
      useAccountScoreCacheStore.getState().setScores(2, { raiden: null });
      useAccountStore.getState().clearAccounts();

      expect(useAccountScoreCacheStore.getState().scoresByProfileId).toEqual(
        {}
      );
    });
  });
});

// ─── Migration tests ──────────────────────────────────────────────────────────
// These verify that persisted data from before the multi-account refactor
// (commit 9c3f53ead0a5c85f3f0ce661f9195fbf366fd1e0 and earlier) is correctly
// migrated to the current source-data-only account format.

describe("migrateAccountStore", () => {
  const sampleAccountData: AccountData = {
    characters: [
      {
        key: "hu_tao",
        level: 90,
        constellation: 1,
        talent: { auto: 10, skill: 10, burst: 8 },
        artifacts: {},
      },
    ],
    extraArtifacts: [],
    extraWeapons: [],
  };

  it("hydrates v8 equipment and inventory without inventing exact substat counts", async () => {
    const flower = createArtifactData({
      rarity: 4,
      setKey: "instructor",
      level: 16,
      totalRolls: 7,
      substats: { em: 35, def: 15, "hp%": 10.72, cd: 4.35 },
    });
    const data: AccountData = {
      ...sampleAccountData,
      characters: [
        { ...sampleAccountData.characters[0], artifacts: { flower } },
      ],
      extraArtifacts: [{ ...flower, id: "spare-flower" }],
    };
    window.localStorage.setItem(
      "genshin-account-storage",
      JSON.stringify({
        version: 8,
        state: {
          accounts: { 0: { id: 0, name: "Default", lastUpdate: 100, data } },
          activeAccountId: 0,
        },
      })
    );
    await useAccountStore.persist.rehydrate();
    expect(useAccountStore.getState().accounts[0].data).toEqual(data);
  });

  it.each([
    [9, "默认账号"],
    [10, "默认档案"],
  ] as const)(
    "repairs v%i UID labels without combining inventories or changing selection",
    async (version, name) => {
      const uid = 800000001;
      const unbound = {
        id: 0,
        name: "默认账号",
        lastUpdate: 100,
        data: sampleAccountData,
      };
      const bound = {
        id: uid,
        name,
        lastUpdate: 200,
        data: createSampleAccountData(),
      };
      window.localStorage.setItem(
        "genshin-account-storage",
        JSON.stringify({
          version,
          state: {
            accounts: { 0: unbound, [uid]: bound },
            activeAccountId: uid,
          },
        })
      );
      await useAccountStore.persist.rehydrate();
      expect(useAccountStore.getState().accounts).toEqual({
        0: unbound,
        [uid]: { ...bound, name: String(uid) },
      });
      expect(useAccountStore.getState().activeAccountId).toBe(uid);
      useAccountStore
        .getState()
        .addOrUpdateAccount(uid, { ...bound, name: "Default Account" });
      expect(useAccountStore.getState().accounts[uid].name).toBe(String(uid));
    }
  );

  describe("v0 / v1 → current (old single-account format)", () => {
    it("migrates v1 data with a UID to a UID-keyed account", () => {
      const persisted = {
        accountData: sampleAccountData,
        scores: { hu_tao: { subScore: 42, mainScore: 10, totalScore: 52 } },
        lastUid: "800000000",
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 1);

      expect(result.accounts["800000000"]).toBeDefined();
      expect(result.accounts[800000000].id).toBe(800000000);
      expect(result.accounts[800000000].name).toBe("800000000");
      expect(result.accounts[800000000].data).toEqual(sampleAccountData);
      expect(result.activeAccountId).toBe(800000000);
      // No uid field on the account
      expect(
        (result.accounts[800000000] as Record<string, unknown>).uid
      ).toBeUndefined();
      expect(
        (result.accounts[800000000] as Record<string, unknown>).scores
      ).toBeUndefined();
    });

    it("migrates v1 data without a UID to a 'default' account", () => {
      const persisted = {
        accountData: sampleAccountData,
        scores: {},
        lastUid: "",
        isScoresStale: true,
      };

      const result = migrateAccountStore(persisted, 1);

      expect(result.accounts[0]).toBeDefined();
      expect(result.accounts[0].id).toBe(0);
      expect(result.accounts[0].name).toBe("Default Account");
      expect(result.accounts[0].data).toEqual(sampleAccountData);
      expect(result.activeAccountId).toBe(0);
      expect(
        (result.accounts[0] as Record<string, unknown>).scores
      ).toBeUndefined();
    });

    it("migrates v0 data identically to v1", () => {
      const persisted = {
        accountData: sampleAccountData,
        scores: {},
        lastUid: "700000001",
        isScoresStale: false,
      };

      const v0Result = migrateAccountStore(persisted, 0);
      const v1Result = migrateAccountStore(persisted, 1);

      expect(v0Result.accounts["700000001"]).toBeDefined();
      expect(v0Result.activeAccountId).toBe(v1Result.activeAccountId);
    });

    it("returns empty accounts when v1 data has no accountData", () => {
      const persisted = { accountData: null, scores: {}, lastUid: "" };

      const result = migrateAccountStore(persisted, 1);

      expect(result.accounts).toEqual({});
      expect(result.activeAccountId).toBeNull();
    });

    it("returns empty accounts when v0 data has no accountData", () => {
      const result = migrateAccountStore({}, 0);

      expect(result.accounts).toEqual({});
      expect(result.activeAccountId).toBeNull();
    });
  });

  describe("v2 → current (multi-account with separate uid field)", () => {
    it("strips uid field when uid matches storage key", () => {
      const persisted = {
        accounts: {
          "800000000": {
            id: "800000000",
            uid: "800000000",
            name: "Main",
            data: sampleAccountData,
            scores: {},
            lastUpdate: 1000,
          },
        },
        activeAccountId: "800000000",
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 2);

      expect(result.accounts["800000000"]).toBeDefined();
      expect(result.accounts[800000000].id).toBe(800000000);
      expect(
        (result.accounts[800000000] as Record<string, unknown>).uid
      ).toBeUndefined();
      expect(
        (result.accounts[800000000] as Record<string, unknown>).scores
      ).toBeUndefined();
      expect(result.accounts[800000000].name).toBe("Main");
      expect(result.activeAccountId).toBe(800000000);
    });

    it("promotes default profile to UID key when uid differs from storage key", () => {
      // User had default profile and manually set uid to "800000002" (old v2 behavior)
      const persisted = {
        accounts: {
          default: {
            id: "default",
            uid: "800000002",
            name: "MyAccount",
            data: sampleAccountData,
            scores: {},
            lastUpdate: 2000,
          },
        },
        activeAccountId: "default",
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 2);

      // Old "default" key is gone
      expect(result.accounts[0]).toBeUndefined();
      // Now stored under the UID
      expect(result.accounts["800000002"]).toBeDefined();
      expect(result.accounts[800000002].id).toBe(800000002);
      expect(
        (result.accounts[800000002] as Record<string, unknown>).uid
      ).toBeUndefined();
      expect(
        (result.accounts[800000002] as Record<string, unknown>).scores
      ).toBeUndefined();
      expect(result.accounts["800000002"].name).toBe("MyAccount");
      // activeAccountId updated to follow
      expect(result.activeAccountId).toBe(800000002);
    });

    it("preserves default profile when uid is empty", () => {
      const persisted = {
        accounts: {
          default: {
            id: "default",
            uid: "",
            name: "Default Account",
            data: sampleAccountData,
            scores: {},
            lastUpdate: 3000,
          },
        },
        activeAccountId: "default",
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 2);

      expect(result.accounts[0]).toBeDefined();
      expect(result.accounts[0].id).toBe(0);
      expect(
        (result.accounts[0] as Record<string, unknown>).uid
      ).toBeUndefined();
      expect(result.activeAccountId).toBe(0);
    });

    it("migrates multiple accounts, promoting only the ones with mismatched uid", () => {
      const persisted = {
        accounts: {
          default: {
            id: "default",
            uid: "900000001",
            name: "Alt",
            data: sampleAccountData,
            scores: {},
            lastUpdate: 100,
          },
          "700000002": {
            id: "700000002",
            uid: "700000002",
            name: "Main",
            data: sampleAccountData,
            scores: {},
            lastUpdate: 200,
          },
        },
        activeAccountId: "default",
        isScoresStale: true,
      };

      const result = migrateAccountStore(persisted, 2);

      expect(result.accounts[0]).toBeUndefined();
      expect(result.accounts[900000001]).toBeDefined();
      expect(result.accounts[900000001].id).toBe(900000001);
      expect(result.accounts[700000002]).toBeDefined();
      expect(result.accounts[700000002].id).toBe(700000002);
      expect(result.activeAccountId).toBe(900000001);
      expect(
        (result.accounts[900000001] as Record<string, unknown>).scores
      ).toBeUndefined();
    });

    it("handles empty accounts gracefully", () => {
      const persisted = {
        accounts: {},
        activeAccountId: null,
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 2);

      expect(result.accounts).toEqual({});
      expect(result.activeAccountId).toBeNull();
    });
  });

  describe("v3 → current (drop account score cache fields)", () => {
    it("drops false isScoresStale", () => {
      const persisted = {
        accounts: {},
        activeAccountId: null,
        isScoresStale: false,
      };

      const result = migrateAccountStore(persisted, 3);

      expect(
        (result as unknown as Record<string, unknown>).staleScoreCharIds
      ).toBeUndefined();
    });

    it("drops true isScoresStale and account scores", () => {
      const persisted = {
        accounts: {
          "800000000": {
            id: "800000000",
            data: sampleAccountData,
            scores: {},
            name: "Main",
            lastUpdate: 1000,
          },
        },
        activeAccountId: "800000000",
        isScoresStale: true,
      };

      const result = migrateAccountStore(persisted, 3);

      expect(result.accounts["800000000"]).toBeDefined();
      expect(
        (result.accounts[800000000] as Record<string, unknown>).scores
      ).toBeUndefined();
      expect(
        (result as unknown as Record<string, unknown>).staleScoreCharIds
      ).toBeUndefined();
    });
  });

  describe("v6+ → source-data normalization", () => {
    it("strips cache fields from current persisted state", () => {
      const persisted = {
        accounts: {
          800000000: {
            id: 800000000,
            name: "Main",
            data: sampleAccountData,
            scores: { hu_tao: null },
            lastUpdate: 1000,
          },
        },
        activeAccountId: null,
        staleScoreCharIds: [],
      };

      const result = migrateAccountStore(persisted, 6);

      expect(result.accounts[800000000].name).toBe("Main");
      expect(
        (result.accounts[800000000] as Record<string, unknown>).scores
      ).toBeUndefined();
      expect(
        (result as unknown as Record<string, unknown>).staleScoreCharIds
      ).toBeUndefined();
    });
  });
});
