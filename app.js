/* ============================================================
   C3 – Simple Network Device Monitoring System
   Team C3 · Undergraduate frontend-only demo (no backend)
   • Devices are persisted in localStorage
   • Status / latency / uptime are simulated for the demo
   ============================================================ */

"use strict";

/* --------------------------- Constants --------------------------- */

const STORAGE_KEY = "c3_devices";            // device array
const LAST_REFRESH_KEY = "c3_lastRefresh";  // timestamp of last refresh
const FLIP_CHANCE = 0.25;                    // chance a device toggles status on refresh
const NOTIF_KEY = "c3_notifications";        // notification list
const METRICS_KEY = "c3_metrics";            // latency history
const MAX_SAMPLES = 24;                      // latency samples kept per device
const MAX_NOTIFS = 50;                       // notifications kept

const IPV4_REGEX =
  /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/* Sample devices seeded on the very first visit (demo data).
   cpu / mem / temp are simulated performance metrics. */
const SAMPLE_DEVICES = [
  { id: "sample-1", name: "Core Router 01",         ip: "10.10.1.1",  type: "Router", community: "public",    status: "online",  latency: 4,    uptimeMinutes: 27 * 1440 + 316, cpu: 21, mem: 43, temp: 37 },
  { id: "sample-2", name: "Core Router 02",         ip: "10.10.1.2",  type: "Router", community: "netadmin",  status: "online",  latency: 7,    uptimeMinutes: 12 * 1440 + 94,  cpu: 38, mem: 61, temp: 44 },
  { id: "sample-3", name: "Distribution Switch 01", ip: "10.10.2.10", type: "Switch", community: "public",   status: "online",  latency: 11,   uptimeMinutes: 5 * 1440 + 201,  cpu: 52, mem: 66, temp: 47 },
  { id: "sample-4", name: "Access Switch 02",       ip: "10.10.3.20", type: "Switch", community: "campuslab", status: "offline", latency: null, uptimeMinutes: 0, cpu: null, mem: null, temp: null },
  { id: "sample-5", name: "Lab Switch 03",          ip: "10.10.4.30", type: "Switch", community: "public",    status: "online",  latency: 23,   uptimeMinutes: 2 * 1440 + 45,  cpu: 34, mem: 49, temp: 40 }
];

/* -------------------------- Tiny helpers ------------------------- */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/* Escapes HTML so user input can never break the layout */
function esc(value) {
  /* Entity strings are concatenated so the source itself stays valid */
  const map = {
    "&": "&" + "amp;",
    "<": "&" + "lt;",
    ">": "&" + "gt;",
    '"': "&" + "quot;",
    "'": "&" + "#39;"
  };
  return String(value).replace(/[&<>"']/g, (ch) => map[ch]);
}

function uid() {
  return "dev-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

/* Sample hostname derived from the device name (demo only) */
function hostnameFor(name) {
  const slug = String(name).trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (slug || "device") + ".campus.local";
}

/* -------------------------- Storage layer ------------------------ */

function loadDevices() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveDevices(devices) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(devices));
  } catch (err) {
    console.error("Could not save devices:", err);
  }
}

/* Seeds the sample devices only when localStorage is completely empty */
function getDevices() {
  if (localStorage.getItem(STORAGE_KEY) === null) {
    saveDevices(SAMPLE_DEVICES);
  }
  return loadDevices();
}

/* ------------------------ Device operations ---------------------- */

function addDevice({ name, ip, type, community }) {
  const devices = getDevices();
  const status = Math.random() < 0.85 ? "online" : "offline"; // random initial state
  const device = {
    id: uid(),
    name,
    ip,
    type,
    community,
    status,
    latency: status === "online" ? randomLatency() : null,
    uptimeMinutes: status === "online" ? randInt(1, 240) : 0,
    cpu: status === "online" ? randInt(8, 55) : null,
    mem: status === "online" ? randInt(25, 65) : null,
    temp: status === "online" ? randInt(32, 44) : null,
    addedAt: new Date().toISOString()
  };
  devices.push(device);
  saveDevices(devices);

  // Start a metrics history for the new device
  const metrics = getMetrics();
  if (!metrics.perDevice) metrics.perDevice = {};
  metrics.perDevice[device.id] = [{ t: Date.now(), ms: device.latency, cpu: device.cpu, mem: device.mem }];
  saveMetrics(metrics);

  ensureDeviceInterfaces(device); // network interface monitoring set

  addNotification("add", name + " added to monitoring");
}

function deleteDevice(id) {
  const devices = getDevices();
  const device = devices.find((d) => d.id === id);
  saveDevices(devices.filter((d) => d.id !== id));
  if (device) addNotification("remove", device.name + " removed from monitoring");
}

/* ---------------------- Simulated monitoring ---------------------- */

function randomLatency() {
  const roll = Math.random();
  if (roll < 0.7) return randInt(2, 30);    // most devices respond fast
  if (roll < 0.95) return randInt(31, 80);  // some are slower
  return randInt(81, 150);                  // occasional congestion
}

/* Randomly updates status, latency, uptime and performance metrics
   (demo purposes only). Also records metric samples, jitters network
   interface traffic and raises alerts for devices that changed state
   or crossed a threshold. */
