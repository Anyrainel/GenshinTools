import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useArtifactManagerJob } from "@/hooks/useArtifactManagerJob";
import { useContinuousInventorySync } from "@/hooks/useContinuousInventorySync";
import type { ContinuousSnapshot } from "@/providers/scanner/companion/client";
import {
  buildEquipInstructions,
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

async function runEquipJob(payload: EquipPayload, result: ResultResponse) {
  const jobId = "job";
  const { summary } = result;
  scannerFetch
    .mockResolvedValueOnce(Response.json({ jobId, total: summary.total }))
    .mockResolvedValueOnce(
      Response.json({ state: "completed", jobId, summary })
    )
    .mockResolvedValueOnce(Response.json(result));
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
