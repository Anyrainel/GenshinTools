import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

// Cloudflare applies path rules to missing assets too. Only pin files in
// this release, prioritizing startup and then the largest remaining chunks.
export function cacheRules(
  base: string,
  files: { name: string; size: number; startup: boolean }[]
) {
  const available = 100 - (base.match(/^\//gm)?.length ?? 0);
  const ranked = files
    .filter(({ name }) => /^assets\/[\w.-]+-[\w-]{8}\.(js|css)$/.test(name))
    .sort(
      (a, b) =>
        Number(b.startup) - Number(a.startup) ||
        b.size - a.size ||
        a.name.localeCompare(b.name)
    );
  if (available < ranked.filter((file) => file.startup).length)
    throw new Error("Insufficient Cloudflare header rules for startup assets");
  return (
    base +
    "\n" +
    ranked
      .slice(0, available)
      .map(
        ({ name }) =>
          "/" +
          name +
          "\n  Cache-Control: public, max-age=31536000, immutable\n"
      )
      .join("")
  );
}

export function bundleCache(): Plugin {
  return {
    name: "bundle-cache",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      async handler(options, bundle) {
        if (this.environment.name !== "client" || !options.dir) return;
        const dir = options.dir;
        const html = await readFile(resolve(dir, "index.html"), "utf8");
        const raw = html.match(
          /<script type="importmap">([^<]+)<\/script>/
        )?.[1];
        if (!raw) throw new Error("Missing client import map");
        const imports: Record<string, string> = JSON.parse(raw).imports;
        // Browsers without native import maps request the stable module names.
        // Forward exports to the hashed module so even cyclic imports evaluate once.
        for (const [key, value] of Object.entries(imports)) {
          const target = bundle[value.slice(1)];
          if (
            !key.startsWith("/assets/") ||
            !value.startsWith("/assets/") ||
            key.includes("..") ||
            !target
          )
            throw new Error(`Invalid client chunk mapping: ${key}`);
          if (key === value) continue;
          if (bundle[key.slice(1)])
            throw new Error(`Import alias shadows an asset: ${key}`);
          const url = JSON.stringify(value);
          if (target.type === "chunk") {
            const reexport = target.exports.includes("default")
              ? `export {default} from ${url};`
              : "";
            await writeFile(
              resolve(dir, key.slice(1)),
              `export * from ${url};${reexport}`
            );
          } else if (key.endsWith(".css")) {
            await writeFile(resolve(dir, key.slice(1)), `@import ${url};`);
          }
        }
        const shell = html.replace(raw, "");
        const files = Object.values(bundle).map((file) => ({
          name: file.fileName,
          size: file.type === "chunk" ? file.code.length : file.source.length,
          startup: shell.includes(`/${file.fileName}`),
        }));
        const base = await readFile("public/_headers", "utf8");
        await writeFile(resolve(dir, "_headers"), cacheRules(base, files));
      },
    },
  };
}
