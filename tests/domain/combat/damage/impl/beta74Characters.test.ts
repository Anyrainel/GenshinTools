import "@/providers/reference/statLoaders";
import "@/domain/combat/damage/index";
import { beforeAll, describe, expect, it } from "vitest";
import { singleFormulaCombo } from "@/domain/combat/damage/core/combo";
import {
  compileComboTeamDamage,
  fillVarsFromSheet,
} from "@/domain/combat/damage/core/formulaCompiler";
import {
  createArtifactSet,
  createCharacter,
  createWeapon,
} from "@/domain/combat/damage/core/registry";
import {
  getBuffInstanceKey,
  ScalingBuff,
  validateStatBuff,
} from "@/domain/combat/damage/core/statBuff";
import { StatSheet } from "@/domain/combat/damage/core/statSheet";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import { TeamMeta } from "@/domain/combat/damage/core/teamMeta";
import type { CalcContext } from "@/domain/combat/damage/types";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";

beforeAll(() =>
  Promise.all([characterStatsResource.preload(), weaponStatsResource.preload()])
);

function pingmo(constellation = 0, window = "20") {
  return createCharacter(
    "pingmo",
    90,
    constellation,
    new TeamMeta(["pingmo", "qingping", "fischl"], { pingmo: constellation }),
    { pingmo: window }
  );
}

