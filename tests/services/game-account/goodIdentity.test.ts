import { describe, expect, it } from "vitest";
import type { GOODData } from "@/providers/scanner/formats/goodConversion";
import { readGOODIdentity } from "@/providers/scanner/formats/goodIdentity";
import { resolveIdentifiedImportTarget } from "@/services/game-account/importRouting";

const good: GOODData = { format: "GOOD", version: 3, source: "GGScanner" };
const profile = (id: number, name = `Account ${id}`) => ({
  id,
  name,
  data: { characters: [], extraArtifacts: [], extraWeapons: [] },
  lastUpdate: 0,
});

describe("GOOD account identity", () => {
  it.each(["默认账号", "Default Account", " <默认账号> ", "Account 0"])(
    "never uses %s as a UID label",
    (name) => {
      const uid = "800000001";
      const accounts = { 800000001: profile(Number(uid), name) };
      expect(resolveIdentifiedImportTarget(accounts, { uid }).name).toBe(uid);
      expect(
        resolveIdentifiedImportTarget({ 0: profile(0, name) }, { uid }).name
      ).toBe(uid);
      expect(
        resolveIdentifiedImportTarget({}, { uid, nickname: name }).name
      ).toBe(uid);
      expect(
        resolveIdentifiedImportTarget(accounts, { uid, nickname: "Alice" }).name
      ).toBe("Alice");
    }
  );
  it("supports legacy exports without inventing an identity", () => {
    expect(readGOODIdentity(good)).toBeNull();
    expect(readGOODIdentity({ ...good, metadata: {} })).toBeNull();
  });
  it("reads and normalizes optional account identity", () => {
    expect(
      readGOODIdentity({
        ...good,
        metadata: { uid: " 800000001 ", nickname: " Player " },
      })
    ).toEqual({ uid: "800000001", nickname: "Player" });
  });
  it.each(["", "0", "000000000", "not-a-uid", "80000000", "80000000000"])(
    "rejects invalid supplied UID %s instead of silently selecting fallback",
    (uid) => {
      expect(() => readGOODIdentity({ ...good, metadata: { uid } })).toThrow();
    }
  );
  it("prefers a matching UID to an unbound Default and protects custom names", () => {
    const identity = { uid: "800000001", nickname: "Player" };
    const other = { 800000002: profile(800000002) };
    const unbound = { 0: profile(0, "My account") };
    expect(
      resolveIdentifiedImportTarget(
        { ...unbound, 800000001: profile(800000001) },
        identity
      )
    ).toEqual({ accountId: 800000001, name: "Player" });
    expect(
      resolveIdentifiedImportTarget({ ...unbound, ...other }, identity)
    ).toEqual({ accountId: 0, promoteToId: 800000001, name: "My account" });
    expect(resolveIdentifiedImportTarget(other, identity)).toEqual({
      accountId: 800000001,
      name: "Player",
    });
  });
});