function refreshStatuses() {
  const devices = getDevices();
  const changes = [];

  devices.forEach((device) => {
    if (Math.random() < FLIP_CHANCE) {
      // Device toggles its state
      if (device.status === "online") {
        device.status = "offline";
        device.latency = null;
        device.uptimeMinutes = 0;
        changes.push({ name: device.name, kind: "offline" });
      } else {
        device.status = "online";
        device.latency = randomLatency();
        device.uptimeMinutes = randInt(1, 30);
        changes.push({ name: device.name, kind: "online" });
      }
    } else if (device.status === "online") {
      // Device stays online: latency jitters and uptime grows
      device.latency = randomLatency();
      device.uptimeMinutes += randInt(1, 45);
    }

    // Performance metrics (CPU / memory / temperature)
    updatePerformanceMetrics(device);
  });

  saveDevices(devices);
  localStorage.setItem(LAST_REFRESH_KEY, String(Date.now()));

  // Network interface monitoring: traffic jitter + link flaps
  updateAllInterfaces(devices);

  recordSamples(devices);

  // Offline/online alerts (critical when a device goes down)
  changes.forEach((change) => {
    addNotification(change.kind, change.kind === "offline"
      ? change.name + " went offline"
      : change.name + " is back online",
      change.kind === "offline" ? "critical" : "info");
  });

  // Threshold-based real-time alerts (CPU / memory / latency / interfaces)
  evaluateAlerts(devices);
}

function formatUptime(totalMinutes) {
  if (!totalMinutes || totalMinutes <= 0) return "0m";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(days + "d");
  if (hours) parts.push(hours + "h");
  if (minutes || parts.length === 0) parts.push(minutes + "m");
  return parts.join(" ");
}

/* ---------------------- Dashboard statistics ---------------------- */

function getStats(devices) {
  const online = devices.filter((device) => device.status === "online");
  const avgLatency = online.length
    ? online.reduce((sum, device) => sum + (device.latency || 0), 0) / online.length
    : null;
  return {
    total: devices.length,
    online: online.length,
    offline: devices.length - online.length,
    avgLatency: avgLatency
  };
}

/* ----------------------- Rendering helpers ----------------------- */

function typeIcon(type) {
  return type === "Router" ? "fa-solid fa-router" : "fa-solid fa-network-wired";
}

function statusBadge(status) {
  const online = status === "online";
  return `
    <span class="badge ${online ? "badge-online" : "badge-offline"}">
      <span class="dot ${online ? "bg-emerald-400" : "bg-red-400"}"></span>
      ${online ? "Online" : "Offline"}
    </span>`;
}

function latencyCell(device) {
  if (device.status !== "online" || device.latency == null) {
    return '<span class="text-slate-500">—</span>';
  }
  let color = "text-emerald-400";
  if (device.latency > 80) color = "text-red-400";
  else if (device.latency > 40) color = "text-amber-400";
  return `<span class="font-medium ${color}">${device.latency} ms</span>`;
}

function emptyTableRow(colspan, message) {
  return `
    <tr>
      <td colspan="${colspan}" class="px-5 py-12 text-center text-slate-500">
        <i class="fa-solid fa-server text-3xl text-slate-700 mb-3 block"></i>
        ${message}
      </td>
    </tr>`;
}

/* -------------------------- Dashboard page ------------------------ */

function renderDashboard() {
  const devices = getDevices();
  const stats = getStats(devices);

  setText("#statTotal", stats.total);
  setText("#statOnline", stats.online);
  setText("#statOffline", stats.offline);
  setText("#statLatency", stats.avgLatency === null ? "—" : stats.avgLatency.toFixed(1) + " ms");
  updateLastRefreshedLabel();

  // Interface health & performance snapshot cards (monitoring.js)
  renderInterfaceHealthCard();
  renderPerformanceCard();

  // Latency trend chart (metrics monitoring)
  const chartEl = $("#latencyChart");
  if (chartEl) chartEl.innerHTML = svgLatencyChart(getMetrics().avg);

  // Recent alerts feed (latest monitoring events, severity chips)
  const alertsEl = $("#recentAlerts");
  if (alertsEl) {
    const alerts = loadNotifications().filter((n) => n.severity === "critical" || n.severity === "warning" || n.kind === "online").slice(0, 6);
    alertsEl.innerHTML = alerts.length
      ? alerts.map((n) => {
          const meta = NOTIF_ICONS[n.kind] || NOTIF_ICONS.info;
          return `
          <li class="flex items-start gap-3 px-5 py-3">
            <span class="notif-icon ${meta.cls}"><i class="${meta.icon}"></i></span>
            <span class="flex-1 min-w-0">
              <span class="block text-sm text-slate-200 leading-snug">${esc(n.message)}</span>
              <span class="block text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">${sevChip(n)}${sevChip(n) ? "·" : ""}${timeAgo(n.time)}</span>
            </span>
          </li>`;
        }).join("")
      : '<li class="px-5 py-8 text-center text-sm text-slate-500">No alerts recorded yet</li>';
  }

  const tbody = $("#deviceTableBody");
  if (!tbody) return;

  if (!devices.length) {
    tbody.innerHTML = emptyTableRow(7, "No devices yet — click Add Device to create your first device.");
    return;
  }

  tbody.innerHTML = devices.map((device) => `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3.5">
        <a class="font-medium text-white hover:text-cyan-400 transition-colors" href="device-details.html?id=${esc(device.id)}">${esc(device.name)}</a>
        <div class="text-xs text-slate-500 mt-0.5">${esc(hostnameFor(device.name))}</div>
      </td>
      <td class="px-5 py-3.5"><code class="font-mono text-slate-300">${esc(device.ip)}</code></td>
      <td class="px-5 py-3.5">
        <span class="inline-flex items-center gap-2 text-slate-300">
          <i class="${typeIcon(device.type)} text-slate-400"></i>${esc(device.type)}
        </span>
      </td>
      <td class="px-5 py-3.5">${statusBadge(device.status)}</td>
      <td class="px-5 py-3.5 text-slate-300">${device.status === "online" ? formatUptime(device.uptimeMinutes) : '<span class="text-slate-500">—</span>'}</td>
      <td class="px-5 py-3.5">${latencyCell(device)}</td>
      <td class="px-5 py-3.5">${cpuCell(device)}</td>
    </tr>`).join("");
}

