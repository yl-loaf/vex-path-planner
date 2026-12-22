// ============================================================================
// VEX V5 LemLib Suite - Standalone Admin & Member Permissions Dashboard (admin.js)
// ============================================================================
(function() {
  "use strict";

  let currentUser = null;
  let currentTeam = null;
  let stopWatch = null;
  const Store = window.TeamStore;

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // Colours come from shared team data, so only accept real colours
  function safeColor(value) {
    return /^(#[0-9a-f]{3,8}|var\(--[a-z0-9-]+\))$/i.test(String(value)) ? value : "var(--accent-text)";
  }

  function getRoleColor(role) {
    switch ((role || "").toLowerCase()) {
      case "programmer": return "#38bdf8";
      case "builder": return "#f59e0b";
      case "driver": return "#ef4444";
      case "strategist": return "#a855f7";
      case "coach": return "#10b981";
      case "admin": return "#f59e0b";
      default: return "#94a3b8";
    }
  }

  function showToast(msg, kind = "") {
    const toast = document.getElementById("teamToast");
    const tMsg = document.getElementById("teamToastMsg");
    if (!toast) return;
    toast.classList.toggle("warning", kind === "warning");
    if (tMsg) tMsg.textContent = msg;
    toast.classList.add("show");
    setTimeout(() => { toast.classList.remove("show"); }, 3500);
  }

  function isCurrentUserOwner() {
    return Store.isOwner(currentTeam, currentUser?.email);
  }

  function isCurrentUserAdmin() {
    return Store.isAdmin(currentTeam, currentUser?.email);
  }

  function checkAdminAccess() {
    const gate = document.getElementById("adminAccessDeniedGate");
    const content = document.getElementById("adminMainContent");
    const msg = document.getElementById("adminAccessDeniedMsg");

    const btnSignIn = document.getElementById("btnGateSignIn");
    if (btnSignIn) btnSignIn.style.display = currentUser ? "none" : "";
    if (!currentUser || !currentUser.email) {
      if (content) content.style.display = "none";
      if (gate) gate.style.display = "block";
      if (msg) msg.textContent = "Sign in with the Google account you use for your team.";
      return false;
    }

    if (!currentTeam || !currentTeam.teamId) {
      if (content) content.style.display = "none";
      if (gate) gate.style.display = "block";
      if (msg) msg.textContent = loadError || "You aren't in a team yet. Create or join one on the Team page.";
      return false;
    }

    const isAdmin = isCurrentUserAdmin();
    if (!isAdmin) {
      if (content) content.style.display = "none";
      if (gate) gate.style.display = "block";
      if (msg) msg.textContent = `You're signed in as ${currentUser.email}. Only admins of "${currentTeam.teamName || "this team"}" can use this page.`;
      return false;
    }

    // Verified Admin or Owner
    if (gate) gate.style.display = "none";
    if (content) content.style.display = "flex";
    return true;
  }

  // --------------------------------------------------------------------------
  // ADMIN DASHBOARD RENDERING
  // --------------------------------------------------------------------------
  function renderAll() {
    const hasAccess = checkAdminAccess();
    if (!hasAccess) {
      return;
    }
    renderTeamBanner();
    renderMembersTable();
    renderPendingInvites();
  }

  function renderTeamBanner() {
    if (!currentTeam) {
      document.getElementById("lblBannerTeamName").textContent = "No Active Workspace Selected";
      document.getElementById("lblBannerJoinCode").textContent = "---";
      document.getElementById("lblBannerMemberCount").textContent = "0";
      return;
    }

    document.getElementById("lblAdminTeamName").textContent = currentTeam.teamName || "Team Admin";
    document.getElementById("lblBannerTeamName").textContent = currentTeam.teamName || "VEX Team Workspace";
    document.getElementById("lblBannerJoinCode").textContent =
      currentTeam.joinCodeExpiresAt > Date.now() ? currentTeam.joinCode : "Expired";
    document.getElementById("lblBannerMemberCount").textContent = String((currentTeam.members || []).length);

    const isOwner = isCurrentUserOwner();
    const isAdmin = isCurrentUserAdmin();

    const roleBadge = document.getElementById("badgeAdminRole");
    if (roleBadge) {
      if (isOwner) {
        roleBadge.textContent = "Owner";
        roleBadge.style.background = "var(--amber)";
      } else if (isAdmin) {
        roleBadge.textContent = "ADMINISTRATOR";
        roleBadge.style.background = "var(--amber)";
      } else {
        roleBadge.textContent = "MEMBER (READ-ONLY)";
        roleBadge.style.background = "var(--border-strong)";
        roleBadge.style.color = "var(--text-heading)";
      }
    }

    const accessNotice = document.getElementById("adminAccessNotice");
    if (accessNotice) {
      accessNotice.style.display = (!isAdmin) ? "block" : "none";
    }

    const btnSaveAll = document.getElementById("btnAdminSaveAll");
    if (btnSaveAll) {
      btnSaveAll.style.display = (isAdmin) ? "inline-block" : "none";
    }
  }

  function renderMembersTable() {
    const tbody = document.getElementById("adminMembersTableBody");
    if (!tbody || !currentTeam) return;

    const members = currentTeam.members || [];
    const searchVal = (document.getElementById("txtSearchMembers")?.value || "").toLowerCase().trim();
    const canManage = isCurrentUserAdmin();
    const myEmail = (currentUser?.email || "").toLowerCase().trim();

    // Filter members
    const filtered = members.filter(m => {
      if (!searchVal) return true;
      const name = (m.displayName || "").toLowerCase();
      const email = (m.email || "").toLowerCase();
      const role = (m.role || "").toLowerCase();
      return name.includes(searchVal) || email.includes(searchVal) || role.includes(searchVal);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center;padding:24px;color:var(--muted);font-size:0.85rem;">
            No teammates matched "${escapeHtml(searchVal)}".
          </td>
        </tr>
      `;
      return;
    }

    const ROLES = ["Programmer", "Builder", "Driver", "Strategist", "Scout", "Coach", "Member"];
    let html = "";

    filtered.forEach((m) => {
      const idx = members.indexOf(m);
      const email = m.email || "member@team";
      const isOwner = m.isOwner || (currentTeam.ownerEmail && currentTeam.ownerEmail.toLowerCase().trim() === email.toLowerCase().trim());
      const isAdmin = m.isAdmin || isOwner;
      const canEdit = m.canEditCode !== undefined ? m.canEditCode : (isAdmin || m.role === "Programmer");
      const isMe = (email.toLowerCase().trim() === myEmail);
      const roleColor = m.color || getRoleColor(m.role);

      let roleSelect = "";
      if (canManage && !isOwner) {
        roleSelect = `
          <select class="sel-member-role form-input" data-idx="${idx}" style="padding:4px 8px;font-size:0.76rem;width:auto;">
            ${ROLES.map(r => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${r}</option>`).join("")}
          </select>
        `;
      } else {
        roleSelect = `<span class="member-role-tag ${escapeHtml(m.role ? m.role.toLowerCase() : 'programmer')}" style="background:${safeColor(roleColor)}22;border:1px solid ${safeColor(roleColor)}66;color:${safeColor(roleColor)};padding:3px 8px;border-radius:var(--radius);font-weight:700;">${escapeHtml(m.role || 'Programmer')}</span>`;
      }

      let actionHtml = "";
      if (isOwner && isMe) {
        actionHtml = `
          <button type="button" class="btn-admin-self-leave" style="background:var(--red-soft);border:1px solid var(--red-line);color:var(--red-text);padding:4px 10px;border-radius:var(--radius);font-size:0.75rem;cursor:pointer;font-weight:700;" title="Leave workspace to join or create another team">
            Leave Team
          </button>
        `;
      } else if (isOwner) {
        actionHtml = `<span style="font-size:0.75rem;color:var(--amber-text);font-weight:700;">Owner</span>`;
      } else if (isMe) {
        actionHtml = `
          <button type="button" class="btn-admin-self-leave" style="background:var(--red-soft);border:1px solid var(--red-line);color:var(--red-text);padding:4px 10px;border-radius:var(--radius);font-size:0.75rem;cursor:pointer;font-weight:700;" title="Leave workspace to join or create another team">
            Leave Team
          </button>
        `;
      } else if (canManage) {
        actionHtml = `
          <button type="button" class="btn-kick-member" data-idx="${idx}" style="background:var(--red-soft);border:1px solid var(--red-line);color:var(--red-text);padding:4px 10px;border-radius:var(--radius);font-size:0.75rem;cursor:pointer;font-weight:700;">
            Remove
          </button>
        `;
      } else {
        actionHtml = `<span style="color:var(--muted);font-size:0.75rem;">—</span>`;
      }

      html += `
        <tr style="border-bottom:1px solid var(--border);">
          <td style="padding:12px 14px;color:var(--text-heading);">
            <div style="font-weight:700;display:flex;align-items:center;gap:6px;">
              <span>${escapeHtml(m.displayName || email.split("@")[0])}</span>
              ${isOwner ? '<span title="Team Owner">Owner</span>' : ''}
            </div>
            <div style="font-size:0.72rem;color:var(--muted);margin-top:2px;">${escapeHtml(email)}</div>
          </td>
          <td style="padding:12px 14px;">
            ${roleSelect}
          </td>
          <td style="padding:12px 14px;">
            <label style="${canManage && !isOwner ? 'cursor:pointer;' : 'cursor:not-allowed;'}display:inline-flex;align-items:center;gap:6px;">
              <input type="checkbox" class="chk-member-admin" data-idx="${idx}" ${isAdmin ? 'checked' : ''} ${!canManage || isOwner ? 'disabled' : ''} />
              <span style="font-size:0.75rem;font-weight:700;color:${isAdmin ? 'var(--amber-text)' : 'var(--muted)'};">${isAdmin ? 'Admin' : 'Member'}</span>
            </label>
          </td>
          <td style="padding:12px 14px;">
            <select class="sel-member-edit form-input" data-idx="${idx}" ${!canManage ? 'disabled' : ''} style="padding:4px 8px;font-size:0.76rem;width:auto;">
              <option value="true" ${canEdit ? 'selected' : ''}>Can Edit Code</option>
              <option value="false" ${!canEdit ? 'selected' : ''}>Suggestion Only</option>
            </select>
          </td>
          <td style="padding:12px 14px;text-align:center;">
            ${actionHtml}
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = html;

    // Attach listeners
    if (canManage) {
      tbody.querySelectorAll(".sel-member-role").forEach(sel => {
        sel.addEventListener("change", (e) => {
          const i = parseInt(e.target.getAttribute("data-idx"), 10);
          if (members[i]) {
            members[i].role = e.target.value;
            members[i].color = getRoleColor(e.target.value);
          }
        });
      });

      tbody.querySelectorAll(".chk-member-admin").forEach(chk => {
        chk.addEventListener("change", (e) => {
          const i = parseInt(e.target.getAttribute("data-idx"), 10);
          if (members[i]) {
            members[i].isAdmin = e.target.checked;
            if (e.target.checked && members[i].canEditCode === undefined) {
              members[i].canEditCode = true;
            }
          }
        });
      });

      tbody.querySelectorAll(".sel-member-edit").forEach(sel => {
        sel.addEventListener("change", (e) => {
          const i = parseInt(e.target.getAttribute("data-idx"), 10);
          if (members[i]) members[i].canEditCode = (e.target.value === "true");
        });
      });

      tbody.querySelectorAll(".btn-kick-member").forEach(btn => {
        btn.addEventListener("click", async () => {
          const target = members[parseInt(btn.getAttribute("data-idx"), 10)];
          if (!target) return;
          const name = target.displayName || target.email;
          if (!confirm(`Remove "${name}" from the team?\nThey lose access right away, and the join code changes.`)) return;
          try {
            applyMembership(await Store.removeMember(currentTeam.teamId, target.email, currentUser));
            showToast(`Removed ${name} from the team.`, "warning");
          } catch (err) {
            alert(`Couldn't remove ${name}. ${err.message}`);
          }
        });
      });

      tbody.querySelectorAll(".btn-admin-self-leave").forEach(btn => {
        btn.addEventListener("click", async () => {
          if (!confirm("Leave this team?\nYou'll need a join code or an invitation to come back.")) return;
          if (stopWatch) stopWatch();
          try {
            await Store.leave(currentTeam.teamId, currentUser.email);
          } catch (err) {
            alert(`You weren't removed from the team. ${err.message}`);
            return;
          }
          try { localStorage.removeItem("lemlib_active_team"); } catch (_) {}
          window.location.href = "team.html";
        });
      });
    }
  }

  function applyMembership(saved) {
    Object.assign(currentTeam, Store.membershipOf(saved));
    renderAll();
  }

  function renderPendingInvites() {
    const container = document.getElementById("pendingInvitesList");
    if (!container || !currentTeam) return;

    const invites = Store.openInvites(currentTeam);
    if (invites.length === 0) {
      container.innerHTML = '<div style="font-size:0.78rem;color:var(--muted);">No one is waiting to answer an invitation.</div>';
      return;
    }

    container.innerHTML = invites.map(inv => `
      <div style="border:1px solid var(--border);border-radius:var(--radius);padding:10px 14px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <div>
          <div style="font-weight:700;color:var(--text-heading);font-size:0.82rem;">${escapeHtml(inv.targetEmail)}</div>
          <div style="font-size:0.72rem;color:var(--muted);margin-top:2px;">Invited by ${escapeHtml(inv.invitedBy)} · expires ${new Date(inv.expiresAt).toLocaleDateString([], { month: "short", day: "numeric" })}</div>
        </div>
        <button type="button" class="btn-revoke-invite btn-team-secondary" data-email="${escapeHtml(inv.targetEmail)}" style="color:var(--red-text);border-color:var(--red-line);padding:3px 8px;font-size:0.72rem;">Withdraw</button>
      </div>`).join("");

    container.querySelectorAll(".btn-revoke-invite").forEach(btn => {
      btn.addEventListener("click", async () => {
        const email = btn.getAttribute("data-email");
        if (!confirm(`Withdraw the invitation for ${email}?`)) return;
        try {
          currentTeam.invites = await Store.revokeInvite(currentTeam.teamId, email);
          renderPendingInvites();
          showToast("Invitation withdrawn.");
        } catch (err) {
          alert(`Couldn't withdraw the invitation. ${err.message}`);
        }
      });
    });
  }

  async function sendInvite() {
    const input = document.getElementById("txtNewInviteEmail");
    const btn = document.getElementById("btnSendInvite");
    const email = Store.norm(input?.value);
    if (!/^[^@\s\/]+@[^@\s\/]+$/.test(email)) {
      alert("Enter your teammate's email address.");
      return;
    }
    if ((currentTeam.members || []).some(m => Store.norm(m.email) === email)) {
      alert(`${email} is already in this team.`);
      return;
    }
    btn.disabled = true;
    try {
      currentTeam.invites = await Store.invite(currentTeam, email, currentUser);
      input.value = "";
      renderPendingInvites();
      showToast(`Invited ${email}. They'll see it when they sign in on the Team page.`);
    } catch (err) {
      alert(`Couldn't send the invitation. ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  }

  async function saveRoles() {
    try {
      applyMembership(await Store.saveRoles(currentTeam.teamId, currentTeam.members, currentUser));
      showToast("Saved roles and permissions.");
    } catch (err) {
      alert(`Roles and permissions weren't saved. ${err.message}`);
    }
  }

  async function renewCode() {
    if (!confirm("Replace the join code?\nThe old one stops working. People already in the team stay in it.")) return;
    try {
      applyMembership(await Store.renewCode(currentTeam.teamId));
      showToast("The team has a new join code.");
    } catch (err) {
      alert(`Couldn't replace the join code. ${err.message}`);
    }
  }

  // --------------------------------------------------------------------------
  // SIGN-IN
  // --------------------------------------------------------------------------
  function initAuth() {
    const btnGoogleSignIn = document.getElementById("btnGoogleSignIn");
    const btnSignOut = document.getElementById("btnSignOut");
    const authUser = document.getElementById("authUser");

    const signIn = () => Store.signIn().catch((err) => alert(err.message));
    btnGoogleSignIn?.addEventListener("click", signIn);
    document.getElementById("btnGateSignIn")?.addEventListener("click", signIn);
    btnSignOut?.addEventListener("click", async () => {
      if (stopWatch) stopWatch();
      await firebase.auth().signOut().catch(() => {});
      window.location.reload();
    });

    const show = (user) => {
      currentUser = Store.accountOf(user);
      if (authUser) {
        authUser.textContent = currentUser ? currentUser.displayName : "";
        authUser.hidden = !currentUser;
      }
      if (btnGoogleSignIn) btnGoogleSignIn.hidden = Boolean(currentUser);
      if (btnSignOut) btnSignOut.hidden = !currentUser;
      loadTeam();
    };
    if (typeof firebase !== "undefined" && firebase.auth) firebase.auth().onAuthStateChanged(show);
    else show(null);
  }

  let loadError = "";
  async function loadTeam() {
    const account = currentUser;
    if (stopWatch) stopWatch();
    stopWatch = null;
    currentTeam = null;
    loadError = "";
    if (account) {
      try {
        const found = await Store.find(account.email);
        if (currentUser !== account) return;
        currentTeam = found.team;
        if (found.legacy) loadError = `Your team "${found.legacy.team.teamName}" needs an update first. Open the Team page to do that.`;
      } catch (err) {
        if (currentUser !== account) return;
        loadError = `Couldn't load your team. ${err.message}`;
      }
    }
    if (currentTeam && !Store.usesServer()) {
      stopWatch = Store.watch(currentTeam.teamId, (remote) => {
        // Only redraw when someone joined, left or answered, so unsaved role choices aren't lost
        const people = (t) => JSON.stringify([t.memberEmails, t.adminEmails, t.joinCode, (t.invites || []).length]);
        if (!currentTeam || people(remote) === people(currentTeam)) return;
        applyMembership(remote);
      }, () => loadTeam());
    }
    renderAll();
  }

  // --------------------------------------------------------------------------
  // EVENT LISTENERS & BOOTSTRAP
  // --------------------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", () => {
    initAuth();

    document.getElementById("btnSendInvite")?.addEventListener("click", sendInvite);
    document.getElementById("btnAdminSaveAll")?.addEventListener("click", saveRoles);
    document.getElementById("btnRenewCode")?.addEventListener("click", renewCode);
    document.getElementById("txtSearchMembers")?.addEventListener("input", renderMembersTable);
  });

})();
