import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { useSearchParams } from "react-router-dom";
import { BuildsEmptyState } from "@/components/builds/BuildsEmptyState";
import {
  type BuildCardLayout,
  CharacterBuildCard,
} from "@/components/builds/CharacterBuildCard";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { CharacterFilterSidebar } from "@/components/shared/CharacterFilterSidebar";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { useLanguage } from "@/contexts/LanguageContext";
import { allCharacters, charactersById } from "@/domain/reference/catalog";
import {
  characterStatsResource,
  getCharacterDisplayMeta,
} from "@/domain/reference/stats";
import {
  useActiveAccountData,
  useActiveAccountScores,
} from "@/hooks/useActiveAccount";
import { useCharacterFilters } from "@/hooks/useCharacterFilters";
import { useIsOwned } from "@/hooks/useOwnership";
import { useResource } from "@/hooks/useResource";
import { filterAndSortCharacters } from "@/services/catalog/characterFilters";
import { selectActiveTierAssignments } from "@/stores/createTierStore";
import { useBuildsStore } from "@/stores/useBuildsStore";
import { useTierStore } from "@/stores/useTierStore";

interface CharacterBuildViewProps {
  /** Opens the import dialog (provided by parent page) */
  onOpenImport?: () => void;
  /** Starts the page tour (provided by parent page) */
  onShowTour?: () => void;
}

export function CharacterBuildView({
  onOpenImport,
  onShowTour,
}: CharacterBuildViewProps) {
  const { t } = useLanguage();
  const characterStats = useResource(characterStatsResource);
  const mainScrollRef = useRef<HTMLDivElement>(null);

  const activeAccountData = useActiveAccountData();
  const hasAccountData = activeAccountData != null;
  const hasAnyBuilds = useBuildsStore((s) => s.hasBuildData());

  const tierAssignments = useTierStore(selectActiveTierAssignments);
  const hasTierData = Object.keys(tierAssignments).length > 0;

  const isOwned = useIsOwned();
  const isCharacterOwned = useCallback(
    (id: string) => isOwned("character", id),
    [isOwned]
  );

  const {
    filters,
    handleFiltersChange,
    setCheckboxFilters,
    activeFilterCount,
  } = useCharacterFilters({ defaultOwnedOnly: hasAccountData, hasTierData });

  const scores = useActiveAccountScores();
  const hasScoreData = Object.keys(scores).length > 0;

  const nameResolver = useCallback((id: string) => t.character(id), [t]);
  const searchableProperties = useCallback(
    (id: string) => {
      const stats = characterStats?.[id];
      const char = charactersById[id];
      if (!char) return [];
      const meta = getCharacterDisplayMeta(char, stats);
      const props: string[] = [];
      if (meta.element) props.push(t.element(meta.element));
      if (meta.region) props.push(t.region(meta.region));
      return props;
    },
    [characterStats, t]
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const targetCharacterId = searchParams.get("char") ?? undefined;

  useEffect(() => {
    if (!targetCharacterId) return;

    const character = charactersById[targetCharacterId];
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("char");
        return next;
      },
      { replace: true }
    );
    if (!character) return;

    const meta = getCharacterDisplayMeta(
      character,
      characterStats?.[targetCharacterId]
    );
    setCheckboxFilters({
      elements: meta.element != null ? [meta.element] : [],
      weaponTypes: meta.weaponType != null ? [meta.weaponType] : [],
      rarities: [meta.rarity],
      regions: meta.region != null ? [meta.region] : [],
      factions: [],
      utilities: [],
      ownedOnly: false,
      showManekin: targetCharacterId.startsWith("manekin"),
      searchQuery: "",
    });
  }, [targetCharacterId, characterStats, setCheckboxFilters, setSearchParams]);

  // Compute layout flags once and pass to all CharacterBuildCards
  const isMobile = !useMediaQuery("(min-width: 768px)");
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const isVeryNarrow = useMediaQuery("(max-width: 560px)");
  const buildCardLayout: BuildCardLayout = useMemo(
    () => ({ isMobile, isDesktop, isVeryNarrow }),
    [isMobile, isDesktop, isVeryNarrow]
  );

  // Compute filtered characters
  const filteredAndSortedCharacters = useMemo(
    () =>
      filterAndSortCharacters(allCharacters, filters, {
        tierAssignments,
        isOwned: isCharacterOwned,
        characterStatsMap: characterStats ?? undefined,
        scores,
        nameResolver,
        searchableProperties,
      }),
    [
      filters,
      tierAssignments,
      isCharacterOwned,
      characterStats,
      scores,
      nameResolver,
      searchableProperties,
    ]
  );

  // Defer the list to allow UI to stay responsive
  const deferredCharacters = useDeferredValue(filteredAndSortedCharacters);

  if (!hasAnyBuilds) {
    return (
      <BuildsEmptyState onOpenImport={onOpenImport} onShowTour={onShowTour} />
    );
  }

  return (
    <SidebarLayout
      sidebar={
        <CharacterFilterSidebar
          filters={filters}
          onFiltersChange={handleFiltersChange}
          hasTierData={hasTierData}
          hasScoreData={hasScoreData}
        />
      }
      triggerLabel={t.ui("filters.title")}
      activeFilterCount={activeFilterCount}
      contentScrollRef={mainScrollRef}
      contentScrollsInternally
    >
      {deferredCharacters.length === 0 ? (
        <div
          ref={mainScrollRef}
          className="flex-1 overflow-y-auto overflow-hidden"
          style={{ scrollBehavior: "auto" }}
        >
          <div className="text-center py-12">
            <div className="text-6xl mb-4">🔍</div>
            <h3 className="text-xl font-semibold text-foreground mb-2">
              {t.ui("configure.noChars")}
            </h3>
            <p className="text-muted-foreground">
              {filters.ownedOnly
                ? t.ui("configure.ownedHint")
                : t.ui("configure.noCharsDesc")}
            </p>
            {filters.ownedOnly && (
              <Button
                variant="outline"
                className="mt-3"
                onClick={() =>
                  setCheckboxFilters((current) => ({
                    ...current,
                    ownedOnly: false,
                  }))
                }
              >
                {t.ui("configure.disableOwned")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <VirtualizedCharacterList
          characters={deferredCharacters}
          scrollRef={mainScrollRef}
          layout={buildCardLayout}
        />
      )}
    </SidebarLayout>
  );
}

interface CharacterListProps {
  characters: typeof allCharacters;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  layout: BuildCardLayout;
}

function VirtualizedCharacterList({
  characters,
  scrollRef,
  layout,
}: CharacterListProps) {
  const virtualizer = useVirtualizer({
    count: characters.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 520,
    overscan: 6,
  });

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto overflow-hidden"
      style={{ scrollBehavior: "auto" }}
    >
      <div
        className="relative"
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
        }}
      >
        {virtualizer.getVirtualItems().map((virtualItem) => (
          <div
            key={virtualItem.key}
            data-index={virtualItem.index}
            ref={virtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualItem.start}px)`,
            }}
          >
            <div className="mb-3">
              <CharacterBuildCard
                character={characters[virtualItem.index]}
                tourStepId={
                  virtualItem.index === 0 ? "af-build-card" : undefined
                }
                layout={layout}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
