import {
  collectLocatedArtifacts,
  matchArtifacts,
} from "@/domain/build/artifact/matching";
import type { Slot } from "@/domain/enums";
import type {
  AccountData,
  ArtifactData,
  CharacterData,
  WeaponData,
} from "@/domain/models";
import { cloneData } from "@/lib/cloneData";
import { getMaxIds } from "../../domain/game-account/idUtils";
import { planUidArtifacts } from "../../domain/game-account/mergeEnkaImport";
import type { PresentSections } from "../../providers/scanner/formats/goodConversion";

/** Result of any data operation that reassigns artifact IDs. */
export interface MergeResult {
  data: AccountData;
  /** Maps old IDs to surviving IDs. An empty value invalidates a removed reference. */
  artifactIdMap: Map<string, string>;
}

/**
 * Reassign all artifact and weapon IDs to sequential values.
 * Returns a map of old artifact ID → new artifact ID for downstream consumers
 * (e.g. freeze store) to update their references.
 */
export const reassignIds = (
  data: AccountData,
  startArtifactId: number,
  startWeaponId: number
): Map<string, string> => {
  const artifactIdMap = new Map<string, string>();
  let aId = startArtifactId;
  let wId = startWeaponId;

  for (const char of data.characters) {
    for (const slot of Object.keys(char.artifacts) as Array<
      keyof typeof char.artifacts
    >) {
      const art = char.artifacts[slot];
      if (art) {
        const oldId = art.id;
        const newId = `artifact-${aId++}`;
        if (oldId !== newId) artifactIdMap.set(oldId, newId);
        art.id = newId;
      }
    }
    if (char.weapon) {
      char.weapon.id = `weapon-${wId++}`;
    }
  }
  for (const art of data.extraArtifacts) {
    const oldId = art.id;
    const newId = `artifact-${aId++}`;
    if (oldId !== newId) artifactIdMap.set(oldId, newId);
    art.id = newId;
  }
  for (const wp of data.extraWeapons) {
    wp.id = `weapon-${wId++}`;
  }

  return artifactIdMap;
};

/**
 * Merge a partial GOOD import with existing account data.
 *
 * Only sections that were present in the import overwrite existing data.
 * For example, importing artifacts-only keeps existing character stats and weapons.
 */
export function mergePartialAccountData(
  existing: AccountData,
  incoming: AccountData,
  sections: PresentSections
): MergeResult {
  if (sections.characters && sections.weapons && sections.artifacts) {
    return {
      data: incoming,
      artifactIdMap: snapshotArtifactIdMap(existing, incoming),
    };
  }

  const incomingCharMap = new Map(incoming.characters.map((c) => [c.key, c]));
  const merged: CharacterData[] = [];
  const seen = new Set<string>();

  for (const ec of existing.characters) {
    const ic = incomingCharMap.get(ec.key);
    merged.push({
      key: ec.key,
      level: sections.characters && ic ? ic.level : ec.level,
      constellation:
        sections.characters && ic ? ic.constellation : ec.constellation,
      talent: sections.characters && ic ? ic.talent : ec.talent,
      weapon: sections.weapons ? ic?.weapon : ec.weapon,
      artifacts: sections.artifacts && ic ? ic.artifacts : { ...ec.artifacts },
    });
    seen.add(ec.key);
  }

  // New characters only appear when the characters section is present
  if (sections.characters) {
    for (const ic of incoming.characters) {
      if (!seen.has(ic.key)) merged.push(ic);
    }
  }

  const result: AccountData = {
    characters: merged,
    extraArtifacts: sections.artifacts
      ? incoming.extraArtifacts
      : existing.extraArtifacts,
    extraWeapons: sections.weapons
      ? incoming.extraWeapons
      : existing.extraWeapons,
  };
  const data = cloneData(result);
  const retained = reassignIds(data, 0, 0);
  return {
    data,
    artifactIdMap: sections.artifacts
      ? snapshotArtifactIdMap(existing, data)
      : retained,
  };
}

/**
 * Add or update a subset of scanned artifacts without treating missing
 * artifacts as deleted. Used by GOODScanner's recent-artifact scan mode.
 */
export function mergeRecentArtifactsIntoAccount(
  existing: AccountData,
  incoming: AccountData
): MergeResult {
  const characters = existing.characters.map((character) => ({
    ...character,
    artifacts: { ...character.artifacts } as Partial<
      Record<Slot, ArtifactData>
    >,
  }));
  const extraArtifacts = [...existing.extraArtifacts];
  const charByKey = new Map(
    characters.map((character) => [character.key, character])
  );
  let nextArtifactId = getMaxIds(existing).maxA + 1;

  const removeById = (artifactId: string): void => {
    for (const character of characters) {
      for (const [slot, artifact] of Object.entries(character.artifacts)) {
        if (artifact?.id === artifactId) {
          delete character.artifacts[slot as Slot];
          return;
        }
      }
    }
    const index = extraArtifacts.findIndex(
      (artifact) => artifact.id === artifactId
    );
    if (index >= 0) extraArtifacts.splice(index, 1);
  };

  const placeArtifact = (
    artifact: ArtifactData,
    characterKey?: string
  ): void => {
    const character = characterKey ? charByKey.get(characterKey) : undefined;
    if (!character) {
      extraArtifacts.push(artifact);
      return;
    }

    const displaced = character.artifacts[artifact.slotKey];
    if (displaced && displaced.id !== artifact.id) {
      extraArtifacts.push(displaced);
    }
    character.artifacts[artifact.slotKey] = artifact;
  };

  const additions = collectLocatedArtifacts(incoming);
  const { matches, ambiguous } = matchArtifacts(
    collectLocatedArtifacts(existing),
    additions,
    "recent"
  );
  for (const incomingArtifact of additions) {
    // A recent scan has no authority to delete or rewrite indistinguishable copies.
    if (ambiguous.has(incomingArtifact.artifact)) continue;
    const existingLocation = matches.get(incomingArtifact.artifact);
    const artifact = {
      ...incomingArtifact.artifact,
      id: existingLocation?.artifact.id ?? `artifact-${nextArtifactId++}`,
    };

    if (existingLocation) {
      removeById(existingLocation.artifact.id);
    }

    const targetCharacterKey = incomingArtifact.characterKey
      ? charByKey.has(incomingArtifact.characterKey)
        ? incomingArtifact.characterKey
        : undefined
      : existingLocation?.characterKey;

    placeArtifact(artifact, targetCharacterKey);
  }

  return {
    data: {
      ...existing,
      characters,
      extraArtifacts,
    },
    artifactIdMap: new Map(),
  };
}

