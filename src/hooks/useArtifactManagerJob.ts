import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountState } from "@/domain/game-account/types";
import {
  ArtifactManagerError,
  fetchArtifacts,
  getResult,
  pollStatus,
  submitEquipJob,
  submitJob,
} from "@/providers/scanner/companion/client";
import type {
  EquipPayload,
  ManagePayload,
  ResultResponse,
  SubmitResponse,
} from "@/providers/scanner/companion/types";
import type { IGOODArtifact } from "@/providers/scanner/formats/goodConversion";
import {
  applyEquipResults,
  applyJobResults,
  rememberManagerUpdate,
  verifySyncedLocks,
} from "@/services/scanner/storeSync";
import { getActiveAccount, useAccountStore } from "@/stores/useAccountStore";
import { retryScannerRead, sameJob } from "../../contracts/scannerJob";

export type JobPhase =
  | { type: "idle" }
  | { type: "submitting" }
  | { type: "submitted"; jobId: string }
  | { type: "running"; jobId: string; completed: number; total: number }
  | { type: "syncing" }
  | {
      type: "completed";
      result: ResultResponse;
      input: JobInput;
      snapshot: { target: AccountState; artifacts: IGOODArtifact[] } | null;
    }
  | { type: "stale" }
  | { type: "disconnected" }
  | { type: "error"; message: string };

export type JobInput =
  | { type: "manage"; payload: ManagePayload }
  | { type: "equip"; payload: EquipPayload };

const POLL_INTERVAL = 1000;
// Allow two more continuous inventory polls (three seconds each).
const SYNC_WAIT_MS = 6000;

async function syncJobResult(
  account: AccountState | null,
  input: JobInput,
  result: ResultResponse,
  jobId: string,
  port: number
): Promise<JobPhase> {
  const completed = {
    type: "completed" as const,
    result,
    input,
    snapshot: null,
  };
  if (!account) return completed;

  // Artifact IDs are local to one inventory and may be reused on import.
  const store = useAccountStore.getState();
  const current = store.accounts[account.id];
  if (current !== account) {
    if (!current || input.type !== "manage") return { type: "stale" };
    const verification = verifySyncedLocks(
      account,
      current,
      port,
      input.payload,
      result
    );
    if (verification === "verified") return completed;
    return { type: verification === "pending" ? "syncing" : "stale" };
  }
  const data =
    input.type === "manage"
      ? applyJobResults(account.data, input.payload, result.results)
      : applyEquipResults(account.data, input.payload, result.results);
  if (data !== account.data) {
    store.addOrUpdateAccount(account.id, { data });
    rememberManagerUpdate(
      account,
      useAccountStore.getState().accounts[account.id]
    );
  }

  // Full replacement still needs confirmation in the original profile.
  const target = getActiveAccount(useAccountStore.getState());
  if (
    input.type !== "manage" ||
    result.summary.success + result.summary.already_correct === 0 ||
    result.summary.aborted !== 0 ||
    target?.id !== account.id
  )
    return completed;
  try {
    const artifacts = await fetchArtifacts(port, jobId);
    if (
      artifacts?.length &&
      getActiveAccount(useAccountStore.getState()) === target
    )
      return { ...completed, snapshot: { target, artifacts } };
  } catch (error) {
    console.warn("[manager] Snapshot fetch failed:", error);
  }
  return completed;
}

export function useArtifactManagerJob(port = 8765) {
  const [phase, setPhase] = useState<JobPhase>({ type: "idle" });
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPolling = useCallback(
    (jobId: string, input: JobInput, account: AccountState | null) => {
      stopPolling();
      let polling = false;
      let failures = 0;
      let pending: { result: ResultResponse; deadline: number } | undefined;
      const timer = setInterval(async () => {
        if (polling || !mountedRef.current) return;
        polling = true;
        let applying = false;
        try {
          const status = await pollStatus(port);
          if (!mountedRef.current || pollTimerRef.current !== timer) return;
          if (
            status.state === "idle" ||
            !sameJob(jobId, status.jobId) ||
            (pending && status.state !== "completed")
          ) {
            stopPolling();
            setPhase({ type: "stale" });
            return;
          }
          if (status.state === "running") {
            failures = 0;
            setPhase({
              type: "running",
              jobId,
              completed: status.progress?.completed ?? 0,
              total: status.progress?.total ?? 0,
            });
            return;
          }

          const result = pending?.result ?? (await getResult(jobId, port));
          if (!mountedRef.current || pollTimerRef.current !== timer) return;
          failures = 0;
          // Legacy GI responses are bound by the /result?jobId request. If
          // the companion also returns an ID, require both to agree.
          if (
            "jobId" in result &&
            (typeof result.jobId !== "string" || !sameJob(jobId, result.jobId))
          ) {
            stopPolling();
            setPhase({ type: "stale" });
            return;
          }
          applying = true;
          const next = await syncJobResult(account, input, result, jobId, port);
          if (!mountedRef.current || pollTimerRef.current !== timer) return;
          if (next.type === "syncing") {
            pending ??= { result, deadline: Date.now() + SYNC_WAIT_MS };
            if (Date.now() < pending.deadline) {
              setPhase(next);
              return;
            }
          }
          stopPolling();
          setPhase(next.type === "syncing" ? { type: "stale" } : next);
        } catch (error) {
          if (!mountedRef.current) return;
          // Another job can replace the result between /status and /result.
          // Retry transient polling errors, but never replay a local write.
          if (pollTimerRef.current === timer) {
            if (
              !applying &&
              !(error instanceof ArtifactManagerError && error.status === 404)
            ) {
              if (retryScannerRead(++failures)) return;
              stopPolling();
              setPhase({ type: "disconnected" });
              return;
            }
            stopPolling();
          } else if (pollTimerRef.current !== null) return;
          setPhase({ type: "stale" });
        } finally {
          polling = false;
        }
      }, POLL_INTERVAL);
      pollTimerRef.current = timer;
    },
    [stopPolling, port]
  );

  const submit = useCallback(
    async (input: JobInput) => {
      const account = getActiveAccount(useAccountStore.getState());
      setPhase({ type: "submitting" });

      try {
        let response: SubmitResponse;
        if (input.type === "manage") {
          const total =
            input.payload.request.lock.length +
            input.payload.request.unlock.length;
          if (total === 0) {
            setPhase({ type: "idle" });
            return;
          }
          response = await submitJob(input.payload.request, port);
        } else {
          if (input.payload.request.equip.length === 0) {
            setPhase({ type: "idle" });
            return;
          }
          response = await submitEquipJob(input.payload.request, port);
        }
        if (!mountedRef.current) return;
        setPhase({ type: "submitted", jobId: response.jobId });
        startPolling(response.jobId, input, account);
      } catch (e) {
        if (!mountedRef.current) return;
        const message =
          e instanceof ArtifactManagerError
            ? e.status === 409
              ? "Another job is already running"
              : e.status === 503
                ? "Artifact manager is paused"
                : `Server error: ${e.body}`
            : "Could not connect to artifact manager";
        setPhase({ type: "error", message });
      }
    },
    [startPolling, port]
  );

  const reset = useCallback(() => {
    stopPolling();
    setPhase({ type: "idle" });
  }, [stopPolling]);

  return { phase, submit, reset };
}
