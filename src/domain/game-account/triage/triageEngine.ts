import { TRIAGE_SUPPORT_ARTIFACT_SETS } from "@/config/gameConstants";
import {
  type StatWeightMap,
  scoreSlot,
} from "@/domain/build/artifact/scoring/artifactScore";
import { DEFAULT_GLOBAL_STAT_WEIGHTS } from "@/domain/build/artifact/scoring/constants";
import { getSubstatAvgRoll } from "@/domain/build/artifact/scoring/utils";
import type { SubStat } from "@/domain/enums";
import { allSlots } from "@/domain/enums";
import { getAllSubstats } from "@/domain/game-account/artifactProjection";
import type {
  AccountData,
  ArtifactData,
  Build,
  GlobalStatWeights,
} from "@/domain/models";
import { artifactsById } from "@/domain/reference/catalog";
import { runConcentrationValueRules } from "./concentrationValue";
import { QUALITY_TIER_RANK, QUALITY_TIERS } from "./constants";
import { countDemand, makeEmbryoKey } from "./demandCounting";
import { getEligibleSetsForHalfSet } from "./demandExtractor";
import { isTriageArtifactEligible } from "./eligibility";
import { buildCustomFlexPattern, buildFlexPatterns } from "./flexRegistry";
import { startedWithFourSubstats } from "./initialSubstats";
import { extractRules, selectActiveBuildGroups } from "./ruleBuilder";
import { buildTriageStatistics } from "./statistics";
import { evaluateTier, type TierResult } from "./tierEvaluator";
import type {
  EmbryoMatch,
  EmbryoResult,
  FlexPattern,
  QualityTier,
  SupplyDemandInfo,
  TriageDecision,
  TriageDemandGroup,
  TriageLabel,
  TriageRule,
  TriageRuleId,
  TriageSettings,
  TriageSpecialRule,
  TriageStatistics,
} from "./types";

// Set matching

function matchesSet(rule: TriageRule, artifact: ArtifactData): boolean {
  const src = rule.demandSource;
  if (artifact.rarity === 4) {
    return src.type === "4pc" && src.setKey === artifact.setKey;
  }
  if (src.type === "4pc")
    return (
      artifactsById[src.setKey]?.rarity !== 4 && src.setKey === artifact.setKey
    );
  if (src.type === "2pc")
    return getEligibleSetsForHalfSet(src.halfSetId).includes(artifact.setKey);
  return true; // flex matches any set
}

// Triage Pipeline

