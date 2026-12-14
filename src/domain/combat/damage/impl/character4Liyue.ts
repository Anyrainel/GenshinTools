import { DirectFormula } from "../core/damageFormula";
import { CharacterBase } from "../core/implModel";
import { RegisterCharacter, resolveOption } from "../core/registry";
import { ScalingBuff, StatBuff } from "../core/statBuff";
import type { ComboTemplate, OptionDef } from "../types";
import { cbs } from "./helpers";

const qingpingOption = {
  label: { zh: "提子站场状态", en: "Capture Field State" },
  choices: [
    { value: "off", label: { zh: "后台提子", en: "Off-Field Captures" } },
    { value: "on", label: { zh: "场上提子", en: "On-Field Captures" } },
  ] as const,
} satisfies OptionDef;

@RegisterCharacter("qingping", qingpingOption)
class Qingping extends CharacterBase {
  private readonly offField =
    resolveOption(qingpingOption, this.option) === "off";

  get buffs() {
    // White pieces grant random stacks, but each kind is excluded at its cap.
    // Sustained on/off-field attacks can therefore fill all three kinds.
    const stacks = this.teamMeta.hasAccord() ? 6 : 4;
    const value = stacks * 0.04 * (this.constellation >= 6 ? 1.5 : 1);
    const entries = [
      { key: "dmg%" as const, value },
      { key: "cr" as const, value },
      { key: "er" as const, value },
    ];
    const buffs = [
      new StatBuff(cbs(this, "P1", ["E"]), { receiver: "self" }, entries),
    ];
    if (this.constellation >= 2) {
      buffs.push(
        new StatBuff(cbs(this, "C2", ["E"]), { receiver: "self" }, [
          { key: "dmg%", value: 0.75 },
        ])
      );
    }
    if (this.teamMeta.hasGrandAccord()) {
      for (const charId of this.teamMeta.characters.filter(
        (id) => id !== this.charId && this.teamMeta.isEnlightened(id)
      )) {
        buffs.push(
          new StatBuff(
            cbs(this, "P4", ["E", "Q"]),
            { receiver: "other", charId },
            entries.map(({ key, value: amount }) => ({
              key,
              value: amount * 0.75,
            }))
          )
        );
      }
    }
    return buffs;
  }

  protected readonly formulaMap = {
    "qingping-normal": {
      label: { zh: "普攻三段", en: "Normal N3" },
      parts: [1, 2, 3].map((stage) => ({
        formula: new DirectFormula(this.param("A", stage), {
          element: "Cryo",
          ability: "normal",
          reaction: "none",
        }),
      })),
    },
    "qingping-charge": {
      label: { zh: "重击", en: "Charged Attack" },
      parts: [
        {
          formula: new DirectFormula(this.param("A", 4), {
            element: "Cryo",
            ability: "charge",
            reaction: "none",
          }),
        },
      ],
    },
    "qingping-plunge-high": {
      label: { zh: "高空下落", en: "High Plunge" },
      parts: [
        {
          formula: new DirectFormula(this.param("A", 7), {
            element: "Cryo",
            ability: "plunge",
            reaction: "none",
          }),
        },
      ],
    },
    "qingping-skill": {
      label: { zh: "E伤害", en: "E Skill" },
      parts: [
        {
          formula: new DirectFormula(this.param("E", 1), {
            element: "Cryo",
            ability: "skill",
            reaction: "none",
          }),
        },
      ],
    },
    "qingping-capture": {
      label: { zh: "E提子", en: "E Capture" },
      parts: [
        {
          formula: new DirectFormula(this.param("E", 2), {
            element: "Cryo",
            ability: "skill",
            reaction: "none",
          }),
          offField: this.offField,
          bespokeBuffs: [
            // One Black Piece per enemy per field. Count only one target.
            new ScalingBuff(
              { ...cbs(this, "E", ["E"]), maxStacks: 1 },
              { receiver: "self", filter: { abilities: ["skill"] } },
              [],
              "atk",
              "baseDmg",
              this.param("E", 3)
            ),
            // P2 replaces the next Capture's base multiplier with 444% ATK;
            // the separate Black Stone bonus still adds to that base.
            // It does not add another 444% to every Capture in the rotation.
            new ScalingBuff(
              { ...cbs(this, "P2", ["Q"]), maxStacks: 1 },
              { receiver: "self", filter: { abilities: ["skill"] } },
              [],
              "atk",
              "baseDmg",
              4.44 - this.param("E", 2)
            ),
          ],
        },
      ],
    },
    "qingping-burst": {
      label: { zh: "Q伤害", en: "Q Burst" },
      parts: [
        {
          formula: new DirectFormula(this.param("Q", 1), {
            element: "Cryo",
            ability: "burst",
            reaction: "none",
          }),
        },
      ],
    },
  };

  protected override get comboDescriptor(): ComboTemplate {
    const duration = this.constellation >= 1 ? 21 : 15;
    // Sustained hits from both source-defined streams: one on-field White
    // Piece per 1.5s, one off-field per 1s, plus Q and C1's extra pieces.
    // Capture consumes four pieces. Players can edit the event count for a
    // rotation without continuous attacks from both field states.
    const whitePieces =
      Math.floor(duration / 1.5) +
      Math.floor(duration / 1) +
      this.param("Q", 2) +
      (this.constellation >= 1 ? Math.floor(duration / 3) : 0);
    return [
      { id: "qingping-skill", count: 1 },
      { id: "qingping-burst", count: 1 },
      { id: "qingping-normal", count: this.offField ? 0 : 3 },
      { id: "qingping-capture", count: Math.floor(whitePieces / 4) },
    ];
  }
}

