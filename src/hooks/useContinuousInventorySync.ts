import { useEffect, useState } from "react";
import { DEFAULT_ACCOUNT_PROFILE_ID } from "@/domain/game-account/accountProfile";
import type { AccountData } from "@/domain/models";
import {
  ArtifactManagerError,
  type ContinuousCursor,
  type ContinuousSnapshot,
  fetchContinuous,
} from "@/providers/scanner/companion/client";
import { readGOODIdentity } from "@/providers/scanner/formats/goodIdentity";
import { prepareContinuousImport } from "@/services/game-account/continuousImport";
import { resolveIdentifiedImportTarget } from "@/services/game-account/importRouting";
import { applyAccountImport } from "@/stores/applyAccountImport";
import { useAccountStore } from "@/stores/useAccountStore";

export type ContinuousStatus =
  | "off"
  | "connecting"
  | "waiting"
  | "synced"
  | "disabled"
  | "unsupported"
  | "failed"
  | "disconnected"
  | "invalid";

interface ContinuousState {
  status: ContinuousStatus;
  isRequesting: boolean;
  requestStartedAt?: number;
  lastSyncedAt?: number;
  details?: string;
  updatedAt?: number;
  warnings?: number;
  targetProfileId?: number;
  routing?: "uid" | "default";
}

const POLL_INTERVAL_MS = 3000;

function isNewerThan(snapshot: ContinuousSnapshot, cursor: ContinuousCursor) {
  return (
    snapshot.sessionId !== cursor.sessionId ||
    snapshot.revision > cursor.revision
  );
}

/**
 * Identified captures update their UID profile; anonymous captures only update Default.
 *
 * Once a snapshot has been processed, requests ask the scanner to hold them
 * until a newer snapshot exists (long polling). After the scanner has proven
 * that it waits by answering `204`, the next request follows at once, without
 * ending `isRequesting`, until an error or an answer that is not newer than the
 * cursor withdraws that proof. Otherwise the hook polls every three seconds,
 * which keeps scanners without the extension at their previous load.
 */
export function useContinuousInventorySync(enabled: boolean, port: number) {
  const [state, setState] = useState<ContinuousState>({
    status: "off",
    isRequesting: false,
  });
  useEffect(() => {
    if (!enabled) {
      setState({ status: "off", isRequesting: false });
      return;
    }
    let disposed = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let latestRevision: { sessionId: string; revision: number } | null = null;
    // Only ever names a fully processed snapshot, so a failed import is received again.
    let cursor: ContinuousCursor | null = null;
    let longPolling = false;
    let imported: {
      profileId: number;
      content: string;
      data: AccountData | undefined;
    } | null = null;
    setState({ status: "connecting", isRequesting: false });
    const poll = async () => {
      setState((previous) => ({
        ...previous,
        isRequesting: true,
        requestStartedAt: Date.now(),
      }));
      const sent = cursor;
      let delay = POLL_INTERVAL_MS;
      try {
        // Without a cursor, call with two arguments as before the extension.
        const snapshot = sent
          ? await fetchContinuous(port, controller.signal, sent)
          : await fetchContinuous(port, controller.signal);
        if (disposed) return;
        // An answer that is not newer than the cursor shows the scanner did not wait.
        if (snapshot !== null && sent && !isNewerThan(snapshot, sent))
          longPolling = false;
        if (snapshot === null) {
          longPolling = true;
          delay = 0;
          setState((previous) => ({
            ...previous,
            status: "synced",
            details: undefined,
          }));
          return;
        }
        const receivedAt = Date.now();
        if (
          latestRevision?.sessionId === snapshot.sessionId &&
          snapshot.revision < latestRevision.revision
        )
          return;
        latestRevision = {
          sessionId: snapshot.sessionId,
          revision: snapshot.revision,
        };
        const identity = readGOODIdentity(snapshot.data);
        const accounts = useAccountStore.getState().accounts;
        const target = identity
          ? resolveIdentifiedImportTarget(accounts, identity)
          : {
              accountId: DEFAULT_ACCOUNT_PROFILE_ID,
              name:
                accounts[DEFAULT_ACCOUNT_PROFILE_ID]?.name ?? "Default Account",
            };
        const profileId = target.promoteToId ?? target.accountId;
        const account = accounts[target.accountId];
        const content = JSON.stringify(snapshot.data);
        if (
          imported?.profileId !== profileId ||
          imported.content !== content ||
          imported.data !== account?.data
        ) {
          const existing = account?.data ?? {
            characters: [],
            extraWeapons: [],
            extraArtifacts: [],
          };
          const result = prepareContinuousImport(snapshot.data, existing);
          applyAccountImport({
            ...target,
            data: result.data,
            artifactIdMap: result.artifactIdMap,
            earnedAchievementIds: result.earnedAchievementIds,
          });
          imported = {
            profileId,
            content,
            data: useAccountStore.getState().accounts[profileId]?.data,
          };
          setState((previous) => ({
            ...previous,
            status: "synced",
            details: undefined,
            lastSyncedAt: receivedAt,
            updatedAt: snapshot.updatedAt,
            warnings: result.warnings.length,
            targetProfileId: profileId,
            routing: identity ? "uid" : "default",
          }));
        } else
          setState((previous) => ({
            ...previous,
            status: "synced",
            details: undefined,
            lastSyncedAt: receivedAt,
            updatedAt: snapshot.updatedAt,
            targetProfileId: profileId,
            routing: identity ? "uid" : "default",
          }));
        cursor = { sessionId: snapshot.sessionId, revision: snapshot.revision };
        if (longPolling && sent && isNewerThan(snapshot, sent)) delay = 0;
      } catch (error) {
        if (disposed) return;
        // The scanner may have been replaced on the same port; it must prove again that it waits.
        longPolling = false;
        let status: ContinuousStatus = "disconnected";
        let details: string | undefined;
        if (error instanceof ArtifactManagerError) {
          let body: { error?: string; details?: string } = {};
          try {
            const parsed = JSON.parse(error.body);
            if (parsed && typeof parsed === "object") body = parsed;
          } catch {
            /* Older scanners may return plain text. */
          }
          status =
            error.status === 409 && body.error === "continuous_capture_disabled"
              ? "disabled"
              : error.status === 503 &&
                  body.error === "continuous_capture_no_data"
                ? "waiting"
                : error.status === 503 &&
                    body.error === "continuous_capture_failed"
                  ? "failed"
                  : [404, 405, 501].includes(error.status)
                    ? "unsupported"
                    : "failed";
          details =
            typeof body.details === "string"
              ? body.details
              : typeof body.error === "string"
                ? body.error
                : error.body;
        } else if (
          error instanceof Error &&
          !(error instanceof TypeError) &&
          error.name !== "AbortError"
        ) {
          status = "invalid";
          details = error.message;
        }
        setState((previous) => ({ ...previous, status, details }));
      } finally {
        if (!disposed) {
          // An immediate re-request continues the open request without a visible gap.
          if (delay > 0)
            setState((previous) => ({ ...previous, isRequesting: false }));
          timer = setTimeout(poll, delay);
        }
      }
    };
    void poll();
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, port]);
  return state;
}
