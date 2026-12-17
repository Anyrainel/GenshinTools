import { isValidImportUid } from "@/domain/game-account/accountProfile";
import artifactStatData from "@/generated/catalog/artifact_stat.json";
import { skillTypeMap, statIdMap } from "@/generated/catalog/enkaIdMap";
import type {
  ConversionWarning,
  GOODData,
  IGOODArtifact,
  IGOODCharacter,
  IGOODSubstat,
  IGOODWeapon,
} from "../scanner/formats/goodConversion";
import { DEFAULT_MULTI_ELEMENT_CHARACTER_ELEMENT } from "../scanner/formats/multiElementCharacters";

// --- Precise substat decoding from appendPropIdList ---

const FLAT_STATS = new Set(["hp", "atk", "def", "eleMas"]);

const goodToJsonKey: Record<string, string> = {
  hp: "hp",
  hp_: "hp%",
  atk: "atk",
  atk_: "atk%",
  def: "def",
  def_: "def%",
  critRate_: "cr",
  critDMG_: "cd",
  enerRech_: "er",
  eleMas: "em",
};

function toDisplay(goodKey: string, rawValue: number): number {
  if (FLAT_STATS.has(goodKey)) return rawValue;
  return Math.round(rawValue * 1e6) / 1e4;
}

/**
 * Decode a single appendPropId into { statKey, tierValue } or null.
 * The ID encodes: first digit = rarity (1-5), last digit = tier (1-4),
 * middle digits = stat group.
 */
function decodeAppendPropId(
  id: number
): { statKey: string; displayValue: number } | null {
  const statKey = statIdMap[String(id)];
  if (!statKey) return null;

  const tierIndex = (id % 10) - 1; // last digit 1-4 → index 0-3
  if (tierIndex < 0 || tierIndex > 3) return null;

  // Determine rarity from first digit
  const idStr = String(id);
  const firstDigit = Number(idStr[0]);
  const rarityKey =
    firstDigit === 5
      ? "rarity5"
      : firstDigit === 4
        ? "rarity4"
        : firstDigit === 3
          ? "rarity4"
          : null; // 3-star uses rarity4 tiers but with fewer; fall back
  if (!rarityKey) return null;

  const jsonKey = goodToJsonKey[statKey];
  if (!jsonKey) return null;

  const tiers = (
    artifactStatData.subStats as Record<string, Record<string, number[]>>
  )[rarityKey]?.[jsonKey];
  if (!tiers || tierIndex >= tiers.length) return null;

  return { statKey, displayValue: toDisplay(statKey, tiers[tierIndex]) };
}

/**
 * Compute precise substat display values by summing decoded tier values
 * from the appendPropIdList.
 */
function computePreciseSubstats(
  appendPropIdList: number[]
): Map<string, { value: number; rollCount: number }> {
  const sums = new Map<string, { value: number; rollCount: number }>();

  for (const id of appendPropIdList) {
    const decoded = decodeAppendPropId(id);
    if (!decoded) continue; // Skip unrecognized IDs (astral/elixir bonuses, etc.)
    const prev = sums.get(decoded.statKey);
    sums.set(decoded.statKey, {
      value:
        Math.round(((prev?.value ?? 0) + decoded.displayValue) * 100) / 100,
      rollCount: (prev?.rollCount ?? 0) + 1,
    });
  }

  return sums;
}

// --- Reverse ID maps (built lazily from game JSON data) ---

type IdEntry = { id: string };

function buildReverseMap(
  data: Record<string, IdEntry>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, entry] of Object.entries(data)) {
    map[entry.id] = key;
  }
  return map;
}

let charIdToKey: Record<string, string> | null = null;
let weaponIdToKey: Record<string, string> | null = null;
let artifactIdToKey: Record<string, string> | null = null;