@RegisterCharacter("lan_yan")
class LanYan extends CharacterBase {
  get buffs() {
    const absorbElements = ["Pyro", "Hydro", "Cryo", "Electro"] as const;
    const teamElements = new Set(Object.values(this.teamMeta.elements));
    const presentAbsorbElements = absorbElements.filter((el) =>
      teamElements.has(el)
    );
    const buffs: InstanceType<typeof StatBuff | typeof ScalingBuff>[] = [
      // C4: After Q, team EM +60 for 12s
      ...(this.constellation >= 4
        ? [
            new StatBuff(cbs(this, "C4", ["Q"]), { receiver: "team" }, [
              { key: "em", value: 60 },
            ]),
          ]
        : []),
      // P2: E DMG boosted by EM×309%
      new ScalingBuff(
        cbs(this, "P2", ["E"]),
        { receiver: "selfOnField", filter: { abilities: ["skill"] } },
        [],
        "em",
        "baseDmg",
        3.09
      ),
      // P2: Q DMG boosted by EM×774%
      new ScalingBuff(
        cbs(this, "P2", ["Q"]),
        { receiver: "selfOnField", filter: { abilities: ["burst"] } },
        [],
        "em",
        "baseDmg",
        7.74
      ),
    ];
    // P1: E Elemental Absorption → ring deals additional 50% DMG in that element (Skill DMG)
    // Absorption can only be Pyro/Hydro/Cryo/Electro; model for each present in team
    for (const el of presentAbsorbElements) {
      buffs.push(
        new StatBuff(
          cbs(this, "P1", ["E"]),
          {
            receiver: "selfOnField",
            filter: { abilities: ["skill"], elements: [el] },
          },
          [{ key: "baseDmg%", value: 0.5 }]
        )
      );
    }
    return buffs;
  }

  // E ring: Lv10 173.3%, Lv13 (C3+) 204.5%; hits 2 per ring
  // C1 adds a second Feathermoon Ring, doubling hits. C6 grants an extra E charge.
  // Q: Lv10 433.9% ×3 hits, Lv13 (C5+) 512.3% ×3 hits
  protected readonly formulaMap = (() => {
    // C1: 2 charges of E, but each cast still hit 1 time
    // E: propagate to 2 additional targets, but we simulate single target damage, so hit is 1
    return {
      "lanyan-skill": {
        label: { zh: "E伤害", en: "E Skill" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), {
              element: "Anemo",
              ability: "skill",
              reaction: "none",
            }),
            hits: 1,
          },
        ],
      },
      "lanyan-burst": {
        label: { zh: "Q伤害×3", en: "Q (×3)" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Anemo",
              ability: "burst",
              reaction: "none",
            }),
            hits: 3,
          },
        ],
      },
    };
  })();

  // Rotation: E > Q (Anemo VV support)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "lanyan-skill", count: 1 },
      { id: "lanyan-burst", count: 1 },
    ];
  }
}

const gamingOption = {
  label: { zh: "嘉明HP状态", en: "Gaming HP" },
  choices: [
    { value: "above-50", label: { zh: "HP ≥ 50%", en: "HP ≥ 50%" } },
    { value: "below-50", label: { zh: "HP < 50%", en: "HP < 50%" } },
  ] as const,
} satisfies OptionDef;

@RegisterCharacter("gaming", gamingOption)
class Gaming extends CharacterBase {
  private readonly o = resolveOption(gamingOption, this.option);

  readonly buffs = [
    // P2: At ≥50% HP, Charmed Cloudstrider DMG +20%
    ...(this.o === "above-50"
      ? [
          new StatBuff(
            cbs(this, "P2", ["E"]),
            { receiver: "selfOnField", filter: { abilities: ["plunge"] } },
            [{ key: "dmg%", value: 0.2 }]
          ),
        ]
      : []),
    // C2: Healing overflow → ATK +20%
    ...(this.constellation >= 2 && this.teamMeta.hasHealer()
      ? [
          new StatBuff(cbs(this, "C2", ["heal"]), { receiver: "selfOnField" }, [
            { key: "atk%", value: 0.2 },
          ]),
        ]
      : []),
    // C6: E plunge CR +20%, CD +40%
    ...(this.constellation >= 6
      ? [
          new StatBuff(
            cbs(this, "C6", []),
            { receiver: "selfOnField", filter: { abilities: ["plunge"] } },
            [
              { key: "cr", value: 0.2 },
              { key: "cd", value: 0.4 },
            ]
          ),
        ]
      : []),
  ];

