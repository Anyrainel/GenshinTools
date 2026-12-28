import "@/providers/reference/statLoaders";
import "@/domain/combat/damage/index";
import { beforeAll, describe, expect, it } from "vitest";
import {
  resolveActiveCombo,
  singleFormulaCombo,
} from "@/domain/combat/damage/core/combo";
import {
  compileComboTeamDamage,
  fillVarsFromSheet,
} from "@/domain/combat/damage/core/formulaCompiler";
import {
  createCharacter,
  getOptionDef,
} from "@/domain/combat/damage/core/registry";
import {
  getBuffInstanceKey,
  ScalingBuff,
  validateStatBuff,
} from "@/domain/combat/damage/core/statBuff";
import { StatSheet } from "@/domain/combat/damage/core/statSheet";
import { TeamBuild } from "@/domain/combat/damage/core/teamBuild";
import { TeamMeta } from "@/domain/combat/damage/core/teamMeta";
import type { CalcContext, ComboFormula } from "@/domain/combat/damage/types";
import {
  characterStatsResource,
  weaponStatsResource,
} from "@/domain/reference/stats";

beforeAll(() => {
  process.env.__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__ = "true";
  return Promise.all([
    characterStatsResource.preload(),
    weaponStatsResource.preload(),
  ]);
});

function character(
  id: string,
  constellation = 0,
  option = "",
  teammates = ["zhongli", "shenhe"]
) {
  const ids = [...new Set([id, ...teammates])];
  return createCharacter(
    id,
    90,
    constellation,
    new TeamMeta(ids, { [id]: constellation }),
    { [id]: option }
  );
}

function evaluateBoth(
  build: TeamBuild,
  combo: ComboFormula,
  sheets: Record<string, StatSheet>,
  ctx: CalcContext,
  owner: string
) {
  const acts = build.computeComboPartialBuffSpecs(combo.lines, sheets, ctx);
  const numeric = build.getComboDamageResult(
    combo,
    sheets,
    ctx,
    acts
  ).totalDamage;
  const compiled = compileComboTeamDamage(
    build,
    combo,
    owner,
    sheets,
    ctx,
    acts &&
      Object.fromEntries(
        Object.entries(acts).map(([index, value]) => [`line:${index}`, value])
      )
  );
  const vars = new Float64Array(compiled.numVars);
  for (const [id, sheet] of Object.entries(sheets)) {
    const index = compiled.charIdxMap!.get(id);
    if (index !== undefined)
      fillVarsFromSheet(sheet, compiled.varMapping, index, vars);
  }
  expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 6);
  return numeric;
}

