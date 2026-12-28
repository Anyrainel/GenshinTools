import type { BuffActivationMap } from "@/domain/combat/damage/types";

// Serialized activation identities include exact JS numbers, filters, recipients
// and stack budgets. Match the old preview shapes without loading a live kit.
const statChanges: readonly (readonly [
  character: string,
  origin: string,
  triggers: string,
  receiver: string,
  abilities: string,
  before: string,
  after: string,
])[] = [
  ["xiao", "P2", "E", "self", "skill", "baseDmg%:0.5", "baseDmg%:0.8"],
  ["xiao", "C2", "hp-loss", "selfOnField", "", "cd:0.25", "cd:0.4"],
  ["xiao", "C2", "hp-loss", "selfOnField", "", "cd:0.5", "cd:0.8"],
  ["xiao", "C2", "hp-loss", "selfOnField", "", "cd:0.75", `cd:${3 * 0.4}`],
  ["zhongli", "C1", "E", "self", "", "baseDmg%:0.3", "baseDmg%:0.39"],
  [
    "hu_tao",
    "P4",
    "E",
    "selfOnField",
    "normal",
    "baseDmg%:0.75",
    "baseDmg%:0.5",
  ],
  [
    "hu_tao",
    "P4",
    "E",
    "selfOnField",
    "charge",
    "baseDmg%:0.1",
    "baseDmg%:0.05",
  ],
  [
    "hu_tao",
    "C1",
    "E",
    "selfOnField",
    "normal,charge",
    "dmg%:0.33",
    "dmg%:0.2",
  ],
  [
    "shenhe",
    "P2",
    "E",
    "team",
    "normal,charge,plunge,skill,burst",
    "dmg%:0.15",
    "dmg%:0.35",
  ],
  [
    "shenhe",
    "P2/C2",
    "E",
    "team",
    "normal,charge,plunge,skill,burst",
    "dmg%:0.6",
    "dmg%:0.8",
  ],
  ["shenhe", "P4", "E,Q", "self", "", "atk%:0.3", "atk%:0.5"],
  ["keqing", "C1", "E", "self", "", "electro%:0.15", "electro%:0.3"],
  [
    "keqing",
    "P4",
    "E,Q",
    "self",
    "normal,charge",
    "baseDmg%:0.15",
    "baseDmg%:0.5",
  ],
  [
    "keqing",
    "C6",
    "normal,charge,E,Q",
    "selfOnField",
    "",
    "electro%:0.24\u0001cd:0.24",
    "electro%:0.24\u0001cd:0.48",
  ],
  [
    "yanfei",
    "P4",
    "charge",
    "selfOnField",
    "charge",
    "baseDmg%:1.4\u0001pyro%:0.2",
    "baseDmg%:1.4\u0001dmg%:0.2",
  ],
];

function pieces(value: number) {
  return `dmg%:${value}\u0001cr:${value}\u0001er:${value}`;
}

function cleansingScale(
  extra: string,
  onField: boolean,
  constellation?: number
): string {
  // Reproduce four-decimal talent rounding before applying C2. Some old
  // C2 values coincide exactly with a higher C1 talent, including the cap.
  // Preserve ambiguous keys unless the saved setup distinguishes the two.
  const levels = [
    1, 1.075, 1.15, 1.25, 1.325, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.125, 2.25,
    2.375,
  ];
  const matches = new Map<number, string>();
  for (const level of levels) {
    const talent = (basis: number) => Math.round(basis * level) / 10000;
    for (const c of [0, 1, 2]) {
      const encode = (scale: number) =>
        ["atk", "baseDmg", scale, scale * (c ? 3000 : 2500), ""].join("\u0000");
      if (extra === encode(talent(onField ? 7296 : 3240) * (c === 2 ? 1.5 : 1)))
        matches.set(
          c,
          encode(talent(onField ? 7296 : 4864) * (c === 2 ? 1.6 : 1))
        );
    }
  }
  if (matches.size === 1) return matches.values().next().value ?? extra;
  return matches.get(Math.min(constellation ?? -1, 2)) ?? extra;
}

