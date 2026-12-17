import { getValueColor } from "@/components/shared/colors";
import { useLanguage } from "@/contexts/LanguageContext";
import { StatSheet } from "@/domain/combat/damage/core/statSheet";
import { HALF_SET_STATS } from "@/domain/combat/damage/impl/artifact2pc";
import { allSlots, type Slot, type StatKey } from "@/domain/enums";
import type { ArtifactData, CharacterData, StatEntry } from "@/domain/models";
import { artifactIdToHalfSetId } from "@/domain/reference/catalog";
import {
  characterStatsResource,
  getCharacterLevelStats,
  getCharacterLevelTier,
  getWeaponStatsAt90,
  resolveCharacterStats,
  resolveWeaponStats,
  weaponStatsResource,
} from "@/domain/reference/stats";
import { fmtStat } from "@/domain/team/displayFormatter";
import { useResource } from "@/hooks/useResource";
import { cn } from "@/lib/utils";

const STAT_ROWS: StatKey[] = [
  "hp",
  "atk",
  "def",
  "em",
  "er",
  "cr",
  "cd",
  "pyro%",
  "hydro%",
  "anemo%",
  "electro%",
  "dendro%",
  "cryo%",
  "geo%",
  "phys%",
  "heal%",
];

type Gear = Partial<Record<Slot, ArtifactData | null>>;

function getEquipmentStats(artifacts: Gear, base: StatEntry[]) {
  const entries = [...base];
  // Count actual sets before looking up their bonus. Two different sets
  // can grant the same stat, but one piece from each doesn't activate it.
  const counts = new Map<string, number>();
  for (const slot of allSlots) {
    const art = artifacts[slot];
    if (art) counts.set(art.setKey, (counts.get(art.setKey) ?? 0) + 1);
  }
  for (const [set, count] of counts) {
    if (count >= 2) {
      const stats = HALF_SET_STATS[artifactIdToHalfSetId[set]];
      if (stats) entries.push(...stats);
    }
  }
  return new StatSheet(entries)
    .merge(StatSheet.fromArtifacts(Object.values(artifacts)))
    .getIdleStats();
}

function buildStatRows(
  before: ReturnType<typeof getEquipmentStats>,
  after: ReturnType<typeof getEquipmentStats>
) {
  return STAT_ROWS.map((key) => {
    const beforeValue = before[key] ?? 0;
    const afterValue = after[key] ?? 0;
    return { key, beforeValue, afterValue, diff: afterValue - beforeValue };
  }).filter(
    (row) =>
      Math.abs(row.beforeValue) > 0.000001 ||
      Math.abs(row.afterValue) > 0.000001
  );
}

export function EquipmentStatTable({
  char,
  proposed,
}: {
  char: CharacterData;
  proposed?: Gear;
}) {
  const { t } = useLanguage();
  const characters = useResource(characterStatsResource);
  const weapons = useResource(weaponStatsResource, undefined, !!char.weapon);
  const tier = getCharacterLevelTier(char.level);
  if (!characters || (char.weapon && !weapons))
    return <p>{t.ui("common.loading")}</p>;
  if (
    !getCharacterLevelStats(characters, char.key, tier) ||
    (char.weapon && weapons && !getWeaponStatsAt90(weapons, char.weapon.key))
  ) {
    return <p className="text-sm">{t.ui("accountData.statsUnavailable")}</p>;
  }
  const base = resolveCharacterStats(char.key, char.level);
  if (char.weapon) base.push(...resolveWeaponStats(char.weapon.key));
  const before = getEquipmentStats(char.artifacts, base);
  const rows = buildStatRows(
    before,
    proposed ? getEquipmentStats(proposed, base) : before
  );
  const singleColumn = !proposed;
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {char.weapon
          ? t.format("accountData.statLevels", tier)
          : t.format("accountData.statLevel", tier)}
      </p>
      <table className="w-full border-collapse text-xs xl:text-sm">
        <thead>
          <tr className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            <th className="text-left font-bold py-1 pr-2">
              {t.ui("teamComp.stats")}
            </th>
            {singleColumn ? (
              <th className="text-right font-bold py-1 px-1 whitespace-nowrap">
                {t.ui("accountData.insights.statValue")}
              </th>
            ) : (
              <>
                <th className="text-right font-bold py-1 px-1 whitespace-nowrap">
                  {t.ui("accountData.current")}
                </th>
                <th className="text-right font-bold py-1 px-1 whitespace-nowrap">
                  {t.ui("accountData.upgrade")}
                </th>
                <th className="text-right font-bold py-1 pl-1 whitespace-nowrap">
                  {t.ui("teamComp.gain")}
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              className="cursor-default hover:bg-muted/50 transition-colors"
            >
              <td className="py-1 pr-2">{t.stat(row.key)}</td>
              {singleColumn ? (
                <td className="py-1 px-1 text-right font-mono font-medium whitespace-nowrap text-foreground">
                  {fmtStat(row.key, row.beforeValue)}
                </td>
              ) : (
                <>
                  <td className="py-1 px-1 text-right font-mono font-medium whitespace-nowrap text-muted-foreground">
                    {fmtStat(row.key, row.beforeValue)}
                  </td>
                  <td className="py-1 px-1 text-right font-mono font-medium whitespace-nowrap text-foreground">
                    {fmtStat(row.key, row.afterValue)}
                  </td>
                  <td
                    className={cn(
                      "py-1 pl-1 text-right font-mono font-semibold whitespace-nowrap",
                      row.diff
                        ? getValueColor(row.diff)
                        : "text-muted-foreground"
                    )}
                  >
                    {row.diff > 0 ? "+" : ""}
                    {fmtStat(row.key, row.diff)}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
