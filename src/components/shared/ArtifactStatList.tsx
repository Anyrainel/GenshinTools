import { useLanguage } from "@/contexts/LanguageContext";
import { getRollCount } from "@/domain/build/artifact/inventory";
import { getMainStatValueAtLevel } from "@/domain/build/artifact/scoring/utils";
import type { SubStat } from "@/domain/enums";
import type { ArtifactData } from "@/domain/models";
import { fmtStat } from "@/domain/team/displayFormatter";
import { cn } from "@/lib/utils";
import { getRarityColor } from "./colors";

interface ArtifactStatListProps {
  artifact: ArtifactData;
  compact?: boolean;
  showInitialValues?: boolean;
  showUpgrades?: boolean;
}

/**
 * Displays main stat + substats with roll count badges.
 * Extracted from ArtifactDataHoverCard for reuse without the full card chrome.
 */
export function ArtifactStatList({
  artifact,
  compact = false,
  showInitialValues = false,
  showUpgrades = false,
}: ArtifactStatListProps) {
  const { t } = useLanguage();

  const substatRowClass = cn(
    "grid items-center text-sm",
    showUpgrades
      ? "gap-2 grid-cols-[minmax(0,1fr)_4rem_4rem_5rem_4rem]"
      : compact
        ? "gap-1.5 grid-cols-[minmax(0,1fr)_2.75rem_2.75rem]"
        : "gap-2 grid-cols-[minmax(0,1fr)_4rem_4rem]"
  );

  const renderInitialValue = (statKey: SubStat) => {
    const initialValue = artifact.initialValues?.[statKey];
    if (showUpgrades) {
      const current = artifact.substats[statKey];
      const count = artifact.substatRollCounts?.[statKey];
      const known =
        current != null &&
        initialValue != null &&
        initialValue > 0 &&
        initialValue <= current;
      return (
        <>
          <span className="text-right font-mono text-muted-foreground">
            {known ? fmtStat(statKey, initialValue, false, true) : "—"}
          </span>
          <span className="text-right font-mono text-amber-200">
            {known ? fmtStat(statKey, current - initialValue, true, true) : "—"}
          </span>
          <span className="text-right font-mono">
            {current != null && count != null ? count - 1 : "—"}
          </span>
        </>
      );
    }
    const displayValue =
      initialValue == null
        ? "-"
        : `(${fmtStat(statKey, initialValue, false, true).replace(".0%", "%")})`;
    return (
      <span className="font-mono tabular-nums text-right text-muted-foreground">
        {displayValue}
      </span>
    );
  };

  const renderStatLine = (statKey: SubStat, value: number | undefined) => {
    if (value == null) return null;
    const displayValue = fmtStat(statKey, value, false, true);
    const rollCount = getRollCount(statKey, value, artifact.rarity);
    if (!showInitialValues) {
      return (
        <div
          key={statKey}
          className="flex justify-between items-center gap-2 text-sm text-gray-200"
        >
          <span className="flex items-center gap-1.5 flex-1 whitespace-nowrap overflow-hidden">
            <span>{compact ? t.statMin(statKey) : t.statShort(statKey)}</span>
            <span className="text-xs px-1 py-0.5 rounded-[4px] bg-white/10 text-amber-200/80 font-mono tabular-nums">
              {rollCount.toFixed(1)}
            </span>
          </span>
          <span className="shrink-0 font-mono">{displayValue}</span>
        </div>
      );
    }

    return (
      <div key={statKey} className={cn(substatRowClass, "text-gray-200")}>
        <span className="flex items-center gap-1.5 min-w-0 whitespace-nowrap overflow-hidden">
          <span className="min-w-0 truncate">
            {compact ? t.statMin(statKey) : t.statShort(statKey)}
          </span>
          <span className="text-xs px-1 py-0.5 rounded-[4px] bg-white/10 text-amber-200/80 font-mono tabular-nums shrink-0">
            {rollCount.toFixed(1)}
          </span>
        </span>
        <span className="font-mono tabular-nums text-right">
          {displayValue}
        </span>
        {renderInitialValue(statKey)}
      </div>
    );
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <span
            className={cn(
              "font-bold truncate text-amber-100",
              compact ? "text-sm" : "text-base"
            )}
          >
            {compact
              ? t.statMin(artifact.mainStatKey)
              : t.statShort(artifact.mainStatKey)}
          </span>
          <span
            className={cn(
              "text-xs px-1 py-0.5 rounded-[4px] bg-black/40 font-mono tabular-nums shrink-0",
              getRarityColor(artifact.rarity, "text")
            )}
          >
            +{artifact.level}
          </span>
        </div>
        <span
          className={cn(
            "font-bold font-mono text-amber-100 shrink-0",
            compact ? "text-sm" : "text-base"
          )}
        >
          {fmtStat(
            artifact.mainStatKey,
            getMainStatValueAtLevel(
              artifact.mainStatKey,
              artifact.rarity,
              artifact.level
            ),
            false,
            true
          )}
        </span>
      </div>
      <div className="space-y-0.5">
        {showUpgrades && (
          <div
            className={cn(
              substatRowClass,
              "text-right text-xs text-muted-foreground"
            )}
          >
            <span />
            <span>{t.ui("accountData.rollCurrent")}</span>
            <span>{t.ui("accountData.rollInitial")}</span>
            <span>{t.ui("accountData.rollGain")}</span>
            <span>{t.ui("accountData.rollUpgrades")}</span>
          </div>
        )}
        {Object.entries(artifact.substats ?? {}).map(([key, val]) =>
          renderStatLine(key as SubStat, val)
        )}
        {Object.entries(artifact.unactivatedSubstats ?? {}).map(([key, val]) =>
          val != null ? (
            showInitialValues ? (
              <div
                key={key}
                className={cn(substatRowClass, "text-muted-foreground")}
              >
                <span className="min-w-0 truncate whitespace-nowrap overflow-hidden">
                  {compact
                    ? t.statMin(key as SubStat)
                    : t.statShort(key as SubStat)}
                </span>
                <span className="font-mono tabular-nums text-right">
                  {fmtStat(key as SubStat, val, false, true)}
                </span>
                {renderInitialValue(key as SubStat)}
              </div>
            ) : (
              <div
                key={key}
                className="flex justify-between items-center gap-2 text-sm text-muted-foreground"
              >
                <span className="flex items-center gap-1.5 flex-1 whitespace-nowrap overflow-hidden">
                  {compact
                    ? t.statMin(key as SubStat)
                    : t.statShort(key as SubStat)}
                </span>
                <span className="shrink-0 font-mono">
                  {fmtStat(key as SubStat, val, false, true)}
                </span>
              </div>
            )
          ) : null
        )}
      </div>
    </div>
  );
}
