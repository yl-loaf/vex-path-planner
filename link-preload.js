// Makes moving between the suite's pages feel instant.
//
// Every browser: when someone rests the pointer on a link, starts to tap it or tabs to it, the page is
// fetched into the browser's cache, so the click doesn't wait for the network. iPhones and iPads have
// no pointer to rest, so there the links in view are fetched once the page has settled.
//
// Chrome and Edge, unless the person turned preloading off: the light pages that hold no project (Docs,
// Tools, the guides) are also fully built ahead, so they appear at once. The planner, IDE and the rest
// are only downloaded ahead, never run ahead, because they read the saved project when they start and
// the page being left may still save on its way out.
//
// Nothing is fetched ahead when the browser is asked to save data, or for a link with data-no-preload.
(function () {
  "use strict";

  if (window.__vexLinkPreload) return;
  window.__vexLinkPreload = true;

  // Pages that are safe to build ahead: they don't load or save a project, and they count their visit
  // only once someone actually opens them (see analytics-tracker.js).
  const BUILD_AHEAD = [
    "documentation", "docs", "tools", "stats", "about", "privacy",
    "vex-drivetrain-speed-calculator", "lemlib-boomerang-controller", "what-is-odometry-in-vex"
  ];

  const FRESH_MS = 9 * 60 * 1000; // GitHub Pages lets browsers keep a page for 10 minutes
  const IN_VIEW_LIMIT = 6;

  // Paths of this page, in every spelling a link might use, so it is never fetched again.
  const here = location.pathname;
  const dir = here.slice(0, here.lastIndexOf("/") + 1);
  const file = here.slice(dir.length);
  const name = file.replace(/\.html$/i, "") || "index";
  const thisPage = [dir + name + ".html", dir + name];
  if (name === "index") thisPage.push(dir);

  // Paths go into URL patterns, where these characters have a meaning of their own.
  const literal = (path) => path.replace(/[\\:*+?(){}]/g, "\\$&");

  const SKIP_SELECTOR = "[target=_blank], [download], [data-no-preload], [rel~=nofollow]";

  function supportsSpeculationRules() {
    return Boolean(
      window.HTMLScriptElement &&
      typeof HTMLScriptElement.supports === "function" &&
      HTMLScriptElement.supports("speculationrules")
    );
  }

  function addSpeculationRules() {
    const notThisPage = thisPage.map((path) => ({ not: { href_matches: { pathname: literal(path) } } }));
    const common = [
      { not: { href_matches: { pathname: literal(dir) + "api/*" } } },
      { not: { selector_matches: SKIP_SELECTOR } },
      ...notThisPage
    ];
    const buildAhead = BUILD_AHEAD.flatMap((page) => [dir + page + ".html", dir + page])
      .map((path) => ({ href_matches: { pathname: literal(path) } }));

    const rules = {
      prerender: [{
        source: "document",
        where: { and: [{ or: buildAhead }, ...common] },
        eagerness: "moderate"
      }],
      prefetch: [{
        source: "document",
        where: { and: [{ href_matches: { pathname: literal(dir) + "*" } }, ...common] },
        eagerness: "moderate"
      }]
    };

    const script = document.createElement("script");
    script.type = "speculationrules";
    script.textContent = JSON.stringify(rules);
    document.head.appendChild(script);
  }

  function savingData() {
    const connection = navigator.connection;
    return Boolean(connection && (connection.saveData || /2g/.test(connection.effectiveType || "")));
  }

  // The address to fetch for a link, or null when it should be left alone
  function pageToFetch(link) {
    if (!link || link.matches(SKIP_SELECTOR)) return null;
    let url;
    try { url = new URL(link.href, location.href); } catch (_) { return null; }
    if (url.origin !== location.origin || !url.pathname.startsWith(dir)) return null;
    if (url.pathname.startsWith(dir + "api/") || thisPage.includes(url.pathname)) return null;
    url.hash = "";
    return url.href;
  }

  // Speculation rules may ask for the same page at the same moment. The browser's cache then downloads it once.
  const fetchedAt = new Map();
  function fetchAhead(href) {
    if (!href || savingData() || Date.now() - (fetchedAt.get(href) || -Infinity) < FRESH_MS) return;
    fetchedAt.set(href, Date.now());
    fetch(href, { priority: "low" }).then((res) => res.text()).catch(() => fetchedAt.delete(href));
  }

  function fetchOnIntent() {
    const linkIn = (event) => (event.target instanceof Element ? event.target.closest("a[href]") : null);
    let timer = null;
    document.addEventListener("pointerover", (event) => {
      const href = event.pointerType === "touch" ? null : pageToFetch(linkIn(event));
      if (!href) return;
      clearTimeout(timer);
      timer = setTimeout(() => fetchAhead(href), 80);
    }, { passive: true });
    document.addEventListener("pointerout", () => clearTimeout(timer), { passive: true });
    for (const type of ["touchstart", "mousedown", "focusin"]) {
      document.addEventListener(type, (event) => fetchAhead(pageToFetch(linkIn(event))), { passive: true });
    }
  }

  // Safari can't build pages ahead, and a tap gives too little warning. Fetch the links in view instead.
  function fetchInView() {
    if ("prerendering" in document || !window.matchMedia("(hover: none)").matches || !window.IntersectionObserver) return;
    let left = IN_VIEW_LIMIT;
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        seen.unobserve(entry.target);
        const href = pageToFetch(entry.target);
        if (!href || fetchedAt.has(href) || left <= 0) continue;
        left--;
        fetchAhead(href);
      }
      if (left <= 0) seen.disconnect();
    });
    const start = () => setTimeout(() => document.querySelectorAll("a[href]").forEach((link) => seen.observe(link)), 500);
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
  }

  try {
    if (supportsSpeculationRules()) addSpeculationRules();
    fetchOnIntent();
    fetchInView();
  } catch (err) {
    console.warn("Link preloading is off:", err);
  }
})();
