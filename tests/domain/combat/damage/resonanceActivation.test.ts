import "@/providers/reference/statLoaders";
import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_CALC_CONTEXT as ctx } from "@/domain/combat/damage/constants";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import { buildBuffOverrides } from "@/domain/combat/damage/core/comboBuffOverrides";
import { compileComboTeamDamage } from "@/domain/combat/damage/core/formulaCompiler";
import { StatSheet } from "@/domain/combat/damage/core/statSheet";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import type { ComboFormula } from "@/domain/combat/damage/types";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";
import { runTeamOptimization } from "@/services/combat/optimizer/teamOptimization";
import {
  drain,
  emptySheets,
  makeArt,
  mkConfig,
} from "../../../fixtures/optimizerHelpers";

beforeAll(async () => {
  await Promise.all([
    characterStatsResource.preload(),
    weaponStatsResource.preload(),
  ]);
});

const kaeya = mkConfig({ charId: "kaeya", weaponId: "favonius_sword" });
const qiqi = mkConfig({ charId: "qiqi", weaponId: "favonius_sword" });
const danica = mkConfig({ charId: "danica", weaponId: "favonius_greatsword" });
const barbara = mkConfig({ charId: "barbara", weaponId: "favonius_codex" });
const skill = singleFormulaCombo("kaeya", "kaeya-skill");

function resonanceKey(team: TeamBuild, id: string) {
  return team.buffLedger.allBuffs.find(
    ({ buff, providerCharId }) =>
      providerCharId === "resonance" && buff.source.id === id
  )?.buffKey;
}

function compiledDamage(team: TeamBuild, combo: ComboFormula) {
  const ids = team.teamMeta.characters;
  const compiled = compileComboTeamDamage(
    team,
    combo,
    ids,
    emptySheets(...ids),
    ctx
  );
  return compiled.evaluate(new Float64Array(compiled.numVars));
}

