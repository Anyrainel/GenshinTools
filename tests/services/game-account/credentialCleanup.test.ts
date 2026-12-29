import { expect, it } from "vitest";
import { clearLegacyHoyolabCredentials } from "@/services/game-account/credentialCleanup";

it("removes only legacy one-use inputs and preserves profile storage", () => {
  const keys = [
    "gg_hoyolab_ltuid_v2",
    "gg_hoyolab_ltuid",
    "gg_hoyolab_cn_ltuid",
    "gg_hoyolab_os_ltuid",
    "gg_hoyolab_ltmid_v2",
    "gg_hoyolab_ltmid",
    "gg_hoyolab_ltoken_v2",
    "gg_hoyolab_ltoken",
    "gg_hoyolab_cn_ltoken",
    "gg_hoyolab_cn_account_id",
    "gg_hoyolab_cn_cookie_token",
    "gg_hoyolab_os_ltoken",
  ];
  for (const k of [...keys, "gg_hoyolab_settings", "genshin-account-storage"])
    localStorage.setItem(k, "fixture");
  clearLegacyHoyolabCredentials();
  for (const k of keys) expect(localStorage.getItem(k)).toBeNull();
  for (const k of ["gg_hoyolab_settings", "genshin-account-storage"]) {
    expect(localStorage.getItem(k)).toBe("fixture");
    localStorage.removeItem(k);
  }
});
