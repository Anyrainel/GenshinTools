// Shared by both sites. Edit in GGStarRail and run scripts/sync-profile-policy.mjs.
// No game types, storage, provider validation or I/O belongs in this module.
export interface ProfileIdentity {
  uid: string;
  nickname?: string;
}

/** Resolve validated identities before merging any inventory or settings. */
export function planProfile<Key extends string | number>(
  matching: Key | undefined,
  unbound: Key | undefined,
  create: () => Key
) {
  if (matching !== undefined) return { kind: "match", key: matching } as const;
  if (unbound !== undefined) return { kind: "bind", key: unbound } as const;
  return { kind: "create", key: create() } as const;
}

// Labels are never identity. Treat generated labels as missing, including
// values inherited from older imports or supplied as provider nicknames.
export function usableProfileName(uid: string, value?: string) {
  const name = typeof value === "string" ? value.trim() : "";
  if (
    !name ||
    name === uid ||
    name === `Account ${uid}` ||
    /^(?:<?(?:默认账号|默认档案|默认账户|default(?: account| profile)?)>?|account 0|0)$/i.test(
      name
    )
  )
    return undefined;
  return name;
}

export function profileNickname(identity: ProfileIdentity, previous?: string) {
  return (
    usableProfileName(identity.uid, identity.nickname) ??
    usableProfileName(identity.uid, previous)
  );
}

/** Local custom names win. Refresh provider nicknames only with real names. */
export function profileLabel(
  { uid, nickname }: ProfileIdentity,
  previous?: { customName?: string; nickname?: string }
): string {
  return (
    usableProfileName(uid, previous?.customName) ??
    profileNickname({ uid, nickname }, previous?.nickname) ??
    uid
  );
}
