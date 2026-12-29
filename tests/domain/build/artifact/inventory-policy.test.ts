import { expect, it } from "vitest";
import {
  getAllArtifacts,
  getRollCount,
} from "@/domain/build/artifact/inventory";
import { getSubstatAvgRoll } from "@/domain/build/artifact/scoring/utils";
import type { AccountData, ArtifactData } from "@/domain/models";

it.each([4, 5] as const)(
  "uses the correct rarity for %i-star display rolls",
  (rarity) => {
    expect(
      getRollCount("cr", getSubstatAvgRoll("cr", rarity) * 2, rarity)
    ).toBeCloseTo(2);
    expect(getRollCount("cr", 0, rarity)).toBe(0);
    expect(getRollCount("cr", 3, 3)).toBe(getRollCount("cr", 3, 5));
  }
);
it("keeps equal physical copies and orders equipped gear before inventory", () => {
  const a: ArtifactData = {
    id: "first",
    slotKey: "flower",
    substats: {},
    level: 0,
    mainStatKey: "hp",
    setKey: "gladiators_finale",
    rarity: 5,
    lock: false,
  };
  const b = { ...a, id: "second" };
  const data: AccountData = {
    characters: [
      {
        key: "amber",
        level: 80,
        constellation: 0,
        talent: { auto: 1, skill: 1, burst: 1 },
        artifacts: { flower: a },
      },
    ],
    extraArtifacts: [b],
    extraWeapons: [],
  };
  expect(getAllArtifacts(data)).toEqual([a, b]);
});
