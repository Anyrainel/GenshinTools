import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import type { Plugin } from "vite";

// Only resize the card artwork referenced on this site's home page.
// The original remains available for high-resolution desktop displays.
export function homeArt(
  page: string,
  portraits: () => Promise<string[]>
): Plugin {
  const images = new Map<string, Buffer>();
  return {
    name: "responsive-home-art",
    apply: "build",
    async config() {
      const source = await readFile(page, "utf8");
      const cards: Record<string, string> = {};
      for (const [, path] of source.matchAll(
        /bgImage="(assets\/(?:ggstarrail\/)?home\/[\w-]+\.webp)"/g
      )) {
        const art = sharp(`public/${path}`);
        const { width } = await art.metadata();
        const variants = [];
        for (const size of [480, 768]) {
          if (width <= size) continue;
          const bytes = await art
            .clone()
            .resize(size)
            .webp({ quality: 78 })
            .toBuffer();
          const hash = createHash("sha256")
            .update(bytes)
            .digest("hex")
            .slice(0, 16);
          const file = `assets/home-${hash}.webp`;
          images.set(file, bytes);
          variants.push(`/${file} ${size}w`);
        }
        cards[path] = [...variants, `/${path} ${width}w`].join(", ");
      }
      if (!Object.keys(cards).length)
        throw new Error("Missing home card artwork");
      return { define: { "import.meta.env.HOME_ART": JSON.stringify(cards) } };
    },
    async generateBundle() {
      if (this.environment.name !== "client") return;
      // Small roster icons are 40–48 CSS pixels. Preserve aspect ratio and
      // the original path for large views and clients using the fallback.
      const paths = [...new Set(await portraits())];
      for (const path of paths) {
        if (!/^([a-zA-Z0-9_-]+\/)+[\w.-]+\.webp$/.test(path))
          throw new Error(`Invalid portrait: ${path}`);
        const source = await sharp(`public/${path}`)
          .resize({ width: 112, withoutEnlargement: true })
          .webp({ quality: 81 })
          .toBuffer();
        this.emitFile({
          type: "asset",
          fileName: path.replace(/([^/]+)$/, "small-v1/$1"),
          source,
        });
      }
      for (const [fileName, source] of images)
        this.emitFile({ type: "asset", fileName, source });
    },
  };
}