async function ensureReverseMaps(): Promise<void> {
  if (charIdToKey) return;

  const [char4Mod, char5Mod, weaponMod, artifactMod] = await Promise.all([
    import("@/generated/catalog/character_4_en.json"),
    import("@/generated/catalog/character_5_en.json"),
    import("@/generated/catalog/weapon_en.json"),
    import("@/generated/catalog/artifact_en.json"),
  ]);

  charIdToKey = {
    ...buildReverseMap(char4Mod.default as Record<string, IdEntry>),
    ...buildReverseMap(char5Mod.default as Record<string, IdEntry>),
  };

  // Female Traveler (10000007) shares the same internal keys as male (10000005).
  // Her depot IDs are offset by +200 (e.g. male 504 → female 704).
  for (const [id, key] of Object.entries({ ...charIdToKey })) {
    if (id.startsWith("10000005-")) {
      const depotId = Number.parseInt(id.split("-")[1], 10);
      charIdToKey[`10000007-${depotId + 200}`] = key;
    }
  }

  // Some import payloads omit skillDepotId. Preserve as much identity as the
  // remaining avatar ID allows by using the current default variant.
  const defaultSuffix = `_${DEFAULT_MULTI_ELEMENT_CHARACTER_ELEMENT.toLowerCase()}`;
  for (const [id, key] of Object.entries({ ...charIdToKey })) {
    if (!key.endsWith(defaultSuffix) || !id.includes("-")) continue;
    charIdToKey[id.split("-")[0]] = key;
  }

  weaponIdToKey = buildReverseMap(weaponMod.default as Record<string, IdEntry>);
  artifactIdToKey = buildReverseMap(
    artifactMod.default as Record<string, IdEntry>
  );
}

type SlotKey = "flower" | "plume" | "sands" | "goblet" | "circlet";
type StatKey = string;

// --- Enka API Types ---

export interface EnkaResponse {
  playerInfo: PlayerInfo;
  avatarInfoList?: AvatarInfo[];
  ttl?: number;
  uid?: string;
}

export interface PlayerInfo {
  nickname: string;
  level: number;
  signature?: string;
  worldLevel?: number;
  nameCardId?: number;
  finishAchievementNum?: number;
  towerFloorIndex?: number;
  towerLevelIndex?: number;
  showAvatarInfoList?: ShowAvatarInfo[];
  showNameCardIdList?: number[];
  profilePicture?: ProfilePicture;
}

export interface ShowAvatarInfo {
  avatarId: number;
  level: number;
}

export interface ProfilePicture {
  avatarId?: number;
}

export interface AvatarInfo {
  avatarId: number | string;
  skillDepotId?: number;
  propMap?: Record<string, PropMapValue>;
  talentIdList?: number[];
  skillLevelMap?: Record<string, number>;
  equipList?: Equip[];
  fetterInfo?: {
    expLevel: number;
  };
}

export interface PropMapValue {
  type?: number;
  ival?: string;
  val?: string;
}

export interface Equip {
  itemId: number;
  reliquary?: ReliquaryInfo;
  weapon?: WeaponInfo;
  flat: EquipFlat;
}

export interface ReliquaryInfo {
  level: number;
  mainPropId: number;
  appendPropIdList?: number[];
}

export interface WeaponInfo {
  level: number;
  promoteLevel?: number;
  affixMap?: Record<string, number>;
}

export interface EquipFlat {
  nameTextMapHash: string;
  setNameTextMapHash?: string;
  rankLevel: number;
  itemType: "ITEM_WEAPON" | "ITEM_RELIQUARY";
  icon: string;
  setAndKindIcon?: string;
  equipType?: string;
  reliquarySubstats?: ReliquarySubstat[];
  weaponStats?: WeaponStat[];
}

export interface ReliquarySubstat {
  appendPropId: number;
  statValue: number;
}

export interface WeaponStat {
  appendPropId: number;
  statValue: number;
}

// Enka API endpoint. Browser imports must go through our Cloudflare proxy
// because the upstream Enka API does not provide browser-safe CORS.
const ENKA_DIRECT_API = "/api/enka/uid/";

/**
 * Determines if we're running on a deployment that has our Cloudflare proxy.
 * Returns true for Worker-capable deployments, custom domains, and localhost
 * when running via Wrangler.
 */
