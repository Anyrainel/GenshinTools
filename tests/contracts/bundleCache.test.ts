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

it("reserves immutable slots for the released roster and ignores stable JSON URLs", () => {
  const rules = cacheRules("", [
    ...Array.from({ length: 110 }, (_, i) => ({
      name: `assets/page${i}-abcdefgh.js`,
      size: 9000,
      startup: false,
    })),
    { name: "assets/characters_zh-1234abcd.json", size: 10, startup: false },
    { name: "assets/current.json", size: 90000, startup: false },
  ]);
  expect(rules).toContain("/assets/characters_zh-1234abcd.json");
  expect(rules).not.toContain("current.json");
  expect(rules.match(/^\//gm)).toHaveLength(100);
});
