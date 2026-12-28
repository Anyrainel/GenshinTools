import type { ChoiceResultCache } from "@/domain/team/types";

type TeamResultCacheMigrationEntry = Record<string, unknown> & {
  choiceResults?: ChoiceResultCache;
};

export function migrateTeamResultCacheStore(
  persisted: unknown,
  version: number
): Record<string, unknown> {
  const state = (persisted ?? {}) as {
    resultsByTeamId?: Record<string, TeamResultCacheMigrationEntry>;
  } & Record<string, unknown>;
  if (version < 1) {
    const resultsByTeamId = state.resultsByTeamId ?? {};
    for (const entry of Object.values(resultsByTeamId)) {
      const choiceResults = entry.choiceResults;
      if (choiceResults && typeof choiceResults === "object") {
        if (
          entry.weaponChoiceResult === undefined &&
          choiceResults.weapon !== undefined
        ) {
          entry.weaponChoiceResult = choiceResults.weapon ?? null;
        }
        if (
          entry.artifactChoiceResult === undefined &&
          choiceResults.artifact !== undefined
        ) {
          entry.artifactChoiceResult = choiceResults.artifact ?? null;
        }
      }
      delete entry.choiceResults;
    }
    state.resultsByTeamId = resultsByTeamId;
  }
  if (version < 3) {
    // Formula-unit migrations can change the meaning of a saved combo without
    // changing its ID. v3 also removes Skirk's mutually exclusive C6 Normal
    // branch when the Burst branch spends the shared stack pool. Cached
    // optimizer/analyzer results cannot be reconciled.
    state.resultsByTeamId = {};
  }
  if (version < 4) {
    // Released 7.1 weapon IDs/passives changed; saved rankings and damage
    // calculated with beta weapon IDs cannot be reconciled safely.
    state.resultsByTeamId = {};
  }
  if (version < 5) {
    // v4 cached optimizer/analyzer results use Vesna's old P1 ramp and
    // C6 pinion counts. The result shape is unchanged, but damage and rankings
    // cannot be reconciled without recomputing them.
    state.resultsByTeamId = {};
  }
  if (version < 6) {
    // Shared objectives/environment and account slot ownership change all
    // damage/optimizer/investment assumptions. Old results cannot be reconciled.
    state.resultsByTeamId = {};
  }
  if (version < 7) {
    // Investment now supports absolute anchors and one shared path/next-pull
    // result scope. Recompute prior results instead of mixing old assumptions.
    state.resultsByTeamId = {};
  }
  if (version < 8) {
    // v7 results counted free Traveler constellations as pulls and used
    // Nicole's C6 as DEF reduction instead of DEF ignore, and the gifted
    // Exaiphanes' Blade as paid refinements. Traveler investment now starts at
    // free C6 instead of the roster constellation. Recompute results.
    state.resultsByTeamId = {};
  }
  if (version < 9) {
    // v8 damage/rankings assumed impossible reaction-triggered artifact buffs
    // and simultaneous Petra element bonuses. Recompute under the corrected
    // feasibility checks and single-element selection. The 7.2 weapon ID,
    // kit changes, released talent-row shifts and beacon/Radiance feasibility
    // corrections also invalidate v8 rankings;
    // old results cannot be migrated. Reuse this unpublished version bump.
    state.resultsByTeamId = {};
  }
  if (version < 10) {
    // v9 stored weapon/artifact choice rankings and serialized investment
    // results in resultsByTeamId without enforcing generated ER/CR constraints
    // throughout refinement. Their shape is unchanged, but infeasible builds
    // may have entered damage rankings; only recomputation can reconcile them.
    state.resultsByTeamId = {};
  }
  if (version < 11) {
    // v10 results could disable automatic Radiance, override its priority,
    // double-count Cryo Swirl and apply impossible reaction/field bonuses.
    state.resultsByTeamId = {};
  }
  if (version < 12) {
    // v11 rankings use pre-7.2.53 talent values, Toast and Decree activation.
    // The 7.3 release and opt-in 7.4 Enlightened kits also change damage and
    // rankings. Reuse this unpublished bump from origin's v11; recompute rather
    // than trying to reconcile derived results. Authored combo action units and
    // counts remain unchanged; new preview defaults apply on creation/reset.
    state.resultsByTeamId = {};
  }
  if (version < 14) {
    // Pre-7.3.52 previews used different Accord eligibility and multipliers.
    // The same team inputs now give different optimization and ranking results.
    state.resultsByTeamId = {};
  }
  return state;
}