  // E Charmed Cloudstrider: Lv10 414.7%, Lv13 (C3+) 489.6% (Pyro plunge)
  // Q Man Chai Smash: Lv10 666.7%, Lv13 (C5+) 787.1% (Pyro burst)
  protected readonly formulaMap = (() => {
    return {
      "gaming-cloudstrider": {
        label: { zh: "下落", en: "Plunge" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), {
              element: "Pyro",
              ability: "plunge",
              reaction: "none",
            }),
          },
        ],
      },
      "gaming-burst-manchai": {
        label: { zh: "Q伤害", en: "Q" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Pyro",
              ability: "burst",
              reaction: "none",
            }),
          },
        ],
      },
    };
  })();

  // Rotation: Q > 5×E plunge (Pyro plunge carry, ~12s Q window)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "gaming-cloudstrider", count: 5 },
      { id: "gaming-burst-manchai", count: 1 },
    ];
  }
}

@RegisterCharacter("yaoyao")
class Yaoyao extends CharacterBase {
  readonly buffs = (() => {
    const buffs: StatBuff[] = [];

    if (this.constellation >= 1) {
      // C1: Active characters in radish AoE gain 15% Dendro DMG Bonus
      buffs.push(
        new StatBuff(cbs(this, "C1", ["E"]), { receiver: "teamOnField" }, [
          { key: "dendro%", value: 0.15 },
        ])
      );
    }
    if (this.constellation >= 4) {
      // C4: 0.3% of Max HP -> EM (max 120)
      buffs.push(
        new ScalingBuff(
          cbs(this, "C4", ["E", "Q"]),
          { receiver: "self" },
          [],
          "hp",
          "em",
          0.003,
          120
        )
      );
    }

    return buffs;
  })();

  // E Radish Lv10: 53.9%, Lv13 (C3+): 63.6%
  // Q Initial Lv10: 206.2%, Lv13 (C5+): 243.4%
  // Q Radish Lv10: 129.9%, Lv13 (C5+): 153.3%
  protected readonly formulaMap = (() => {
    const dendroSkill = {
      element: "Dendro" as const,
      ability: "skill" as const,
      reaction: "none" as const,
    };
    const dendroBurst = {
      element: "Dendro" as const,
      ability: "burst" as const,
      reaction: "none" as const,
    };

    // E: Yuegui Throwing Mode — 10 normal radish throws over 10s (1/sec)
    // C6: every 2 normal throws also releases a Mega Radish (max 2 per Yuegui).
    // The Mega Radishes are *additional* throws, not replacements — keep all 10
    // normal White Jade Radish hits and add 2 Mega Radish hits (75% ATK).
    return {
      "yaoyao-skill": {
        label: { zh: "E伤害", en: "E" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), dendroSkill),
            hits: 10,
            offField: true,
          },
          ...(this.constellation >= 6
            ? [
                {
                  formula: new DirectFormula(0.75, dendroSkill),
                  hits: 2,
                  offField: true,
                },
              ]
            : []),
        ],
      },
      // Q: initial burst hit + ~5 radishes from Jumping Mode Yuegui (unaffected by C6)
      // + P1 Starscatter: while moving during Adeptal Legacy, Yaoyao throws 1 extra
      //   White Jade Radish every 0.6s. Q lasts ~5s, so up to ~8 extra throws if she
      //   keeps moving (all Adeptal Legacy radish DMG counts as Burst DMG).
      "yaoyao-burst": {
        label: { zh: "Q伤害", en: "Q Burst" },
        parts: [
          { formula: new DirectFormula(this.param("Q", 4), dendroBurst) },
          {
            formula: new DirectFormula(this.param("Q", 1), dendroBurst),
            hits: 5,
            offField: true,
          },
          {
            formula: new DirectFormula(this.param("Q", 1), dendroBurst),
            hits: 8,
            offField: true,
          },
        ],
      },
    };
  })();

  // Rotation: E + Q (Dendro healer/support, minimal field time)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "yaoyao-skill", count: 1 },
      { id: "yaoyao-burst", count: 1 },
    ];
  }
}

@RegisterCharacter("xiangling")
class Xiangling extends CharacterBase {
  readonly buffs = (() => {
    const buffs: StatBuff[] = [
      // P2: Pick up chili pepper → +10% ATK
      new StatBuff(cbs(this, "P2", ["E"]), { receiver: "teamOnField" }, [
        { key: "atk%", value: 0.1 },
      ]),
    ];

    // C1: Guoba reduces Pyro RES by 15%
    if (this.constellation >= 1) {
      buffs.push(
        new StatBuff(
          cbs(this, "C1", ["E"]),
          { receiver: "team", filter: { elements: ["Pyro"] } },
          [{ key: "resReduction%", value: 0.15 }]
        )
      );
    }
    // C6: +15% Pyro DMG during Pyronado
    if (this.constellation >= 6) {
      buffs.push(
        new StatBuff(cbs(this, "C6", ["Q"]), { receiver: "team" }, [
          { key: "pyro%", value: 0.15 },
        ])
      );
    }

    return buffs;
  })();

