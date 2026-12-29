import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContinuousInventorySync } from "@/hooks/useContinuousInventorySync";
import {
  ArtifactManagerError,
  type ContinuousSnapshot,
  fetchContinuous,
} from "@/providers/scanner/companion/client";
import { applyAccountImport } from "@/stores/applyAccountImport";
import { useAccountStore } from "@/stores/useAccountStore";

vi.mock("@/providers/scanner/companion/client", async (original) => ({
  ...(await original<typeof import("@/providers/scanner/companion/client")>()),
  fetchContinuous: vi.fn(),
}));
vi.mock("@/stores/applyAccountImport", () => ({ applyAccountImport: vi.fn() }));
const data = () => ({ characters: [], extraWeapons: [], extraArtifacts: [] });
const snapshot: ContinuousSnapshot = {
  sessionId: "server-1",
  revision: 1,
  updatedAt: 1793900000000,
  data: {
    format: "GOOD",
    version: 3,
    source: "GGScanner",
    metadata: { uid: "123456789" },
    characters: [],
    weapons: [],
    artifacts: [],
  },
};
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
};
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
/** Queues responses for the next requests; any request after them stays open. */
const respond = (...responses: (ContinuousSnapshot | null | Error)[]) => {
  const mock = vi
    .mocked(fetchContinuous)
    .mockImplementation(() => new Promise(() => {}));
  for (const response of responses)
    if (response instanceof Error) mock.mockRejectedValueOnce(response);
    else mock.mockResolvedValueOnce(response);
};
const cursorOfCall = (call: number) =>
  vi.mocked(fetchContinuous).mock.calls[call - 1]?.[2];
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useAccountStore.setState({
    activeAccountId: 123456789,
    accounts: {
      123456789: { id: 123456789, name: "First", lastUpdate: 0, data: data() },
      987654321: { id: 987654321, name: "Second", lastUpdate: 0, data: data() },
    },
  });
  vi.mocked(applyAccountImport).mockImplementation(
    ({ accountId, data: incoming, name, promoteToId }) => {
      useAccountStore
        .getState()
        .addOrUpdateAccount(accountId, { data: incoming, name });
      if (promoteToId)
        useAccountStore.getState().promoteToUid(accountId, promoteToId);
      return {};
    }
  );
  vi.mocked(fetchContinuous).mockReset().mockResolvedValue(snapshot);
});
afterEach(() => vi.useRealTimers());
describe("hands-off continuous inventory", () => {
  it("replaces upgraded artifacts and removes consumed or salvaged items through successive snapshots", async () => {
    const artifact = {
      setKey: "GladiatorsFinale",
      slotKey: "flower",
      level: 0,
      rarity: 5,
      mainStatKey: "hp",
      location: "",
      lock: false,
      substats: [
        { key: "critRate_", value: 3.9 },
        { key: "critDMG_", value: 7.8 },
        { key: "atk_", value: 5.8 },
      ],
    };
    const initial = {
      ...snapshot,
      data: {
        ...snapshot.data,
        metadata: { uid: "123456789" },
        characters: [
          {
            key: "Amber",
            level: 80,
            ascension: 5,
            constellation: 0,
            talent: { auto: 8, skill: 7, burst: 6 },
          },
        ],
        artifacts: [
          { ...artifact, location: "Amber" },
          artifact,
          { ...artifact, slotKey: "plume", mainStatKey: "atk" },
        ],
      },
    };
    vi.mocked(fetchContinuous).mockResolvedValue(initial);
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    const account = () => useAccountStore.getState().accounts[123456789]!.data!;
    expect(account().characters[0]!.artifacts.flower?.level).toBe(0);
    expect(account().extraArtifacts).toHaveLength(2);

    // One poll can span both enhancing the equipped piece and consuming fodder.
    const upgraded = {
      ...artifact,
      location: "Amber",
      level: 4,
      substats: [...artifact.substats, { key: "eleMas", value: 23.31 }],
    };
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...initial,
      revision: 4,
      data: {
        ...initial.data,
        artifacts: [upgraded, initial.data.artifacts[2]!],
      },
    });
    await tick();
    expect(account().characters[0]!.artifacts.flower?.level).toBe(4);
    expect(account().extraArtifacts).toHaveLength(1);
    expect(account().extraArtifacts[0]?.slotKey).toBe("plume");
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(2);

    // A ready empty inventory must clear the final items, including equipped gear.
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...initial,
      revision: 5,
      data: { ...initial.data, artifacts: [] },
    });
    await tick();
    expect(account().characters[0]!.artifacts).toEqual({});
    expect(account().extraArtifacts).toEqual([]);
    expect(account().characters[0]!.talent).toEqual({
      auto: 8,
      skill: 7,
      burst: 6,
    });
    expect(view.result.current.status).toBe("synced");
    view.unmount();
  });

  it("tracks pending requests and refreshes receipt time even when inventory is unchanged", async () => {
    const startedAt = Date.UTC(2026, 10, 12, 12);
    vi.setSystemTime(startedAt);
    let resolve!: (value: ContinuousSnapshot) => void;
    vi.mocked(fetchContinuous).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    expect(view.result.current.isRequesting).toBe(true);
    expect(view.result.current.requestStartedAt).toBe(startedAt);
    expect(view.result.current.lastSyncedAt).toBeUndefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1250);
      resolve(snapshot);
    });
    expect(view.result.current.isRequesting).toBe(false);
    expect(view.result.current.lastSyncedAt).toBe(startedAt + 1250);
    expect(view.result.current.lastSyncedAt).not.toBe(snapshot.updatedAt);
    expect(view.result.current.updatedAt).toBe(snapshot.updatedAt);

    await tick();
    expect(view.result.current.requestStartedAt).toBe(startedAt + 4250);
    expect(view.result.current.lastSyncedAt).toBe(startedAt + 4250);
    expect(view.result.current.isRequesting).toBe(false);
    expect(applyAccountImport).toHaveBeenCalledTimes(1);

    vi.mocked(fetchContinuous).mockRejectedValue(
      new TypeError("Failed to fetch")
    );
    await tick();
    expect(view.result.current.status).toBe("disconnected");
    expect(view.result.current.isRequesting).toBe(false);
    expect(view.result.current.requestStartedAt).toBe(startedAt + 7250);
    expect(view.result.current.lastSyncedAt).toBe(startedAt + 4250);
    view.unmount();
  });

  it("requires opt-in once, applies immediately, and deduplicates unchanged data", async () => {
    const view = renderHook(
      ({ enabled }) => useContinuousInventorySync(enabled, 8765),
      { initialProps: { enabled: false } }
    );
    expect(fetchContinuous).not.toHaveBeenCalled();
    view.rerender({ enabled: true });
    await flush();
    expect(view.result.current.status).toBe("synced");
    expect(applyAccountImport).toHaveBeenCalledTimes(1);
    vi.mocked(fetchContinuous).mockResolvedValue({ ...snapshot, revision: 2 });
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(1);
    view.unmount();
  });
  it("creates Default for UID-less captures without changing the viewed UID profile", async () => {
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      data: { ...snapshot.data, metadata: undefined },
    });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(useAccountStore.getState().accounts[0]?.name).toBe(
      "Default Account"
    );
    expect(useAccountStore.getState().activeAccountId).toBe(123456789);
    act(() => useAccountStore.getState().setActiveAccount(987654321));
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      revision: 2,
      data: { ...snapshot.data, metadata: undefined, achievements: [81006] },
    });
    await tick();
    expect(applyAccountImport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        accountId: 0,
        earnedAchievementIds: [81006],
      })
    );
    expect(view.result.current.routing).toBe("default");
    expect(useAccountStore.getState().activeAccountId).toBe(987654321);
    view.unmount();
  });
  it("updates an existing Default without overwriting a known UID profile", async () => {
    useAccountStore.getState().addOrUpdateAccount(0, {
      name: "Anonymous inventory",
      data: data(),
    });
    const knownAccount = useAccountStore.getState().accounts[123456789];
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      data: { ...snapshot.data, metadata: undefined, achievements: [81006] },
    });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(applyAccountImport).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 0, name: "Anonymous inventory" })
    );
    expect(useAccountStore.getState().accounts[123456789]).toBe(knownAccount);
    view.unmount();
  });
  it("routes detected UIDs to existing or new profiles regardless of the viewed account", async () => {
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      revision: 2,
      data: { ...snapshot.data, metadata: { uid: "987654321" } },
    });
    await flush();
    await tick();
    expect(applyAccountImport).toHaveBeenLastCalledWith(
      expect.objectContaining({ accountId: 987654321 })
    );
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      revision: 3,
      data: {
        ...snapshot.data,
        metadata: { uid: "800000003", nickname: "New account" },
      },
    });
    await tick();
    expect(applyAccountImport).toHaveBeenLastCalledWith(
      expect.objectContaining({ accountId: 800000003, name: "New account" })
    );
    expect(view.result.current.targetProfileId).toBe(800000003);
    view.unmount();
  });
  it("links Default once and tracks the promoted UID on subsequent polls", async () => {
    useAccountStore.setState({
      activeAccountId: 0,
      accounts: {
        0: { id: 0, name: "Default Account", data: data(), lastUpdate: 0 },
      },
    });
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      data: {
        ...snapshot.data,
        metadata: { uid: "800000003", nickname: "Player" },
      },
    });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(1);
    expect(applyAccountImport).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 0,
        promoteToId: 800000003,
        name: "Player",
      })
    );
    expect(useAccountStore.getState().accounts[0]).toBeUndefined();
    expect(useAccountStore.getState().activeAccountId).toBe(800000003);
    expect(view.result.current.targetProfileId).toBe(800000003);
    view.unmount();
  });
  it("keeps a separate unbound inventory when the UID already exists", async () => {
    const unbound = { id: 0, name: "默认账号", lastUpdate: 1, data: data() };
    useAccountStore.setState({
      accounts: { ...useAccountStore.getState().accounts, 0: unbound },
      activeAccountId: 0,
    });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(useAccountStore.getState().accounts[0]).toBe(unbound);
    expect(view.result.current.targetProfileId).toBe(123456789);
    expect(useAccountStore.getState().activeAccountId).toBe(0);
    view.unmount();
  });
  it("rejects a malformed supplied UID rather than routing it to Default", async () => {
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      data: { ...snapshot.data, metadata: { uid: "invalid" } },
    });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(view.result.current.status).toBe("invalid");
    expect(applyAccountImport).not.toHaveBeenCalled();
    expect(useAccountStore.getState().accounts[0]).toBeUndefined();
    view.unmount();
  });
  it("reapplies the current capture after a separate local import without another prompt", async () => {
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    act(() =>
      useAccountStore.getState().addOrUpdateAccount(123456789, { data: data() })
    );
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    expect(view.result.current.status).toBe("synced");
    view.unmount();
  });
  it("ignores old revisions after a newer unchanged snapshot", async () => {
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    vi.mocked(fetchContinuous).mockResolvedValue({ ...snapshot, revision: 5 });
    await tick();
    vi.mocked(fetchContinuous).mockResolvedValue({
      ...snapshot,
      revision: 3,
      data: { ...snapshot.data, achievements: [81006] },
    });
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(1);
    view.unmount();
  });
  it.each(["restart", "login", "network"])(
    "resumes automatically after %s",
    async (cause) => {
      const view = renderHook(() => useContinuousInventorySync(true, 8765));
      await flush();
      if (cause === "restart")
        vi.mocked(fetchContinuous).mockResolvedValue({
          ...snapshot,
          sessionId: "server-2",
          data: { ...snapshot.data, achievements: [81006] },
        });
      else
        vi.mocked(fetchContinuous).mockRejectedValue(
          cause === "login"
            ? new ArtifactManagerError(
                503,
                '{"error":"continuous_capture_no_data"}'
              )
            : new TypeError("Failed to fetch")
        );
      await tick();
      if (cause !== "restart") {
        expect(view.result.current.status).toBe(
          cause === "login" ? "waiting" : "disconnected"
        );
        vi.mocked(fetchContinuous).mockResolvedValue({
          ...snapshot,
          sessionId: "new-login",
          data: { ...snapshot.data, achievements: [81006] },
        });
        await tick();
      }
      expect(view.result.current.status).toBe("synced");
      expect(applyAccountImport).toHaveBeenCalledTimes(2);
      view.unmount();
    }
  );
  it.each([
    [409, "continuous_capture_disabled", "disabled"],
    [503, "continuous_capture_no_data", "waiting"],
    [503, "continuous_capture_failed", "failed"],
    [404, "unknown endpoint", "unsupported"],
  ] as const)(
    "shows HTTP %s %s and retries without approval",
    async (status, error, expected) => {
      vi.mocked(fetchContinuous).mockRejectedValue(
        new ArtifactManagerError(
          status,
          JSON.stringify({ error, details: "diagnostic" })
        )
      );
      const view = renderHook(() => useContinuousInventorySync(true, 9123));
      await flush();
      expect(view.result.current.status).toBe(expected);
      expect(view.result.current.details).toBe("diagnostic");
      expect(view.result.current.isRequesting).toBe(false);
      expect(view.result.current.lastSyncedAt).toBeUndefined();
      vi.mocked(fetchContinuous).mockResolvedValue(snapshot);
      await tick();
      expect(view.result.current.status).toBe("synced");
      expect(applyAccountImport).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  );
  it("aborts pending work on disable/port changes and ignores late responses", async () => {
    let resolve!: (value: ContinuousSnapshot) => void;
    vi.mocked(fetchContinuous).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const view = renderHook(
      ({ enabled, port }) => useContinuousInventorySync(enabled, port),
      { initialProps: { enabled: true, port: 8765 } }
    );
    const signal = vi.mocked(fetchContinuous).mock.calls[0][1]!;
    expect(view.result.current.isRequesting).toBe(true);
    expect(view.result.current.requestStartedAt).toBe(Date.now());
    view.rerender({ enabled: false, port: 8765 });
    expect(signal.aborted).toBe(true);
    expect(view.result.current).toEqual({ status: "off", isRequesting: false });
    await act(async () => resolve(snapshot));
    expect(applyAccountImport).not.toHaveBeenCalled();
    expect(view.result.current).toEqual({ status: "off", isRequesting: false });
    view.rerender({ enabled: true, port: 9123 });
    await flush();
    expect(applyAccountImport).toHaveBeenLastCalledWith(
      expect.objectContaining({ accountId: 123456789 })
    );
    expect(fetchContinuous).toHaveBeenLastCalledWith(
      9123,
      expect.any(AbortSignal)
    );
    view.unmount();
    await tick();
    expect(fetchContinuous).toHaveBeenCalledTimes(2);
  });
});

