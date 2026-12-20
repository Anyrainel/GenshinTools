// Run only the sites' public Playwright suites. The browser may reach the Vite
// preview and mocked routes. Everything else, including loopback, hits a sink.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [, , target, ...specs] = process.argv;
if (
  !target ||
  !specs.length ||
  specs.some((s) => !/^[\w-]+\.spec\.ts$/.test(s))
) {
  throw new Error(
    "Expected a site checkout path and one or more public spec filenames"
  );
}
const cwd = resolve(target);
const require = createRequire(join(cwd, "package.json"));
const pkg = require("./package.json");
const config = {
  genshintools: "playwright.public.config.ts",
  ggstarrail: "playwright.config.ts",
}[pkg.name];
if (!config) throw new Error("Unknown site checkout");
const { chromium } = require("@playwright/test");

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

const sink = createServer((_request, response) => {
  response.writeHead(403);
  response.end("blocked");
});
sink.on("connect", (_request, socket) => socket.destroy());
sink.on("upgrade", (_request, socket) => socket.destroy());
const server = await listen(sink);
const origin =
  pkg.name === "ggstarrail" ? "http://127.0.0.1:4173" : "http://127.0.0.1:4175";
const launchOptions = { proxy: { server, bypass: "<-loopback>," + origin } };

async function verifyIsolation() {
  let reached = false;
  const canary = createServer((_request, response) => {
    reached = true;
    response.end("unexpected access");
  });
  try {
    const url = await listen(canary);
    const browser = await chromium.launch(launchOptions);
    try {
      const page = await browser.newPage({ serviceWorkers: "block" });
      const blocked = await page.goto(url);
      assert.equal(blocked?.status(), 403);
      await page.route(url + "/mock", (route) =>
        route.fulfill({ body: "fixture" })
      );
      const mock = await page.goto(url + "/mock");
      assert.equal(await mock.text(), "fixture");
      assert.equal(reached, false);
    } finally {
      await browser.close();
    }
  } finally {
    canary.close();
  }
}

try {
  await verifyIsolation();
  // Import the target's config with its own Playwright installation, including
  // in isolated worktrees. Keep the regular project and test settings intact.
  const dir = join(cwd, "test-results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "maintenance-" + process.pid + ".config.ts");
  writeFileSync(
    file,
    `
    import base from "../${config}";
    import { resolve } from "node:path";
    if (base.use.baseURL !== "${origin}" || !base.webServer || base.webServer.reuseExistingServer)
      throw new Error("Expected an isolated local preview");
    export default {
      ...base,
      testDir: resolve(base.testDir),
      outputDir: resolve("test-results/maintenance-e2e"),
      webServer: { ...base.webServer, cwd: process.cwd() },
      use: { ...base.use, serviceWorkers: "block", launchOptions: ${JSON.stringify(launchOptions)} },
    };
  `,
    { flag: "wx" }
  );
  try {
    const env = { ...process.env };
    delete env.E2E_BASE_URL;
    const child = spawn(
      process.execPath,
      [
        require.resolve("@playwright/test/cli"),
        "test",
        "--config",
        file,
        "--workers=1",
        ...specs,
      ],
      { cwd, env, stdio: "inherit" }
    );
    const [code] = await once(child, "close");
    process.exitCode = code ?? 1;
  } finally {
    unlinkSync(file);
  }
} finally {
  sink.close();
}
