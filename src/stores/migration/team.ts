import type {
  ComboFormula,
  ComboLine,
  ReactionOverride,
} from "@/domain/combat/damage/types";
import type { ReactionType } from "@/domain/enums";
import {
  compactTeamSetupConfigs,
  dedupeTeamCompDeltasAgainstPreset,
  deriveTeamCompsFromDeltas,
  type TeamCompDelta,
} from "@/domain/team/teamDeltas";
import { getCachedTeamPreset } from "@/domain/team/teamPresetRegistry";
import type { TeamComp, TeamSetupConfig } from "@/domain/team/types";
import {
  createTeamPersistenceFromLegacyTeams,
  type LegacyCharSettings,
  type LegacyPersistedTeam,
} from "@/stores/migration/teamLegacy";
import { PersistedTeamStoreSchema } from "@/stores/schemas";
import { migrateCharacterBuffTriggerConfigs } from "./characterBuffTriggers";
import { migrateLegacyMityaBeaconConfigs } from "./mityaBeacons";
import { migrateBundledPresetId } from "./presetIds";
import { migratePreview7253Configs } from "./preview7253";
import { migrateRadianceSetupConfigs } from "./radianceOptions";
import { migrateReleasedTeamWeapons } from "./releasedWeaponIds";
import {
  type LegacyAnalyzerConfig,
  migrateTeamAnalysisConfigs,
} from "./teamAnalysis";
import {
  migrateLegacyFormulaUnitConfigs,
  migrateLegacySkirkFormulaUnitConfigs,
} from "./teamFormulaUnits";
import { migrateValeriySupportConfigs } from "./valeriySupport";

type TeamMigrationState = {
  teams?: LegacyPersistedTeam[];
  teamComps?: TeamComp[];
  activePresetId?: string | null;
  compDeltas?: TeamCompDelta[];
  configsByTeamId?: Record<string, TeamSetupConfig>;
  updatedAt?: number;
} & Record<string, unknown>;
type TeamResultCacheField =
  | "optimizationResult"
  | "choiceResults"
  | "weaponChoiceResult";

export function stripTeamResultCaches<T extends object>(
  team: T
): Omit<T, TeamResultCacheField> {
  const {
    optimizationResult: _optimizationResult,
    choiceResults: _choiceResults,
    weaponChoiceResult: _weaponChoiceResult,
    ...sourceTeam
  } = team as T & Partial<Record<TeamResultCacheField, unknown>>;
  return sourceTeam as Omit<T, TeamResultCacheField>;
}

export function stripTeamStoreResultCaches<
  TState extends { teams?: LegacyPersistedTeam[] },
>(state: TState): TState {
  return {
    ...state,
    teams: (state.teams ?? []).map((team) =>
      stripTeamResultCaches(team)
    ) as unknown as LegacyPersistedTeam[],
  };
}

const CALC_MODES: readonly string[] = [
  "zero-energy-start",
  "full-energy-repeat",
  "zero-energy-repeat",
];
const PARTICLE_MODES: readonly string[] = ["expected", "max"];

/** v19: sanitize the newly persisted `energy.mode` / `energy.particleMode`.
 *  Values only ever exist here from a dev build, so the job is to keep the
 *  enums honest: fold the removed `"min"` particle mode into `"expected"` and
 *  drop anything else unrecognized back to the default. */
function normalizeLegacyEnergyScenario(config: TeamSetupConfig): void {
  const energy = config?.energy as
    | (Record<string, unknown> & { mode?: unknown; particleMode?: unknown })
    | undefined;
  if (!energy || typeof energy !== "object") return;

  if (energy.mode !== undefined && !CALC_MODES.includes(String(energy.mode))) {
    delete energy.mode;
  }
  if (energy.particleMode === "min") {
    energy.particleMode = "expected";
  } else if (
    energy.particleMode !== undefined &&
    !PARTICLE_MODES.includes(String(energy.particleMode))
  ) {
    delete energy.particleMode;
  }
}

/**
 * Migrate persisted TeamState from an older version to the current format.
 * Exported for testability — called by zustand persist's `migrate` option.
 */
