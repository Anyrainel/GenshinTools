import "@/providers/reference/statLoaders";
import "@/domain/combat/damage/index";
import { beforeAll, describe, expect, it } from "vitest";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import { StatSheet } from "@/domain/combat/damage/core/statSheet";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";

beforeAll(async () => {
  await Promise.all([
    characterStatsResource.preload(),
    weaponStatsResource.preload(),
  ]);
});

function slot(charId: string, weaponId = "favonius_lance", refinement = 1) {
  return {
    charId,
    charLevel: 90,
    constellation: 0,
    weaponId,
    refinement,
    artifactSet: null,
  };
}

describe("Goldbound Pact", () => {
  it.each([
    ["zhongli", 1, 0.16, 0.0105],
    ["yun_jin", 5, 0.32, 0.0225],
    ["thoma", 1, 0.16, 0.007],
    ["candace", 1, 0.16, 0.007],
    ["ineffa", 5, 0.32, 0.015],
    ["xiangling", 3, 0.24, 0],
  ] as const)(
    "uses the wielder's own shield, region and HP for %s R%i",
    (id, refinement, hp, perThousand) => {
      const slots = [
        slot("rosaria"),
        slot(id === "zhongli" ? "thoma" : "zhongli"),
      ];
      const team = new TeamBuild([
        slot(id, "goldbound_pact", refinement),
        ...slots,
      ]);
      const control = new TeamBuild([slot(id), ...slots]);
      const before = control.getTeamStats({}, "rosaria");
      const after = team.getTeamStats({}, "rosaria");
      const maxHp = after[id].get("hp", null);
      expect(maxHp).toBeCloseTo(
        before[id].get("hp", null) + hp * before[id].get("baseHp", null)
      );
      const bonus = (maxHp / 1000) * perThousand;
      for (const target of [id, "rosaria"]) {
        expect(
          after[target].get("dmg%", null) - before[target].get("dmg%", null)
        ).toBeCloseTo(bonus);
      }
      const active = team.getTeamStats({}, id);
      expect(active.rosaria.get("dmg%", null)).toBeCloseTo(
        before.rosaria.get("dmg%", null)
      );
      expect(
        active[id].get("dmg%", null) - before[id].get("dmg%", null)
      ).toBeCloseTo(bonus);
    }
  );

  it.each([
    [1, 0.42],
    [2, 0.54],
    [3, 0.66],
    [4, 0.78],
    [5, 0.9],
  ])(
    "caps the bonus on an active teammate's plunge at R%i",
    (refinement, cap) => {
      const artifacts = {
        zhongli: new StatSheet([{ key: "hp", value: 45000 }]),
      };
      const plunge = singleFormulaCombo("xiao", "xiao-plunge-high");
      const damage = (team: TeamBuild) =>
        team.getComboDamageResult(plunge, artifacts, {
          enemyLevel: 100,
          enemyRes: 0.1,
          rollMultiplier: 1,
          substatBudget: "8_6",
        }).totalDamage;
      const before = new TeamBuild([slot("zhongli"), slot("xiao")]);
      const after = new TeamBuild([
        slot("zhongli", "goldbound_pact", refinement),
        slot("xiao"),
      ]);
      const stats = before.getTeamStats(artifacts, "xiao").xiao;
      const multiplier =
        1 +
        stats.get("dmg%", {
          element: "Anemo",
          ability: "plunge",
          reaction: "none",
        });
      expect(damage(before)).toBeGreaterThan(0);
      expect(damage(after) / damage(before)).toBeCloseTo(
        (multiplier + cap) / multiplier,
        6
      );
    }
  );
});