  // Pyronado Swings Lv10: 130%, 158%, 197%; Lv13: 153%, 187%, 233%
  // Pyronado tick: 202% (Lv10) / 238% (Lv13)
  // C0-C3 Duration 10s: ~10 ticks; C4+ Duration 14s: ~14 ticks
  protected readonly formulaMap = (() => {
    const pyroTag = {
      element: "Pyro" as const,
      ability: "burst" as const,
      reaction: "none" as const,
    };

    return {
      "xiangling-guoba": {
        label: { zh: "E 锅巴喷火", en: "E Guoba Flame" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), {
              element: "Pyro",
              ability: "skill",
              reaction: "none",
            }),
            offField: true,
          },
        ],
      },
      "xiangling-pyronado-swing": {
        label: { zh: "Q 三段挥舞", en: "Q Swings" },
        parts: [
          { formula: new DirectFormula(this.param("Q", 1), pyroTag) },
          { formula: new DirectFormula(this.param("Q", 2), pyroTag) },
          { formula: new DirectFormula(this.param("Q", 3), pyroTag) },
        ],
      },
      "xiangling-pyronado-tick": {
        label: { zh: "Q 旋火轮", en: "Q Pyronado" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 4), pyroTag),
            offField: true,
          },
        ],
      },
    };
  })();

  // Rotation: E > Q (off-field Pyronado sub-DPS)
  // C0-C3: ~10 ticks; C4+: ~14 ticks
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "xiangling-guoba", count: 4 },
      { id: "xiangling-pyronado-swing", count: 1 },
      {
        id: "xiangling-pyronado-tick",
        count: 10,
        bonus: [{ minC: 4, delta: 4 }],
      },
    ];
  }
}

const chongyunOption = {
  label: { zh: "敌人HP状态", en: "Enemy HP" },
  choices: [
    { value: "lower", label: { zh: "HP% < 重云", en: "HP% < Chongyun" } },
    { value: "higher", label: { zh: "HP% ≥ 重云", en: "HP% >= Chongyun" } },
  ] as const,
} satisfies OptionDef;

@RegisterCharacter("chongyun", chongyunOption)
class Chongyun extends CharacterBase {
  private readonly o = resolveOption(chongyunOption, this.option);
  private readonly enlightened = this.teamMeta.isEnlightened(this.charId);
  private readonly accord = this.enlightened && this.teamMeta.hasAccord();

  readonly buffs = [
    // P1: Sword, Claymore, Polearm chars in E field get Normal ATK SPD +8%
    // Catalyst/bow teammates do not benefit — emit per-charId buffs filtered by weapon type.
    ...Object.entries(this.teamMeta.weaponTypes)
      .filter(
        ([, wt]) => wt === "Sword" || wt === "Claymore" || wt === "Polearm"
      )
      .map(
        ([cid]) =>
          new StatBuff(
            cbs(this, "P1", ["E"]),
            {
              receiver: "teamOnField",
              charId: cid,
              filter: { abilities: ["normal"] },
            },
            [{ key: "atkSpd%", value: 0.08 }]
          )
      ),
    // P2: After E field disappears, enemies' Cryo RES -10% for 8s
    new StatBuff(
      cbs(this, "P2", ["E"]),
      { receiver: "team", filter: { elements: ["Cryo"] } },
      [{ key: "resReduction%", value: 0.1 }]
    ),
    // C6: Q deals +15% DMG to enemies with lower HP% than Chongyun
    ...(this.constellation >= 6 && this.o === "lower"
      ? [
          new StatBuff(
            cbs(this, "C6", ["Q"]),
            { receiver: "selfOnField", filter: { abilities: ["burst"] } },
            [{ key: "dmg%", value: 0.15 }]
          ),
        ]
      : []),
    ...(this.enlightened && this.teamMeta.hasGrandAccord()
      ? [
          new StatBuff(
            cbs(this, "P4", ["E", "Q"]),
            { receiver: "self", filter: { abilities: ["skill"] } },
            [{ key: "dmg%", value: 1 }]
          ),
        ]
      : []),
    ...(this.accord && this.constellation >= 6
      ? [
          new StatBuff(cbs(this, "C6", ["E", "Q"]), { receiver: "self" }, [
            { key: "cd", value: 0.6 },
          ]),
        ]
      : []),
  ];

  protected readonly formulaMap = (() => {
    // E: Lv10 310%, Lv13 (C5+) 366%
    const eMult = this.param("E", 1);
    const blades = this.constellation >= 6 ? 4 : 3;
    return {
      "chongyun-skill": {
        label: { zh: "E伤害", en: "E" },
        parts: [
          {
            formula: new DirectFormula(eMult, {
              element: "Cryo",
              ability: "skill",
              reaction: "none",
            }),
          },
        ],
      },
      "chongyun-normal": {
        label: { zh: "普通攻击一套", en: "Normal Attack String" },
        parts: [1, 2, 3, 4].map((index) => ({
          formula: new DirectFormula(this.param("A", index), {
            element: "Physical",
            ability: "normal",
            reaction: "none",
          }),
        })),
      },
      "chongyun-enlightened-blade": {
        label: { zh: "启玄协同灵刃", en: "Enlightened Spirit Blade" },
        when: this.accord,
        // A proc, not one per normal hit: the source imposes a 3s cooldown.
        // The existing E/Q support rotation contains no normal/charged hits.
        parts: [
          {
            formula: new DirectFormula(eMult * 0.4, {
              element: "Cryo",
              ability: "skill",
              reaction: "none",
            }),
          },
        ],
      },
      "chongyun-p2": {
        // P2: When E field disappears, a spirit blade strikes for 100% of E Skill DMG (Cryo)
        label: { zh: "P2 追冰剑诀", en: "Rimechaser Blade (P2)" },
        parts: [
          {
            formula: new DirectFormula(eMult, {
              element: "Cryo",
              ability: "skill",
              reaction: "none",
            }),
            offField: true,
          },
        ],
      },
      "chongyun-c1-blades": {
        // C1: Last hit of Normal combo releases 3 ice blades, each 50% ATK Cryo DMG
        label: { zh: "普攻冰刃×3", en: "Normal Blades×3" },
        minC: 1,
        parts: [
          {
            formula: new DirectFormula(0.5, {
              element: "Cryo",
              ability: "normal",
              reaction: "none",
            }),
            hits: 3,
          },
        ],
      },
      "chongyun-burst": {
        label: { zh: "Q伤害×3", en: "Q (×3/4)" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Cryo",
              ability: "burst",
              reaction: "none",
            }),
            hits: blades,
          },
        ],
      },
    };
  })();

  // Rotation: E > Q (Cryo sub-DPS nuke, blades baked into Q)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "chongyun-skill", count: 1 },
      { id: "chongyun-p2", count: 1 },
      { id: "chongyun-burst", count: 1 },
    ];
  }
}