export function runTriage(
  accountData: AccountData,
  buildGroups: { characterId: string; builds: Build[] }[],
  settings: TriageSettings,
  allBuildGroups = buildGroups,
  globalConfig: GlobalStatWeights = DEFAULT_GLOBAL_STAT_WEIGHTS
): {
  decisions: TriageDecision[];
  flexPatterns: FlexPattern[];
  statistics: TriageStatistics;
  ownedKeepTarget: number;
} {
  // 1. Extract rules
  const rules = extractRules(buildGroups, accountData, settings, globalConfig);

  // 2. Build flex patterns (official + custom)
  const officialFlex = buildFlexPatterns(rules);
  const customFlex = (settings.customFlexInputs ?? [])
    .map(buildCustomFlexPattern)
    .filter(
      (flexPattern): flexPattern is FlexPattern =>
        flexPattern !== null &&
        !officialFlex.some(
          (officialPattern) => officialPattern.key === flexPattern.key
        )
    );
  const allFlex = [...officialFlex, ...customFlex];
  const enabledFlex = allFlex.filter((flexPattern) =>
    flexPattern.defaultOff
      ? settings.enabledFlexPatterns.includes(flexPattern.key)
      : !settings.disabledFlexPatterns.includes(flexPattern.key)
  );

  // 3. Sum fractional, character-deduplicated demand and round per embryo key.
  const demandCounts = countDemand(rules);
  // Filter before deduplication and rounding when planning for unowned characters.
  let ownedDemand = demandCounts;
  if (!settings.ownedOnly) {
    const owned = new Set(accountData.characters.map((c) => c.key));
    ownedDemand = countDemand(
      rules.filter((rule) => owned.has(rule.characterId))
    );
  }
  let ownedKeepTarget = 0;
  for (const { demand } of ownedDemand.values()) {
    ownedKeepTarget += keepTarget(demand, settings.qualityMargin);
  }
  const statWeightsByEmbryoKey = new Map<string, StatWeightMap>();
  for (const rule of rules) {
    const key = makeEmbryoKey(
      rule.demandSource,
      rule.slot,
      rule.mainStat,
      rule.desired
    );
    mergeMaxStatWeights(statWeightsByEmbryoKey, key, rule.statWeights);
  }

  // Collect all artifacts
  const allArtifacts: { artifact: ArtifactData; equippedOn: string | null }[] =
    [];
  for (const char of accountData.characters) {
    for (const slot of allSlots) {
      const art = char.artifacts[slot];
      if (art) allArtifacts.push({ artifact: art, equippedOn: char.key });
    }
  }
  for (const art of accountData.extraArtifacts) {
    allArtifacts.push({ artifact: art, equippedOn: null });
  }

  const eligibleArtifacts: typeof allArtifacts = [];
  const excludedFourStarDecisions: TriageDecision[] = [];
  for (const item of allArtifacts) {
    const { artifact } = item;
    if (
      !(artifact.rarity === 4 && settings.fourStarProtection) &&
      isTriageArtifactEligible(artifact)
    ) {
      eligibleArtifacts.push(item);
    } else if (artifact.rarity === 4) {
      excludedFourStarDecisions.push({
        artifact,
        label: artifact.lock ? "lock" : "unlock",
        decidingResult: null,
        allResults: [],
        specialRules: [
          settings.fourStarProtection
            ? "fourStarProtection"
            : "rarityProtected",
        ],
        supplyDemand: null,
      });
    }
  }

  // Phase 1: Evaluate each artifact
  type PrelimResult = {
    artifact: ArtifactData;
    equippedOn: string | null;
    embryoResults: EmbryoResult[];
    evaluations: CandidateEvaluation[];
    specialRules: TriageSpecialRule[];
    bestLabel: TriageLabel;
    bestResult: EmbryoResult | null;
    bestTier: QualityTier;
    bestTierResult: TierResult | null;
    embryoKey: string | null;
    supplyDemand: SupplyDemandInfo | null;
  };

  type CandidateEvaluation = {
    result: EmbryoResult;
    tierResult: TierResult;
    embryoKey: string;
    tier: QualityTier;
    rarity: number;
    scopedScore: number;
  };

  type RankedEdge = CandidateEvaluation & {
    prelim: PrelimResult;
  };

  const prelims: PrelimResult[] = [];

  for (const { artifact, equippedOn } of eligibleArtifacts) {
    const specialRules: TriageSpecialRule[] = [];
    const substats = getAllSubstats(artifact);
    const hasFourInitialSubstats =
      artifact.rarity === 5 && startedWithFourSubstats(artifact);

    // --- Pre-checks ---
    // Universal ER hoarding for support sets. This intentionally ignores
    // build demand and quota accounting: a 4-line support piece with ER as
    // either main or substat is worth rolling independently of current builds.
    if (
      settings.erHoardingEnabled &&
      hasFourInitialSubstats &&
      (artifact.mainStatKey === "er" || substats.includes("er")) &&
      TRIAGE_SUPPORT_ARTIFACT_SETS.has(artifact.setKey)
    ) {
      specialRules.push("supportSetErHoard");
    }

    // ER hoarding (all sets, not just support — off by default)
    if (
      settings.erHoardingAllEnabled &&
      !specialRules.includes("supportSetErHoard") &&
      hasFourInitialSubstats &&
      (artifact.mainStatKey === "er" || substats.includes("er"))
    ) {
      specialRules.push("allSetErHoard");
    }

    // Universal double-crit hoarding — tag only, normal evaluation continues.
    // Special tags do not affect build allocation. If this artifact wins a
    // build slot normally, it consumes that slot; otherwise it is promoted
    // after allocation by the special-rule pass below.
    if (
      settings.doubleCritLockEnabled &&
      hasFourInitialSubstats &&
      substats.includes("cr") &&
      substats.includes("cd")
    ) {
      specialRules.push("doubleCrit");
    }

    // --- Classify & evaluate against rules ---
    // Sort matched rules deterministically by embryo key so an artifact's
    // assigned group is stable across runs regardless of build/rule ordering.
    const matchedRules = rules
      .filter(
        (rule) =>
          rule.slot === artifact.slotKey &&
          rule.mainStat === artifact.mainStatKey &&
          matchesSet(rule, artifact)
      )
      .sort((a, b) => {
        const ka = makeEmbryoKey(a.demandSource, a.slot, a.mainStat, a.desired);
        const kb = makeEmbryoKey(b.demandSource, b.slot, b.mainStat, b.desired);
        return (
          ka.localeCompare(kb) ||
          a.characterId.localeCompare(b.characterId) ||
          a.buildId.localeCompare(b.buildId)
        );
      });

    let bestTier: QualityTier = "fodder";
    let bestTierResult: TierResult | null = null;
    const embryoResults: EmbryoResult[] = [];
    const evaluations: CandidateEvaluation[] = [];

    for (const rule of matchedRules) {
      const embryoKey = makeEmbryoKey(
        rule.demandSource,
        rule.slot,
        rule.mainStat,
        rule.desired
      );
      const tierResult = evaluateTier(
        substats,
        hasFourInitialSubstats,
        rule,
        settings.triageMode
      );
      const scopedScore = scoreTriageSlot(
        artifact,
        statWeightsByEmbryoKey.get(embryoKey) ?? {}
      );

      const embryoMatch: EmbryoMatch = {
        demand: {
          buildId: rule.buildId,
          characterId: rule.characterId,
          demandSource: rule.demandSource,
          slot: rule.slot,
          acceptedMainStats: [rule.mainStat],
          coreStats: rule.desired,
          valuableStats: rule.optional,
        },
        grade: {
          coreCount: tierResult.hitCount,
          valuableCount: tierResult.hitOptional,
          minorCount: 0,
          unwantedCount:
            substats.length -
            tierResult.hitCount -
            tierResult.hitOptional -
            (tierResult.hasFill ? 1 : 0),
          totalCount: substats.length,
          initial4Line: hasFourInitialSubstats,
        },
        embryoKey,
      };

      const ruleId = tierToRuleId(tierResult.tier);
      const embryoResult: EmbryoResult = {
        embryo: embryoMatch,
        label: tierToLabel(tierResult.tier),
        ruleId,
        reason: "",
        reasonArgs: tierReasonArgs(tierResult),
        tier: tierResult.tier,
      };
      embryoResults.push(embryoResult);
      evaluations.push({
        result: embryoResult,
        tierResult,
        embryoKey,
        tier: tierResult.tier,
        rarity: tierResult.matchedCondition?.rarity ?? Number.POSITIVE_INFINITY,
        scopedScore,
      });

      if (tierRank(tierResult.tier) < tierRank(bestTier)) {
        bestTier = tierResult.tier;
        bestTierResult = tierResult;
      }
    }

    // Flex check: tag only, does not change tier
    for (const flexPattern of artifact.rarity === 5 ? enabledFlex : []) {
      if (flexPattern.slot !== artifact.slotKey) continue;
      if (flexPattern.mainStat !== artifact.mainStatKey) continue;
      if (flexPattern.requiresFourInitialSubstats && !hasFourInitialSubstats)
        continue;
      if (!flexPattern.requiredSubs.every((stat) => substats.includes(stat)))
        continue;

      specialRules.push("offPiecePattern");
      break;
    }

    // Sort embryo results best-first; tiebreak by embryoKey so the
    // chosen group is deterministic.
    embryoResults.sort(
      (a, b) =>
        tierRank(a.tier ?? "fodder") - tierRank(b.tier ?? "fodder") ||
        (a.embryo.embryoKey ?? "").localeCompare(b.embryo.embryoKey ?? "")
    );

    const bestEmbryoResult = embryoResults[0] ?? null;
    const bestEmbryoKey = bestEmbryoResult?.embryo.embryoKey ?? null;

    if (embryoResults.length === 0) {
      prelims.push({
        artifact,
        equippedOn,
        embryoResults,
        evaluations,
        specialRules,
        bestLabel: "unlock",
        bestResult: {
          embryo: null as never,
          label: "unlock",
          ruleId: "noDemand",
          reason: "",
          reasonArgs: [],
          tier: "fodder",
        },
        bestTier: "fodder",
        bestTierResult: null,
        embryoKey: null,
        supplyDemand: null, // filled below in no-demand supply pass
      });
    } else {
      prelims.push({
        artifact,
        equippedOn,
        embryoResults,
        evaluations,
        specialRules,
        bestLabel: tierToLabel(bestTier),
        bestResult: bestEmbryoResult
          ? {
              ...bestEmbryoResult,
              label: tierToLabel(bestTier),
              tier: bestTier,
            }
          : null,
        bestTier,
        bestTierResult,
        embryoKey: bestEmbryoKey,
        supplyDemand: null,
      });
    }
  }

  // --- Supply/demand resolution ---
  //
  // Keep a stable artifact→embryo edge ordering independent of the current
  // strict/loose thresholds. Thresholds only decide which edges are eligible;
  // they do not change the rank key. This makes looser thresholds append
  // lower-ranked candidates instead of reshuffling already-kept artifacts.
  const allEdges: RankedEdge[] = [];
  for (const prelim of prelims) {
    for (const evaluation of prelim.evaluations) {
      if ((demandCounts.get(evaluation.embryoKey)?.demand ?? 0) === 0) continue;
      allEdges.push({ ...evaluation, prelim });
    }
  }
  const rankedEdges = buildStableOwnedEdges(allEdges, demandCounts);

  const supplyDemandByEdge = buildSupplyDemandByEdge(rankedEdges, demandCounts);
  const bestEdgeByPrelim = new Map<PrelimResult, RankedEdge>();
  for (const edge of rankedEdges) {
    if (!bestEdgeByPrelim.has(edge.prelim)) {
      bestEdgeByPrelim.set(edge.prelim, edge);
    }
  }
  const allocated = new Set<PrelimResult>();
  const usedCapacity = new Map<string, number>();
  const usedFillerCapacity = new Map<string, number>();

  const allocate = (edge: RankedEdge, ruleId: TriageRuleId) => {
    allocated.add(edge.prelim);
    edge.prelim.bestLabel = "lock";
    edge.prelim.bestResult = {
      ...edge.result,
      label: "lock",
      ruleId,
      tier: edge.tier,
    };
    edge.prelim.bestTier = edge.tier;
    edge.prelim.bestTierResult = edge.tierResult;
    edge.prelim.embryoKey = edge.embryoKey;
    edge.prelim.supplyDemand = supplyDemandByEdge.get(edge) ?? null;
  };

  // Prime, and optionally solid, are hard keeps. Build allocation deliberately
  // ignores special-rule tags, so anything selected here consumes the normal
  // reserve target. Unselected special-rule matches are promoted later.
  const alwaysLockSolidArtifacts =
    settings.backupAmountMode === "custom" && settings.alwaysLockSolidArtifacts;
  for (const edge of rankedEdges) {
    if (allocated.has(edge.prelim)) continue;
    if (edge.tier === "prime") {
      allocate(edge, "primeTierKeep");
      usedCapacity.set(
        edge.embryoKey,
        (usedCapacity.get(edge.embryoKey) ?? 0) + 1
      );
    } else if (alwaysLockSolidArtifacts && edge.tier === "solid") {
      allocate(edge, "solidTierKeep");
      usedCapacity.set(
        edge.embryoKey,
        (usedCapacity.get(edge.embryoKey) ?? 0) + 1
      );
    }
  }

  // Capacity-limited keeps for remaining solid/filler edges. Capacity is fixed
  // per embryo key, independent of threshold-dependent tier counts.
  for (const edge of rankedEdges) {
    if (allocated.has(edge.prelim)) continue;
    if (edge.tier !== "solid" && edge.tier !== "filler") continue;

    const demand = demandCounts.get(edge.embryoKey)?.demand ?? 0;
    const capacity = keepTarget(demand, settings.qualityMargin);
    const used = usedCapacity.get(edge.embryoKey) ?? 0;
    if (used >= capacity) continue;

    if (edge.tier === "filler") {
      const usedFiller = usedFillerCapacity.get(edge.embryoKey) ?? 0;
      if (usedFiller >= settings.fillerKeep) continue;
      usedFillerCapacity.set(edge.embryoKey, usedFiller + 1);
    }

    usedCapacity.set(edge.embryoKey, used + 1);
    allocate(
      edge,
      edge.tier === "solid" ? "solidTierKeep" : "fillerShortfallKeep"
    );
  }

  for (const prelim of prelims) {
    if (allocated.has(prelim)) continue;
    const bestEdge = bestEdgeByPrelim.get(prelim);
    if (bestEdge) {
      const ruleId =
        bestEdge.tier === "solid"
          ? "solidOversupplyUnlock"
          : bestEdge.tier === "filler"
            ? "fillerDefaultUnlock"
            : "fodderSubstatMismatch";
      prelim.bestLabel = "unlock";
      prelim.bestResult = {
        ...bestEdge.result,
        label: "unlock",
        ruleId,
        tier: bestEdge.tier,
      };
      prelim.bestTier = bestEdge.tier;
      prelim.bestTierResult = bestEdge.tierResult;
      prelim.embryoKey = bestEdge.embryoKey;
      prelim.supplyDemand = supplyDemandByEdge.get(bestEdge) ?? null;
    }
  }

  // --- No-demand supply count ---
  // Group no-demand artifacts by set+slot+mainStat so the UI can show fodder total.
  const noDemandGroups = new Map<string, PrelimResult[]>();
  for (const prelim of prelims) {
    if (prelim.embryoKey !== null) continue; // has demand, already resolved
    const key = `${prelim.artifact.setKey}:${prelim.artifact.slotKey}:${prelim.artifact.mainStatKey}`;
    if (!noDemandGroups.has(key)) noDemandGroups.set(key, []);
    noDemandGroups.get(key)!.push(prelim);
  }
  for (const group of noDemandGroups.values()) {
    for (const prelim of group) {
      prelim.supplyDemand = {
        demand: 0,
        supplyByTier: { prime: 0, solid: 0, filler: 0, fodder: group.length },
        rankInTier: 0,
        tierTotal: group.length,
      };
    }
  }

  // --- Special-rule lock promotion ---
  // These force lock without changing the tier determined by 4pc/2pc evaluation.
  for (const prelim of prelims) {
    if (prelim.bestLabel === "lock") continue;
    const specialRuleIds = prelim.specialRules;
    if (
      specialRuleIds.includes("supportSetErHoard") ||
      specialRuleIds.includes("allSetErHoard") ||
      specialRuleIds.includes("doubleCrit") ||
      specialRuleIds.includes("offPiecePattern")
    ) {
      const ruleId = specialRuleIds.includes("supportSetErHoard")
        ? "supportSetErHoard"
        : specialRuleIds.includes("allSetErHoard")
          ? "allSetErHoard"
          : specialRuleIds.includes("doubleCrit")
            ? "doubleCrit"
            : "offPiecePattern";
      setLabel(prelim, "lock", ruleId);
    }
  }

  // --- Set+slot minimum keep ---
  // Runs after special-rule promotions so off-piece/special locked artifacts are counted.
  //
  // Stability: when we need to fill the floor, prefer artifacts that are
  // already externally locked. Otherwise, rerunning triage right after
  // applying a previous "lock these" recommendation would leave those
  // externally-locked items with bestLabel="unlock" (because tier
  // classification doesn't know about artifact.lock), producing a spurious
  // "unlock these" recommendation AND a fresh "lock these" pick for the
  // same floor.
  if (settings.setSlotKeep > 0) {
    const setSlotGroups = new Map<string, PrelimResult[]>();
    for (const p of prelims) {
      const key = `${p.artifact.setKey}:${p.artifact.slotKey}`;
      if (!setSlotGroups.has(key)) setSlotGroups.set(key, []);
      setSlotGroups.get(key)!.push(p);
    }
    for (const group of setSlotGroups.values()) {
      const targetKeepCount = Math.min(settings.setSlotKeep, group.length);
      const algorithmLockedCount = group.filter(
        (prelim) => prelim.bestLabel === "lock"
      ).length;
      const neededKeepCount = targetKeepCount - algorithmLockedCount;
      if (neededKeepCount <= 0) continue;

      // Candidates: anything not already locked by the algorithm. Quality
      // always wins; current lock state is only an exact-quality stability
      // tiebreaker so old trash cannot displace a better floor candidate.
      const candidates = group
        .filter((prelim) => prelim.bestLabel !== "lock")
        .sort(
          (a, b) =>
            tierRank(a.bestTier) - tierRank(b.bestTier) ||
            setSlotFloorTiebreaker(a) - setSlotFloorTiebreaker(b) ||
            rollCount(b.artifact) - rollCount(a.artifact) ||
            b.artifact.level - a.artifact.level ||
            (b.artifact.lock ? 1 : 0) - (a.artifact.lock ? 1 : 0) ||
            a.artifact.id.localeCompare(b.artifact.id)
        );

      for (let i = 0; i < Math.min(neededKeepCount, candidates.length); i++) {
        setLabel(candidates[i], "lock", "setSlotFloorKeep");
        candidates[i].specialRules.push("setSlotFloor");
      }
    }
  }

  // Post-checks: level/equipped protection — tag only, no label change.
  // These are "protected" artifacts handled by the UI (shown in protected zone).
  //
  // High-level handling: when highLevelProtection is enabled, high-level
  // artifacts are auto-protected. When disabled, they flow through the normal
  // recommendation buckets, and any still marked "unlock" are run through the
  // concentration-value rules.
  for (const prelim of prelims) {
    const isHighLevel =
      settings.levelProtection > 0 &&
      prelim.artifact.level >= settings.levelProtection;

    if (isHighLevel) {
      if (settings.highLevelProtection) {
        prelim.specialRules.push("levelProtected");
      } else if (
        prelim.bestLabel === "unlock" &&
        (prelim.artifact.rarity === 5 || prelim.evaluations.length > 0)
      ) {
        const result = runConcentrationValueRules(prelim.artifact);
        if (result.kept) {
          setLabel(prelim, "lock", "concentrationValue");
          if (tierRank(prelim.bestTier) > tierRank("solid")) {
            prelim.bestTier = "solid";
            if (prelim.bestResult) {
              prelim.bestResult = { ...prelim.bestResult, tier: "solid" };
            }
          }
          prelim.specialRules.push(`concentrationValue:${result.reason}`);
        }
      }
    }

    if (settings.equippedProtection && prelim.equippedOn) {
      prelim.specialRules.push("equippedProtected");
    }
  }

  // Build final decisions
  const decisions = prelims.map((p) => ({
    artifact: p.artifact,
    label: p.bestLabel,
    decidingResult: p.bestResult,
    allResults: p.embryoResults,
    specialRules: p.specialRules,
    supplyDemand: p.supplyDemand,
  }));
  return {
    decisions: [...decisions, ...excludedFourStarDecisions],
    flexPatterns: allFlex,
    ownedKeepTarget,
    statistics: buildTriageStatistics({
      activeGroups: selectActiveBuildGroups(buildGroups, accountData, settings),
      buildGroups: allBuildGroups,
      demandGroups: demandCounts,
      artifacts: eligibleArtifacts.map(({ artifact }) => artifact),
      supply: rankedEdges.map((edge) => ({
        artifact: edge.prelim.artifact,
        embryoKey: edge.embryoKey,
        tier: edge.tier,
      })),
      decisions,
    }),
  };
}

