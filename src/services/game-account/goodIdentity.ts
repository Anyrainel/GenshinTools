import { profileName } from "@/domain/game-account/accountProfile";
import type { AccountState } from "@/domain/game-account/types";

/** Keep a player's custom profile label when enriching a default or UID profile. */
export function identifiedAccountName(
  account: AccountState | undefined,
  identity: { uid: string; nickname?: string }
): string {
  const id = Number(identity.uid);
  const name = profileName(id, account?.name ?? "");
  if (name !== identity.uid && name !== `Account ${identity.uid}`) return name;
  return profileName(id, identity.nickname ?? identity.uid);
}
