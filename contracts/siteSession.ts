/** Version 1 of the browser-to-site session handshake. Never send a
 * Logto token to an application endpoint other than session creation. */
export const sessionRequest = {
  credentials: "same-origin",
  cache: "no-store",
  redirect: "error",
} as const;
export function exchangeSession(
  token: string,
  send: typeof fetch = globalThis.fetch.bind(globalThis)
) {
  if (!token) throw new Error("Missing website identity");
  return send("/api/auth/session", {
    ...sessionRequest,
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}
export function endSession(
  send: typeof fetch = globalThis.fetch.bind(globalThis)
) {
  return send("/api/auth/logout", { ...sessionRequest, method: "POST" });
}