/* CPU cell for monitoring tables (performance metrics) */
function cpuCell(device) {
  if (device.status !== "online" || device.cpu == null) {
    return '<span class="text-slate-500">—</span>';
  }
  let color = "text-emerald-400";
  if (device.cpu >= 90) color = "text-red-400";
  else if (device.cpu >= 75) color = "text-amber-400";
  return `<span class="font-medium ${color}">${device.cpu}%</span>`;
}

function setText(selector, value) {
  const el = $(selector);
  if (el) el.textContent = value;
}

function updateLastRefreshedLabel() {
  const el = $("#lastRefreshed");
  if (!el) return;
  const timestamp = Number(localStorage.getItem(LAST_REFRESH_KEY));
  const liveSuffix = isLiveEnabled()
    ? " · Live polling every " + POLL_SECONDS + "s"
    : " · Live polling paused";
  el.textContent = timestamp
    ? "Last refreshed at " + new Date(timestamp).toLocaleTimeString() + liveSuffix
    : "Seeded demo data — press Refresh Status to simulate a status check" + liveSuffix;
}

function flashRows() {
  $$("#deviceTableBody tr").forEach((row) => {
    row.classList.remove("flash");
    void row.offsetWidth; // restart the CSS animation
    row.classList.add("flash");
  });
}

/* -------------------------- Add Device page ----------------------- */

const FIELD_TO_KEY = {
  deviceName: "name",
  deviceIp: "ip",
  deviceType: "type",
  snmpCommunity: "community"
};

function validateDevice({ name, ip, type, community }, currentId = null) {
  const errors = {};

  if (!name) errors.name = "Device name is required.";
  else if (name.length < 2) errors.name = "Device name must be at least 2 characters.";
  else if (name.length > 40) errors.name = "Device name must be 40 characters or fewer.";

  if (!ip) errors.ip = "IP address is required.";
  else if (!IPV4_REGEX.test(ip)) errors.ip = "Enter a valid IPv4 address, e.g. 192.168.1.10.";
  else if (getDevices().some((device) => device.ip === ip && device.id !== currentId)) errors.ip = "This IP address is already used by another device.";

  if (!type) errors.type = "Please select a device type.";

  if (!community) errors.community = "SNMP community string is required.";
  else if (community.length < 2) errors.community = "Community string must be at least 2 characters.";
  else if (community.length > 32) errors.community = "Community string must be 32 characters or fewer.";

  return errors;
}

function showFieldError(fieldId, message) {
  const input = $("#" + fieldId);
  const errorEl = $('[data-error-for="' + fieldId + '"]');
  if (input) input.classList.add("invalid");
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.classList.add("show");
  }
}

function clearFieldError(fieldId) {
  const input = $("#" + fieldId);
  const errorEl = $('[data-error-for="' + fieldId + '"]');
  if (input) input.classList.remove("invalid");
  if (errorEl) {
    errorEl.textContent = "";
    errorEl.classList.remove("show");
  }
}

