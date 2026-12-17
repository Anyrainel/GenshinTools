import { allSlots, type MainStat, type Slot } from "@/domain/enums";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";
import { CharacterView } from "@/pages/game-account/CharacterView";
import { ScoreUpView } from "@/pages/game-account/ScoreUpView";
import { useAccountStore } from "@/stores/useAccountStore";
import { useBuildsStore } from "@/stores/useBuildsStore";
import { useFreezeStore } from "@/stores/useFreezeStore";
import { useScoreUpCacheStore } from "@/stores/useScoreUpCacheStore";
import { useScoreUpSettingsStore } from "@/stores/useScoreUpSettingsStore";
import { useTierStore } from "@/stores/useTierStore";
import {
  createAccountData,
  createArtifactData,
  createArtifactScoreResult,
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

const mainStats: Record<Slot, MainStat> = {
  flower: "hp",
  plume: "atk",
  sands: "hp%",
  goblet: "pyro%",
  circlet: "cr",
};

function piece(slot: Slot) {
  return createArtifactData({
    id: slot,
    slotKey: slot,
    mainStatKey: mainStats[slot],
    lock: slot === "flower",
    substats: { cd: 30 },
  });
}

function prepareRoster(pool = false) {
  const owner = createCharacterData({
    key: "xingqiu",
    artifacts: Object.fromEntries(allSlots.map((slot) => [slot, piece(slot)])),
  });
  const recipient = createCharacterData({
    artifacts: {
      plume: { ...piece("plume"), id: "old", substats: {} },
    },
  });
  const data = createAccountData({
    characters: [recipient, owner],
    extraArtifacts: [{ ...piece("flower"), id: "spare", substats: { cd: 40 } }],
  });
  useAccountStore.getState().addOrUpdateAccount(0, { data });
  const build = {
    id: "test",
    name: "Test",
    visible: true,
    characterId: "hu_tao",
    composition: "4pc" as const,
    artifactSet: "crimson_witch_of_flames",
    substats: [{ stat: "cd" as const, weight: 100 }],
    sandsWeights: [{ stat: "hp%" as const, weight: 100 }],
    gobletWeights: [{ stat: "pyro%" as const, weight: 100 }],
    circletWeights: [{ stat: "cr" as const, weight: 100 }],
    normalizer: 3,
  };
  useBuildsStore.setState({
    enabledResolvedBuildGroups: [
      { characterId: "hu_tao", builds: [build], weapons: [] },
    ],
  });
  useTierStore.getState().setTierAssignments({
    hu_tao: { tier: "S", position: 0 },
    xingqiu: { tier: pool ? "Pool" : "A", position: 0 },
  });
  const score = createArtifactScoreResult({ buildMatch: { build } });
  return { data, scores: { hu_tao: score, xingqiu: score } };
}

function card(name: string) {
  return within(
    screen.getByText(name).closest<HTMLElement>('[data-slot="card"]')!
  );
}

describe("current gear reservations", () => {
  beforeAll(async () => {
    await Promise.all([
      characterStatsResource.preload(),
      weaponStatsResource.preload(),
    ]);
  });
  beforeEach(() => {
    useAccountStore.getState().clearAccounts();
    useFreezeStore.getState().clearAll();
    useScoreUpSettingsStore.setState({ settingsByProfileId: {} });
    useTierStore.getState().resetTierList();
    useScoreUpCacheStore.getState().clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("treats rehydrated reservations as individual and ignores empty gear", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(768);
    const { data } = prepareRoster();
    const owner = data.characters[1];
    useAccountStore.getState().addOrUpdateAccount(0, {
      data: createAccountData({ characters: [createCharacterData(), owner] }),
    });
    useFreezeStore.getState().setGearReserved(owner, true);
    await useFreezeStore.persist.rehydrate();
    render(<CharacterView />);
    expect(
      screen.queryByRole("button", { name: /Reserve current gear|Release/ })
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: /Gear reserved.*5\/5.*Xingqiu/ })
    ).toHaveAttribute("href", "/team-comp/loadouts");
    expect(useFreezeStore.getState().getFrozenArtifactIds()).toEqual(
      new Set(allSlots)
    );
  });

  it("adds only unreserved pieces from Characters and releases only those additions from Recommendations", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(768);
    const { data, scores } = prepareRoster();
    useFreezeStore.getState().freezeArtifact("plume");
    useFreezeStore.getState().freezeCharacters("saved", ["xingqiu"], {
      xingqiu: {
        flower: piece("flower"),
        plume: null,
        sands: null,
        goblet: null,
        circlet: null,
      },
    });
    const saved = useFreezeStore.getState().frozenTeamLoadouts;
    const { unmount } = render(<CharacterView />);
    fireEvent.click(
      screen.getByRole("button", {
        name: /Reserve current gear.*2\/5.*Xingqiu/,
      })
    );
    expect(useFreezeStore.getState().getFrozenArtifactIds()).toEqual(
      new Set(allSlots)
    );
    expect(useFreezeStore.getState().frozenArtifactIds).not.toContain("flower");
    expect(data.characters[1].artifacts.flower?.lock).toBe(true);
    expect(data.characters[1].artifacts.sands?.lock).toBe(false);
    unmount();
    render(<ScoreUpView scores={scores} />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Release.*3.*Xingqiu/ })
    );
    expect(useFreezeStore.getState().frozenArtifactIds).toEqual(["plume"]);
    expect(useFreezeStore.getState().frozenTeamLoadouts).toEqual(saved);
    await screen.findByRole("button", {
      name: /Reserve current gear.*2\/5.*Xingqiu/,
    });
  });

  it("shows the swap and empty-slot donors and inventory source, protects the wearer and respects opt-out in real calculations", async () => {
    const { scores } = prepareRoster();
    render(<ScoreUpView scores={scores} />);
    expect(
      screen.getByRole("link", { name: "Manage reservations" })
    ).toHaveAttribute("href", "/team-comp/loadouts");
    await screen.findByText("Hu Tao");
    const checkSwaps = () => {
      const recipient = card("Hu Tao");
      expect(recipient.getAllByTitle("from Xingqiu")).toHaveLength(4);
      expect(recipient.getByTitle("In Inventory")).toBeVisible();
      expect(recipient.getAllByText("Xingqiu")).toHaveLength(4);
    };
    await waitFor(checkSwaps);
    fireEvent.click(
      screen.getByRole("button", { name: /Reserve current gear.*Xingqiu/ })
    );
    await waitFor(() => {
      expect(card("Hu Tao").getByText("No feasible allocation")).toBeVisible();
      expect(card("Xingqiu").getAllByText("Keep")).toHaveLength(4);
      expect(card("Xingqiu").queryByTitle("from Xingqiu")).toBeNull();
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Respect reserved artifacts/ })
    );
    await waitFor(checkSwaps);
    expect(useFreezeStore.getState().getFrozenArtifactIds().size).toBe(5);
    fireEvent.click(screen.getByRole("button", { name: /Release.*Xingqiu/ }));
    expect(useFreezeStore.getState().frozenArtifactIds).toEqual([]);
    expect(
      screen.getByRole("checkbox", { name: /Respect reserved artifacts/ })
    ).not.toBeChecked();
  });

  it("supports a Pool wearer and a single equipped slot without releasing a later individual reservation", async () => {
    const { scores } = prepareRoster(true);
    render(<ScoreUpView scores={scores} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Reserve current gear.*Xingqiu/,
      })
    );
    await screen.findByText("No feasible allocation");
    fireEvent.click(
      screen.getByRole("button", { name: /Reserve current gear.*Hu Tao/ })
    );
    expect(useFreezeStore.getState().frozenArtifactIds).toContain("old");
    act(() => {
      useFreezeStore.getState().unfreezeArtifact("flower");
      useFreezeStore.getState().freezeArtifact("flower");
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /Release.*4.*Xingqiu/ })
    );
    expect(useFreezeStore.getState().getFrozenArtifactIds()).toEqual(
      new Set(["flower", "old"])
    );
    await screen.findByText("Hu Tao");
  });
});
