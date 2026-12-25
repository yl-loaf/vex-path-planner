// Shows people the developer's replies to feedback they sent from this browser.
//
// Sending feedback needs no account, so the browser keeps the random id of each message it sent.
// Only that browser and the site owner know the id, and firestore.rules needs it to open a message.
(function () {
  "use strict";

  const KEY = "lemlib_feedback_sent"; // newest first: { id, sentAt, repliedAt, seenAt, hidNoticeAt }
  const MAX_KEPT = 20;
  const CHECK_FOR_MS = 90 * 24 * 60 * 60 * 1000; // stop looking for a reply after this
  const RECHECK_MS = 60 * 1000;
  const onFeedbackPage = /\/feedback(\.html)?$/.test(window.location.pathname);

  function read() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY));
      return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.id === "string" && entry.id) : [];
    } catch (_) {
      return [];
    }
  }

  function write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_KEPT))); } catch (_) {}
  }

  const change = (id, values) => write(read().map((entry) => entry.id === id ? { ...entry, ...values } : entry));
  const isUnread = (entry) => (entry.repliedAt || 0) > (entry.seenAt || 0);

  function remember(id) {
    write([{ id, sentAt: Date.now() }, ...read()]);
  }

  function forget(id) {
    write(read().filter((entry) => entry.id !== id));
    showNotice();
  }

  function markSeen(id) {
    const entry = read().find((other) => other.id === id);
    if (entry && isUnread(entry)) change(id, { seenAt: entry.repliedAt });
    showNotice();
  }

  // Gets the messages from Firebase. Ones that can't be loaded right now are left out.
  async function load(entries = read()) {
    if (!entries.length || typeof firebase === "undefined" || !firebase.firestore) return [];
    await window.getIdToken(); // waits until Firebase knows this visitor
    const found = await Promise.all(entries.map(async ({ id }) => {
      try {
        const doc = await firebase.firestore().collection("feedback").doc(id).get({ source: "server" });
        if (!doc.exists) {
          forget(id); // the owner deleted it
          return null;
        }
        const data = doc.data();
        change(id, { repliedAt: data.reply && data.repliedAt ? data.repliedAt.toMillis() : 0 });
        return { ...data, id };
      } catch (_) {
        return null;
      }
    }));
    showNotice();
    const unread = new Set(read().filter(isUnread).map((entry) => entry.id));
    return found.filter(Boolean).map((item) => ({ ...item, unread: unread.has(item.id) }));
  }

  // --------------------------------------------------------------------------
  // The notice, and the dot on the menu's Feedback link
  // --------------------------------------------------------------------------
  function showNotice() {
    const unread = read().filter(isUnread);
    document.querySelectorAll('.suite-nav-link[href="feedback.html"]').forEach((link) => {
      link.classList.toggle("has-reply", unread.length > 0);
      if (unread.length) link.setAttribute("aria-label", "Feedback, new reply");
      else link.removeAttribute("aria-label");
    });

    const waiting = unread.filter((entry) => entry.repliedAt > (entry.hidNoticeAt || 0));
    const shown = document.getElementById("feedbackNotice");
    if (onFeedbackPage || !waiting.length) {
      shown?.remove();
      return;
    }
    if (shown) return;

    const box = document.createElement("div");
    box.id = "feedbackNotice";
    box.className = "feedback-notice";
    box.setAttribute("role", "status");
    const link = document.createElement("a");
    link.href = "feedback.html";
    link.textContent = "Read it";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "modal-close";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.onclick = () => {
      read().filter(isUnread).forEach((entry) => change(entry.id, { hidNoticeAt: entry.repliedAt }));
      box.remove();
    };
    box.append("You have a reply to your feedback.", link, close);
    document.body.appendChild(box);
  }

  let lastCheck = 0;
  function check() {
    if (Date.now() - lastCheck < RECHECK_MS) return;
    lastCheck = Date.now();
    load(read().filter((entry) => !isUnread(entry) && Date.now() - entry.sentAt < CHECK_FOR_MS));
  }

  window.FeedbackReplies = { remember, forget, markSeen, load, any: () => read().length > 0 };

  function start() {
    showNotice();
    window.addEventListener("storage", (event) => { if (event.key === KEY) showNotice(); });
    if (onFeedbackPage) return; // feedback.js loads them there
    check();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
