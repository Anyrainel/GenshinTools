// v17 shipped on 2026-04-29. Earlier local snapshots stored a flat teams
// array. File imports and cloud backups have separate version histories.
export const TEAM_KEY = "team-builder-storage";

export function readRetiredTeams(): string | null {
  try {
    const raw = localStorage.getItem(TEAM_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw);
    const version = record?.version ?? 0;
    if (
      !Number.isInteger(version) ||
      version < 0 ||
      version >= 17 ||
      !Array.isArray(record?.state?.teams) ||
      Array.isArray(record.state.compDeltas)
    )
      return null;
    return raw;
  } catch {
    // An unreadable record is not proof of an obsolete format.
    return null;
  }
}

export const retiredTeams = readRetiredTeams();

export function discardRetiredTeams(snapshot: string): boolean {
  try {
    // Another tab may already have restored a current snapshot.
    if (readRetiredTeams() !== snapshot) return false;
    localStorage.removeItem(TEAM_KEY);
    return true;
  } catch {
    return false;
  }
}
