import { ArrowRight, Loader2, Play } from "lucide-react";
import { type ReactNode, useCallback, useId, useState } from "react";
import {
  ArtifactHalfSetEffect,
  ArtifactSetEffects,
  WeaponEffect,
} from "@/components/shared/EquipmentEffects";
import { ItemIcon } from "@/components/shared/ItemIcon";
import { PinnedHoverCard } from "@/components/shared/PinnedHoverCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import {
  OptionButton,
  OptionButtonCell,
  OptionButtonRow,
} from "@/components/ui/option-button";
import { Progress } from "@/components/ui/progress";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import type { useLanguage } from "@/contexts/LanguageContext";
import type { WeaponChoiceProgress } from "@/domain/combat/analyzer/weaponChoice";
import { DEFAULT_CALC_CONTEXT } from "@/domain/combat/damage/constants";
import { getOptionDef } from "@/domain/combat/damage/core/registry";
import type { TeamMeta } from "@/domain/combat/damage/core/teamMeta";
import type { CalcContext } from "@/domain/combat/damage/types";
import type { SubStat } from "@/domain/enums";
import type { ArtifactSetConfig } from "@/domain/models";
import {
  artifactsById,
  charactersById,
  weaponsById,
} from "@/domain/reference/catalog";
import { fmtDamage } from "@/domain/team/displayFormatter";
import type {
  ArtifactAssignmentSuggestion,
  ChoiceRanking,
  InfeasibleChoice,
  TeamComp,
  TeamSetupConfig,
  WeaponChoiceResult,
} from "@/domain/team/types";
import { getAssetUrl } from "@/lib/assets/urls.ts";
import { cn } from "@/lib/utils";
import {
  CARD_BODY_CLS,
  CARD_CLS,
  CARD_HEADER_CLS,
  CARD_TITLE_CLS,
  CONTROLS_CLS,
} from "./cardStyles";
import {
  CharCrErSettings,
  EnemyInputs,
  RollQualityInputs,
  StellarDirectCoeffInput,
} from "./GeneratorControls";
import { TeamCharacterGrid } from "./TeamCharacterGrid";
import { TeamResultStorageNotice } from "./TeamResultStorageNotice";

// Substat display order (most common optimization targets first)
const SUBSTAT_ORDER: SubStat[] = [
  "cr",
  "cd",
  "atk%",
  "hp%",
  "def%",
  "em",
  "er",
  "atk",
  "hp",
  "def",
];

function getHalfSetStatLabel(
  halfSetId: string,
  t: WeaponChoiceResultCardProps["t"]
): string {
  const [statKey] = halfSetId.split("-");
  return statKey ? t.statShort(statKey) : halfSetId;
}

function getArtifactSetLabel(
  artifactSet: ArtifactSetConfig,
  t: WeaponChoiceResultCardProps["t"]
): string {
  if (artifactSet.type === "4pc") return t.artifact(artifactSet.setId);

  return artifactSet.halfSetIds
    .map((halfSetId) => getHalfSetStatLabel(halfSetId, t))
    .join(" + ");
}

function getArtifactAssignmentKey(
  artifactSet: ArtifactSetConfig | null
): string {
  if (!artifactSet) return "none";
  if (artifactSet.type === "4pc") return artifactSet.setId;
  return [...artifactSet.halfSetIds].sort().join("+");
}

