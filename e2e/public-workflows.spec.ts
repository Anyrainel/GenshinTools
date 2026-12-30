import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

const themes = [
  ["abyss", "Abyss"],
  ["mondstadt", "Mondstadt"],
  ["liyue", "Liyue"],
  ["inazuma", "Inazuma"],
  ["sumeru", "Sumeru"],
  ["fontaine", "Fontaine"],
  ["natlan", "Natlan"],
  ["snezhnaya", "Snezhnaya"],
  ["nodkrai", "Nod-Krai"],
] as const;

test.beforeEach(async ({ page }) => {
  // Persisted preferences suppress unrelated onboarding/update prompts.
  // Domain data is never injected: scanner imports use the public file input.
  await page.addInitScript(() => {
    if (!localStorage.getItem("app_language"))
      localStorage.setItem("app_language", "en");
    localStorage.setItem(
      "greeting-storage",
      JSON.stringify({
        version: 1,
        state: { onboardingCompleted: true, lastSeenUpdate: "2099-01-01" },
      })
    );
  });
});

function bundleErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["script", "stylesheet"].includes(response.request().resourceType())
    ) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

async function responsiveShell(page: Page) {
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("margin", "0px");
  await expect(page.locator("body")).not.toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)"
  );
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(1);
}

async function openTheme(page: Page) {
  const direct = page.getByRole("button", { name: "Theme", exact: true });
  if (await direct.isVisible()) await direct.click();
  else {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Theme", exact: true }).hover();
  }
}

async function dismissInitialBuildPrompt(page: Page) {
  await page
    .getByRole("dialog", { name: "Preset Builds Loaded", exact: true })
    .getByRole("button", { name: "Got it", exact: true })
    .click();
}

test("sort options keep a visible selection when tooltips open and close", async ({
  page,
  isMobile,
}) => {
  await page.goto("/artifact-filter/configure");
  await dismissInitialBuildPrompt(page);
  const filters = page.getByRole("button", { name: "Filters", exact: true });
  if (isMobile) await filters.click();

  const group = page.locator('[data-slot="toggle-group"]:visible').nth(2);
  const options = group.getByRole("radio");
  for (const name of ["Sort ascending", "Sort descending", "No sorting"]) {
    const selected = group.getByRole("radio", { name, exact: true });
    await selected.click();
    await expect(selected).toHaveAttribute("aria-checked", "true");
    await expect(selected).toHaveAttribute("data-state", "on");
    await page.mouse.move(0, 0, { steps: 5 });
    if (!isMobile) {
      await selected.hover();
      await expect(page.getByRole("tooltip", { name, exact: true })).toHaveText(
        name
      );
      await expect(selected).toHaveAttribute("data-state", "on");
      await page.mouse.move(0, 0, { steps: 5 });
    }
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await expect
      .poll(() =>
        options.evaluateAll((buttons) => {
          const selected = buttons.find(
            (button) => button.getAttribute("aria-checked") === "true"
          )!;
          const background = getComputedStyle(selected).backgroundColor;
          return (
            background !== "rgba(0, 0, 0, 0)" &&
            buttons
              .filter((button) => button !== selected)
              .every(
                (button) =>
                  getComputedStyle(button).backgroundColor !== background
              )
          );
        })
      )
      .toBe(true);
  }
});

