import type {
  Element,
  Faction,
  Rarity,
  ReactionType,
  Region,
  StellarReactionType,
  WeaponType,
} from "@/domain/enums";
import {
  charactersById,
  isPreviewEnhancedCharacter,
} from "@/domain/reference/catalog";
import {
  characterStatsResource,
  getCharacterDisplayMeta,
} from "@/domain/reference/stats";
import { charInfo } from "@/generated/catalog/characterInfo";
import { previewCharacterEnhancements } from "@/generated/catalog/previewEnhancements";
import {
  LUNAR_SUPERSEDES,
  PHEC_ELEMENTS,
  RADIANCE_CAPABILITIES,
  REACTION_AURA_TRIGGER,
  REACTION_ELEMENT_REQUIREMENTS,
  STELLAR_ENABLERS,
  STELLAR_SUPERSEDES,
} from "../constants";

/**
 * Immutable team metadata: elements, regions, rarities, factions.
 * Constructed once per team configuration. Provides query helpers
 * for conditional buff evaluation.
 */

export class TeamMeta {
  readonly characters: string[];
  readonly constellations: Record<string, number>;
  readonly charLevels: Record<string, number>;
  /** From character_stats.json when loaded; undefined if character not in stats. */
  readonly elements: Record<string, Element | undefined>;
  readonly regions: Record<string, Region | undefined>;
  /** Rarity from stats when present, else from CharacterResource. */
  readonly rarities: Record<string, Rarity>;
  readonly factions: Record<string, Faction>;
  readonly weaponTypes: Record<string, WeaponType | undefined>;
  readonly energies: Record<string, number>;
  readonly isHealer: Record<string, boolean>;
  readonly isShielder: Record<string, boolean>;
  /** 4pc artifact set IDs equipped by each character (charId → setId) */
  readonly artifactSets: Record<string, string>;
  /** Persistent element aura on the enemy, injected into reaction checks. */
  readonly enemyAura?: Element;

  constructor(
    characterIds: string[],
    constellations: Record<string, number> = {},
    artifactSets: Record<string, string> = {},
    enemyAura?: Element,
    charLevels: Record<string, number> = {}
  ) {
    this.characters = characterIds;
    this.constellations = constellations;
    this.charLevels = charLevels;
    this.elements = {};
    this.regions = {};
    this.rarities = {};
    this.factions = {};
    this.weaponTypes = {};
    this.energies = {};
    this.isHealer = {};
    this.isShielder = {};
    this.artifactSets = artifactSets;
    this.enemyAura = enemyAura;

    const charStatsData = characterStatsResource.peek();
    for (const id of characterIds) {
      const resource = charactersById[id];
      if (!resource) throw new Error(`Unknown character ID: ${id}`);
      const stats = charStatsData?.[id];
      const meta = getCharacterDisplayMeta(resource, stats);
      this.elements[id] = meta.element;
      this.regions[id] = meta.region;
      this.rarities[id] = meta.rarity;
      this.weaponTypes[id] = meta.weaponType;

      const info = charInfo[id];
      const cons = constellations[id] ?? 0;
      this.factions[id] = info?.faction ?? "None";
      this.energies[id] = info?.energy ?? 0;
      this.isHealer[id] = info?.healerC !== undefined && cons >= info.healerC;
      this.isShielder[id] =
        info?.shielderC !== undefined && cons >= info.shielderC;
    }
  }

  hasHealer(): boolean {
    return Object.values(this.isHealer).some(Boolean);
  }

  hasShielder(): boolean {
    return Object.values(this.isShielder).some(Boolean);
  }

  isEnlightened(charId: string): boolean {
    return (
      this.characters.includes(charId) &&
      (!previewCharacterEnhancements.includes(charId) ||
        this.isPreviewEnhanced(charId)) &&
      (charInfo[charId]?.enlightenedAspects?.length ?? 0) > 0
    );
  }

  isPreviewEnhanced(charId: string): boolean {
    return (
      this.characters.includes(charId) && isPreviewEnhancedCharacter(charId)
    );
  }

