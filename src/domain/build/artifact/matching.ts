import type { AccountData, ArtifactData } from "@/domain/models";
import { artifactFingerprint } from "./artifactIdentity";

interface LocatedArtifact {
  artifact: ArtifactData;
  characterKey?: string;
}

export function collectLocatedArtifacts(data: AccountData): LocatedArtifact[] {
  const located: LocatedArtifact[] = [];
  for (const character of data.characters) {
    for (const artifact of Object.values(character.artifacts)) {
      if (artifact) {
        located.push({ artifact, characterKey: character.key });
      }
    }
  }
  for (const artifact of data.extraArtifacts) {
    located.push({ artifact });
  }
  return located;
}

/** Reserve known owners before moves. Partial providers can omit roll/crafting
 * evidence. Never relax substat order or override contradictory evidence. */
export function matchArtifacts(
  previous: LocatedArtifact[],
  incoming: LocatedArtifact[],
  mode: "recent" | "snapshot" | "showcase"
) {
  const matches = new Map<ArtifactData, LocatedArtifact>();
  const used = new Set<ArtifactData>();
  const ambiguous = new Set<ArtifactData>();
  const buckets = new Map<string, LocatedArtifact[]>();
  const key = (a: ArtifactData) =>
    artifactFingerprint(
      mode === "recent"
        ? a
        : { ...a, totalRolls: undefined, elixirCrafted: undefined }
    );
  for (const item of previous) {
    const k = key(item.artifact);
    const bucket = buckets.get(k);
    if (bucket) bucket.push(item);
    else buckets.set(k, [item]);
  }
  const candidates = incoming.map((item) => ({
    item,
    pool: buckets.get(key(item.artifact)) ?? [],
  }));
  // Identical loose copies in an authoritative inventory have no owner.
  // Retain occurrence order only when the whole group is accounted for.
  const looseCounts = new Map<LocatedArtifact[], number>();
  for (const { item, pool } of candidates)
    if (!item.characterKey)
      looseCounts.set(pool, (looseCounts.get(pool) ?? 0) + 1);
  for (const ownerOnly of [true, false]) {
    for (const { item, pool } of candidates) {
      const a = item.artifact;
      if (matches.has(a)) continue;
      const available = pool.filter(
        ({ artifact: b, characterKey }) =>
          !used.has(b) &&
          (!ownerOnly || item.characterKey === characterKey) &&
          (mode === "recent" ||
            ((a.totalRolls === undefined ||
              b.totalRolls === undefined ||
              a.totalRolls === b.totalRolls) &&
              (a.elixirCrafted === undefined ||
                b.elixirCrafted === undefined ||
                a.elixirCrafted === b.elixirCrafted)))
      );
      if (available.length > 1) {
        const stableOccurrences =
          mode === "snapshot" &&
          ownerOnly &&
          !item.characterKey &&
          pool.filter((x) => !x.characterKey).length ===
            looseCounts.get(pool) &&
          available.every(
            (x) =>
              artifactFingerprint(x.artifact) ===
              artifactFingerprint(available[0].artifact)
          );
        if (!stableOccurrences) {
          ambiguous.add(a);
          continue;
        }
      }
      const prior = available[0];
      if (!prior) continue;
      ambiguous.delete(a);
      matches.set(a, prior);
      used.add(prior.artifact);
    }
  }
  return { matches, used, ambiguous };
}
