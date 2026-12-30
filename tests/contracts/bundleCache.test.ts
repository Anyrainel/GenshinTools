import { expect, it } from "vitest";
import { cacheRules } from "../../contracts/bundleCache";

it("pins only emitted hashes within the Cloudflare rule budget", () => {
  const base = "/favicon.ico\n  Cache-Control: no-cache\n";
  const files = Array.from({ length: 150 }, (_, size) => ({
    size,
    name: `assets/page${size}-abcd1234.js`,
    startup: size === 0,
  }));
  const rules = cacheRules(base, [
    ...files,
    { name: "assets/old.js", size: 999, startup: true },
  ]);
  expect(rules.match(/^\//gm)).toHaveLength(100);
  expect(rules).toContain("/assets/page0-abcd1234.js");
  expect(rules).toContain("/assets/page149-abcd1234.js");
  expect(rules).not.toContain("/assets/old.js");
  expect(rules).not.toContain("/assets/page1-abcd1234.js");
  expect(rules).not.toContain("*");
});
