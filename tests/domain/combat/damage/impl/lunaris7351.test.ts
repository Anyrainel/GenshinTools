import "@/providers/reference/statLoaders";
import "@/domain/combat/damage/index";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";

beforeAll(async () => {
  vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", "true");
  await Promise.all([
    characterStatsResource.preload(),
    weaponStatsResource.preload(),
  ]);
  return () => vi.unstubAllEnvs();
});

function slot(charId: string, constellation = 0, refinement = 1) {
  return {
    charId,
    charLevel: 90,
    constellation,
    weaponId: "favonius_lance",
    refinement,
    artifactSet: null,
  };
}

describe("Xiao's preview C2", () => {
  function build(constellation: number, xiao = "") {
    return new TeamBuild([slot("xiao", constellation), slot("xiangling")], {
      xiao,
    });
  }

  it("counts Burst HP loss at peak and preserves saved ramp stages", () => {
    const plunge = singleFormulaCombo("xiao", "xiao-plunge-high");
    const damage = (team: TeamBuild) =>
      team.getComboDamageResult(
        plunge,
        {},
        {
          enemyLevel: 100,
          enemyRes: 0.1,
          rollMultiplier: 1,
          substatBudget: "8_6",
        }
      ).totalDamage;
    const zero = build(2, "3");
    const base = zero.getTeamStats({}, "xiao").xiao;
    const cr = base.get("cr", null);
    const cd = base.get("cd", null);
    const beforeCrit = damage(zero) / (1 + cr * cd);
    expect(beforeCrit).toBeGreaterThan(0);
    for (const [option, stacks] of [
      ["", 3],
      ["3-hit1", 1],
      ["3-hit2", 2],
      ["3-hit3", 3],
      ["2-hit2", 2],
      ["2", 0],
    ] as const) {
      const team = build(2, option);
      expect(damage(team)).toBeCloseTo(
        beforeCrit * (1 + cr * (cd + 0.25 * stacks)),
        6
      );
      expect(
        team.getTeamStats({}, "xiangling").xiao.get("cd", null)
      ).toBeCloseTo(cd);
      expect(
        team.teamStats.getIdleStats().xiao.onField.get("cd", null)
      ).toBeCloseTo(cd);
    }
  });

  it("ignores saved HP-loss stacks below C2 and in released mode", () => {
    const cd = (team: TeamBuild) =>
      team.getTeamStats({}, "xiao").xiao.get("cd", null);
    expect(cd(build(1, "3-hit3"))).toBeCloseTo(cd(build(1, "3")));
    vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", "false");
    try {
      expect(cd(build(2, "3-hit3"))).toBeCloseTo(cd(build(1)));
    } finally {
      vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", "true");
    }
  });
});

it("retains only the strongest applicable copy of each preview polearm effect", () => {
  const team = new TeamBuild([
    { ...slot("zhongli"), weaponId: "weapon_polearm" },
    { ...slot("xiao", 0, 3), weaponId: "weapon_polearm" },
    { ...slot("rosaria", 0, 5), weaponId: "weapon_polearm" },
  ]);
  const stats = team.getTeamStats({}, "zhongli");
  const tag = { element: "Pyro", ability: "normal", reaction: "none" } as const;
  for (const [id, atk, bonus] of [
    ["zhongli", 0.3, 0.34],
    ["rosaria", 0.4, 0.48],
  ] as const) {
    const base = team.charBuilds[id].baseStatSheet;
    expect(stats[id].get("atk", null)).toBeCloseTo(
      base.get("atk", null) + atk * base.get("baseAtk", null)
    );
    expect(stats[id].get("dmg%", tag) - base.get("dmg%", tag)).toBeCloseTo(
      bonus
    );
  }
});
