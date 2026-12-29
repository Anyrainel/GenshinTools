import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const authors = new Map([
  [307353874, "龙四爷攻略组"],
  [27500557, "梦轩dada"],
  [6014992, "叫我棉被"],
]);
const topics =
  /圣遗物|配装|配队|组队|队伍|阵容|武器|命座|命之座|充能|面板|词条|总结|一图|培养|养成|套装|搭配|沙漏|精通沙|暴伤头|攻击杯/;
const clean = (s) =>
  String(s ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim();
const escapeHtml = (s) =>
  clean(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const stamp = (t) =>
  `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export function target(input) {
  const url = new URL(
    /^BV[a-zA-Z0-9]{10}$/.test(input)
      ? `https://www.bilibili.com/video/${input}`
      : input
  );
  const bv = url.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})\/?$/)?.[1];
  const part = Number(url.searchParams.get("p") ?? 1);
  if (
    !bv ||
    !["www.bilibili.com", "bilibili.com", "m.bilibili.com"].includes(
      url.hostname
    ) ||
    !Number.isSafeInteger(part) ||
    part < 1
  )
    throw Error("请输入 BV 号或 B 站视频链接");
  return {
    bv,
    part,
    link: `https://www.bilibili.com/video/${bv}/?p=${part}`,
  };
}