function keepTarget(demand: number, margin: number) {
  return Math.min(demand * 3, demand + margin);
}

// Helpers

function tierRank(t: QualityTier): number {
  return QUALITY_TIER_RANK[t];
}

const ELEMENTAL_MAINS = new Set<string>([
  "pyro%",
  "hydro%",
  "anemo%",
  "electro%",
  "dendro%",
  "cryo%",
  "geo%",
]);

/**
 * Intrinsic roll-count tiebreaker: sum of each substat's value normalized
 * by its average roll. Higher = more "roll mass" on the artifact. Used as
 * a deterministic fine-grained tiebreaker between otherwise tied artifacts.
 */
function rollCount(a: ArtifactData): number {
  const rarity = a.rarity === 4 ? 4 : 5;
  let total = 0;
  for (const values of [a.substats, a.unactivatedSubstats]) {
    for (const [stat, val] of Object.entries(values ?? {})) {
      if (typeof val !== "number") continue;
      const avg = getSubstatAvgRoll(stat as SubStat, rarity);
      if (avg > 0) total += val / avg;
    }
  }
  return total;
}

function scoreTriageSlot(
  artifact: ArtifactData,
  weights: StatWeightMap
): number {
  const activatedScore = scoreSlot(artifact, weights);
  if (!artifact.unactivatedSubstats) return activatedScore;
  return (
    activatedScore +
    scoreSlot({ ...artifact, substats: artifact.unactivatedSubstats }, weights)
  );
}

