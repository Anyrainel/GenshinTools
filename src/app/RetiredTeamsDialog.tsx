import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { discardRetiredTeams } from "@/stores/migration/retiredTeams";

export function RetiredTeamsDialog({ raw }: { raw: string }) {
  const { t } = useLanguage();
  const [changed, setChanged] = useState(false);
  function download() {
    const url = URL.createObjectURL(
      new Blob([raw], { type: "application/json" })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "ggartifact-legacy-teams.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-4 text-foreground">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="retired-title"
        aria-describedby="retired-body"
        className="w-full max-w-lg space-y-5 rounded-xl border bg-card p-6 shadow-lg"
      >
        <h1 className="text-xl font-semibold" id="retired-title">
          {t.ui("common.retiredTeamsTitle")}
        </h1>
        <p id="retired-body" className="text-sm leading-6">
          {t.ui("common.retiredTeamsBody")}
        </p>
        <Button onClick={download}>
          {t.ui("common.retiredTeamsDownload")}
        </Button>
        <div>
          {changed ? (
            <p role="alert">{t.ui("common.retiredTeamsChanged")}</p>
          ) : (
            <Button
              variant="outline"
              className="h-auto whitespace-normal text-destructive"
              onClick={() => {
                if (discardRetiredTeams(raw)) window.location.reload();
                else setChanged(true);
              }}
            >
              {t.ui("common.retiredTeamsConfirm")}
            </Button>
          )}
        </div>
      </section>
    </main>
  );
}
