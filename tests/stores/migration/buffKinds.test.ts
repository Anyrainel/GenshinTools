import { describe, expect, it } from "vitest";
import {
  CrossScalingBuff,
  DynamicCapScalingBuff,
  getBuffInstanceKey,
  ScalingBuff,
  StatBuff,
  TeamAggregationBuff,
} from "@/domain/combat/damage/core/statBuff";
import type { BuffSource, BuffTarget } from "@/domain/combat/damage/types";
import { migrateBuffKinds } from "@/stores/migration/buffKinds";

const source: BuffSource = {
  type: "character",
  id: "danica",
  origin: "C2",
  triggers: ["E"],
};
const target: BuffTarget = {
  receiver: "teamOnField",
  filter: { reactions: ["stellarConduct"] },
};
const activation = { 0: 0, 1: 0.5 };

function withKind(key: string, alias: string): string {
  const fields = key.split("\u0002");
  fields[3] = alias;
  return fields.join("\u0002");
}

describe("persisted buff kinds", () => {
  it.each([
    [
      "StatBuff",
      "e",
      new StatBuff({ ...source, stackGroup: "pool" }, target, [
        { key: "atk%", value: 0.1 },
        { key: "em", value: 60 },
      ]),
    ],
    [
      "ScalingBuff",
      "R",
      new ScalingBuff(source, target, [], "atk", "baseDmg", 3.5),
    ],
    [
      "ScalingBuff",
      "z",
      new ScalingBuff(source, target, [], "hp", "atk%", 1e-7, 0.5, 30000),
    ],
    [
      "DynamicCapScalingBuff",
      "br",
      new DynamicCapScalingBuff(
        source,
        target,
        [],
        "hp",
        "atk",
        0.06,
        "baseAtk",
        4
      ),
    ],
    [
      "TeamAggregationBuff",
      "xr",
      new TeamAggregationBuff(source, target, [], "em", "em", 0.25, 250, "max"),
    ],
    [
      "TeamAggregationBuff",
      "xr",
      new TeamAggregationBuff(
        source,
        target,
        [],
        "em",
        "em",
        0.1,
        undefined,
        "sum"
      ),
    ],
    [
      "CrossScalingBuff",
      "Sr",
      new CrossScalingBuff(
        source,
        target,
        [],
        "em",
        0.002,
        4,
        "atk",
        "baseDmg"
      ),
    ],
    [
      "CrossScalingBuff",
      "Sr",
      new CrossScalingBuff(
        source,
        target,
        [],
        "em",
        0.002,
        undefined,
        "atk",
        "baseDmg"
      ),
    ],
  ] as const)("keeps %s stable when minified to %s", (kind, alias, buff) => {
    // Simulate a production build without mutating the shared class.
    Object.defineProperty(buff, "constructor", { value: { name: alias } });
    const current = getBuffInstanceKey(buff, "danica");
    expect(current.split("\u0002")[3]).toBe(kind);
    const expected = { [current]: activation };
    // Older releases may have used the same alias for different classes.
    for (const name of [alias, "q"]) {
      const legacy = withKind(current, name);
      const original = { [legacy]: activation };
      expect(migrateBuffKinds(original)).toEqual(expected);
      expect(original).toEqual({ [legacy]: activation });
    }
    expect(migrateBuffKinds(expected)).toEqual(expected);
  });

  it("preserves an authored canonical entry in either insertion order", () => {
    const key = getBuffInstanceKey(new StatBuff(source, target, []));
    const legacy = { [withKind(key, "e")]: { 0: 1 } };
    const current = { [key]: activation };
    expect(migrateBuffKinds(legacy)).toEqual({ [key]: { 0: 1 } });
    expect(migrateBuffKinds({ ...legacy, ...current })).toEqual(current);
    expect(migrateBuffKinds({ ...current, ...legacy })).toEqual(current);
  });

  it("leaves opaque, malformed and unknown named identities untouched", () => {
    const key = getBuffInstanceKey(new StatBuff(source, target, []), "danica");
    const alias = withKind(key, "e");
    const original = {
      opaque: activation,
      [withKind(key, "FutureBuff")]: activation,
      [alias.replace("character", "unknown")]: activation,
      [alias.replace("teamOnField", "invalid")]: activation,
      [alias.replace("\u0003", "")]: activation,
      [alias.replace("\u0002\u0002", "\u0002invalid\u0002")]: activation,
      [`${alias}unknown`]: activation,
      [alias + ["atk", "baseDmg", "?", "", ""].join("\u0000")]: activation,
      [alias + ["em", "em", "1", "", "avg"].join("\u0000")]: activation,
    };
    expect(migrateBuffKinds(original)).toEqual(original);
  });
});
