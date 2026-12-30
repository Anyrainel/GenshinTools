import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import MagicString from "magic-string";
import { type Plugin, parseSync, Visitor } from "vite";

// Cloudflare applies path rules to missing assets too. Only pin files in
// this release, prioritizing startup and then the largest remaining chunks.
export function cacheRules(
  base: string,
  files: { name: string; size: number; startup: boolean }[]
) {
  const available = 100 - (base.match(/^\//gm)?.length ?? 0);
  const commonData = (name: string) =>
    /^assets\/(?:runtime-lookup|(?:characters|light_cones|relic_sets|relic_pieces|progression|property_tables)_(?:zh|en|stats))-[\w-]{8}\.json$/.test(
      name
    );
  const ranked = files
    .filter(({ name }) =>
      /^assets\/[\w.-]+-[\w-]{8}\.(js|css|json)$/.test(name)
    )
    .sort(
      (a, b) =>
        Number(b.startup) - Number(a.startup) ||
        Number(commonData(b.name)) - Number(commonData(a.name)) ||
        Number(a.name.endsWith(".json")) - Number(b.name.endsWith(".json")) ||
        b.size - a.size ||
        a.name.localeCompare(b.name)
    );
  if (available < ranked.filter((file) => file.startup).length)
    throw new Error(
      "Insufficient Cloudflare header rules for startup and worker assets"
    );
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

// Worker modules do not inherit the document import map. Reserve stable
// aliases for page/UI chunks. Shared chunks use real hashes in both contexts.
export const pageImportMap = {
  include: [
    /^[A-Z_]/,
    /^use[A-Z]/,
    /^vendor-(?:react|icons|radix|auth|dnd)/,
    /_(?:zh|en)$/,
    /^(?:index|routes|ui-controls)$/,
  ],
};

// The browser preload helper injects link elements, unavailable in workers.
export function preloadDependencies(
  _file: string,
  deps: string[],
  { hostId }: { hostId: string }
) {
  return hostId.includes(".worker-") ? [] : deps;
}

export function bundleCache(): Plugin {
  return {
    name: "bundle-cache",
    apply: "build",
    enforce: "pre",
    // Emit the existing module worker URLs as additional client entry points.
    // Leave Vite dev, Node CLI imports and the Cloudflare build untouched.
    transform: {
      filter: { id: /[/\\]src[/\\].+\.tsx?$/, code: /\.worker\.ts/ },
      async handler(code, id) {
        if (this.environment.name !== "client") return;
        const urls: { start: number; end: number; path: string }[] = [];
        new Visitor({
          NewExpression(node) {
            if (
              node.callee.type !== "Identifier" ||
              node.callee.name !== "Worker"
            )
              return;
            const url = node.arguments[0];
            if (
              url?.type !== "NewExpression" ||
              url.callee.type !== "Identifier" ||
              url.callee.name !== "URL"
            )
              return;
            const [file, base] = url.arguments;
            if (
              file?.type !== "Literal" ||
              typeof file.value !== "string" ||
              !file.value.endsWith(".worker.ts") ||
              !base ||
              code.slice(base.start, base.end) !== "import.meta.url"
            )
              return;
            urls.push({ start: url.start, end: url.end, path: file.value });
          },
        }).visit(parseSync(id, code).program);
        if (!urls.length) return;
        const output = new MagicString(code);
        for (const { start, end, path } of urls) {
          const worker = await this.resolve(path, id);
          if (!worker || worker.external)
            this.error(`Missing module worker: ${path}`);
          const ref = this.emitFile({ type: "chunk", id: worker.id });
          output.overwrite(start, end, `import.meta.ROLLUP_FILE_URL_${ref}`);
        }
        return {
          code: output.toString(),
          map: output.generateMap({ hires: true }),
        };
      },
    },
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
        // Catch future chunk renames or new imports that would send a worker
        // through a revalidated alias (possibly from another deployment).
        const mapped = new Set(Object.values(imports));
        const workerFiles = new Set<string>();
        const visit = (name: string) => {
          if (workerFiles.has(name)) return;
          const file = bundle[name];
          if (file?.type !== "chunk")
            throw new Error(`Missing worker dependency: ${name}`);
          workerFiles.add(name);
          if (imports[`/${name}`] || mapped.has(`/${name}`))
            throw new Error(
              `Worker dependency must use direct hashes: ${name}`
            );
          for (const child of [...file.imports, ...file.dynamicImports])
            visit(child);
        };
        for (const file of Object.values(bundle)) {
          if (
            file.type === "chunk" &&
            file.facadeModuleId?.endsWith(".worker.ts")
          )
            visit(file.fileName);
        }
        if (!workerFiles.size) throw new Error("Missing shared worker entries");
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
          startup:
            workerFiles.has(file.fileName) ||
            shell.includes(`/${file.fileName}`),
        }));
        const base = await readFile("public/_headers", "utf8");
        await writeFile(resolve(dir, "_headers"), cacheRules(base, files));
      },
    },
  };
}
