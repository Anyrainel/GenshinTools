import { afterEach, expect, it, vi } from "vitest";
import { calculatorWorkerName } from "@/config/beta";
import formalStats from "@/generated/catalog/character_stats.json";

afterEach(() => {
  localStorage.removeItem("enable-beta");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([false, true])(
  "keeps the loaded catalog mode (%s) until a reload",
  async (enabled) => {
    vi.stubEnv("MODE", "production");
    vi.stubEnv("__BETA_ENABLED_OVERRIDE__", undefined);
    vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", undefined);
    localStorage.setItem("enable-beta", String(enabled));
    vi.resetModules();
    const beta = await import("@/config/beta");
    expect(beta.betaEnabled()).toBe(enabled);
    const worker = beta.calculatorWorkerName();
    localStorage.setItem("enable-beta", String(!enabled));
    expect(beta.betaPreference()).toBe(!enabled);
    expect(beta.previewEnhancementsEnabled()).toBe(enabled);
    beta.setBetaOverride(!enabled);
    expect(beta.calculatorWorkerName()).toBe(worker);
    vi.resetModules();
    expect((await import("@/config/beta")).betaEnabled()).toBe(!enabled);
  }
);

it.each([false, true])(
  "initializes worker catalogs and stat loaders with the page's preview setting (%s)",
  async (enabled) => {
    vi.stubEnv("__BETA_ENABLED_OVERRIDE__", String(enabled));
    vi.stubEnv("__PREVIEW_ENHANCEMENTS_ENABLED_OVERRIDE__", undefined);
    const name = calculatorWorkerName();
    // A worker starts without page storage. Even a conflicting default
    // must not choose a different kit than the one displayed on the page.
    vi.stubEnv("__BETA_ENABLED_OVERRIDE__", String(!enabled));
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("self", { name });
    vi.resetModules();
    await import("@/providers/reference/statLoaders");
    const { charactersById, isPreviewEnhancedCharacter } = await import(
      "@/domain/reference/catalog"
    );
    const { characterStatsResource } = await import("@/domain/reference/stats");
    const stats = await characterStatsResource.preload();
    expect(Boolean(charactersById.pingmo)).toBe(enabled);
    expect(Boolean(stats.pingmo)).toBe(enabled);
    expect(isPreviewEnhancedCharacter("zhongli")).toBe(enabled);
    expect(stats.zhongli.talent).toEqual(
      enabled
        ? expect.not.objectContaining(formalStats.zhongli.talent)
        : formalStats.zhongli.talent
    );
    expect(stats.anastasya).toEqual(formalStats.anastasya);
  }
);

it("does not enable previews on a page with the same window name", async () => {
  vi.stubEnv("__BETA_ENABLED_OVERRIDE__", "true");
  const name = calculatorWorkerName();
  vi.stubEnv("__BETA_ENABLED_OVERRIDE__", "false");
  vi.stubGlobal("self", { name });
  vi.resetModules();
  const { charactersById } = await import("@/domain/reference/catalog");
  expect(charactersById.pingmo).toBeUndefined();
});