describe("7.4 character and equipment previews", () => {
  it("caps Cleansing's usable ATK and shares it only through Accord", () => {
    for (const constellation of [0, 1, 2]) {
      const character = pingmo(constellation);
      const buffs = character.buffs.filter(
        (buff) => buff.source.stackGroup === "pingmo-cleansing:qingping"
      );
      expect(buffs).toHaveLength(2);
      // The same input limit applies to both E10 coefficients, before C2.
      const cap = constellation >= 1 ? 3000 : 2500;
      for (const atk of [cap - 1, cap, cap + 1]) {
        const stats = new StatSheet([{ key: "baseAtk", value: atk }]);
        const usable = Math.min(atk, cap) * (constellation >= 2 ? 1.6 : 1);
        for (const [ability, scale] of [
          ["normal", 1.3133],
          ["skill", 0.8755],
        ] as const) {
          const buff = buffs.find((entry) =>
            entry.target.filter?.abilities?.includes(ability)
          )!;
          expect(buff.dynamicBuffs(stats, [stats])[0].value).toBeCloseTo(
            usable * scale,
            6
          );
        }
      }
      expect(
        character.buffs.some(
          (buff) => buff.source.stackGroup === "pingmo-cleansing:fischl"
        )
      ).toBe(constellation >= 2);
      expect(
        character.buffs.some(
          (buff) =>
            buff.source.origin === "P4" && buff.target.charId === "fischl"
        )
      ).toBe(constellation >= 2);
    }
    const alone = createCharacter(
      "pingmo",
      90,
      2,
      new TeamMeta(["pingmo", "fischl"], { pingmo: 2 })
    );
    expect(alone.buffs.some((buff) => buff.target.charId === "fischl")).toBe(
      false
    );
    expect(pingmo(0, "0").combo["pingmo-qin"]).toBe(0);
    expect(
      pingmo(0, "0").buffs.find(
        (buff) => buff instanceof ScalingBuff && buff.source.origin === "E"
      )!.source.maxStacks
    ).toBe(3);
    expect(
      pingmo().buffs.find(
        (buff) => buff instanceof ScalingBuff && buff.source.origin === "E"
      )!.source.maxStacks
    ).toBeGreaterThan(5);
  });

  it("gates C6 normals and gives exactly seven enhanced hits in the N5 action", () => {
    expect(pingmo().combo["pingmo-normal"]).toBe(0);
    const c6 = pingmo(6);
    expect(c6.combo["pingmo-normal"]).toBe(1);
    const parts = c6.getFormulaEntry("pingmo-normal")!.parts;
    expect(parts.reduce((sum, part) => sum + (part.hits ?? 1), 0)).toBe(7);
    expect(parts.every((part) => part.formula.tag.element === "Hydro")).toBe(
      true
    );
    expect(
      c6.buffs.find(
        (buff) => buff.source.origin === "C6" && buff instanceof ScalingBuff
      )!.source.maxStacks
    ).toBe(7);
    expect(
      pingmo().getFormulaEntry("pingmo-plunge-high")!.parts[0].formula
        .talentMultiplier
    ).toBeCloseTo(3.1564);
  });

  it("adds 500% uncapped ATK only to C6 normals alongside capped Cleansing", () => {
    const build = new TeamBuild([
      {
        charId: "pingmo",
        weaponId: "favonius_lance",
        charLevel: 90,
        constellation: 6,
        refinement: 1,
        artifactSet: null,
      },
    ]);
    const sheets = { pingmo: new StatSheet([{ key: "atk", value: 3500 }]) };
    const stats = build.getTeamStats(sheets, "pingmo").pingmo;
    const atk = stats.get("atk", null);
    const normal = build.catalog.formulaIndex.get("pingmo-normal")!;
    const charged = build.catalog.formulaIndex.get("pingmo-charge")!;
    const cleansing = 3000 * 1.5504 * 1.6;
    expect(atk).toBeGreaterThan(3000);
    expect(stats.get("baseDmg", normal.parts[0].formula.tag)).toBeCloseTo(
      cleansing + 5 * atk
    );
    expect(stats.get("baseDmg", charged.parts[0].formula.tag)).toBeCloseTo(
      cleansing
    );
  });

  it("shares Qingping's peak P1 buffs with other Enlightened characters only", () => {
    const meta = new TeamMeta(["pingmo", "qingping", "fischl"], {
      qingping: 6,
    });
    const character = createCharacter("qingping", 90, 6, meta);
    const solo = createCharacter("qingping", 90, 0, new TeamMeta(["qingping"]));
    const c0 = createCharacter("qingping", 90, 0, meta);
    for (const [source, expected] of [
      [solo.buffs.find((buff) => buff.source.origin === "P1")!, 0.2],
      [c0.buffs.find((buff) => buff.source.origin === "P1")!, 0.3],
      [c0.buffs.find((buff) => buff.target.charId === "pingmo")!, 0.18],
      [character.buffs.find((buff) => buff.source.origin === "P1")!, 0.45],
      [character.buffs.find((buff) => buff.target.charId === "pingmo")!, 0.27],
    ] as const) {
      for (const key of ["cr", "er", "dmg%"]) {
        expect(
          source.staticBuffs.find((buff) => buff.key === key)?.value
        ).toBeCloseTo(expected);
      }
    }
    expect(
      character.buffs.some((buff) => buff.target.charId === "fischl")
    ).toBe(false);
    expect(
      character.getFormulaEntry("qingping-capture")!.parts[0].offField
    ).toBe(true);
    expect(
      createCharacter("qingping", 90, 6, meta, {
        qingping: "on",
      }).getFormulaEntry("qingping-capture")!.parts[0].offField
    ).toBe(false);
  });

  it("adds Black Piece and P2 once each to the first Capture", () => {
    const build = new TeamBuild([
      {
        charId: "qingping",
        weaponId: "favonius_codex",
        charLevel: 90,
        constellation: 0,
        refinement: 1,
        artifactSet: null,
      },
    ]);
    const sheets = { qingping: new StatSheet([{ key: "atk", value: 500 }]) };
    const context: CalcContext = {
      enemyLevel: 100,
      enemyRes: 0.1,
      rollMultiplier: 1,
      substatBudget: "8_6",
    };
    const evaluate = (count: number) => {
      const combo = singleFormulaCombo("qingping", "qingping-capture");
      combo.lines[0].count = count;
      const activations = build.computeComboPartialBuffSpecs(
        combo.lines,
        sheets,
        context
      );
      const numeric = build.getComboDamageResult(
        combo,
        sheets,
        context,
        activations
      ).totalDamage;
      const compiled = compileComboTeamDamage(
        build,
        combo,
        "qingping",
        sheets,
        context,
        activations &&
          Object.fromEntries(
            Object.entries(activations).map(([i, value]) => [
              `line:${i}`,
              value,
            ])
          )
      );
      const vars = new Float64Array(compiled.numVars);
      fillVarsFromSheet(
        sheets.qingping,
        compiled.varMapping,
        compiled.charIdxMap!.get("qingping")!,
        vars
      );
      expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 6);
      return numeric;
    };
    const entry = build.catalog.formulaIndex.get("qingping-capture")!;
    const base = build.getTeamStats(sheets, "qingping").qingping!;
    const plainHit = entry.parts[0].formula.calc(base, 90, context);
    const firstHit = evaluate(1);
    // E10 Capture, one Black Piece and the next-Capture bonus from Q.
    expect(firstHit).toBeCloseTo((plainHit / 2.16) * (2.16 + 4.032 + 6), 6);
    expect(evaluate(7) - firstHit).toBeCloseTo(6 * plainHit, 6);
  });

  it("shares one real Cleansing pool across Qingping's on/off-field hits in both evaluators", () => {
    const build = new TeamBuild(
      [
        {
          charId: "pingmo",
          weaponId: "favonius_lance",
          charLevel: 90,
          constellation: 0,
          refinement: 1,
          artifactSet: null,
        },
        {
          charId: "qingping",
          weaponId: "favonius_codex",
          charLevel: 90,
          constellation: 0,
          refinement: 1,
          artifactSet: null,
        },
      ],
      { pingmo: "0" }
    );
    const sheets = {
      pingmo: new StatSheet([{ key: "atk", value: 1500 }]),
      qingping: new StatSheet([{ key: "atk", value: 500 }]),
    };
    const context: CalcContext = {
      enemyLevel: 100,
      enemyRes: 0.1,
      rollMultiplier: 1,
      substatBudget: "8_6",
    };
    const combo = singleFormulaCombo("qingping", "qingping-normal");
    combo.lines.push({
      charId: "qingping",
      formulaId: "qingping-capture",
      count: 4,
    });
    const activations = build.computeComboPartialBuffSpecs(
      combo.lines,
      sheets,
      context
    )!;
    const poolKeys = build.buffLedger.allBuffs
      .filter(
        ({ buff }) => buff.source.stackGroup === "pingmo-cleansing:qingping"
      )
      .map(({ buff, providerCharId }) =>
        getBuffInstanceKey(buff, providerCharId)
      );
    expect(poolKeys).toHaveLength(2);
    const activatedHits = Object.entries(activations).reduce(
      (total, [index, line]) =>
        total +
        poolKeys.reduce(
          (lineTotal, key) =>
            lineTotal +
            Object.values(line[key] ?? {}).reduce(
              (partTotal, count) => partTotal + count,
              0
            ),
          0
        ) *
          combo.lines[Number(index)].count,
      0
    );
    expect(activatedHits).toBe(3);
    const numeric = build.getComboDamageResult(
      combo,
      sheets,
      context,
      activations
    ).totalDamage;
    const compiled = compileComboTeamDamage(
      build,
      combo,
      "qingping",
      sheets,
      context,
      Object.fromEntries(
        Object.entries(activations).map(([i, value]) => [`line:${i}`, value])
      )
    );
    const vars = new Float64Array(compiled.numVars);
    fillVarsFromSheet(
      sheets.qingping,
      compiled.varMapping,
      compiled.charIdxMap!.get("qingping")!,
      vars
    );
    expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 6);
    expect(numeric).toBeGreaterThan(0);
  });

  it("shares the provisional polearm only with a Liyue wielder and scopes the set", () => {
    const meta = new TeamMeta([
      "xiangling",
      "pingmo",
      "qingping",
      "raiden_shogun",
    ]);
    for (const refinement of [1, 5]) {
      const liyue = createWeapon(
        "weapon_polearm",
        refinement,
        "xiangling",
        meta
      );
      const other = createWeapon(
        "weapon_polearm",
        refinement,
        "raiden_shogun",
        meta
      );
      expect(liyue.buffs.every((buff) => buff.target.receiver === "team")).toBe(
        true
      );
      expect(other.buffs.every((buff) => buff.target.receiver === "self")).toBe(
        true
      );
      expect(liyue.buffs[0].staticBuffs[0].value).toBeCloseTo(
        refinement === 1 ? 0.2 : 0.4
      );
      const set = createArtifactSet("artifact_15050", "raiden_shogun", meta);
      expect(
        set.buffs
          .filter((buff) => buff.target.charId)
          .map((buff) => buff.target.charId)
      ).toEqual(["pingmo", "qingping"]);
      for (const buff of [
        ...liyue.buffs,
        ...other.buffs,
        ...set.buffs,
        ...pingmo(6).buffs,
      ]) {
        expect(() =>
          validateStatBuff(buff.staticBuffs, buff.target, buff.source)
        ).not.toThrow();
      }
    }
  });
});
