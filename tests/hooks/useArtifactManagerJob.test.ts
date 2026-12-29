import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useArtifactManagerJob } from "@/hooks/useArtifactManagerJob";
import { useContinuousInventorySync } from "@/hooks/useContinuousInventorySync";
import type { ContinuousSnapshot } from "@/providers/scanner/companion/client";
import {
  buildEquipInstructions,
  buildTriageInstructions,
  toGOODArtifact,
} from "@/providers/scanner/companion/instructions";
import type {
  EquipPayload,
  ResultResponse,
} from "@/providers/scanner/companion/types";
import { useAccountStore } from "@/stores/useAccountStore";
import {
  createAccountData,
  createArtifactData,
  createCharacterData,
} from "../fixtures";

const scannerFetch = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", scannerFetch.mockReset());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useAccountStore.getState().clearAccounts();
});

function mockJob(result: ResultResponse) {
  const jobId = "job";
  const { summary } = result;
  scannerFetch
    .mockResolvedValueOnce(Response.json({ jobId, total: summary.total }))
    .mockResolvedValueOnce(
      Response.json({ state: "completed", jobId, summary })
    )
    .mockResolvedValueOnce(Response.json(result));
}

async function runEquipJob(payload: EquipPayload, result: ResultResponse) {
  mockJob(result);
  const job = renderHook(() => useArtifactManagerJob());
  await act(() => job.result.current.submit({ type: "equip", payload }));
  await act(async () => vi.advanceTimersToNextTimerAsync());
  expect(job.result.current.phase).toMatchObject({
    type: "completed",
    snapshot: null,
  });
  expect(scannerFetch).toHaveBeenCalledWith(
    "http://127.0.0.1:8765/equip",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify(payload.request),
    })
  );
}

function startProfileJob(type: "manage" | "equip") {
  const flower = createArtifactData({ id: "artifact-0" });
  const other = createArtifactData({ id: "artifact-1", lock: true });
  const data = createAccountData({
    characters: [
      createCharacterData({ key: "amber", artifacts: { flower: other } }),
    ],
    extraArtifacts: [flower],
  });
  const store = useAccountStore.getState();
  store.addOrUpdateAccount(0, { data });
  store.addOrUpdateAccount(42, {
    data: createAccountData({
      characters: [createCharacterData({ key: "amber" })],
      extraArtifacts: [{ ...flower, level: 4 }],
    }),
  });
  const job = renderHook(() => useArtifactManagerJob());
  const manage = type === "manage";
  mockJob({
    summary: {
      total: manage ? 2 : 1,
      success: 1,
      already_correct: 0,
      not_found: manage ? 1 : 0,
      errors: 0,
      aborted: 0,
    },
    results: manage
      ? [
          { id: "lock:0", status: "success" },
          { id: "unlock:0", status: "not_found" },
        ]
      : [{ id: "equip:0", status: "success" }],
  });
  return {
    job,
    submit: () =>
      job.result.current.submit(
        manage
          ? {
              type: "manage",
              payload: buildTriageInstructions([flower], [other]),
            }
          : {
              type: "equip",
              payload: buildEquipInstructions(
                ["amber"],
                { amber: { flower } },
                data
              ),
            }
      ),
  };
}

