import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { retryScannerRead, sameJob } from "../../contracts/scannerJob";
import { endSession, exchangeSession } from "../../contracts/siteSession";

// Updated by GenshinTools/scripts/sync-site-contracts.mjs.
const digest =
  "0f30ef94c66df7ae910a16c8b8477939b2a1a8650fb388d22f8d74f838a23079";
it("ships reviewed application contracts without a sibling checkout", () => {
  const hash = createHash("sha256");
  for (const name of ["feedback.ts", "siteSession.ts", "scannerJob.ts"])
    hash.update(
      readFileSync(`contracts/${name}`, "utf8").replaceAll("\r\n", "\n")
    );
  expect(hash.digest("hex")).toBe(digest);
});
it("rejects absent and replaced jobs and bounds retries", () => {
  expect(sameJob(null, null)).toBe(false);
  expect(sameJob("one", "two")).toBe(false);
  expect(sameJob("one", "one")).toBe(true);
  expect([1, 2, 3].map(retryScannerRead)).toEqual([true, true, false]);
});
it("uses bearer only for the same-origin handshake", async () => {
  const send = vi.fn(async () => Response.json({}));
  await exchangeSession("fixture", send);
  await endSession(send);
  const base = {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  };
  expect(send.mock.calls).toEqual([
    [
      "/api/auth/session",
      { ...base, headers: { Authorization: "Bearer fixture" } },
    ],
    ["/api/auth/logout", base],
  ]);
});
