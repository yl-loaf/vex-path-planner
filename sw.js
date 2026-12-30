// sw.js - Keeps a copy of the suite on this device so it still opens without internet, for example
// at a competition venue with bad wifi.
//
// Online, pages always come from the network, so a new build shows up as soon as it is published.
// If the network fails or takes longer than a few seconds, the saved copy is used instead. Files
// whose address carries a build number (app.js?v=...) never change, so they come straight from
// the saved copy once they are there.
//
// When it installs, it saves every page in PAGES together with the scripts, styles and pictures
// they use, so the whole suite works offline after one visit to any page. Sign-in, cloud sync,
// teams and the V5 Brain upload still need a connection.
"use strict";

const CACHE = "vex-suite-offline-v1";
const NETWORK_TIMEOUT_MS = 4000;

const PAGES = [
  "./", "index.html", "ide.html", "translator.html", "tools.html", "tm.html", "team.html",
  "documentation.html", "feedback.html", "stats.html", "about.html", "privacy.html",
  "vex-drivetrain-speed-calculator.html", "lemlib-boomerang-controller.html", "what-is-odometry-in-vex.html",
];
// Files that pages load from script rather than from their HTML
const EXTRA_FILES = [
  "field.webp", "favicon.svg", "favicon.ico", "favicon.png", "apple-touch-icon.png",
  // Asked for by style.css, with the same ?v= as there
  "fonts/ibm-plex-sans-latin.woff2?v=1", "fonts/ibm-plex-sans-latin-ext.woff2?v=1", "fonts/ibm-plex-sans-greek.woff2?v=1",
  "fonts/ibm-plex-mono-400.woff2?v=1", "fonts/ibm-plex-mono-500.woff2?v=1", "fonts/ibm-plex-mono-600.woff2?v=1",
  "fonts/noto-sans-latin.woff2?v=1",
  // The planner loads jsPDF only when someone makes a collision report
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
];

// Other sites the pages load code from. Nothing else from other sites is saved:
// sign-in, Firestore and analytics requests always go to the network.
const SAVED_HOSTS = ["cdnjs.cloudflare.com"];
const isSavedCrossOrigin = (url) =>
  SAVED_HOSTS.includes(url.hostname) || (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/"));

const scope = new URL(self.registration ? self.registration.scope : self.location.href);
const isOwn = (url) => url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
const shouldHandle = (url) => (isOwn(url) && !url.pathname.endsWith("/sw.js")) || isSavedCrossOrigin(url);

// A build number or a version in the path means the file at that address never changes
const isImmutable = (url) => url.searchParams.has("v") || (!isOwn(url) && /\/\d+\.\d+(\.\d+)?\//.test(url.pathname));

// The files a page's HTML points at
function assetsIn(html, pageUrl) {
  const found = new Set();
  const re = /<(?:script|link|img)\b[^>]*?\s(?:src|href)\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    let url;
    try { url = new URL(m[1], pageUrl); } catch (_) { continue; }
    if (!/^https?:$/.test(url.protocol) || !shouldHandle(url)) continue;
    // Links to other pages are saved as pages, not as assets
    if (isOwn(url) && /\.html$|\/$/.test(url.pathname)) continue;
    found.add(url.href);
  }
  return [...found];
}

async function save(cache, request, response) {
  if (!response || !(response.ok || response.type === "opaque")) return;
  const url = new URL(typeof request === "string" ? request : request.url);
  // Keep one copy per file: an older build's copy is replaced, not kept beside the new one
  if (url.search) {
    const bare = url.origin + url.pathname;
    for (const key of await cache.keys()) {
      const k = new URL(key.url);
      if (k.origin + k.pathname === bare && k.search !== url.search) await cache.delete(key);
    }
  }
  await cache.put(request, response);
}

async function saveSuite() {
  const cache = await caches.open(CACHE);
  const assets = new Set(EXTRA_FILES.map((f) => new URL(f, scope).href));
  await Promise.all(PAGES.map(async (page) => {
    const url = new URL(page, scope).href;
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) return;
      const html = await res.clone().text();
      await save(cache, url, res);
      assetsIn(html, url).forEach((a) => assets.add(a));
    } catch (_) { /* offline or missing: saved the next time it is opened */ }
  }));
  await Promise.all([...assets].map(async (a) => {
    try {
      if (await cache.match(a)) return;
      await save(cache, a, await fetch(a));
    } catch (_) {}
  }));
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(saveSuite());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// A page can ask for the files it loaded to be saved, which covers code that loads more code
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "save-files" || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const href of data.urls.slice(0, 300)) {
      let url;
      try { url = new URL(href); } catch (_) { continue; }
      if (!shouldHandle(url) || (await cache.match(url.href))) continue;
      try { await save(cache, url.href, await fetch(url.href, { mode: isOwn(url) ? "same-origin" : "no-cors" })); } catch (_) {}
    }
  })());
});

const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

async function fromCache(request, isPage) {
  const cache = await caches.open(CACHE);
  if (isPage) {
    const url = new URL(request.url);
    // A page opened with extra query text (?v=...&reload=...) is the same page
    const hit = await cache.match(url.origin + url.pathname, { ignoreSearch: true });
    if (hit) return hit;
    if (url.pathname === scope.pathname) return cache.match(new URL("index.html", scope).href);
    return null;
  }
  return cache.match(request);
}

async function networkFirst(request, isPage) {
  const cache = await caches.open(CACHE);
  const network = fetch(request).then(async (res) => {
    const url = new URL(request.url);
    if (res && (res.ok || res.type === "opaque")) await save(cache, isPage ? url.origin + url.pathname : request, res.clone());
    return res;
  });
  network.catch(() => {});
  const first = await Promise.race([network.catch(() => null), timeout(NETWORK_TIMEOUT_MS)]);
  if (first) return first;
  const saved = await fromCache(request, isPage);
  if (saved) return saved;
  // Nothing saved: wait for the network after all
  try {
    return await network;
  } catch (_) {
    if (isPage) {
      return new Response(
        "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>" +
          "<title>Offline</title><body style='font-family:system-ui;padding:2rem;max-width:36rem'>" +
          "<h1>You're offline</h1><p>This page hasn't been saved on this device yet. Open it once while " +
          "you're online and it will work offline after that.</p><p><a href='./'>Open the planner</a></p>",
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }
    return Response.error();
  }
}

async function cacheFirst(request) {
  const saved = await caches.match(request);
  if (saved) return saved;
  const res = await fetch(request);
  if (res && (res.ok || res.type === "opaque")) await save(await caches.open(CACHE), request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  // The update check and anything else that asks to skip caches goes straight to the network
  if (request.cache === "no-store" || request.cache === "reload") return;
  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (!/^https?:$/.test(url.protocol) || !shouldHandle(url)) return;
  const isPage = request.mode === "navigate";
  event.respondWith(!isPage && isImmutable(url) ? cacheFirst(request) : networkFirst(request, isPage));
});