@RegisterCharacter("xinyan")
class Xinyan extends CharacterBase {
  readonly buffs = (() => {
    const buffs: StatBuff[] = [
      // P2: Shield grants Physical DMG +15%
      new StatBuff(cbs(this, "P2", ["E"]), { receiver: "teamOnField" }, [
        { key: "phys%", value: 0.15 },
      ]),
    ];

    if (this.constellation >= 1) {
      // C1: After CRIT, Normal/Charged ATK SPD +12% for 5s
      buffs.push(
        new StatBuff(
          cbs(this, "C1", ["normal", "charge"]),
          {
            receiver: "selfOnField",
            filter: { abilities: ["normal", "charge"] },
          },
          [{ key: "atkSpd%", value: 0.12 }]
        )
      );
    }
    if (this.constellation >= 2) {
      // C2: Riff Revolution physical DMG gains +100% CRIT Rate
      buffs.push(
        new StatBuff(
          cbs(this, "C2", ["Q"]),
          {
            receiver: "selfOnField",
            filter: { abilities: ["burst"], elements: ["Physical"] },
          },
          [{ key: "cr", value: 1.0 }]
        )
      );
    }
    if (this.constellation >= 4) {
      // C4: E Swing decreases Physical RES by 15%
      buffs.push(
        new StatBuff(
          cbs(this, "C4", ["E"]),
          { receiver: "team", filter: { elements: ["Physical"] } },
          [{ key: "resReduction%", value: 0.15 }]
        )
      );
    }
    // C6 ATK bonus is handled via DirectFormula extraTerm below

    return buffs;
  })();

  // E Swing DMG Lv10: 305%, Lv13 (C3+): 360%
  // CA Cyclic DMG Lv10: 123.6%
  // Q Skill DMG Lv10: 613%, Lv13 (C5+): 724%
  protected readonly formulaMap = (() => {
    const caMult = this.param("A", 5);

    // C6: CA gains ATK equal to 50% of DEF
    const caExtraTerm =
      this.constellation >= 6
        ? { key: "def" as const, multiplier: caMult * 0.5 }
        : undefined;

    return {
      "xinyan-skill": {
        label: { zh: "E伤害", en: "E" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), {
              element: "Pyro",
              ability: "skill",
              reaction: "none",
            }),
          },
        ],
      },
      "xinyan-charge": {
        label: { zh: "重击循环", en: "CA Cyclic" },
        parts: [
          {
            formula: new DirectFormula(
              caMult,
              { element: "Physical", ability: "charge", reaction: "none" },
              "atk",
              caExtraTerm
            ),
          },
        ],
      },
      "xinyan-burst": {
        label: { zh: "Q伤害", en: "Q" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Physical",
              ability: "burst",
              reaction: "none",
            }),
          },
        ],
      },
    };
  })();

  // Rotation: E > Q > 5×CA (physical carry with shield)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "xinyan-skill", count: 1 },
      { id: "xinyan-burst", count: 1 },
      { id: "xinyan-charge", count: 5 },
    ];
  }
}

@RegisterCharacter("xingqiu")
class Xingqiu extends CharacterBase {
  readonly buffs = (() => {
    const buffs: StatBuff[] = [
      // P2: Xingqiu gains a 20% Hydro DMG Bonus (permanent passive)
      new StatBuff(cbs(this, "P2", []), { receiver: "self" }, [
        { key: "hydro%", value: 0.2 },
      ]),
    ];

    // C2: Rain Swords decrease enemies' Hydro RES by 15%
    if (this.constellation >= 2) {
      buffs.push(
        new StatBuff(
          cbs(this, "C2", ["Q"]),
          { receiver: "team", filter: { elements: ["Hydro"] } },
          [{ key: "resReduction%", value: 0.15 }]
        )
      );
    }

    if (this.constellation >= 4) {
      // C4: During Q, E DMG +50% ("画雨笼山造成的伤害提升50%")
      // baseDmg% intentional: early character wording uses 伤害提升 but in-game
      // testing confirms additive baseDmg% behavior, not multiplicative dmg%.
      buffs.push(
        new StatBuff(
          cbs(this, "C4", ["Q"]),
          { receiver: "selfOnField", filter: { abilities: ["skill"] } },
          [{ key: "baseDmg%", value: 0.5 }]
        )
      );
    }

    return buffs;
  })();