type RankedTriageEdge = {
  prelim: { artifact: ArtifactData };
  result: EmbryoResult;
  embryoKey: string;
  tier: QualityTier;
  rarity: number;
  scopedScore: number;
};

/**
 * Stable rank inside a single demand queue. Rarity is raw end-to-end
 * probability; scopedScore uses the max stat weights for that queue.
 */
function compareRankedEdges(a: RankedTriageEdge, b: RankedTriageEdge): number {
  if (a.rarity !== b.rarity) return a.rarity - b.rarity;
  if (a.scopedScore !== b.scopedScore) return b.scopedScore - a.scopedScore;

  return (
    rollCount(b.prelim.artifact) - rollCount(a.prelim.artifact) ||
    b.prelim.artifact.level - a.prelim.artifact.level ||
    a.prelim.artifact.id.localeCompare(b.prelim.artifact.id) ||
    a.embryoKey.localeCompare(b.embryoKey) ||
    demandIdentity(a).localeCompare(demandIdentity(b))
  );
}

function mergeMaxStatWeights(
  weightsByKey: Map<string, StatWeightMap>,
  embryoKey: string,
  weights: StatWeightMap
): void {
  const merged = weightsByKey.get(embryoKey) ?? {};
  for (const [stat, weight] of Object.entries(weights) as [
    SubStat,
    number | undefined,
  ][]) {
    if (weight == null) continue;
    merged[stat] = Math.max(merged[stat] ?? 0, weight);
  }
  weightsByKey.set(embryoKey, merged);
}

