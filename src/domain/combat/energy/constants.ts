import { z } from "zod";
import { betaEnabled } from "@/config/beta";
import { betaCharacterIds } from "@/domain/reference/catalog";
import particlesData from "@/generated/combat/energy/particles.json";
import fontaineSE from "@/generated/combat/energy/selfEnergy-fontaine.json";
import inazumaSE from "@/generated/combat/energy/selfEnergy-inazuma.json";
import liyueSE from "@/generated/combat/energy/selfEnergy-liyue.json";
import mondstadtSE from "@/generated/combat/energy/selfEnergy-mondstadt.json";
import natlanSE from "@/generated/combat/energy/selfEnergy-natlan.json";
import nodKraiSE from "@/generated/combat/energy/selfEnergy-nod-krai.json";
import noneSE from "@/generated/combat/energy/selfEnergy-none.json";
import snezhnayaSE from "@/generated/combat/energy/selfEnergy-snezhnaya.json";
import sumeruSE from "@/generated/combat/energy/selfEnergy-sumeru.json";
import type {
  ActionType,
  NAPityConfig,
  ParticleEntry,
  Particles,
  SelfEnergyMap,
} from "./types";

const authoredSelfEnergy: SelfEnergyMap = {
  ...mondstadtSE,
  ...liyueSE,
  ...inazumaSE,
  ...sumeruSE,
  ...fontaineSE,
  ...natlanSE,
  ...snezhnayaSE,
  ...nodKraiSE,
  ...noneSE,
};

function enabledCharacters<T>(entries: Record<string, T>): Record<string, T> {
  if (betaEnabled()) return entries;
  return Object.fromEntries(
    Object.entries(entries).filter(([id]) => !betaCharacterIds.has(id))
  );
}

export const allSelfEnergy = enabledCharacters(authoredSelfEnergy);

// ─── Particle data schema validation ───

const ParticlesSchema: z.ZodType<Particles> = z.union([
  z.number(),
  z.array(z.tuple([z.number(), z.number()])),
]);

const ActionParticleSchema = z.object({
  particles: ParticlesSchema,
  notes: z.string().optional(),
});

const HitPatternSchema = z.object({
  pattern: z.array(ParticlesSchema),
  notes: z.string().optional(),
});

const PeriodicConfigSchema = z.object({
  procs: z.number(),
  particles: ParticlesSchema,
  notes: z.string().optional(),
});

const ParticleEntrySchema = z.object({
  element: z.string(),
  emissionUnknown: z.boolean().optional(),
  source: z.enum(["fandom", "gcsim", "lunaris", "manual"]).optional(),
  spawnPoint: z.enum(["Character", "Enemy", "Construct"]).optional(),
  E: ActionParticleSchema.optional(),
  holdE: ActionParticleSchema.optional(),
  specialE: ActionParticleSchema.optional(),
  NA: HitPatternSchema.optional(),
  CA: HitPatternSchema.optional(),
  PA: HitPatternSchema.optional(),
  periodic: z
    .object({
      E: PeriodicConfigSchema.optional(),
      Q: PeriodicConfigSchema.optional(),
    })
    .optional(),
  _unmodeled: z.array(z.string()).optional(),
});

export const particles = enabledCharacters<ParticleEntry>(
  z.record(z.string(), ParticleEntrySchema).parse(particlesData)
);

// ─── Battery ER assumption ───

/**
 * ER% assumed for a character whose kit scales the energy it GIVES by its own
 * Energy Recharge (Kujou Sara A4, Dori A4, Raiden A4).
 *
 * The calculator deliberately never reads a real ER stat — it produces the
 * requirement that feeds the damage optimizer (see docs/er-calc-design.md §3.1).
 * Solving such a gift against the *recipient's* candidate ER is simply wrong
 * (Sara's gift is scaled by Sara's stat, not the carry's), and solving it
 * against the giver's own requirement creates a fixed point. So we assume the
 * giver is built for ER and resolve these terms to a constant.
 */
export const ASSUMED_BATTERY_ER = 250;

// ─── Energy multipliers ───

