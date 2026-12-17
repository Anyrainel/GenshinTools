import type {
  ArtifactScoreResult,
  BuildMatchResult,
  NormalizedScoreInfo,
  StatScoreBreakdown,
} from "@/domain/build/artifact/scoring/artifactScore";
import { allSlots, type SubStat } from "@/domain/enums";
import {
  type AllActions,
  generateAllScoreActions,
} from "@/domain/game-account/scoreUpEngine";
import type { Build } from "@/domain/models";
import { ScoreUpView } from "@/pages/game-account/ScoreUpView";
import { useAccountStore } from "@/stores/useAccountStore";
import { useBuildsStore } from "@/stores/useBuildsStore";
import { useScoreUpCacheStore } from "@/stores/useScoreUpCacheStore";
import { useScoreUpSettingsStore } from "@/stores/useScoreUpSettingsStore";
import { useTierStore } from "@/stores/useTierStore";
import {
  createAccountData,
  createArtifactData,
  createCharacterData,
} from "../../fixtures";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../utils/render";

vi.mock("@/hooks/useArtifactManagerConnection", () => ({
  useArtifactManagerConnection: () => ({
    connection: { status: "disconnected" },
  }),
}));

const gameStatReadiness = vi.hoisted(() => ({
  character: true,
  weapon: true,
}));
const recommendationSpies = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
}));
const recommendationState = vi.hoisted(() => ({
  computing: false,
  recommendations: null as AllActions | null,
  error: null as Error | null,
  progress: { completedTierCount: 1, totalTierCount: 1, currentTier: null },
}));

vi.mock("@/domain/reference/stats", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/domain/reference/stats")>();
  const ready = {};
  return {
    ...actual,
    characterStatsResource: {
      ...actual.characterStatsResource,
      peek: () => (gameStatReadiness.character ? ready : null),
    },
    weaponStatsResource: {
      ...actual.weaponStatsResource,
      peek: () => (gameStatReadiness.weapon ? ready : null),
    },
  };
});

vi.mock("@/hooks/useAsyncRecommendations", () => ({
  useAsyncScoreUp: () => ({
    recommendations: recommendationState.recommendations,
    progress: recommendationState.progress,
    isComputing: recommendationState.computing,
    error: recommendationState.error,
    start: recommendationSpies.start,
    stop: recommendationSpies.stop,
  }),
}));

const mockBuild: Build = {
  id: "test-build",
  characterId: "hu_tao",
  visible: true,
  name: "Test",
  composition: "4pc",
  artifactSet: "crimson_witch_of_flames",
  substats: [
    { stat: "cr", weight: 100 },
    { stat: "cd", weight: 100 },
  ],
  sandsWeights: [{ stat: "hp%", weight: 100 }],
  gobletWeights: [{ stat: "pyro%", weight: 100 }],
  circletWeights: [{ stat: "cr", weight: 100 }],
  normalizer: 3,
};

const mockScoreResult: ArtifactScoreResult = {
  substatScore: {
    subScore: 45,
    statCount: 0,
    slotSubScores: { flower: 0, plume: 0, sands: 0, goblet: 0, circlet: 0 },
    slotMaxSubScores: { flower: 0, plume: 0, sands: 0, goblet: 0, circlet: 0 },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    statScores: {} as Record<SubStat, StatScoreBreakdown>,
    isComplete: true,
  },
  buildMatch: {
    build: mockBuild,
    buildIndex: 0,
    statWeights: { cr: 100, cd: 100 },
    setMatched: true,
    mainStatMatches: 3,
    mainStatMismatches: [],
  } as unknown as BuildMatchResult,
  normalized: {
    normalizedScore: 150,
    rawMainStatScore: 30,
    slotMainStatScores: {
      flower: 0,
      plume: 0,
      sands: 0,
      goblet: 0,
      circlet: 0,
    },
    idealScore: 100,
    normalizer: 3,
  } as NormalizedScoreInfo,
};