  // E Skill (Lv10): 302% + 344%; (Lv13 C5+): 357% + 406%
  // Raincutter Sword Rain DMG (Lv10): 97.7%
  // Raincutter Sword Rain DMG (Lv13 C3+): 115.3%
  protected readonly formulaMap = (() => {
    const hydroSkillTag = {
      element: "Hydro" as const,
      ability: "skill" as const,
      reaction: "none" as const,
    };

    return {
      "xingqiu-skill": {
        label: { zh: "E伤害", en: "E (2 hits)" },
        parts: [
          { formula: new DirectFormula(this.param("E", 1), hydroSkillTag) },
          { formula: new DirectFormula(this.param("E", 2), hydroSkillTag) },
        ],
      },
      "xingqiu-burst-tick": {
        label: { zh: "Q剑雨(单次)", en: "Q Sword Rain (×1)" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Hydro",
              ability: "burst",
              reaction: "none",
            }),
            offField: true,
          },
        ],
      },
    };
  })();

  // Rotation: EQ, then drive Rainbow Bladework with Normal Attacks for the full
  // burst duration. Each Normal Attack proc fires a sword rain *wave*, and each
  // wave is multiple sword hits (the talent's single Sword Rain DMG value per
  // sword). The standard wave pattern delivers ~2 swords per proc; across a full
  // Guhua combo cycle this works out to ~21 sword rain hits per burst (best-
  // estimate, matches community/KQM full-uptime models — not frame-verified).
  // C6: every 2 sword rain attacks greatly enhances the next (3rd) wave, which
  // fires additional swords — roughly +6 extra sword hits over the burst.
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "xingqiu-skill", count: 1 },
      { id: "xingqiu-burst-tick", count: 21, bonus: [{ minC: 6, delta: 6 }] },
    ];
  }
}

const yanfeiOption = {
  label: { zh: "敌人HP状态", en: "Enemy HP" },
  choices: [
    { value: "below-50", label: { zh: "HP < 50%", en: "HP < 50%" } },
    { value: "above-50", label: { zh: "HP ≥ 50%", en: "HP ≥ 50%" } },
  ] as const,
} satisfies OptionDef;

@RegisterCharacter("yanfei", yanfeiOption)
class Yanfei extends CharacterBase {
  private readonly o = resolveOption(yanfeiOption, this.option);
  private readonly enlightened = this.teamMeta.isEnlightened(this.charId);
  private readonly accord = this.enlightened && this.teamMeta.hasAccord();

  readonly buffs = (() => {
    const maxSeals = this.constellation >= 6 ? 4 : 3;
    const buffs: StatBuff[] = [
      // P1: Each consumed Scarlet Seal grants 5% Pyro DMG Bonus (assuming max seals used)
      new StatBuff(cbs(this, "P1", ["charge"]), { receiver: "selfOnField" }, [
        { key: "pyro%", value: 0.05 * maxSeals },
      ]),
    ];

    // Q: Brilliance grants Charged Attack DMG bonus
    // Lv10: 54%, Lv13 (C5+): 62%
    buffs.push(
      new StatBuff(
        cbs(this, "Q", ["Q"]),
        { receiver: "selfOnField", filter: { abilities: ["charge"] } },
        [{ key: "dmg%", value: this.param("Q", 2) }]
      )
    );

    if (this.constellation >= 2 && this.o === "below-50") {
      // C2: CA CRIT Rate +20% vs enemies below 50% HP
      buffs.push(
        new StatBuff(
          cbs(this, "C2", ["charge"]),
          { receiver: "selfOnField", filter: { abilities: ["charge"] } },
          [{ key: "cr", value: 0.2 }]
        )
      );
    }
    if (this.accord) {
      buffs.push(
        new StatBuff(
          cbs(this, "P4", ["charge"]),
          { receiver: "selfOnField", filter: { abilities: ["charge"] } },
          [
            { key: "baseDmg%", value: 1.4 },
            { key: "pyro%", value: 0.2 },
          ]
        )
      );
    }
    if (this.enlightened && this.teamMeta.hasGrandAccord()) {
      buffs.push(
        new StatBuff(cbs(this, "P4", ["E", "Q"]), { receiver: "self" }, [
          { key: "pyro%", value: 0.3 },
        ])
      );
    }
    if (this.enlightened && this.constellation >= 6) {
      buffs.push(
        new StatBuff(
          cbs(this, "C6", ["charge"]),
          { receiver: "selfOnField", filter: { abilities: ["charge"] } },
          [{ key: "cr", value: maxSeals * 0.05 }]
        )
      );
    }
    return buffs;
  })();

