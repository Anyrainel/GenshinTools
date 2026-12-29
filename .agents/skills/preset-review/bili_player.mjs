// Let the regular web player resolve its own subtitle links. No media files are saved.

import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const { bv, part, cid, session } = JSON.parse(readFileSync(0, "utf8"));
if (!/^BV[a-zA-Z0-9]{10}$/.test(bv) || !Number.isSafeInteger(part) || part < 1)
  throw Error("Invalid video");
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  if (session) {
    await ctx.addCookies(
      ["api", "www"].map((host) => ({
        name: "SESSDATA",
        value: session,
        url: `https://${host}.bilibili.com/`,
        httpOnly: true,
        secure: true,
      }))
    );
  }
  const page = await ctx.newPage();
  let matched = false;
  const subtitle = page
    .waitForResponse(
      (r) => {
        const u = new URL(r.url());
        if (
          u.hostname === "api.bilibili.com" &&
          u.pathname === "/x/v2/subtitle/web/view" &&
          u.searchParams.get("oid") === String(cid)
        )
          matched = true;
        return (
          matched &&
          r.ok() &&
          [
            "aisubtitle.hdslb.com",
            "i0.hdslb.com",
            "i1.hdslb.com",
            "i2.hdslb.com",
          ].includes(u.hostname) &&
          (u.hostname === "aisubtitle.hdslb.com" ||
            u.pathname.includes("/subtitle/"))
        );
      },
      { timeout: 15000 }
    )
    .catch(() => null);
  await page.goto(`https://www.bilibili.com/video/${bv}/?p=${part}`, {
    waitUntil: "domcontentloaded",
    timeout: 18000,
  });
  const choice = page
    .locator(".bpx-player-ctrl-subtitle-language-item")
    .filter({ hasText: /中文|简体/ })
    .first();
  await choice.waitFor({ state: "attached", timeout: 8500 });
  await choice.evaluate((e) => e.click());
  const response = await subtitle;
  if (!response) throw Error("No subtitle response");
  const { body } = await response.json();
  process.stdout.write(JSON.stringify(body));
} catch {
  process.exitCode = 1;
} finally {
  await browser.close();
}
