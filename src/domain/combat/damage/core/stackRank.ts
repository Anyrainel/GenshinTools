/**
 * Greedy stack allocation for buffs with maxStacks.
 *
 * Distributes a buff's limited activation count across formula parts
 * to maximize total damage. Split scopes may share an explicit activation pool.
 *
 * The resulting BuffActivationMap is the *default* — users can override any
 * value via the UI (sliders/toggles), even exceeding maxStacks.
 */

import { LUNAR_RANK_WEIGHTS } from "@/domain/combat/damage/core/lunarRankWeights.ts";
import type { BuffActivationMap, BuffSource, CalcContext } from "../types";
import type { DamageFormula } from "./damageFormula";
import type { StatSheet } from "./statSheet";
import type { TeamBuffLedger } from "./teamBuffLedger";

/**
 * Everything needed for one formula.calc() call — the resolved evaluation primitive.
 * Stats are fully resolved for the correct onFieldCharId by the caller.
 */
export type FormulaPartEval = {
  formula: DamageFormula;
  stats: StatSheet;
  charLevel: number;
  hits: number;
  canReceiveBuff: (buffKey: string) => boolean;
  /** Resolved damage gain for a shared pool whose split scopes have different values. */
  marginalGain?: (buffKeys: string[]) => number;
};

export type StackLimitedBuffInfo = {
  source: BuffSource;
  buffKey: string;
  maxStacks: number;
  stackGroup?: string;
};