  // E Lv10: 305%, Lv13 (C3+): 360%
  // Q Lv10: 328%, Lv13 (C5+): 388%
  // CA Max Seals Lv10: 245% (3 seals), 273% (4 seals)
  protected readonly formulaMap = (() => {
    return {
      "yanfei-charge": {
        label: {
          zh: "重击",
          en: "CA",
        },
        parts: [
          {
            formula: new DirectFormula(
              this.param("A", this.constellation >= 6 ? 8 : 7),
              {
                element: "Pyro",
                ability: "charge",
                reaction: "none",
              }
            ),
          },
          // P2: CA CRIT hit deals extra 80% ATK as CA DMG
          {
            formula: new DirectFormula(0.8, {
              element: "Pyro",
              ability: "charge",
              reaction: "none",
            }),
          },
        ],
      },
      "yanfei-skill": {
        label: { zh: "E伤害", en: "E Skill" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 1), {
              element: "Pyro",
              ability: "skill",
              reaction: "none",
            }),
          },
        ],
      },
      "yanfei-burst": {
        label: { zh: "Q伤害", en: "Q Burst" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Pyro",
              ability: "burst",
              reaction: "none",
            }),
          },
        ],
      },
    };
  })();

  // Rotation: E > Q > 6×N3C (Pyro on-field carry, vape)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "yanfei-skill", count: 2 },
      { id: "yanfei-burst", count: 1 },
      { id: "yanfei-charge", count: 6 },
    ];
  }
}

@RegisterCharacter("beidou")
class Beidou extends CharacterBase {
  private readonly radianceOn =
    this.teamMeta.getRadianceState(this.charId) === "stellarConduct";

  readonly buffs = (() => {
    const buffs: InstanceType<typeof StatBuff>[] = [
      // P2: After max-counter E, Normal/Charged DMG +15% and ATK SPD +15% for 10s
      new StatBuff(
        cbs(this, "P2", ["E"]),
        {
          receiver: "selfOnField",
          filter: { abilities: ["normal", "charge"] },
        },
        [
          { key: "dmg%", value: 0.15 },
          { key: "atkSpd%", value: 0.15 },
        ]
      ),
    ];

    if (this.constellation >= 6) {
      // C6: During Q, enemies' Electro RES -15%
      buffs.push(
        new StatBuff(
          cbs(this, "C6", ["Q"]),
          { receiver: "team", filter: { elements: ["Electro"] } },
          [{ key: "resReduction%", value: 0.15 }]
        )
      );

      if (this.radianceOn) {
        // C6 Radiance: Cryo RES -15% and active character EM +200 while Q active
        buffs.push(
          new StatBuff(
            cbs(this, "C6", ["Q"]),
            { receiver: "team", filter: { elements: ["Cryo"] } },
            [{ key: "resReduction%", value: 0.15 }]
          ),
          new StatBuff(cbs(this, "C6", ["Q"]), { receiver: "teamOnField" }, [
            { key: "em", value: 200 },
          ])
        );
      }
    }

    return buffs;
  })();

  protected readonly formulaMap = (() => {
    const electroSkillTag = {
      element: "Electro" as const,
      ability: "skill" as const,
      reaction: "none" as const,
    };
    const electroBurstTag = {
      element: "Electro" as const,
      ability: "burst" as const,
      reaction: "none" as const,
    };
    return {
      "beidou-skill-counter": {
        label: { zh: "E(满格反击)", en: "E Full Counter" },
        parts: [
          {
            formula: new DirectFormula(
              this.param("E", 3) + 2 * this.param("E", 4),
              electroSkillTag
            ),
          },
        ],
      },
      "beidou-burst-initial": {
        label: { zh: "Q技能伤害", en: "Q Skill DMG" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), electroBurstTag),
          },
        ],
      },
      "beidou-burst-lightning": {
        label: { zh: "Q闪雷", en: "Q Lightning" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 2), electroBurstTag),
            offField: true,
          },
        ],
      },
    };
  })();

  // Rotation: E counter > Q (~10 lightning discharges over 15s, 1/sec)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "beidou-skill-counter", count: 1 },
      { id: "beidou-burst-initial", count: 1 },
      { id: "beidou-burst-lightning", count: 10 },
    ];
  }
}

@RegisterCharacter("ningguang")
class Ningguang extends CharacterBase {
  readonly buffs = [
    // P2: Passing through Jade Screen → Geo DMG +12% (only on-field character walks through)
    new StatBuff(
      cbs(this, "P2", ["E"]),
      { receiver: "teamOnField", filter: { elements: ["Geo"] } },
      [{ key: "geo%", value: 0.12 }]
    ),
  ];

