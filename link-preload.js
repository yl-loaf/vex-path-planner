// Makes moving between the suite's pages feel instant.
//
// Chrome and Edge: when someone rests the pointer on a link (or starts to tap it), the browser fetches
// that page ahead of the click. The light pages that hold no project (Docs, Tools, Stats) are fully
// built ahead, so they appear at once. The planner, IDE and the rest are only downloaded ahead, never
// run ahead, because they read the saved project when they start and the page being left may still
// save on its way out.
//
// Other browsers: the page is fetched into the cache on hover instead.
//
// A link with data-no-preload is never fetched ahead.
(function () {
  "use strict";

  if (window.__vexLinkPreload) return;
  window.__vexLinkPreload = true;

  // Pages that are safe to build ahead: they don't load or save a project, and they count their visit
  // only once someone actually opens them (see analytics-tracker.js).
  const BUILD_AHEAD = ["documentation", "docs", "tools", "stats"];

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

  // For browsers without speculation rules: fetch the page into the cache after a short hover.
  function addHoverPrefetch() {
    const fetched = new Set();
    let timer = null;

    function target(event) {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link || link.matches(SKIP_SELECTOR)) return null;
      let url;
      try { url = new URL(link.href, location.href); } catch (_) { return null; }
      if (url.origin !== location.origin || !url.pathname.startsWith(dir)) return null;
      if (url.pathname.startsWith(dir + "api/") || thisPage.includes(url.pathname)) return null;
      url.hash = "";
      return url.href;
    }

    function prefetch(href) {
      if (fetched.has(href)) return;
      fetched.add(href);
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.href = href;
      document.head.appendChild(link);
    }

    document.addEventListener("pointerover", (event) => {
      const href = target(event);
      if (!href) return;
      clearTimeout(timer);
      timer = setTimeout(() => prefetch(href), 80);
    }, { passive: true });
    document.addEventListener("pointerout", () => clearTimeout(timer), { passive: true });
    document.addEventListener("touchstart", (event) => {
      const href = target(event);
      if (href) prefetch(href);
    }, { passive: true });
    document.addEventListener("focusin", (event) => {
      const href = target(event);
      if (href) prefetch(href);
    });
  }

  try {
    if (supportsSpeculationRules()) addSpeculationRules();
    else addHoverPrefetch();
  } catch (err) {
    console.warn("Link preloading is off:", err);
  }
})();
