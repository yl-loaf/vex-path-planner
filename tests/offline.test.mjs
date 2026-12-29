// The offline copy (sw.js): what it saves, and what a page gets with and without a network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SW = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const SCOPE = "https://yl-loaf.github.io/vex-path-planner/";

class FakeCache {
  constructor() { this.store = new Map(); }
  key(r) { return typeof r === "string" ? r : r.url; }
  async match(r, opts = {}) {
    const want = new URL(this.key(r));
    for (const [k, v] of this.store) {
      const u = new URL(k);
      if (opts.ignoreSearch ? u.origin + u.pathname === want.origin + want.pathname : k === want.href) return v.clone();
    }
    return undefined;
  }
  async put(r, res) { this.store.set(new URL(this.key(r)).href, res); }
  async keys() { return [...this.store.keys()].map((url) => ({ url })); }
  async delete(r) { return this.store.delete(this.key(r)); }
}

// Runs sw.js against a fake network: site maps a URL to its body, or the network is down.
function worker({ site = {}, online = true, slowMs = 0 } = {}) {
  const handlers = {};
  const cache = new FakeCache();
  const requests = [];
  const caches = {
    open: async () => cache,
    match: (r) => cache.match(r),
    keys: async () => ["vex-suite-offline-v1", "old-cache"],
    delete: async () => true,
  };
  const fetch = async (r) => {
    const url = typeof r === "string" ? r : r.url;
    requests.push(url);
    if (slowMs) await new Promise((res) => setTimeout(res, slowMs));
    if (!online) throw new TypeError("Failed to fetch");
    const body = site[url.split("?")[0]] ?? site[url];
    return body == null ? new Response("missing", { status: 404 }) : new Response(body, { status: 200 });
  };
  const self = {
    registration: { scope: SCOPE },
    location: { href: SCOPE + "sw.js" },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  vm.runInNewContext(SW, { self, caches, fetch, Response, URL, setTimeout, Promise, console });
  const waitFor = (type, data) => new Promise((resolve, reject) => {
    const event = { data, waitUntil: (p) => p.then(resolve, reject) };
    handlers[type](event);
  });
  const get = (url, { mode = "no-cors", cache: c = "default" } = {}) => {
    let responded = null;
    handlers.fetch({ request: { url, method: "GET", mode, cache: c }, respondWith: (p) => { responded = p; } });
    return responded;
  };
  return { cache, requests, install: () => waitFor("install"), message: (data) => waitFor("message", data), get, setOnline: (v) => { online = v; } };
}

const page = (body) => `<!doctype html><link rel="stylesheet" href="style.css?v=7"><script src="app.js?v=7"></script>` +
  `<script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>` +
  `<script src="https://www.googletagmanager.com/gtag/js"></script><a href="ide.html">IDE</a>${body}`;

test("installing saves the pages and the files they use, but not other sites' trackers", async () => {
  const w = worker({ site: { [SCOPE + "index.html"]: page("planner"), [SCOPE]: page("planner"), [SCOPE + "ide.html"]: page("ide"), [SCOPE + "app.js"]: "js", [SCOPE + "style.css"]: "css", [SCOPE + "field.webp"]: "img", "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js": "pdf", "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js": "fb" } });
  await w.install();
  const saved = [...w.cache.store.keys()];
  for (const want of [SCOPE + "index.html", SCOPE + "ide.html", SCOPE + "app.js?v=7", SCOPE + "style.css?v=7", SCOPE + "field.webp", "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js", "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"]) {
    assert.ok(saved.includes(want), `${want} not saved`);
  }
  assert.ok(!w.requests.some((u) => u.includes("googletagmanager")), "fetched a tracker");
});

test("offline, a saved page opens from the saved copy, even with extra query text", async () => {
  const w = worker({ site: { [SCOPE + "index.html"]: page("planner"), [SCOPE + "app.js"]: "js" } });
  await w.install();
  w.setOnline(false);
  const res = await w.get(SCOPE + "index.html?v=123&reload=456", { mode: "navigate" });
  assert.match(await res.text(), /planner/);
  const root = await w.get(SCOPE, { mode: "navigate" });
  assert.match(await root.text(), /planner/);
});

test("offline, a page that was never saved explains what to do", async () => {
  const w = worker({ online: false });
  const res = await w.get(SCOPE + "tools.html", { mode: "navigate" });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /You're offline/);
});

test("online, pages come from the network so a new build shows up at once", async () => {
  const site = { [SCOPE + "index.html"]: page("old build") };
  const w = worker({ site });
  await w.install();
  site[SCOPE + "index.html"] = page("new build");
  const res = await w.get(SCOPE + "index.html", { mode: "navigate" });
  assert.match(await res.text(), /new build/);
});

test("a slow network falls back to the saved copy", async () => {
  const site = { [SCOPE + "index.html"]: page("saved") };
  const w = worker({ site });
  await w.install();
  const slow = worker({ site, slowMs: 6000 });
  slow.cache.store = w.cache.store;
  const started = Date.now();
  const res = await slow.get(SCOPE + "index.html", { mode: "navigate" });
  assert.match(await res.text(), /saved/);
  assert.ok(Date.now() - started < 5500);
});

test("files with a build number come from the saved copy, and a new build replaces the old copy", async () => {
  const w = worker({ site: { [SCOPE + "app.js"]: "v7" } });
  await (await w.get(SCOPE + "app.js?v=7"));
  const before = w.requests.length;
  assert.equal(await (await w.get(SCOPE + "app.js?v=7")).text(), "v7");
  assert.equal(w.requests.length, before, "fetched a file that was already saved");
  await w.get(SCOPE + "app.js?v=8");
  const keys = [...w.cache.store.keys()].filter((k) => k.includes("app.js"));
  assert.deepEqual(keys, [SCOPE + "app.js?v=8"]);
});

test("the update check, sign-in and other sites are never intercepted", () => {
  const w = worker();
  assert.equal(w.get(SCOPE + "version.js?_=1", { cache: "no-store" }), null);
  assert.equal(w.get("https://vex-path-planner.firebaseapp.com/__/auth/iframe"), null);
  assert.equal(w.get("https://firestore.googleapis.com/v1/projects/x"), null);
  assert.equal(w.get(SCOPE + "sw.js"), null);
});

test("a page can ask for the extra files it loaded to be saved", async () => {
  const w = worker({ site: { "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs/editor/editor.main.js": "monaco" } });
  await w.message({ type: "save-files", urls: ["https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs/editor/editor.main.js", "https://www.google-analytics.com/g/collect"] });
  const keys = [...w.cache.store.keys()];
  assert.deepEqual(keys, ["https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs/editor/editor.main.js"]);
});
