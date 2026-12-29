/**
 * Pure routing functions for account import decisions.
 *
 * All functions are side-effect free: they take current store state + import
 * parameters and return a discriminated action descriptor. The component executes
 * the action (store writes, toasts, dialog open). This separation makes every
 * routing path unit-testable without a React component or store.
 */

import {
  DEFAULT_ACCOUNT_PROFILE_ID,
  uidToAccountProfileId,
} from "@/domain/game-account/accountProfile";
import {
  type ProfileIdentity,
  planProfile,
  profileLabel,
} from "@/domain/game-account/profilePolicy";
import type {
  AccountProfileId,
  AccountState,
} from "@/domain/game-account/types";
import type { AccountData } from "@/domain/models";
import type {
  GOODData,
  GOODImportOptions,
  PresentSections,
} from "../../providers/scanner/formats/goodConversion";

// ─── Shared types ─────────────────────────────────────────────────────────────

export type PendingImport = {
  type: "json" | "uid";
  uid: string;
  data: AccountData;
  nickname: string;
  clearBeforeImport?: boolean;
  /** For partial GOOD imports via dialog — re-convert + merge at resolution time. */
  rawGOOD?: GOODData;
  goodImportOptions?: GOODImportOptions;
  presentSections?: PresentSections;
  /** Local-only achievement completion imported by replacement when present. */
  earnedAchievementIds?: number[];
};

/** Write data directly to the store, then set it active. */
export type DirectImport = {
  kind: "direct";
  id: AccountProfileId;
  promoteToId?: AccountProfileId;
  data: AccountData;
  name: string;
  activeId: AccountProfileId;
};

/** Open the account-manager dialog so the user can choose a target. */
export type OpenDialog = {
  kind: "dialog";
  pendingImport: PendingImport;
};

export type ResolveResult =
  | {
      kind: "apply";
      /** Write data here first. */
      id: AccountProfileId;
      data: AccountData;
      name?: string;
      /**
       * If set, call promoteToUid(id, promoteToId) after writing.
       * The profile key moves from `id` to `promoteToId`.
       */
      promoteToId?: AccountProfileId;
      /** Set as the active account after all writes (equals promoteToId when set). */
      activeId: AccountProfileId;
    }
  | {
      /**
       * Target account disappeared between dialog open and confirmation
       * (e.g. deleted in another tab). The component should close the dialog
       * and show an error — do NOT silently no-op.
       */
      kind: "account_not_found";
    };

// ─── Routing functions ────────────────────────────────────────────────────────

/** Resolve the write key, optional promotion and label as one decision. */
export function resolveIdentifiedImportTarget(
  accounts: Record<AccountProfileId, AccountState>,
  identity: ProfileIdentity,
  binding: "bind" | "separate" = "bind"
): {
  accountId: AccountProfileId;
  promoteToId?: AccountProfileId;
  name: string;
} {
  const { uid } = identity;
  if (!/^[1-9]\d{8,9}$/.test(uid)) throw new Error("Invalid account UID");
  const id = uidToAccountProfileId(uid);
  if (id === null) throw new Error("Invalid account UID");
  const target = planProfile(
    accounts[id]?.id,
    binding === "bind" ? accounts[DEFAULT_ACCOUNT_PROFILE_ID]?.id : undefined,
    () => id
  );
  return {
    accountId: target.key,
    ...(target.kind === "bind" ? { promoteToId: id } : {}),
    name: profileLabel(identity, { customName: accounts[target.key]?.name }),
  };
}

/**
 * Route a local (GOOD JSON) import.
 *
 * Paths:
 * 1. UID provided → direct overwrite/create for that UID profile
 * 2. No UID + empty store → create "default"
 * 3. No UID + existing profiles → open dialog
 */
export function routeLocalImport(
  accounts: Record<AccountProfileId, AccountState>,
  data: AccountData,
  target: ReturnType<typeof resolveIdentifiedImportTarget> | null,
  defaultAccountName: string
): DirectImport | OpenDialog {
  if (target) {
    return {
      kind: "direct",
      id: target.accountId,
      promoteToId: target.promoteToId,
      data,
      name: target.name,
      activeId: target.promoteToId ?? target.accountId,
    };
  }

  if (Object.keys(accounts).length === 0) {
    return {
      kind: "direct",
      id: DEFAULT_ACCOUNT_PROFILE_ID,
      data,
      name: defaultAccountName,
      activeId: DEFAULT_ACCOUNT_PROFILE_ID,
    };
  }

  return {
    kind: "dialog",
    pendingImport: { type: "json", uid: "", data, nickname: "" },
  };
}

/**
 * Route an Enka (UID-based) import.
 *
 * Paths:
 * 1. UID profile already exists → direct merge or overwrite
 * 2. No UID profile, "default" exists → open dialog (update default or create new)
 * 3. No UID profile, no "default" → create UID profile directly
 */
export function routeUidImport(
  accounts: Record<AccountProfileId, AccountState>,
  uid: string,
  data: AccountData,
  nickname: string,
  clearBeforeImport: boolean,
  mergeData: (old: AccountData, incoming: AccountData) => AccountData
): DirectImport | OpenDialog {
  const target = resolveIdentifiedImportTarget(accounts, { uid, nickname });
  if (target.promoteToId !== undefined) {
    return {
      kind: "dialog",
      pendingImport: { type: "uid", uid, data, nickname, clearBeforeImport },
    };
  }

  const existingAccount = accounts[target.accountId];
  return {
    kind: "direct",
    id: target.accountId,
    data:
      existingAccount && !clearBeforeImport
        ? mergeData({ ...existingAccount.data }, data)
        : data,
    name: target.name,
    activeId: target.accountId,
  };
}

/**
 * Route a dialog resolution (user chose what to do with a pending import).
 *
 * For UID imports targeting a non-UID-keyed profile (i.e. "default"), the
 * result encodes a key promotion so the profile can be routed directly on the
 * next import.
 */
export function routeResolveImport(
  accounts: Record<AccountProfileId, AccountState>,
  pendingImport: PendingImport,
  action: "overwrite" | "merge" | "create",
  targetId: AccountProfileId,
  renamedName: string | undefined,
  mergeData: (old: AccountData, incoming: AccountData) => AccountData
): ResolveResult {
  // Only an explicit "create separate" selection may skip binding Default.
  // Re-resolve against current state in case sync ran while the dialog was open.
  const identified =
    pendingImport.type === "uid"
      ? resolveIdentifiedImportTarget(
          accounts,
          pendingImport,
          action === "create" ? "separate" : "bind"
        )
      : undefined;
  const id = identified?.accountId ?? targetId;
  const existing = accounts[id];
  if (!existing && action !== "create") return { kind: "account_not_found" };
  const data =
    action === "merge" && existing
      ? mergeData({ ...existing.data }, pendingImport.data)
      : pendingImport.data;
  const name =
    identified?.name ??
    renamedName ??
    (action === "create"
      ? id === DEFAULT_ACCOUNT_PROFILE_ID
        ? "Default Account"
        : String(id)
      : undefined);
  return {
    kind: "apply",
    id,
    data,
    ...(name ? { name } : {}),
    promoteToId: identified?.promoteToId,
    activeId: identified?.promoteToId ?? id,
  };
}
