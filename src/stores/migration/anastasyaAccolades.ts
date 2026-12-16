// v27 hydration runs before character_stats loads. Freeze the Cryo roster
// available when those teams were saved, including the Traveler and Manekins.
const cryoIds = new Set([
  "aloy",
  "anastasya",
  "charlotte",
  "chongyun",
  "citlali",
  "diona",
  "escoffier",
  "eula",
  "freminet",
  "ganyu",
  "kaeya",
  "kamisato_ayaka",
  "layla",
  "lohen",
  "manekin_cryo",
  "manekina_cryo",
  "mika",
  "odette",
  "qiqi",
  "rosaria",
  "sandrone",
  "shenhe",
  "skirk",
  "traveler_cryo",
  "wriothesley",
]);

function elementalStats(cryo: number, other: number, scale: number) {
  const stats: string[] = [];
  if (cryo) stats.push(`atk%:${0.15 * (cryo * scale)}`);
  if (other) stats.push(`em:${60 * (other * scale)}`);
  return stats.join("\u0001");
}

// Before team v28 / cloud v10, Love gave each teammate the full C1 share
// and Honor treated every donor as Cryo. Static values are part of the key.
export function migrateAccoladeStats(
  members: readonly string[],
  recipient: string,
  origin: string,
  old: string
): string {
  if (!members.includes("anastasya") || !members.includes(recipient))
    return old;
  const scale = origin.endsWith("/C4") ? 1.3 : 1;
  const count = members.length;
  if (recipient === "anastasya") {
    if (old !== elementalStats(count, 0, scale)) return old;
    const cryo = members.filter((id) => cryoIds.has(id)).length;
    return elementalStats(cryo, count - cryo, scale);
  }
  const share = 3 / (count - 1);
  if (origin.startsWith("P1")) {
    return old === `cd:${0.12 * (4 * scale)}`
      ? `cd:${0.12 * ((1 + share) * scale)}`
      : old;
  }
  const cryo = cryoIds.has(recipient);
  if (old !== elementalStats(cryo ? 4 : 0, cryo ? 0 : 4, scale)) return old;
  return elementalStats(share + (cryo ? 1 : 0), cryo ? 0 : 1, scale);
}
