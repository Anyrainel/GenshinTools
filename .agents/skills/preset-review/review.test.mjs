import assert from "node:assert/strict";
import { test } from "node:test";
import { captions, collect, render, snippets, target } from "./bili.mjs";
import { changes, verified } from "./review.mjs";

const source = "https://www.bilibili.com/video/BV1ce411K7kJ/?p=2&tracking=abc";
const v = target(source);
const mid = 27500557,
  cid = 43;
function mock(url) {
  if (url.includes("/view?"))
    return {
      code: 0,
      data: {
        bvid: v.bv,
        owner: { mid },
        pages: [{ page: 2, cid, duration: 50 }],
        title: "<script>bad()</script>",
      },
    };
  if (url.includes("hdslb.com/"))
    return { body: [{ from: 10, content: "配队" }] };
  assert.ok(url.includes("cid=43"));
  if (url.includes("videoshot"))
    return {
      code: 0,
      data: {
        img_x_size: 480,
        img_y_size: 270,
        img_x_len: 2,
        img_y_len: 1,
        image: ["//i.hdslb.com/a", "//i.hdslb.com/b"],
        index: [0, 0, 5, 10],
      },
    };
  return {
    code: 0,
    data: {
      subtitle: {
        subtitles: [{ lan: "ai-zh", subtitle_url: "//i.hdslb.com/sub" }],
      },
    },
  };
}

test("binds to author and part, discards tracking and rejects unknown sources", () => {
  assert.equal(v.part, 2);
  assert.ok(!v.link.includes("tracking"));
  assert.throws(() =>
    target(source.replace("www.bilibili.com", "example.org"))
  );
  assert.throws(() =>
    collect(v, () => ({ code: 0, data: { bvid: v.bv, owner: { mid: 1 } } }))
  );
  assert.throws(() => collect({ ...v, part: 3 }, mock));
});
test("keeps timed Chinese captions, escapes titles and maps preview sheets", () => {
  const d = collect(v, mock);
  assert.deepEqual(d.lines, [[10, "配队"]]);
  assert.deepEqual(d.shots.times, [0, 5, 10]);
  const html = render(d, v.link, "<img>");
  assert.ok(!html.includes("<script>") && !html.includes("<img>"));
  assert.match(html, /p=2&amp;t=10.*i\.hdslb\.com\/b/);
});
test("blocked or absent tracks leave explicit gaps without requesting other hosts", () => {
  const data = collect(v, (url) => {
    if (url.includes("/view?")) return mock(url);
    if (url.includes("videoshot")) return { code: -352 };
    assert.ok(url.startsWith("https://api.bilibili.com/"));
    return {
      code: 0,
      data: {
        subtitle: {
          subtitles: [
            { lan: "zh-CN", subtitle_url: "https://example.org/sub" },
          ],
        },
      },
    };
  });
  assert.deepEqual(data.lines, []);
  assert.equal(data.shots, null);
  assert.equal(data.warnings.length, 2);
});
test("caps context and supports timed SRT, VTT and local ASR JSON", () => {
  const rows = captions(
    "1\r\n00:00:03,000 --> 00:00:04,000\r\n不推荐\r\n\r\n2\r\n00:00:05,000 --> 00:00:06,000\r\n配队"
  );
  assert.equal(snippets(rows, "配队", 50), "0:05 不推荐 配队");
  assert.equal(snippets(rows, "配队", 3), "");
  assert.deepEqual(captions("WEBVTT\n\n01:03.000 --> 01:05.000\n<b>充能</b>"), [
    [63, "充能"],
  ]);
  assert.deepEqual(captions('{"segments":[{"start":2,"text":"命座"}]}'), [
    [2, "命座"],
  ]);
});
test("review records bind to exact change, video part and valid time", () => {
  const payload = (n) => [
    {
      builds: { a: { id: "a", characterId: "a", minCons: n } },
      characterBuilds: { a: ["a"] },
      characterWeapons: {},
    },
    { teams: [] },
  ];
  const [item] = changes(payload(0), payload(6));
  const evidence = {
    [item.key]: {
      ...item,
      kind: "bili",
      mid,
      cid,
      source,
      second: 12,
      checked: true,
      version: "7.3",
      scope: "C6",
      finding: "站场",
      mapping: "minCons",
    },
  };
  const read = () => ({ mid, cid, duration: 50 });
  assert.ok(verified(item, evidence, read));
  assert.ok(!verified(item, evidence, () => ({ mid, cid: 42, duration: 50 })));
  assert.ok(!verified(changes(payload(0), payload(2))[0], evidence, read));
  evidence[item.key].second = 50;
  assert.ok(!verified(item, evidence, read));
  assert.ok(!verified(item, {}, read));
});
