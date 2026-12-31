/* ============================================================
   C3 – Authentication & Role-Based Access Control (RBAC)
   • Users & the active session are persisted in localStorage
   • Roles: admin (full access), operator (device management),
     viewer (read-only) — gated via data-requires attributes
     and runtime permission checks
   • NOTE: demo-grade hashing only — no real security backend.
   ============================================================ */

"use strict";

/* --------------------------- Constants --------------------------- */

const USERS_KEY = "c3_users";       // registered users
const SESSION_KEY = "c3_session";   // active session (signed-in user)
const WELCOME_KEY = "c3_loginWelcome"; // one-shot "welcome back" toast flag

/* Role matrix used across the whole app */
const ROLE_META = {
  admin: {
    label: "Administrator",
    badgeCls: "role-admin",
    perms: { "manage-devices": true, "manage-users": true, "view-credentials": true }
  },
  operator: {
    label: "Operator",
    badgeCls: "role-operator",
    perms: { "manage-devices": true, "manage-users": false, "view-credentials": true }
  },
  viewer: {
    label: "Viewer",
    badgeCls: "role-viewer",
    perms: { "manage-devices": false, "manage-users": false, "view-credentials": false }
  }
};

const SAMPLE_USERS = [
  { id: "user-admin",    username: "admin",    passwordHash: hashPassword("admin123"),    role: "admin",    fullName: "System Administrator", createdAt: "2025-01-05T09:00:00.000Z" },
  { id: "user-operator", username: "operator", passwordHash: hashPassword("operator123"), role: "operator", fullName: "NOC Operator",          createdAt: "2025-01-05T09:05:00.000Z" },
  { id: "user-viewer",   username: "viewer",   passwordHash: hashPassword("viewer123"),   role: "viewer",   fullName: "Guest Viewer",           createdAt: "2025-01-05T09:10:00.000Z" }
];

/* ---------------------- Password "hashing" -----------------------
   Simple djb2-style hash (demo only). Keeps plaintext passwords out
   of localStorage; a real deployment would hash on a server. */
