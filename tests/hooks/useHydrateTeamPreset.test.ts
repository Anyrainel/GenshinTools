import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadTeamPreset } from "@/domain/team/teamPresetRegistry";
import type { TeamCompData } from "@/domain/team/types";
import { useHydrateTeamPreset } from "@/hooks/useHydrateTeamPreset";
import { useTeamStore } from "@/stores/useTeamStore";

const presetCache = vi.hoisted(() => new Map<string, TeamCompData>());

vi.mock("@/domain/team/teamPresetRegistry", () => ({
  cacheTeamPreset: vi.fn((id: string, payload: TeamCompData) => {
    presetCache.set(id, payload);
  }),
  getCachedTeamPreset: vi.fn((id: string | null) =>
    id ? (presetCache.get(id) ?? null) : null
  ),
  loadTeamPreset: vi.fn((id: string) =>
    Promise.resolve(presetCache.get(id) ?? null)
  ),
}));

const mockLoadTeamPreset = vi.mocked(loadTeamPreset);

beforeEach(() => {
  useTeamStore.getState().clearTeams();
  presetCache.clear();
  vi.clearAllMocks();
});

describe("useHydrateTeamPreset", () => {
  it("unblocks the page if the preset cannot load", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockLoadTeamPreset.mockRejectedValueOnce(new Error("offline"));
      useTeamStore.setState({ activePresetId: "unavailable" });
      const { result } = renderHook(() => useHydrateTeamPreset());
      expect(result.current).toBe(false);
      await waitFor(() => expect(result.current).toBe(true));
    } finally {
      log.mockRestore();
    }
  });
  it("hydrates the active team preset into the store runtime view", async () => {
    const preset: TeamCompData = {
      teams: [
        {
          id: "preset-team",
          name: "Preset Team",
          characters: ["hu_tao", null, null, null],
          weapons: [null, null, null, null],
          artifacts: [null, null, null, null],
        },
      ],
    };
    mockLoadTeamPreset.mockResolvedValueOnce(preset);
    useTeamStore.setState({ activePresetId: "preset-a" });

    const { result } = renderHook(() => useHydrateTeamPreset());
    expect(result.current).toBe(false);

    await waitFor(() => {
      expect(useTeamStore.getState().teamComps.map((team) => team.id)).toEqual([
        "preset-team",
      ]);
    });
    expect(result.current).toBe(true);
    expect(loadTeamPreset).toHaveBeenCalledWith("preset-a");
  });
});
