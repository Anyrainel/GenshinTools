import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateTeamER,
  getActionParticles,
  getAvailableActions,
  getNodeEnergyEvents,
} from "@/domain/combat/energy/erCalculator";
import type { TeamMember, TimelineAction } from "@/domain/combat/energy/types";
import { charInfo } from "@/generated/catalog/characterInfo";
import rawParticles from "@/generated/combat/energy/particles.lunaris.json";

const danica = { id: "danica", element: "Electro", burstCost: 60 };
const anastasya = { id: "anastasya", element: "Cryo", burstCost: 50 };

function run(team: TeamMember[], actions: TimelineAction[]) {
  return calculateTeamER(
    team,
    { actions, periodic: [] },
    { calcMode: "zero-energy-start" }
  );
}

describe("released energy data", () => {
  it.each(["danica", "anastasya", "mitya", "valeriy"] as const)(
    "includes the guaranteed skill emission for %s",
    (id) => {
      const { element, events } = rawParticles[id];
      expect(events).toHaveLength(1);
      expect(events[0].chance).toBe(1);
      for (const action of getAvailableActions(id)) {
        if (action !== "E" && action !== "holdE") continue;
        const [result] = run(
          [{ id, element, burstCost: charInfo[id].energy }],
          [
            { char: id, action },
            { char: id, action: "Q" },
          ]
        );
        expect(result.qWindows?.[0].particleEnergy).toBe(
          3 * events[0].particles
        );
        expect(result.qWindows?.[0].flatEnergy).toBe(0);
      }
    }
  );

  it.each([
    [0, 0, 0],
    [1, 20, 0],
    [4, 20, 3],
  ])(
    "limits Danica's C%i refunds to special skills and the right recipients",
    (constellation, self, other) => {
      const team = [{ ...danica, constellation }, anastasya];
      expect(getAvailableActions("danica")).toContain("specialE");
      expect(getActionParticles("danica", "specialE", "expected")).toBe(0);
      expect(
        getNodeEnergyEvents({ char: "danica", action: "E" }, team)
      ).toEqual([]);
      const [wearer, ally] = run(team, [
        { char: "danica", action: "specialE" },
        { char: "danica", action: "specialE" },
        { char: "danica", action: "Q" },
        { char: "anastasya", action: "Q" },
      ]);
      expect(wearer.qWindows?.[0].flatEnergy).toBe(self);
      expect(ally.qWindows?.[0].flatEnergy).toBe(other);
    }
  );

  it("shares Mitya's beacon cooldown between the Skill and Burst", () => {
    const [mitya] = run(
      [{ id: "mitya", element: "Electro", burstCost: 60, constellation: 1 }],
      [
        { char: "mitya", action: "holdE" },
        { char: "mitya", action: "Q" },
        { char: "mitya", action: "Q" },
      ]
    );
    expect(mitya.qWindows?.map((w) => w.flatEnergy)).toEqual([10, 0]);
  });

  it("counts the minimum Valeriy C1 refund on a special Charged Attack", () => {
    const team = [
      { id: "valeriy", element: "Electro", burstCost: 60, constellation: 1 },
    ];
    expect(getNodeEnergyEvents({ char: "valeriy", action: "E" }, team)).toEqual(
      []
    );
    expect(
      getNodeEnergyEvents({ char: "valeriy", action: "CA" }, team)
    ).toMatchObject([{ amount: 6, recipients: ["valeriy"] }]);
  });

  it.each([0, 1, 2, 3, 4])(
    "gates Silverdawn on Stellar Glimmer at refinement index %i",
    (refinement) => {
      const team = [{ ...anastasya, weaponId: "silverdawn", refinement }];
      expect(
        getNodeEnergyEvents({ char: "anastasya", action: "E" }, team)
      ).toEqual([]);
      const [result] = run(team, [
        { char: "anastasya", action: "holdE", reactionProc: true },
        { char: "anastasya", action: "Q", reactionProc: true },
        { char: "anastasya", action: "Q" },
      ]);
      expect(result.qWindows?.map((w) => w.flatEnergy)).toEqual([
        10 + refinement * 0.5,
        0,
      ]);
    }
  );
});

describe("preview energy data", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([true, false])(
    "exposes the preview roster and gear only with beta enabled (%s)",
    async (enabled) => {
      vi.stubEnv("__BETA_ENABLED_OVERRIDE__", String(enabled));
      vi.resetModules();
      const { particles, allSelfEnergy } = await import(
        "@/domain/combat/energy/constants"
      );
      const { weaponEnergyById } = await import(
        "@/domain/combat/energy/weaponEnergy"
      );
      expect(!!particles.pingmo?.emissionUnknown).toBe(enabled);
      expect(!!particles.qingping?.emissionUnknown).toBe(enabled);
      expect(!!allSelfEnergy.qingping).toBe(enabled);
      expect(!!weaponEnergyById.weapon_polearm).toBe(enabled);
      expect(particles.danica.element).toBe("Electro");
      expect(weaponEnergyById.silverdawn.type).toBe("Bow");
    }
  );

  it("credits the preview polearm wearer on party attacks with one shared cooldown", () => {
    const [wearer] = run(
      [
        {
          id: "pingmo",
          element: "Hydro",
          burstCost: 55,
          weaponId: "weapon_polearm",
        },
        anastasya,
      ],
      [
        { char: "anastasya", action: "NA" },
        { char: "anastasya", action: "CA" },
        { char: "anastasya", action: "wait" },
        { char: "anastasya", action: "PA" },
        { char: "pingmo", action: "Q" },
      ]
    );
    expect(wearer.qWindows?.[0].flatEnergy).toBe(4);
  });

  it("keeps Crane's Echoing Call restricted to Plunging Attacks", () => {
    const [wearer] = run(
      [
        {
          id: "xianyun",
          element: "Anemo",
          burstCost: 70,
          weaponId: "cranes_echoing_call",
        },
        anastasya,
      ],
      [
        { char: "anastasya", action: "NA" },
        { char: "anastasya", action: "CA" },
        { char: "anastasya", action: "wait" },
        { char: "anastasya", action: "PA" },
        { char: "xianyun", action: "Q" },
      ]
    );
    expect(wearer.qWindows?.[0].flatEnergy).toBe(2.5);
  });

  it.each([
    [3, 0],
    [4, 15],
  ])(
    "estimates Qingping's White Stone refunds at C%i",
    (constellation, amount) => {
      const [result] = run(
        [{ id: "qingping", element: "Cryo", burstCost: 60, constellation }],
        [
          { char: "qingping", action: "E" },
          { char: "qingping", action: "Q" },
        ]
      );
      expect(result.qWindows?.[0].flatEnergy).toBe(amount);
    }
  );
});