  /** Accord only requires both traits; one dual-trait character suffices. */
  hasAccord(): boolean {
    return (
      this.characters.some(
        (id) =>
          this.isEnlightened(id) &&
          charInfo[id]?.enlightenedAspects?.includes("RadiantYang")
      ) &&
      this.characters.some(
        (id) =>
          this.isEnlightened(id) &&
          charInfo[id]?.enlightenedAspects?.includes("ProfoundYin")
      )
    );
  }

  /** Peak E/Q availability; Grand Accord requires two distinct characters. */
  hasGrandAccord(): boolean {
    return this.characters.some(
      (yangId) =>
        this.isEnlightened(yangId) &&
        charInfo[yangId]?.enlightenedAspects?.includes("RadiantYang") &&
        this.characters.some(
          (yinId) =>
            yinId !== yangId &&
            this.isEnlightened(yinId) &&
            charInfo[yinId]?.enlightenedAspects?.includes("ProfoundYin")
        )
    );
  }

  /**
   * Peak combat availability of a Polestar Field. Mitya's burst creates
   * carried Prisms that create the field even without a Cryo teammate.
   * Stellar Swirl grants its own Radiance state, rather than this field.
   */
  hasPolestarField(): boolean {
    return (
      this.characters.includes("mitya") || this.hasReaction("stellarConduct")
    );
  }

  hasEnhancedPolestarField(): boolean {
    return this.characters.includes("anastasya") && this.hasPolestarField();
  }

  /** Peak source-supported state; applicable Stellar-Conduct takes priority. */
  getRadianceState(charId: string): StellarReactionType | null {
    if (!this.characters.includes(charId)) return null;
    const capabilities = RADIANCE_CAPABILITIES[charId];
    if (!capabilities) return null;
    if (capabilities.includes("stellarConduct") && this.hasPolestarField())
      return "stellarConduct";
    if (
      capabilities.includes("stellarSwirl") &&
      this.hasReaction("stellarSwirl")
    )
      return "stellarSwirl";
    return null;
  }

  countByElement(element: Element): number {
    return Object.values(this.elements).filter(
      (e): e is Element => e === element
    ).length;
  }

  countByRegion(region: Region): number {
    return Object.values(this.regions).filter((r): r is Region => r === region)
      .length;
  }

  countByFaction(faction: Faction): number {
    return Object.values(this.factions).filter((f) => f === faction).length;
  }

  /**
   * Element + enabler checks for a reaction, without lunar/stellar supersede.
   * Used internally so stellar supersede can test Stellar-Conduct availability
   * without recursive hasReaction calls.
   */
  private meetsReactionRequirements(
    reaction: ReactionType,
    charId?: string
  ): boolean {
    const req = REACTION_ELEMENT_REQUIREMENTS[reaction];
    if (!req) return false;

    const charEl = charId ? this.elements[charId] : undefined;
    if (charId && !charEl) return false;

    const teamElements = Object.values(this.elements).filter(
      (e): e is Element => e != null
    );

    // For reactions with aura/trigger semantics, when enemy aura is set it
    // fixes the aura side — the character must supply the trigger element.
    const auraTrigger = REACTION_AURA_TRIGGER[reaction];
    if (auraTrigger && this.enemyAura) {
      const matchingPairs = auraTrigger.filter(
        (p) => p.aura === this.enemyAura
      );
      if (matchingPairs.length === 0) return false;

      if (charEl) {
        return matchingPairs.some((p) => p.trigger === charEl);
      }
      return matchingPairs.some((p) => teamElements.includes(p.trigger));
    }

    if (this.enemyAura && !teamElements.includes(this.enemyAura)) {
      teamElements.push(this.enemyAura);
    }
    let charParticipates = !charId;
    const hasElements = req.requiredElements.every((group) => {
      if (charEl && group.includes(charEl)) {
        charParticipates = true;
        return true;
      }
      return group.some((el) => teamElements.includes(el));
    });

    if (!hasElements || !charParticipates) return false;

    // Sandrone/Odette/Vesna P3: Stellar reactions require an enabler in the party.
    if (req.requiresStellarConductEnabler) {
      const enablers = STELLAR_ENABLERS[reaction as StellarReactionType];
      if (!enablers?.some((id) => this.characters.includes(id))) return false;
    }

    if (req.requiresMoonsign5StarParticipant) {
      const validMoonsign5 = this.characters.some((id) => {
        const isMoonsign5 =
          this.factions[id] === "Moonsign" && this.rarities[id] === 5;
        if (!isMoonsign5) return false;
        const participantEl = this.elements[id];
        return (
          participantEl != null &&
          req.requiredElements.some((group) => group.includes(participantEl))
        );
      });
      if (!validMoonsign5) return false;
    }

    if (req.requiresGeoOrClaymore) {
      const hasGeoOrClaymore = this.characters.some(
        (id) =>
          this.elements[id] === "Geo" || this.weaponTypes[id] === "Claymore"
      );
      if (!hasGeoOrClaymore) return false;
    }

    return true;
  }