function demandIdentity(edge: RankedTriageEdge): string {
  const demand = edge.result.embryo?.demand;
  if (!demand) return "";
  return `${demand.characterId}:${demand.buildId}`;
}

type DemandQueueStats = {
  demand: number;
  supply: number;
  pressure: number;
};

function compareQueueKeys(
  a: string,
  b: string,
  stats: Map<string, DemandQueueStats>
): number {
  const sa = stats.get(a);
  const sb = stats.get(b);
  return (
    (sb?.pressure ?? 0) - (sa?.pressure ?? 0) ||
    (sb?.demand ?? 0) - (sa?.demand ?? 0) ||
    (sa?.supply ?? 0) - (sb?.supply ?? 0) ||
    a.localeCompare(b)
  );
}

function compareOwnershipConflict<T extends RankedTriageEdge>(
  a: T,
  b: T,
  stats: Map<string, DemandQueueStats>
): number {
  if (a.rarity !== b.rarity) return a.rarity - b.rarity;
  const keyRank = compareQueueKeys(a.embryoKey, b.embryoKey, stats);
  if (keyRank !== 0) return keyRank;
  if (a.embryoKey === b.embryoKey && a.scopedScore !== b.scopedScore) {
    return b.scopedScore - a.scopedScore;
  }
  return (
    a.prelim.artifact.id.localeCompare(b.prelim.artifact.id) ||
    a.embryoKey.localeCompare(b.embryoKey) ||
    demandIdentity(a).localeCompare(demandIdentity(b))
  );
}

