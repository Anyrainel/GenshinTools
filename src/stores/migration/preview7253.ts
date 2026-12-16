import type { BuffActivationMap } from "@/domain/combat/damage/types";
import type { TeamCompDelta } from "@/domain/team/teamDeltas";
import type { TeamSetupConfig } from "@/domain/team/types";
import { migrateAccoladeStats } from "./anastasyaAccolades";
import { migrateBuffKinds } from "./buffKinds";

function migrateActivations(
  buffs: BuffActivationMap,
  legacy: boolean,
  members: readonly string[]
): BuffActivationMap {
  if (legacy) buffs = migrateBuffKinds(buffs);
  const next = { ...buffs };
  for (const [key, activation] of Object.entries(buffs)) {
    const separator = key.indexOf("\u0003");
    if (separator < 0) continue;
    const provider = key.slice(0, separator);
    const identity = key.slice(separator + 1).split("\u0002");
    if (identity.length !== 5) continue;
    const source = identity[0].split("\u0000");
    const target = identity[1].split("\u0000");
    if (source.length !== 8 || target.length !== 7) continue;
    if (
      legacy &&
      provider === "anastasya" &&
      source[0] === "character" &&
      source[1] === provider &&
      /^(P1|C1)(\/C4)?$/.test(source[2]) &&
      source.slice(3, 7).every((field) => field === "") &&
      source[7] === "E,Q" &&
      target[0] === "team" &&
      target.slice(2).every((field) => field === "") &&
      identity[3] === "StatBuff" &&
      identity[4] === ""
    ) {
      const stats = migrateAccoladeStats(
        members,
        target[1],
        source[2],
        identity[2]
      );
      if (stats !== identity[2]) {
        identity[2] = stats;
        const current = `${provider}\u0003${identity.join("\u0002")}`;
        if (!(current in buffs)) next[current] = activation;
        delete next[key];
      }
      continue;
    }
    // Before local v28/cloud v10, Cleaner Toast scaled by 3.5 ATK.
    // Match only the regular own pool and combat-entry Purge's bespoke buff.
    const toast =
      provider === "danica" &&
      source[0] === "character" &&
      source[1] === "danica" &&
      source[2] === "C2" &&
      source[3] === "" &&
      source[4] === "" &&
      source[6] === "" &&
      source[7] === "E" &&
      target.slice(2, 6).every((field) => field === "") &&
      target[6] === "stellarConduct" &&
      ((source[5] === "5" && target[0] === "team" && target[1] === "danica") ||
        (source[5] === "" && target[0] === "self" && target[1] === "")) &&
      identity[2] === "" &&
      identity[3] === "ScalingBuff" &&
      identity[4] === ["atk", "baseDmg", "3.5", "", ""].join("\u0000");
    if (toast) {
      identity[4] = ["atk", "baseDmg", "5", "", ""].join("\u0000");
      const current = `${provider}\u0003${identity.join("\u0002")}`;
      if (!(current in buffs)) next[current] = activation;
      delete next[key];
      continue;
    }
    // The old base Decree remains valid without a reaction trigger. Preserve
    // it, and seed the new branch once at the old-version boundary only.
    const refinement = Number(source[2].slice(1));
    const amount = [0.2, 0.25, 0.3, 0.35, 0.4][refinement - 1];
    if (
      !legacy ||
      !provider ||
      source[0] !== "weapon" ||
      source[1] !== "torrents_of_spring" ||
      !/^R[1-5]$/.test(source[2]) ||
      source[3] !== "" ||
      source[4] !== "torrents-of-spring-decree" ||
      source[5] !== "" ||
      source[6] !== "" ||
      source[7] !== "electro-hit" ||
      identity[1] !==
        ["teamOnField", "", "", "", "", "", "stellarConduct"].join("\u0000") ||
      identity[2] !== `reactionDmg%:${amount}` ||
      identity[3] !== "StatBuff" ||
      identity[4] !== ""
    )
      continue;
    source[7] = "electro-hit,stellarConduct";
    identity[0] = source.join("\u0000");
    identity[2] = `reactionDmg%:${amount * 2}`;
    const current = `${provider}\u0003${identity.join("\u0002")}`;
    if (!(current in buffs)) next[current] = activation;
  }
  return next;
}

export function migratePreview7253Configs(
  configs: Record<string, TeamSetupConfig>,
  legacy: boolean,
  compDeltas: readonly TeamCompDelta[]
): Record<string, TeamSetupConfig> {
  // No previous built-in team included Anastasya.
  const teams = new Map(compDeltas.map((delta) => [delta.id, delta]));
  return Object.fromEntries(
    Object.entries(configs).map(([id, config]) => {
      const combo = config.damage?.combo;
      if (!combo?.buffOverrides) return [id, config];
      const team = teams.get(id);
      const members =
        legacy && team?.kind === "custom"
          ? team.value.slots.flatMap(({ charId }) => (charId ? [charId] : []))
          : [];
      return [
        id,
        {
          ...config,
          damage: {
            ...config.damage,
            combo: {
              ...combo,
              buffOverrides: Object.fromEntries(
                Object.entries(combo.buffOverrides).map(([line, buffs]) => [
                  line,
                  migrateActivations(buffs, legacy, members),
                ])
              ),
            },
          },
        },
      ];
    })
  );
}