  hasReaction(reaction: ReactionType, charId?: string): boolean {
    if (!this.meetsReactionRequirements(reaction, charId)) return false;

    if (reaction === "swirl") {
      return PHEC_ELEMENTS.some((element) => this.hasSwirl(element));
    }

    const teamElements = Object.values(this.elements).filter(
      (e): e is Element => e != null
    );
    if (this.enemyAura && !teamElements.includes(this.enemyAura)) {
      teamElements.push(this.enemyAura);
    }

    // Lunar reactions supersede base reactions when possible.
    const supersede = LUNAR_SUPERSEDES[reaction];
    if (supersede && this.hasReaction(supersede.lunar)) {
      if (!supersede.survivalElements) return false;
      return supersede.survivalElements.some((el) => teamElements.includes(el));
    }

    // Sandrone P3/Odette P3: 超导 → 星超导, 扩散 → 星扩散 — transformative reactions are replaced
    // when Stellar reactions are available.
    const stellarSupersede = STELLAR_SUPERSEDES[reaction];
    if (
      stellarSupersede &&
      this.meetsReactionRequirements(stellarSupersede.stellar, charId)
    ) {
      if (!stellarSupersede.survivalElements) return false;
      return stellarSupersede.survivalElements.some((el) =>
        teamElements.includes(el)
      );
    }

    return true;
  }

  /** Ordinary Swirl availability for one aura element, after Stellar conversion. */
  hasSwirl(element: Element): boolean {
    if (!PHEC_ELEMENTS.includes(element)) return false;
    const teamElements = Object.values(this.elements);
    if (!teamElements.includes("Anemo")) return false;
    if (this.enemyAura !== element && !teamElements.includes(element))
      return false;
    const supersede = STELLAR_SUPERSEDES.swirl;
    return (
      !supersede ||
      !this.meetsReactionRequirements(supersede.stellar) ||
      (supersede.survivalElements?.includes(element) ?? false)
    );
  }

  /**
   * Compute passive talent level bonuses.
   * - Tartaglia P3 "Master of Weaponry": +1 Normal Attack (A) for all party members (unconditional)
   * - Skirk P3 "Mutual Weapons Mentorship": +1 Skill (E) for all party members
   *   (only when all characters are Hydro or Cryo, with at least 1 of each)
   * - Lohen P3 "When the Mood Strikes": +1 Skill (E) for Lohen himself while
   *   High Spirits is active. Under the peak-damage model the 9s/15s window
   *   is assumed to cover a typical post-E rotation.
   *
   * `targetCharId` scopes self-only bonuses. Team-wide bonuses ignore it.
   */
  talentPassiveBonuses(targetCharId?: string): {
    A: number;
    E: number;
    Q: number;
  } {
    const bonus = { A: 0, E: 0, Q: 0 };
    if (this.characters.includes("tartaglia")) {
      bonus.A += 1;
    }
    if (this.characters.includes("skirk")) {
      const elements = Object.values(this.elements).filter(
        (e): e is Element => e != null
      );
      const allHydroOrCryo = elements.every(
        (e) => e === "Hydro" || e === "Cryo"
      );
      const hasHydro = elements.some((e) => e === "Hydro");
      const hasCryo = elements.some((e) => e === "Cryo");
      if (allHydroOrCryo && hasHydro && hasCryo) {
        bonus.E += 1;
      }
    }
    // Lohen P3: self-only +1 E (High Spirits) — applies only to Lohen himself.
    if (targetCharId === "lohen" && this.characters.includes("lohen")) {
      bonus.E += 1;
    }
    return bonus;
  }
}
