import { collectLocatedArtifacts } from "@/domain/build/artifact/matching";
import type { AccountData, ArtifactData } from "@/domain/models";
import {
  convertGOODToAccountData,
  type GOODData,
  type GOODImportOptions,
} from "@/providers/scanner/formats/goodConversion";
import { mergePartialAccountData } from "./mergeAccountData";

/** A continuous snapshot replaces supplied sections; it never appends a second inventory. */
export function prepareContinuousImport(
  good: GOODData,
  existing: AccountData,
  options: GOODImportOptions = { keepFourStarOfFiveStarSets: true }
) {
  const converted = convertGOODToAccountData(
    good,
    existing.characters,
    options
  );
  for (const raw of good.characters ?? []) {
    if (raw.talent !== undefined) continue;
    const key = convertGOODToAccountData({
      ...good,
      characters: [raw],
      weapons: undefined,
      artifacts: undefined,
    }).data.characters[0]?.key;
    const character = converted.data.characters.find((c) => c.key === key);
    const previous = existing.characters.find((c) => c.key === key);
    if (character && previous) character.talent = previous.talent;
  }
  const sections = {
    characters: Array.isArray(good.characters),
    weapons: Array.isArray(good.weapons),
    artifacts: Array.isArray(good.artifacts),
  };
  const merged = mergePartialAccountData(existing, converted.data, sections);
  // A missing artifact section retains every instance. Use the exact
  // renumbering produced by the merge, even for ambiguous duplicates.
  if (!sections.artifacts) return { ...converted, ...merged };
  const previousByCurrentId = new Map<string, ArtifactData>();
  for (const { artifact } of collectLocatedArtifacts(existing)) {
    const id = merged.artifactIdMap.get(artifact.id);
    if (id) previousByCurrentId.set(id, artifact);
  }
  const chars = new Map(converted.data.characters.map((c) => [c.key, c]));
  let index = 0;
  for (const { artifact, characterKey } of collectLocatedArtifacts(
    merged.data
  )) {
    const source = characterKey
      ? chars.get(characterKey)?.artifacts[artifact.slotKey]
      : converted.data.extraArtifacts[index++];
    const previous = previousByCurrentId.get(artifact.id);
    if (!source || !previous) continue;
    // Packet exports may omit locally known optional artifact metadata.
    const raw = good.artifacts?.[Number(source.id.replace("artifact-", ""))];
    if (raw) {
      if (raw.astralMark === undefined)
        artifact.astralMark = previous.astralMark;
      if (raw.elixirCrafted === undefined)
        artifact.elixirCrafted = previous.elixirCrafted;
      if (raw.totalRolls === undefined)
        artifact.totalRolls = previous.totalRolls;
      if (previous.substatRollCounts)
        artifact.substatRollCounts = {
          ...previous.substatRollCounts,
          ...artifact.substatRollCounts,
        };
      if (raw.unactivatedSubstats === undefined)
        artifact.unactivatedSubstats = previous.unactivatedSubstats;
      const initialValues = { ...artifact.initialValues };
      for (const [key, value] of Object.entries(previous.initialValues ?? {})) {
        if (initialValues[key as keyof typeof initialValues] === undefined)
          initialValues[key as keyof typeof initialValues] = value;
      }
      if (Object.keys(initialValues).length)
        artifact.initialValues = initialValues;
    }
  }
  return { ...converted, ...merged };
}