function cdn(raw) {
  const u = new URL(String(raw).replace(/^\/\//, "https://"));
  if (
    u.protocol !== "https:" ||
    !u.hostname.endsWith(".hdslb.com") ||
    u.username ||
    u.password ||
    u.port
  )
    throw Error("未知媒体地址");
  return u.href;
}

function fetchJSON(url) {
  const body = execFileSync(
    process.platform === "win32" ? "curl.exe" : "curl",
    ["-q", "-g", "-fsS", "--max-time", "15", "--", url],
    {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  return JSON.parse(body);
}

export function collect({ bv, part }, fetcher = fetchJSON) {
  const api = (path) => {
    const result = fetcher(`https://api.bilibili.com/x/${path}`);
    if (result.code !== 0)
      throw Error(`B站接口未返回数据 ${Number(result.code)}`);
    return result.data;
  };
  const info = api(`web-interface/view?bvid=${bv}`);
  const author = authors.get(info.owner.mid);
  if (!author || info.bvid !== bv)
    throw Error("视频或作者 UID 不匹配，停止采集");
  const page = info.pages.find((p) => p.page === part);
  if (!Number.isSafeInteger(page?.cid)) throw Error("分P不存在");
  const query = `bvid=${bv}&cid=${page.cid}`;
  const warnings = [];
  const optional = (key, fn, fallback) => {
    try {
      return fn();
    } catch {
      warnings.push(`${key}不可用`);
      return fallback;
    }
  };
  const player = optional("章节与字幕", () => api(`player/v2?${query}`), {});
  const tracks = player.subtitle?.subtitles ?? [];
  const track =
    tracks.find((t) => /^zh/.test(t.lan)) ??
    tracks.find((t) => /^ai-zh/.test(t.lan));
  const lines = track
    ? optional(
        "字幕",
        () =>
          fetcher(cdn(track.subtitle_url)).body.map((l) => [
            l.from,
            clean(l.content),
          ]),
        []
      )
    : [];
  const shots = optional(
    "预览",
    () => {
      const d = api(`player/videoshot?${query}&index=1`);
      const dims = [d.img_x_size, d.img_y_size, d.img_x_len, d.img_y_len];
      if (!dims.every((x) => Number.isInteger(x) && x > 0 && x <= 4096))
        throw Error();
      const times = d.index.slice(0, 10000);
      if (times[0] === 0 && times[1] === 0) times.shift();
      return { dims, times, images: d.image.map(cdn) };
    },
    null
  );
  return {
    author,
    mid: info.owner.mid,
    cid: page.cid,
    title: clean(info.title),
    partTitle: clean(page.part),
    duration: page.duration,
    published: info.pubdate,
    chapters: (player.view_points ?? []).map((c) => [c.from, clean(c.content)]),
    track: track?.lan,
    lines,
    shots,
    warnings,
  };
}

export function captions(raw) {
  if (raw.trimStart().startsWith("{")) {
    const data = JSON.parse(raw);
    return (data.body ?? data.segments).map((l) => [
      Number(l.start ?? l.from),
      clean(l.text ?? l.content),
    ]);
  }
  return raw
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .flatMap((block) => {
      const m = block.match(
        /^(?:(\d+):)?(\d\d):(\d\d)[.,]\d+\s+-->[^\n]*\n([\s\S]+)/m
      );
      return m
        ? [
            [
              Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]),
              clean(m[4].replace(/<[^>]*>/g, "")),
            ],
          ]
        : [];
    });
}

export function snippets(lines, keyword, budget) {
  const hits = [];
  let last = -2;
  for (const [i, [t, s]] of lines.entries()) {
    if (i <= last || !(keyword ? s.includes(keyword) : topics.test(s)))
      continue;
    const text = clean(
      lines
        .slice(Math.max(0, i - 1), i + 2)
        .map((l) => l[1])
        .join(" ")
    ).slice(0, 160);
    const row = `${stamp(t)} ${text}`;
    if (row.length + 1 > budget) break;
    hits.push(row);
    budget -= row.length + 1;
    last = i + 1;
  }
  return hits.join("\n");
}

export function render(data, link, hits) {
  const jump = (t) => escapeHtml(`${link}&t=${Math.floor(t)}`);
  let html =
    '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width"><style>body{font:16px/1.55 system-ui;max-width:1500px;margin:auto;padding:24px;background:#10171f;color:#eef}a{color:#9ee2dc}section{display:flex;flex-wrap:wrap;gap:12px}summary{cursor:pointer;padding:10px}pre{white-space:pre-wrap}i{display:block;max-width:100%;background-repeat:no-repeat}section a{max-width:100%}</style>';
  html +=
    "<h2>" +
    escapeHtml(data.author) +
    " · " +
    escapeHtml(data.title) +
    '</h2><a href="' +
    jump(0) +
    '">原视频 · ' +
    escapeHtml(data.partTitle) +
    "</a>　预览仅用于定位，请回看原片核对版本、命座、队友和限制条件。<pre>" +
    hits.split("\n").map(escapeHtml).join("\n") +
    "</pre>";
  const chapters = data.chapters.filter(([t]) => Number.isFinite(t));
  if (!chapters.length || chapters[0][0] > 0) chapters.unshift([0, "视频"]);
  for (const [i, [start, name]] of chapters.entries()) {
    const end = chapters[i + 1]?.[0] ?? data.duration;
    html +=
      "<details" +
      (topics.test(name) ? " open" : "") +
      "><summary>" +
      escapeHtml(name) +
      '　<a href="' +
      jump(start) +
      '">' +
      stamp(start) +
      "</a></summary><section>";
    if (data.shots) {
      const {
        dims: [w, h, x, y],
        images,
        times,
      } = data.shots;
      times.forEach((t, j) => {
        if (!Number.isFinite(t) || t < start || t >= end) return;
        const image = images[Math.floor(j / (x * y))];
        if (!image) return;
        html +=
          '<a href="' +
          jump(t) +
          '"><i style="width:' +
          w +
          "px;aspect-ratio:" +
          w +
          "/" +
          h +
          ";background-image:url(&quot;" +
          escapeHtml(image) +
          "&quot;);background-size:" +
          x * 100 +
          "% " +
          y * 100 +
          "%;background-position:" +
          (100 * (j % x)) / Math.max(1, x - 1) +
          "% " +
          (100 * (Math.floor(j / x) % y)) / Math.max(1, y - 1) +
          '%"></i>' +
          stamp(t) +
          "</a>";
      });
    }
    html += "</section></details>";
  }
  return html;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      online: { type: "boolean" },
      refresh: { type: "boolean" },
      subs: { type: "string" },
      keyword: { type: "string" },
      budget: { type: "string", default: "800" },
      at: { type: "string" },
      search: { type: "string" },
    },
  });
  if (values.search) {
    for (const [mid, name] of authors)
      console.log(
        name,
        "https://space.bilibili.com/" +
          mid +
          "/search/video?keyword=" +
          encodeURIComponent(values.search)
      );
    return;
  }
  const budget = Number(values.budget);
  if (
    positionals.length !== 1 ||
    !Number.isInteger(budget) ||
    budget < 0 ||
    budget > 4000
  )
    throw Error(
      "用法 bili.mjs BV号 [--subs 文件] [--keyword 关键词] [--budget 0-4000] [--refresh]"
    );
  const video = target(positionals[0]);
  const dir = `.preset-review/${video.bv}-p${video.part}`;
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/data.json`;
  const cached = existsSync(file) && !values.refresh;
  const data = cached ? JSON.parse(readFileSync(file, "utf8")) : collect(video);
  if (!cached) writeFileSync(file, JSON.stringify(data));
  const subtitleFile = `.preset-review/captions/${video.bv}-${data.cid}.json`;
  if (values.online && !values.subs) {
    const python = ".preset-review/runtime/py/Scripts/python.exe";
    const script = new URL("./bili_tracks.py", import.meta.url);
    execFileSync(
      python,
      [
        fileURLToPath(script),
        video.bv,
        String(video.part),
        String(data.cid),
        ...(values.refresh ? ["--refresh"] : []),
      ],
      { stdio: "inherit" }
    );
  }
  if (!values.subs && existsSync(subtitleFile)) {
    const raw = readFileSync(subtitleFile, "utf8");
    const saved = JSON.parse(raw);
    if (saved.bv !== video.bv || saved.cid !== data.cid)
      throw Error("字幕缓存不匹配");
    data.lines = captions(raw);
    data.track = saved.track;
  }
  const lines = values.subs
    ? captions(readFileSync(values.subs, "utf8"))
    : data.lines;
  if (values.subs && !lines.length) throw Error("未识别带时间戳的字幕");
  const hits = snippets(lines, values.keyword, budget);
  writeFileSync(`${dir}/index.html`, render(data, video.link, hits));
  console.log(
    data.author,
    new Date(data.published * 1000).toISOString().slice(0, 10),
    data.title.slice(0, 100),
    video.link
  );
  console.log(
    cached ? "缓存" : "新取",
    data.shots?.times.length ?? 0,
    "张预览",
    values.subs ? "本地字幕" : lines.length ? data.track : "无可读中文字幕",
    ...data.warnings
  );
  console.log(
    data.chapters
      .filter(([, s]) => topics.test(s))
      .map(([t, s]) => `${stamp(t)} ${s}`)
      .join(" · ")
      .slice(0, 280)
  );
  if (hits) console.log(hits);
  console.log(`${dir}/index.html`);
  console.log("mid", data.mid, "cid", data.cid);
  if (values.at) {
    const times = values.at.split(",").map(Number);
    if (
      !data.shots?.times.length ||
      times.length > 6 ||
      times.some((t) => !Number.isInteger(t) || t < 0 || t >= data.duration)
    )
      throw Error("需要可用预览和最多六个有效秒数");
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("https://**", (route) => {
        const request = route.request();
        return request.resourceType() === "image" &&
          data.shots.images.includes(request.url())
          ? route.continue()
          : route.abort();
      });
      await page.goto(pathToFileURL(`${dir}/index.html`).href);
      for (const t of times) {
        const nearest = data.shots.times.reduce((a, b) =>
          Math.abs(t - b) < Math.abs(t - a) ? b : a
        );
        const frame = page.locator(`section a[href$="&t=${nearest}"]`).first();
        await frame.evaluate((el) => {
          el.closest("details").open = true;
        });
        const path = `${dir}/preview-${nearest}.png`;
        await frame.locator("i").evaluate(async (el) => {
          const img = new Image();
          img.src = JSON.parse(
            getComputedStyle(el).backgroundImage.slice(4, -1)
          );
          await img.decode();
        });
        await frame.screenshot({ path });
        console.log(path, `${video.link}&t=${nearest}`);
      }
    } finally {
      await browser.close();
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
