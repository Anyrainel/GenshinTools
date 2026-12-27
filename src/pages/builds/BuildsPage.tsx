import { FileDown, HelpCircle, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { BuildsDefaultPresetPrompt } from "@/components/builds/BuildsDefaultPresetPrompt";
import type { ActionConfig } from "@/components/layout/AppBar";
import { PageLayout } from "@/components/layout/PageLayout";
import { ClearAllControl } from "@/components/shared/ClearAllControl";
import type { ControlHandle } from "@/components/shared/controlHandle";
import { ExportControl } from "@/components/shared/ExportControl";
import { ImportControl } from "@/components/shared/ImportControl";
import { ExportIcon, ImportIcon } from "@/components/shared/importExportIcons";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useTour } from "@/components/ui/tour";
import { getTabsForRoute } from "@/config/navigation";
import { useLanguage } from "@/contexts/LanguageContext";
import { buildPresetModules as presetModules } from "@/domain/build/buildPresetRegistry";
import {
  createBuildExportPayloadV5,
  DuplicateBuildError,
} from "@/domain/build/buildUtils";
import { getResolvedBuildValidationIssues } from "@/domain/build/buildValidation";
import type { BuildPayloadV5, PresetOption } from "@/domain/models";
import { useCanonicalTabRoute } from "@/hooks/useCanonicalTabRoute";
import {
  getCachedPresetMetadata,
  loadPresetMetadata,
} from "@/lib/resources/presets";
import {
  ArtifactBuildsView,
  type ArtifactBuildsViewHandle,
} from "@/pages/builds/ArtifactBuildsView";
import { AutoTuneView } from "@/pages/builds/AutoTuneView";
import { CharacterBuildView } from "@/pages/builds/CharacterBuildView";
import { loadBuildPreset } from "@/services/builds/loadBuildPreset";
import {
  getResolvedBuildGroupsSnapshot,
  useBuildsStore,
} from "@/stores/useBuildsStore";

const isValidArtifactBuildsTab = (
  tab: string | null
): tab is "configure" | "filters" | "weights" =>
  tab === "configure" || tab === "filters" || tab === "weights";