  // E: Lv10 415%, Lv13 (C5+) 490%
  // Q: 12 gems Lv10 157%×12 = 1884%, Lv13 (C3+) 185%×12 = 2220%
  protected readonly formulaMap = (() => {
    const geoCharge = {
      element: "Geo" as const,
      ability: "charge" as const,
      reaction: "none" as const,
    };
    // Star Jades fired with a Charged Attack: C6 grants 7 Star Jades on Q cast.
    // Without C6, the count depends on the Normal Attack build-up (1 Star Jade
    // per Normal Attack hit) — model a typical 3-NA build-up before charging.
    const starJades = this.constellation >= 6 ? 7 : 3;
    return {
      "ningguang-skill": {
        label: { zh: "E伤害", en: "E" },
        parts: [
          {
            formula: new DirectFormula(this.param("E", 2), {
              element: "Geo",
              ability: "skill",
              reaction: "none",
            }),
          },
        ],
      },
      // Charged Attack (giant gem) + all held Star Jades fired at once.
      "ningguang-charge": {
        label: { zh: "重击+星璇", en: "Charged + Star Jades" },
        parts: [
          { formula: new DirectFormula(this.param("A", 2), geoCharge) },
          {
            formula: new DirectFormula(this.param("A", 3), geoCharge),
            hits: starJades,
          },
        ],
      },
      "ningguang-burst": {
        label: { zh: "Q伤害×12", en: "Q (×12)" },
        parts: [
          {
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Geo",
              ability: "burst",
              reaction: "none",
            }),
            hits: 12,
          },
        ],
      },
    };
  })();

  // Rotation: E > Q > Charged Attack (Geo burst DPS, gems baked into Q ×12,
  // Star Jades fired with the Charged Attack)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "ningguang-skill", count: 2 },
      { id: "ningguang-burst", count: 1 },
      { id: "ningguang-charge", count: 1 },
    ];
  }
}

@RegisterCharacter("yun_jin")
class YunJin extends CharacterBase {
  readonly buffs = (() => {
    const qBaseScale = this.param("Q", 2);

    const elements = new Set(Object.values(this.teamMeta.elements));
    const count = elements.size;
    const p2Scales = [0, 0.025, 0.05, 0.075, 0.115];
    const p2Scale = p2Scales[Math.min(count, 4)] ?? 0;

    const totalQScale = qBaseScale + p2Scale;

    const buffs: StatBuff[] = [];

    // Q + P2: Adds Base DMG based on Yun Jin's DEF to team's Normal Attacks
    // Trigger Quota: 30 per character, independently counted
    // ("队伍中具有「飞云旗阵」的角色，其生效次数单独计算")
    for (const charId of Object.keys(this.teamMeta.elements)) {
      buffs.push(
        new ScalingBuff(
          { ...cbs(this, "P2", ["Q"]), maxStacks: 30 },
          { receiver: "team", charId, filter: { abilities: ["normal"] } },
          [],
          "def",
          "baseDmg",
          totalQScale
        )
      );
    }

    if (this.constellation >= 2) {
      // C2: +15% Normal Attack DMG to team
      buffs.push(
        new StatBuff(
          cbs(this, "C2", ["Q"]),
          { receiver: "team", filter: { abilities: ["normal"] } },
          [{ key: "dmg%", value: 0.15 }]
        )
      );
    }
    if (
      this.constellation >= 4 &&
      (this.teamMeta.hasReaction("crystallize") ||
        this.teamMeta.hasReaction("lunarCrystallize"))
    ) {
      // C4: Crystallize/Lunar-Crystallize grants +20% DEF
      buffs.push(
        new StatBuff(
          cbs(this, "C4", ["crystallize", "lunarCrystallize"]),
          { receiver: "self" },
          [{ key: "def%", value: 0.2 }]
        )
      );
    }
    if (this.constellation >= 6) {
      // C6: Normal ATK SPD +12% under Q
      buffs.push(
        new StatBuff(
          cbs(this, "C6", ["Q"]),
          { receiver: "team", filter: { abilities: ["normal"] } },
          [{ key: "atkSpd%", value: 0.12 }]
        )
      );
    }
    return buffs;
  })();

  // E Press DMG Lv10: 268.4% DEF, Lv13: 316.9% DEF
  // E Charge 1 DMG Lv10: 469.7% DEF, Lv13: 554.5% DEF
  // E Charge 2 DMG Lv10: 671.0% DEF, Lv13: 792.2% DEF
  // Q Skill DMG Lv10: 439%, Lv13: 518%
  protected readonly formulaMap = (() => {
    return {
      "yun_jin-skill-press": {
        label: { zh: "E点按", en: "E Tap" },
        parts: [
          {
            formula: new DirectFormula(
              this.param("E", 3),
              { element: "Geo", ability: "skill", reaction: "none" },
              "def"
            ),
          },
        ],
      },
      "yun_jin-skill-charge1": {
        label: { zh: "E一蓄", en: "E Hold (Level 1)" },
        parts: [
          {
            formula: new DirectFormula(
              this.param("E", 4),
              { element: "Geo", ability: "skill", reaction: "none" },
              "def"
            ),
          },
        ],
      },
      "yun_jin-skill-charge2": {
        label: { zh: "E二蓄", en: "E Hold (Level 2)" },
        parts: [
          {
            formula: new DirectFormula(
              this.param("E", 5),
              { element: "Geo", ability: "skill", reaction: "none" },
              "def"
            ),
          },
        ],
      },
      "yun_jin-burst": {
        label: { zh: "Q伤害", en: "Q Burst" },
        parts: [
          {
            // Q Initial hit is ATK scaled
            formula: new DirectFormula(this.param("Q", 1), {
              element: "Geo",
              ability: "burst",
              reaction: "none",
            }),
          },
        ],
      },
    };
  })();

  // Rotation: E hold (max charge) > Q (Geo support, buffs normal attackers)
  protected override get comboDescriptor(): ComboTemplate {
    return [
      { id: "yun_jin-skill-charge2", count: 1 },
      { id: "yun_jin-burst", count: 1 },
    ];
  }
}
