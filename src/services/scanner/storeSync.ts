import { artifactFingerprint } from "@/domain/build/artifact/artifactIdentity";
import { collectLocatedArtifacts } from "@/domain/build/artifact/matching";
import type { Slot } from "@/domain/enums";
import type { AccountState } from "@/domain/game-account/types";
import type { AccountData, ArtifactData, CharacterData } from "@/domain/models";
import type { ContinuousSnapshot } from "@/providers/scanner/companion/client";
import {
  convertSingleArtifact,
  type IGOODArtifact,
} from "@/providers/scanner/formats/goodConversion";
import type { MergeResult } from "@/services/game-account/mergeAccountData";
import { goodKeyToCharId } from "../../providers/scanner/companion/keys";
import type {
  EquipPayload,
  InstructionResult,
  ManagePayload,
  ResultResponse,
} from "../../providers/scanner/companion/types";

// Lock verification must reject ambiguous duplicates instead of pairing by position.
function collectInventoryArtifacts(data: AccountData) {
  return collectLocatedArtifacts(data).map(({ artifact }) => artifact);
}

function groupInventoryArtifacts(artifacts: ArtifactData[]) {
  const groups = new Map<string, ArtifactData[]>();
  for (const artifact of artifacts) {
    const key = artifactFingerprint(artifact);
    const group = groups.get(key);
    if (group) group.push(artifact);
    else groups.set(key, [artifact]);
  }
  return groups;
}

const SYNC_STATUSES = new Set(["success", "already_correct"]);

// Distinguish manager-confirmed writes from unrelated manual imports.
// Object identity expires on replacement and is never persisted.
const managerUpdates = new WeakSet<AccountData>();

// A manual replacement breaks the chain even when the next poll restores
// identical content. Keep only a token, never a history of old inventories.
const continuousImports = new WeakMap<
  AccountState,
  { port: number; sessionId: string; chain: symbol; artifactRevision?: number }
>();

export function rememberContinuousImport(
  previous: AccountState | undefined,
  current: AccountState,
  port: number,
  snapshot: ContinuousSnapshot
) {
  const prior = previous && continuousImports.get(previous);
  const sameSession =
    prior?.port === port && prior.sessionId === snapshot.sessionId;
  continuousImports.set(current, {
    port,
    sessionId: snapshot.sessionId,
    chain: sameSession ? prior.chain : Symbol(),
    artifactRevision: snapshot.data.artifacts
      ? snapshot.revision
      : sameSession
        ? prior.artifactRevision
        : undefined,
  });
}

export function rememberManagerUpdate(
  previous: AccountState,
  current: AccountState
) {
  managerUpdates.add(current.data);
  const source = continuousImports.get(previous);
  if (source) continuousImports.set(current, { ...source, chain: Symbol() });
}

export function isManagerUpdate(data: AccountData) {
  return managerUpdates.has(data);
}

function makeStubCharacter(key: string): CharacterData {
  return {
    key,
    level: 90,
    constellation: 0,
    talent: { auto: 1, skill: 1, burst: 1 },
    artifacts: {},
  };
}

function confirmedLocks(payload: ManagePayload, results: InstructionResult[]) {
  const changes = new Map<string, boolean>();
  for (const result of results) {
    if (!SYNC_STATUSES.has(result.status)) continue;
    const match = /^(lock|unlock):(\d+)$/.exec(result.id);
    if (!match) continue;
    const [, list, indexStr] = match;
    const index = Number(indexStr);
    if (list === "lock" && index < payload.lockIds.length) {
      changes.set(payload.lockIds[index], true);
    } else if (list === "unlock" && index < payload.unlockIds.length) {
      changes.set(payload.unlockIds[index], false);
    }
  }

  return changes;
}