function hashPassword(password) {
  const salted = "c3-netmonitor::" + String(password);
  let hash = 5381;
  for (let i = 0; i < salted.length; i++) {
    hash = (((hash << 5) + hash) + salted.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/* --------------------------- User store -------------------------- */

function loadUsers() {
  try {
    const raw = localStorage.getItem(USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveUsers(list) {
  try {
    localStorage.setItem(USERS_KEY, JSON.stringify(list));
  } catch (err) {
    console.error("Could not save users:", err);
  }
}

function getUsers() {
  if (localStorage.getItem(USERS_KEY) === null) saveUsers(SAMPLE_USERS);
  return loadUsers();
}

/* ------------------------ Session handling ----------------------- */

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.userId ? parsed : null;
  } catch (err) {
    return null;
  }
}

function currentUser() {
  const session = loadSession();
  if (!session) return null;
  const user = getUsers().find((u) => u.id === session.userId);
  if (!user) return null; // user was deleted while signed in
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    createdAt: user.createdAt,
    loginAt: session.loginAt,
    roleMeta: ROLE_META[user.role] || ROLE_META.viewer
  };
}

function login(username, password) {
  const user = getUsers().find((u) => u.username.toLowerCase() === String(username).trim().toLowerCase());
  if (!user || user.passwordHash !== hashPassword(password)) {
    return { ok: false, error: "Invalid username or password." };
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id, loginAt: new Date().toISOString() }));
  localStorage.setItem(WELCOME_KEY, "1");
  return { ok: true, user: user };
}

function logout() {
  localStorage.removeItem(SESSION_KEY);
  window.location.href = "login.html";
}

/* ------------------------- Permissions --------------------------- */

function hasPermission(perm) {
  const user = currentUser();
  return Boolean(user && user.roleMeta.perms[perm]);
}

function canManageDevices()   { return hasPermission("manage-devices"); }
function canManageUsers()     { return hasPermission("manage-users"); }
function canViewCredentials() { return hasPermission("view-credentials"); }

/* Hides any element marked with data-requires="…" when the current
   role lacks that permission (applied on every page). */
function applyPermissionAttributes() {
  $$("[data-requires]").forEach((el) => {
    if (!hasPermission(el.dataset.requires)) el.classList.add("is-hidden");
  });
}

/* ------------------------ Auth gate (boot) ------------------------ */

function initAuthGate(page) {
  if (page === "login") {
    if (currentUser()) window.location.replace("index.html");
    else initLoginPage();
    return false; // the login page stops the normal boot
  }
  if (!currentUser()) {
    window.location.replace("login.html");
    return false;
  }
  applyPermissionAttributes();

  // One-shot welcome toast right after a successful login redirect
  if (localStorage.getItem(WELCOME_KEY)) {
    localStorage.removeItem(WELCOME_KEY);
    const user = currentUser();
    if (user) showToast("Welcome back, " + user.fullName + " — signed in as " + user.roleMeta.label, "success");
  }
  return true;
}

/* --------------------- Topbar user widget ------------------------ */

function initialsOf(fullName) {
  const words = String(fullName || "?").trim().split(/\s+/).slice(0, 2);
  return (words.map((w) => w.charAt(0).toUpperCase()).join("") || "?");
}

function initAuthUi() {
  const headerBar = document.querySelector("main > header > div");
  const user = currentUser();
  if (!headerBar || !user) return;

  const wrap = document.createElement("div");
  wrap.className = "flex items-center gap-2 sm:gap-3";
  wrap.innerHTML = `
    <div class="hidden sm:flex flex-col items-end leading-tight">
      <span class="text-sm font-semibold text-white">${esc(user.fullName)}</span>
      <span class="role-badge ${user.roleMeta.badgeCls}">${user.roleMeta.label}</span>
    </div>
    <span class="w-9 h-9 shrink-0 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 flex items-center justify-center text-xs font-bold" title="${esc(user.username)}">${esc(initialsOf(user.fullName))}</span>
    <button id="logoutBtn" type="button" class="w-9 h-9 shrink-0 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-red-400 hover:border-red-500/40 hover:bg-slate-700 transition-colors" aria-label="Sign out" title="Sign out">
      <i class="fa-solid fa-right-from-bracket"></i>
    </button>`;
  headerBar.appendChild(wrap);

  $("#logoutBtn").addEventListener("click", () => {
    if (confirm("Sign out of C3 NetMonitor?")) logout();
  });
}

/* -------------------------- Login page ---------------------------- */

function showLoginError(message) {
  const el = $("#loginError");
  if (el) {
    el.innerHTML = '<i class="fa-solid fa-circle-exclamation mr-1.5"></i>' + esc(message);
    el.classList.remove("hidden");
  }
}

function hideLoginError() {
  const el = $("#loginError");
  if (el) el.classList.add("hidden");
}

function initLoginPage() {
  const form = $("#loginForm");
  if (!form) return;

  $("#loginUsername")?.addEventListener("input", hideLoginError);
  $("#loginPassword")?.addEventListener("input", hideLoginError);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const username = $("#loginUsername").value.trim();
    const password = $("#loginPassword").value;

    if (!username || !password) {
      showLoginError("Please enter both your username and password.");
      return;
    }

    const result = login(username, password);
    if (!result.ok) {
      showLoginError(result.error);
      $("#loginPassword").value = "";
      $("#loginPassword").focus();
      return;
    }
    window.location.href = "index.html";
  });
}

/* ===================== User management (admin) ==================== */

function renderUsersTable() {
  const tbody = $("#usersTableBody");
  if (!tbody) return;

  const users = getUsers();
  const me = currentUser();
  setText("#userCount", users.length + (users.length === 1 ? " user" : " users"));

  tbody.innerHTML = users.map((user) => {
    const meta = ROLE_META[user.role] || ROLE_META.viewer;
    const isSelf = me && user.id === me.id;
    const roleOptions = Object.keys(ROLE_META)
      .map((r) => `<option value="${r}" ${r === user.role ? "selected" : ""}>${ROLE_META[r].label}</option>`)
      .join("");
    return `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3.5">
        <div class="flex items-center gap-3">
          <span class="w-9 h-9 shrink-0 rounded-full bg-slate-800 border border-slate-700 text-slate-300 flex items-center justify-center text-xs font-bold">${esc(initialsOf(user.fullName))}</span>
          <div>
            <div class="font-medium text-white">${esc(user.username)}${isSelf ? ' <span class="text-[10px] text-cyan-400 font-semibold">(you)</span>' : ""}</div>
            <div class="text-xs text-slate-500 mt-0.5">${esc(user.fullName)} <span class="role-badge ${meta.badgeCls} ml-1">${meta.label}</span></div>
          </div>
        </div>
      </td>
      <td class="px-5 py-3.5">
        <select class="input !w-40 !py-1.5 !px-3 text-xs" data-role-for="${esc(user.id)}" ${isSelf ? "disabled" : ""}>${roleOptions}</select>
      </td>
      <td class="px-5 py-3.5 text-slate-400">${formatDate(user.createdAt)}</td>
      <td class="px-5 py-3.5 text-right">
        <button type="button" class="btn btn-danger btn-sm" data-delete-user="${esc(user.id)}" ${isSelf ? 'disabled title="You cannot delete your own account"' : ""}>
          <i class="fa-solid fa-trash-can"></i> Delete
        </button>
      </td>
    </tr>`;
  }).join("");
}