export function migrateTeamStore(
  persistedState: unknown,
  version: number
): TeamMigrationState {
  const state = persistedState as TeamMigrationState;
  if (!Array.isArray(state.teams)) state.teams = [];
  if (version < 1) {
    state.teams = (state.teams ?? []).map((t) => ({
      ...t,
      reactions: (t as LegacyPersistedTeam).reactions || [],
    }));
  }
  if (version < 2) {
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy format (reactionOverrides removed in v9)
    state.teams = (state.teams ?? []).map((t: any) => ({
      ...t,
      reactionOverrides: t.reactionOverrides ?? {},
      combos: t.combos ?? [],
      selectedCombo: t.selectedCombo ?? null,
    }));
  }
  if (version < 3) {
    state.teams = state.teams.map((t) => ({
      ...t,
      formulaMode: (t as LegacyPersistedTeam).formulaMode ?? "single",
    }));
  }
  if (version < 4) {
    // Rename targetEr/targetCr → minEr/minCr
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy field names
    state.teams = state.teams.map((t: any) => {
      const { targetEr, targetCr, ...rest } = t;
      return {
        ...rest,
        minEr: t.minEr ?? targetEr ?? {},
        minCr: t.minCr ?? targetCr ?? {},
      };
    });
  }
  if (version < 5) {
    // Add extraBuffs field
    state.teams = state.teams.map((t) => ({
      ...t,
      extraBuffs: (t as LegacyPersistedTeam).extraBuffs ?? [],
    }));
  }
  if (version < 6) {
    // Rename investmentConfigs → analyzerConfigs
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy field name
    state.teams = state.teams.map((t: any) => {
      const { investmentConfigs, ...rest } = t;
      return {
        ...rest,
        analyzerConfigs: t.analyzerConfigs ?? investmentConfigs,
      };
    });
  }
  if (version < 7) {
    // Batch renames: calcContext.idealSubstatBudget → substatBudget, enemyElementAura → enemyAura
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy field names
    state.teams = state.teams.map((t: any) => {
      let team = t;
      // calcContext.idealSubstatBudget → substatBudget
      if (team.calcContext?.idealSubstatBudget) {
        const { idealSubstatBudget, ...restCtx } = team.calcContext;
        team = {
          ...team,
          calcContext: { ...restCtx, substatBudget: idealSubstatBudget },
        };
      }
      // enemyElementAura → enemyAura
      if (team.enemyElementAura) {
        const { enemyElementAura, ...rest } = team;
        team = { ...rest, enemyAura: enemyElementAura };
      }
      return team;
    });
  }
  if (version < 8) {
    // analyzerConfigs: store only the alt weapon (not from roster)
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy AnalyzerCharConfig
    state.teams = state.teams.map((t: any) => {
      if (!t.analyzerConfigs?.length) return t;
      // biome-ignore lint/suspicious/noExplicitAny: migration
      const configs = t.analyzerConfigs.map((cfg: any) => {
        const charIdx = t.characters?.indexOf(cfg.charId) ?? -1;
        const rosterWeaponId = charIdx >= 0 ? t.weapons?.[charIdx] : null;
        // The alt weapon is whichever stored weapon doesn't match the roster
        let altWeapon: { id: string; refinement?: number } | undefined;
        if (cfg.weapon5Star?.id && cfg.weapon5Star.id !== rosterWeaponId) {
          altWeapon = { id: cfg.weapon5Star.id };
        } else if (
          cfg.weapon4Star?.id &&
          cfg.weapon4Star.id !== rosterWeaponId
        ) {
          altWeapon = {
            id: cfg.weapon4Star.id,
            refinement: cfg.weapon4Star.refinement,
          };
        }
        return {
          charId: cfg.charId,
          altWeapon,
          startConstellation: cfg.startConstellation ?? 0,
          startRefinement: cfg.startRefinement ?? 0,
          maxConstellation: cfg.maxConstellation ?? 6,
          maxRefinement: cfg.maxRefinement ?? 5,
        };
      });
      return { ...t, analyzerConfigs: configs };
    });
  }
  if (version < 9) {
    // Merge reactionOverrides into combo lines, set formulaMode to "combo"
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy format
    state.teams = state.teams.map((t: any) => {
      const overrides: Record<string, ReactionOverride> =
        t.reactionOverrides ?? {};
      const combos: ComboFormula[] = (t.combos ?? []).map(
        (combo: ComboFormula) => ({
          ...combo,
          lines: combo.lines.map((line: ComboLine) => {
            const key = `${line.charId}.${line.formulaId}`;
            const singleOverride = overrides[key];
            if (!singleOverride) return line;

            // Merge single-mode per-part config into the line's reaction.
            // Old data used partReactions/partHits; normalize to rxnParts/rxnPartHits.
            interface LegacyReactionOverride {
              reaction?: unknown;
              rxnParts?: Record<string, string>;
              partReactions?: Record<string, string>;
              rxnPartHits?: Record<string, number>;
              partHits?: Record<string, number>;
            }
            const so = singleOverride as LegacyReactionOverride;
            const normalized: ReactionOverride = {
              reaction: so.reaction as ReactionOverride["reaction"],
              rxnParts: (so.rxnParts ?? so.partReactions) as
                | Record<number, ReactionType>
                | undefined,
              rxnPartHits: so.rxnPartHits ?? so.partHits,
            };
            let merged = line.reaction;
            if (normalized && merged) {
              merged = {
                ...merged,
                rxnParts: {
                  ...normalized.rxnParts,
                  ...merged.rxnParts,
                },
                rxnPartHits: {
                  ...normalized.rxnPartHits,
                  ...merged.rxnPartHits,
                },
              };
              // Clean up empty objects
              if (merged.rxnParts && Object.keys(merged.rxnParts).length === 0)
                merged.rxnParts = undefined;
              if (
                merged.rxnPartHits &&
                Object.keys(merged.rxnPartHits).length === 0
              )
                merged.rxnPartHits = undefined;
            } else if (normalized && !merged) {
              merged = normalized;
            }
            return { ...line, reaction: merged };
          }),
        })
      );
      const { reactionOverrides: _, ...rest } = t;
      return { ...rest, combos, formulaMode: "combo" };
    });
  }
  if (version < 10) {
    // v10: Add optional analyzerComboOverrides and analyzerMinErOverrides fields.
    // Flat sparse records: key = "charId|constellation|lineKey" (combo) or "charId|constellation" (minEr).
    // No transformation needed — fields are optional and default to undefined.
  }
  if (version < 11) {
    // v11: activeTeamId was moved to sessionStorage. Remove from persisted state.
    delete (state as TeamMigrationState & { activeTeamId?: unknown })
      .activeTeamId;
  }
  if (version < 12) {
    // v12: Add optional analyzerReactionOverrides, analyzerEnemyAura, analyzerExtraBuffs fields.
    // No transformation needed — fields are optional and default to undefined.
  }
  if (version < 13) {
    // v13: CalcContext required, combo flatten, charSettings merge, analyzer grouping.
    // biome-ignore lint/suspicious/noExplicitAny: migration from legacy flat fields — old schema has combos[], selectedCombo, flat minEr/minCr/crMode/tierAwarePool/ignoreArtifactSets, and flat analyzerConfigs/analyzerComboOverrides/analyzerMinErOverrides/analyzerReactionOverrides/analyzerEnemyAura/analyzerExtraBuffs
    state.teams = state.teams.map((t: any) => {
      // ── CalcContext: drop deprecated critRateTarget, keep rest (all fields now optional) ──
      const { critRateTarget: _, ...calcContext } = t.calcContext ?? {};

      // ── Combo flatten: combos[] + selectedCombo → combo ──
      const combos: ComboFormula[] = t.combos ?? [];
      const selectedCombo: string | null = t.selectedCombo ?? null;
      const combo =
        combos.find((c: ComboFormula) => c.id === selectedCombo) ??
        combos[0] ??
        null;

      // ── CharSettings merge: 5 parallel Records → charSettings ──
      const minEr: Record<string, number> = t.minEr ?? {};
      const minCr: Record<string, number> = t.minCr ?? {};
      const crMode: Record<string, string> = t.crMode ?? {};
      const tierAwarePool: Record<string, boolean> = t.tierAwarePool ?? {};
      const ignoreArtifactSets: Record<string, boolean> =
        t.ignoreArtifactSets ?? {};
      const allCharIds = new Set([
        ...Object.keys(minEr),
        ...Object.keys(minCr),
        ...Object.keys(crMode),
        ...Object.keys(tierAwarePool),
        ...Object.keys(ignoreArtifactSets),
      ]);
      let charSettings: Record<string, LegacyCharSettings> | undefined;
      if (allCharIds.size > 0) {
        charSettings = {};
        for (const charId of allCharIds) {
          const s: LegacyCharSettings = {};
          if (charId in minEr) s.minEr = minEr[charId];
          if (charId in minCr) s.minCr = minCr[charId];
          if (charId in crMode) s.crMode = crMode[charId] as "min" | "target";
          if (charId in tierAwarePool) s.tierAwarePool = tierAwarePool[charId];
          if (charId in ignoreArtifactSets)
            s.ignoreArtifactSets = ignoreArtifactSets[charId];
          charSettings[charId] = s;
        }
      }

      // ── Analyzer grouping: 6 flat fields → analyzer sub-object ──
      const hasAnalyzer =
        t.analyzerConfigs ||
        t.analyzerComboOverrides ||
        t.analyzerMinErOverrides ||
        t.analyzerReactionOverrides ||
        t.analyzerEnemyAura ||
        t.analyzerExtraBuffs;
      const analyzer: LegacyAnalyzerConfig | undefined = hasAnalyzer
        ? {
            ...(t.analyzerConfigs ? { configs: t.analyzerConfigs } : {}),
            ...(t.analyzerComboOverrides
              ? { comboOverrides: t.analyzerComboOverrides }
              : {}),
            ...(t.analyzerMinErOverrides
              ? { minErOverrides: t.analyzerMinErOverrides }
              : {}),
            ...(t.analyzerReactionOverrides
              ? { reactionOverrides: t.analyzerReactionOverrides }
              : {}),
            ...(t.analyzerEnemyAura ? { enemyAura: t.analyzerEnemyAura } : {}),
            ...(t.analyzerExtraBuffs
              ? { extraBuffs: t.analyzerExtraBuffs }
              : {}),
          }
        : undefined;

      // ── Rebuild team, dropping old flat fields ──
      const {
        combos: _combos,
        selectedCombo: _selectedCombo,
        minEr: _minEr,
        minCr: _minCr,
        crMode: _crMode,
        tierAwarePool: _tierAwarePool,
        ignoreArtifactSets: _ignoreArtifactSets,
        analyzerConfigs: _ac,
        analyzerComboOverrides: _aco,
        analyzerMinErOverrides: _amo,
        analyzerReactionOverrides: _aro,
        analyzerEnemyAura: _aea,
        analyzerExtraBuffs: _aeb,
        calcContext: _oldCtx,
        ...rest
      } = t;
      return {
        ...rest,
        calcContext,
        combo,
        ...(charSettings ? { charSettings } : {}),
        ...(analyzer ? { analyzer } : {}),
      };
    });
  }
  if (version < 14) {
    // v14 bundles three independent schema changes landing in the same push:
    //   (a) ArtifactConfig 2pc+2pc shape:    { id1, id2 } → { halfSetIds: [id1, id2] }
    //   (b) ER calculator v2 ERTimeline:     { actions, ticks } + periodicE actions
    //                                      → { actions, periodic: PeriodicProc[] }
    //       and PeriodicProc { sourceChar, trigger: "E"|"Q", targetIndex }
    //   (c) TimelineAction.energyGrants widened from `Record<string, number>`
    //       to `Record<string, { flat?, percent? }>`. Legacy number values were
    //       always flat grants → mapped to { flat: N }. Defensive: strips any
    //       stray `.orb` field from intermediate dev builds (orb drops moved to
    //       a dedicated `enemyOrb` action type).

    // biome-ignore lint/suspicious/noExplicitAny: migration reads legacy persisted shapes from several prior versions
    state.teams = state.teams.map((t: any) => {
      // (a) Artifact 2pc+2pc
      // biome-ignore lint/suspicious/noExplicitAny: migration reads legacy persisted shape with { id1, id2 } fields
      const artifacts = (t.artifacts ?? []).map((a: any) => {
        if (!a) return null;
        if (a.type === "4pc") return a;
        if (a.type === "2pc+2pc") {
          return {
            type: "2pc+2pc" as const,
            halfSetIds: [
              String(a.id1 ?? a.halfSetIds?.[0] ?? ""),
              String(a.id2 ?? a.halfSetIds?.[1] ?? ""),
            ] as [string, string],
          };
        }
        if ("setId" in a) return { type: "4pc" as const, setId: a.setId };
        if ("id1" in a)
          return {
            type: "2pc+2pc" as const,
            halfSetIds: [String(a.id1), String(a.id2)] as [string, string],
          };
        return null;
      });

      // (b) ER calc v2: ticks → periodic, drop periodicE actions
      let erTimelines = t.erTimelines;
      if (Array.isArray(erTimelines)) {
        // biome-ignore lint/suspicious/noExplicitAny: legacy timeline shape
        erTimelines = erTimelines.map((ert: any) => {
          if (!ert) return { actions: [], periodic: [] };
          const legacyActions = Array.isArray(ert.actions) ? ert.actions : [];
          const legacyTicks = Array.isArray(ert.ticks) ? ert.ticks : [];
          const legacyPeriodic = Array.isArray(ert.periodic)
            ? ert.periodic
            : null;

          // Already v2 shape: just strip any stray periodicE actions.
          if (legacyPeriodic) {
            return {
              actions: legacyActions.filter(
                // biome-ignore lint/suspicious/noExplicitAny: legacy action shape
                (a: any) => a?.action !== "periodicE"
              ),
              periodic: legacyPeriodic,
            };
          }

          // Convert periodicE actions → periodic procs attached to the next real action.
          const realActions: { char: string; action: string }[] = [];
          const periodicFromActions: {
            sourceChar: string;
            trigger: "E";
            targetIndex: number;
          }[] = [];
          const pending: string[] = [];
          // biome-ignore lint/suspicious/noExplicitAny: legacy action shape
          for (const a of legacyActions as any[]) {
            if (!a) continue;
            if (a.action === "periodicE") {
              pending.push(a.char);
            } else {
              const idx = realActions.length;
              for (const src of pending)
                periodicFromActions.push({
                  sourceChar: src,
                  trigger: "E",
                  targetIndex: idx,
                });
              pending.length = 0;
              realActions.push(a);
            }
          }
          if (pending.length && realActions.length > 0) {
            const last = realActions.length - 1;
            for (const src of pending)
              periodicFromActions.push({
                sourceChar: src,
                trigger: "E",
                targetIndex: last,
              });
          }

          // Rename ticks → periodic (legacy ticks already reference real-action indices)
          const fromTicks = legacyTicks
            // biome-ignore lint/suspicious/noExplicitAny: legacy tick shape
            .filter((tk: any) => tk?.sourceChar != null)
            // biome-ignore lint/suspicious/noExplicitAny: legacy tick shape
            .map((tk: any) => ({
              sourceChar: tk.sourceChar,
              trigger: "E" as const,
              targetIndex: tk.targetIndex ?? 0,
            }));

          return {
            actions: realActions,
            periodic: [...periodicFromActions, ...fromTicks],
          };
        });
      }

      // (c) Widen energyGrants on every action of every timeline.
      if (Array.isArray(erTimelines)) {
        // biome-ignore lint/suspicious/noExplicitAny: legacy timeline shape
        erTimelines = erTimelines.map((tl: any) => {
          if (!tl) return tl;
          // biome-ignore lint/suspicious/noExplicitAny: legacy action shape
          const actions = (tl.actions ?? []).map((a: any) => {
            if (!a || a.action !== "grantEnergy" || !a.energyGrants) return a;
            const widened: Record<string, { flat?: number; percent?: number }> =
              {};
            for (const [cid, val] of Object.entries(a.energyGrants)) {
              if (typeof val === "number") {
                if (val > 0) widened[cid] = { flat: val };
              } else if (val && typeof val === "object") {
                const v = val as {
                  flat?: number;
                  percent?: number;
                  orb?: number;
                };
                const next: { flat?: number; percent?: number } = {};
                if (v.flat) next.flat = v.flat;
                if (v.percent) next.percent = v.percent;
                if (next.flat || next.percent) widened[cid] = next;
              }
            }
            return { ...a, energyGrants: widened };
          });
          return { ...tl, actions };
        });
      }

      return { ...t, artifacts, erTimelines };
    });
  }
  if (version < 16) {
    // v16: result caches are local/runtime data. Persist only authored team
    // source/config so cloud backup and localStorage do not carry stale blobs.
    Object.assign(state, stripTeamStoreResultCaches(state));
  }
  Object.assign(state, stripTeamStoreResultCaches(state));

  if (version < 17 || !Array.isArray(state.compDeltas)) {
    // Before v17, the team store persisted each team as one flat object:
    // composition (name/characters/weapons/artifacts/reactions), combat opts,
    // damage formula state, ER timelines, optimizer settings, and analyzer
    // settings all lived together under `teams`.
    //
    // v17 splits that into:
    // - compDeltas: PresetDelta<TeamComp>[] for preset-eligible composition
    //   and global order only.
    // - configsByTeamId: user-authored per-team config keyed by team ID.
    const converted = createTeamPersistenceFromLegacyTeams(state.teams ?? []);
    state.activePresetId = null;
    state.compDeltas = converted.compDeltas;
    state.configsByTeamId = converted.configsByTeamId;
    state.teamComps = deriveTeamCompsFromDeltas(state.compDeltas, null);
  }

  if (version < 18 || !Number.isFinite(state.updatedAt)) {
    state.updatedAt = Date.now();
  }

  if (version < 19) {
    // Before v19 the ER calculator's scenario was component-local React state
    // in ErCalcCard, so only the timelines were persisted:
    //   TeamEnergyConfig = { timelines?: ERTimeline[] }
    // `startEmpty` / `repeatLast` / `particleMode` reset on every reload.
    //
    // v19 persists the scenario alongside the timelines as `energy.mode`
    // (the documented three-way CalcMode) and `energy.particleMode`. Absent
    // fields keep reading as the old defaults — "full-energy-repeat" and
    // "expected" — so nothing needs backfilling. The only transform is for
    // dev builds that persisted the since-removed `particleMode: "min"`,
    // which folds into "expected"; anything unrecognized is dropped so the
    // enums stay the live contract.
    for (const config of Object.values(state.configsByTeamId ?? {})) {
      normalizeLegacyEnergyScenario(config);
    }
  }

  if (version < 20) {
    // Before v20, several formula entries changed the unit represented by one
    // persisted combo line without migrating saved data:
    // - Yae Miko E: one bolt ×15 -> one 15-bolt aggregate ×1
    // - Cyno C6: five-bolt groups ×6 -> one eight-bolt aggregate ×1
    // - Kinich E: four ordinary cannons -> one enhanced + three ordinary
    // Updating comboDescriptor fixed only newly generated combos; normalize the
    // exact old defaults here while preserving authored/custom repetition counts.
    state.configsByTeamId = migrateLegacyFormulaUnitConfigs(
      state.configsByTeamId ?? {}
    );
  }

  if (version < 21) {
    // Before v21, Skirk's saved C6 default combo contained both coordinated
    // attack branches even though they consume the same Havoc: Sever stack
    // pool. The Normal branch was also saved as count 4 even though the formula
    // itself represented the complete stack pool. Remove that branch when the
    // Burst branch is active; custom Normal-only combos become one aggregate.
    state.configsByTeamId = migrateLegacySkirkFormulaUnitConfigs(
      state.configsByTeamId ?? {}
    );
  }

  // Normalize minified buff kinds first. Older weapon and beacon migrations
  // also need to match the stable class names in saved activation keys.
  if (version < 28) {
    state.configsByTeamId = migratePreview7253Configs(
      state.configsByTeamId ?? {},
      true,
      state.compDeltas ?? []
    );
  }
  // v25 still used weapon_catalyst in slots, options and buff identities.
  if (version < 26) {
    Object.assign(state, migrateReleasedTeamWeapons(state));
    state.configsByTeamId = migrateLegacyMityaBeaconConfigs(
      state.configsByTeamId ?? {}
    );
  }
  if (version < 23) {
    // Consolidated into the unpublished v23 migration from origin's v22.
    state.activePresetId = migrateBundledPresetId(state.activePresetId ?? null);
    state.configsByTeamId = migrateTeamAnalysisConfigs(
      state.configsByTeamId ?? {}
    );
  }
  if (version < 30) {
    // v29 canonicalized Xiao's HP-loss label. v30 migrates 7.3.52 buff keys.
    state.configsByTeamId = migrateCharacterBuffTriggerConfigs(
      state.configsByTeamId ?? {}
    );
  }
  if (version < 27) {
    state.configsByTeamId = migrateRadianceSetupConfigs(
      state.configsByTeamId ?? {}
    );
  }
  state.configsByTeamId = compactTeamSetupConfigs(state.configsByTeamId ?? {});
  // v24 adds optional absoluteCountTargets for future constellation counts.
  // v23 delta/exact maps are retained verbatim; absent targets stay absent.
  // No defaults are copied into authored data at this migration boundary.

  delete state.teams;
  return state;
}