function buildStableOwnedEdges<T extends RankedTriageEdge>(
  edges: T[],
  demandCounts: Map<string, TriageDemandGroup>
): T[] {
  const dedupedByKeyAndArtifact = new Map<string, T>();
  for (const edge of edges) {
    const dedupeKey = `${edge.embryoKey}\u0000${edge.prelim.artifact.id}`;
    const existing = dedupedByKeyAndArtifact.get(dedupeKey);
    if (!existing || compareRankedEdges(edge, existing) < 0) {
      dedupedByKeyAndArtifact.set(dedupeKey, edge);
    }
  }

  const edgesByKey = new Map<string, T[]>();
  for (const edge of dedupedByKeyAndArtifact.values()) {
    if (!edgesByKey.has(edge.embryoKey)) edgesByKey.set(edge.embryoKey, []);
    edgesByKey.get(edge.embryoKey)!.push(edge);
  }

  const stats = new Map<string, DemandQueueStats>();
  for (const [embryoKey, keyEdges] of edgesByKey) {
    keyEdges.sort(compareRankedEdges);
    const demand = demandCounts.get(embryoKey)?.demand ?? 0;
    const supply = keyEdges.length;
    stats.set(embryoKey, {
      demand,
      supply,
      pressure: supply > 0 ? demand / supply : 0,
    });
  }

  const keyOrder = [...edgesByKey.keys()].sort((a, b) =>
    compareQueueKeys(a, b, stats)
  );
  const maxQueueLength = Math.max(
    0,
    ...[...edgesByKey.values()].map((keyEdges) => keyEdges.length)
  );
  const ownedEdges: T[] = [];
  const claimedArtifactIds = new Set<string>();

  for (let rank = 0; rank < maxQueueLength; rank++) {
    const candidatesByArtifact = new Map<string, T[]>();
    for (const embryoKey of keyOrder) {
      const edge = edgesByKey.get(embryoKey)?.[rank];
      if (!edge || claimedArtifactIds.has(edge.prelim.artifact.id)) continue;
      const artifactId = edge.prelim.artifact.id;
      if (!candidatesByArtifact.has(artifactId)) {
        candidatesByArtifact.set(artifactId, []);
      }
      candidatesByArtifact.get(artifactId)!.push(edge);
    }

    const roundWinners: T[] = [];
    for (const candidates of candidatesByArtifact.values()) {
      candidates.sort((a, b) => compareOwnershipConflict(a, b, stats));
      roundWinners.push(candidates[0]);
    }

    roundWinners.sort((a, b) => compareOwnershipConflict(a, b, stats));
    for (const edge of roundWinners) {
      if (claimedArtifactIds.has(edge.prelim.artifact.id)) continue;
      claimedArtifactIds.add(edge.prelim.artifact.id);
      ownedEdges.push(edge);
    }
  }

  return ownedEdges;
}

