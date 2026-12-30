import {
  compactTeamSetupConfigs,
  dedupeTeamCompDeltasAgainstPreset,
  deriveTeamCompsFromDeltas,
  type TeamCompDelta,
} from "@/domain/team/teamDeltas";
import { getCachedTeamPreset } from "@/domain/team/teamPresetRegistry";
import type { TeamComp, TeamSetupConfig } from "@/domain/team/types";
import { PersistedTeamStoreSchema } from "@/stores/schemas";
import { migrateCharacterBuffTriggerConfigs } from "./characterBuffTriggers";
import { migrateLegacyMityaBeaconConfigs } from "./mityaBeacons";
import { migrateBundledPresetId } from "./presetIds";
import { migratePreview7253Configs } from "./preview7253";
import { migrateRadianceSetupConfigs } from "./radianceOptions";
import { migrateReleasedTeamWeapons } from "./releasedWeaponIds";
import { migrateTeamAnalysisConfigs } from "./teamAnalysis";
import {
  migrateLegacyFormulaUnitConfigs,
  migrateLegacySkirkFormulaUnitConfigs,
} from "./teamFormulaUnits";
import { migrateValeriySupportConfigs } from "./valeriySupport";

type TeamMigrationState = {
  teamComps?: TeamComp[];
  activePresetId?: string | null;
  compDeltas?: TeamCompDelta[];
  configsByTeamId?: Record<string, TeamSetupConfig>;
  updatedAt?: number;
} & Record<string, unknown>;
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
  // v17 (April 2026) replaced flat teams with deltas and per-team configs.
  // The startup dialog handles unsupported flat profiles before hydration.
  if (!Array.isArray(state.compDeltas)) throw new Error("Missing team deltas");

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
