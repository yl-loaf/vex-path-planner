// theme.js - Shared High-Contrast Theme Switcher Engine for VEX V5 LemLib Suite
(function () {
  "use strict";

  const STORAGE_KEY = "vex_theme";

  // Determine initial theme
  function getPreferredTheme() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
    // Fallback default is dark, but respects user OS preference if light
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
      return "light";
    }
    return "dark";
  }

  function applyTheme(theme, save = true) {
    const root = document.documentElement;
    const isLight = theme === "light";

    root.setAttribute("data-theme", theme);
    if (document.body) {
      document.body.setAttribute("data-theme", theme);
    }

    if (save) {
      try {
        localStorage.setItem(STORAGE_KEY, theme);
      } catch (e) {
        // Ignore storage access errors in restricted iframe
      }
    }

    // Update all theme toggle buttons on the active page
    updateToggleButtons(isLight);

    // Dispatch global custom event for any embedded components or charts
    window.dispatchEvent(new CustomEvent("vex-theme-changed", { detail: { theme, isLight } }));
  }

  function updateToggleButtons(isLight) {
    const buttons = document.querySelectorAll(".btn-theme-toggle, [data-theme-toggle]");
    buttons.forEach((btn) => {
      btn.setAttribute("aria-label", isLight ? "Light theme" : "Dark theme");
      btn.setAttribute(
        "title",
        isLight ? "Switch to dark theme" : "Switch to light theme"
      );

      // Icon & Label updates
      const iconEl = btn.querySelector(".theme-toggle-icon");
      const labelEl = btn.querySelector(".theme-toggle-text, .theme-toggle-label");

      if (iconEl) {
        iconEl.innerHTML = isLight
          ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
          : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
      }
      if (labelEl) {
        labelEl.textContent = isLight ? "Light" : "Dark";
      }
    });
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || getPreferredTheme();
    const nextTheme = current === "light" ? "dark" : "light";
    applyTheme(nextTheme, true);
    return nextTheme;
  }

  // Expose globally
  window.vexTheme = {
    getTheme: () => document.documentElement.getAttribute("data-theme") || getPreferredTheme(),
    setTheme: (t) => applyTheme(t, true),
    toggleTheme: toggleTheme,
    isLight: () => (document.documentElement.getAttribute("data-theme") || getPreferredTheme()) === "light"
  };

  // Sync across tabs & storage updates
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && (e.newValue === "light" || e.newValue === "dark")) {
      applyTheme(e.newValue, false);
    }
  });

  // A page built ahead of a click (see link-preload.js) may have read the theme before it was changed
  document.addEventListener("prerenderingchange", () => applyTheme(getPreferredTheme(), false));

  // Attach event handlers once DOM is ready
  function init() {
    const currentTheme = getPreferredTheme();
    applyTheme(currentTheme, false);

    document.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest(".btn-theme-toggle, [data-theme-toggle]");
      if (toggleBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleTheme();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

// iPhones zoom in when you tap a text box with small text, and leave the page cut off.
// This stops that. Pinching to zoom still works there.
(function () {
  var isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var viewport = document.querySelector('meta[name="viewport"]');
  if (isApple && viewport) viewport.content = 'width=device-width, initial-scale=1, maximum-scale=1';
})();

// On phones the main menu scrolls sideways. Start it where the current page's link shows.
(function () {
  function showCurrentLink() {
    document.querySelectorAll('.suite-nav').forEach(function (nav) {
      var link = nav.querySelector('.suite-nav-link.active');
      if (!link || nav.scrollWidth <= nav.clientWidth) return;
      var box = nav.getBoundingClientRect(), at = link.getBoundingClientRect();
      if (at.right > box.right || at.left < box.left) nav.scrollLeft += at.right - box.right;
    });
  }
  if (document.readyState === 'complete') showCurrentLink();
  else window.addEventListener('load', showCurrentLink);
})();