export const SAME_ELEMENT_PARTICLE = 3.0;
export const DIFF_ELEMENT_PARTICLE = 1.0;
export const CLEAR_PARTICLE = 2.0;
export const ORB_MULTIPLIER = 3.0;

// ─── Elemental Resonance ───

/** Party size required for any Elemental Resonance to be active. */
export const RESONANCE_PARTY_SIZE = 4;

/** Electro members required for High Voltage (Electro Resonance). */
export const ELECTRO_RESONANCE_MEMBERS = 2;

/** Particles High Voltage generates per trigger, and its internal cooldown in
 *  seconds: "When Electro-Charged, Superconduct, Overloaded, Quicken,
 *  Aggravate, Hyperbloom or an Electro-infused Swirl is triggered, 1 Electro
 *  particle is generated. CD: 5s." */
export const ELECTRO_RESONANCE_PARTICLES = 1;
export const ELECTRO_RESONANCE_ICD = 5;

/**
 * Off-field characters receive reduced energy from particles.
 * Formula: 1.0 - 0.1 × partySize (matches gcsim pkg/core/player/character/energy.go).
 */
export const OFF_FIELD_MULTIPLIER: Record<number, number> = {
  1: 1.0,
  2: 0.8,
  3: 0.7,
  4: 0.6,
};

// ─── Action classification sets ───

/** Direct per-cast particle-producing actions. */
export const DIRECT_PARTICLE_ACTIONS = new Set<ActionType>([
  "E",
  "holdE",
  "specialE",
]);

/** Per-hit pattern actions (infusion chars). */
export const PATTERN_ACTIONS = new Set<ActionType>(["NA", "CA", "PA"]);

/** Actions that consume energy (burst). */
export const BURST_ACTIONS = new Set<ActionType>(["Q", "specialQ"]);

/** Actions that trigger periodic deployments (E/holdE → periodic.E, Q/specialQ → periodic.Q). */
export const PERIODIC_E_TRIGGERS = new Set<ActionType>([
  "E",
  "holdE",
  "specialE",
]);
export const PERIODIC_Q_TRIGGERS = new Set<ActionType>(["Q", "specialQ"]);

// ─── NA energy model ───

/**
 * NA on-hit energy pity model (matches gcsim pkg/core/energy.go SetupOnNormalHitEnergy).
 * Each hit rolls against `base` probability; on fail, probability increases by `increment`.
 * On proc: 1 flat energy to the attacker, probability resets to `base`.
 * On character swap-in: probability resets to `base`.
 *
 * Expected hits per proc (ercalc uses survival-probability tracking for "expected" mode):
 *   sword    base=0.10 dp=0.05  → ~4.52 hits  (~0.22 energy/hit)
 *   claymore base=0.00 dp=0.10  → ~4.66 hits  (~0.21 energy/hit)
 *   polearm  base=0.00 dp=0.04  → ~6.95 hits  (~0.14 energy/hit)
 *   bow      base=0.00 dp=0.05  → ~6.29 hits  (~0.16 energy/hit)
 *   catalyst base=0.00 dp=0.10  → ~4.66 hits  (~0.21 energy/hit)
 */
export const NA_PITY: Record<string, NAPityConfig> = {
  sword: { base: 0.1, increment: 0.05 },
  claymore: { base: 0.0, increment: 0.1 },
  polearm: { base: 0.0, increment: 0.04 },
  bow: { base: 0.0, increment: 0.05 },
  catalyst: { base: 0.0, increment: 0.1 },
};
/** Fallback when weaponType is absent — use sword as default. */
export const NA_PITY_DEFAULT: NAPityConfig = { base: 0.1, increment: 0.05 };

// ─── Param defaults (talent level 10) ───

/** Last-resort defaults when character_stats talent data is missing.
 *  Prefer real `getTalentParam` lookups; keep these only for edge cases. */
export const PARAM_DEFAULTS: Record<string, number> = {};

// Action/source labels live in i18n-app.ts `erActions` — access via `t.erAction(key)`.

// ─── UI constants ───

/** Standard chip height for timeline action blocks. */
export const CHIP_H = "h-7";
