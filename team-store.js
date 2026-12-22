// Who is in a team, and where it is stored. Shared by the Team and Team admin pages.
//
// The public site has no server, so teams live in Firestore and firestore.rules enforces every
// restriction; the functions here write in the shape those rules expect. When server.js is
// running it stores teams instead and enforces the same restrictions.
(function (global) {
  "use strict";

  const DAY = 24 * 60 * 60 * 1000;
  const CODE_LIFETIME = 7 * DAY;
  const INVITE_LIFETIME = 14 * DAY;
  // No 0/O or 1/I, so a code survives being read out loud
  const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  // Everything any member may change. Membership has its own functions below.
  const CONTENT_FIELDS = [
    "pathPayload", "project", "projectFiles", "comments", "strategies", "suggestions",
    "versionHistory", "githubRepo", "syncLock"
  ];
  // Firestore refuses documents over 1 MiB
  const MAX_CONTENT_BYTES = 900 * 1024;

  const ROLE_COLORS = { Programmer: "#38bdf8", Driver: "#10b981", Coach: "#f59e0b", Strategist: "#a855f7" };
  const JOIN_ROLES = ["Programmer", "Builder", "Driver", "Strategist", "Scout", "Coach", "Member"];

  function norm(email) {
    return String(email || "").trim().toLowerCase();
  }

  function db() {
    try {
      return typeof firebase !== "undefined" && firebase.firestore ? firebase.firestore() : null;
    } catch (_) {
      return null;
    }
  }

  function requireDb() {
    const d = db();
    if (!d) throw new Error("Couldn't reach the team database. Check your connection and reload the page.");
    return d;
  }

  // Firestore rejects undefined values
  function plain(value) {
    return value === undefined ? null : JSON.parse(JSON.stringify(value));
  }

  function newJoinCode() {
    const bytes = global.crypto.getRandomValues(new Uint8Array(10));
    const chars = Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join("");
    return chars.slice(0, 5) + "-" + chars.slice(5);
  }

  function cleanJoinCode(text) {
    const chars = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return chars.length === 10 ? chars.slice(0, 5) + "-" + chars.slice(5) : "";
  }

  // Only a signed-in account with a confirmed email counts; anonymous visitors don't.
  function accountOf(user) {
    if (!user || user.isAnonymous || !user.email || user.emailVerified === false) return null;
    const email = norm(user.email);
    return { uid: user.uid, email, displayName: user.displayName || email.split("@")[0], photoURL: user.photoURL || "" };
  }

  function newMember(user, role, owner) {
    const memberRole = JOIN_ROLES.includes(role) ? role : "Member";
    const photo = String(user.photoURL || "");
    return {
      email: norm(user.email),
      displayName: String(user.displayName || norm(user.email).split("@")[0]).slice(0, 100),
      role: memberRole,
      color: ROLE_COLORS[memberRole] || "#38bdf8",
      joinedAt: Date.now(),
      photoURL: /^https:\/\/[^"'<> ]*$/.test(photo) ? photo : "",
      isOwner: Boolean(owner),
      isAdmin: Boolean(owner)
    };
  }

  function isAdminEntry(team, m) {
    return Boolean(m.isAdmin || m.isOwner || m.role === "Admin" || norm(m.email) === norm(team.ownerEmail));
  }

  function access(team, members) {
    return {
      members: plain(members),
      memberEmails: members.map(m => norm(m.email)),
      adminEmails: members.filter(m => isAdminEntry(team, m)).map(m => norm(m.email))
    };
  }

  function contentOf(team) {
    const out = {};
    for (const key of CONTENT_FIELDS) {
      if (team[key] !== undefined) out[key] = plain(team[key]);
    }
    // Drop the oldest saved snapshots first when a long history gets too big to store
    if (Array.isArray(out.versionHistory)) {
      let size = new Blob([JSON.stringify(out)]).size;
      for (let i = out.versionHistory.length - 1; i > 0 && size > MAX_CONTENT_BYTES; i--) {
        size -= new Blob([JSON.stringify(out.versionHistory[i])]).size;
        out.versionHistory.length = i;
      }
    }
    return out;
  }

  const teamRef = (d, id) => d.collection("teams").doc(id);
  const codeRef = (d, code) => d.collection("team_join_codes").doc(code);
  const inviteRef = (d, teamId, email) => d.collection("team_invites").doc(teamId + "__" + norm(email));

  function newest(docs) {
    return docs.slice().sort((a, b) => (b.data().updatedAt || 0) - (a.data().updatedAt || 0))[0];
  }

  // The team this account belongs to, or { legacy } when it owns one saved before sign-in was required.
  async function find(email) {
    const d = requireDb();
    const mine = await d.collection("teams").where("memberEmails", "array-contains", norm(email)).get();
    if (!mine.empty) return { team: newest(mine.docs).data() };

    const owned = await d.collection("teams").where("ownerEmail", "==", norm(email)).get();
    const old = owned.docs.filter(doc => !doc.data().memberEmails && doc.data().teamId);
    if (!old.length) return { team: null };
    const doc = newest(old);
    // Old versions saved extra copies of the team under its code and number
    const copies = old.filter(o => o.data().teamId === doc.data().teamId && o.id !== doc.data().teamId);
    return { team: null, legacy: { team: doc.data(), copies: copies.map(c => c.id) } };
  }

  async function create(team, user, role) {
    const d = requireDb();
    const now = Date.now();
    const joinCode = newJoinCode();
    const member = newMember(user, role, true);
    const record = {
      ...contentOf(team),
      teamId: "team_" + now.toString(36) + "_" + newJoinCode().replace("-", "").toLowerCase(),
      teamName: String(team.teamName || "VEX team").slice(0, 200),
      vexTeamNumber: team.vexTeamNumber || "",
      ownerEmail: member.email,
      createdAt: now,
      updatedAt: now,
      joinCode,
      joinCodeExpiresAt: now + CODE_LIFETIME,
      invites: [],
      members: [member],
      memberEmails: [member.email],
      adminEmails: [member.email]
    };
    const batch = d.batch();
    batch.set(teamRef(d, record.teamId), record);
    batch.set(codeRef(d, joinCode), { teamId: record.teamId, teamName: record.teamName, createdAt: now });
    await batch.commit();
    return record;
  }

  // Converts a team saved by an older version, keeping only the people the owner chose.
  async function convert(legacy, email, keepTeammates) {
    const d = requireDb();
    const old = legacy.team;
    const owner = norm(email);
    const now = Date.now();
    const seen = new Set();
    const members = (old.members || []).filter(m => {
      const e = norm(m.email);
      if (!e || seen.has(e) || (e !== owner && !keepTeammates)) return false;
      seen.add(e);
      return true;
    }).map(m => ({ ...m, email: norm(m.email), isOwner: norm(m.email) === owner, isAdmin: norm(m.email) === owner }));
    if (!seen.has(owner)) members.unshift(newMember({ email: owner }, "Programmer", true));

    const joinCode = newJoinCode();
    const team = {
      ...contentOf(old),
      teamId: old.teamId,
      teamName: String(old.teamName || "VEX team").slice(0, 200),
      vexTeamNumber: old.vexTeamNumber || "",
      ownerEmail: owner,
      createdAt: old.createdAt || now,
      updatedAt: now,
      joinCode,
      joinCodeExpiresAt: now + CODE_LIFETIME,
      invites: [],
      ...access({ ownerEmail: owner }, members)
    };
    const batch = d.batch();
    batch.set(teamRef(d, team.teamId), team);
    batch.set(codeRef(d, joinCode), { teamId: team.teamId, teamName: team.teamName, createdAt: now });
    legacy.copies.forEach(id => batch.delete(teamRef(d, id)));
    await batch.commit();
    return team;
  }

  async function addMyself(d, teamId, user, role, extra, alsoDelete) {
    const union = firebase.firestore.FieldValue.arrayUnion;
    const batch = d.batch();
    batch.update(teamRef(d, teamId), {
      memberEmails: union(norm(user.email)),
      members: union(newMember(user, role, false)),
      updatedAt: Date.now(),
      ...extra
    });
    if (alsoDelete) batch.delete(alsoDelete);
    await batch.commit();
    return (await teamRef(d, teamId).get()).data();
  }

  async function join(codeText, user, role) {
    const code = cleanJoinCode(codeText);
    if (!code) throw new Error("A join code has 10 letters and numbers, like ABCDE-FGH23.");
    const d = requireDb();
    const entry = await codeRef(d, code).get();
    const wrong = "That join code isn't valid. It may have expired or been replaced, so ask a teammate for the current one.";
    if (!entry.exists) throw new Error(wrong);
    try {
      return await addMyself(d, entry.data().teamId, user, role, { joinProof: norm(user.email) + " " + code });
    } catch (err) {
      throw new Error(err.code === "permission-denied" ? wrong : err.message);
    }
  }

  async function acceptInvite(invite, user, role) {
    const d = requireDb();
    try {
      return await addMyself(d, invite.teamId, user, role, {}, inviteRef(d, invite.teamId, user.email));
    } catch (err) {
      throw new Error(err.code === "permission-denied"
        ? "This invitation has expired or was withdrawn. Ask the team for a new one."
        : err.message);
    }
  }

  function declineInvite(invite, email) {
    return inviteRef(requireDb(), invite.teamId, email).delete();
  }

  function watchInvites(email, onInvite) {
    const d = db();
    if (!d) return () => {};
    return d.collection("team_invites").where("targetEmail", "==", norm(email)).onSnapshot(snap => {
      const open = snap.docs.map(doc => doc.data()).filter(i => i.expiresAt > Date.now());
      if (open.length) onInvite(open[0]);
    }, err => console.warn("[TeamStore] Couldn't check for invitations:", err));
  }

  async function saveContent(team) {
    await teamRef(requireDb(), team.teamId).update({ ...contentOf(team), updatedAt: team.updatedAt || Date.now() });
  }

  function saveSyncLock(teamId, syncLock) {
    return teamRef(requireDb(), teamId).update({ syncLock: plain(syncLock) });
  }

  function historyEntry(by, actionSummary, editType) {
    const now = Date.now();
    const when = new Date(now);
    const role = by.role || "Admin";
    return {
      id: "v_" + now + "_" + Math.random().toString(36).slice(2, 6),
      timestamp: now,
      dateStr: when.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) + " · " + when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      authorEmail: norm(by.email),
      authorName: by.displayName || norm(by.email).split("@")[0],
      authorRole: role,
      authorColor: ROLE_COLORS[role] || "#38bdf8",
      actionSummary,
      editType,
      snapshot: null
    };
  }

  function withHistory(stored, entry) {
    return contentOf({ ...stored, versionHistory: [entry, ...(stored.versionHistory || [])].slice(0, 500) }).versionHistory;
  }

  // Runs a membership change against the stored team, so a page with an old copy can't undo someone else's join.
  async function changeTeam(teamId, build) {
    const d = requireDb();
    return d.runTransaction(async tx => {
      const ref = teamRef(d, teamId);
      const doc = await tx.get(ref);
      if (!doc.exists) throw new Error("This team no longer exists.");
      const stored = doc.data();
      const patch = { ...build(stored, tx, d), updatedAt: Date.now() };
      tx.update(ref, patch);
      return { ...stored, ...patch };
    });
  }

  function replaceCode(stored, tx, d) {
    const joinCode = newJoinCode();
    if (stored.joinCode) tx.delete(codeRef(d, stored.joinCode));
    tx.set(codeRef(d, joinCode), { teamId: stored.teamId, teamName: stored.teamName, createdAt: Date.now() });
    return { joinCode, joinCodeExpiresAt: Date.now() + CODE_LIFETIME };
  }

  function renewCode(teamId) {
    return changeTeam(teamId, replaceCode);
  }

  // Saves roles and permissions edited on the page. Who is in the team is not changed here.
  function saveRoles(teamId, editedMembers, by) {
    const edits = new Map(editedMembers.map(m => [norm(m.email), m]));
    return changeTeam(teamId, stored => {
      const members = stored.members.map(m => {
        const e = edits.get(norm(m.email));
        if (!e) return m;
        const owner = norm(m.email) === norm(stored.ownerEmail);
        const next = { ...m, role: e.role || m.role, color: e.color || m.color, isAdmin: owner || Boolean(e.isAdmin) };
        if (e.canEditCode !== undefined) next.canEditCode = e.canEditCode;
        return next;
      });
      return {
        ...access(stored, members),
        versionHistory: withHistory(stored, historyEntry(by, "Updated member roles and permissions", "permissions_update"))
      };
    });
  }

  function removeMember(teamId, email, by) {
    return changeTeam(teamId, (stored, tx, d) => {
      const target = norm(email);
      if (target === norm(stored.ownerEmail)) throw new Error("The team owner can't be removed.");
      tx.delete(inviteRef(d, teamId, target));
      const gone = stored.members.find(m => norm(m.email) === target);
      return {
        versionHistory: withHistory(stored, historyEntry(by, `Removed ${gone?.displayName || target} from the team`, "member_kick")),
        ...access(stored, stored.members.filter(m => norm(m.email) !== target)),
        ...replaceCode(stored, tx, d)
      };
    });
  }

  // The owner hands the team to an admin, or the longest-standing member. The last person out deletes it.
  async function leave(teamId, email) {
    const d = requireDb();
    const my = norm(email);
    await d.runTransaction(async tx => {
      const ref = teamRef(d, teamId);
      const doc = await tx.get(ref);
      if (!doc.exists) return;
      const stored = doc.data();
      const rest = stored.members.filter(m => norm(m.email) !== my);
      if (!rest.length) {
        if (stored.joinCode) tx.delete(codeRef(d, stored.joinCode));
        tx.delete(ref);
        return;
      }
      const patch = { updatedAt: Date.now() };
      if (norm(stored.ownerEmail) === my) {
        const heir = rest.find(m => m.isAdmin) || rest[0];
        patch.ownerEmail = norm(heir.email);
        Object.assign(patch, access(patch, rest.map(m => m === heir ? { ...m, isOwner: true, isAdmin: true } : m)));
      } else {
        patch.members = rest;
        patch.memberEmails = stored.memberEmails.filter(e => e !== my);
        patch.adminEmails = stored.adminEmails.filter(e => e !== my);
      }
      tx.update(ref, patch);
    });
  }

  async function invite(team, email, from) {
    const now = Date.now();
    const record = {
      teamId: team.teamId,
      teamName: team.teamName,
      targetEmail: norm(email),
      invitedBy: String(from.displayName || norm(from.email).split("@")[0]).slice(0, 100),
      invitedByEmail: norm(from.email),
      createdAt: now,
      expiresAt: now + INVITE_LIFETIME
    };
    await inviteRef(requireDb(), team.teamId, email).set(record);
    // The team keeps its own list, so admins can see who hasn't answered
    const saved = await changeTeam(team.teamId, stored => ({
      invites: [record, ...(stored.invites || []).filter(i => norm(i.targetEmail) !== record.targetEmail)].slice(0, 50)
    }));
    return saved.invites;
  }

  async function revokeInvite(teamId, email) {
    await inviteRef(requireDb(), teamId, email).delete();
    const saved = await changeTeam(teamId, stored => ({
      invites: (stored.invites || []).filter(i => norm(i.targetEmail) !== norm(email))
    }));
    return saved.invites;
  }

  // Invitations nobody has answered: not expired and not already a member
  function openInvites(team) {
    const members = new Set((team?.members || []).map(m => norm(m.email)));
    return (team?.invites || []).filter(i =>
      (i.status || "pending") === "pending" && i.expiresAt > Date.now() && !members.has(norm(i.targetEmail)));
  }

  function watch(teamId, onTeam, onLost) {
    const d = db();
    if (!d) return () => {};
    return teamRef(d, teamId).onSnapshot(doc => {
      if (doc.exists) onTeam(doc.data());
      else onLost();
    }, err => {
      // Losing membership ends the listener with this error
      if (err.code === "permission-denied") onLost();
      else console.warn("[TeamStore] Live updates stopped:", err);
    });
  }

  function watchPresence(teamId, onPeople) {
    const d = db();
    if (!d) return () => {};
    return teamRef(d, teamId).collection("presence").onSnapshot(snap => {
      const now = Date.now();
      onPeople(snap.docs.map(doc => doc.data()).filter(p => now - (p.lastSeen || 0) < 25000));
    }, err => console.warn("[TeamStore] Presence updates stopped:", err));
  }

  function savePresence(teamId, uid, presence) {
    return teamRef(requireDb(), teamId).collection("presence").doc(uid).set(plain(presence));
  }

  const onFirestore = {
    find, create, join, acceptInvite, declineInvite, watchInvites, renewCode, saveRoles, removeMember, leave,
    invite, revokeInvite
  };

  // --------------------------------------------------------------------------
  // server.js
  // --------------------------------------------------------------------------
  const location = global.location || { hostname: "", protocol: "file:", pathname: "" };
  let useServer = !location.hostname.includes("github.io") && location.protocol !== "file:";

  function serverUrl(path) {
    if (!useServer) return null;
    return (location.pathname.includes("/vex-path-planner/") ? "/vex-path-planner" : "") + path;
  }

  async function request(path, body) {
    const res = await global.apiFetch(serverUrl(path), body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const isJson = (res.headers.get("content-type") || "").includes("application/json");
    const data = isJson ? await res.json() : {};
    if (!res.ok || !isJson) {
      throw Object.assign(new Error(data.error || `The server answered with an error (${res.status}).`), { status: res.status, noApi: !isJson });
    }
    return data;
  }

  const post = (path, body) => request("/api/team/" + path, body);

  const onServer = {
    async find(email) {
      try {
        const data = await request("/api/team/my-team");
        return { team: data.hasTeam ? data.team : null };
      } catch (err) {
        if (!err.noApi && err.status) throw err;
        // These pages are being served without server.js, so use Firestore from here on
        useServer = false;
        return find(email);
      }
    },
    create: async (team, user, role) => (await post("create", {
      displayName: user.displayName, photoURL: user.photoURL, teamName: team.teamName, vexTeamNumber: team.vexTeamNumber,
      role, pathsData: team.pathPayload, projectData: team.project
    })).team,
    join: async (joinCode, user, role) => (await post("join", {
      joinCode, role, displayName: user.displayName, photoURL: user.photoURL
    })).team,
    acceptInvite: async (invite, user, role) => (await post("invite/accept", {
      teamId: invite.teamId, role, displayName: user.displayName
    })).team,
    declineInvite: invite => post("invite/decline", { teamId: invite.teamId }),
    watchInvites(email, onInvite) {
      request("/api/team/invite/pending").then(data => {
        if (data.pending.length) onInvite(data.pending[0]);
      }).catch(err => console.warn("[TeamStore] Couldn't check for invitations:", err));
      return () => {};
    },
    renewCode: async teamId => (await post("renew-code", { teamId })).team,
    saveRoles: async (teamId, members) => (await post("settings", { teamId, members })).team,
    removeMember: async (teamId, targetEmail) => (await post("kick-member", { teamId, targetEmail })).team,
    leave: teamId => post("leave", { teamId }),
    invite: async (team, targetEmail) => (await post("invite/create", { teamId: team.teamId, targetEmail })).invites,
    revokeInvite: async (teamId, targetEmail) => (await post("invite/revoke", { teamId, targetEmail })).invites
  };

  const either = Object.fromEntries(Object.keys(onFirestore).map(name =>
    [name, (...args) => (useServer ? onServer : onFirestore)[name](...args)]));

  // Fields a membership change replaces on a team that is already open
  function membershipOf(team) {
    const out = {};
    for (const key of ["members", "memberEmails", "adminEmails", "ownerEmail", "joinCode", "joinCodeExpiresAt", "invites", "versionHistory", "updatedAt"]) {
      if (team[key] !== undefined) out[key] = team[key];
    }
    return out;
  }

  function isOwner(team, email) {
    return Boolean(team && email) && norm(team.ownerEmail) === norm(email);
  }

  function isAdmin(team, email) {
    if (isOwner(team, email)) return true;
    const m = (team?.members || []).find(x => norm(x.email) === norm(email));
    return Boolean(m && isAdminEntry(team, m));
  }

  function signIn() {
    if (typeof firebase === "undefined" || !firebase.auth) {
      return Promise.reject(new Error("Google sign-in didn't load. Check your connection and reload the page."));
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return firebase.auth().signInWithPopup(provider).catch(err => {
      if (/popup-closed|cancelled-popup/.test(err.code)) return null;
      throw new Error(err.code === "auth/popup-blocked"
        ? "Your browser blocked the sign-in window. Allow pop-ups for this site and try again."
        : "Google sign-in failed. " + (err.message || ""));
    });
  }

  global.TeamStore = {
    ...either,
    norm, accountOf, signIn, isOwner, isAdmin, openInvites, membershipOf, serverUrl,
    usesServer: () => useServer,
    // Firestore only
    convert, saveContent, saveSyncLock, watch, watchPresence, savePresence
  };
})(window);
