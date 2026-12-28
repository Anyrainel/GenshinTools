import "@/providers/reference/statLoaders";
import "@/domain/combat/damage/index";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import { DirectFormula } from "@/domain/combat/damage/core/damageFormula";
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

function slot(charId: string, constellation = 0) {
  return {
    charId,
    charLevel: 90,
    constellation,
    weaponId: "favonius_lance",
    refinement: 1,
    artifactSet: null,
  };
}

const ctx = {
  enemyLevel: 100,
  enemyRes: 0.1,
  rollMultiplier: 1,
  substatBudget: "8_6",
} as const;

function damage(team: TeamBuild, id: string, action: string) {
  return team.getComboDamageResult(singleFormulaCombo(id, action), {}, ctx)
    .totalDamage;
}

describe("Xiao and Zhongli's Enlightened upgrades", () => {
  it("applies Xiao's 180% Skill without Accord but gates C1 ATK on gaining a Feather", () => {
    const solo = new TeamBuild([slot("xiao", 1)]);
    const kit = solo.charBuilds.xiao;
    const stats = solo.getTeamStats({}, "xiao").xiao;
    const skill = kit.allFormulaEntries["xiao-skill"].parts[0].formula;
    expect(stats.get("baseDmg%", skill.tag)).toBeCloseTo(0.8);
    expect(stats.get("atk", null)).toBeCloseTo(
      kit.baseStatSheet.get("atk", null)
    );
    expect(kit.getFormulaIds()).not.toHaveProperty("xiao-enlightened-feather");
    const team = (c: number) =>
      new TeamBuild([slot("xiao", c), slot("zhongli")]);
    const atk = (t: TeamBuild) =>
      t.getTeamStats({}, "xiao").xiao.get("atk", null);
    const zero = team(0);
    const one = team(1);
    expect(atk(one) - atk(zero)).toBeCloseTo(
      kit.baseStatSheet.get("baseAtk", null) * 0.5
    );
    expect(
      one.teamStats.getIdleStats().xiao.onField.get("atk", null)
    ).toBeCloseTo(atk(zero));
    expect(
      damage(one, "xiao", "xiao-skill") / damage(zero, "xiao", "xiao-skill")
    ).toBeCloseTo(atk(one) / atk(zero), 6);
  });

  it("uses 250% per Feather at C6 instead of the 450% pre-C6 strike", () => {
    const feather = (c: number) => {
      const team = new TeamBuild([slot("xiao", c), slot("zhongli")]);
      expect(team.charBuilds.xiao.combo["xiao-enlightened-feather"]).toBe(3);
      return damage(team, "xiao", "xiao-enlightened-feather");
    };
    expect(feather(6) / feather(5)).toBeCloseTo(2.5 / 4.5, 6);
  });

  it.each([
    [0, ["xiao"], 0.49, 1],
    [1, ["xiao", "xiangling"], 0.59, 1],
    [2, ["xiao", "xiangling", "shenhe"], 0.69, 2],
  ] as const)(
    "adds the Liyue HP term and separate skill hits on Planet Befall at C%s",
    (c, ids, hp, pillars) => {
      const team = new TeamBuild([
        slot("zhongli", c),
        ...ids.map((id) => slot(id)),
      ]);
      const kit = team.charBuilds.zhongli;
      expect(kit.combo["zhongli-hold"]).toBe(1);
      const meteor = kit.allFormulaEntries["zhongli-burst"].parts[0].formula;
      const expected = new DirectFormula(
        meteor.talentMultiplier,
        meteor.tag,
        "atk",
        { key: "hp", multiplier: 0.33 + hp }
      );
      const stats = team.getTeamStats({}, "zhongli").zhongli;
      const press = damage(team, "zhongli", "zhongli-press");
      expect(damage(team, "zhongli", "zhongli-burst")).toBeCloseTo(
        expected.calc(stats, 90, ctx) + pillars * press,
        6
      );
    }
  );

  it("boosts only Empyrean Resonance at C1 with two nearby steles", () => {
    const team = (c: number) =>
      new TeamBuild([slot("zhongli", c), slot("xiao")]);
    const zero = team(0);
    const one = team(1);
    const stats = zero.getTeamStats({}, "xiao").zhongli;
    const empyrean = new DirectFormula(
      0.259,
      {
        element: "Geo",
        ability: "skill",
        reaction: "none",
      },
      "hp"
    );
    const resonance = (t: TeamBuild) =>
      damage(t, "zhongli", "zhongli-resonance");
    expect(resonance(one) - resonance(zero)).toBeCloseTo(
      0.39 * empyrean.calc(stats, 90, ctx),
      6
    );
  });

  it("keeps Grand Accord HP on Enlightened characters and C6 on Zhongli plus the active ally", () => {
    const team = new TeamBuild([
      slot("zhongli", 6),
      slot("xiao"),
      slot("xiangling"),
    ]);
    const on = team.getTeamStats({}, "xiao");
    const base = (id: string) => team.charBuilds[id].baseStatSheet;
    for (const [id, hp, dmg, cd] of [
      ["zhongli", 0.75, 0.5, 0.8],
      ["xiao", 0.25, 0.75, 0.8],
      ["xiangling", 0, 0, 0],
    ] as const) {
      expect(on[id].get("hp", null) - base(id).get("hp", null)).toBeCloseTo(
        base(id).get("baseHp", null) * hp
      );
      expect(on[id].get("dmg%", null) - base(id).get("dmg%", null)).toBeCloseTo(
        dmg
      );
      expect(on[id].get("cd", null) - base(id).get("cd", null)).toBeCloseTo(cd);
    }
  });

  it("requires a second Enlightened character and keeps formal kits unchanged", () => {
    const dual = new TeamBuild([slot("zhongli", 6), slot("xiangling")]);
    expect(
      dual.charBuilds.zhongli.allFormulaEntries["zhongli-burst"].parts
    ).toHaveLength(1);
    vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", "false");
    try {
      const team = new TeamBuild([slot("zhongli", 6), slot("xiao", 6)]);
      expect(
        team.charBuilds.zhongli.allFormulaEntries["zhongli-burst"].parts
      ).toHaveLength(1);
      expect(team.charBuilds.xiao.getFormulaIds()).not.toHaveProperty(
        "xiao-enlightened-feather"
      );
      const xiao = team.getTeamStats({}, "xiao").xiao;
      const base = team.charBuilds.xiao.baseStatSheet;
      expect(xiao.get("atk", null)).toBeCloseTo(base.get("atk", null));
      expect(xiao.get("cd", null)).toBeCloseTo(base.get("cd", null));
      const tag =
        team.charBuilds.xiao.allFormulaEntries["xiao-skill"].parts[0].formula
          .tag;
      expect(xiao.get("baseDmg%", tag)).toBe(0);
    } finally {
      vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", "true");
    }
  });
});