export function hasCloudflareProxyForLocation({
  hostname,
  port,
}: Pick<Location, "hostname" | "port">): boolean {
  // Production: Cloudflare Workers and custom-domain deployments
  if (
    hostname.endsWith(".pages.dev") ||
    hostname.endsWith(".workers.dev") ||
    hostname === "ggartifact.com" ||
    hostname.endsWith(".ggartifact.com")
  ) {
    return true;
  }

  // Development: Only when running through Wrangler.
  // If accessing via Vite directly (port 5173), Functions aren't available
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return port === "8787" || port === "8788";
  }

  return false;
}

export async function fetchEnkaData(input: string): Promise<EnkaResponse> {
  const uid = input?.trim();
  if (!isValidImportUid(uid)) {
    throw new Error("Invalid UID format");
  }

  const useCfProxy = hasCloudflareProxyForLocation(window.location);
  if (!useCfProxy) {
    throw new Error(
      "Enka import is not available from this app preview. Use the deployed site or try again later."
    );
  }

  let response: Response;

  try {
    response = await fetch(`${ENKA_DIRECT_API}${uid}`);
  } catch (error) {
    console.error("Cloudflare Enka proxy network error:", error);
    throw error;
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error("UID not found or player has not enabled details.");
    }
    // HTTP/2 omits statusText; read the body for a useful message
    let detail = response.statusText;
    try {
      const body = await response.text();
      if (body) {
        const json = JSON.parse(body);
        if (json.message) detail = json.message;
        else detail = body.slice(0, 200);
      }
    } catch {
      // ignore parse errors
    }
    throw new Error(
      `Enka API Error (${response.status}): ${detail || "unknown error"}`
    );
  }

  const data = (await response.json()) as EnkaResponse;
  if (!data.playerInfo) {
    throw new Error("Invalid Enka response");
  }

  return data;
}

const SLOT_MAP: Record<string, SlotKey> = {
  EQUIP_BRACER: "flower",
  EQUIP_NECKLACE: "plume",
  EQUIP_SHOES: "sands",
  EQUIP_RING: "goblet",
  EQUIP_DRESS: "circlet",
};

export interface EnkaConversionResult {
  data: GOODData;
  warnings: ConversionWarning[];
}

/**
 * Resolve an Enka avatar to an internal character key.
 * Tries compound key (avatarId-skillDepotId) first for multi-element characters
 * (Traveler, Manekin, Manekina), then falls back to bare avatarId.
 */
function resolveCharacterKey(avatar: AvatarInfo): string | undefined {
  const avatarId = String(avatar.avatarId);

  // If avatarId already contains a dash (compound key from Enka), try direct lookup
  if (avatarId.includes("-")) {
    return charIdToKey![avatarId];
  }

  // Try compound key with skillDepotId (for multi-element characters)
  if (avatar.skillDepotId) {
    const compoundKey = `${avatarId}-${avatar.skillDepotId}`;
    const key = charIdToKey![compoundKey];
    if (key) return key;
  }

  // Fall back to bare avatarId (works for regular single-element characters)
  return charIdToKey![avatarId];
}