function buildSupplyDemandByEdge<T extends RankedTriageEdge>(
  edges: T[],
  demandCounts: Map<string, TriageDemandGroup>
): Map<T, SupplyDemandInfo> {
  const result = new Map<T, SupplyDemandInfo>();
  const edgesByKey = new Map<string, T[]>();
  for (const edge of edges) {
    if (!edgesByKey.has(edge.embryoKey)) edgesByKey.set(edge.embryoKey, []);
    edgesByKey.get(edge.embryoKey)!.push(edge);
  }

  for (const [embryoKey, keyEdges] of edgesByKey) {
    const demand = demandCounts.get(embryoKey)?.demand ?? 0;
    const supplyByTier: Record<QualityTier, number> = {
      prime: 0,
      solid: 0,
      filler: 0,
      fodder: 0,
    };
    for (const edge of keyEdges) {
      supplyByTier[edge.tier]++;
    }

    for (const tier of QUALITY_TIERS) {
      const tierEdges = keyEdges
        .filter((edge) => edge.tier === tier)
        .sort(compareRankedEdges);
      for (let i = 0; i < tierEdges.length; i++) {
        result.set(tierEdges[i], {
          demand,
          supplyByTier,
          rankInTier: i + 1,
          tierTotal: tierEdges.length,
        });
      }
    }
  }

  return result;
}