test("@visual build-card weapons stay anchored to the right with placeholders and responsive caps", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/artifact-filter/configure");
  await dismissInitialBuildPrompt(page);
  await page.getByPlaceholder("Search characters...").fill("Amber");
  const card = page.locator('[data-slot="card"]').filter({
    has: page.locator('a[href="/archive/characters?character=amber"]'),
  });
  const header = card.locator(':scope > [data-slot="card-header"]');
  const gear = header.locator(":scope > div > div > div:last-child");
  async function checkRightAnchor(
    width: number,
    language: string,
    state: string
  ) {
    await page.setViewportSize({ width, height: 800 });
    await expect(card).toBeVisible();
    await expect
      .poll(async () =>
        gear.evaluate((element) => {
          const header = element.closest('[data-slot="card-header"]')!;
          const bounds = header.getBoundingClientRect();
          const padding = parseFloat(getComputedStyle(header).paddingRight);
          return Math.abs(
            element.getBoundingClientRect().right - (bounds.right - padding)
          );
        })
      )
      .toBeLessThan(1);
    const bounds = await header.boundingBox();
    for (const control of await header.locator("button, a").all()) {
      const item = await control.boundingBox();
      expect(item!.x).toBeGreaterThanOrEqual(bounds!.x);
      expect(item!.x + item!.width).toBeLessThanOrEqual(
        bounds!.x + bounds!.width + 1
      );
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(width);
    await page.screenshot({
      path: testInfo.outputPath(
        `build-header-${state}-${language}-${width}.png`
      ),
    });
  }
  for (const width of [320, 768, 1280])
    await checkRightAnchor(width, "en", "placeholder");
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const id of [
    "favonius_warbow",
    "the_stringless",
    "sacrificial_bow",
    "rust",
    "amos_bow",
  ]) {
    await gear.getByRole("button").last().click();
    await page
      .getByRole("dialog")
      .getByRole("img", { name: `/weapon/${id}.webp`, exact: true })
      .click();
  }
  for (const width of [320, 768, 1280]) {
    await checkRightAnchor(width, "en", "weapons");
    await expect(gear.getByRole("img")).toHaveCount(
      width === 320 ? 1 : width === 768 ? 3 : 5
    );
  }
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Language", exact: true })
    .press("ArrowRight");
  await page.getByRole("menuitem", { name: "中文", exact: true }).click();
  for (const width of [320, 768, 1280])
    await checkRightAnchor(width, "zh", "weapons");
  await page.setViewportSize({ width: 1280, height: 800 });
  for (let i = 0; i < 5; i++) {
    await gear.getByRole("button").first().click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "清除", exact: true })
      .click();
  }
  for (const width of [320, 768, 1280])
    await checkRightAnchor(width, "zh", "placeholder");
});

test("@visual long build-card names wrap before the right-hand weapon on phones", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/artifact-filter/configure");
  await dismissInitialBuildPrompt(page);
  await page.getByPlaceholder("Search characters...").fill("Sangonomiya");
  const card = page.locator('[data-slot="card"]').filter({
    has: page.locator(
      'a[href="/archive/characters?character=sangonomiya_kokomi"]'
    ),
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(card).toBeVisible();
  const header = card.locator(':scope > [data-slot="card-header"]');
  const gear = await header
    .locator(":scope > div > div > div:last-child")
    .boundingBox();
  const lines = await header.getByRole("heading").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Array.from(range.getClientRects(), ({ right }) => right);
  });
  expect(lines.length).toBeGreaterThan(1);
  for (const right of lines) expect(right).toBeLessThanOrEqual(gear!.x);
  await page.screenshot({
    path: testInfo.outputPath("build-header-long-name-320.png"),
  });
});

test("@visual production chunks and nine themes render across responsive routes", async ({
  page,
}, testInfo) => {
  const errors = bundleErrors(page);
  await page.goto("/");
  const backgrounds = new Set<string>();
  for (const [id, label] of themes) {
    await openTheme(page);
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await responsiveShell(page);
    backgrounds.add(
      await page
        .locator("body")
        .evaluate((body) => getComputedStyle(body).backgroundColor)
    );
    const screenshot = testInfo.outputPath(`theme-${id}.png`);
    await page.screenshot({ path: screenshot, animations: "disabled" });
    await testInfo.attach(`theme-${id}`, {
      path: screenshot,
      contentType: "image/png",
    });
  }
  expect(backgrounds.size).toBeGreaterThan(1);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nodkrai");
  for (const route of [
    "/account-data/characters",
    "/account-data/inventory",
    "/artifact-filter/configure",
    "/team-comp/analysis",
    "/archive/characters",
  ]) {
    expect((await page.goto(route))?.status()).toBe(200);
    if (route === "/account-data/characters")
      await dismissInitialBuildPrompt(page);
    await responsiveShell(page);
  }
  const directLanguage = page.getByRole("button", {
    name: "Language",
    exact: true,
  });
  if (await directLanguage.isVisible()) await directLanguage.click();
  else {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Language", exact: true }).hover();
    await page.getByRole("menuitem", { name: "中文", exact: true }).click();
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  expect(errors).toEqual([]);
});

test("a transient entry module failure recovers the same deep link", async ({
  page,
}) => {
  const path = "/account-data/inventory?view=items#inventory";
  let requests = 0;
  await page.route(/\/assets\/index-[\w-]+\.js$/, (route) => {
    if (++requests === 1) return route.fulfill({ status: 404 });
    return route.continue();
  });
  await page.goto(path);
  await dismissInitialBuildPrompt(page);
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(page).toHaveURL(path);
  expect(requests).toBe(2);
});

test("a missing entry module stops after one retry and offers manual reload", async ({
  page,
}) => {
  let requests = 0;
  await page.route(/\/assets\/index-[\w-]+\.js$/, (route) => {
    requests++;
    return route.fulfill({ status: 404 });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Reload/ })).toBeVisible({
    timeout: 12000,
  });
  expect(requests).toBe(2);
});