/** Verify an intervening continuous import without writing through old IDs. */
export function verifySyncedLocks(
  original: AccountState,
  current: AccountState,
  port: number,
  payload: ManagePayload,
  result: ResultResponse
): "verified" | "pending" | "conflict" {
  const before = continuousImports.get(original);
  const after = continuousImports.get(current);
  if (!before || before.port !== port || after?.chain !== before.chain)
    return "conflict";

  const changes = confirmedLocks(payload, result.results);
  const confirmed = result.summary.success + result.summary.already_correct;
  if (
    changes.size !== confirmed ||
    confirmed !==
      result.results.filter((r) => SYNC_STATUSES.has(r.status)).length
  )
    return "conflict";
  if (!changes.size) return "verified";
  if (
    after.artifactRevision === undefined ||
    after.artifactRevision === before.artifactRevision
  )
    return "pending";

  const originalArtifacts = collectInventoryArtifacts(original.data);
  const byId = new Map(originalArtifacts.map((a) => [a.id, a]));
  if (byId.size !== originalArtifacts.length) return "conflict";
  const originalGroups = groupInventoryArtifacts(originalArtifacts);
  const latestGroups = groupInventoryArtifacts(
    collectInventoryArtifacts(current.data)
  );
  let pending = false;
  for (const [id, lock] of changes) {
    const artifact = byId.get(id);
    if (!artifact) return "conflict";
    const key = artifactFingerprint(artifact);
    const matches = latestGroups.get(key);
    if (originalGroups.get(key)?.length !== 1 || matches?.length !== 1)
      return "conflict";
    if (matches[0].lock !== lock) pending = true;
  }
  return pending ? "pending" : "verified";
}

/** Apply confirmed positional results to the inventory that submitted them. */
export function applyJobResults(
  account: AccountData,
  payload: ManagePayload,
  results: InstructionResult[]
): AccountData {
  const changes = confirmedLocks(payload, results);
  if (changes.size === 0) return account;

  // Deep clone the parts we need to mutate
  const newCharacters = account.characters.map((c) => ({
    ...c,
    artifacts: { ...c.artifacts } as Partial<Record<Slot, ArtifactData>>,
  }));
  const newExtra = [...account.extraArtifacts];

  // Helper: find and update an artifact by ID across all locations
  function updateArtifact(
    id: string,
    updater: (art: ArtifactData) => ArtifactData
  ): void {
    for (const char of newCharacters) {
      for (const [slot, art] of Object.entries(char.artifacts)) {
        if (art && art.id === id) {
          char.artifacts[slot as Slot] = updater({ ...art });
          return;
        }
      }
    }
    const idx = newExtra.findIndex((a) => a.id === id);
    if (idx !== -1) {
      newExtra[idx] = updater({ ...newExtra[idx] });
    }
  }

  for (const [id, lock] of changes) {
    updateArtifact(id, (art) => ({ ...art, lock }));
  }

  return {
    ...account,
    characters: newCharacters,
    extraArtifacts: newExtra,
    extraWeapons: account.extraWeapons,
  };
}

/**
 * Replace all artifacts in account data from a full GOOD v3 snapshot.
 * Characters and weapons are preserved; only artifact slots and extraArtifacts
 * are rebuilt from the snapshot.
 *
 * Returns a MergeResult with the old→new artifact ID mapping so that
 * downstream stores (e.g. freeze store) can update their references.
 */
export function rebuildAccountFromSnapshot(
  account: AccountData,
  goodArtifacts: IGOODArtifact[]
): MergeResult {
  // Collect all existing artifact IDs before replacement
  const oldArtifactIds: string[] = [];
  for (const c of account.characters) {
    for (const art of Object.values(c.artifacts)) {
      if (art) oldArtifactIds.push(art.id);
    }
  }
  for (const art of account.extraArtifacts) {
    oldArtifactIds.push(art.id);
  }

  // Clear all artifact slots on characters, keeping everything else
  const characters = account.characters.map((c) => ({
    ...c,
    artifacts: {} as Partial<Record<Slot, ArtifactData>>,
  }));
  const charByKey = new Map(characters.map((c) => [c.key, c]));
  const extraArtifacts: ArtifactData[] = [];

  for (let i = 0; i < goodArtifacts.length; i++) {
    const art = convertSingleArtifact(goodArtifacts[i], `artifact-${i}`);
    if (!art) continue;

    const location = goodArtifacts[i].location;
    if (location) {
      const charId = goodKeyToCharId(location);
      if (charId) {
        let char = charByKey.get(charId);
        if (!char) {
          // Character not in account — create a stub so artifacts stay placed
          char = makeStubCharacter(charId);
          characters.push(char);
          charByKey.set(charId, char);
        }
        char.artifacts[art.slotKey] = art;
        continue;
      }
    }
    extraArtifacts.push(art);
  }

  // Full replacement creates entirely new IDs — all old IDs are orphaned.
  // We can't build a meaningful old→new map (artifacts may have changed),
  // so we signal "all old IDs are gone" by mapping every old ID to empty string.
  const artifactIdMap = new Map<string, string>();
  for (const oldId of oldArtifactIds) {
    artifactIdMap.set(oldId, "");
  }

  return {
    data: {
      ...account,
      characters,
      extraArtifacts,
    },
    artifactIdMap,
  };
}