/** Lower = better. Used when set-slot floor promotes same-tier artifacts. */
function setSlotFloorTiebreaker(prelim: { artifact: ArtifactData }): number {
  const artifact = prelim.artifact;
  const subs = getAllSubstats(artifact);
  let score = 0;
  // 4-line is best
  if (!startedWithFourSubstats(artifact)) score += 100;
  // elemental main stat
  if (!ELEMENTAL_MAINS.has(artifact.mainStatKey)) score += 50;
  // desirable stats in main or subs
  const hasStatInMainOrSubs = (stat: SubStat) =>
    artifact.mainStatKey === stat || subs.includes(stat);
  if (!hasStatInMainOrSubs("er")) score += 25;
  if (!hasStatInMainOrSubs("cr")) score += 12;
  if (!hasStatInMainOrSubs("cd")) score += 6;
  if (!hasStatInMainOrSubs("em")) score += 3;
  return score;
}

function tierToLabel(t: QualityTier): TriageLabel {
  return t === "prime" || t === "solid" ? "lock" : "unlock";
}

function tierToRuleId(t: QualityTier): TriageRuleId {
  return t === "prime"
    ? "primeTierKeep"
    : t === "solid"
      ? "solidTierKeep"
      : t === "filler"
        ? "fillerDefaultUnlock"
        : "fodderTier";
}

function tierReasonArgs(tr: TierResult): (string | number)[] {
  return [tr.hitCount, tr.hitOptional, tr.hitTotal];
}

function setLabel(
  p: { bestLabel: TriageLabel; bestResult: EmbryoResult | null },
  label: TriageLabel,
  ruleId: TriageRuleId
) {
  p.bestLabel = label;
  if (p.bestResult) {
    p.bestResult = { ...p.bestResult, label, ruleId };
  }
}