test("production routes load without bundle errors", async ({ page }) => {
  const errors = bundleErrors(page);
  for (const route of [
    "/",
    "/account-data/characters",
    "/account-data/inventory",
    "/artifact-filter/configure",
    "/team-comp/analysis",
    "/archive/characters",
  ]) {
    expect((await page.goto(route))?.status()).toBe(200);
    if (route === "/account-data/characters")
      await dismissInitialBuildPrompt(page);
    await expect(page.getByRole("main").first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("GOOD scanner upload reaches converted account and survives reload", async ({
  page,
}) => {
  const errors = bundleErrors(page);
  await page.goto("/account-data/characters");
  await dismissInitialBuildPrompt(page);
  await page
    .getByRole("button", { name: "Import", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Import Game Account Data",
    exact: true,
  });
  await dialog
    .getByRole("textbox", { name: "Optional UID", exact: true })
    .fill("600000001");
  await dialog
    .locator('input[type="file"]')
    .setInputFiles(path.resolve("tests/fixtures/goodscanner-v3.json"));
  await expect(dialog).toBeHidden();
  await page
    .getByRole("dialog", { name: "Scoring Revamped", exact: true })
    .getByRole("button", { name: "Got it", exact: true })
    .click();
  await expect(page.getByText("Amber", { exact: true }).first()).toBeVisible();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("genshin-account-storage") ?? "null")
  );
  expect(saved.state.activeAccountId).toBe(600000001);
  expect(saved.state.accounts["600000001"].data).toMatchObject({
    characters: [
      {
        key: "amber",
        level: 20,
        constellation: 0,
        weapon: { key: "favonius_warbow", level: 1, refinement: 1 },
        artifacts: {
          flower: {
            setKey: "crimson_witch_of_flames",
            level: 20,
            astralMark: true,
            elixirCrafted: false,
            totalRolls: 9,
            initialValues: { "atk%": 5.8 },
          },
        },
      },
    ],
  });
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem("genshin-achievement-storage") ?? "null"
        ).state.earnedIdsByProfileId["600000001"]
    )
  ).toEqual([81001]);
  await page.reload();
  await expect(page.getByText("Amber", { exact: true }).first()).toBeVisible();
  await page.goto("/account-data/inventory");
  await responsiveShell(page);
  // A partial second scan supplies one owned replacement while preserving the
  // artifact inventory imported above. This keeps the worker search tiny.
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Import", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Import Game Account Data", exact: true })
    .locator('input[type="file"]')
    .setInputFiles({
      name: "owned-replacement.good.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          format: "GOOD",
          version: 3,
          source: "yas-GOODScanner",
          characters: [
            {
              key: "Amber",
              level: 20,
              ascension: 1,
              constellation: 0,
              talent: { auto: 1, skill: 1, burst: 1 },
            },
            {
              key: "Kaeya",
              level: 20,
              ascension: 1,
              constellation: 0,
              talent: { auto: 1, skill: 1, burst: 1 },
            },
          ],
          weapons: [
            {
              key: "FavoniusWarbow",
              level: 1,
              ascension: 0,
              refinement: 1,
              location: "Amber",
              lock: true,
            },
            {
              key: "CoolSteel",
              level: 1,
              ascension: 0,
              refinement: 1,
              location: "Kaeya",
              lock: true,
            },
          ],
        })
      ),
    });
  await expect(
    page.getByRole("dialog", { name: "Import Game Account Data", exact: true })
  ).toBeHidden();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("genshin-account-storage") ?? "null")
            .state.accounts["600000001"].data.characters.length
      )
    )
    .toBe(2);
  await page.goto("/team-comp/analysis");
  await page
    .locator('[data-tour-step-id="tc-team-card"]')
    .getByRole("button", { name: "+", exact: true })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("img", { name: /amber/i }).click();
  await page
    .locator('[data-tour-step-id="tc-team-card"]')
    .getByRole("button", { name: "Analysis", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Rotation Total Multiple formulas",
      exact: true,
    })
    .click();
  await page.getByRole("tab", { name: "Characters", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Replace characters", exact: true })
  ).toBeVisible();
  await expect(
    page.locator("[data-character-comparison]").getByRole("checkbox")
  ).toHaveCount(0);
  await expect(page.locator("[data-replacement-slot]")).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Character & weapon pool", exact: true })
  ).toBeVisible();
  const calculation = page.waitForEvent("worker", {
    predicate: (worker) => worker.url().includes("characterReplacement.worker"),
  });
  await page
    .getByRole("button", { name: "Find replacements", exact: true })
    .click();
  await calculation;
  await expect(page.locator("[data-replacement-slot]")).toHaveCount(4);
  await expect(
    page
      .getByRole("button", { name: "Apply to this team", exact: true })
      .first()
  ).toBeVisible({ timeout: 120000 });
  const replacement = page
    .locator("section")
    .filter({
      has: page.getByRole("button", {
        name: "Apply to this team",
        exact: true,
      }),
    })
    .first();
  await expect(replacement).toContainText(/[1-9][\d,.]*(?:[kmbKMB])? damage/);
  expect(errors).toEqual([]);
});