describe("released characters' opt-in Enlightened previews", () => {
  it.each([false, true])(
    "scales Ganyu's Bloom with a second Cryo character: %s",
    (dualCryo) => {
      const members = [
        ["ganyu", "favonius_warbow"],
        ["zhongli", "black_tassel"],
        ...(dualCryo ? [["chongyun", "favonius_greatsword"]] : []),
      ];
      const build = new TeamBuild(
        members.map(([charId, weaponId]) => ({
          charId,
          weaponId,
          charLevel: 90,
          constellation: 0,
          refinement: 1,
          artifactSet: null,
        }))
      );
      const ctx: CalcContext = {
        enemyLevel: 100,
        enemyRes: 0.1,
        rollMultiplier: 1,
        substatBudget: "8_6",
      };
      const sheets = Object.fromEntries(
        members.map(([id]) => [id, new StatSheet([])])
      );
      const base = build.getTeamStats(sheets, "ganyu", ctx).ganyu;
      const [arrow, bloom] =
        build.catalog.formulaIndex.get("ganyu-frostflake")!.parts;
      const action = dualCryo ? "ganyu-enlightened-bloom" : "ganyu-frostflake";
      const result = evaluateBoth(
        build,
        singleFormulaCombo("ganyu", action),
        sheets,
        ctx,
        "ganyu"
      );
      const plain = bloom.formula.calc(base, 90, ctx);
      expect(plain).toBeGreaterThan(0);
      expect(result).toBeCloseTo(
        dualCryo ? 3 * plain : arrow.formula.calc(base, 90, ctx) + 4 * plain,
        6
      );
    }
  );

  it("keeps Ganyu's Q timer independent of her saved C4 choice", () => {
    const ctx: CalcContext = {
      enemyLevel: 100,
      enemyRes: 0.1,
      rollMultiplier: 1,
      substatBudget: "8_6",
    };
    for (const [stacks, expected] of [
      [0, 0],
      [2, 0.2],
      [4, 0.4],
    ]) {
      const option = `15-q${stacks}`;
      const kit = character("ganyu", 0, option, ["zhongli", "chongyun"]);
      expect(
        kit.buffs.find((buff) => buff.source.origin === "Q")!.staticBuffs
      ).toContainEqual({ key: "dmg%", value: expected });
      const c4 = character("ganyu", 4, option, ["zhongli", "chongyun"]);
      expect(
        c4.buffs.find((buff) => buff.source.origin === "C4")!.staticBuffs
      ).toContainEqual({ key: "dmg%", value: 0.15 });
      const build = new TeamBuild(
        [
          {
            charId: "ganyu",
            weaponId: "favonius_warbow",
            charLevel: 90,
            constellation: 0,
            refinement: 1,
            artifactSet: null,
          },
          {
            charId: "chongyun",
            weaponId: "favonius_greatsword",
            charLevel: 90,
            constellation: 0,
            refinement: 1,
            artifactSet: null,
          },
        ],
        { ganyu: option }
      );
      evaluateBoth(
        build,
        singleFormulaCombo("ganyu", "ganyu-q-shard"),
        { ganyu: new StatSheet([]), chongyun: new StatSheet([]) },
        ctx,
        "ganyu"
      );
    }
    expect(
      character("ganyu", 4, "15").buffs.find(
        (buff) => buff.source.origin === "C4"
      )!.staticBuffs
    ).toContainEqual({ key: "dmg%", value: 0.15 });
  });

  it("limits both Ganyu field bonuses to the active character", () => {
    const ids = ["ganyu", "kaeya", "shenhe", "zhongli"];
    const weapons = [
      "favonius_warbow",
      "favonius_sword",
      "favonius_lance",
      "black_tassel",
    ];
    const build = new TeamBuild(
      ids.map((charId, index) => ({
        charId,
        weaponId: weapons[index],
        charLevel: 90,
        constellation: 0,
        refinement: 1,
        artifactSet: null,
      }))
    );
    const kit = character("ganyu", 0, "", ids);
    const keys = new Set(
      kit.buffs
        .filter((buff) => buff.source.origin === "P2")
        .map((buff) => getBuffInstanceKey(buff, "ganyu"))
    );
    const sheets = Object.fromEntries(ids.map((id) => [id, new StatSheet([])]));
    const ctx: CalcContext = {
      enemyLevel: 100,
      enemyRes: 0.1,
      rollMultiplier: 1,
      substatBudget: "8_6",
    };
    const delta = (target: string, active: string) => {
      const full = build.getTeamStats(sheets, active, ctx)[target];
      const excluded = build.getTeamStatsExcluding(sheets, active, ctx, keys)[
        target
      ];
      const tag = {
        element: "Cryo" as const,
        ability: "skill" as const,
        reaction: "none" as const,
      };
      return full.get("dmg%", tag) - excluded.get("dmg%", tag);
    };
    expect(delta("kaeya", "zhongli")).toBeCloseTo(0);
    expect(delta("kaeya", "kaeya")).toBeCloseTo(0.2);
    expect(delta("shenhe", "zhongli")).toBeCloseTo(0);
    expect(delta("shenhe", "shenhe")).toBeCloseTo(0.4);
  });

  it("keeps one Zhongli Hold cast at C1 in both modes", () => {
    expect(character("zhongli", 0).combo["zhongli-hold"]).toBe(1);
    const c1 = character("zhongli", 1);
    expect(c1.combo["zhongli-hold"]).toBe(1);
    expect(c1.getFormulaEntry("zhongli-hold")!.parts).toHaveLength(2);
    const previous = process.env.__BETA_ENABLED_OVERRIDE__;
    process.env.__BETA_ENABLED_OVERRIDE__ = "false";
    try {
      expect(character("zhongli", 1).combo["zhongli-hold"]).toBe(1);
    } finally {
      process.env.__BETA_ENABLED_OVERRIDE__ = previous;
    }
  });

  it("retains Keqing's Electro reaction buff when Superconduct is replaced", () => {
    for (const ids of [
      ["keqing", "kaeya"],
      ["keqing", "anastasya", "kaeya"],
    ]) {
      const meta = new TeamMeta(ids, { keqing: 4 });
      const kit = createCharacter("keqing", 90, 4, meta);
      expect(
        kit.buffs
          .filter((buff) => buff.source.origin === "C4")
          .flatMap((buff) => buff.staticBuffs)
      ).toContainEqual({ key: "atk%", value: 0.25 });
      if (ids.includes("anastasya")) {
        expect(meta.hasReaction("superconduct")).toBe(false);
        expect(meta.hasReaction("stellarConduct", "keqing")).toBe(true);
      }
      expect(
        kit.buffs
          .filter((buff) => buff.source.origin === "C4")
          .flatMap((buff) => buff.staticBuffs)
      ).not.toContainEqual({ key: "dmg%", value: 0.2 });
    }
  });

  it.each([
    ["medium-n4", 0.33],
    ["recovered-n4", 0.44],
  ] as const)(
    "composes Hu Tao's %s HP state with the four-normal sequence",
    (option, expected) => {
      const kit = character("hu_tao", 1, option);
      expect(
        kit.buffs.find((buff) => buff.source.origin === "P2")!.staticBuffs
      ).toContainEqual({ key: "pyro%", value: expected });
      expect(kit.getFormulaEntry("hutao-normal")!.parts).toHaveLength(4);
      expect(kit.combo["hutao-charged"]).toBe(3);
      const build = new TeamBuild(
        [
          {
            charId: "hu_tao",
            weaponId: "dragons_bane",
            charLevel: 90,
            constellation: 1,
            refinement: 1,
            artifactSet: null,
          },
          {
            charId: "zhongli",
            weaponId: "black_tassel",
            charLevel: 90,
            constellation: 0,
            refinement: 1,
            artifactSet: null,
          },
        ],
        { hu_tao: option }
      );
      evaluateBoth(
        build,
        resolveActiveCombo([], undefined, build, ["hu_tao"]),
        { hu_tao: new StatSheet([]), zhongli: new StatSheet([]) },
        {
          enemyLevel: 100,
          enemyRes: 0.1,
          rollMultiplier: 1,
          substatBudget: "8_6",
        },
        "hu_tao"
      );
    }
  );

  it("uses current preview HP thresholds while retaining formal labels and high-state meaning", () => {
    const def = getOptionDef("hu_tao")!;
    expect(def.choices.find((choice) => choice.value === "low")!.label.en).toBe(
      "HP ≤ 50%"
    );
    expect(
      def.choices.find((choice) => choice.value === "high")!.label.en
    ).toBe("HP > 75%");
    const previous = process.env.__BETA_ENABLED_OVERRIDE__;
    process.env.__BETA_ENABLED_OVERRIDE__ = "false";
    try {
      expect(
        def.choices.find((choice) => choice.value === "low")!.label.en
      ).toBe("HP ≤ 50%");
      expect(
        def.choices.find((choice) => choice.value === "high")!.label.en
      ).toBe("HP > 50%");
      expect(
        character("hu_tao", 1, "high").buffs.some(
          (buff) => buff.source.origin === "P2"
        )
      ).toBe(false);
      expect(character("hu_tao", 1, "high").combo["hutao-charged"]).toBe(9);
    } finally {
      process.env.__BETA_ENABLED_OVERRIDE__ = previous;
    }
  });

  it.each([
    ["zhongli", "black_tassel"],
    ["keqing", "favonius_sword"],
    ["ganyu", "favonius_warbow"],
    ["xiao", "favonius_lance"],
    ["hu_tao", "dragons_bane"],
    ["yanfei", "favonius_codex"],
    ["chongyun", "favonius_greatsword"],
    ["yelan", "favonius_warbow"],
    ["shenhe", "favonius_lance"],
    ["xianyun", "favonius_codex"],
  ])(
    "keeps %s's complete enhanced rotation finite and consistent in both evaluators",
    (id, weaponId) => {
      const members = [
        ...new Map([
          [id, weaponId],
          ["zhongli", "black_tassel"],
          ["shenhe", "favonius_lance"],
          ["fischl", "favonius_warbow"],
        ]).entries(),
      ];
      const build = new TeamBuild(
        members.map(([charId, weapon]) => ({
          charId,
          weaponId: weapon,
          charLevel: 90,
          constellation: 6,
          refinement: 1,
          artifactSet: null,
        }))
      );
      const combo = resolveActiveCombo(
        [],
        undefined,
        build,
        members.map(([charId]) => charId)
      );
      const sheets = Object.fromEntries(
        members.map(([charId]) => [
          charId,
          new StatSheet([
            { key: "atk", value: 500 },
            { key: "hp", value: 10000 },
            { key: "cr", value: 0.5 },
            { key: "cd", value: 1 },
          ]),
        ])
      );
      const ctx: CalcContext = {
        enemyLevel: 100,
        enemyRes: 0.1,
        rollMultiplier: 1,
        substatBudget: "8_6",
      };
      const activations = build.computeComboPartialBuffSpecs(
        combo.lines,
        sheets,
        ctx
      );
      const numeric = build.getComboDamageResult(
        combo,
        sheets,
        ctx,
        activations
      ).totalDamage;
      const compiled = compileComboTeamDamage(
        build,
        combo,
        id,
        sheets,
        ctx,
        activations &&
          Object.fromEntries(
            Object.entries(activations).map(([index, value]) => [
              `line:${index}`,
              value,
            ])
          )
      );
      const vars = new Float64Array(compiled.numVars);
      for (const [charId, sheet] of Object.entries(sheets)) {
        fillVarsFromSheet(
          sheet,
          compiled.varMapping,
          compiled.charIdxMap!.get(charId)!,
          vars
        );
      }
      expect(Number.isFinite(numeric)).toBe(true);
      expect(numeric).toBeGreaterThan(0);
      expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 6);
    }
  );

  // At the capped 30% total shred, 30% and 105% enemy RES hit the exact
  // 0% and 75% branch boundaries; 5% also tests the old reciprocal pole.
  it.each([-0.2, 0, 0.05, 0.2, 0.3, 0.75, 0.85, 1, 1.05, 1.5])(
    "matches all resistance branches with HP-scaled shred against enemy RES %s",
    (enemyRes) => {
      const build = new TeamBuild([
        {
          charId: "zhongli",
          weaponId: "black_tassel",
          charLevel: 90,
          constellation: 0,
          refinement: 1,
          artifactSet: null,
        },
      ]);
      const combo = singleFormulaCombo("zhongli", "zhongli-resonance");
      const ctx: CalcContext = {
        enemyLevel: 100,
        enemyRes,
        rollMultiplier: 1,
        substatBudget: "8_6",
      };
      const sheets = { zhongli: new StatSheet([]) };
      const compiled = compileComboTeamDamage(
        build,
        combo,
        "zhongli",
        sheets,
        ctx
      );
      for (const hp of [0, 10000, 40000]) {
        const sheet = new StatSheet([{ key: "hp", value: hp }]);
        const numeric = build.getComboDamageResult(
          combo,
          { zhongli: sheet },
          ctx
        ).totalDamage;
        const vars = new Float64Array(compiled.numVars);
        fillVarsFromSheet(
          sheet,
          compiled.varMapping,
          compiled.charIdxMap!.get("zhongli")!,
          vars
        );
        expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 7);
      }
    }
  );

  it("preserves the released kits when previews are disabled", () => {
    const previous = process.env.__BETA_ENABLED_OVERRIDE__;
    process.env.__BETA_ENABLED_OVERRIDE__ = "false";
    try {
      for (const id of [
        "zhongli",
        "keqing",
        "ganyu",
        "xiao",
        "hu_tao",
        "yanfei",
        "chongyun",
        "yelan",
        "shenhe",
        "xianyun",
      ]) {
        const kit = character(id, 6);
        expect(kit.buffs.some((buff) => buff.source.origin === "P4")).toBe(
          false
        );
        expect(
          Object.keys(kit.formulaIds).some((key) => key.includes("enlightened"))
        ).toBe(false);
      }
      const huTao = character("hu_tao", 0, "low");
      expect(
        huTao.buffs.find((buff) => buff.source.origin === "P2")!.staticBuffs
      ).toContainEqual({ key: "pyro%", value: 0.33 });
      const yelan = character("yelan", 4);
      expect(
        yelan.buffs.find((buff) => buff.source.origin === "C4")!.staticBuffs
      ).toContainEqual({ key: "hp%", value: 0.4 });
    } finally {
      process.env.__BETA_ENABLED_OVERRIDE__ = previous;
    }
  });

  it("limits Hydro Icy Quills to Enlightened recipients and shares their quota with Cryo", () => {
    const c1 = character("shenhe", 1, "both", ["zhongli", "yelan", "furina"]);
    const yelan = c1.buffs.filter((buff) => buff.target.charId === "yelan");
    expect(yelan.map((buff) => buff.source.maxStacks)).toEqual([17]);
    expect(
      yelan.every((buff) => buff.target.filter!.elements!.includes("Hydro"))
    ).toBe(true);
    expect(
      yelan.every((buff) => buff.target.filter!.elements!.includes("Cryo"))
    ).toBe(true);
    expect(
      c1.buffs
        .filter((buff) => buff.target.charId === "furina")
        .every((buff) => !buff.target.filter!.elements!.includes("Hydro"))
    ).toBe(true);
    const c6 = character("shenhe", 6, "press-10", ["zhongli", "yelan"]);
    const capped = c6.buffs.find(
      (buff) => buff.target.charId === "yelan" && buff.source.maxStacks
    )!;
    expect(capped.source.maxStacks).toBe(7);
    expect(capped.staticBuffs).toContainEqual({ key: "cd", value: 0.8 });
    const both = character("shenhe", 6, "both", ["zhongli", "yelan"]);
    const unlimited = both.buffs.filter(
      (buff) => buff.target.charId === "yelan" && buff.source.maxStacks == null
    );
    expect(unlimited).toHaveLength(1);
    expect(unlimited[0].staticBuffs).toEqual([{ key: "cd", value: 0.8 }]);
    expect(
      c6.buffs.find((buff) => buff.source.origin === "C4")!.staticBuffs
    ).toContainEqual({ key: "cr", value: 1 });
  });

  it("uses the damage zone and recipient declared by the preview clauses", () => {
    const keqing = character("keqing", 4, "", ["zhongli", "fischl"]);
    expect(
      keqing.buffs.find((buff) => buff.source.origin === "P2")!.staticBuffs
    ).toContainEqual({ key: "em", value: 80 });
    expect(
      keqing.buffs
        .filter((buff) => buff.source.origin === "P4")
        .flatMap((buff) => buff.staticBuffs)
    ).toEqual([
      { key: "baseDmg%", value: 0.5 },
      { key: "baseDmg%", value: 0.25 },
    ]);
    expect(
      keqing.buffs
        .filter((buff) => buff.target.charId)
        .map((buff) => buff.target.charId)
    ).toEqual(["keqing", "zhongli"]);

    const ganyu = character("ganyu", 1);
    const frostflake = ganyu.getFormulaEntry("ganyu-frostflake")!;
    expect(
      frostflake.parts[0].bespokeBuffs?.some(
        (buff) => buff.source.origin === "C1"
      ) ?? false
    ).toBe(false);
    expect(
      frostflake.parts[1].bespokeBuffs!.find(
        (buff) => buff.source.origin === "C1"
      )!.staticBuffs
    ).toContainEqual({ key: "dmg%", value: 0.6 });

    const zhongli = character("zhongli");
    const shred = zhongli.buffs.find(
      (buff) => buff.source.origin === "P4" && buff instanceof ScalingBuff
    )!;
    expect(
      shred.dynamicBuffs(new StatSheet([{ key: "hp", value: 20000 }]), [])[0]
        .value
    ).toBeCloseTo(0.1);
    expect(
      shred.dynamicBuffs(new StatSheet([{ key: "hp", value: 50000 }]), [])[0]
        .value
    ).toBeCloseTo(0.175);
    expect(shred.target.receiver).toBe("team");
  });

  it("keeps a real giant-icicle action without inventing its unknown rotation frequency", () => {
    const ganyu = character("ganyu", 0, "", ["zhongli", "keqing"]);
    const parts = ganyu.getFormulaEntry("ganyu-q-shard")!.parts;
    expect(parts).toHaveLength(1);
    expect(parts[0].hits ?? 1).toBe(1);
    expect(parts[0].formula.talentMultiplier).toBeCloseTo(7.5888);
    expect(ganyu.combo["ganyu-q-shard"]).toBe(0);
  });

  it("represents Hu Tao's first-three-charge Butterfly quota in both evaluators", () => {
    const build = new TeamBuild(
      [
        {
          charId: "hu_tao",
          weaponId: "staff_of_homa",
          charLevel: 90,
          constellation: 1,
          refinement: 1,
          artifactSet: null,
        },
        {
          charId: "zhongli",
          weaponId: "black_tassel",
          charLevel: 90,
          constellation: 0,
          refinement: 1,
          artifactSet: null,
        },
      ],
      { hu_tao: "low" }
    );
    const sheets = {
      hu_tao: new StatSheet([{ key: "atk", value: 500 }]),
      zhongli: new StatSheet([]),
    };
    const ctx: CalcContext = {
      enemyLevel: 100,
      enemyRes: 0.1,
      rollMultiplier: 1,
      substatBudget: "8_6",
    };
    const evaluate = (count: number) => {
      const combo = singleFormulaCombo("hu_tao", "hutao-charged");
      combo.lines[0].count = count;
      const activations = build.computeComboPartialBuffSpecs(
        combo.lines,
        sheets,
        ctx
      );
      const numeric = build.getComboDamageResult(
        combo,
        sheets,
        ctx,
        activations
      ).totalDamage;
      const compiled = compileComboTeamDamage(
        build,
        combo,
        "hu_tao",
        sheets,
        ctx,
        activations &&
          Object.fromEntries(
            Object.entries(activations).map(([index, value]) => [
              `line:${index}`,
              value,
            ])
          )
      );
      const vars = new Float64Array(compiled.numVars);
      for (const [id, sheet] of Object.entries(sheets)) {
        fillVarsFromSheet(
          sheet,
          compiled.varMapping,
          compiled.charIdxMap!.get(id)!,
          vars
        );
      }
      expect(compiled.evaluate(vars)).toBeCloseTo(numeric, 6);
      return numeric;
    };
    const base = build.getTeamStats(sheets, "hu_tao").hu_tao;
    const plainHit = build.catalog.formulaIndex
      .get("hutao-charged")!
      .parts[0].formula.calc(base, 90, ctx);
    expect(evaluate(9) - evaluate(3)).toBeCloseTo(plainHit * 6, 6);
    const n4 = character("hu_tao", 1, "low-n4");
    expect(
      n4.getFormulaEntry("hutao-charged")!.parts[0].bespokeBuffs![0]
    ).toBeInstanceOf(ScalingBuff);
    expect(
      (
        n4.getFormulaEntry("hutao-charged")!.parts[0]
          .bespokeBuffs![0] as ScalingBuff
      ).scale
    ).toBeCloseTo(4);
  });

  it("validates all new static buff/filter combinations", () => {
    for (const id of [
      "zhongli",
      "keqing",
      "ganyu",
      "xiao",
      "hu_tao",
      "yanfei",
      "chongyun",
      "yelan",
      "shenhe",
      "xianyun",
    ]) {
      const kit = character(id, 6);
      for (const buff of kit.buffs) {
        expect(() =>
          validateStatBuff(buff.staticBuffs, buff.target, buff.source)
        ).not.toThrow();
      }
    }
  });
});
