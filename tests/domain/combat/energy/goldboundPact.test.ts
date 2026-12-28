import { describe, expect, it, vi } from "vitest";
import {
  calculateTeamER,
  getAvailableActions,
  getNodeEnergyEvents,
} from "@/domain/combat/energy/erCalculator";
import type { TeamMember, TimelineAction } from "@/domain/combat/energy/types";

const weaponId = "goldbound_pact";
const zhongli = { id: "zhongli", element: "Geo", burstCost: 40, weaponId };
const burst = { char: "zhongli", action: "Q" } as const;
const shield = { char: "zhongli", action: "holdE" } as const;

function windows(owner: TeamMember, actions: TimelineAction[]) {
  const [result] = calculateTeamER(
    [owner],
    { actions, periodic: [] },
    { calcMode: "zero-energy-start" }
  );
  return result.qWindows?.map((entry) => entry.flatEnergy);
}

describe("Goldbound Pact refunds", () => {
  it("exposes shield casts for both eligible wielders, excluding tap skills and other shielders", () => {
    for (const char of ["zhongli", "yun_jin"]) {
      expect(getAvailableActions(char)).toContain("holdE");
      const team = [{ ...zhongli, id: char }];
      expect(getNodeEnergyEvents({ char, action: "E" }, team)).toEqual([]);
      expect(
        getNodeEnergyEvents({ char, action: "holdE" }, team)
      ).toMatchObject([
        { amount: 14, sourceLabel: weaponId, recipients: [char] },
      ]);
    }
    for (const char of ["thoma", "ineffa", "candace", "xiangling"]) {
      const team = [{ ...zhongli, id: char }];
      for (const action of ["E", "holdE", "Q"] as const) {
        expect(
          getNodeEnergyEvents({ char, action }, team).some(
            (event) => event.sourceLabel === weaponId
          )
        ).toBe(false);
      }
    }
  });

  it.each([0, 1, 2, 3, 4])(
    "observes the 18s cooldown at refinement index %i",
    (refinement) => {
      const wait = { char: "zhongli", action: "wait" } as const;
      const actions = (seconds: number) => [
        shield,
        ...Array(seconds - 1).fill(wait),
        shield,
        burst,
      ];
      const owner = { ...zhongli, refinement };
      expect(windows(owner, actions(17))).toEqual([14 + refinement]);
      expect(windows(owner, actions(18))).toEqual([2 * (14 + refinement)]);
    }
  );

  it("charges the next Burst only from C2 and shares the cooldown with hold Skill", () => {
    expect(windows({ ...zhongli, constellation: 1 }, [burst, burst])).toEqual([
      0, 0,
    ]);
    const c2 = { ...zhongli, constellation: 2 };
    expect(windows(c2, [burst, burst])).toEqual([0, 14]);
    expect(windows(c2, [shield, burst, burst])).toEqual([14, 0]);
  });

  it("does not expose this weapon in released mode", async () => {
    vi.stubEnv("__BETA_ENABLED_OVERRIDE__", "false");
    vi.resetModules();
    try {
      const { weaponEnergyById } = await import(
        "@/domain/combat/energy/weaponEnergy"
      );
      expect(weaponEnergyById[weaponId]).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