function updatedKey(key: string, pingmoConstellation?: number): string {
  const separator = key.indexOf("\u0003");
  if (separator < 1) return key;
  const id = key.slice(0, separator);
  const shape = key.slice(separator + 1).split("\u0002");
  if (shape.length !== 5) return key;
  const source = shape[0].split("\u0000");
  const target = shape[1].split("\u0000");
  if (
    (source.length !== 8 && source.length !== 9) ||
    target.length !== 7 ||
    source[0] !== "character" ||
    source[1] !== id ||
    source[4] ||
    source[6] ||
    target[2] ||
    target[3] ||
    target[6]
  )
    return key;
  const [, , origin, internal, , limit, , triggers, group] = source;
  const [receiver, recipient, , , abilities, elements] = target;
  const [, , stats, kind, extra] = shape;
  if (kind === "StatBuff" && !extra && !group) {
    if (!internal && !limit && !recipient && !elements) {
      const change = statChanges.find(
        ([owner, from, when, who, what, before]) =>
          id === owner &&
          origin === from &&
          triggers === when &&
          receiver === who &&
          abilities === what &&
          stats === before
      );
      if (change) shape[2] = change[6];
    }
    if (id === "qingping" && !internal && !limit && !abilities && !elements) {
      if (
        origin === "P1" &&
        triggers === "E" &&
        receiver === "self" &&
        !recipient
      ) {
        for (const stacks of [4, 6]) {
          for (const factor of [1, 1.5]) {
            if (stats === pieces(stacks * 0.04 * factor))
              shape[2] = pieces(stacks * 0.05 * factor);
          }
        }
      }
      if (
        origin === "P4" &&
        triggers === "E,Q" &&
        receiver === "other" &&
        recipient &&
        stats === pieces(6 * 0.04 * 0.75)
      )
        shape[2] = pieces(6 * 0.05 * 0.6);
    }
    if (id === "ganyu" && !abilities) {
      if (
        origin === "P2" &&
        triggers === "Q" &&
        receiver === "team" &&
        recipient &&
        !internal &&
        !limit &&
        elements === "Anemo,Cryo,Dendro,Electro,Geo,Hydro,Pyro" &&
        stats === "dmg%:0.2"
      ) {
        target[0] = "teamOnField";
        shape[1] = target.join("\u0000");
      }
      if (
        triggers === "E,charge" &&
        receiver === "self" &&
        !recipient &&
        !elements
      ) {
        // The two P4 branches share an origin but only one has a quota.
        if (origin === "P4" && !internal) {
          if (limit && stats === "baseDmg%:2") shape[2] = "baseDmg%:3";
          if (!limit && stats === "baseDmg%:1") shape[2] = "baseDmg%:2";
        }
        if (origin === "C6" && stats === "cd:0.6") shape[2] = "cd:1";
      }
    }
  }
  if (kind === "ScalingBuff") {
    if (
      id === "shenhe" &&
      origin === "E" &&
      triggers === "E" &&
      receiver === "team" &&
      recipient &&
      stats === "cd:0.7" &&
      extra.startsWith("atk\u0000baseDmg\u0000")
    )
      shape[2] = "cd:0.8";
    if (
      id === "pingmo" &&
      origin === "E" &&
      triggers === "E,Q" &&
      recipient &&
      group === `pingmo-cleansing:${recipient}` &&
      !stats &&
      !elements &&
      ((receiver === "teamOnField" && abilities === "normal,charge,plunge") ||
        (receiver === "teamOffField" && abilities === "skill,burst"))
    )
      shape[4] = cleansingScale(
        extra,
        receiver === "teamOnField",
        pingmoConstellation
      );
    if (!internal && !group && !stats && !recipient && !elements) {
      const match = [id, origin, triggers, receiver, abilities, limit].join(
        "|"
      );
      const atk = (value: number) =>
        ["atk", "baseDmg", value, "", ""].join("\u0000");
      if (match === "hu_tao|C1|normal,charge|self||3" && extra === atk(5))
        shape[4] = atk(4);
      if (match === "pingmo|C6|Q|selfOnField|normal|7" && extra === atk(3.6))
        shape[4] = atk(5);
      if (match === "qingping|P2|Q|self|skill|1" && extra === atk(4.44))
        shape[4] = atk(6);
      const shred = (scale: number, cap: number) =>
        ["hp", "resReduction%", scale / 1000, cap, ""].join("\u0000");
      if (match === "zhongli|P4|E|team||" && extra === shred(0.0025, 0.1))
        shape[4] = shred(0.005, 0.175);
    }
  }
  return `${id}\u0003${shape.join("\u0002")}`;
}

export function migratePreview7352Activations(
  buffs: BuffActivationMap,
  pingmoConstellation?: number
): BuffActivationMap {
  const next = { ...buffs };
  for (const [key, activation] of Object.entries(buffs)) {
    const current = updatedKey(key, pingmoConstellation);
    if (current === key) continue;
    if (!(current in buffs)) next[current] = activation;
    delete next[key];
  }
  return next;
}
