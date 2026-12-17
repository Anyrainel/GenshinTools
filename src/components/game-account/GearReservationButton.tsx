import { Bookmark, BookmarkCheck, BookmarkMinus } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CharacterData } from "@/domain/models";
import { cn } from "@/lib/utils";
import { useFreezeStore } from "@/stores/useFreezeStore";
import { getActiveScoreUpSettings } from "@/stores/useScoreUpSettingsStore";

export function GearReservationButton({
  char,
  compact = false,
}: {
  char: CharacterData;
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const ids = Object.values(char.artifacts).flatMap((a) =>
    a?.id ? [a.id] : []
  );
  const count = useFreezeStore((state) => {
    const reserved = state.getFrozenArtifactIds();
    return ids.filter((id) => reserved.has(id)).length;
  });
  const additions = useFreezeStore(
    (state) =>
      ids.filter((id) => state.gearReservationOwners.get(id) === char.key)
        .length
  );
  const setGearReserved = useFreezeStore((s) => s.setGearReserved);
  if (!ids.length) return null;

  const full = count === ids.length;
  const manage = full && !additions;
  const Icon = manage ? BookmarkCheck : full ? BookmarkMinus : Bookmark;
  const label = manage
    ? t.ui("accountData.gearReserved")
    : full
      ? t.format("accountData.releaseGear", additions)
      : t.ui("accountData.reserveGear");
  const name = `${label} (${count}/${ids.length}) · ${t.character(char.key)}`;
  const content = (
    <>
      <Icon className="size-3.5" />
      {!compact && label}
      {(!full || manage || compact) && (
        <span className="tabular-nums">
          {count}/{ids.length}
        </span>
      )}
    </>
  );
  const style = cn("h-7 gap-1", full && "bg-primary/15 text-foreground");
  if (manage) {
    return (
      <Button variant="ghost" size="xs" className={style} asChild>
        <Link
          to="/team-comp/loadouts"
          aria-label={name}
          title={t.ui("accountData.manageFrozen")}
        >
          {content}
        </Link>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className={style}
      aria-label={name}
      title={full ? label : t.ui("accountData.reserveGearDesc")}
      onClick={() => {
        setGearReserved(char, !full);
        if (!full && !getActiveScoreUpSettings().respectFrozenArtifacts)
          toast.info(t.ui("accountData.reservationsIgnored"));
      }}
    >
      {content}
    </Button>
  );
}
