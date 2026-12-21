import type {
  GOODData,
  IGOODArtifact,
  IGOODCharacter,
  IGOODWeapon,
} from "@/providers/scanner/formats/goodConversion";
import { readGOODIdentity } from "../formats/goodIdentity";
import type {
  EquipRequest,
  HealthResponse,
  ManageRequest,
  ResultResponse,
  ScanRequest,
  ScanSubmitResponse,
  StatusResponse,
  SubmitResponse,
} from "./types";

const DEFAULT_PORT = 8765;
const TIMEOUT_MS = 5000;
const LONG_POLL_WAIT_SECONDS = 50;
// The scanner holds the request for up to `wait` seconds;
// the slack covers that hold plus transferring the snapshot.
const LONG_POLL_TIMEOUT_MS = (LONG_POLL_WAIT_SECONDS + 15) * 1000;
// Distinguishes `204 No Content` from a `200` whose JSON body is `null`.
const NO_CONTENT = Symbol("no content");

export interface ContinuousSnapshot {
  sessionId: string;
  revision: number;
  updatedAt: number;
  data: GOODData;
}

/** The last fully processed snapshot, sent so that the scanner can wait for a newer one. */
export interface ContinuousCursor {
  sessionId: string;
  revision: number;
}

/**
 * Resolves to `null` when a long-polling scanner answers `204`,
 * meaning nothing changed since `since` while it waited.
 */
export async function fetchContinuous(
  port = DEFAULT_PORT,
  signal?: AbortSignal,
  since?: ContinuousCursor
): Promise<ContinuousSnapshot | null> {
  const url = since
    ? `${baseUrl(port)}/continuous?${new URLSearchParams({
        session: since.sessionId,
        since: String(since.revision),
        wait: String(LONG_POLL_WAIT_SECONDS),
      })}`
    : `${baseUrl(port)}/continuous`;
  const snapshot = await fetchWithTimeout(
    url,
    { cache: "no-store", signal },
    since ? LONG_POLL_TIMEOUT_MS : TIMEOUT_MS,
    (res): Promise<ContinuousSnapshot | typeof NO_CONTENT> =>
      res.status === 204 ? Promise.resolve(NO_CONTENT) : res.json()
  );
  if (snapshot === NO_CONTENT) return null;
  if (
    !snapshot ||
    typeof snapshot.sessionId !== "string" ||
    !snapshot.sessionId ||
    !Number.isSafeInteger(snapshot.revision) ||
    snapshot.revision < 0 ||
    !Number.isFinite(snapshot.updatedAt) ||
    snapshot.data?.format !== "GOOD" ||
    snapshot.data.version !== 3 ||
    ![
      snapshot.data.characters,
      snapshot.data.weapons,
      snapshot.data.artifacts,
    ].some(Array.isArray) ||
    [
      snapshot.data.characters,
      snapshot.data.weapons,
      snapshot.data.artifacts,
    ].some((section) => section !== undefined && !Array.isArray(section))
  ) {
    throw new Error("Invalid continuous inventory response");
  }
  try {
    readGOODIdentity(snapshot.data);
  } catch {
    throw new Error("Invalid continuous inventory response");
  }
  return snapshot;
}

function baseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  return fetchWithTimeout(url, init, TIMEOUT_MS, (res) => res.json());
}

/** The timeout also covers reading the body through `read`. */
async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number,
  read: (res: Response) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ArtifactManagerError(res.status, body);
    }
    return await read(res);
  } finally {
    clearTimeout(timer);
  }
}

export class ArtifactManagerError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string
  ) {
    super(`Artifact Manager HTTP ${status}: ${body}`);
    this.name = "ArtifactManagerError";
  }
}

export function checkHealth(port = DEFAULT_PORT): Promise<HealthResponse> {
  return fetchJson<HealthResponse>(`${baseUrl(port)}/health`);
}

export function submitJob(
  request: ManageRequest,
  port = DEFAULT_PORT
): Promise<SubmitResponse> {
  return fetchJson<SubmitResponse>(`${baseUrl(port)}/manage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function submitEquipJob(
  request: EquipRequest,
  port = DEFAULT_PORT
): Promise<SubmitResponse> {
  return fetchJson<SubmitResponse>(`${baseUrl(port)}/equip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function pollStatus(port = DEFAULT_PORT): Promise<StatusResponse> {
  return fetchJson<StatusResponse>(`${baseUrl(port)}/status`);
}

export function getResult(
  jobId: string,
  port = DEFAULT_PORT
): Promise<ResultResponse> {
  return fetchJson<ResultResponse>(
    `${baseUrl(port)}/result?jobId=${encodeURIComponent(jobId)}`
  );
}

export function fetchArtifacts(
  port = DEFAULT_PORT,
  jobId?: string
): Promise<IGOODArtifact[] | null> {
  const url = jobId
    ? `${baseUrl(port)}/artifacts?jobId=${encodeURIComponent(jobId)}`
    : `${baseUrl(port)}/artifacts`;
  return fetchJson<IGOODArtifact[]>(url).catch((e) => {
    // 404 = no scan data for that jobId, 503 = category didn't complete
    if (
      e instanceof ArtifactManagerError &&
      (e.status === 404 || e.status === 503)
    )
      return null;
    throw e;
  });
}

export function submitScanJob(
  request: ScanRequest,
  port = DEFAULT_PORT
): Promise<ScanSubmitResponse> {
  return fetchJson<ScanSubmitResponse>(`${baseUrl(port)}/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export function fetchCharacters(
  jobId: string,
  port = DEFAULT_PORT
): Promise<IGOODCharacter[] | null> {
  return fetchJson<IGOODCharacter[]>(
    `${baseUrl(port)}/characters?jobId=${encodeURIComponent(jobId)}`
  ).catch((e) => {
    // 404 = no data for this jobId, 503 = category didn't complete
    if (
      e instanceof ArtifactManagerError &&
      (e.status === 404 || e.status === 503)
    )
      return null;
    throw e;
  });
}

export function fetchWeapons(
  jobId: string,
  port = DEFAULT_PORT
): Promise<IGOODWeapon[] | null> {
  return fetchJson<IGOODWeapon[]>(
    `${baseUrl(port)}/weapons?jobId=${encodeURIComponent(jobId)}`
  ).catch((e) => {
    // 404 = no data for this jobId, 503 = category didn't complete
    if (
      e instanceof ArtifactManagerError &&
      (e.status === 404 || e.status === 503)
    )
      return null;
    throw e;
  });
}