function initAddDevicePage() {
  const form = $("#addDeviceForm");
  if (!form) return;

  // RBAC: viewers cannot register devices
  if (!canManageDevices()) {
    $("#addDeviceWrap")?.classList.add("is-hidden");
    $("#accessDenied")?.classList.remove("is-hidden");
    return;
  }

  const fieldIds = Object.keys(FIELD_TO_KEY);

  // Clear a field's error as soon as the user edits it again
  fieldIds.forEach((fieldId) => {
    $("#" + fieldId)?.addEventListener("input", () => clearFieldError(fieldId));
  });

  form.addEventListener("reset", () => fieldIds.forEach((fieldId) => clearFieldError(fieldId)));

  form.addEventListener("submit", (event) => {
    event.preventDefault();

    const data = {
      name: $("#deviceName").value.trim(),
      ip: $("#deviceIp").value.trim(),
      type: $("#deviceType").value,
      community: $("#snmpCommunity").value.trim()
    };

    const errors = validateDevice(data);
    let firstInvalid = null;

    fieldIds.forEach((fieldId) => {
      const message = errors[FIELD_TO_KEY[fieldId]];
      if (message) {
        showFieldError(fieldId, message);
        if (!firstInvalid) firstInvalid = $("#" + fieldId);
      } else {
        clearFieldError(fieldId);
      }
    });

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    addDevice(data);      // saved to localStorage immediately
    form.reset();

    const success = $("#formSuccess");
    if (success) {
      success.classList.remove("hidden");
      success.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setTimeout(() => {
      window.location.href = "devices.html";
    }, 1200);
  });
}

/* -------------------------- Device List page ---------------------- */

function renderDeviceList() {
  const tbody = $("#deviceTableBody");
  if (!tbody) return;

  const devices = getDevices();
  setText("#deviceCount", devices.length + (devices.length === 1 ? " device" : " devices"));

  if (!devices.length) {
    tbody.innerHTML = emptyTableRow(5, "No devices found — add your first device from the Add Device page.");
    return;
  }

  tbody.innerHTML = devices.map((device) => `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3.5">
        <div class="font-medium text-white">${esc(device.name)}</div>
        <div class="text-xs text-slate-500 mt-0.5">Added ${formatDate(device.addedAt)}</div>
      </td>
      <td class="px-5 py-3.5"><code class="font-mono text-slate-300">${esc(device.ip)}</code></td>
      <td class="px-5 py-3.5">
        <span class="inline-flex items-center gap-2 text-slate-300">
          <i class="${typeIcon(device.type)} text-slate-400"></i>${esc(device.type)}
        </span>
      </td>
      <td class="px-5 py-3.5">${
        canViewCredentials()
          ? '<code class="snmp-chip">' + esc(device.community) + "</code>"
          : '<code class="snmp-chip" title="Restricted — sign in as Admin or Operator">••••••</code>'
      }</td>
      <td class="px-5 py-3.5 text-right">
        <div class="flex justify-end gap-2">
          <a class="btn btn-ghost btn-sm" href="device-details.html?id=${esc(device.id)}"><i class="fa-solid fa-sliders"></i> Manage</a>
          ${canManageDevices() ? `<button type="button" class="btn btn-danger btn-sm" data-delete-id="${esc(device.id)}" data-delete-name="${esc(device.name)}">
            <i class="fa-solid fa-trash-can"></i> Delete
          </button>` : ""}
        </div>
      </td>
    </tr>`).join("");
}

function formatDate(isoString) {
  if (!isoString) return "—";
  return new Date(isoString).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function initDeviceListPage() {
  renderDeviceList();

  const tbody = $("#deviceTableBody");
  tbody.addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete-id]");
    if (!button) return;
    const id = button.dataset.deleteId;
    const name = button.dataset.deleteName;
    if (confirm('Delete "' + name + '"? This removes the demo record from localStorage.')) {
      deleteDevice(id);
      renderDeviceList();
    }
  });

  // Reset demo data (handy during presentations)
  $("#resetDemoBtn")?.addEventListener("click", () => {
    if (confirm("Reset ALL demo data? The 5 original sample devices will be restored and metrics/notifications cleared.")) {
      resetDemoData();
      renderDeviceList();
      renderNotifications();
      showToast("Demo data reset to the original samples", "success");
    }
  });
}

/* ------------------------ Sidebar (mobile) ------------------------ */

function initSidebar() {
  const sidebar = $("#sidebar");
  const overlay = $("#sidebarOverlay");
  const toggle = $("#sidebarToggle");
  if (!sidebar || !toggle) return;

  const closeSidebar = () => {
    sidebar.classList.add("-translate-x-full");
    if (overlay) overlay.classList.add("hidden");
  };

  toggle.addEventListener("click", () => {
    sidebar.classList.toggle("-translate-x-full");
    if (overlay) overlay.classList.toggle("hidden");
  });

  if (overlay) overlay.addEventListener("click", closeSidebar);
  $$("#sidebar nav a").forEach((link) => link.addEventListener("click", closeSidebar));
}

/* ------------------------------ Boot ------------------------------ */

document.addEventListener("DOMContentLoaded", () => {
  const page = document.body.dataset.page;

  // ---- Role-based access control gate (auth.js) ----
  // Redirects to the login page when signed out, applies
  // data-requires permission gating, and handles the login page.
  if (!initAuthGate(page)) return;

  initSidebar();

  // Seed a few example notifications on the very first visit
  if (localStorage.getItem(NOTIF_KEY) === null) seedDemoNotifications();

  // Inject the shared notification bell + user chip; set up toasts
  initSharedUi();
  initAuthUi();
  renderNotifications();
  updateLiveToggle();

  if (page === "dashboard") {
    renderDashboard();
    $("#refreshBtn")?.addEventListener("click", () => {
      refreshStatuses();
      renderDashboard();
      flashRows();
    });
    $("#liveToggle")?.addEventListener("click", () => setLive(!isLiveEnabled()));
    window.__c3Rerender = renderDashboard; // live polling re-render hook
    startLivePolling();
  } else if (page === "add") {
    initAddDevicePage();
  } else if (page === "list") {
    initDeviceListPage();
  } else if (page === "details") {
    initDeviceDetailsPage();
    startLivePolling();
  } else if (page === "reports") {
    initReportsPage();
    window.__c3Rerender = renderReport; // live polling re-render hook
    startLivePolling();
  } else if (page === "alerts") {
    initAlertsPage(); // real-time Alerts Center (monitoring.js)
    startLivePolling();
  } else if (page === "users") {
    initUsersPage(); // user management, admin only (auth.js)
  }
});

/* ==================== Notification management ====================
   Events (devices going offline/online, added/removed/updated) are
   stored in localStorage and shown in a bell dropdown on every page. */