/**
 * UID providers report equipped weapons without instance IDs or lock state.
 * Match one stored copy per slot, carrying its lock to the cloned import.
 * Omitted characters keep their equipment outside this pool.
 */
function mergeUidWeapons(
  previous: AccountData,
  refreshed: CharacterData[]
): WeaponData[] {
  const owners = new Set(refreshed.map((c) => c.key));
  const displaced = new Map<string, WeaponData>();
  for (const { key, weapon } of previous.characters) {
    if (weapon && owners.has(key)) displaced.set(key, weapon);
  }
  const available = [...displaced.values(), ...previous.extraWeapons];
  const used = new Set<WeaponData>();
  const pending = refreshed.flatMap(({ key, weapon }) =>
    weapon ? [{ weapon, prior: displaced.get(key) }] : []
  );

  const same = (a: WeaponData, b: WeaponData) =>
    a.key === b.key && a.level === b.level && a.refinement === b.refinement;
  // Reserve unchanged owners before swaps, and match exact copies before
  // interpreting a higher level/refinement on the same owner as an upgrade.
  const match = (
    find: (weapon: WeaponData, prior?: WeaponData) => WeaponData | undefined
  ) => {
    for (const { weapon, prior } of pending) {
      if (used.has(weapon)) continue;
      const stored = find(weapon, prior);
      if (!stored || used.has(stored)) continue;
      weapon.lock ||= stored.lock;
      used.add(stored);
      used.add(weapon);
    }
  };
  match((weapon, prior) => (prior && same(weapon, prior) ? prior : undefined));
  match((weapon) => available.find((w) => !used.has(w) && same(weapon, w)));
  match((weapon, prior) =>
    prior &&
    weapon.key === prior.key &&
    weapon.level >= prior.level &&
    weapon.refinement >= prior.refinement
      ? prior
      : undefined
  );
  return [...previous.extraWeapons, ...displaced.values()].filter(
    (w) => !used.has(w)
  );
}

export function mergeAccountData(
  existing: AccountData,
  incoming: AccountData
): MergeResult {
  // Both ID passes write in place. Keep the incoming and stored snapshots intact.
  const oldData = cloneData(existing);
  const newData = cloneData(incoming);
  const { maxA, maxW } = getMaxIds(oldData);
  reassignIds(newData, maxA + 1, maxW + 1);

  const mergedCharacters = [...oldData.characters];
  for (const newChar of newData.characters) {
    const index = mergedCharacters.findIndex((c) => c.key === newChar.key);
    if (index >= 0) {
      mergedCharacters[index] = newChar;
    } else {
      mergedCharacters.push(newChar);
    }
  }

  const plan = planUidArtifacts(oldData, newData);
  for (const [fresh, prior] of plan.matches) {
    const stored = prior.artifact;
    fresh.id = stored.id;
    fresh.lock ||= stored.lock;
    fresh.astralMark ??= stored.astralMark;
    fresh.elixirCrafted ??= stored.elixirCrafted;
    fresh.totalRolls ??= stored.totalRolls;
    fresh.substatRollCounts ??= stored.substatRollCounts;
    fresh.initialValues ??= stored.initialValues;
    fresh.unactivatedSubstats ??= stored.unactivatedSubstats;
  }
  const mergedData: AccountData = {
    characters: mergedCharacters,
    extraArtifacts: plan.inventory,
    extraWeapons: mergeUidWeapons(oldData, newData.characters),
  };
  const artifactIdMap = reassignIds(mergedData, 0, 0);
  return { data: mergedData, artifactIdMap };
}

/** Incoming sequential IDs are not previous instance IDs. Invalidate unmatched
 * references before a different item can reuse the old number. */
export function snapshotArtifactIdMap(
  existing: AccountData,
  snapshot: AccountData
) {
  const old = collectLocatedArtifacts(existing);
  const { matches } = matchArtifacts(
    old,
    collectLocatedArtifacts(snapshot),
    "snapshot"
  );
  const mapping = new Map(old.map(({ artifact }) => [artifact.id, ""]));
  for (const [fresh, previous] of matches)
    mapping.set(previous.artifact.id, fresh.id);
  return mapping;
}
