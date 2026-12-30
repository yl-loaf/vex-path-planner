// Which links each page fetches or builds ahead of a click (link-preload.js), and that a page built
// ahead only counts its visit once it is opened (analytics-tracker.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PRELOAD = readFileSync(new URL("../link-preload.js", import.meta.url), "utf8");
const TRACKER = readFileSync(new URL("../analytics-tracker.js", import.meta.url), "utf8");

// Runs link-preload.js as if on pageUrl. Gives the speculation rules it adds (or null), the pages it
// fetches, and ways to point at, tap or scroll to a link.
function rulesOn(pageUrl, { speculationRules = true, safari = false, touch = false, saveData = false, links = [] } = {}) {
  const added = [];
  const listeners = {};
  const fetched = [];
  const timers = [];
  let inView = null;
  class Element {
    constructor(link) { Object.assign(this, link); this.href = new URL(link.href, pageUrl).href; }
    closest() { return this; }
    matches() { return Boolean(this.skip); }
  }
  const elements = links.map((link) => new Element(link));
  const document = {
    head: { appendChild: (el) => added.push(el) },
    createElement: (tag) => ({ tag }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    querySelectorAll: () => elements,
    readyState: "complete"
  };
  if (!safari) document.prerendering = false;
  const HTMLScriptElement = { supports: (type) => speculationRules && type === "speculationrules" };
  const context = {
    location: new URL(pageUrl), document, HTMLScriptElement, URL, Set, Map, Date, Element, console,
    navigator: { connection: safari ? undefined : { saveData, effectiveType: "4g" } },
    matchMedia: () => ({ matches: touch }),
    fetch: async (href) => { fetched.push(href.replace(/^.*\//, "")); return { text: async () => "" }; },
    setTimeout: (fn) => timers.push(fn), clearTimeout: () => { timers.length = 0; },
    IntersectionObserver: class {
      constructor(fn) { inView = fn; this.links = []; }
      observe(link) { this.links.push(link); inView([{ isIntersecting: true, target: link }]); }
      unobserve() {}
      disconnect() {}
    }
  };
  context.window = context;
  vm.runInNewContext(PRELOAD, context);
  const script = added.find((el) => el.type === "speculationrules");
  const later = () => { for (const fn of timers.splice(0)) fn(); };
  const send = (type, link) => { listeners[type]({ target: new Element(link), pointerType: touch ? "touch" : "mouse" }); };
  return { rules: script ? JSON.parse(script.textContent) : null, fetched, later, send };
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
  assert.equal(whatHappens(page, { href: "what-is-odometry-in-vex.html" }), "build ahead");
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

test("a link is fetched once when pointed at, also where the browser won't build pages ahead", () => {
  for (const speculationRules of [true, false]) {
    const page = rulesOn(SITE, { speculationRules });
    page.send("pointerover", { href: "tools.html#pid" });
    assert.deepEqual(page.fetched, [], "waits for the pointer to rest");
    page.later();
    page.send("mousedown", { href: "tools.html" });
    page.send("focusin", { href: "team.html" });
    assert.deepEqual(page.fetched, ["tools.html", "team.html"]);
    for (const link of [{ href: "./" }, { href: "https://github.com/yl-loaf" }, { href: "api/team/data" }, { href: "ide.html", skip: true }]) page.send("mousedown", link);
    assert.equal(page.fetched.length, 2);
  }
});

test("on an iPhone the first links in view are fetched, and a tap fetches the rest", () => {
  const links = ["ide", "translator", "tools", "tm", "team", "documentation", "feedback"].map((name) => ({ href: name + ".html" }));
  const page = rulesOn(SITE, { speculationRules: false, safari: true, touch: true, links: [{ href: "https://github.com/yl-loaf" }, { href: "./" }, links[0], ...links] });
  assert.deepEqual(page.fetched, [], "waits until the page has settled");
  page.later();
  assert.deepEqual(page.fetched, links.slice(0, 6).map((link) => link.href));
  page.send("touchstart", links[6]);
  assert.equal(page.fetched.at(-1), "feedback.html");
});

test("computers and Android phones don't fetch links nobody pointed at", () => {
  for (const options of [{ touch: true }, { safari: true }]) {
    const page = rulesOn(SITE, { ...options, links: [{ href: "tools.html" }] });
    page.later();
    assert.deepEqual(page.fetched, []);
  }
});

test("nothing is fetched ahead when the browser is asked to save data", () => {
  const page = rulesOn(SITE, { saveData: true });
  page.send("mousedown", { href: "tools.html" });
  assert.deepEqual(page.fetched, []);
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
