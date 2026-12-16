import type { BuffActivationMap } from "@/domain/combat/damage/types";

const stat = /^[a-zA-Z][a-zA-Z0-9]*%?$/;

function isNumber(value: string): boolean {
  const n = Number(value);
  return Number.isFinite(n) && String(n) === value;
}

function optionalNumber(value: string): boolean {
  return value === "" || isNumber(value);
}

function isStaticEntry(entry: string): boolean {
  const fields = entry.split(":");
  return fields.length === 2 && stat.test(fields[0]) && isNumber(fields[1]);
}

// Before team v28 / cloud v10, the fourth identity field was constructor.name.
// Production bundles assigned different short names to the same class. The
// fifth field (identityExtra) distinguishes the five layouts without relying
// on the minifier's choices in any particular release.
function kindFromExtra(extra: string): string | undefined {
  if (extra === "") return "StatBuff";
  const fields = extra.split("\u0000");
  if (fields.length !== 5) return;
  const [input, output, scale, cap, last] = fields;
  if (!stat.test(input)) return;
  // CrossScalingBuff stores statA, scaleA, capA, statB, outputKey instead.
  if (
    isNumber(output) &&
    optionalNumber(scale) &&
    stat.test(cap) &&
    stat.test(last)
  )
    return "CrossScalingBuff";
  if (!stat.test(output) || !isNumber(scale)) return;
  if (stat.test(cap) && isNumber(last)) return "DynamicCapScalingBuff";
  if (!optionalNumber(cap)) return;
  if (["max", "min", "sum"].includes(last)) return "TeamAggregationBuff";
  return optionalNumber(last) ? "ScalingBuff" : undefined;
}

export function migrateBuffKinds(buffs: BuffActivationMap): BuffActivationMap {
  const next = { ...buffs };
  for (const [key, activation] of Object.entries(buffs)) {
    const parts = key.split("\u0003");
    if (parts.length !== 2) continue;
    const identity = parts[1].split("\u0002");
    if (identity.length !== 5 || !/^[a-zA-Z_$][\w$]{0,2}$/.test(identity[3]))
      continue;
    const source = identity[0].split("\u0000");
    const target = identity[1].split("\u0000");
    // The ninth source field is the optional shared stack group.
    if (
      (source.length !== 8 && source.length !== 9) ||
      !/^(character|weapon|artifactSet|artifactHalfSet|teamResonance|extra)$/.test(
        source[0]
      ) ||
      target.length !== 7 ||
      !/^(self|team|other)(OnField|OffField)?$/.test(target[0])
    )
      continue;
    if (identity[2] && !identity[2].split("\u0001").every(isStaticEntry))
      continue;
    const kind = kindFromExtra(identity[4]);
    if (!kind) continue;
    identity[3] = kind;
    const current = `${parts[0]}\u0003${identity.join("\u0002")}`;
    // An explicitly authored current identity wins on collisions.
    if (!(current in buffs)) next[current] = activation;
    delete next[key];
  }
  return next;
}
