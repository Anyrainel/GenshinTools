import { useLanguage } from "@/contexts/LanguageContext";
import { useTeamResultsMemoryOnly } from "@/stores/useTeamResultCacheStore";

export function TeamResultStorageNotice() {
  const { t } = useLanguage();
  const memoryOnly = useTeamResultsMemoryOnly();
  if (!memoryOnly) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t.ui("teamComp.resultsMemoryOnly")}
    </p>
  );
}