function groupStackLimitedBuffs(
  buffs: StackLimitedBuffInfo[]
): StackLimitedBuffInfo[][] {
  const groups = new Map<string, StackLimitedBuffInfo[]>();
  for (const buff of buffs) {
    const key = buff.stackGroup
      ? `group:${buff.stackGroup}`
      : `buff:${buff.buffKey}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, [buff]);
    } else {
      if (group[0].maxStacks !== buff.maxStacks) {
        throw new Error(`Inconsistent activation budgets for ${key}`);
      }
      group.push(buff);
    }
  }
  return [...groups.values()];
}

/** A single candidate for greedy stack allocation. */
type GainEntry = {
  idx: number;
  marginalPerHit: number;
  availableHits: number;
};

/**
 * Core greedy allocation: sort by marginal gain descending, then assign stacks
 * to the highest-gain entries until the budget is exhausted.
 * Returns a map from entry index → assigned stacks.
 */
function greedyAllocate(
  gains: GainEntry[],
  maxStacks: number
): Map<number, number> {
  gains.sort((a, b) => b.marginalPerHit - a.marginalPerHit);
  const alloc = new Map<number, number>();
  let remaining = maxStacks;
  for (const { idx, availableHits } of gains) {
    if (remaining <= 0) break;
    const assign = Math.min(remaining, availableHits);
    alloc.set(idx, assign);
    remaining -= assign;
  }
  return alloc;
}

/**
 * Compute default BuffActivationMap for all stack-limited buffs on a formula.
 *
 * Ranks parts by baseDmg multiplier — since all stack-limited buffs are
 * baseDmg buffs, the marginal gain per hit is proportional to this multiplier.
 * Greedily assigns stacks to the highest-multiplier parts until the budget
 * is exhausted.
 */
export function computeDefaultActivation(
  partEvals: FormulaPartEval[],
  stackLimitedBuffs: StackLimitedBuffInfo[],
  ctx: CalcContext
): BuffActivationMap {
  if (stackLimitedBuffs.length === 0 || partEvals.length === 0) return {};

  // Rank parts by baseDmg multiplier — since all stack-limited buffs are
  // baseDmg buffs, the marginal gain per hit is proportional to this multiplier.
  const mults = partEvals.map(({ formula, stats, charLevel }) =>
    formula.calcBaseDmgMult(stats, charLevel, ctx)
  );

  const activation: BuffActivationMap = {};

  for (const group of groupStackLimitedBuffs(stackLimitedBuffs)) {
    const maxStacks = group[0].maxStacks;
    const gains: GainEntry[] = [];
    for (let idx = 0; idx < partEvals.length; idx++) {
      const marginalGain = partEvals[idx].marginalGain;
      const marginalPerHit =
        group[0].stackGroup && marginalGain
          ? marginalGain(group.map((buff) => buff.buffKey))
          : mults[idx];
      if (
        marginalPerHit > 0 &&
        group.some((buff) => partEvals[idx].canReceiveBuff(buff.buffKey))
      ) {
        gains.push({
          idx,
          marginalPerHit,
          availableHits: partEvals[idx].hits,
        });
      }
    }

    const alloc = greedyAllocate(gains, maxStacks);
    // Only add to activation if this buff doesn't cover all hits on all parts
    const totalHits = partEvals.reduce((s, e) => s + e.hits, 0);
    if (maxStacks < totalHits) {
      for (const buff of group) {
        const partAlloc: Record<number, number> = {};
        for (let idx = 0; idx < partEvals.length; idx++) {
          partAlloc[idx] = partEvals[idx].canReceiveBuff(buff.buffKey)
            ? (alloc.get(idx) ?? 0)
            : 0;
        }
        activation[buff.buffKey] = partAlloc;
      }
    }
  }

  return activation;
}

/**
 * Collect stack-limited buff info from the ledger.
 * Uses pre-indexed stack-limited buffs, filtering out resonance/extra
 * and checking for non-empty entries via dynamic evaluation.
 */
export function collectStackLimitedBuffs(
  ledger: TeamBuffLedger,
  preStats: Record<string, StatSheet>,
  teamPreStatsArr: StatSheet[]
): StackLimitedBuffInfo[] {
  const result: StackLimitedBuffInfo[] = [];

  for (const {
    buff,
    providerCharId,
    buffKey,
  } of ledger.getStackLimitedBuffs()) {
    if (providerCharId === "resonance" || providerCharId === "extra") continue;

    const ownerStats = preStats[providerCharId];
    if (!ownerStats) continue;

    const dynamicEntries = buff.dynamicBuffs(ownerStats, teamPreStatsArr);
    const hasEntries = buff.staticBuffs.length > 0 || dynamicEntries.length > 0;

    if (!hasEntries) continue;

    result.push({
      source: buff.source,
      buffKey,
      maxStacks: buff.source.maxStacks!,
      stackGroup: buff.source.stackGroup
        ? `${providerCharId}:${buff.source.stackGroup}`
        : undefined,
    });
  }

  return result;
}

/**
 * Pre-resolved evaluation data for one combo line, used by combo-wide allocation.
 */
export type ComboLineEval = {
  partEvals: FormulaPartEval[];
  lineCount: number;
};

/**
 * Compute default BuffActivationMap for all stack-limited buffs across an
 * entire combo rotation.
 *
 * Unlike `computeDefaultActivation` (which allocates per-formula), this
 * function shares the maxStack budget across ALL combo lines. For example,
 * if a buff has maxStacks=5 and the combo has formulaA (10 hits × 2 reps)
 * and formulaB (5 hits × 1 rep), the 5 stacks are distributed across all
 * 25 total hits to maximize total damage.
 *
 * Returns one BuffActivationMap per line (per-cast activation values).
 */
export function computeComboDefaultActivation(
  lines: ComboLineEval[],
  stackLimitedBuffs: StackLimitedBuffInfo[],
  ctx: CalcContext
): BuffActivationMap[] {
  if (stackLimitedBuffs.length === 0) return lines.map(() => ({}));

  const result: BuffActivationMap[] = lines.map(() => ({}));

  // Pre-compute multipliers for all parts across all lines
  const lineMults = lines.map(({ partEvals }) =>
    partEvals.map(({ formula, stats, charLevel }) =>
      formula.calcBaseDmgMult(stats, charLevel, ctx)
    )
  );

  for (const group of groupStackLimitedBuffs(stackLimitedBuffs)) {
    const maxStacks = group[0].maxStacks;
    const maxParts = Math.max(...lines.map((l) => l.partEvals.length), 1);
    const gains: GainEntry[] = [];
    let totalHitsAllLines = 0;

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const { partEvals, lineCount } = lines[lineIdx];
      const mults = lineMults[lineIdx];

      for (let partIdx = 0; partIdx < partEvals.length; partIdx++) {
        const h = partEvals[partIdx].hits;
        const totalAvailable = h * lineCount;
        totalHitsAllLines += totalAvailable;
        const marginalGain = partEvals[partIdx].marginalGain;
        const marginalPerHit =
          group[0].stackGroup && marginalGain
            ? marginalGain(group.map((buff) => buff.buffKey))
            : mults[partIdx];

        if (
          marginalPerHit > 0 &&
          group.some((buff) => partEvals[partIdx].canReceiveBuff(buff.buffKey))
        ) {
          gains.push({
            idx: lineIdx * maxParts + partIdx,
            marginalPerHit,
            availableHits: totalAvailable,
          });
        }
      }
    }

    const alloc = greedyAllocate(gains, maxStacks);
    const linePartAlloc: Record<number, number>[] = lines.map(() => ({}));

    for (const [flatIdx, assign] of alloc) {
      const lineIdx = Math.floor(flatIdx / maxParts);
      const partIdx = flatIdx % maxParts;
      linePartAlloc[lineIdx][partIdx] = assign / lines[lineIdx].lineCount;
    }

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      for (
        let partIdx = 0;
        partIdx < lines[lineIdx].partEvals.length;
        partIdx++
      ) {
        if (!(partIdx in linePartAlloc[lineIdx])) {
          linePartAlloc[lineIdx][partIdx] = 0;
        }
      }
    }

    if (maxStacks < totalHitsAllLines) {
      for (const buff of group) {
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          result[lineIdx][buff.buffKey] = Object.fromEntries(
            Object.entries(linePartAlloc[lineIdx]).map(([idx, value]) => [
              idx,
              lines[lineIdx].partEvals[Number(idx)].canReceiveBuff(buff.buffKey)
                ? value
                : 0,
            ])
          );
        }
      }
    }
  }

  return result;
}

/**
 * Distribute combo-level activated hits across lines using greedy fill.
 *
 * Given a total activation count (from the combo slider) and the sequence
 * of combo lines that use this formula, fill casts greedily: first line's
 * casts fill up, then next line, etc.
 *
 * Returns per-line total activated hits.
 *
 * TODO: Revisit once we know how to better model per-line distribution.
 * Currently fills sequentially. A smarter approach would prioritize lines
 * with higher marginal value (e.g., vaporize lines over non-reaction lines).
 */
export function distributeComboHits(
  totalActivated: number,
  hitsPerCast: number,
  lineCounts: number[]
): number[] {
  const result: number[] = [];
  let remaining = totalActivated;
  for (const count of lineCounts) {
    const lineMax = hitsPerCast * count;
    const lineAlloc = Math.min(remaining, lineMax);
    result.push(lineAlloc);
    remaining -= lineAlloc;
  }
  return result;
}

/**
 * Compute per-character rank weights for a multi-contributor lunar formula.
 * Evaluates the formula with each eligible character's stats, sorts by damage
 * descending, and assigns LUNAR_RANK_WEIGHTS positionally.
 */
export function computeLunarRankWeights(
  formula: DamageFormula,
  eligible: string[],
  teamStats: Record<string, StatSheet>,
  charLevels: Record<string, number>,
  ctx: CalcContext
): Map<string, number> {
  const contributions: { charId: string; damage: number }[] = [];
  for (const charId of eligible) {
    const stats = teamStats[charId];
    if (!stats) continue;
    const damage = formula.calc(stats, charLevels[charId] ?? 90, ctx);
    contributions.push({ charId, damage });
  }
  contributions.sort((a, b) => b.damage - a.damage);
  const weights = new Map<string, number>();
  for (let i = 0; i < contributions.length; i++) {
    weights.set(contributions[i].charId, LUNAR_RANK_WEIGHTS[i] ?? 0);
  }
  return weights;
}