it.each(["manage", "equip"] as const)(
  "keeps %s results in the submitting profile across a switch and reload",
  async (type) => {
    const { job, submit } = startProfileJob(type);
    const second = useAccountStore.getState().accounts[42];
    await act(async () => {
      const submitted = submit();
      useAccountStore.getState().setActiveAccount(42);
      await submitted;
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(job.result.current.phase).toMatchObject({
      type: "completed",
      snapshot: null,
    });
    expect(scannerFetch).toHaveBeenCalledTimes(3);
    await useAccountStore.persist.rehydrate();
    const { accounts, activeAccountId } = useAccountStore.getState();
    expect(activeAccountId).toBe(42);
    expect(accounts[42]).toEqual(second);
    const { characters, extraArtifacts } = accounts[0].data;
    expect(characters[0].artifacts.flower).toMatchObject(
      type === "manage"
        ? { id: "artifact-1", lock: true }
        : { id: "artifact-0", lock: false }
    );
    expect(extraArtifacts).toMatchObject([
      { id: type === "manage" ? "artifact-0" : "artifact-1", lock: true },
    ]);
  }
);

it("stops polling after repeated disconnects without resubmitting or updating locks", async () => {
  const { job, submit } = startProfileJob("manage");
  await act(submit);
  const before = useAccountStore.getState().accounts;
  scannerFetch.mockReset().mockRejectedValue(new TypeError("offline"));
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(scannerFetch).toHaveBeenCalledTimes(3);
  expect(job.result.current.phase.type).toBe("disconnected");
  expect(useAccountStore.getState().accounts).toBe(before);
  scannerFetch.mockReset();
});

it("stops without requesting results when the scanner switches jobs", async () => {
  const { job, submit } = startProfileJob("manage");
  await act(submit);
  const before = useAccountStore.getState().accounts;
  scannerFetch
    .mockReset()
    .mockResolvedValueOnce(
      Response.json({ state: "completed", jobId: "other" })
    );
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(scannerFetch).toHaveBeenCalledTimes(1);
  expect(job.result.current.phase.type).toBe("stale");
  expect(useAccountStore.getState().accounts).toBe(before);
});

it("stops when the completed job is replaced before its results arrive", async () => {
  const { job, submit } = startProfileJob("manage");
  await act(submit);
  const before = useAccountStore.getState().accounts;
  scannerFetch
    .mockReset()
    .mockResolvedValueOnce(Response.json({ state: "completed", jobId: "job" }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(scannerFetch).toHaveBeenCalledTimes(2);
  expect(job.result.current.phase.type).toBe("stale");
  expect(useAccountStore.getState().accounts).toBe(before);
});

it("only offers the completed job's snapshot for the updated profile", async () => {
  const { job, submit } = startProfileJob("manage");
  const artifacts = [toGOODArtifact(createArtifactData({ lock: true }))];
  scannerFetch.mockResolvedValueOnce(Response.json(artifacts));
  await act(submit);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(scannerFetch.mock.calls.at(-1)?.[0]).toBe(
    "http://127.0.0.1:8765/artifacts?jobId=job"
  );
  const { phase } = job.result.current;
  expect(phase).toMatchObject({ type: "completed", snapshot: { artifacts } });
  if (phase.type === "completed")
    expect(phase.snapshot?.target).toBe(useAccountStore.getState().accounts[0]);
});

it("never offers an empty inventory after a successful lock", async () => {
  const { job, submit } = startProfileJob("manage");
  scannerFetch.mockResolvedValueOnce(Response.json([]));
  await act(submit);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(job.result.current.phase).toMatchObject({
    type: "completed",
    snapshot: null,
  });
  const { data } = useAccountStore.getState().accounts[0];
  expect(data.extraArtifacts).toMatchObject([{ id: "artifact-0", lock: true }]);
});

it("drops a full snapshot when the player switches during download", async () => {
  const { job, submit } = startProfileJob("manage");
  scannerFetch.mockImplementationOnce(async () => {
    useAccountStore.getState().setActiveAccount(42);
    return Response.json([toGOODArtifact(createArtifactData())]);
  });
  await act(submit);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(scannerFetch).toHaveBeenCalledTimes(4);
  expect(job.result.current.phase).toMatchObject({
    type: "completed",
    snapshot: null,
  });
  const { accounts } = useAccountStore.getState();
  expect(accounts[0].data.extraArtifacts[0].lock).toBe(true);
  expect(accounts[42].data.extraArtifacts[0].lock).toBe(false);
});

it.each(["delete", "replace"] as const)(
  "ignores late results after profile %s",
  async (change) => {
    const { job, submit } = startProfileJob("manage");
    await act(submit);
    const store = useAccountStore.getState();
    if (change === "delete") store.deleteAccount(0);
    else store.addOrUpdateAccount(0, { data: store.accounts[42].data });
    const before = useAccountStore.getState().accounts;
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(useAccountStore.getState().accounts).toBe(before);
    expect(job.result.current.phase.type).toBe("stale");
  }
);

it("does not rewrite the account when no equip succeeded", async () => {
  const flower = createArtifactData();
  const plume = createArtifactData({
    id: "p",
    slotKey: "plume",
    mainStatKey: "atk",
  });
  const data = createAccountData({
    characters: [createCharacterData({ key: "amber", artifacts: { flower } })],
    extraArtifacts: [plume],
  });
  useAccountStore.getState().addOrUpdateAccount(0, { data });
  const before = useAccountStore.getState().accounts[0];
  await runEquipJob(
    buildEquipInstructions(["amber"], { amber: { flower, plume } }, data),
    {
      summary: {
        total: 2,
        success: 0,
        already_correct: 1,
        not_found: 0,
        errors: 1,
        aborted: 0,
      },
      results: [
        { id: "equip:0", status: "already_correct" },
        { id: "equip:1", status: "ui_error" },
      ],
    }
  );
  expect(useAccountStore.getState().accounts[0]).toBe(before);
});

describe("triage during continuous sync", () => {
  const flower = toGOODArtifact(createArtifactData());
  const plume = toGOODArtifact(
    createArtifactData({ slotKey: "plume", mainStatKey: "atk", lock: true }),
    "amber"
  );
  const locked = { ...flower, lock: true };
  const unlocked = { ...plume, lock: false };
  const profile = () => useAccountStore.getState().accounts[123456789];
  const tick = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  async function start() {
    const snapshot: ContinuousSnapshot = {
      sessionId: "scanner",
      revision: 1,
      updatedAt: Date.now(),
      data: {
        format: "GOOD",
        version: 3,
        source: "GGScanner",
        metadata: { uid: "123456789" },
        characters: [
          { key: "Amber", level: 80, ascension: 5, constellation: 0 },
        ],
        weapons: [],
        artifacts: [flower, plume],
      },
    };
    const result: ResultResponse = {
      summary: {
        total: 2,
        success: 1,
        already_correct: 1,
        not_found: 0,
        errors: 0,
        aborted: 0,
      },
      results: [
        { id: "lock:0", status: "success" },
        { id: "unlock:0", status: "already_correct" },
      ],
    };
    const status = { state: "running", jobId: "job", summary: result.summary };
    scannerFetch.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/continuous") return Response.json(snapshot);
      if (path === "/status") return Response.json(status);
      if (path === "/result") return Response.json(result);
      return Response.json({ jobId: "job", total: 2 });
    });
    renderHook(() => useContinuousInventorySync(true, 8765));
    await tick(0);
    const { data } = profile();
    const payload = buildTriageInstructions(
      [data.extraArtifacts[0]],
      [data.characters[0].artifacts.plume!]
    );
    const job = renderHook(() => useArtifactManagerJob());
    await act(() => job.result.current.submit({ type: "manage", payload }));
    const publish = (artifacts: ContinuousSnapshot["data"]["artifacts"]) => {
      snapshot.revision++;
      snapshot.data.artifacts = artifacts;
    };
    const finish = async () => {
      await tick(3000);
      status.state = "completed";
      await tick(1000);
    };
    return { job, status, snapshot, publish, finish, result };
  }

  it("keeps the newer inventory when both lock states match after IDs swap", async () => {
    const { job, publish, finish, result } = await start();
    publish([unlocked, locked]);
    await finish();
    expect(job.result.current.phase).toMatchObject({
      type: "completed",
      result,
      snapshot: null,
    });
    expect(profile().data.extraArtifacts[0]).toMatchObject({
      id: "artifact-1",
      lock: true,
    });
    expect(profile().data.characters[0].artifacts.plume).toMatchObject({
      id: "artifact-0",
      lock: false,
    });
    expect(
      scannerFetch.mock.calls.some(([url]) =>
        String(url).includes("/artifacts?")
      )
    ).toBe(false);
  });

  it("waits for the remaining lock change without replaying the job", async () => {
    const { job, publish, finish } = await start();
    publish([plume, locked]);
    await finish();
    expect(job.result.current.phase.type).toBe("syncing");
    expect(profile().data.characters[0].artifacts.plume?.lock).toBe(true);
    publish([unlocked, locked]);
    await tick(2000);
    expect(job.result.current.phase.type).toBe("completed");
    expect(
      scannerFetch.mock.calls.filter(([url]) =>
        String(url).includes("/result?")
      )
    ).toHaveLength(1);
  });

  it("warns after two more polls if the lock state still disagrees", async () => {
    const { job, publish, finish } = await start();
    publish([plume, locked]);
    await finish();
    const synced = profile();
    await tick(5000);
    expect(job.result.current.phase.type).toBe("syncing");
    await tick(1000);
    expect(job.result.current.phase.type).toBe("stale");
    expect(profile()).toBe(synced);
  });

  it.each(["missing", "duplicate", "new session", "manual import"] as const)(
    "keeps the warning for a %s even when other locks match",
    async (reason) => {
      const { job, snapshot, publish, finish } = await start();
      if (reason === "new session") snapshot.sessionId = "other";
      if (reason === "manual import") {
        useAccountStore.getState().addOrUpdateAccount(profile().id, {
          data: structuredClone(profile().data),
        });
      }
      publish([unlocked, locked]);
      if (reason === "missing") publish([unlocked]);
      if (reason === "duplicate") publish([unlocked, locked, flower]);
      await finish();
      expect(job.result.current.phase.type).toBe("stale");
    }
  );

  it("rejects a replacement job while waiting for confirmation", async () => {
    const { job, status, publish, finish } = await start();
    publish([plume, locked]);
    await finish();
    status.jobId = "other";
    await tick(1000);
    expect(job.result.current.phase.type).toBe("stale");
  });
});

it("applies a partial equip job while an older continuous revision is in flight", async () => {
  const keys = ["Amber", "Barbara", "Collei"];
  const baseline: ContinuousSnapshot = {
    sessionId: "scanner",
    revision: 5,
    updatedAt: Date.now(),
    data: {
      format: "GOOD",
      version: 3,
      source: "GGScanner",
      characters: keys.map((key) => ({
        key,
        level: 80,
        ascension: 5,
        constellation: 0,
      })),
      weapons: [],
      artifacts: [
        ...keys.map((key, index) =>
          toGOODArtifact(
            createArtifactData({ level: 12 + 4 * index }),
            key.toLowerCase()
          )
        ),
        toGOODArtifact(
          createArtifactData({ slotKey: "plume", mainStatKey: "atk" }),
          "barbara"
        ),
      ],
    },
  };
  let deliver!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    deliver = resolve;
  });
  scannerFetch
    .mockResolvedValueOnce(Response.json(baseline))
    .mockReturnValueOnce(pending);

  const sync = renderHook(() => useContinuousInventorySync(true, 8765));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  await act(async () => vi.advanceTimersToNextTimerAsync());
  expect(sync.result.current.isRequesting).toBe(true);
  const account = () => useAccountStore.getState().accounts[0].data;
  const initial = account();
  const [a, b, c] = initial.characters.map((ch) => ch.artifacts.flower!);
  const plume = initial.characters[1].artifacts.plume!;
  await runEquipJob(
    buildEquipInstructions(
      ["amber", "collei", "barbara"],
      {
        amber: { flower: b, plume },
        collei: { flower: a },
        barbara: { flower: c },
      },
      initial
    ),
    {
      summary: {
        total: 4,
        success: 2,
        already_correct: 1,
        not_found: 1,
        errors: 0,
        aborted: 0,
      },
      results: [
        { id: "equip:0", status: "success" },
        { id: "equip:1", status: "not_found" },
        { id: "equip:2", status: "success" },
        { id: "equip:3", status: "already_correct" },
      ],
    }
  );
  expect(account().characters.map((ch) => ch.artifacts)).toEqual([
    { flower: b },
    { flower: c, plume },
    { flower: a },
  ]);
  expect(account().extraArtifacts).toEqual([]);

  const afterEquip = account();
  await act(async () => deliver(Response.json({ ...baseline, revision: 4 })));
  expect(sync.result.current.isRequesting).toBe(false);
  expect(account()).toBe(afterEquip);

  // Polls usually repeat the last revision until the next inventory event.
  scannerFetch.mockResolvedValueOnce(Response.json(baseline));
  await act(async () => vi.advanceTimersToNextTimerAsync());
  expect(account()).toBe(afterEquip);

  scannerFetch.mockResolvedValueOnce(
    Response.json({
      ...baseline,
      revision: 6,
      data: { ...baseline.data, artifacts: [] },
    })
  );
  await act(async () => vi.advanceTimersToNextTimerAsync());
  expect(account().characters.map((ch) => ch.artifacts)).toEqual([{}, {}, {}]);
});

it("never retries a failed local application as a scanner read", async () => {
  const { job, submit } = startProfileJob("manage");
  await act(submit);
  const before = useAccountStore.getState().accounts;
  const apply = vi
    .spyOn(useAccountStore.getState(), "addOrUpdateAccount")
    .mockImplementation(() => {
      throw new Error("local failure");
    });
  try {
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(apply).toHaveBeenCalledTimes(1);
  } finally {
    apply.mockRestore();
  }
  expect(job.result.current.phase.type).toBe("stale");
  expect(useAccountStore.getState().accounts).toBe(before);
});

it("rejects an explicitly mismatched result before touching the account", async () => {
  const { job, submit } = startProfileJob("manage");
  await act(submit);
  const before = useAccountStore.getState().accounts;
  scannerFetch
    .mockReset()
    .mockResolvedValueOnce(Response.json({ state: "completed", jobId: "job" }))
    .mockResolvedValueOnce(
      Response.json({ jobId: "other", results: [], summary: {} })
    );
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(job.result.current.phase.type).toBe("stale");
  expect(useAccountStore.getState().accounts).toBe(before);
});
