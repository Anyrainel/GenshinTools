import type { AccountData } from "@/domain/models";
import {
  collectLocatedArtifacts,
  matchArtifacts,
} from "../build/artifact/matching";

/** Showcase coverage excludes omitted characters. Retain all unmatched
 * occurrences, including identical copies, without modifying either input. */
export function planUidArtifacts(previous: AccountData, newData: AccountData) {
  const refreshed = new Set(newData.characters.map((c) => c.key));
  const displaced = collectLocatedArtifacts({
    ...previous,
    characters: previous.characters.filter((c) => refreshed.has(c.key)),
    extraArtifacts: [],
  });
  const inventory = [
    ...previous.extraArtifacts,
    ...displaced.map((x) => x.artifact),
  ];
  const plan = matchArtifacts(
    [
      ...displaced,
      ...previous.extraArtifacts.map((artifact) => ({ artifact })),
    ],
    collectLocatedArtifacts(newData),
    "showcase"
  );
  return {
    ...plan,
    inventory: [
      ...inventory.filter((a) => !plan.used.has(a)),
      ...newData.extraArtifacts,
    ],
  };
}
