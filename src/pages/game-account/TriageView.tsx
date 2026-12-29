import { TriangleAlert } from "lucide-react";
import {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router-dom";
import { AccountDataNeedsBothState } from "@/components/game-account/AccountDataNeedsBothState";
import { AccountDataSourceAgeBadge } from "@/components/game-account/AccountDataSourceAge";
import {
  type SortDimension,
  TriageHeader,
  type TriageStatusFilter,
} from "@/components/game-account/TriageHeader";
import {
  TriageTabContent,
  type TriageTabContentHandle,
} from "@/components/game-account/TriageTabContent";
import { ScrollLayout } from "@/components/layout/ScrollLayout";
import { useLanguage } from "@/contexts/LanguageContext";
import type { Slot } from "@/domain/enums";
import {
  QUALITY_TIER_RANK,
  QUALITY_TIERS,
} from "@/domain/game-account/triage/constants";
import { isTriageRarityProtected } from "@/domain/game-account/triage/eligibility";
import { runTriage } from "@/domain/game-account/triage/triageEngine";
import type {
  FlexPattern,
  QualityTier,
  TriageDecision,
} from "@/domain/game-account/triage/types";
import { useActiveAccount } from "@/hooks/useActiveAccount";
import { buildTriageInstructions } from "@/providers/scanner/companion/instructions";
import { useArtifactScoreStore } from "@/stores/useArtifactScoreStore";
import {
  selectEnabledBuildGroups,
  selectResolvedBuildGroups,
  useBuildsStore,
} from "@/stores/useBuildsStore";
import {
  selectActiveTriageSettings,
  useTriageStore,
} from "@/stores/useTriageStore";

interface TriageViewProps {
  onOpenImport?: () => void;
  onShowTour?: () => void;
}

const SLOT_ORDER: Record<string, number> = {
  flower: 0,
  plume: 1,
  sands: 2,
  goblet: 3,
  circlet: 4,
};

function getDecisionStatus(decision: TriageDecision): TriageStatusFilter {
  if (decision.label === "unlock") return "unlocked";
  if (decision.decidingResult?.ruleId === "offPiecePattern")
    return "flexRuleLocked";
  return "otherLocked";
}

const ARTIFACT_LIMIT = 2700;

export function TriageView({ onOpenImport, onShowTour }: TriageViewProps) {
  const { t } = useLanguage();
  const activeAccount = useActiveAccount();
  const accountData = activeAccount?.data ?? null;
  const buildGroups = useBuildsStore(selectEnabledBuildGroups);
  const allBuildGroups = useBuildsStore(selectResolvedBuildGroups);
  const globalConfig = useArtifactScoreStore((s) => s.config.global);

  const tabContentRef = useRef<TriageTabContentHandle | null>(null);

  const settings = useTriageStore(selectActiveTriageSettings);
  const setSettings = useTriageStore((s) => s.setSettings);

  const [tierFilter, setTierFilter] = useState<Set<QualityTier>>(
    new Set(QUALITY_TIERS)
  );
  const [artifactSetFilter, setArtifactSetFilter] = useState<Set<string>>(
    new Set()
  );
  const [slotFilter, setSlotFilter] = useState<Set<Slot>>(new Set());
  const [statusFilter, setStatusFilter] = useState<Set<TriageStatusFilter>>(
    new Set()
  );

  const [activeSortDim, setActiveSortDim] = useState<SortDimension>("name");
  const [activeSortDir, setActiveSortDir] = useState<"asc" | "desc">("desc");

  const toggleSort = useCallback(
    (dim: SortDimension) => {
      if (activeSortDim === dim) {
        setActiveSortDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setActiveSortDim(dim);
        setActiveSortDir("desc");
      }
    },
    [activeSortDim]
  );

  const toggleTier = (tier: QualityTier) => {
    setTierFilter((prev) => {
      const next = new Set(prev);
      if (next.has(tier)) {
        if (next.size > 1) next.delete(tier);
      } else {
        next.add(tier);
      }
      return next;
    });
  };

  const deferredSettings = useDeferredValue(settings);
  const deferredBuildGroups = useDeferredValue(buildGroups);
  const deferredAllBuildGroups = useDeferredValue(allBuildGroups);
  const isStale =
    deferredSettings !== settings ||
    deferredBuildGroups !== buildGroups ||
    deferredAllBuildGroups !== allBuildGroups;

  const { decisions, flexPatterns, statistics, ownedKeepTarget } =
    useMemo(() => {
      if (!accountData)
        return {
          decisions: [] as TriageDecision[],
          ownedKeepTarget: 0,
          flexPatterns: [] as FlexPattern[],
          statistics: {
            sets: [],
            characters: [],
            totalDemand: 0,
            totalSupply: 0,
            totalBuilds: 0,
            totalActiveBuilds: 0,
            totalGap: 0,
            keepReasons: { prime: 0, solid: 0, filler: 0, flex: 0, other: 0 },
          },
        };
      return runTriage(
        accountData,
        deferredBuildGroups,
        deferredSettings,
        deferredAllBuildGroups,
        globalConfig
      );
    }, [
      accountData,
      deferredBuildGroups,
      deferredSettings,
      deferredAllBuildGroups,
      globalConfig,
    ]);

  const hasSP = useCallback(
    (d: TriageDecision) =>
      d.specialRules.includes("levelProtected") ||
      d.specialRules.includes("equippedProtected") ||
      isTriageRarityProtected(d),
    []
  );
  const passesTier = useCallback(
    (d: TriageDecision) =>
      isTriageRarityProtected(d) ||
      tierFilter.has(d.decidingResult?.tier ?? "fodder"),
    [tierFilter]
  );
  const passesFilters = useCallback(
    (d: TriageDecision) =>
      passesTier(d) &&
      (artifactSetFilter.size === 0 ||
        artifactSetFilter.has(d.artifact.setKey)) &&
      (slotFilter.size === 0 || slotFilter.has(d.artifact.slotKey)) &&
      (statusFilter.size === 0 ||
        isTriageRarityProtected(d) ||
        statusFilter.has(getDecisionStatus(d))),
    [passesTier, artifactSetFilter, slotFilter, statusFilter]
  );
  const sortDecisions = useCallback(
    (arr: TriageDecision[]) => {
      const compareName = (a: TriageDecision, b: TriageDecision) => {
        const aa = a.artifact;
        const bb = b.artifact;
        return (
          aa.setKey.localeCompare(bb.setKey) ||
          (SLOT_ORDER[aa.slotKey] ?? 9) - (SLOT_ORDER[bb.slotKey] ?? 9) ||
          aa.mainStatKey.localeCompare(bb.mainStatKey)
        );
      };
      const compareTier = (a: TriageDecision, b: TriageDecision) =>
        QUALITY_TIER_RANK[a.decidingResult?.tier ?? "fodder"] -
        QUALITY_TIER_RANK[b.decidingResult?.tier ?? "fodder"];
      const compareLevel = (a: TriageDecision, b: TriageDecision) =>
        b.artifact.level - a.artifact.level;

      const cmpMap: Record<
        SortDimension,
        (a: TriageDecision, b: TriageDecision) => number
      > = { name: compareName, tier: compareTier, level: compareLevel };

      const defaultOrder: SortDimension[] = ["name", "tier", "level"];
      const ordered = activeSortDim
        ? [activeSortDim, ...defaultOrder.filter((d) => d !== activeSortDim)]
        : defaultOrder;

      return arr.sort((a, b) => {
        for (const dim of ordered) {
          const raw = cmpMap[dim](a, b);
          if (raw === 0) continue;
          return dim === activeSortDim && activeSortDir === "asc" ? -raw : raw;
        }
        return 0;
      });
    },
    [activeSortDim, activeSortDir]
  );

  const recommendLock = useMemo(
    () =>
      sortDecisions(
        decisions.filter(
          (d) =>
            d.label === "lock" &&
            !d.artifact.lock &&
            !hasSP(d) &&
            passesFilters(d)
        )
      ),
    [decisions, hasSP, passesFilters, sortDecisions]
  );

  const noAction = useMemo(
    () => sortDecisions(decisions.filter((d) => hasSP(d) && passesFilters(d))),
    [decisions, hasSP, passesFilters, sortDecisions]
  );

  const recommendUnlock = useMemo(
    () =>
      sortDecisions(
        decisions.filter(
          (d) =>
            d.label === "unlock" &&
            d.artifact.lock &&
            !hasSP(d) &&
            passesFilters(d)
        )
      ),
    [decisions, hasSP, passesFilters, sortDecisions]
  );

  const lockArtifacts = useMemo(
    () => recommendLock.map((d) => d.artifact),
    [recommendLock]
  );
  const unlockArtifacts = useMemo(
    () => recommendUnlock.map((d) => d.artifact),
    [recommendUnlock]
  );
  const buildManagerInstructions = useCallback(
    (rarities?: readonly (4 | 5)[]) =>
      buildTriageInstructions(lockArtifacts, unlockArtifacts, rarities),
    [lockArtifacts, unlockArtifacts]
  );

  const noChange = useMemo(() => {
    const otherIds = new Set([
      ...recommendLock.map((d) => d.artifact.id),
      ...recommendUnlock.map((d) => d.artifact.id),
      ...noAction.map((d) => d.artifact.id),
    ]);
    return sortDecisions(
      decisions.filter((d) => !otherIds.has(d.artifact.id) && passesFilters(d))
    );
  }, [
    decisions,
    recommendLock,
    recommendUnlock,
    noAction,
    passesFilters,
    sortDecisions,
  ]);

  const hasAnyBuilds = buildGroups.length > 0;

  if (!accountData || !hasAnyBuilds) {
    return (
      <ScrollLayout>
        <AccountDataNeedsBothState
          needsAccountData={!accountData}
          needsBuilds={!hasAnyBuilds}
          onOpenImport={onOpenImport}
          onShowTour={onShowTour}
        />
      </ScrollLayout>
    );
  }

  return (
    <ScrollLayout
      header={
        <>
          {ownedKeepTarget > ARTIFACT_LIMIT && (
            <div
              role="status"
              className="mb-2 flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm"
            >
              <TriangleAlert
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-primary"
              />
              <span>
                {t
                  .ui("triage.capacityWarning")
                  .replace("{target}", String(ownedKeepTarget))
                  .replace("{limit}", String(ARTIFACT_LIMIT))}{" "}
                <Link
                  className="font-semibold text-primary underline underline-offset-2"
                  to="/artifact-filter/configure?minBuilds=3"
                >
                  {t.ui("triage.reviewBuilds")}
                </Link>
              </span>
            </div>
          )}
          <TriageHeader
            t={t}
            isStale={isStale}
            settings={settings}
            onSettingsChange={setSettings}
            flexPatterns={flexPatterns}
            decisions={decisions}
            statistics={statistics}
            tierFilter={tierFilter}
            onToggleTier={toggleTier}
            artifactSetFilter={artifactSetFilter}
            onArtifactSetFilterChange={setArtifactSetFilter}
            slotFilter={slotFilter}
            onSlotFilterChange={setSlotFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            activeSortDim={activeSortDim}
            activeSortDir={activeSortDir}
            onToggleSort={toggleSort}
            buildManagerInstructions={buildManagerInstructions}
            tabContentRef={tabContentRef}
            sourceAgeBadge={
              <AccountDataSourceAgeBadge
                lastUpdate={activeAccount?.lastUpdate}
              />
            }
          />
        </>
      }
    >
      <TriageTabContent
        t={t}
        isStale={isStale}
        recommendLock={recommendLock}
        recommendUnlock={recommendUnlock}
        noAction={noAction}
        noChange={noChange}
        handleRef={tabContentRef}
      />
    </ScrollLayout>
  );
}
