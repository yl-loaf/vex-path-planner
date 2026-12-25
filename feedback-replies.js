// Shows people the developer's replies to feedback they sent.
//
// Opening a message takes its random id, which only its sender and the site owner have.
//   Sent while signed out: this browser keeps the id.
//   Sent while signed in:  the account keeps it, in users/{uid}/feedback/{message id}, so replies show up
//                          wherever that person signs in. The browser holds a copy until they sign out.
(function () {
  "use strict";

  const KEY = "lemlib_feedback_sent"; // newest first: { id, sentAt, repliedAt, seenAt, hidNoticeAt, uid if an account's }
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
    const newest = list.slice().sort((a, b) => (b.sentAt || 0) - (a.sentAt || 0));
    // Limited separately, so a long account list never pushes out what only this browser knows
    const kept = [true, false].flatMap((isAccount) => newest.filter((entry) => Boolean(entry.uid) === isAccount).slice(0, MAX_KEPT));
    try { localStorage.setItem(KEY, JSON.stringify(newest.filter((entry) => kept.includes(entry)))); } catch (_) {}
  }

  const accountList = (uid) => firebase.firestore().collection("users").doc(uid).collection("feedback");
  const accountUid = () => window.currentGoogleUser?.()?.uid || "";

  const change = (id, values) => write(read().map((entry) => entry.id === id ? { ...entry, ...values } : entry));
  const isUnread = (entry) => (entry.repliedAt || 0) > (entry.seenAt || 0);

  // Keeps the id of a message being sent in the transaction tx. Call the result once it has been sent.
  function remember(tx, user, id) {
    if (!window.googleUser(user)) return () => write([{ id, sentAt: Date.now() }, ...read()]);
    tx.set(accountList(user.uid).doc(id), { sentAt: firebase.firestore.FieldValue.serverTimestamp() });
    return () => {};
  }

  function forget(id) {
    const entry = read().find((other) => other.id === id);
    write(read().filter((other) => other.id !== id));
    showNotice();
    if (entry?.uid) accountList(entry.uid).doc(id).delete().catch((err) => console.warn("Couldn't update your account:", err));
  }

  function markSeen(id) {
    const entry = read().find((other) => other.id === id);
    if (entry && isUnread(entry)) {
      change(id, { seenAt: entry.repliedAt });
      if (entry.uid) accountList(entry.uid).doc(id).update({ seenAt: entry.repliedAt }).catch((err) => console.warn("Couldn't update your account:", err));
    }
    showNotice();
  }

  // Brings this browser's copy of the account's list up to date, and drops any other account's
  async function syncAccount() {
    const uid = accountUid();
    if (read().some((entry) => entry.uid && entry.uid !== uid)) write(read().filter((entry) => !entry.uid || entry.uid === uid));
    if (!uid) return;
    try {
      const snap = await accountList(uid).orderBy("sentAt", "desc").limit(MAX_KEPT).get({ source: "server" });
      if (accountUid() !== uid) return;
      const before = new Map(read().map((entry) => [entry.id, entry]));
      const mine = snap.docs.map((doc) => {
        const old = before.get(doc.id);
        const data = doc.data();
        return { ...old, id: doc.id, uid, sentAt: data.sentAt.toMillis(), seenAt: Math.max(data.seenAt || 0, old?.seenAt || 0) };
      });
      write([...mine, ...read().filter((entry) => !entry.uid)]);
    } catch (err) {
      console.warn("Couldn't load the feedback sent from your account:", err);
    }
  }

  // Gets the messages from Firebase. Ones that can't be loaded right now are left out.
  async function load(wanted = () => true) {
    if (typeof firebase === "undefined" || !firebase.firestore) return [];
    await window.getIdToken(); // waits until Firebase knows this visitor
    await syncAccount();
    const entries = read().filter(wanted);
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
    load((entry) => !isUnread(entry) && Date.now() - entry.sentAt < CHECK_FOR_MS);
  }

  window.FeedbackReplies = { remember, forget, markSeen, load };

  function start() {
    showNotice();
    window.addEventListener("storage", (event) => { if (event.key === KEY) showNotice(); });
    if (onFeedbackPage) return; // feedback.js loads them there
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
    if (typeof firebase === "undefined" || !firebase.auth) return;
    let account = null;
    firebase.auth().onAuthStateChanged(() => {
      if (accountUid() === account) return;
      account = accountUid();
      lastCheck = 0;
      check();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