/**
 * Apply equip job results to account data, returning a new AccountData.
 * Mimics the game's implicit swap behavior: when equipping artifact A onto
 * character X in a slot that already has artifact B, B goes wherever A came from.
 * Pure function — does not mutate inputs.
 */
export function applyEquipResults(
  account: AccountData,
  payload: EquipPayload,
  results: InstructionResult[]
): AccountData {
  if (!results.some((r) => r.status === "success")) return account;

  const characters = account.characters.map((c) => ({
    ...c,
    artifacts: { ...c.artifacts },
  }));
  const charByKey = new Map(characters.map((c) => [c.key, c]));
  const inventory = new Map(account.extraArtifacts.map((a) => [a.id, a]));
  const equipped = new Map<
    string,
    { artifact: ArtifactData; owner: CharacterData }
  >();
  for (const owner of characters) {
    for (const artifact of Object.values(owner.artifacts)) {
      if (artifact) equipped.set(artifact.id, { artifact, owner });
    }
  }

  // fromChar describes the submitted job. Each success can move the source
  // of a later instruction, including moving it into inventory.
  let changed = false;
  for (const result of results) {
    if (result.status !== "success") continue;
    const match = /^equip:(\d+)$/.exec(result.id);
    if (!match) continue;
    const id = payload.artifactIds[Number(match[1])];
    const swap = payload.swapMap.get(id);
    if (!swap) continue;

    const target = charByKey.get(swap.toChar);
    const source = equipped.get(id);
    const artifact = source?.artifact ?? inventory.get(id);
    if (!target || !artifact || source?.owner === target) continue;

    const slot = artifact.slotKey;
    const displaced = target.artifacts[slot];
    if (source) {
      const { owner } = source;
      if (displaced) {
        owner.artifacts[slot] = displaced;
        equipped.set(displaced.id, { artifact: displaced, owner });
      } else {
        delete owner.artifacts[slot];
      }
    } else {
      inventory.delete(id);
      if (displaced) {
        inventory.set(displaced.id, displaced);
        equipped.delete(displaced.id);
      }
    }

    target.artifacts[slot] = artifact;
    equipped.set(id, { artifact, owner: target });
    changed = true;
  }

  if (!changed) return account;
  return { ...account, characters, extraArtifacts: [...inventory.values()] };
}

// Snapshot diff — count-based summary for user confirmation

export interface SnapshotDiff {
  localCount: number;
  snapshotCount: number;
  localLocked: number;
  snapshotLocked: number;
}

export function computeSnapshotDiff(
  account: AccountData,
  snapshot: IGOODArtifact[]
): SnapshotDiff {
  let localCount = 0;
  let localLocked = 0;
  for (const c of account.characters) {
    for (const art of Object.values(c.artifacts)) {
      if (art) {
        localCount++;
        if (art.lock) localLocked++;
      }
    }
  }
  for (const art of account.extraArtifacts) {
    localCount++;
    if (art.lock) localLocked++;
  }

  const snapshotCount = snapshot.length;
  const snapshotLocked = snapshot.filter((a) => a.lock).length;

  return { localCount, snapshotCount, localLocked, snapshotLocked };
}

// Job result analysis — groups results by status for UI display

export interface JobAnalysis {
  successCount: number;
  alreadyCorrectCount: number;
  notFoundCount: number;
  errorCount: number;
  hasDiscrepancies: boolean;
}

export function analyzeManageResults(
  payload: ManagePayload,
  results: InstructionResult[]
): JobAnalysis {
  let successCount = 0;
  let alreadyCorrectCount = 0;
  let notFoundCount = 0;
  let errorCount = 0;

  for (const r of results) {
    const [list, indexStr] = r.id.split(":");
    const index = Number(indexStr);
    // Validate this result maps to a real instruction
    if (list === "lock" && index >= payload.lockIds.length) continue;
    if (list === "unlock" && index >= payload.unlockIds.length) continue;
    if (list !== "lock" && list !== "unlock") continue;

    switch (r.status) {
      case "success":
        successCount++;
        break;
      case "already_correct":
        alreadyCorrectCount++;
        break;
      case "not_found":
        notFoundCount++;
        break;
      default:
        errorCount++;
        break;
    }
  }

  return {
    successCount,
    alreadyCorrectCount,
    notFoundCount,
    errorCount,
    hasDiscrepancies:
      notFoundCount > 0 || alreadyCorrectCount > 0 || errorCount > 0,
  };
}
