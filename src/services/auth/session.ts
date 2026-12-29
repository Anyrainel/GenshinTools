import { BackupApiClient } from "@/providers/backup/apiClient";
import { endSession, exchangeSession } from "../../../contracts/siteSession";

export type CloudBackupAuth = {
  getIdToken: () => Promise<string | null | undefined>;
};

export type AppSessionResponse = {
  user: AppSessionUser;
  expiresAt: number;
};

export type AppSessionUser = {
  id: string;
  displayName?: string;
  email?: string;
  authMode: "logto";
  entitlements: string[];
};

export class AppSessionError extends Error {
  readonly status: number;
  readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "AppSessionError";
    this.status = status;
    this.payload = payload;
  }
}

export function createCloudBackupApiClient(
  expectedUser: string | null
): BackupApiClient {
  return new BackupApiClient({
    credentials: "same-origin",
    getHeaders: () => {
      if (!expectedUser)
        throw new AppSessionError("Missing backup account", 401, null);
      return { "X-Expected-User": expectedUser };
    },
  });
}

export async function createAppSession(
  auth: CloudBackupAuth,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<AppSessionResponse> {
  const token = await auth.getIdToken();
  if (!token) {
    throw new AppSessionError("Logto ID token is not available", 401, {
      error: "unauthenticated",
    });
  }

  const response = await exchangeSession(token, fetchImpl);
  if (!response.ok) {
    const payload = await readSessionErrorPayload(response);
    throw new AppSessionError(
      `create app session failed with HTTP ${response.status}`,
      response.status,
      payload
    );
  }
  return response.json() as Promise<AppSessionResponse>;
}

export async function getAppSessionUser(
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<AppSessionUser> {
  const response = await fetchImpl("/api/auth/me", {
    method: "GET",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) {
    const payload = await readSessionErrorPayload(response);
    throw new AppSessionError(
      `get app session failed with HTTP ${response.status}`,
      response.status,
      payload
    );
  }
  return response.json() as Promise<AppSessionUser>;
}

export async function clearAppSession(
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<void> {
  await endSession(fetchImpl);
}

async function readSessionErrorPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  try {
    return await response.text();
  } catch {
    return null;
  }
}
