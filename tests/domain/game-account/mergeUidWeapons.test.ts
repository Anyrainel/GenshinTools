import { describe, expect, it } from "vitest";
import type { AccountData, WeaponData } from "@/domain/models";
import { mergeAccountData } from "@/services/game-account/mergeAccountData";

function bow(
  key: string,
  lock = false,
  level = 90,
  refinement = 1
): WeaponData {
  return { id: "", key, level, refinement, lock };
}
const fav = "favonius_warbow";
const rust = "rust";
function account(
  equipped: Record<string, WeaponData | undefined>,
  extras: WeaponData[] = []
): AccountData {
  let n = 0;
  const assign = (weapon: WeaponData) => ({ ...weapon, id: `weapon-${n++}` });
  return {
    characters: Object.entries(equipped).map(([key, weapon]) => ({
      key,
      level: 90,
      constellation: 0,
      talent: { auto: 1, skill: 1, burst: 1 },
      artifacts: {},
      weapon: weapon && assign(weapon),
    })),
    extraWeapons: extras.map(assign),
    extraArtifacts: [],
  };
}

describe("weapons on partial UID refresh", () => {
  it("returns the old locked bow once and reuses it when switched back", () => {
    const old = account({
      amber: bow(fav, true, 80, 3),
      fischl: bow(fav, true, 80, 3),
    });
    const incoming = account({ amber: bow(rust) });
    const first = mergeAccountData(old, incoming).data;
    const again = mergeAccountData(first, incoming).data;
    expect(first).toEqual(
      account({ amber: bow(rust), fischl: bow(fav, true, 80, 3) }, [
        bow(fav, true, 80, 3),
      ])
    );
    expect(again).toEqual(first);
    const back = mergeAccountData(
      again,
      account({ amber: bow(fav, false, 80, 3) })
    ).data;
    expect(back).toEqual(
      account({ amber: bow(fav, true, 80, 3), fischl: bow(fav, true, 80, 3) }, [
        bow(rust),
      ])
    );
    expect(old).toEqual(
      account({ amber: bow(fav, true, 80, 3), fischl: bow(fav, true, 80, 3) })
    );
    expect(incoming).toEqual(account({ amber: bow(rust) }));
  });

  it("matches a showcase swap before drawing identical spares from the bag", () => {
    const old = account({ amber: bow(fav, true), fischl: bow(rust) }, [
      bow(fav),
      bow(rust, true),
    ]);
    const update = account({ fischl: bow(fav), amber: bow(rust) });
    expect(mergeAccountData(old, update).data).toEqual(
      account({ amber: bow(rust), fischl: bow(fav, true) }, [
        bow(fav),
        bow(rust, true),
      ])
    );
  });

  it("reserves unchanged owners first and consumes only one matching spare", () => {
    const old = account({ amber: bow(rust), fischl: bow(fav, true) }, [
      bow(fav, false, 70),
      bow(fav, false, 90, 2),
      bow(fav),
      bow(fav, true),
    ]);
    const update = account({ amber: bow(fav), fischl: bow(fav) });
    expect(mergeAccountData(old, update).data).toEqual(
      account({ amber: bow(fav), fischl: bow(fav, true) }, [
        bow(fav, false, 70),
        bow(fav, false, 90, 2),
        bow(fav, true),
        bow(rust),
      ])
    );
  });

  it("uses a known exact copy before interpreting a change as an upgrade", () => {
    const old = account({ amber: bow(fav, true, 70) }, [bow(fav)]);
    const incoming = account({ amber: bow(fav) });
    expect(mergeAccountData(old, incoming).data).toEqual(
      account({ amber: bow(fav) }, [bow(fav, true, 70)])
    );
    expect(
      mergeAccountData(account({ amber: bow(fav, true, 70) }), incoming).data
    ).toEqual(account({ amber: bow(fav, true) }));
  });

  it("does not steal from omitted characters or drop a weapon when the new slot is empty", () => {
    const old = account({ amber: bow(rust, true), fischl: bow(fav, true) });
    expect(
      mergeAccountData(old, account({ amber: undefined, venti: bow(fav) })).data
    ).toEqual(
      account({ amber: undefined, fischl: bow(fav, true), venti: bow(fav) }, [
        bow(rust, true),
      ])
    );
  });
});