function ExcludedChoiceList({
  choices,
  t,
}: {
  choices: InfeasibleChoice[];
  t: WeaponChoiceResultCardProps["t"];
}) {
  if (choices.length === 0) return null;
  return (
    <details className="border-t border-border text-xs">
      <summary className="cursor-pointer px-2 py-2 text-destructive">
        {t
          .ui("teamComp.excludedChoices")
          .replace("{0}", String(choices.length))}
      </summary>
      <ul className="max-h-60 space-y-2 overflow-y-auto px-2 pb-2">
        {choices.map((choice) => (
          <li
            key={
              choice.type === "weapon"
                ? `${choice.weaponId}-${choice.refinement}`
                : getArtifactAssignmentKey(choice.artifactSet)
            }
            className="space-y-0.5 break-words"
          >
            <div className="font-medium">
              {choice.type === "weapon"
                ? `${t.weapon(choice.weaponId)} R${choice.refinement}`
                : getArtifactSetLabel(choice.artifactSet, t)}
            </div>
            {Object.entries(choice.failReasons).map(([charId, reason]) => (
              <p key={charId} className="text-destructive">
                {t.character(charId)}:{" "}
                {reason.kind === "er-unmet"
                  ? t
                      .ui("teamComp.requirementErUnmet")
                      .replace("{0}", String(Math.round(reason.minEr * 100)))
                  : t
                      .ui("teamComp.requirementCrUnmet")
                      .replace("{0}", String(Math.round(reason.minCr * 100)))}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ChoiceCombatOptions({
  options,
  t,
}: {
  options?: Record<string, string>;
  t: WeaponChoiceResultCardProps["t"];
}) {
  return Object.entries(options ?? {}).map(([entityId, value]) => {
    const definition = getOptionDef(entityId);
    const choice = definition?.choices.find((entry) => entry.value === value);
    return definition && choice ? (
      <div key={entityId} className="text-xs">
        {t.resolveLabel(definition.label)}: {t.resolveLabel(choice.label)}
      </div>
    ) : null;
  });
}

const MIN_ASSIGNMENT_IMPROVEMENT_PERCENT = 0.05;

function hasArtifactAssignmentImprovement(
  suggestion: ArtifactAssignmentSuggestion
): boolean {
  return (
    Math.max(0, suggestion.percentImprovement) >
    MIN_ASSIGNMENT_IMPROVEMENT_PERCENT
  );
}

function formatArtifactProgressTarget(
  target: string,
  t: WeaponChoiceResultCardProps["t"]
): string {
  if (!target.includes("+")) return t.artifact(target);
  return target
    .split("+")
    .map((halfSetId) => getHalfSetStatLabel(halfSetId, t))
    .join(" + ");
}

function ArtifactChoiceHoverIcon({
  artifactSet,
}: {
  artifactSet: ArtifactSetConfig;
}) {
  if (artifactSet.type === "4pc") {
    return (
      <ItemIcon
        artifactSetId={artifactSet.setId}
        size="sm"
        className="shrink-0"
      />
    );
  }

  return <ItemIcon halfSetIds={artifactSet.halfSetIds} size="sm" />;
}

function ArtifactChoiceRowIcon({
  artifactSet,
  label,
}: {
  artifactSet: ArtifactSetConfig;
  label: string;
}) {
  if (artifactSet.type === "4pc") {
    const artifact = artifactsById[artifactSet.setId];
    if (artifact) {
      return (
        <img
          src={getAssetUrl(artifact.imagePaths.flower)}
          alt={label}
          className="w-5 h-5 lg:w-7 lg:h-7 object-cover shrink-0"
          draggable={false}
        />
      );
    }
  }

  return (
    <div
      className={cn(
        "grid place-items-center shrink-0 rounded-md border border-border bg-background/50 font-bold text-muted-foreground",
        "w-5 h-5 lg:w-7 lg:h-7 text-xs"
      )}
    >
      2+2
    </div>
  );
}

interface WeaponChoiceResultCardProps {
  teamComp: TeamComp;
  setupConfig: TeamSetupConfig;
  characters: (string | null)[];
  weapons: (string | null)[];
  artifacts: (ArtifactSetConfig | null)[];
  teamMeta: TeamMeta;
  onTeamCompChange: (comp: TeamComp) => void;
  onSetupConfigChange: (
    updater:
      | Partial<TeamSetupConfig>
      | ((config: TeamSetupConfig) => TeamSetupConfig)
  ) => void;
  setChoiceResult: (
    mode: "weapon" | "artifact",
    result: WeaponChoiceResult | null
  ) => void;
  charIds: string[];
  isComputing: boolean;
  choiceMode: "weapon" | "artifact";
  result: WeaponChoiceResult | null;
  progress?: WeaponChoiceProgress;
  error: Error | null;
  onRun: () => void;
  runDisabled?: boolean;
  ownedWeaponsOnly?: boolean;
  onChoiceModeChange?: (mode: "weapon" | "artifact") => void;
  onOwnedWeaponsOnlyChange?: (owned: boolean) => void;
  hasAccount?: boolean;
  hasOwnedCompatibleWeapons?: boolean;
  onStop: () => void;
  t: ReturnType<typeof useLanguage>["t"];
}

// ─── Character panel header (reused across all states) ───

function CharPanelHeader({
  charId,
  t,
}: {
  charId: string;
  t: WeaponChoiceResultCardProps["t"];
}) {
  return (
    <div className="flex items-center gap-1 px-1.5 py-1.5 lg:gap-1.5 lg:px-2 border-b border-border bg-background/50">
      {charactersById[charId] && (
        <img
          src={getAssetUrl(charactersById[charId].imagePath)}
          alt={t.character(charId)}
          className="w-5 h-5 lg:w-6 lg:h-6 rounded-full shrink-0"
        />
      )}
      <span className="text-xs md:text-sm lg:text-xs xl:text-sm font-bold truncate">
        {t.character(charId)}
      </span>
    </div>
  );
}

// ─── Weapon entry hover card content ───

function WeaponDetailContent({
  entry,
  characters,
  weapons,
  charId,
  t,
  onApply,
}: {
  entry: ChoiceRanking;
  characters?: (string | null)[];
  weapons?: (string | null)[];
  charId: string;
  t: WeaponChoiceResultCardProps["t"];
  onApply?: () => void;
}) {
  const charIndex = characters?.indexOf(charId) ?? -1;
  const currentWeaponId = weapons && charIndex >= 0 ? weapons[charIndex] : null;

  return (
    <div className="space-y-2 text-xs">
      {onApply && (
        <Button size="sm" className="w-full" onClick={onApply}>
          {t.ui("teamComp.applyToRoster")}
        </Button>
      )}
      {/* Header: weapon + artifact set icons */}
      <div className="flex items-center gap-2">
        {entry.type === "artifact" ? (
          <ArtifactChoiceHoverIcon artifactSet={entry.artifactSet} />
        ) : (
          <ItemIcon weaponId={entry.weaponId} size="xs" className="shrink-0" />
        )}
        <div className="flex-1 min-w-0">
          <div className="font-bold text-sm">
            {entry.type === "artifact"
              ? getArtifactSetLabel(entry.artifactSet, t)
              : `${t.weapon(entry.weaponId)} R${entry.refinement}`}
          </div>
          <div className="text-muted-foreground">
            {entry.percentOfBest.toFixed(1)}%
          </div>
        </div>
        {entry.type === "artifact" && currentWeaponId ? (
          <ItemIcon weaponId={currentWeaponId} size="xs" className="shrink-0" />
        ) : entry.artifactSetIds ? (
          <div className="flex gap-0.5 shrink-0">
            {entry.artifactSetIds.map((setId) => (
              <ItemIcon key={setId} artifactSetId={setId} size="xs" />
            ))}
          </div>
        ) : null}
      </div>

      <div className="space-y-3 border-t border-border pt-1.5">
        {entry.type === "artifact" ? (
          entry.artifactSet.type === "4pc" ? (
            <ArtifactSetEffects setId={entry.artifactSet.setId} />
          ) : (
            entry.artifactSet.halfSetIds.map((halfSetId, index) => (
              <ArtifactHalfSetEffect
                key={`${halfSetId}-${index}`}
                halfSetId={halfSetId}
              />
            ))
          )
        ) : (
          <WeaponEffect
            weaponId={entry.weaponId}
            refinement={entry.refinement}
          />
        )}
      </div>

      {/* Total damage */}
      {entry.type === "artifact" && (
        <ChoiceCombatOptions options={entry.combatOptions} t={t} />
      )}
      <div className="flex justify-between border-t border-border pt-1.5">
        <span className="text-muted-foreground">
          {t.ui("teamComp.totalDamage")}
        </span>
        <span className="font-mono font-bold">{fmtDamage(entry.damage)}</span>
      </div>

      {/* Main stats */}
      {entry.mainStats && (
        <div className="border-t border-border pt-1.5">
          <div className="text-muted-foreground mb-1 font-semibold">
            {t.ui("teamComp.mainStats")}
          </div>
          <div className="grid grid-cols-3 gap-1 text-center">
            {(
              [
                ["sands", entry.mainStats.sands],
                ["goblet", entry.mainStats.goblet],
                ["circlet", entry.mainStats.circlet],
              ] as const
            ).map(([slot, stat]) => (
              <div key={slot}>
                <div className="text-[10px] text-muted-foreground">
                  {t.slot(slot)}
                </div>
                <div className="font-semibold">{t.statShort(stat)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Substat allocation (roll counts) */}
      {entry.substatRolls && (
        <div className="border-t border-border pt-1.5">
          <div className="text-muted-foreground mb-1 font-semibold">
            {t.ui("teamComp.substatAllocation")}
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
            {SUBSTAT_ORDER.filter(
              (s) =>
                entry.substatRolls![s] != null && entry.substatRolls![s]! > 0
            ).map((stat) => {
              const rolls = entry.substatRolls![stat]!;
              return (
                <div key={stat} className="flex justify-between">
                  <span className="text-muted-foreground">{t.stat(stat)}</span>
                  <span className="font-mono font-bold">
                    {Number.isInteger(rolls) ? rolls : rolls.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Per-character weapon ranking panel ───

/** Compute how many top entries to highlight.
 *  - All entries ≥99% baseline, capped at 5
 *  - Exception: if #1 is a 5★ R5, extend highlight to include its R1 entry (even if >5) */
function getHighlightCount(rankings: ChoiceRanking[]): number {
  if (rankings.length === 0) return 0;
  let count = 0;
  for (const r of rankings) {
    if (r.percentOfBest >= 99) count++;
    else break;
  }
  count = Math.min(count, 5);

  const top = rankings[0];
  if (top.type === "artifact") return count;
  const topRes = weaponsById[top.weaponId];
  if (topRes?.rarity === 5 && top.refinement === 5) {
    const r1Idx = rankings.findIndex(
      (r) =>
        r.type !== "artifact" &&
        r.weaponId === top.weaponId &&
        r.refinement === 1
    );
    if (r1Idx >= 0) count = Math.max(count, r1Idx + 1);
  }

  return count;
}

function WeaponEntryRow({
  entry,
  characters,
  weapons,
  charId,
  idx,
  isTop,
  isMobile,
  t,
  onApply,
}: {
  entry: ChoiceRanking;
  characters?: (string | null)[];
  weapons?: (string | null)[];
  charId: string;
  idx: number;
  isTop: boolean;
  isMobile: boolean;
  t: WeaponChoiceResultCardProps["t"];
  onApply?: () => void;
}) {
  let icon: ReactNode = null;
  let label = "";
  let detailLabel = "";
  let refinementLabel: ReactNode = null;

  if (entry.type === "artifact") {
    label = getArtifactSetLabel(entry.artifactSet, t);
    detailLabel = label;
    icon = (
      <ArtifactChoiceRowIcon artifactSet={entry.artifactSet} label={label} />
    );
  } else {
    const weapon = weaponsById[entry.weaponId];
    label = t.weapon(entry.weaponId);
    detailLabel = `${label} R${entry.refinement}`;
    refinementLabel = (
      <span className="text-muted-foreground shrink-0">
        R{entry.refinement}
      </span>
    );
    if (weapon) {
      icon = (
        <img
          src={getAssetUrl(weapon.imagePath)}
          alt={label}
          className="w-5 h-5 lg:w-7 lg:h-7 object-cover shrink-0"
          draggable={false}
        />
      );
    }
  }

  const row = (
    <button
      type="button"
      aria-label={detailLabel}
      className={cn(
        "flex w-full items-center gap-1 px-1 py-1.5 text-left text-xs md:text-sm lg:gap-1.5 lg:px-2 lg:text-xs xl:text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
        isTop
          ? "bg-primary/10 border border-primary/30"
          : "border border-transparent",
        "cursor-pointer hover:bg-accent"
      )}
    >
      <span className="w-4 lg:w-5 text-right text-muted-foreground font-mono shrink-0">
        {idx + 1}
      </span>
      {icon}
      <span className="truncate flex-1 font-medium">{label}</span>
      {refinementLabel}
      <span
        className={cn(
          "w-11 lg:w-14 text-right font-mono font-bold shrink-0",
          isTop ? "text-primary" : "text-foreground"
        )}
      >
        {entry.percentOfBest.toFixed(1)}%
      </span>
    </button>
  );

  // Mobile: tap to open drawer
  if (isMobile) {
    return (
      <Drawer>
        <DrawerTrigger asChild>{row}</DrawerTrigger>
        <DrawerContent className="bg-popover border-t border-border">
          <DrawerTitle className="sr-only">{label}</DrawerTitle>
          <DrawerDescription className="sr-only">
            {detailLabel}
          </DrawerDescription>
          <div className="p-4 pt-2 safe-area-bottom max-w-sm mx-auto w-full max-h-[80vh] overflow-y-auto">
            <WeaponDetailContent
              entry={entry}
              characters={characters}
              weapons={weapons}
              charId={charId}
              t={t}
              onApply={onApply}
            />
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  // Desktop: hover to preview; click to keep the details open.
  return (
    <PinnedHoverCard
      side="right"
      className="w-80 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3 border-border bg-popover"
      content={
        <WeaponDetailContent
          entry={entry}
          characters={characters}
          weapons={weapons}
          charId={charId}
          t={t}
          onApply={onApply}
        />
      }
    >
      {row}
    </PinnedHoverCard>
  );
}

/** Exported for reuse in preview components */
export function CharacterWeaponPanel({
  charId,
  characters,
  weapons,
  rankings,
  excludedChoices = [],
  isMobile,
  t,
  onApply,
}: {
  charId: string;
  characters?: (string | null)[];
  weapons?: (string | null)[];
  rankings: ChoiceRanking[];
  excludedChoices?: InfeasibleChoice[];
  isMobile: boolean;
  t: WeaponChoiceResultCardProps["t"];
  onApply?: (entry: ChoiceRanking) => void;
}) {
  const highlightCount = getHighlightCount(rankings);
  const [showAll, setShowAll] = useState(false);
  const shortlist = rankings.slice(0, 5);
  // Keep a practical R1 option visible when refinements fill the top ranks.
  const bestR1 = rankings.find(
    (entry) =>
      entry.type !== "artifact" &&
      entry.refinement === 1 &&
      weaponsById[entry.weaponId]?.rarity === 5
  );
  if (bestR1 && !shortlist.includes(bestR1)) shortlist.push(bestR1);
  const visibleRankings = showAll ? rankings : shortlist;
  return (
    <div className="flex flex-col rounded-md border border-border bg-background/30 overflow-hidden">
      <CharPanelHeader charId={charId} t={t} />
      <div className="px-2 py-1 text-right text-xs text-muted-foreground">
        {t.ui("teamComp.percentOfBest")}
      </div>
      <div className="overflow-y-auto max-h-72 md:max-h-96">
        {visibleRankings.map((entry) => (
          <WeaponEntryRow
            key={
              entry.type === "artifact"
                ? `artifact-${entry.artifactSetIds.join("-")}`
                : `${entry.weaponId}-${entry.refinement}`
            }
            entry={entry}
            characters={characters}
            weapons={weapons}
            charId={charId}
            idx={rankings.indexOf(entry)}
            isTop={rankings.indexOf(entry) < highlightCount}
            isMobile={isMobile}
            t={t}
            onApply={onApply ? () => onApply(entry) : undefined}
          />
        ))}
      </div>
      {rankings.length > shortlist.length && (
        <Button
          variant="ghost"
          size="sm"
          className="rounded-none border-t border-border text-xs"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll
            ? t.ui("teamComp.showTopChoices")
            : `${t.ui("teamComp.showAllChoices")} (${rankings.length})`}
        </Button>
      )}
      <ExcludedChoiceList choices={excludedChoices} t={t} />
    </div>
  );
}

function ArtifactAssignmentCard({
  suggestion,
  teamComp,
  characters,
  artifacts,
  result,
  onTeamCompChange,
  onSetupConfigChange,
  setChoiceResult,
  t,
}: {
  suggestion: ArtifactAssignmentSuggestion;
  teamComp: TeamComp;
  characters: (string | null)[];
  artifacts: (ArtifactSetConfig | null)[];
  result: WeaponChoiceResult;
  onTeamCompChange: (comp: TeamComp) => void;
  onSetupConfigChange: WeaponChoiceResultCardProps["onSetupConfigChange"];
  setChoiceResult: (
    mode: "weapon" | "artifact",
    result: WeaponChoiceResult | null
  ) => void;
  t: WeaponChoiceResultCardProps["t"];
}) {
  const improvement = Math.max(0, suggestion.percentImprovement);
  const hasImprovement = hasArtifactAssignmentImprovement(suggestion);

  const handleApply = useCallback(() => {
    const assignmentByChar = new Map(
      suggestion.assignments.map(({ charId, artifactSet }) => [
        charId,
        artifactSet,
      ])
    );
    const nextArtifacts = [...artifacts];
    characters.forEach((charId, index) => {
      if (!charId || !assignmentByChar.has(charId)) return;
      nextArtifacts[index] = assignmentByChar.get(charId) ?? null;
    });

    const nextResult: WeaponChoiceResult = {
      ...result,
      artifactAssignmentSuggestion: {
        ...suggestion,
        currentDamage: suggestion.bestDamage,
        percentImprovement: 0,
      },
    };

    onTeamCompChange({
      ...teamComp,
      slots: teamComp.slots.map((slot, index) => ({
        ...slot,
        artifactSet: nextArtifacts[index] ?? null,
      })),
    });
    if (suggestion.combatOptions)
      onSetupConfigChange((config) => ({
        ...config,
        combatOptions: { ...config.combatOptions, ...suggestion.combatOptions },
      }));
    setChoiceResult("artifact", nextResult);
  }, [
    artifacts,
    characters,
    onTeamCompChange,
    onSetupConfigChange,
    result,
    setChoiceResult,
    suggestion,
    teamComp,
  ]);

  return (
    <div className="rounded-md border border-border bg-background/30 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background/50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">
            {t.ui("teamComp.artifactAssignmentSuggestion")}
          </span>
          <span
            className={cn(
              "text-xs font-semibold",
              hasImprovement
                ? "text-amber-400/80 tabular-nums"
                : "text-muted-foreground"
            )}
          >
            {hasImprovement
              ? `${t.ui("teamComp.artifactAssignmentImprovesBy")} +${improvement.toFixed(1)}%`
              : t.ui("teamComp.artifactAssignmentNoChange")}
          </span>
        </div>
        <Button
          type="button"
          variant="default"
          size="sm"
          className="h-6 px-2 py-1 text-xs"
          onClick={handleApply}
          disabled={!hasImprovement}
        >
          {t.ui("teamComp.artifactAssignmentApply")}
        </Button>
      </div>
      <div className="flex flex-wrap justify-center gap-2 p-3 md:gap-6">
        <ChoiceCombatOptions options={suggestion.combatOptions} t={t} />
        {suggestion.assignments.map(({ charId, artifactSet }) => {
          const label = artifactSet
            ? getArtifactSetLabel(artifactSet, t)
            : t.ui("common.none");
          const charIndex = characters.indexOf(charId);
          const currentArtifactSet =
            charIndex >= 0 ? (artifacts[charIndex] ?? null) : null;
          const assignmentChanged =
            getArtifactAssignmentKey(currentArtifactSet) !==
            getArtifactAssignmentKey(artifactSet);
          return (
            <div
              key={charId}
              className={cn(
                "flex items-center gap-2 min-w-0 rounded-md border px-2 py-1",
                assignmentChanged ? "border-primary" : "border-transparent"
              )}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {artifactSet ? (
                  <ArtifactChoiceRowIcon
                    artifactSet={artifactSet}
                    label={label}
                  />
                ) : (
                  <div className="w-6 h-6 md:w-7 md:h-7 shrink-0" />
                )}
              </div>
              <ArrowRight
                strokeWidth={4}
                className={cn(
                  "w-4 h-4 shrink-0",
                  assignmentChanged
                    ? "text-amber-400/80"
                    : "text-muted-foreground"
                )}
              />
              <div className="flex items-center gap-1.5 min-w-0">
                {charactersById[charId] && (
                  <img
                    src={getAssetUrl(charactersById[charId].imagePath)}
                    alt={t.character(charId)}
                    className="w-6 h-6 rounded-full shrink-0"
                    draggable={false}
                  />
                )}
                <div className="min-w-0">
                  <div className="max-w-24 truncate text-xs font-semibold md:max-w-32">
                    {t.character(charId)}
                  </div>
                  <div className="max-w-24 truncate text-xs text-muted-foreground md:max-w-32">
                    {label}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Main Card ───

export function WeaponChoiceResultCard({
  teamComp,
  setupConfig,
  characters,
  weapons,
  artifacts,
  teamMeta,
  onTeamCompChange,
  onSetupConfigChange,
  setChoiceResult,
  charIds,
  isComputing,
  choiceMode,
  result,
  progress,
  error,
  onRun,
  runDisabled = false,
  ownedWeaponsOnly = false,
  onChoiceModeChange,
  onOwnedWeaponsOnlyChange,
  hasAccount = false,
  hasOwnedCompatibleWeapons = false,
  onStop,
  t,
}: WeaponChoiceResultCardProps) {
  const ownedToggleId = useId();
  const isMobile = useMediaQuery("(max-width: 1023px)");
  const ctx = setupConfig.damage?.calcContext ?? {};

  const patchCtx = useCallback(
    (patch: Partial<CalcContext>) => {
      onSetupConfigChange((config) => ({
        ...config,
        damage: {
          ...(config.damage ?? {}),
          calcContext: { ...(config.damage?.calcContext ?? {}), ...patch },
        },
      }));
    },
    [onSetupConfigChange]
  );

  const hasResult = result && Object.keys(result.perCharacter).length > 0;
  const applyChoice = (charId: string, entry: ChoiceRanking) => {
    const next = {
      ...teamComp,
      slots: teamComp.slots.map((slot) =>
        slot.charId !== charId
          ? slot
          : entry.type === "artifact"
            ? { ...slot, artifactSet: entry.artifactSet }
            : { ...slot, weaponId: entry.weaponId }
      ),
    };
    onTeamCompChange(next);
    if (entry.type === "artifact" && entry.combatOptions)
      onSetupConfigChange((config) => ({
        ...config,
        combatOptions: { ...config.combatOptions, ...entry.combatOptions },
      }));
    if (entry.type !== "artifact")
      onSetupConfigChange((config) => ({
        ...config,
        charConfigs: {
          ...config.charConfigs,
          [charId]: {
            ...config.charConfigs?.[charId],
            refinement: entry.refinement,
          },
        },
      }));
  };
  const formatProgressTarget = useCallback(
    (target?: string) => {
      if (!target) return "";
      const label =
        choiceMode === "artifact"
          ? formatArtifactProgressTarget(target, t)
          : t.weapon(target);
      return ` - ${label}`;
    },
    [choiceMode, t]
  );

  return (
    <Card className={CARD_CLS}>
      <CardHeader
        className={cn(
          CARD_HEADER_CLS,
          "py-2 flex-row items-center justify-between gap-2 space-y-0"
        )}
      >
        <span className={CARD_TITLE_CLS}>
          {t.ui("teamComp.buildComparison")}
        </span>
      </CardHeader>
      <OptionButtonRow>
        <OptionButtonCell>
          <OptionButton
            selected={choiceMode === "weapon"}
            onClick={() => onChoiceModeChange?.("weapon")}
            title={t.ui("accountData.weapons")}
          />
        </OptionButtonCell>
        <OptionButtonCell>
          <OptionButton
            selected={choiceMode === "artifact"}
            onClick={() => onChoiceModeChange?.("artifact")}
            title={t.ui("teamComp.choiceModeArtifact")}
          />
        </OptionButtonCell>
      </OptionButtonRow>
      <CardContent className={cn(CARD_BODY_CLS, "space-y-2")}>
        <div className="space-y-2">
          {/* Per-character CR/ER settings */}
          <CharCrErSettings
            characters={characters}
            charConfigs={setupConfig.charConfigs}
            onCharConfigsChange={(charConfigs) =>
              onSetupConfigChange({ charConfigs })
            }
            t={t}
          />

          {/* Settings row */}
          <div className={CONTROLS_CLS}>
            <EnemyInputs
              enemyLevel={ctx.enemyLevel ?? ""}
              enemyRes={
                ctx.enemyRes != null ? Math.round(ctx.enemyRes * 100) : ""
              }
              onEnemyLevelChange={(raw) => {
                const num = Number(raw);
                if (!Number.isNaN(num)) patchCtx({ enemyLevel: num });
              }}
              onEnemyResChange={(raw) => {
                const num = Number(raw);
                if (!Number.isNaN(num)) patchCtx({ enemyRes: num / 100 });
              }}
              t={t}
            />
            <RollQualityInputs
              rollMultiplier={
                ctx.rollMultiplier ?? DEFAULT_CALC_CONTEXT.rollMultiplier
              }
              substatBudget={
                ctx.substatBudget ?? DEFAULT_CALC_CONTEXT.substatBudget
              }
              onRollMultiplierChange={(v) => patchCtx({ rollMultiplier: v })}
              onSubstatBudgetChange={(v) => patchCtx({ substatBudget: v })}
              t={t}
            />
            {choiceMode === "weapon" && (
              <label
                htmlFor={ownedToggleId}
                className="flex items-center gap-2 text-xs md:text-sm"
              >
                <Checkbox
                  id={ownedToggleId}
                  className="border-foreground/30"
                  checked={ownedWeaponsOnly}
                  onCheckedChange={(checked) =>
                    onOwnedWeaponsOnlyChange?.(checked === true)
                  }
                />
                {t.ui("teamComp.ownedWeaponComparison")}
              </label>
            )}
            {teamMeta.hasPolestarField() && (
              <StellarDirectCoeffInput
                enhanced={teamMeta.hasEnhancedPolestarField()}
                stellarAttachHits={ctx.stellarAttachHits}
                stellarDirectCoeff={ctx.stellarDirectCoeff}
                onStellarAttachHitsChange={(hits) =>
                  patchCtx({
                    stellarAttachHits: hits,
                    stellarDirectCoeff: undefined,
                  })
                }
                t={t}
              />
            )}
          </div>
        </div>
        <div className="flex justify-center py-2">
          <Button
            onClick={isComputing ? onStop : onRun}
            disabled={!isComputing && runDisabled}
            variant={isComputing ? "destructive" : "default"}
            size="sm"
            className="shrink-0"
          >
            {isComputing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1" />
                {t.ui("common.stop")}
              </>
            ) : (
              <>
                <Play className="w-4 h-4 mr-1" />
                {t.ui("teamComp.runAnalysis")}
              </>
            )}
          </Button>
        </div>
        {choiceMode === "weapon" && ownedWeaponsOnly && !hasAccount && (
          <p className="text-sm text-muted-foreground text-center">
            {t.ui("teamComp.ownedWeaponComparisonNeedsAccount")}
          </p>
        )}
        {choiceMode === "weapon" &&
          ownedWeaponsOnly &&
          hasAccount &&
          !hasOwnedCompatibleWeapons && (
            <p className="text-sm text-muted-foreground text-center">
              {t.ui("teamComp.noOwnedCompatibleWeapons")}
            </p>
          )}

        {/* Progress chips with ring spinners */}
        {isComputing && (
          <div className="space-y-1.5">
            <Progress
              value={Math.round((progress?.overallProgress ?? 0) * 100)}
              className="h-2"
            />
            {progress?.chars && progress.chars.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {progress.chars.map((cp) => {
                  const pct = cp.total > 0 ? cp.done / cp.total : 1;
                  const isDone = pct >= 1;
                  const target = formatProgressTarget(
                    cp.currentTarget ?? cp.currentWeapon
                  );
                  const r = 7;
                  const circ = 2 * Math.PI * r;
                  const offset = circ * (1 - pct);
                  return (
                    <span
                      key={cp.charId}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs",
                        isDone
                          ? "border-border text-muted-foreground"
                          : "border-primary/30 text-foreground"
                      )}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 18 18"
                        className="shrink-0"
                      >
                        <circle
                          cx="9"
                          cy="9"
                          r={r}
                          fill="none"
                          strokeWidth="2.5"
                          className="stroke-muted"
                        />
                        <circle
                          cx="9"
                          cy="9"
                          r={r}
                          fill="none"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          className={
                            isDone
                              ? "stroke-muted-foreground"
                              : "stroke-primary"
                          }
                          strokeDasharray={circ}
                          strokeDashoffset={offset}
                          transform="rotate(-90 9 9)"
                        />
                      </svg>
                      {t.character(cp.charId)} {Math.round(pct * 100)}%{target}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t.ui("teamComp.weaponChoiceRunning")}
              </p>
            )}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {result &&
          !isComputing &&
          !(ownedWeaponsOnly && choiceMode === "weapon") && (
            <TeamResultStorageNotice />
          )}

        {choiceMode === "artifact" &&
          result?.artifactAssignmentSuggestion &&
          hasArtifactAssignmentImprovement(
            result.artifactAssignmentSuggestion
          ) && (
            <ArtifactAssignmentCard
              suggestion={result.artifactAssignmentSuggestion}
              teamComp={teamComp}
              characters={characters}
              artifacts={artifacts}
              result={result}
              onTeamCompChange={onTeamCompChange}
              onSetupConfigChange={onSetupConfigChange}
              setChoiceResult={setChoiceResult}
              t={t}
            />
          )}

        {/* Keep results below settings once a comparison starts. */}
        {(isComputing || result) &&
          (charIds.length > 0 ? (
            <TeamCharacterGrid className="gap-2">
              {charIds.map((charId) => {
                const rankings = hasResult
                  ? result.perCharacter[charId]
                  : undefined;
                const excludedChoices = result?.excludedChoices?.[charId] ?? [];

                if (rankings && rankings.length > 0) {
                  return (
                    <CharacterWeaponPanel
                      key={charId}
                      charId={charId}
                      characters={characters}
                      weapons={weapons}
                      rankings={rankings}
                      excludedChoices={excludedChoices}
                      isMobile={isMobile}
                      t={t}
                      onApply={(entry) => applyChoice(charId, entry)}
                    />
                  );
                }

                return (
                  <div
                    key={charId}
                    className="flex flex-col rounded-md border border-border bg-background/30 overflow-hidden"
                  >
                    <CharPanelHeader charId={charId} t={t} />
                    <div className="flex flex-col items-center justify-center py-6 px-2">
                      {isComputing ? (
                        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                      ) : (
                        <p
                          className={cn(
                            "text-xs text-center",
                            excludedChoices.length > 0
                              ? "text-destructive"
                              : "text-muted-foreground"
                          )}
                        >
                          {excludedChoices.length > 0
                            ? t.ui("teamComp.noFeasibleChoices")
                            : choiceMode === "artifact"
                              ? t.ui("teamComp.noCompatibleArtifactSets")
                              : t.ui("teamComp.noCompatibleWeapons")}
                        </p>
                      )}
                    </div>
                    <ExcludedChoiceList choices={excludedChoices} t={t} />
                  </div>
                );
              })}
            </TeamCharacterGrid>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              {t.ui("teamComp.analyzerNoResults")}
            </p>
          ))}
      </CardContent>
    </Card>
  );
}
