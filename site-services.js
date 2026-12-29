// site-services.js - Loads Firebase once the page is ready to read. For pages that only need it for the
// visit count and the "you have a reply" notice, so neither holds up the page itself.
(function () {
  "use strict";

  const build = new URL(document.currentScript.src).search;
  const firebase = (name) => `https://www.gstatic.com/firebasejs/10.14.1/firebase-${name}-compat.js`;
  const files = [
    firebase("app"), firebase("auth"), firebase("firestore"),
    "firebase-config.js" + build, "analytics-tracker.js" + build, "feedback-replies.js" + build,
  ];

  function load() {
    for (const src of files) {
      const script = document.createElement("script");
      script.src = src;
      script.async = false; // each file needs the ones before it
      document.head.appendChild(script);
    }
  }

  function whenIdle() {
    if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 3000 });
    else setTimeout(load, 300);
  }

  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });
})();