function loadNotifications() {
  try {
    const raw = localStorage.getItem(NOTIF_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function saveNotifications(list) {
  try {
    localStorage.setItem(NOTIF_KEY, JSON.stringify(list.slice(0, MAX_NOTIFS)));
  } catch (err) {
    console.error("Could not save notifications:", err);
  }
}

const NOTIF_ICONS = {
  offline: { icon: "fa-solid fa-plug-circle-xmark", cls: "offline" },
  online:  { icon: "fa-solid fa-plug-circle-check",  cls: "online" },
  add:     { icon: "fa-solid fa-circle-plus",        cls: "add" },
  remove:  { icon: "fa-solid fa-trash-can",          cls: "remove" },
  update:  { icon: "fa-solid fa-pen",                cls: "add" },
  user:    { icon: "fa-solid fa-user-gear",           cls: "add" },
  cpu:     { icon: "fa-solid fa-microchip",          cls: "cpu" },
  mem:     { icon: "fa-solid fa-memory",             cls: "mem" },
  latency: { icon: "fa-solid fa-stopwatch",          cls: "latency" },
  iface:   { icon: "fa-solid fa-ethernet",           cls: "iface" },
  ifup:    { icon: "fa-solid fa-ethernet",           cls: "online" },
  info:    { icon: "fa-solid fa-circle-info",         cls: "info" }
};

/* Adds a notification / alert entry (newest first, capped).
   severity: "critical" | "warning" | "info" — critical & warning
   alerts also pop a real-time toast unless silenced. */
function addNotification(kind, message, severity = "info", options = {}) {
  if (!NOTIF_ICONS[kind]) kind = "info";
  if (severity !== "critical" && severity !== "warning" && severity !== "info") severity = "info";
  const list = loadNotifications();
  list.unshift({
    id: uid(),
    kind: kind,
    severity: severity,
    message: message,
    time: new Date().toISOString(),
    read: false
  });
  saveNotifications(list);
  renderNotifications();

  // Real-time toasts for urgent alerts (unless explicitly silenced)
  if (!options.silent) {
    if (severity === "critical") showToast(message, "error");
    else if (severity === "warning") showToast(message, "warning");
  }
}

/* Small severity chip used in the bell feed & recent alerts */
function sevChip(n) {
  const sev = n.severity || "info";
  if (sev === "info") return "";
  return '<span class="sev sev-' + sev + '">' + sev + "</span>";
}

function timeAgo(isoString) {
  const seconds = Math.max(1, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (seconds < 60) return seconds + "s ago";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
}

/* Seeds a few example notifications on the very first visit */
function seedDemoNotifications() {
  const now = Date.now();
  saveNotifications([
    { id: uid(), kind: "offline", severity: "critical", message: "Access Switch 02 went offline", time: new Date(now - 47 * 60 * 1000).toISOString(), read: true },
    { id: uid(), kind: "iface",   severity: "critical", message: "Interface FastEthernet1/0/4 down on Access Switch 02", time: new Date(now - 46 * 60 * 1000).toISOString(), read: true },
    { id: uid(), kind: "cpu",     severity: "warning",  message: "Distribution Switch 01 CPU at 79%", time: new Date(now - 2 * 60 * 60 * 1000).toISOString(), read: true },
    { id: uid(), kind: "online",  severity: "info",     message: "Core Router 02 is back online", time: new Date(now - 3 * 60 * 60 * 1000).toISOString(), read: true },
    { id: uid(), kind: "add",     severity: "info",     message: "Lab Switch 03 added to monitoring", time: new Date(now - 26 * 60 * 60 * 1000).toISOString(), read: true }
  ]);
}

function renderNotifications() {
  const listEl = $("#notifList");
  if (!listEl) return;
  const items = loadNotifications();

  if (!items.length) {
    listEl.innerHTML = '<p class="px-4 py-8 text-center text-sm text-slate-500"><i class="fa-regular fa-bell-slash mr-2"></i>No notifications yet</p>';
  } else {
    listEl.innerHTML = items.map((n) => {
      const meta = NOTIF_ICONS[n.kind] || NOTIF_ICONS.info;
      return `
      <div class="notif-item ${n.read ? "" : "unread"}">
        <span class="notif-icon ${meta.cls}"><i class="${meta.icon}"></i></span>
        <div class="flex-1 min-w-0">
          <p class="text-sm text-slate-200 leading-snug">${esc(n.message)}</p>
          <p class="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">${sevChip(n)}${sevChip(n) ? "·" : ""}${timeAgo(n.time)}</p>
        </div>
        ${n.read ? "" : '<span class="unread-dot"></span>'}
      </div>`;
    }).join("");
  }

  const unread = items.filter((n) => !n.read).length;
  const badge = $("#notifCount");
  if (badge) {
    badge.textContent = unread > 9 ? "9+" : String(unread);
    badge.classList.toggle("is-hidden", unread === 0);
  }
}

/* Injects the shared bell widget into every page's topbar */
function initSharedUi() {
  const headerBar = document.querySelector("main > header > div");
  if (!headerBar) return;

  const wrap = document.createElement("div");
  wrap.className = "relative ml-auto";
  wrap.innerHTML = `
    <button id="notifToggle" type="button" class="relative w-9 h-9 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors" aria-label="Notifications">
      <i class="fa-solid fa-bell"></i>
      <span id="notifCount" class="notif-badge is-hidden">0</span>
    </button>
    <div id="notifPanel" class="hidden absolute right-0 mt-2 w-80 sm:w-96 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl shadow-black/50 overflow-hidden z-30">
      <div class="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <h2 class="text-sm font-semibold text-white">Notifications</h2>
        <button id="notifClear" type="button" class="text-[11px] text-slate-400 hover:text-red-400 transition-colors">Clear all</button>
      </div>
      <div id="notifList" class="max-h-80 overflow-y-auto divide-y divide-slate-800"></div>
      <a href="alerts.html" class="block px-4 py-2.5 text-center text-xs font-medium text-cyan-400 hover:text-cyan-300 hover:bg-slate-800 border-t border-slate-800 transition-colors">
        <i class="fa-solid fa-arrow-right mr-1"></i>Open Alerts Center
      </a>
    </div>`;
  headerBar.appendChild(wrap);

  const panel = $("#notifPanel");

  $("#notifToggle").addEventListener("click", (event) => {
    event.stopPropagation();
    const willOpen = panel.classList.contains("hidden");
    panel.classList.toggle("hidden");
    // Opening the panel marks everything as seen
    if (willOpen) {
      const items = loadNotifications();
      let changed = false;
      items.forEach((n) => { if (!n.read) { n.read = true; changed = true; } });
      if (changed) saveNotifications(items);
      renderNotifications();
    }
  });

  $("#notifClear").addEventListener("click", () => {
    saveNotifications([]);
    renderNotifications();
  });

  // Close the panel when clicking anywhere outside it
  document.addEventListener("click", (event) => {
    if (!panel.classList.contains("hidden") && !wrap.contains(event.target)) {
      panel.classList.add("hidden");
    }
  });
}

/* ----------------------------- Toasts ----------------------------- */

function showToast(message, type = "info") {
  let toast = $("#toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.className = "toast is-hidden";
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.remove("success", "error", "warning");
  if (type === "success") toast.classList.add("success");
  if (type === "error") toast.classList.add("error");
  if (type === "warning") toast.classList.add("warning");
  toast.classList.remove("is-hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add("is-hidden"), 2600);
}
/* ======================= Metrics monitoring =======================
   Latency history is collected on every status refresh and drawn
   with a small hand-rolled SVG chart (no external libraries). */

function loadMetrics() {
  try {
    const raw = localStorage.getItem(METRICS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function saveMetrics(metrics) {
  try {
    localStorage.setItem(METRICS_KEY, JSON.stringify(metrics));
  } catch (err) {
    console.error("Could not save metrics:", err);
  }
}

function getMetrics() {
  if (localStorage.getItem(METRICS_KEY) === null) seedDemoMetrics();
  return loadMetrics();
}

/* Generates plausible history so charts look alive on first visit
   (latency + performance metrics + interface traffic) */
function seedDemoMetrics() {
  const metrics = { perDevice: {}, avg: [] };
  const now = Date.now();
  const step = 15 * 60 * 1000; // 15 minutes between seeded checks

  SAMPLE_DEVICES.forEach((device) => {
    const series = [];
    for (let i = 11; i >= 0; i--) {
      if (device.status === "online") {
        series.push({
          t: now - i * step,
          ms: Math.max(1, Math.round((device.latency || 10) + (Math.random() * 12 - 6))),
          cpu: clamp((device.cpu || 30) + randInt(-8, 8), 2, 99),
          mem: clamp((device.mem || 50) + randInt(-5, 5), 2, 97),
          inMbps: randInt(60, 650),
          outMbps: randInt(60, 650)
        });
      } else {
        series.push({ t: now - i * step, ms: null, cpu: null, mem: null, inMbps: null, outMbps: null }); // offline: gap
      }
    }
    metrics.perDevice[device.id] = series;
  });

  for (let i = 11; i >= 0; i--) {
    let sum = 0;
    let count = 0;
    SAMPLE_DEVICES.forEach((device) => {
      const sample = metrics.perDevice[device.id][11 - i];
      if (sample && sample.ms != null) { sum += sample.ms; count++; }
    });
    metrics.avg.push({ t: now - i * step, ms: count ? Math.round((sum / count) * 10) / 10 : null });
  }

  saveMetrics(metrics);
}

/* Records one sample per device (latency, CPU, memory & interface
   traffic) plus the network-wide average after a refresh */
function recordSamples(devices) {
  const metrics = getMetrics();
  if (!metrics.perDevice) metrics.perDevice = {};
  if (!metrics.avg) metrics.avg = [];
  const ifaces = getInterfaces();

  const t = Date.now();
  let sum = 0;
  let count = 0;

  devices.forEach((device) => {
    if (!Array.isArray(metrics.perDevice[device.id])) metrics.perDevice[device.id] = [];
    const traffic = interfaceTrafficTotals(ifaces[device.id] || []);
    const online = device.status === "online";
    metrics.perDevice[device.id].push({
      t: t,
      ms: online ? device.latency : null,
      cpu: online ? device.cpu : null,
      mem: online ? device.mem : null,
      inMbps: online ? traffic.in : null,
      outMbps: online ? traffic.out : null
    });
    if (metrics.perDevice[device.id].length > MAX_SAMPLES) {
      metrics.perDevice[device.id] = metrics.perDevice[device.id].slice(-MAX_SAMPLES);
    }
    if (online && device.latency != null) { sum += device.latency; count++; }
  });

  metrics.avg.push({ t: t, ms: count ? Math.round((sum / count) * 10) / 10 : null });
  if (metrics.avg.length > MAX_SAMPLES) metrics.avg = metrics.avg.slice(-MAX_SAMPLES);

  saveMetrics(metrics);
}

/* Builds a lightweight SVG line chart (no external libraries) */
function svgLatencyChart(samples) {
  const points = (samples || []).filter((s) => s.ms != null && s.ms >= 0);
  if (points.length < 2) {
    return '<p class="chart-empty"><i class="fa-solid fa-chart-line mr-2"></i>Not enough data yet — press Refresh Status a few times to build the latency history.</p>';
  }

  const w = 640, h = 180, padL = 36, padR = 10, padT = 12, padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const maxV = Math.max(Math.ceil(Math.max(...points.map((s) => s.ms)) * 1.15), 10);
  const xAt = (i) => padL + (innerW * i) / (points.length - 1);
  const yAt = (v) => padT + innerH * (1 - v / maxV);

  const line = points
    .map((s, i) => (i === 0 ? "M" : "L") + xAt(i).toFixed(1) + "," + yAt(s.ms).toFixed(1))
    .join(" ");

  let grid = "";
  [0, 0.5, 1].forEach((f) => {
    const y = (padT + innerH * (1 - f)).toFixed(1);
    grid += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#1e293b" stroke-width="1"/>';
    grid += '<text x="' + (padL - 6) + '" y="' + (Number(y) + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#64748b">' + Math.round(maxV * f) + "</text>";
  });

  const dots = points
    .map((s, i) => '<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAt(s.ms).toFixed(1) + '" r="2.5" fill="#06b6d2"/>')
    .join("");

  const first = new Date(points[0].t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const last = new Date(points[points.length - 1].t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return `
    <svg viewBox="0 0 ${w} ${h}" class="latency-chart" role="img" aria-label="Latency history chart">
      ${grid}
      <path d="${line} L${(w - padR).toFixed(1)},${padT + innerH} L${padL},${padT + innerH} Z" fill="rgba(6,182,210,0.10)" stroke="none"/>
      <path d="${line}" fill="none" stroke="#06b6d2" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <text x="${padL}" y="${h - 6}" font-size="9" fill="#64748b">${first}</text>
      <text x="${w - padR}" y="${h - 6}" text-anchor="end" font-size="9" fill="#64748b">${last}</text>
    </svg>`;
}
/* ======================== Device management ======================== */

function updateDevice(id, data) {
  const devices = getDevices();
  const device = devices.find((d) => d.id === id);
  if (!device) return false;
  device.name = data.name;
  device.ip = data.ip;
  device.type = data.type;
  device.community = data.community;
  saveDevices(devices);
  addNotification("update", data.name + " details updated");
  return true;
}

/* Restores the original 5 sample devices + fresh metrics, interfaces,
   alerts & notifications. Users and the login session are kept. */
function resetDemoData() {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(METRICS_KEY);
  localStorage.removeItem(NOTIF_KEY);
  localStorage.removeItem(LAST_REFRESH_KEY);
  localStorage.removeItem(IFACE_KEY);       // interface sets are re-seeded
  localStorage.removeItem(ALERT_STATE_KEY);  // threshold alert memory
  localStorage.removeItem(THRESH_KEY);       // threshold rules → defaults
  localStorage.removeItem(LIVE_KEY);         // live polling back to "on"
  getDevices();          // re-seeds sample devices
  getMetrics();          // re-seeds metric history
  seedDemoNotifications();
}

/* ================== Device details & metrics page ================== */

function getQueryParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

function renderDeviceDetails(device) {
  setText("#dName", device.name);
  setText("#dHostname", hostnameFor(device.name));
  setText("#dIp", device.ip);
  setText("#dType", device.type);
  setText("#dCommunity", canViewCredentials() ? device.community : "••••••");
  setText("#dUptime", device.status === "online" ? formatUptime(device.uptimeMinutes) : "—");
  setText("#dLatency", device.status === "online" && device.latency != null ? device.latency + " ms" : "—");

  const badgeHolder = $("#dStatus");
  if (badgeHolder) badgeHolder.innerHTML = statusBadge(device.status);
  const typeIconHolder = $("#dTypeIcon");
  if (typeIconHolder) typeIconHolder.innerHTML = '<i class="' + typeIcon(device.type) + ' text-slate-400"></i>';

  const metrics = getMetrics();
  const series = (metrics.perDevice && metrics.perDevice[device.id]) || [];
  const chartEl = $("#dLatencyChart");
  if (chartEl) chartEl.innerHTML = svgLatencyChart(series);

  // Performance metrics & network interface sections (monitoring.js)
  renderPerformanceSection(device);
  renderInterfacesSection(device);
}

function initDeviceDetailsPage() {
  const id = getQueryParam("id");
  const device = getDevices().find((d) => d.id === id);

  if (!device) {
    $("#detailsNotFound").classList.remove("is-hidden");
    $("#detailsContent").classList.add("is-hidden");
    return;
  }

  // Show the device name in the page header
  const headerTitle = document.querySelector("main > header h1");
  if (headerTitle) headerTitle.textContent = device.name;

  renderDeviceDetails(device);

  // Pre-fill the edit form
  $("#deviceName").value = device.name;
  $("#deviceIp").value = device.ip;
  $("#deviceType").value = device.type;
  $("#snmpCommunity").value = device.community;

  // Live polling hook: refresh the visible details without rebuilding forms
  window.__c3Rerender = () => {
    const fresh = getDevices().find((d) => d.id === id);
    if (fresh) renderDeviceDetails(fresh);
  };

  // Interface up/down toggle (admin & operator only — buttons hidden for viewers)
  $("#ifaceTableBody")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-if-toggle]");
    if (!btn) return;
    toggleInterface(id, btn.dataset.ifToggle);
  });

  const fieldIds = Object.keys(FIELD_TO_KEY);
  fieldIds.forEach((fieldId) => {
    $("#" + fieldId)?.addEventListener("input", () => clearFieldError(fieldId));
  });

  $("#editDeviceForm").addEventListener("submit", (event) => {
    event.preventDefault();

    const data = {
      name: $("#deviceName").value.trim(),
      ip: $("#deviceIp").value.trim(),
      type: $("#deviceType").value,
      community: $("#snmpCommunity").value.trim()
    };

    const errors = validateDevice(data, id);
    let firstInvalid = null;

    fieldIds.forEach((fieldId) => {
      const message = errors[FIELD_TO_KEY[fieldId]];
      if (message) {
        showFieldError(fieldId, message);
        if (!firstInvalid) firstInvalid = $("#" + fieldId);
      } else {
        clearFieldError(fieldId);
      }
    });

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    updateDevice(id, data);
    showToast("Device updated successfully", "success");
    const updated = getDevices().find((d) => d.id === id);
    if (updated) renderDeviceDetails(updated);
    if (headerTitle) headerTitle.textContent = data.name;
  });

  $("#detailsRefreshBtn")?.addEventListener("click", () => {
    refreshStatuses();
    const fresh = getDevices().find((d) => d.id === id);
    if (fresh) renderDeviceDetails(fresh);
    showToast("Status refreshed", "success");
  });

  $("#detailsDeleteBtn")?.addEventListener("click", () => {
    if (confirm('Delete "' + device.name + '"? This removes the demo record from localStorage.')) {
      deleteDevice(id);
      window.location.href = "devices.html";
    }
  });
}
/* ======================== Report generation ========================
   Renders a printable monitoring report and exports CSV. SNMP
   credentials are intentionally excluded from every report output. */

function initReportsPage() {
  renderReport();

  $("#csvBtn")?.addEventListener("click", downloadReportCsv);
  $("#printBtn")?.addEventListener("click", () => window.print());
  $("#reportRefreshBtn")?.addEventListener("click", () => {
    refreshStatuses();
    renderReport();
    showToast("Report regenerated with fresh data", "success");
  });
}

function renderReport() {
  const devices = getDevices();
  const stats = getStats(devices);

  setText("#rGenerated", "Generated: " + new Date().toLocaleString());
  setText("#rTotal", stats.total);
  setText("#rOnline", stats.online);
  setText("#rOffline", stats.offline);
  setText("#rAvg", stats.avgLatency === null ? "—" : stats.avgLatency.toFixed(1) + " ms");

  const tbody = $("#reportTableBody");
  if (!tbody) return;

  if (!devices.length) {
    tbody.innerHTML = emptyTableRow(8, "No devices to report — add devices first.");
    return;
  }

  tbody.innerHTML = devices.map((device) => `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3.5 font-medium text-white">${esc(device.name)}</td>
      <td class="px-5 py-3.5"><code class="font-mono text-slate-300">${esc(device.ip)}</code></td>
      <td class="px-5 py-3.5 text-slate-300">${esc(device.type)}</td>
      <td class="px-5 py-3.5">${statusBadge(device.status)}</td>
      <td class="px-5 py-3.5 text-slate-300">${device.status === "online" ? formatUptime(device.uptimeMinutes) : "—"}</td>
      <td class="px-5 py-3.5">${latencyCell(device)}</td>
      <td class="px-5 py-3.5">${cpuCell(device)}</td>
      <td class="px-5 py-3.5">${device.status === "online" && device.mem != null ? device.mem + "%" : '<span class="text-slate-500">—</span>'}</td>
    </tr>`).join("");
}

/* Builds and downloads a CSV file of the current monitoring status */
function downloadReportCsv() {
  const devices = getDevices();
  const rows = [["Device Name", "IP Address", "Type", "Status", "Uptime", "Latency (ms)", "CPU (%)", "Memory (%)"]];

  devices.forEach((device) => {
    rows.push([
      device.name,
      device.ip,
      device.type,
      device.status,
      device.status === "online" ? formatUptime(device.uptimeMinutes) : "n/a",
      device.status === "online" && device.latency != null ? String(device.latency) : "n/a",
      device.status === "online" && device.cpu != null ? String(device.cpu) : "n/a",
      device.status === "online" && device.mem != null ? String(device.mem) : "n/a"
    ]);
  });

  const csv = rows
    .map((row) => row.map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }); // BOM helps Excel
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "c3-network-report-" + new Date().toISOString().slice(0, 10) + ".csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast("Report downloaded (CSV)", "success");
}
