import { afterEach, expect, it } from "vitest";
import {
  discardRetiredTeams,
  readRetiredTeams,
  TEAM_KEY,
} from "@/stores/migration/retiredTeams";

afterEach(() => localStorage.removeItem(TEAM_KEY));
it.each([0, 1, 15, 16])(
  "recognizes flat v%s without writing to storage",
  (version) => {
    const raw = JSON.stringify({
      version,
      state: { teams: [{ id: "saved" }] },
    });
    localStorage.setItem(TEAM_KEY, raw);
    expect(readRetiredTeams()).toBe(raw);
    expect(localStorage.getItem(TEAM_KEY)).toBe(raw);
  }
);
it.each([
  "invalid",
  "null",
  JSON.stringify({ version: 17, state: { teams: [] } }),
  JSON.stringify({ version: 99, state: { teams: [] } }),
  JSON.stringify({ version: 16, state: { compDeltas: [], teams: [] } }),
])("cannot discard changed or unrecognized data", (value) => {
  const raw = JSON.stringify({
    version: 16,
    state: { teams: [{ id: "legacy" }] },
  });
  localStorage.setItem(TEAM_KEY, raw);
  expect(readRetiredTeams()).toBe(raw);
  localStorage.setItem(TEAM_KEY, value);
  expect(readRetiredTeams()).toBeNull();
  expect(discardRetiredTeams(raw)).toBe(false);
  expect(localStorage.getItem(TEAM_KEY)).toBe(value);
});
