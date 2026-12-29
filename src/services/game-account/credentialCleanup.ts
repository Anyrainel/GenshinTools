/** Retire only the explicitly named pre-ephemeral HoYoLAB fields. */
export function clearLegacyHoyolabCredentials() {
  try {
    for (const key of [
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
    ])
      localStorage.removeItem(key);
  } catch {
    /* Storage may be disabled. Do not block startup. */
  }
}
