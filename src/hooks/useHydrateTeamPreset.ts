import { useEffect, useState } from "react";
import {
  getCachedTeamPreset,
  loadTeamPreset,
} from "@/domain/team/teamPresetRegistry";
import { useTeamStore } from "@/stores/useTeamStore";

export function useHydrateTeamPreset(): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  const activePresetId = useTeamStore((state) => state.activePresetId);
  const hydratePreset = useTeamStore((state) => state.hydratePreset);

  useEffect(() => {
    if (!activePresetId) {
      setSettled(null);
      return;
    }
    const cached = getCachedTeamPreset(activePresetId);
    if (cached) {
      hydratePreset(activePresetId, cached);
      setSettled(activePresetId);
      return;
    }
    let cancelled = false;
    loadTeamPreset(activePresetId)
      .then((data) => hydratePreset(activePresetId, data))
      .catch((error) => {
        console.error("Failed to hydrate team preset", error);
      })
      .finally(() => {
        if (!cancelled) setSettled(activePresetId);
      });
    return () => {
      cancelled = true;
    };
  }, [activePresetId, hydratePreset]);
  return !activePresetId || settled === activePresetId;
}