/**
 * Merge persisted state with current defaults on EVERY rehydration.
 * Ensures all teams have required fields that may be missing from
 * persisted data stored before the field was added.
 * Exported for testability — called by zustand persist's `merge` option.
 */
export function mergeTeamStore<
  TState extends {
    teamComps: TeamComp[];
    teamCompById: Record<string, TeamComp>;
    author: string;
    description: string;
    updatedAt: number;
    activePresetId: string | null;
    compDeltas: TeamCompDelta[];
    configsByTeamId: Record<string, TeamSetupConfig>;
  },
>(persistedState: unknown, currentState: TState): TState {
  const parsed = PersistedTeamStoreSchema.safeParse(persistedState);
  if (!parsed.success) return currentState;
  const compDeltas = parsed.data.compDeltas as TeamCompDelta[];
  const configsByTeamId = parsed.data.configsByTeamId as Record<
    string,
    TeamSetupConfig
  >;
  const activePresetId = parsed.data.activePresetId;
  const preset = getCachedTeamPreset(activePresetId);
  const deduped = dedupeTeamCompDeltasAgainstPreset(compDeltas, preset);
  // Keep activation labels canonical on same-version snapshot imports too.
  const nextConfigsByTeamId = compactTeamSetupConfigs(
    migrateRadianceSetupConfigs(
      migrateValeriySupportConfigs(
        migrateCharacterBuffTriggerConfigs(configsByTeamId)
      )
    )
  );
  for (const [fromId, toId] of Object.entries(deduped.idMap)) {
    if (fromId === toId) continue;
    const config = nextConfigsByTeamId[fromId];
    if (!config) continue;
    nextConfigsByTeamId[toId] = config;
    delete nextConfigsByTeamId[fromId];
  }
  const teamComps = deriveTeamCompsFromDeltas(deduped.deltas, preset);
  return {
    ...currentState,
    activePresetId,
    author: parsed.data.author ?? currentState.author,
    description: parsed.data.description ?? currentState.description,
    updatedAt: parsed.data.updatedAt ?? currentState.updatedAt,
    compDeltas: deduped.deltas,
    configsByTeamId: nextConfigsByTeamId,
    teamComps,
    teamCompById: Object.fromEntries(teamComps.map((team) => [team.id, team])),
  } as TState;
}
