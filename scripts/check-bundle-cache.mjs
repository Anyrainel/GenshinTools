import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createBuilder } from "vite";

// Exercise the real production configuration twice, without touching sources
// or publishing the test edit into the preview / deployment directory.
async function measure(edit) {
  let edited = false;
  const builder = await createBuilder({
    logLevel: "error",
    build: { write: false },
    plugins: [
      {
        name: "cache-regression",
        enforce: "pre",
        transform(code, id) {
          if (edit && id.endsWith("/FeedbackPage.tsx")) {
            edited = true;
            return code + '\nconsole.info("cache regression fixture");';
          }
        },
      },
    ],
  });
  const result = await builder.build(builder.environments.client);
  assert.equal(edited, edit);
  const files = result.output;
  const html = files
    .find((f) => f.fileName === "index.html")
    .source.toString()
    .replace(/<script type="importmap">[^<]*<\/script>/, "");
  const scripts = files.filter((f) => /\.(js|css)$/.test(f.fileName));
  const startup = scripts.filter((f) => html.includes("/" + f.fileName));
  assert(startup.some((f) => /index-.*\.js$/.test(f.fileName)));
  return {
    names: new Set(scripts.map((f) => f.fileName)),
    startup: startup.map((f) => f.fileName).sort(),
    bytes: startup.reduce(
      (sum, f) => sum + gzipSync(f.type === "chunk" ? f.code : f.source).length,
      0
    ),
  };
}

const baseline = await measure(false);
const edited = await measure(true);
assert.deepEqual(edited.startup, baseline.startup);
const changed = [...edited.names].filter((n) => !baseline.names.has(n));
assert.equal(changed.length, 1, changed.join(", "));
assert.match(changed[0], /\/FeedbackPage-/);
const limit = Number(process.argv[2]);
assert(
  baseline.bytes < limit * 1024,
  "Startup JS + CSS exceeds the gzip budget"
);
console.log(
  "Startup gzip bytes",
  baseline.bytes,
  "changed files",
  changed.length
);
