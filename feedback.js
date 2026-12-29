// The Feedback page: a form anyone can use, and an inbox only the site owner can read.
// firestore.rules enforces who can read feedback, what it may contain and how often it can be sent.
(function () {
  "use strict";

  const OWNER_EMAIL = "smashyblocks7@gmail.com"; // also in firestore.rules
  const PAGES = ["Planner", "IDE", "Translator", "Tools", "Competition", "Team", "Docs", "Whole site"];
  const PAGE_BY_FILE = {
    "": "Planner", "index.html": "Planner", "ide.html": "IDE", "translator.html": "Translator", "tools.html": "Tools",
    "tm.html": "Competition", "team.html": "Team", "admin.html": "Team", "documentation.html": "Docs"
  };
  // Versions look like 20261225.k11, and k11 is newer than k6
  const versionNumber = (build) => { const m = /^(\d{8})\.k(\d+)$/.exec(build); return m ? m[1] * 1000 + Number(m[2]) : 0; };
  const REPLIES_FROM = versionNumber("20261225.k6"); // browsers on older versions didn't keep the id of what they sent
  const MAX_REPLY = 2000;
  const LAST_SENT = "lemlib_feedback_sent_at";
  const WAIT_MS = 60 * 1000;
  const BATCH = 50;

  const $ = (id) => document.getElementById(id);
  const db = () => firebase.firestore();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // --------------------------------------------------------------------------
  // Sending
  // --------------------------------------------------------------------------
  function pageTheyCameFrom() {
    try {
      const from = new URL(document.referrer);
      if (from.origin !== window.location.origin) return "";
      return PAGE_BY_FILE[from.pathname.split("/").pop()] || "";
    } catch (_) {
      return "";
    }
  }

  function readForm() {
    return {
      type: document.querySelector('input[name="feedbackType"]:checked').value,
      page: $("selFeedbackPage").value,
      message: $("txtFeedbackMessage").value.trim(),
      email: $("txtFeedbackEmail").value.trim(),
      build: String(window.APP_BUILD || "").slice(0, 40),
      browser: navigator.userAgent.slice(0, 400)
    };
  }

  function showStatus(kind, text, link) {
    const box = $("feedbackStatus");
    box.className = "feedback-status " + kind;
    box.textContent = text;
    if (link) box.append(" ", link);
    box.hidden = !text;
  }

  // When Firebase can't be reached, the message can still go out as an ordinary email
  function emailInstead(item) {
    const message = item.message.length > 1500
      ? item.message.slice(0, 1500) + "\n\n(Cut short here. Paste the rest from the form.)"
      : item.message;
    const a = el("a", "", "Send it by email instead");
    a.href = `mailto:${OWNER_EMAIL}?subject=${encodeURIComponent(`${item.type}: ${item.page}`)}` +
      `&body=${encodeURIComponent(`${message}\n\nVersion: ${item.build}`)}`;
    return a;
  }

  function lastSent() {
    try { return Number(localStorage.getItem(LAST_SENT)) || 0; } catch (_) { return 0; }
  }

  async function save(item) {
    if (typeof firebase === "undefined" || !firebase.firestore) throw new Error("Firebase didn't load");
    await window.getIdToken(); // waits until Firebase knows this visitor, who may be anonymous
    const user = firebase.auth().currentUser;
    if (!user) throw new Error("No Firebase user");

    const now = firebase.firestore.FieldValue.serverTimestamp();
    const ref = db().collection("feedback").doc();
    // A transaction fails when there's no connection. A plain write would wait and send itself later.
    let sent;
    await db().runTransaction(async (tx) => {
      sent = window.FeedbackReplies.remember(tx, user, ref.id);
      tx.set(ref, { ...item, status: "new", createdAt: now });
      tx.set(db().collection("feedback_limits").doc(user.uid), { feedbackId: ref.id, lastAt: now });
    });
    sent();
  }

  async function send(event) {
    event.preventDefault();
    const item = readForm();
    const emailBox = $("txtFeedbackEmail");
    if (!item.message) {
      showStatus("error", "Write a message first.");
      $("txtFeedbackMessage").focus();
      return;
    }
    if (item.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(item.email)) {
      showStatus("error", "That email address doesn't look right. Fix it, or leave it empty.");
      emailBox.focus();
      return;
    }
    const wait = Math.ceil((lastSent() + WAIT_MS - Date.now()) / 1000);
    if (wait > 0 && wait <= 60) {
      showStatus("error", `You just sent one. You can send another in ${wait} second${wait === 1 ? "" : "s"}.`);
      return;
    }

    const btn = $("btnSendFeedback");
    btn.disabled = true;
    btn.textContent = "Sending…";
    showStatus("", "");
    const slow = setTimeout(() => showStatus("", "This is taking longer than usual. Keep the page open."), 8000);
    try {
      await save(item);
      try { localStorage.setItem(LAST_SENT, String(Date.now())); } catch (_) {}
      $("txtFeedbackMessage").value = "";
      updateCount();
      showStatus("ok", "Sent. Thanks! If you get a reply, a notice will show when you use this site " +
        (window.currentGoogleUser() ? "signed in to this account." : "in this browser."));
      loadSent();
      if (isOwner) loadInbox();
    } catch (err) {
      console.warn("Feedback wasn't sent:", err);
      showStatus("error", "This wasn't sent. Your message is still here, so you can try again.", emailInstead(item));
    } finally {
      clearTimeout(slow);
      btn.disabled = false;
      btn.textContent = "Send feedback";
    }
  }

  function updateCount() {
    const box = $("txtFeedbackMessage");
    const left = box.maxLength - box.value.length;
    $("lblFeedbackCount").textContent = left <= 500 ? `${left} characters left` : "";
  }

  // --------------------------------------------------------------------------
  // Messages this person sent
  // --------------------------------------------------------------------------
  let sentLoads = 0;
  async function loadSent() {
    const load = ++sentLoads;
    const mine = await window.FeedbackReplies.load();
    if (load !== sentLoads) return;
    const section = $("sentFeedback");
    $("sentList").replaceChildren(...mine.map(sentCard));
    section.hidden = !mine.length;
    if (mine.some((item) => item.unread)) $("feedbackForm").before(section);
    mine.forEach((item) => window.FeedbackReplies.markSeen(item.id));
  }

  function sentCard(item) {
    const node = el("article", "feedback-item");
    const remove = el("button", "toolbar-btn", "Remove from this list");
    remove.type = "button";
    remove.onclick = () => {
      if (!confirm("Remove this from the list? You won't see replies to it. The developer still has your message.")) return;
      window.FeedbackReplies.forget(item.id);
      node.remove();
      $("sentFeedback").hidden = !$("sentList").children.length;
    };
    const actions = el("div", "feedback-item-actions");
    actions.append(remove);
    node.append(itemHead(item), el("p", "feedback-item-message", String(item.message)),
      item.reply ? replyBlock(item, "Reply from the developer") : el("div", "feedback-item-details", "No reply yet"), actions);
    return node;
  }

  const timeText = (at) => at?.toDate ? at.toDate().toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";

  function itemHead(item) {
    const head = el("div", "feedback-item-head");
    head.append(el("strong", "", String(item.type)), el("span", "", String(item.page)), el("time", "", timeText(item.createdAt)));
    return head;
  }

  function replyBlock(item, title) {
    const box = el("div", "feedback-reply");
    const head = el("div", "feedback-item-head");
    head.append(el("strong", "", title), el("time", "", timeText(item.repliedAt)));
    box.append(head, el("p", "feedback-item-message", String(item.reply)));
    return box;
  }

  // --------------------------------------------------------------------------
  // Inbox
  // --------------------------------------------------------------------------
  let isOwner = false;
  let items = [];
  let lastDoc = null;
  let filter = "new";
  let loads = 0;
  const drafts = new Map(); // replies being written, by message id

  async function loadInbox(more = false) {
    const load = ++loads;
    const note = $("inboxNote");
    if (!more) note.textContent = "Loading…";
    $("btnInboxMore").hidden = true;
    try {
      let query = db().collection("feedback").orderBy("createdAt", "desc").limit(BATCH);
      if (more && lastDoc) query = query.startAfter(lastDoc);
      const snap = await query.get();
      if (load !== loads) return;
      const loaded = snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
      items = more ? items.concat(loaded) : loaded;
      lastDoc = snap.docs[snap.docs.length - 1] || lastDoc;
      $("btnInboxMore").hidden = snap.docs.length < BATCH;
      renderInbox();
    } catch (err) {
      if (load !== loads) return;
      console.warn("Couldn't load feedback:", err);
      note.textContent = err.code === "permission-denied"
        ? "Firebase refused to open the inbox. Check that the latest firestore.rules are published in Firebase Console."
        : "Couldn't load feedback. Check your connection, then press Refresh.";
    }
  }

  function renderInbox() {
    const shown = items.filter((item) => filter === "all" || (item.status === "done" ? "done" : "new") === filter);
    $("inboxList").replaceChildren(...shown.map(card));
    const older = $("btnInboxMore").hidden ? "" : " in the messages loaded so far";
    $("inboxNote").textContent = shown.length ? "" : {
      new: `Nothing new${older}.`, done: `Nothing marked as done${older}.`, all: "No feedback yet."
    }[filter];
    document.querySelectorAll("[data-inbox-filter]").forEach((btn) => {
      const on = btn.dataset.inboxFilter === filter;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  function card(item) {
    const node = el("article", "feedback-item");
    const details = el("div", "feedback-item-details", `Version ${item.build || "unknown"} · ${item.browser || "unknown browser"}`);

    const actions = el("div", "feedback-item-actions");
    const canReply = versionNumber(item.build) >= REPLIES_FROM;
    if (canReply) {
      const write = el("button", "toolbar-btn", item.reply ? "Edit reply" : "Reply");
      write.type = "button";
      write.onclick = () => {
        if (!drafts.has(item.id)) drafts.set(item.id, item.reply || "");
        renderInbox();
        document.getElementById("reply-" + item.id)?.focus();
      };
      actions.append(write);
    }
    if (item.email) {
      const reply = el("a", "toolbar-btn", "Email " + item.email);
      reply.href = `mailto:${encodeURIComponent(item.email).replace("%40", "@")}` +
        `?subject=${encodeURIComponent("Your VEX LemLib feedback")}` +
        `&body=${encodeURIComponent("\n\nYou wrote:\n> " + String(item.message).slice(0, 1000).replace(/\n/g, "\n> "))}`;
      actions.append(reply);
    }
    const isDone = item.status === "done";
    const mark = el("button", "toolbar-btn", isDone ? "Move back to New" : "Mark as done");
    mark.type = "button";
    mark.onclick = () => change(mark, "This wasn't changed.", async () => {
      const status = isDone ? "new" : "done";
      await db().collection("feedback").doc(item.id).update({ status });
      item.status = status;
    });
    const remove = el("button", "toolbar-btn feedback-delete", "Delete");
    remove.type = "button";
    remove.onclick = () => {
      if (!confirm("Delete this feedback? You can't get it back.")) return;
      change(remove, "This wasn't deleted.", async () => {
        await db().collection("feedback").doc(item.id).delete();
        items = items.filter((other) => other !== item);
      });
    };
    actions.append(mark, remove);

    node.append(itemHead(item), el("p", "feedback-item-message", String(item.message)), details);
    if (!canReply) {
      details.append(el("div", "", "Sent before replies were added, so you can't reply to it here."));
    }
    if (drafts.has(item.id)) node.append(replyEditor(item));
    else {
      if (item.reply) node.append(replyBlock(item, "Your reply"));
      node.append(actions);
    }
    return node;
  }

  function replyEditor(item) {
    const box = el("form", "feedback-reply-editor");
    const label = el("label", "", "Your reply");
    const text = el("textarea", "form-input");
    text.id = label.htmlFor = "reply-" + item.id;
    text.rows = 4;
    text.maxLength = MAX_REPLY;
    text.value = drafts.get(item.id);
    text.oninput = () => drafts.set(item.id, text.value);
    const send = el("button", "btn-team-primary", "Send reply");
    const cancel = el("button", "btn-team-secondary", "Cancel");
    cancel.type = "button";
    cancel.onclick = () => { drafts.delete(item.id); renderInbox(); };
    box.onsubmit = async (event) => {
      event.preventDefault();
      const reply = text.value.trim();
      if (!reply) return text.focus();
      const sent = await change(send, "Your reply wasn't sent.", async () => {
        await db().collection("feedback").doc(item.id).update({
          reply, status: "done", repliedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        Object.assign(item, { reply, status: "done", repliedAt: firebase.firestore.Timestamp.now() });
        drafts.delete(item.id);
      });
      if (sent && filter === "new") $("inboxNote").textContent = "Reply sent. The message is now under Done.";
    };
    const actions = el("div", "feedback-item-actions");
    actions.append(send, cancel);
    box.append(label, text, el("div", "feedback-under", "They'll see it the next time they use the site, in the same browser or signed in to the same account."), actions);
    return box;
  }

  async function change(btn, failure, action) {
    btn.disabled = true;
    try {
      await action();
      renderInbox();
      return true;
    } catch (err) {
      console.warn(failure, err);
      btn.disabled = false;
      alert(failure + (err.code === "permission-denied"
        ? " Firebase refused it. Check that the latest firestore.rules are published in Firebase Console."
        : " Check your connection and try again."));
      return false;
    }
  }

  // --------------------------------------------------------------------------
  // Page
  // --------------------------------------------------------------------------
  function showAccount(user) {
    const account = window.TeamStore.accountOf(user);
    isOwner = account?.email === OWNER_EMAIL;
    loads++; // ignore anything still loading for the previous account
    items = [];
    lastDoc = null;
    drafts.clear();
    $("inboxList").replaceChildren();
    $("feedbackInbox").hidden = !isOwner;
    $("authUser").textContent = account ? account.displayName : "";
    $("authUser").title = account ? account.email : "";
    $("authUser").hidden = !account;
    $("btnGoogleSignIn").hidden = Boolean(account);
    $("btnSignOut").hidden = !account;
    $("lblSentHelp").textContent = account
      ? "Sent from your account, or from this browser while signed out. Replies show up here."
      : "Sent from this browser. Replies show up here.";
    $("lblEmailHelp").textContent = account
      ? "Replies show up on this site wherever you're signed in. Leave your email in case you don't come back."
      : "Replies show up on this site, in this browser. Sign in first to see them on your other devices too.";
    if (user) loadSent(); // without a user, an anonymous one is on its way
    else {
      sentLoads++;
      $("sentFeedback").hidden = true;
      $("sentList").replaceChildren();
    }
    if (isOwner) loadInbox();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const select = $("selFeedbackPage");
    select.append(...PAGES.map((name) => new Option(name, name)));
    select.value = pageTheyCameFrom() || "Whole site";

    $("feedbackForm").addEventListener("submit", send);
    $("txtFeedbackMessage").addEventListener("input", updateCount);
    $("btnGoogleSignIn").addEventListener("click", () => window.googleSignIn().catch((err) => alert(err.message)));
    $("btnSignOut").addEventListener("click", () => firebase.auth().signOut().catch((err) => alert(err.message)));
    $("btnInboxRefresh").addEventListener("click", () => loadInbox());
    $("btnInboxMore").addEventListener("click", () => loadInbox(true));
    document.querySelectorAll("[data-inbox-filter]").forEach((btn) => btn.addEventListener("click", () => {
      filter = btn.dataset.inboxFilter;
      renderInbox();
    }));
    updateCount();
    if (typeof firebase !== "undefined" && firebase.auth) firebase.auth().onAuthStateChanged(showAccount);
  });
})();