describe("conditional Cryo resonance", () => {
  it("removes only the 15% CRIT Rate bonus on disabled Kaeya skill hits", () => {
    const team = new TeamBuild([kaeya, qiqi, danica, barbara], {
      danica: "battle",
    });
    const sheets = emptySheets(...team.teamMeta.characters);
    const key = resonanceKey(team, "cryo")!;
    const full = team.getTeamStats(sheets, "kaeya", ctx).kaeya;
    const excluded = team.getTeamStatsExcluding(
      sheets,
      "kaeya",
      ctx,
      new Set([key])
    ).kaeya;
    const { formula } = team.catalog.formulaIndex.get("kaeya-skill")!.parts[0];
    expect(
      full.get("cr", formula.tag) - excluded.get("cr", formula.tag)
    ).toBeCloseTo(0.15);
    const baseline = team.getComboDamageResult(skill, sheets, ctx).totalDamage;
    const without = formula.calc(excluded, kaeya.charLevel, ctx);
    expect(baseline).toBeCloseTo(formula.calc(full, kaeya.charLevel, ctx));
    expect(without).toBeLessThan(baseline);

    const disabled = { [key]: { 0: 0 } };
    const overrides = buildBuffOverrides(skill.lines, team, sheets, ctx, {
      "kaeya.kaeya-skill": disabled,
    });
    const result = team.getComboDisplayResult(skill, sheets, ctx, overrides);
    expect(result.totalDamage).toBeCloseTo(without);
    expect(
      result.partsByFormula["kaeya.kaeya-skill"][0].statValues.cr
    ).toBeCloseTo(excluded.get("cr", formula.tag));
    expect(
      team.getDisplayResult(
        "kaeya",
        "kaeya-skill",
        sheets,
        ctx,
        undefined,
        disabled
      ).totalDamage
    ).toBeCloseTo(without);
    expect(
      compiledDamage(team, { ...skill, buffOverrides: overrides })
    ).toBeCloseTo(without);
  });

  it("blends off-field Burst hits in single mode and the compiled optimizer", () => {
    const team = new TeamBuild([kaeya, qiqi]);
    const sheets = emptySheets("kaeya", "qiqi");
    const key = resonanceKey(team, "cryo")!;
    const burst = singleFormulaCombo("kaeya", "kaeya-burst");
    const hits = team.catalog.formulaIndex.get("kaeya-burst")!.parts[0].hits!;
    const full = team.getComboDamageResult(burst, sheets, ctx).totalDamage;
    const off = team.getComboDamageResult(burst, sheets, ctx, {
      0: { [key]: { 0: 0 } },
    }).totalDamage;
    expect(off).toBeLessThan(full);
    for (const active of [0, 3, hits]) {
      const user = { [key]: { 0: active } };
      const activation = team.computePartialBuffSpecs(
        "kaeya",
        "kaeya-burst",
        sheets,
        ctx,
        undefined,
        user
      );
      const expected = off + ((full - off) * active) / hits;
      expect(
        team.getDamageResult("kaeya", "kaeya-burst", ctx, undefined, activation)
          .totalDamage
      ).toBeCloseTo(expected);
      expect(
        team.getDisplayResult(
          "kaeya",
          "kaeya-burst",
          sheets,
          ctx,
          undefined,
          user
        ).totalDamage
      ).toBeCloseTo(expected);
      expect(
        compiledDamage(team, { ...burst, buffOverrides: { 0: activation } })
      ).toBeCloseTo(expected);
    }
  });

  it("uses the active line index for repeated casts, including numeric optimizer maps", () => {
    const team = new TeamBuild([kaeya, qiqi]);
    const sheets = emptySheets("kaeya", "qiqi");
    const key = resonanceKey(team, "cryo")!;
    const line = { ...skill.lines[0], count: 2 };
    const combo = { ...skill, lines: [line, { ...line, count: 0 }, line] };
    const buffOverrides = { 1: { [key]: { 0: 0.5 } } };
    const expected = team.getComboDamageResult(
      combo,
      sheets,
      ctx,
      buffOverrides
    );
    expect(expected.lineDamages[1].total).toBeLessThan(
      expected.lineDamages[0].total
    );
    const objective = { ...combo, buffOverrides };
    expect(compiledDamage(team, objective)).toBeCloseTo(expected.totalDamage);
    const compiled = compileComboTeamDamage(
      team,
      combo,
      "kaeya",
      sheets,
      ctx,
      buffOverrides
    );
    expect(compiled.evaluate(new Float64Array(compiled.numVars))).toBeCloseTo(
      expected.totalDamage
    );
    expect(
      team.getComboDamageResult(objective, sheets, ctx).totalDamage
    ).toBeCloseTo(expected.totalDamage);
  });

  it("keeps the activation specific to each contributor of a shared reaction", () => {
    const team = new TeamBuild([
      kaeya,
      qiqi,
      mkConfig({ charId: "flins", weaponId: "favonius_lance" }),
      mkConfig({ charId: "columbina", weaponId: "favonius_codex" }),
    ]);
    const sheets = emptySheets(...team.teamMeta.characters);
    const key = resonanceKey(team, "cryo")!;
    const combo = singleFormulaCombo("flins", "rx-lunarCharged-flins");
    const full = team.getComboDamageResult(combo, sheets, ctx);
    const buffOverrides = { 0: { [key]: { 0: 0, 1: 1 } } };
    const partial = team.getComboDamageResult(
      combo,
      sheets,
      ctx,
      buffOverrides
    );
    expect(partial.totalDamage).toBeLessThan(full.totalDamage);
    expect(compiledDamage(team, { ...combo, buffOverrides })).toBeCloseTo(
      partial.totalDamage
    );
    const display = team.getComboDisplayResult(
      { ...combo, buffOverrides },
      sheets,
      ctx
    );
    expect(display.buffs.find((buff) => buff.buffKey === key)?.active).toBe(
      true
    );
    expect(display.totalDamage).toBeCloseTo(partial.totalDamage);

    // A rotation with a character formula keeps its existing ledger, even
    // when a team reaction appears before the first character line.
    const mixed = { ...combo, lines: [...combo.lines, ...skill.lines] };
    const activeKeys = (objective: ComboFormula) =>
      team
        .getComboDisplayResult(objective, sheets, ctx)
        .buffs.filter((buff) => buff.active)
        .map((buff) => buff.buffKey);
    const mixedKeys = activeKeys(mixed);
    expect(mixedKeys).toEqual(activeKeys(skill));
    expect(mixedKeys).toContain(key);
  });

  it("chooses the better CRIT circlet for the actual hit coverage", async () => {
    const team = new TeamBuild([kaeya, qiqi]);
    const sheets = emptySheets("kaeya", "qiqi");
    const key = resonanceKey(team, "cryo")!;
    // With 17% CR and 50% CD, the extra 15% CR flips the better main stat.
    const fixed = [
      makeArt("flower", "gladiators_finale", "hp", { cr: 12 }),
      makeArt("plume", "wanderers_troupe", "atk", {}),
      makeArt("sands", "emblem_of_severed_fate", "atk%", {}),
      makeArt("goblet", "thundering_fury", "cryo%", {}),
    ];
    const cr = makeArt("circlet", "crimson_witch_of_flames", "cr", {});
    const cd = makeArt("circlet", "crimson_witch_of_flames", "cd", {});
    for (const active of [0, 1]) {
      const buffOverrides = buildBuffOverrides(skill.lines, team, sheets, ctx, {
        "kaeya.kaeya-skill": { [key]: { 0: active } },
      });
      const results = await drain(
        runTeamOptimization({
          teamBuild: team,
          carryCharId: "kaeya",
          combo: { ...skill, buffOverrides },
          inventory: [...fixed, cr, cd],
          baseSheets: sheets,
          calcContext: ctx,
          perChar: { kaeya: { minEr: 1, minCr: 0 } },
        })
      );
      const final = results.at(-1);
      if (!final?.done) throw new Error("Optimizer did not complete");
      const expected = active ? cd : cr;
      expect(final.bestArtifactsByChar.kaeya.circlet?.id).toBe(expected.id);
      const chosen = {
        ...sheets,
        kaeya: StatSheet.fromArtifacts([...fixed, expected]),
      };
      expect(final.bestDamage).toBeCloseTo(
        team.getComboDamageResult(skill, chosen, ctx, buffOverrides).totalDamage
      );
    }
  });

  it("ignores stale keys and leaves unconditional Pyro resonance intact alongside a stack-limited buff", () => {
    const key = resonanceKey(new TeamBuild([kaeya, qiqi]), "cryo")!;
    const team = new TeamBuild([kaeya, barbara]);
    expect(resonanceKey(team, "cryo")).toBeUndefined();
    expect(
      buildBuffOverrides(
        skill.lines,
        team,
        emptySheets("kaeya", "barbara"),
        ctx,
        {
          "kaeya.kaeya-skill": { [key]: { 0: 0 } },
        }
      )
    ).toBeUndefined();
    const double = new TeamBuild([
      kaeya,
      mkConfig({ charId: "shenhe", weaponId: "favonius_lance" }),
      mkConfig({ charId: "bennett", weaponId: "favonius_sword" }),
      mkConfig({ charId: "diluc", weaponId: "favonius_greatsword" }),
    ]);
    const sheets = emptySheets(...double.teamMeta.characters);
    const pyro = resonanceKey(double, "pyro")!;
    expect(pyro).toBeDefined();
    expect(double.buffLedger.getStackLimitedBuffs().length).toBeGreaterThan(0);
    const user = { [pyro]: { 0: 0 }, [key]: { 0: 0 } };
    const specs = double.computePartialBuffSpecs(
      "kaeya",
      "kaeya-skill",
      sheets,
      ctx,
      undefined,
      user
    );
    expect(specs[key]).toEqual({ 0: 0 });
    expect(specs[pyro]).toBeUndefined();
    const combo = buildBuffOverrides(skill.lines, double, sheets, ctx, {
      "kaeya.kaeya-skill": user,
    });
    expect(combo?.[0][key]).toEqual({ 0: 0 });
    expect(combo?.[0][pyro]).toBeUndefined();
    const display = double.getDisplayResult(
      "kaeya",
      "kaeya-skill",
      sheets,
      ctx,
      undefined,
      user
    );
    expect(display.buffActivation?.[pyro]).toBeUndefined();
  });
});