export default function ArtifactBuildsPage() {
  const { t } = useLanguage();
  const tour = useTour();
  const buildsViewRef = useRef<ArtifactBuildsViewHandle>(null);

  // Control refs for ref-based dialog pattern
  const clearRef = useRef<ControlHandle>(null);
  const importRef = useRef<ControlHandle>(null);
  const exportRef = useRef<ControlHandle>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const { activeTab, setActiveTab } = useCanonicalTabRoute({
    basePath: "/artifact-filter",
    defaultTab: "configure",
    isValidTab: isValidArtifactBuildsTab,
    preserveSearchOnTabChange: true,
  });

  useEffect(() => {
    if (!searchParams.has("char") || activeTab === "configure") return;
    setActiveTab("configure");
  }, [activeTab, searchParams, setActiveTab]);

  const importBuilds = useBuildsStore((state) => state.importBuilds);
  const subscribePreset = useBuildsStore((state) => state.subscribePreset);
  const clearAllBuilds = useBuildsStore((state) => state.clearAll);
  const author = useBuildsStore((state) => state.author);
  const description = useBuildsStore((state) => state.description);
  const computeOptions = useBuildsStore((state) => state.computeOptions);

  const [presetOptions, setPresetOptions] = useState<PresetOption[]>(
    () => getCachedPresetMetadata(presetModules) ?? []
  );

  // Load preset metadata on mount (no-op re-render if already cached)
  useEffect(() => {
    loadPresetMetadata(presetModules).then(setPresetOptions);
  }, []);

  const loadPreset = useCallback(async (path: string) => {
    return loadBuildPreset(path);
  }, []);

  const handleExport = useCallback(
    (exportAuthor: string, exportDescription: string) => {
      try {
        const payload = createBuildExportPayloadV5(
          getResolvedBuildGroupsSnapshot(),
          computeOptions,
          exportAuthor,
          exportDescription
        );

        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = url;
          a.download = `[${exportAuthor}] ${exportDescription || "genshin-builds"}.json`;
          a.click();
        } finally {
          // Give the browser time to start reading the blob after the click.
          window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        }
      } catch (error) {
        if (error instanceof DuplicateBuildError) {
          return {
            error: t
              .ui("export.duplicateBuild")
              .replace("{0}", () => t.character(error.characterId))
              .replace("{1}", () => error.buildName || t.ui("common.unnamed")),
          };
        }
        return { error: t.ui("export.buildDownloadFailed") };
      }

      // Save metadata
      useBuildsStore.getState().setMetadata(exportAuthor, exportDescription);
      return undefined;
    },
    [computeOptions, t]
  );

  const handleDownloadImage = useCallback(() => {
    buildsViewRef.current?.downloadImage();
  }, []);

  const handleExportTrigger = useCallback(() => {
    try {
      const issues = getResolvedBuildValidationIssues(
        getResolvedBuildGroupsSnapshot()
      );
      const warnings: string[] = [];

      for (const issue of issues.slice(0, 3)) {
        const charName = t.character(issue.characterId);
        const buildName = issue.buildName || t.ui("common.unnamed");
        const details = issue.errorKeys.map((k) => t.ui(k)).join(", ");
        warnings.push(`${charName} (${buildName}): ${details}`);
      }

      if (issues.length > warnings.length) {
        warnings.push(
          t
            .ui("export.invalidBuildsMore")
            .replace("{0}", String(issues.length - warnings.length))
        );
      }

      exportRef.current?.open({ warnings, count: issues.length });
    } catch (error) {
      console.error("Build export dialog failed to open:", error);
      toast.error(t.ui("common.error"));
    }
  }, [t]);

  // Tab configuration for AppBar
  const tabs = useMemo(() => getTabsForRoute(t, "/artifact-filter"), [t]);

  // Actions depend on active tab
  const actions: ActionConfig[] = useMemo(() => {
    if (activeTab === "filters") {
      return [
        {
          key: "print",
          icon: FileDown,
          label: t.ui("app.print"),
          onTrigger: handleDownloadImage,
          alwaysShow: true,
        },
        {
          key: "help",
          icon: HelpCircle,
          label: t.ui("buttons.help"),
          onTrigger: () => tour.start("artifact-filter"),
        },
      ];
    }

    return [
      {
        key: "import",
        icon: ImportIcon,
        label: t.ui("import.action"),
        onTrigger: () => importRef.current?.open(),
        alwaysShow: true,
        tourStepId: "af-presets",
      },
      {
        key: "export",
        icon: ExportIcon,
        label: t.ui("export.action"),
        onTrigger: handleExportTrigger,
      },
      {
        key: "clear",
        icon: Trash2,
        label: t.ui("common.clear"),
        onTrigger: () => clearRef.current?.open(),
      },
      {
        key: "help",
        icon: HelpCircle,
        label: t.ui("buttons.help"),
        onTrigger: () => tour.start("artifact-filter"),
      },
    ];
  }, [activeTab, t, handleDownloadImage, tour, handleExportTrigger]);

  return (
    <PageLayout
      actions={actions}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onClearData={useBuildsStore.getState().clearAll}
      clearLabel={t.ui("common.clearBuilds")}
    >
      <BuildsDefaultPresetPrompt />

      {/* Control dialogs - render without triggers, opened via ref */}
      <ImportControl<BuildPayloadV5>
        ref={importRef}
        options={presetOptions}
        loadPreset={loadPreset}
        onApply={(payload, preset) => {
          if (!preset) return;
          subscribePreset(preset.path, payload);
          toast.success(t.ui("app.presetLoaded"));
        }}
        onLocalImport={(payload) => {
          importBuilds(payload);
          toast.success(t.ui("app.imported"));
        }}
      />
      <ExportControl
        ref={exportRef}
        onExport={handleExport}
        defaultAuthor={author}
        defaultDescription={description}
      />
      <ClearAllControl ref={clearRef} onConfirm={clearAllBuilds} />

      {/* Main Content Area - Takes remaining height */}
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="h-full overflow-hidden"
      >
        <TabsContent value="configure" className="mt-0 h-full">
          <CharacterBuildView
            onOpenImport={() => importRef.current?.open()}
            onShowTour={() => tour.start("artifact-filter")}
          />
        </TabsContent>

        <TabsContent value="filters" className="mt-0 h-full">
          <ArtifactBuildsView
            ref={buildsViewRef}
            onJumpToCharacter={(characterId) => {
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set("char", characterId);
                return next;
              });
            }}
            onOpenImport={() => importRef.current?.open()}
          />
        </TabsContent>

        <TabsContent value="weights" className="mt-0 h-full">
          <AutoTuneView />
        </TabsContent>
      </Tabs>
    </PageLayout>
  );
}