export async function convertEnkaToGOOD(
  enkaData: EnkaResponse
): Promise<EnkaConversionResult> {
  await ensureReverseMaps();

  const characters: IGOODCharacter[] = [];
  const artifacts: IGOODArtifact[] = [];
  const weapons: IGOODWeapon[] = [];
  const warnings: ConversionWarning[] = [];
  const seenIds = new Set<string>();

  if (enkaData.avatarInfoList) {
    for (const avatar of enkaData.avatarInfoList) {
      const charKey = resolveCharacterKey(avatar);

      if (!charKey) {
        const charId = String(avatar.avatarId);
        if (!seenIds.has(charId)) {
          console.warn(`Unknown character ID: ${charId}`);
          warnings.push({ type: "character", key: `ID:${charId}` });
          seenIds.add(charId);
        }
        continue;
      }

      // Character — preserve element for multi-element characters in GOOD output
      const elementMatch = charKey.match(
        /^(?:traveler|manekin|manekina)_(\w+)$/
      );
      const talent = { auto: 1, skill: 1, burst: 1 };
      for (const [skillId, level] of Object.entries(
        avatar.skillLevelMap ?? {}
      )) {
        const type = skillTypeMap[skillId];
        if (type) talent[type] = level;
      }
      characters.push({
        key: charKey,
        level: Number(avatar.propMap?.["4001"]?.ival ?? 1),
        constellation: avatar.talentIdList?.length ?? 0,
        ascension: Number(avatar.propMap?.["1002"]?.ival ?? 0),
        ...(elementMatch && {
          element:
            elementMatch[1].charAt(0).toUpperCase() + elementMatch[1].slice(1),
        }),
        talent,
      });

      // Equips
      if (avatar.equipList) {
        for (const equip of avatar.equipList) {
          const flat = equip.flat;

          if (flat.itemType === "ITEM_WEAPON") {
            const weaponId = String(equip.itemId);
            const weaponKey = weaponIdToKey![weaponId];
            if (weaponKey && equip.weapon) {
              weapons.push({
                key: weaponKey,
                level: equip.weapon.level ?? 1,
                ascension: equip.weapon.promoteLevel ?? 0,
                refinement:
                  (equip.weapon.affixMap?.[
                    Object.keys(equip.weapon.affixMap)[0]
                  ] ?? 0) + 1,
                location: charKey,
                lock: false,
              });
            } else if (!weaponKey) {
              if (!seenIds.has(weaponId)) {
                warnings.push({ type: "weapon", key: `ID:${weaponId}` });
                seenIds.add(weaponId);
              }
            }
          } else if (flat.itemType === "ITEM_RELIQUARY" && equip.reliquary) {
            let foundSetId = "";
            if (flat.icon) {
              const match = flat.icon.match(/RelicIcon_(\d+)_/);
              if (match) foundSetId = match[1];
            }

            if (!foundSetId && flat.setAndKindIcon) {
              const match = flat.setAndKindIcon.match(/RelicIcon_(\d+)_/);
              if (match) foundSetId = match[1];
            }

            const setKey = artifactIdToKey![foundSetId];
            if (setKey) {
              const slotKey = SLOT_MAP[flat.equipType || ""];
              const mainStatId = equip.reliquary.mainPropId;
              const mainStatKey = statIdMap[String(mainStatId)];

              const substats: IGOODSubstat[] = [];

              // Try precise values from appendPropIdList first
              const preciseMap = equip.reliquary.appendPropIdList
                ? computePreciseSubstats(equip.reliquary.appendPropIdList)
                : null;

              if (preciseMap && flat.reliquarySubstats) {
                // Use precise values, but preserve the stat order from flat
                for (const sub of flat.reliquarySubstats) {
                  const statKey = statIdMap[String(sub.appendPropId)];
                  if (statKey) {
                    const precise = preciseMap.get(statKey);
                    substats.push({
                      key: statKey as StatKey,
                      value: precise?.value ?? sub.statValue,
                      ...(precise && { rollCount: precise.rollCount }),
                    });
                  }
                }
              } else if (flat.reliquarySubstats) {
                // Fallback: use rounded display values
                for (const sub of flat.reliquarySubstats) {
                  const statKey = statIdMap[String(sub.appendPropId)];
                  if (statKey) {
                    substats.push({
                      key: statKey as StatKey,
                      value: sub.statValue,
                    });
                  }
                }
              }

              if (slotKey && mainStatKey) {
                const totalRolls = equip.reliquary.appendPropIdList?.length;

                artifacts.push({
                  setKey,
                  slotKey,
                  level: (equip.reliquary.level ?? 1) - 1,
                  rarity: flat.rankLevel ?? 5,
                  mainStatKey: mainStatKey as StatKey,
                  location: charKey,
                  lock: false,
                  substats,
                  ...(totalRolls !== undefined && { totalRolls }),
                });
              }
            } else if (foundSetId) {
              if (!seenIds.has(foundSetId)) {
                warnings.push({ type: "artifact", key: `ID:${foundSetId}` });
                seenIds.add(foundSetId);
              }
            }
          }
        }
      }
    }
  }

  return {
    data: {
      format: "GOOD",
      version: 3,
      source: "enka",
      characters,
      artifacts,
      weapons,
    },
    warnings,
  };
}
