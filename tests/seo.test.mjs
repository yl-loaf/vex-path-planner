// What search engines and link previews read on each page. If you add a page, link to it, then add it to
// sitemap.xml or give it <meta name="robots" content="noindex">.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const SITE = "https://yl-loaf.github.io/vex-path-planner/";
const NOT_PAGES = ["404.html", "root-domain-index.html"]; // the not-found page, and one for another site
const files = readdirSync(root).filter((f) => f.endsWith(".html") && !f.startsWith("google") && !NOT_PAGES.includes(f));

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? decode(m[1]) : null; };
const pages = files.map((file) => {
  const html = read(file).replace(/<!--[\s\S]*?-->/g, "");
  const head = html.slice(0, html.indexOf("</head>"));
  const tags = (name) => head.match(new RegExp(`<${name}\\b[^>]*>`, "g")) || [];
  const meta = (key) => tags("meta").filter((t) => attr(t, "name") === key || attr(t, "property") === key).map((t) => attr(t, "content"));
  return {
    file, html, meta,
    url: SITE + (file === "index.html" ? "" : file),
    title: decode(head.match(/<title>([^<]*)<\/title>/)?.[1] || ""),
    canonical: tags("link").filter((t) => attr(t, "rel") === "canonical").map((t) => attr(t, "href")),
    jsonLd: [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])),
    hidden: meta("robots").some((v) => /noindex/.test(v)),
  };
});
const listed = pages.filter((p) => !p.hidden);

test("the sitemap lists every page that can appear in search, and nothing else", () => {
  const inMap = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual([...inMap].sort(), listed.map((p) => p.url).sort());
  assert.deepEqual(pages.filter((p) => p.hidden).map((p) => p.file).sort(), ["admin.html", "stats.html"]);
  assert.match(read("robots.txt"), new RegExp(`^Sitemap: ${SITE}sitemap\\.xml$`, "m"));
  assert.doesNotMatch(read("robots.txt"), /^Disallow: \/\s*$/m);
});

test("each page has its own title and description, short enough not to be cut off", () => {
  for (const p of listed) {
    assert.ok(p.title.length >= 10 && p.title.length <= 60, `${p.file} title is ${p.title.length} characters`);
    assert.equal(p.meta("description").length, 1, p.file);
    const length = p.meta("description")[0].length;
    assert.ok(length >= 70 && length <= 160, `${p.file} description is ${length} characters`);
  }
  for (const values of [listed.map((p) => p.title), listed.map((p) => p.meta("description")[0])]) assert.equal(new Set(values).size, listed.length);
});

test("each page names itself as the address to show", () => {
  for (const p of listed) {
    assert.deepEqual(p.canonical, [p.url], p.file);
    assert.deepEqual(p.meta("og:url"), [p.url], p.file);
  }
});

test("each page has one main heading", () => {
  for (const p of listed) {
    // The planner page also holds the homepage, which has its own heading and is only shown on its own
    const expected = p.file === "index.html" ? 2 : 1;
    assert.equal((p.html.match(/<h1\b/g) || []).length, expected, p.file);
  }
});

test("shared links have a picture that exists at the size they say", () => {
  const png = readFileSync(new URL("share.png", root));
  assert.equal(png.toString("latin1", 1, 4), "PNG");
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)].map(String);
  assert.ok(png.length < 300_000, `${png.length} bytes`);
  for (const p of listed) {
    assert.deepEqual(p.meta("og:image"), [SITE + "share.png"], p.file);
    assert.deepEqual([p.meta("og:image:width")[0], p.meta("og:image:height")[0]], [width, height], p.file);
    for (const key of ["og:title", "og:description", "og:image:alt", "twitter:card"]) assert.ok(p.meta(key)[0], `${p.file} ${key}`);
  }
});

test("structured data describes the page it's on, without made-up ratings", () => {
  for (const p of listed) {
    const items = p.jsonLd.flatMap((d) => d["@graph"] || [d]);
    const text = JSON.stringify(items);
    assert.doesNotMatch(text, /aggregateRating|reviewCount|ratingValue/, p.file);
    for (const [, url] of text.matchAll(/"(https:\/\/yl-loaf\.github\.io\/vex-path-planner\/[^"#]*)/g)) {
      const file = url.slice(SITE.length) || "index.html";
      assert.ok(existsSync(new URL(file, root)), `${p.file} mentions ${url}`);
    }
  }
});

test("every link and file on every page exists, and each page can be reached from the homepage", () => {
  const ids = Object.fromEntries(files.map((f) => [f, new Set([...read(f).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
  const links = {};
  for (const p of pages) {
    links[p.file] = new Set();
    const body = p.html.replace(/<script\b(?![^>]*\ssrc=)[^>]*>[\s\S]*?<\/script>/g, "");
    for (const [, tag, value] of body.matchAll(/<(\w+)\b[^>]*?\s(?:href|src)="([^"]*)"/g)) {
      const url = new URL(decode(value), p.url);
      if (!url.href.startsWith(SITE)) continue;
      const file = url.pathname.slice(new URL(SITE).pathname.length) || "index.html";
      assert.ok(existsSync(new URL(file, root)), `${p.file} points at ${value}, which doesn't exist`);
      if (tag !== "a") continue;
      assert.doesNotMatch(value, /index\.html/, `${p.file} should link to "./"`);
      links[p.file].add(file);
      // "#home" and "#scoring" on the planner are views, not places on the page
      if (url.hash && ids[file] && file !== "index.html") assert.ok(ids[file].has(url.hash.slice(1)), `${p.file} links to ${value}, but that place isn't on the page`);
    }
  }
  for (const p of listed) if (p.file !== "index.html") assert.ok(links["index.html"].has(p.file), `the homepage doesn't link to ${p.file}`);
});

test("the pages use the fonts the offline copy keeps", () => {
  const kept = [...read("sw.js").matchAll(/fonts\/[\w.-]+\.woff2/g)].map((m) => m[0]);
  const used = [...read("style.css").matchAll(/fonts\/[\w.-]+\.woff2/g)].map((m) => m[0]);
  for (const font of used) assert.ok(existsSync(new URL(font, root)), font);
  for (const font of kept) assert.ok(used.includes(font), `${font} is kept but not used`);
});
