let override: boolean | undefined;
let pageMode: boolean | undefined;

// Catalogs initialize during module evaluation, before the first worker
// message. A dedicated worker has its name at that point but no localStorage.
const PREVIEW_WORKER = "genshin-preview";
const RELEASED_WORKER = "genshin-released";

export function calculatorWorkerName(): string {
  return betaEnabled() ? PREVIEW_WORKER : RELEASED_WORKER;
}

/** Allows tests to exercise formal kits while retaining unreleased registries. */
export function previewEnhancementsEnabled(): boolean {
  if (
    typeof process !== "undefined" &&
    process.env?.__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__ === "false"
  )
    return false;
  return betaEnabled();
}
export function setBetaOverride(value: boolean): void {
  override = value;
}

// Catalogs and stat resources are initialized once. Keep late loaders, formula
// selections and newly created workers on that mode until the next reload,
// even when a different tab or the temporary shortcut changes the preference.
export function betaEnabled(): boolean {
  if (import.meta.env?.MODE === "test") return betaPreference();
  pageMode ??= betaPreference();
  return pageMode;
}

export function betaPreference(): boolean {
  if (typeof window === "undefined" && typeof self !== "undefined") {
    if (self.name === PREVIEW_WORKER) return true;
    if (self.name === RELEASED_WORKER) return false;
  }
  if (
    typeof process !== "undefined" &&
    process.env?.__BETA_ENABLED_OVERRIDE__ === "true"
  )
    return true;
  if (import.meta.env?.MODE === "test") return false;
  if (override !== undefined) return override;
  try {
    const raw = localStorage.getItem("enable-beta");
    if (raw === "true" || raw === "false") return raw === "true";
    if (raw !== null) {
      const enabled = JSON.parse(raw).state.enabled;
      if (typeof enabled === "boolean") return enabled;
    }
  } catch {
    /* Storage may be unavailable. */
  }
  return !!import.meta.env?.DEV;
}
