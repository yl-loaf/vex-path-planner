// Which links each page fetches or builds ahead of a click (link-preload.js), and that a page built
// ahead only counts its visit once it is opened (analytics-tracker.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PRELOAD = readFileSync(new URL("../link-preload.js", import.meta.url), "utf8");
const TRACKER = readFileSync(new URL("../analytics-tracker.js", import.meta.url), "utf8");

// Runs link-preload.js as if on pageUrl and gives the speculation rules it adds, or null if none.
function rulesOn(pageUrl, { speculationRules = true } = {}) {
  const added = [];
  const listeners = {};
  const document = {
    head: { appendChild: (el) => added.push(el) },
    createElement: (tag) => ({ tag }),
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  const HTMLScriptElement = { supports: (type) => speculationRules && type === "speculationrules" };
  const context = { location: new URL(pageUrl), document, HTMLScriptElement, URL, Set, Element: class {}, console };
  context.window = context;
  vm.runInNewContext(PRELOAD, context);
  const script = added.find((el) => el.type === "speculationrules");
  return { rules: script ? JSON.parse(script.textContent) : null, listeners, added };
}

// The parts of the rules syntax that link-preload.js uses
function pathMatches(pattern, path) {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === "\\") re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (pattern[i] === "*") re += ".*";
    else re += pattern[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`).test(path);
}

function matches(where, link, page) {
  if (where.and) return where.and.every((w) => matches(w, link, page));
  if (where.or) return where.or.some((w) => matches(w, link, page));
  if (where.not) return !matches(where.not, link, page);
  if (where.href_matches) {
    const url = new URL(link.href, page);
    return url.origin === new URL(page).origin && pathMatches(where.href_matches.pathname, url.pathname);
  }
  if (where.selector_matches) return Boolean(link.skip);
  throw new Error(`Unknown rule ${JSON.stringify(where)}`);
}

function whatHappens(page, link) {
  const { rules } = rulesOn(page);
  if (rules.prerender.some((r) => matches(r.where, link, page))) return "build ahead";
  if (rules.prefetch.some((r) => matches(r.where, link, page))) return "fetch ahead";
  return "nothing";
}

const SITE = "https://yl-loaf.github.io/vex-path-planner/";

test("pages that hold no project are built ahead, the others only fetched", () => {
  const page = SITE + "ide.html";
  assert.equal(whatHappens(page, { href: "documentation.html" }), "build ahead");
  assert.equal(whatHappens(page, { href: "tools.html#pid" }), "build ahead");
  assert.equal(whatHappens(page, { href: "stats.html" }), "build ahead");
  assert.equal(whatHappens(page, { href: "index.html" }), "fetch ahead");
  assert.equal(whatHappens(page, { href: "team.html" }), "fetch ahead");
  assert.equal(whatHappens(page, { href: "feedback.html" }), "fetch ahead");
});

test("the page itself, other sites, the server's API and marked links are left alone", () => {
  assert.equal(whatHappens(SITE + "ide.html", { href: "ide.html" }), "nothing");
  assert.equal(whatHappens(SITE + "tools.html", { href: "tools.html" }), "nothing");
  assert.equal(whatHappens(SITE, { href: "index.html#home" }), "nothing");
  assert.equal(whatHappens(SITE + "index.html", { href: "./" }), "nothing");
  assert.equal(whatHappens(SITE + "tm.html", { href: "?display=audience" }), "nothing");
  assert.equal(whatHappens(SITE + "ide.html", { href: "https://github.com/yl-loaf" }), "nothing");
  assert.equal(whatHappens(SITE + "ide.html", { href: "api/team/data" }), "nothing");
  assert.equal(whatHappens(SITE + "ide.html", { href: "team.html", skip: true }), "nothing");
});

test("works at the site root and with the server's short addresses", () => {
  assert.equal(whatHappens("https://example.run.app/ide", { href: "ide.html" }), "nothing");
  assert.equal(whatHappens("https://example.run.app/ide", { href: "/docs" }), "build ahead");
  assert.equal(whatHappens("https://example.run.app/", { href: "index.html" }), "nothing");
  assert.equal(whatHappens("https://example.run.app/", { href: "translator.html" }), "fetch ahead");
});

test("pages are only prepared on hover or tap, not all at once", () => {
  const { rules } = rulesOn(SITE);
  for (const rule of [...rules.prerender, ...rules.prefetch]) assert.equal(rule.eagerness, "moderate");
});

test("browsers without speculation rules fetch on hover instead", () => {
  const { rules, listeners } = rulesOn(SITE, { speculationRules: false });
  assert.equal(rules, null);
  for (const type of ["pointerover", "touchstart", "focusin"]) assert.equal(typeof listeners[type], "function");
});

// Runs analytics-tracker.js on a page that is (or isn't) being built ahead, and counts its visits
function trackerOn({ prerendering = false, userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" }) {
  const listeners = {};
  let counted = 0;
  const document = {
    readyState: "loading",
    prerendering,
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  const transaction = { get: async () => ({ exists: false }), set: () => { counted++; } };
  const firebase = { firestore: () => ({ collection: () => ({ doc: () => ({}) }), runTransaction: (fn) => fn(transaction) }) };
  const window = { location: new URL(SITE + "documentation.html"), addEventListener: (type, fn) => { listeners[type] = fn; } };
  vm.runInNewContext(TRACKER, { window, document, firebase, console, navigator: { userAgent } });
  return { listeners, document, counted: () => counted };
}

test("a page built ahead counts its visit only once opened", async () => {
  const page = trackerOn({ prerendering: true });
  page.listeners.DOMContentLoaded();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.counted(), 0);
  page.document.prerendering = false;
  page.listeners.prerenderingchange();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.counted(), 1);
});

test("a page opened normally counts its visit as before", async () => {
  const page = trackerOn({ prerendering: false });
  page.listeners.DOMContentLoaded();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.counted(), 1);
});

test("search engines and speed tests aren't counted as visitors", async () => {
  for (const userAgent of [
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "Mozilla/5.0 (Linux; Android 11) Chrome/131.0 Mobile Safari/537.36 Chrome-Lighthouse"
  ]) {
    const page = trackerOn({ userAgent });
    page.listeners.DOMContentLoaded();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(page.counted(), 0, userAgent);
  }
});
