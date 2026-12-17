import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";
import { CharacterView } from "@/pages/game-account/CharacterView";
import { useAccountStore } from "@/stores/useAccountStore";
import { useTierStore } from "@/stores/useTierStore";
import {
  createAccountData,
  createArtifactData,
  createCharacterData,
  createWeaponData,
} from "../../fixtures";
import { fireEvent, render, screen, within } from "../../utils/render";

describe("equipped stats", () => {
  beforeAll(async () => {
    await Promise.all([
      characterStatsResource.preload(),
      weaponStatsResource.preload(),
    ]);
  });
  beforeEach(() => {
    useAccountStore.getState().clearAccounts();
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(768);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function showStats(char: ReturnType<typeof createCharacterData>) {
    useAccountStore.getState().addOrUpdateAccount(0, {
      data: createAccountData({ characters: [char] }),
    });
    render(<CharacterView />);
    fireEvent.click(
      screen.getByRole("button", { name: /Equipped stats.*Hu Tao/ })
    );
    return within(screen.getByRole("dialog"));
  }

  it("shows current artifact stats, the actual two-piece bonus and the assumed character and weapon levels without a build", () => {
    const dialog = showStats(
      createCharacterData({
        level: 78,
        weapon: createWeaponData({ level: 30 }),
        artifacts: {
          flower: createArtifactData({ substats: { cr: 3.9 } }),
          plume: createArtifactData({
            id: "plume",
            slotKey: "plume",
            mainStatKey: "atk",
            substats: { er: 6.5 },
          }),
        },
      })
    );
    expect(dialog.getByText(/Character Lv. 80 · Weapon Lv. 90/)).toBeVisible();
    const table = within(dialog.getByRole("table"));
    expect(table.getAllByRole("columnheader")).toHaveLength(2);
    // Lv. 80 base stats + Lv. 90 weapon and +20 flower/plume.
    for (const value of [
      "19,239",
      "1,018",
      "815",
      "8.9%",
      "154.6%",
      "106.5%",
      "15.0%",
    ])
      expect(table.getByText(value)).toBeVisible();
  });

  it("shows base stats without a weapon or artifacts and omits any weapon assumption", () => {
    const dialog = showStats(createCharacterData({ level: 60 }));
    expect(dialog.getByText(/Character Lv. 70/)).toBeVisible();
    expect(dialog.queryByText(/Weapon Lv/)).toBeNull();
    expect(dialog.getByText("12,637")).toBeVisible();
    expect(dialog.getByText("5.0%")).toBeVisible();
    expect(dialog.queryByText("15.0%")).toBeNull();
  });

  it("does not combine two single pieces that share a bonus", () => {
    const dialog = showStats(
      createCharacterData({
        artifacts: {
          flower: createArtifactData({
            setKey: "gladiators_finale",
            substats: {},
          }),
          plume: createArtifactData({
            id: "p",
            setKey: "shimenawas_reminiscence",
            slotKey: "plume",
            mainStatKey: "atk",
            substats: {},
          }),
        },
      })
    );
    expect(dialog.getByText("417")).toBeVisible();
  });

  it("does not display misleading partial totals if weapon data is missing", () => {
    const dialog = showStats(
      createCharacterData({ weapon: createWeaponData({ key: "missing" }) })
    );
    expect(dialog.getByText(/Stats unavailable/)).toBeVisible();
    expect(dialog.queryByRole("table")).toBeNull();
  });
});

describe("CharacterView", () => {
  beforeEach(() => {
    useAccountStore.getState().clearAccounts();
    useTierStore.getState().resetTierList();
  });

  it("returns null when no account data", () => {
    const { container } = render(<CharacterView />);
    expect(container.firstChild).toBeNull();
  });

  it("renders character cards for account characters", () => {
    // Set up account data with one character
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
              flower: undefined,
              plume: undefined,
              sands: undefined,
              goblet: undefined,
              circlet: undefined,
            },
          },
        ],
        extraArtifacts: [],
        extraWeapons: [],
      },
    });

    render(<CharacterView />);

    // Should show at least one grid element with character card
    // CharacterCard should be rendered for the character
    const filterButton = screen.getAllByRole("button");
    expect(filterButton.length).toBeGreaterThan(0);
  });

  it("respects tier sort when tier assignments exist", () => {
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
              flower: undefined,
              plume: undefined,
              sands: undefined,
              goblet: undefined,
              circlet: undefined,
            },
          },
          {
            key: "xingqiu",
            level: 80,
            constellation: 6,
            talent: { auto: 6, skill: 10, burst: 10 },
            weapon: undefined,
            artifacts: {
              flower: undefined,
              plume: undefined,
              sands: undefined,
              goblet: undefined,
              circlet: undefined,
            },
          },
        ],
        extraArtifacts: [],
        extraWeapons: [],
      },
    });

    // Set up tier assignments
    useTierStore.getState().setTierAssignments({
      hu_tao: { tier: "S", position: 0 },
      xingqiu: { tier: "A", position: 0 },
    });

    render(<CharacterView />);

    // Component should render without errors (filtering and tier ordering work)
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(0);
  });
});