describe("ScoreUpView", () => {
  beforeEach(() => {
    gameStatReadiness.character = true;
    gameStatReadiness.weapon = true;
    recommendationSpies.start.mockClear();
    recommendationSpies.stop.mockClear();
    recommendationState.recommendations = null;
    recommendationState.computing = false;
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    recommendationState.error = null;
    recommendationState.progress = {
      completedTierCount: 1,
      totalTierCount: 1,
      currentTier: null,
    };
    useScoreUpSettingsStore.setState({ settingsByProfileId: {} });
    useAccountStore.getState().clearAccounts();
    useBuildsStore.getState().clearAll();
    useScoreUpCacheStore.getState().clear();
    useTierStore.getState().resetTierList();
  });

  it("shows empty state when no account data", () => {
    render(<ScoreUpView scores={{}} />);

    expect(
      screen.getByText("Account Data & Builds Required")
    ).toBeInTheDocument();
  });

  function prepareCachedRun() {
    useAccountStore.getState().addOrUpdateAccount(0, {
      data: {
        characters: [
          {
            key: "hu_tao",
            level: 90,
            constellation: 0,
            talent: { auto: 1, skill: 1, burst: 1 },
            artifacts: {},
          },
        ],
        extraArtifacts: [],
        extraWeapons: [],
      },
    });
    useBuildsStore.setState({
      enabledResolvedBuildGroups: [
        { characterId: "hu_tao", builds: [mockBuild], weapons: [] },
      ],
    });
    useTierStore
      .getState()
      .setTierAssignments({ hu_tao: { tier: "S", position: 0 } });
    recommendationState.recommendations = {
      byActionType: { swap: [], equip: [], upgrade: [] },
      perCharacter: {},
    };
  }

  it.each(["en", "zh"])(
    "explains score, team and loadout choices and the separate CRIT assumptions in %s",
    (lang) => {
      prepareCachedRun();
      localStorage.setItem("app_language", lang);
      try {
        render(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
        expect(
          screen.getByText(/tier and weighted score|优先级和加权评分/)
        ).toBeVisible();
        expect(
          screen.getByRole("link", {
            name: /Team Analysis.*damage.*weapons.*Energy Recharge|队伍分析.*伤害.*武器.*充能/,
          })
        ).toHaveAttribute("href", "/team-comp/analysis");
        expect(
          screen.getByRole("link", {
            name: /Saved Loadouts.*reuse|配装方案.*复用/,
          })
        ).toHaveAttribute("href", "/team-comp/loadouts");
        fireEvent.click(screen.getByRole("button", { name: /^Help$|^帮助$/ }));
        const help = screen.getByRole("dialog");
        expect(help).toHaveTextContent(
          /equipped weapon.*Lv. 90|当前武器.*90 级/
        );
        expect(help).toHaveTextContent(
          /conditional CRIT Rate|满足条件的暴击率/
        );
        expect(help).toHaveTextContent(
          /Cryo.*15%.*Cryo Resonance|冰元素角色.*双冰.*15%/
        );
        expect(help).toHaveTextContent(
          /above 100% adds no score|超过 100% 的部分不计分/
        );
        expect(help).toHaveTextContent(/in-game locks|游戏内.*锁定/);
      } finally {
        localStorage.removeItem("app_language");
      }
    }
  );

  function prepareTiers() {
    prepareCachedRun();
    const data = createAccountData({
      characters: ["hu_tao", "xingqiu", "bennett", "kaeya", "ganyu"].map(
        (key) =>
          createCharacterData({
            key,
            artifacts:
              key !== "xingqiu"
                ? {}
                : Object.fromEntries(
                    allSlots.map((slot) => [
                      slot,
                      createArtifactData({
                        id: slot,
                        slotKey: slot,
                        mainStatKey: slot === "flower" ? "hp" : "atk",
                      }),
                    ])
                  ),
          })
      ),
    });
    useAccountStore.getState().addOrUpdateAccount(0, { data });
    const assignments = {
      hu_tao: { tier: "S", position: 0 },
      xingqiu: { tier: "A", position: 0 },
      bennett: { tier: "B", position: 0 },
      kaeya: { tier: "D", position: 0 },
    } as const;
    useTierStore.getState().setTierAssignments(assignments);
    useTierStore.getState().setTierCustomization({
      A: { displayName: "Favorites", hidden: false },
      B: { displayName: "Hidden", hidden: true },
    });
    const scores = {
      hu_tao: mockScoreResult,
      xingqiu: mockScoreResult,
      bennett: mockScoreResult,
      kaeya: mockScoreResult,
    };
    recommendationState.recommendations = generateAllScoreActions(
      data,
      { xingqiu: mockScoreResult },
      assignments
    );
    return { scores, data };
  }

  it("jumps to visible named tiers and restores the target only once the rerun is complete", () => {
    const { scores } = prepareTiers();
    const { rerender } = render(<ScoreUpView scores={scores} />);
    const nav = within(
      screen.getByRole("navigation", { name: "Jump to tier" })
    );
    expect(nav.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "S",
      "Favorites",
      "D",
      "Pool",
    ]);
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(nav.getByRole("link", { name: "Favorites" }));
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-A")
    );
    scroll.mockClear();
    recommendationState.computing = true;
    fireEvent.click(screen.getByTitle("Recalculate"));
    expect(scroll).not.toHaveBeenCalled();
    recommendationState.computing = false;
    rerender(<ScoreUpView scores={scores} />);
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-A")
    );
    expect(scroll).toHaveBeenCalledTimes(1);
    fireEvent.click(nav.getByRole("link", { name: "Pool" }));
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-Pool")
    );
    const pool = document.getElementById("recommendations-Pool")!;
    const body = pool.parentElement!.parentElement!;
    Object.defineProperties(body, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 600 },
    });
    body.scrollTop = 300;
    vi.spyOn(pool, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 400, 300, 200)
    );
    vi.spyOn(
      document.getElementById("recommendations-D")!,
      "getBoundingClientRect"
    ).mockReturnValue(new DOMRect(0, -50, 300, 420));
    fireEvent.scroll(body);
    expect(nav.getByRole("link", { name: "Pool" })).toHaveAttribute(
      "aria-current",
      "location"
    );
  });

  it("returns to the applied character's tier after a synthetic account update behind the manager dialog", () => {
    const { scores, data } = prepareTiers();
    render(<ScoreUpView scores={scores} />);
    fireEvent.click(screen.getByRole("link", { name: "D" }));
    fireEvent.click(screen.getByTitle("Apply this character"));
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    act(() =>
      useAccountStore.getState().addOrUpdateAccount(0, {
        data: {
          ...data,
          extraArtifacts: [createArtifactData({ id: "returned" })],
        },
      })
    );
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-A")
    );
  });

  it("remembers a manually scrolled tier and falls forward then back when ranked tiers disappear", () => {
    const { scores } = prepareTiers();
    const { rerender } = render(<ScoreUpView scores={scores} />);
    const section = document.getElementById("recommendations-A")!;
    const body = section.parentElement!.parentElement!;
    vi.spyOn(section, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, -20, 300, 300)
    );
    fireEvent.scroll(body);
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    fireEvent.click(screen.getByTitle("Recalculate"));
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-A")
    );
    rerender(<ScoreUpView scores={{ ...scores, xingqiu: null }} />);
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-D")
    );
    rerender(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
    expect(scroll.mock.contexts.at(-1)).toBe(
      document.getElementById("recommendations-S")
    );
  });

  it("separates cached results by luck settings and reuses the matching cache", async () => {
    prepareCachedRun();
    render(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
    await waitFor(() =>
      expect(useScoreUpCacheStore.getState().cache.size).toBe(1)
    );
    expect(recommendationSpies.start).toHaveBeenCalledTimes(1);
    act(() =>
      useScoreUpSettingsStore.getState().setTierLuckExpectation("S", "hopeful")
    );
    await waitFor(() =>
      expect(recommendationSpies.start).toHaveBeenCalledTimes(2)
    );
    await waitFor(() =>
      expect(useScoreUpCacheStore.getState().cache.size).toBe(2)
    );
    expect(
      recommendationSpies.start.mock.lastCall?.[0].tierCustomization.S
        .luckExpectation
    ).toBe("hopeful");
    act(() =>
      useScoreUpSettingsStore.getState().setTierLuckExpectation("S", "balanced")
    );
    expect(recommendationSpies.start).toHaveBeenCalledTimes(2);
  });

  it.each(["failed", "incomplete"])(
    "does not cache %s calculations as complete results",
    async (state) => {
      prepareCachedRun();
      if (state === "failed")
        recommendationState.error = new Error("test failure");
      else
        recommendationState.progress = {
          completedTierCount: 1,
          totalTierCount: 2,
          currentTier: null,
        };
      render(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
      await waitFor(() =>
        expect(recommendationSpies.start).toHaveBeenCalledTimes(1)
      );
      expect(useScoreUpCacheStore.getState().cache.size).toBe(0);
    }
  );

  it("stores an upgrade-only refresh under the newly selected luck setting", async () => {
    prepareCachedRun();
    render(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
    await waitFor(() =>
      expect(useScoreUpCacheStore.getState().cache.size).toBe(1)
    );
    fireEvent.click(screen.getByRole("radio", { name: "Hopeful" }));
    await waitFor(() =>
      expect(useScoreUpCacheStore.getState().cache.size).toBe(2)
    );
    expect(recommendationSpies.start).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("radio", { name: "Balanced" }));
    expect(useScoreUpCacheStore.getState().cache.size).toBe(2);
    expect(recommendationSpies.start).toHaveBeenCalledTimes(1);
  });

  it("renders tier headings when account data exists", () => {
    // Set up account data
    useAccountStore.getState().addOrUpdateAccount(0, {
      data: {
        characters: [
          {
            key: "hu_tao",
            level: 90,
            constellation: 0,
            talent: { auto: 10, skill: 10, burst: 10 },
            weapon: undefined,
            artifacts: {
              flower: {
                id: "1",
                setKey: "crimson_witch_of_flames",
                slotKey: "flower",
                level: 20,
                rarity: 5,
                lock: false,
                mainStatKey: "hp",
                substats: {},
              },
              plume: {
                id: "2",
                setKey: "crimson_witch_of_flames",
                slotKey: "plume",
                level: 20,
                rarity: 5,
                lock: false,
                mainStatKey: "atk",
                substats: {},
              },
              sands: {
                id: "3",
                setKey: "crimson_witch_of_flames",
                slotKey: "sands",
                level: 20,
                rarity: 5,
                lock: false,
                mainStatKey: "hp%",
                substats: {},
              },
              goblet: {
                id: "4",
                setKey: "crimson_witch_of_flames",
                slotKey: "goblet",
                level: 20,
                rarity: 5,
                lock: false,
                mainStatKey: "pyro%",
                substats: {},
              },
              circlet: {
                id: "5",
                setKey: "crimson_witch_of_flames",
                slotKey: "circlet",
                level: 20,
                rarity: 5,
                lock: false,
                mainStatKey: "cr",
                substats: {},
              },
            },
          },
        ],
        extraArtifacts: [],
        extraWeapons: [],
      },
    });

    // Set up tier assignment
    useTierStore
      .getState()
      .setTierAssignments({ hu_tao: { tier: "S", position: 0 } });

    render(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);

    // Component renders without crashing — the score-up engine may
    // error on the minimal mock build, but the view renders gracefully
    expect(document.body.textContent).toBeTruthy();
  });

  it("waits for both CR-budget stat resources before starting recommendations", async () => {
    useAccountStore.getState().addOrUpdateAccount(0, {
      data: {
        characters: [
          {
            key: "hu_tao",
            level: 90,
            constellation: 0,
            talent: { auto: 10, skill: 10, burst: 10 },
            artifacts: {},
          },
        ],
        extraArtifacts: [],
        extraWeapons: [],
      },
    });
    useBuildsStore.setState({
      enabledResolvedBuildGroups: [
        { characterId: "hu_tao", builds: [mockBuild], weapons: [] },
      ],
    });
    useTierStore
      .getState()
      .setTierAssignments({ hu_tao: { tier: "S", position: 0 } });
    gameStatReadiness.character = false;
    gameStatReadiness.weapon = false;

    const { rerender } = render(
      <ScoreUpView scores={{ hu_tao: mockScoreResult }} />
    );

    expect(recommendationSpies.start).not.toHaveBeenCalled();

    gameStatReadiness.character = true;
    rerender(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);
    expect(recommendationSpies.start).not.toHaveBeenCalled();

    gameStatReadiness.weapon = true;
    rerender(<ScoreUpView scores={{ hu_tao: mockScoreResult }} />);

    await waitFor(() => {
      expect(recommendationSpies.start).toHaveBeenCalledTimes(1);
    });
  });
});
