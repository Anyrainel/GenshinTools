import type { AccountData, ArtifactData, CharacterData } from "@/domain/models";
import { artifactFingerprint } from "../build/artifact/artifactIdentity";

function equippedArtifacts(characters: CharacterData[]): ArtifactData[] {
  const out: ArtifactData[] = [];
  for (const char of characters) {
    for (const art of Object.values(char.artifacts)) {
      if (art) out.push(art);
    }
  }
  return out;
}

/**
 * Merge inventory for a UID (Enka) import with existing account data.
 * Keep existing inventory and add only gear displaced by the refreshed characters.
 * Characters absent from the showcase retain their equipped items.
 * Caller is responsible for merging characters and reassigning ids.
 */
export function mergeEnkaImportWithInventory(
  previous: AccountData,
  newData: AccountData
): ArtifactData[] {
  const refreshed = new Set(newData.characters.map((char) => char.key));
  const replaced = previous.characters.filter((char) =>
    refreshed.has(char.key)
  );
  const seen = new Set(
    [
      ...previous.extraArtifacts,
      ...newData.extraArtifacts,
      ...equippedArtifacts(newData.characters),
    ].map(artifactFingerprint)
  );
  const inventory = [...previous.extraArtifacts];

  for (const art of equippedArtifacts(replaced)) {
    const fp = artifactFingerprint(art);
    if (seen.has(fp)) continue;
    seen.add(fp);
    inventory.push(art);
  }

  return inventory;
}
