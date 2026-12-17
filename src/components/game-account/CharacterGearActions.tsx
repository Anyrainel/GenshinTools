import { ChartNoAxesColumn } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { useLanguage } from "@/contexts/LanguageContext";
import type { CharacterData } from "@/domain/models";
import { EquipmentStatTable } from "./EquipmentStatTable";
import { GearReservationButton } from "./GearReservationButton";

export function CharacterGearActions({ char }: { char: CharacterData }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const label = t.ui("accountData.equippedStats");
  const title = `${label} · ${t.character(char.key)}`;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="mr-auto h-7"
        aria-label={title}
        onClick={() => setOpen(true)}
      >
        <ChartNoAxesColumn className="size-3.5" />
        {label}
      </Button>
      <GearReservationButton char={char} />
      <ResponsiveDialog open={open} onOpenChange={setOpen}>
        <ResponsiveDialogContent
          className="sm:max-w-sm"
          closeLabel={t.ui("manager.close")}
        >
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle className="pr-6">
              {title}
            </ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {t.ui("accountData.equippedStatsDesc")}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <EquipmentStatTable char={char} />
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}