function updateUserRole(id, role) {
  if (!ROLE_META[role]) return;
  const users = getUsers();
  const user = users.find((u) => u.id === id);
  const me = currentUser();
  if (!user || !me) return;
  if (user.id === me.id) { renderUsersTable(); return; } // cannot change own role

  if (user.role === "admin" && role !== "admin" && users.filter((u) => u.role === "admin").length <= 1) {
    showToast("Cannot demote the last administrator.", "error");
    renderUsersTable();
    return;
  }

  user.role = role;
  saveUsers(users);
  addNotification("user", "Role of " + user.username + " changed to " + ROLE_META[role].label, "info", { silent: true });
  showToast(user.fullName + " is now " + ROLE_META[role].label, "success");
  renderUsersTable();
}

function deleteUser(id) {
  const users = getUsers();
  const user = users.find((u) => u.id === id);
  const me = currentUser();
  if (!user || !me) return;

  if (user.id === me.id) { showToast("You cannot delete your own account.", "error"); return; }
  if (user.role === "admin" && users.filter((u) => u.role === "admin").length <= 1) {
    showToast("Cannot delete the last administrator.", "error");
    return;
  }
  if (!confirm('Delete user "' + user.username + '"?')) return;

  saveUsers(users.filter((u) => u.id !== id));
  addNotification("user", "User " + user.username + " removed", "info", { silent: true });
  showToast("User deleted", "success");
  renderUsersTable();
}

function addUser({ username, fullName, password, role }) {
  const users = getUsers();
  users.push({
    id: "user-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7),
    username: username,
    fullName: fullName,
    passwordHash: hashPassword(password),
    role: role,
    createdAt: new Date().toISOString()
  });
  saveUsers(users);
  addNotification("user", "New user " + username + " created (" + ROLE_META[role].label + ")", "info", { silent: true });
}

function validateUser({ username, fullName, password, role }) {
  const errors = {};
  if (!username) errors.username = "Username is required.";
  else if (username.length < 3) errors.username = "Username must be at least 3 characters.";
  else if (!/^[a-zA-Z0-9._-]+$/.test(username)) errors.username = "Only letters, numbers, dots, hyphens and underscores.";
  else if (getUsers().some((u) => u.username.toLowerCase() === username.toLowerCase())) errors.username = "Username already taken.";

  if (!fullName) errors.fullName = "Full name is required.";
  else if (fullName.length > 40) errors.fullName = "Keep it under 40 characters.";

  if (!password) errors.password = "Password is required.";
  else if (password.length < 6) errors.password = "Password must be at least 6 characters.";

  if (!ROLE_META[role]) errors.role = "Please select a role.";
  return errors;
}

function initAddUserForm() {
  const form = $("#addUserForm");
  if (!form) return;

  ["newUsername", "newFullName", "newPassword", "newRole"].forEach((fieldId) => {
    $("#" + fieldId)?.addEventListener("input", () => clearFieldError(fieldId));
    $("#" + fieldId)?.addEventListener("change", () => clearFieldError(fieldId));
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = {
      username: $("#newUsername").value.trim(),
      fullName: $("#newFullName").value.trim(),
      password: $("#newPassword").value,
      role: $("#newRole").value
    };

    const errors = validateUser(data);
    let firstInvalid = null;
    const fieldIds = { username: "newUsername", fullName: "newFullName", password: "newPassword", role: "newRole" };
    Object.keys(fieldIds).forEach((key) => {
      const message = errors[key];
      if (message) {
        showFieldError(fieldIds[key], message);
        if (!firstInvalid) firstInvalid = $("#" + fieldIds[key]);
      } else {
        clearFieldError(fieldIds[key]);
      }
    });
    if (firstInvalid) { firstInvalid.focus(); return; }

    addUser(data);
    form.reset();
    renderUsersTable();
    showToast("User " + data.username + " created", "success");
  });
}

function initUsersPage() {
  if (!canManageUsers()) {
    window.location.replace("index.html");
    return;
  }

  renderUsersTable();
  initAddUserForm();

  $("#usersTableBody")?.addEventListener("change", (event) => {
    const select = event.target.closest("[data-role-for]");
    if (!select) return;
    updateUserRole(select.dataset.roleFor, select.value);
  });

  $("#usersTableBody")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-delete-user]");
    if (!btn) return;
    deleteUser(btn.dataset.deleteUser);
  });
}