describe("long polling", () => {
  const changed = (revision: number): ContinuousSnapshot => ({
    ...snapshot,
    revision,
    data: { ...snapshot.data, achievements: [81006] },
  });

  it("sends the cursor of the last processed snapshot after a plain first request", async () => {
    respond(snapshot, snapshot);
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(fetchContinuous).toHaveBeenNthCalledWith(
      1,
      8765,
      expect.any(AbortSignal)
    );
    await tick();
    expect(fetchContinuous).toHaveBeenNthCalledWith(
      2,
      8765,
      expect.any(AbortSignal),
      { sessionId: "server-1", revision: 1 }
    );
    view.unmount();
  });

  it("imports nothing on 204, reports synced and asks again at once", async () => {
    const startedAt = Date.UTC(2026, 11, 21, 12);
    vi.setSystemTime(startedAt);
    respond(snapshot, new TypeError("Failed to fetch"), null);
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    expect(view.result.current.lastSyncedAt).toBe(startedAt);
    await tick();
    expect(view.result.current.status).toBe("disconnected");
    await tick();
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(view.result.current.status).toBe("synced");
    expect(view.result.current.details).toBeUndefined();
    expect(view.result.current.lastSyncedAt).toBe(startedAt);
    expect(view.result.current.updatedAt).toBe(snapshot.updatedAt);
    expect(applyAccountImport).toHaveBeenCalledTimes(1);
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(cursorOfCall(4)).toEqual({ sessionId: "server-1", revision: 1 });
    expect(view.result.current.isRequesting).toBe(true);
    view.unmount();
  });

  it("asks again at once after a new revision once the scanner has answered 204", async () => {
    respond(snapshot, null, changed(2));
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    expect(fetchContinuous).toHaveBeenCalledTimes(2);
    await advance(10);
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(cursorOfCall(4)).toEqual({ sessionId: "server-1", revision: 2 });
    view.unmount();
  });

  it("waits three seconds after a new revision before the scanner has answered 204", async () => {
    respond(snapshot, changed(2));
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(2);
    await advance(2990);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(cursorOfCall(3)).toEqual({ sessionId: "server-1", revision: 2 });
    view.unmount();
  });

  it("falls back to three-second polling when the scanner returns the sent revision", async () => {
    respond(snapshot, snapshot);
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    expect(cursorOfCall(2)).toEqual({ sessionId: "server-1", revision: 1 });
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(2);
    await advance(2990);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(cursorOfCall(3)).toEqual({ sessionId: "server-1", revision: 1 });
    view.unmount();
  });

  it("keeps three-second polling for the sent revision after the scanner has answered 204", async () => {
    respond(snapshot, null, snapshot);
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(cursorOfCall(3)).toEqual({ sessionId: "server-1", revision: 1 });
    await advance(2980);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    await advance(30);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(cursorOfCall(4)).toEqual({ sessionId: "server-1", revision: 1 });
    view.unmount();
  });

  it("asks again at once after a new session once the scanner has answered 204", async () => {
    respond(snapshot, null, { ...changed(1), sessionId: "server-2" });
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    await advance(10);
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(cursorOfCall(4)).toEqual({ sessionId: "server-2", revision: 1 });
    view.unmount();
  });

  it("stays requesting across an immediate re-request", async () => {
    respond(snapshot, null);
    const requesting: boolean[] = [];
    const view = renderHook(() => {
      const state = useContinuousInventorySync(true, 8765);
      requesting.push(state.isRequesting);
      return state;
    });
    await flush();
    requesting.length = 0;
    await tick();
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(requesting).not.toContain(false);
    view.unmount();
  });

  it("waits three seconds after a new revision once an error followed the 204", async () => {
    respond(snapshot, null, new TypeError("Failed to fetch"), changed(2));
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    await advance(3000);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    await advance(3000);
    expect(fetchContinuous).toHaveBeenCalledTimes(5);
    view.unmount();
  });

  it("waits three seconds after a new revision once the scanner returned the sent revision", async () => {
    respond(snapshot, null, snapshot, changed(2));
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    await tick();
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    await advance(3000);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    expect(applyAccountImport).toHaveBeenCalledTimes(2);
    await advance(10);
    expect(fetchContinuous).toHaveBeenCalledTimes(4);
    await advance(3000);
    expect(fetchContinuous).toHaveBeenCalledTimes(5);
    view.unmount();
  });

  it("keeps the cursor on the previous snapshot when an import fails", async () => {
    respond(snapshot, changed(2));
    const view = renderHook(() => useContinuousInventorySync(true, 8765));
    await flush();
    vi.mocked(applyAccountImport).mockImplementationOnce(() => {
      throw new Error("Import failed");
    });
    await tick();
    expect(view.result.current.status).toBe("invalid");
    await tick();
    expect(fetchContinuous).toHaveBeenCalledTimes(3);
    expect(cursorOfCall(3)).toEqual({ sessionId: "server-1", revision: 1 });
    view.unmount();
  });
});
