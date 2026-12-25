// offline.js - Turns on the offline copy (sw.js) and shows a small notice while there's no internet.
// Loaded by every page of the suite.
(function () {
  "use strict";

  if (window.__vexOffline) return;
  window.__vexOffline = true;

  // Service workers only run on https (or localhost while developing)
  const canRegister = "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1");

  if (canRegister) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then((reg) => {
        // Save what this page loaded too, including code that other code loaded (the IDE's editor)
        const urls = performance.getEntriesByType("resource").map((e) => e.name).filter((u) => /^https?:/.test(u));
        if (reg.active && urls.length) reg.active.postMessage({ type: "save-files", urls });
      }).catch(() => {});
    });
  }

  let notice = null;
  function showOffline(offline) {
    if (!offline) {
      if (notice) notice.hidden = true;
      return;
    }
    if (!notice) {
      notice = document.createElement("div");
      notice.setAttribute("role", "status");
      notice.textContent = "You're offline. Your work is saved on this device; sign-in and cloud sync will resume when you reconnect.";
      notice.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483000;" +
        "max-width:min(92vw,560px);padding:8px 14px;border-radius:8px;background:#1e293b;color:#f8fafc;" +
        "font:500 13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);text-align:center;pointer-events:none";
      (document.body || document.documentElement).appendChild(notice);
    }
    notice.hidden = false;
  }

  window.addEventListener("offline", () => showOffline(true));
  window.addEventListener("online", () => showOffline(false));
  if (navigator.onLine === false) {
    if (document.body) showOffline(true);
    else document.addEventListener("DOMContentLoaded", () => showOffline(true));
  }
})();