test("investment results remain usable when the browser rejects the result cache", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = bundleErrors(page);
  await page.goto("/team-comp/analysis");
  await page.getByRole("button", { name: /Browse Presets/ }).click();
  await page.getByRole("button", { name: /Flagship Teams/ }).click();
  await page.getByRole("button", { name: "Apply preset" }).click();
  await page
    .locator('[data-tour-step-id="tc-optimize"]:enabled')
    .first()
    .click();
  await page.getByRole("tab", { name: "Investment" }).click();
  const panel = page.getByRole("tabpanel", { name: "Investment" });
  // Keep the computation small while exercising the real investment path.
  for (const [name, value] of [
    ["Constellation ceiling", "C1"],
    ["Refinement ceiling", "R1"],
  ]) {
    const pickers = panel.getByRole("combobox", { name });
    await expect(pickers.first()).toBeVisible();
    for (const picker of await pickers.all()) {
      await picker.click();
      await page.getByRole("option", { name: value, exact: true }).click();
    }
  }
  const run = panel.getByRole("button", { name: "Run Analysis" });
  const rows = panel.locator("tbody tr");
  await run.click();
  await expect(rows.first()).toContainText(/[1-9][\d,]* \(100\.0%\)/);
  const normal = await rows.allTextContents();
  expect(normal.length).toBeGreaterThan(1);

  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === "team-result-cache")
        throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await run.click();
  await expect(panel.getByText(/Browser storage is full/)).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(await rows.allTextContents()).toEqual(normal);
  expect(
    await page.evaluate(() => localStorage.getItem("team-result-cache"))
  ).toBeNull();
  const investmentUrl = page.url();
  // Force the team page to arrive before the preset during a cold reload.
  let delayed = false;
  await page.route(/Flagship(?:%20| )Teams-.*\.js$/, async (route) => {
    delayed = true;
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.reload();
  await expect(run).toBeVisible();
  expect(delayed).toBe(true);
  expect(page.url()).toBe(investmentUrl);
  await expect(rows).toHaveCount(0);
  await run.click();
  await expect(rows).toHaveCount(normal.length);
  expect(await rows.allTextContents()).toEqual(normal);
  await expect(panel.getByText(/Browser storage is full/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("game reference catalogs stay out of home and load on their own routes", async ({
  page,
}) => {
  const errors = bundleErrors(page);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(
    requests.filter((url) =>
      /\/(character_stats|weapon_stats|weapon_(en|zh)|artifact_(en|zh)|achievements(?:_(en|zh))?)-/.test(
        url
      )
    )
  ).toEqual([]);
  requests.length = 0;
  await page.goto("/archive/achievements");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("main").first()).toContainText(
    "Wonders of the World"
  );
  expect(requests.some((url) => /\/achievements_en-/.test(url))).toBe(true);
  expect(
    requests.some((url) =>
      /\/(achievements_zh|character_stats|weapon_stats)-/.test(url)
    )
  ).toBe(false);
  await page.goto("/archive/weapons");
  await expect(page.getByRole("main").first()).toContainText("Aquila Favonia");
  expect(errors).toEqual([]);
});

test("retired flat teams wait for explicit deletion and offer a raw download", async ({
  page,
}) => {
  const key = "team-builder-storage";
  const raw = JSON.stringify({
    state: {
      teams: [
        {
          id: "test",
          name: "Saved team",
          characters: ["hu_tao", null, null, null],
        },
      ],
    },
    version: 16,
  });
  await page.addInitScript(
    ({ key, raw }) => {
      if (!localStorage.getItem("untouched")) {
        localStorage.setItem(key, raw);
        localStorage.setItem("untouched", "yes");
      }
    },
    { key, raw }
  );
  await page.goto("/");
  const prompt = page.getByRole("dialog", { name: "Older saved teams" });
  await expect(prompt).toBeVisible();
  await page.reload();
  await expect(prompt).toBeVisible();
  const saving = page.waitForEvent("download");
  await prompt.getByRole("button", { name: /Download raw/ }).click();
  const download = await saving;
  const stream = await download.createReadStream();
  let text = "";
  for await (const part of stream) text += part;
  expect(text).toBe(raw);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(raw);
  await prompt.getByRole("button", { name: /Delete old teams/ }).click();
  await expect(page.getByRole("main").first()).toBeVisible();
  await expect(prompt).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).not.toBe(
    raw
  );
  expect(await page.evaluate(() => localStorage.getItem("untouched"))).toBe(
    "yes"
  );
});

test("production routes work without import map support", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/account-data/inventory", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    expect(html).toContain('<script type="importmap">');
    await route.fulfill({
      response,
      body: html.replace(/<script type="importmap">[^<]*<\/script>/, ""),
    });
  });
  await page.goto("/account-data/inventory");
  await dismissInitialBuildPrompt(page);
  await expect(page.getByRole("main").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("two parallel optimizer workers complete using the built team page modules", async ({
  page,
}) => {
  let url = "";
  page.on("response", async (response) => {
    if (
      response.request().resourceType() !== "script" ||
      !response.url().startsWith(`${new URL(page.url()).origin}/assets/`)
    )
      return;
    const code = await response.text().catch(() => "");
    const entry = code.match(/\/assets\/optimizer\.worker-[\w-]+\.js/);
    if (entry) url = entry[0];
  });
  await page.goto("/team-comp");
  await expect.poll(() => url, { timeout: 15000 }).not.toBe("");
  const results = await page.evaluate(
    async ({ url, request }) => {
      function run() {
        return new Promise<number>((resolve, reject) => {
          const worker = new Worker(url, {
            type: "module",
            name: "genshin-released",
          });
          worker.onerror = (e) => {
            worker.terminate();
            reject(new Error(e.message));
          };
          worker.onmessage = ({ data }) => {
            if (data.type === "progress" || data.type === "ready") return;
            worker.terminate();
            if (data.error) reject(new Error(data.error));
            else resolve(data.entries?.[0]?.damage);
          };
          worker.postMessage(request);
        });
      }
      return Promise.all([run(), run()]);
    },
    {
      url,
      request: {
        id: 1,
        configs: [
          {
            charId: "hu_tao",
            charLevel: 90,
            constellation: 1,
            weaponId: "staff_of_homa",
            refinement: 1,
            artifactSet: null,
          },
        ],
        combatOpts: {},
        baseSheetsDump: { hu_tao: [] },
        charId: "hu_tao",
        charConfig: { artifactSet: null, minEr: 0, minCr: 0 },
        carryCharId: "hu_tao",
        calcContext: {
          enemyLevel: 90,
          enemyRes: 10,
          rollMultiplier: 0.85,
          substatBudget: "8_6",
        },
        combo: {
          id: "__single__",
          label: { en: "", zh: "" },
          lines: [{ charId: "hu_tao", formulaId: "hutao-charged", count: 1 }],
        },
        topK: 3,
        inventory: ["flower", "plume", "sands", "goblet", "circlet"].map(
          (slotKey, i) => ({
            id: `demo${i}`,
            slotKey,
            setKey: "crimson_witch_of_flames",
            level: 20,
            rarity: 5,
            lock: false,
            mainStatKey: ["hp", "atk", "hp%", "pyro%", "cr"][i],
            substats: { cr: 3.5, cd: 7, atk: 20, er: 5.8 },
          })
        ),
      },
    }
  );
  expect(results[0]).toBeGreaterThan(0);
  expect(results[1]).toBe(results[0]);
});
