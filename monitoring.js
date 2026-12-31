/* ============================================================
   C3 – Real-time alerts, network interface monitoring &
        performance metrics monitoring
   • Interfaces (IF-MIB style) simulated per device
   • CPU / memory / temperature tracked per device + history
   • Threshold-based alert engine with severity levels
   • Live polling loop (auto refresh every POLL_SECONDS)
   ============================================================ */

"use strict";

/* --------------------------- Constants --------------------------- */

const IFACE_KEY = "c3_interfaces";      // per-device interface lists
const THRESH_KEY = "c3_thresholds";     // alert threshold rules
const ALERT_STATE_KEY = "c3_alertState";// edge-triggered alert memory
const LIVE_KEY = "c3_live";             // live polling on/off
const POLL_SECONDS = 15;

const DEFAULT_THRESHOLDS = {
  latencyWarning: 60,  latencyCritical: 120,
  cpuWarning: 75,       cpuCritical: 90,
  memWarning: 80,       memCritical: 92
};

/* ------------------------ Small utilities ------------------------ */

function ifId() {
  return "if-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function randomMac() {
  const part = () => randInt(0, 255).toString(16).padStart(2, "0");
  return ("00:1b:" + part() + ":" + part() + ":" + part() + ":" + part()).toUpperCase();
}

/* Traffic formatter (Mbps / Gbps) */
function fmtTraffic(mbps) {
  if (mbps == null) return "—";
  if (mbps >= 1000) return (mbps / 1000).toFixed(1) + " Gbps";
  if (mbps >= 10) return Math.round(mbps) + " Mbps";
  return Math.round(mbps * 10) / 10 + " Mbps";
}

function fmtSpeed(mbps) {
  if (mbps == null) return "—";
  if (mbps >= 1000) return (mbps / 1000) + " Gbps";
  if (Number.isInteger(mbps)) return mbps + " Mbps";
  return mbps.toFixed(1) + " Mbps";
}

function colorForUtil(util) {
  if (util >= 80) return "bg-red-400";
  if (util >= 50) return "bg-amber-400";
  return "bg-emerald-400";
}

/* ================= Network interface monitoring ================== */

function generateInterfaces(device) {
  const mk = (name, label, speedMbps, duplex) => ({
    id: ifId(), name: name, label: label, speedMbps: speedMbps, duplex: duplex,
    mac: randomMac(), status: "up", adminEnabled: true, inMbps: 0, outMbps: 0
  });

  const list = device.type === "Router"
    ? [
        mk("GigabitEthernet0/0", "WAN uplink", 1000, "Full"),
        mk("GigabitEthernet0/1", "LAN core", 1000, "Full"),
        mk("Serial0/0/0", "WAN backup (T1)", 1.5, "—")
      ]
    : [
        mk("GigabitEthernet1/0/1", "Uplink to core", 1000, "Full"),
        mk("GigabitEthernet1/0/2", "Uplink (backup)", 1000, "Full"),
        mk("FastEthernet1/0/3", "Access port", 100, "Full"),
        mk("FastEthernet1/0/4", "Access port", 100, "Full"),
        mk("FastEthernet1/0/5", "Access port", 100, "Full"),
        mk("Vlan1", "Management SVI", 1000, "—")
      ];

  // Occasionally leave one physical port link-down for the demo
  if (Math.random() < 0.3) {
    const physical = list.filter((i) => i.label === "Access port" || i.label === "WAN backup (T1)");
    if (physical.length) physical[randInt(0, physical.length - 1)].status = "down";
  }

  list.forEach((iface) => jitterTraffic(iface));
  return list;
}

function loadInterfaces() {
  try {
    const raw = localStorage.getItem(IFACE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function saveInterfaces(map) {
  try {
    localStorage.setItem(IFACE_KEY, JSON.stringify(map));
  } catch (err) {
    console.error("Could not save interfaces:", err);
  }
}

function ensureDeviceInterfaces(device) {
  const map = loadInterfaces();
  if (!map[device.id]) {
    map[device.id] = generateInterfaces(device);
    saveInterfaces(map);
  }
  return map[device.id];
}

/* Ensures every registered device has an interface set */
function getInterfaces() {
  const map = loadInterfaces();
  getDevices().forEach((device) => {
    if (!map[device.id]) map[device.id] = generateInterfaces(device);
  });
  saveInterfaces(map);
  return map;
}

/* Simulates in/out traffic for an up interface */
function jitterTraffic(iface) {
  if (iface.status !== "up") {
    iface.inMbps = 0;
    iface.outMbps = 0;
    return;
  }
  const cap = iface.speedMbps || 100;
  const roll = Math.random();
  let util;
  if (cap >= 1000)      util = roll < 0.8 ? 0.04 + Math.random() * 0.35 : 0.40 + Math.random() * 0.40;
  else if (cap >= 100)  util = roll < 0.8 ? 0.06 + Math.random() * 0.50 : 0.55 + Math.random() * 0.35;
  else                  util = roll < 0.85 ? Math.random() * 0.70 : 0.70 + Math.random() * 0.25;

  const round1 = (v) => Math.round(v * 10) / 10;
  iface.inMbps = Math.max(0.1, round1(cap * util * (0.35 + Math.random() * 0.65)));
  iface.outMbps = Math.max(0.1, round1(cap * util * (0.35 + Math.random() * 0.65)));
}

/* Called on every refresh: jitters traffic and simulates link flaps */
function updateAllInterfaces(devices) {
  const map = getInterfaces();

  devices.forEach((device) => {
    if (!map[device.id]) map[device.id] = generateInterfaces(device);
    const list = map[device.id];

    if (device.status !== "online") {
      // Unreachable device → every link reports down
      list.forEach((iface) => {
        iface.status = "down";
        iface.inMbps = 0;
        iface.outMbps = 0;
      });
      return;
    }

    list.forEach((iface) => {
      if (!iface.adminEnabled) { iface.status = "down"; return; }
      const virtual = /^(Vlan|Loopback)/.test(iface.name); // virtual links never flap
      if (iface.status === "up") {
        if (!virtual && Math.random() < 0.05) iface.status = "down"; // occasional link failure
      } else if (!virtual && Math.random() < 0.4) {
        iface.status = "up"; // link recovers by itself
      }
      jitterTraffic(iface);
    });
  });

  saveInterfaces(map);
}

/* Total in/out traffic across a device's up interfaces */
function interfaceTrafficTotals(list) {
  return (list || []).reduce((acc, iface) => {
    if (iface.status === "up") {
      acc.in += iface.inMbps || 0;
      acc.out += iface.outMbps || 0;
    }
    return acc;
  }, { in: 0, out: 0 });
}

/* Admin/operator can administratively shut down / re-enable a port */
function toggleInterface(deviceId, ifIdToToggle) {
  const map = loadInterfaces();
  const iface = (map[deviceId] || []).find((i) => i.id === ifIdToToggle);
  if (!iface) return;
  const device = getDevices().find((d) => d.id === deviceId);

  if (iface.adminEnabled) {
    iface.adminEnabled = false;
    iface.status = "down";
    iface.inMbps = 0;
    iface.outMbps = 0;
    addNotification("iface", "Interface " + iface.name + " administratively shut down" + (device ? " on " + device.name : ""), "critical");
  } else {
    iface.adminEnabled = true;
    iface.status = "up";
    jitterTraffic(iface);
    addNotification("ifup", "Interface " + iface.name + " enabled" + (device ? " on " + device.name : ""), "info", { silent: true });
  }

  saveInterfaces(map);
  if (device) renderInterfacesSection(device);
}

function interfaceBadge(iface) {
  const up = iface.status === "up";
  return `<span class="badge ${up ? "badge-online" : "badge-offline"}"><span class="dot ${up ? "bg-emerald-400" : "bg-red-400"}"></span>${up ? "Up" : "Down"}</span>`;
}

/* Renders the interface table on the device details page */
function renderInterfacesSection(device) {
  const tbody = $("#ifaceTableBody");
  if (!tbody) return;

  const list = getInterfaces()[device.id] || [];
  const totals = interfaceTrafficTotals(list);
  const upCount = list.filter((i) => i.status === "up").length;
  const manage = canManageDevices();

  const totalsEl = $("#ifaceTotals");
  if (totalsEl) totalsEl.textContent = list.length + " interfaces · " + upCount + " up · ↓ " + fmtTraffic(totals.in) + " · ↑ " + fmtTraffic(totals.out);

  tbody.innerHTML = list.map((iface) => {
    const up = iface.status === "up";
    const util = up && iface.speedMbps ? clamp(Math.max(iface.inMbps, iface.outMbps) / iface.speedMbps * 100, 0, 100) : 0;
    return `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3">
        <div class="font-medium text-white">${esc(iface.name)}</div>
        <div class="text-xs text-slate-500 mt-0.5">${esc(iface.label || "")}${iface.adminEnabled ? "" : " · admin down"}</div>
      </td>
      <td class="px-5 py-3">${interfaceBadge(iface)}</td>
      <td class="px-5 py-3 text-slate-300 whitespace-nowrap">${fmtSpeed(iface.speedMbps)}</td>
      <td class="px-5 py-3 text-slate-400">${esc(iface.duplex || "—")}</td>
      <td class="px-5 py-3"><code class="font-mono text-xs text-slate-400">${esc(iface.mac)}</code></td>
      <td class="px-5 py-3">
        <div class="text-xs text-slate-300 whitespace-nowrap">
          <i class="fa-solid fa-arrow-down text-emerald-400 mr-1"></i>${fmtTraffic(iface.inMbps)}
          <i class="fa-solid fa-arrow-up text-cyan-400 ml-2 mr-1"></i>${fmtTraffic(iface.outMbps)}
        </div>
        <div class="meter mt-1.5 w-32"><div class="meter-fill ${colorForUtil(util)}" style="width:${Math.round(util)}%"></div></div>
      </td>
      <td class="px-5 py-3"><span class="font-medium ${util >= 80 ? "text-red-400" : util >= 50 ? "text-amber-400" : "text-emerald-400"}">${Math.round(util)}%</span></td>
      <td class="px-5 py-3 text-right">
        ${manage
          ? `<button type="button" class="btn btn-ghost btn-sm" data-if-toggle="${esc(iface.id)}">${iface.adminEnabled ? '<i class="fa-solid fa-power-off"></i> Shut down' : '<i class="fa-solid fa-play"></i> Enable'}</button>`
          : '<span class="text-slate-600 text-xs">—</span>'}
      </td>
    </tr>`;
  }).join("") || emptyTableRow(8, "No interfaces found for this device.");
}

/* ==================== Performance metrics ========================= */

/* Simulates CPU / memory / temperature readings for one device.
   Called from refreshStatuses() on every (manual or live) refresh. */
function updatePerformanceMetrics(device) {
  if (device.status !== "online") {
    device.cpu = null;
    device.mem = null;
    device.temp = null;
    return;
  }
  // Random walk with occasional CPU spikes (defaults also migrate old data)
  let cpu = device.cpu == null ? randInt(8, 55) : device.cpu;
  if (Math.random() < 0.08) cpu += randInt(20, 45);
  device.cpu = clamp(cpu + randInt(-10, 10), 2, 99);

  let mem = device.mem == null ? randInt(25, 65) : device.mem;
  device.mem = clamp(mem + randInt(-4, 6), 5, 97);

  device.temp = Math.round(28 + device.cpu * 0.4 + randInt(-2, 4));
}

/* ===================== Thresholds & alerts ======================= */

function getThresholds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(THRESH_KEY) || "{}");
    return Object.assign({}, DEFAULT_THRESHOLDS, parsed);
  } catch (err) {
    return Object.assign({}, DEFAULT_THRESHOLDS);
  }
}

function saveThresholds(thresholds) {
  try {
    localStorage.setItem(THRESH_KEY, JSON.stringify(thresholds));
  } catch (err) {
    console.error("Could not save thresholds:", err);
  }
}

/* "ok" | "warning" | "critical" for a metric reading */
function levelOf(value, warnAt, critAt) {
  if (value == null) return "ok";
  if (critAt != null && value >= critAt) return "critical";
  if (warnAt != null && value >= warnAt) return "warning";
  return "ok";
}

function loadAlertState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(ALERT_STATE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    return {};
  }
}

function saveAlertState(state) {
  try {
    localStorage.setItem(ALERT_STATE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error("Could not save alert state:", err);
  }
}

/* Threshold-based, edge-triggered alert evaluation. Alerts only fire
   when a metric *crosses* a threshold, so a device sitting at 95% CPU
   does not spam a new alert on every refresh. */
function evaluateAlerts(devices) {
  const th = getThresholds();
  const state = loadAlertState();
  const ifaces = getInterfaces();

  devices.forEach((device) => {
    const prev = state[device.id] || { cpu: "ok", mem: "ok", latency: "ok", ifDown: {} };
    const online = device.status === "online";

    /* CPU */
    const cpuLevel = online ? levelOf(device.cpu, th.cpuWarning, th.cpuCritical) : "ok";
    if (cpuLevel !== prev.cpu) {
      if (cpuLevel !== "ok") addNotification("cpu", device.name + " CPU at " + device.cpu + "%", cpuLevel);
      else if (prev.cpu === "critical" && online) addNotification("cpu", device.name + " CPU back to normal (" + device.cpu + "%)", "info", { silent: true });
    }
    prev.cpu = cpuLevel;

    /* Memory */
    const memLevel = online ? levelOf(device.mem, th.memWarning, th.memCritical) : "ok";
    if (memLevel !== prev.mem) {
      if (memLevel !== "ok") addNotification("mem", device.name + " memory at " + device.mem + "%", memLevel);
      else if (prev.mem === "critical" && online) addNotification("mem", device.name + " memory back to normal (" + device.mem + "%)", "info", { silent: true });
    }
    prev.mem = memLevel;

    /* Latency */
    const latLevel = online ? levelOf(device.latency, th.latencyWarning, th.latencyCritical) : "ok";
    if (latLevel !== prev.latency) {
      if (latLevel !== "ok") addNotification("latency", device.name + " latency " + device.latency + " ms", latLevel);
      else if (prev.latency === "critical" && online) addNotification("latency", device.name + " latency back to normal (" + device.latency + " ms)", "info", { silent: true });
    }
    prev.latency = latLevel;

    /* Interfaces going down / coming back up */
    (ifaces[device.id] || []).forEach((iface) => {
      const down = iface.adminEnabled && iface.status === "down";
      if (down && !prev.ifDown[iface.id]) {
        addNotification("iface", "Interface " + iface.name + " down on " + device.name, "critical");
      } else if (!down && prev.ifDown[iface.id]) {
        addNotification("ifup", "Interface " + iface.name + " is up on " + device.name, "info", { silent: true });
      }
      prev.ifDown[iface.id] = down;
    });

    state[device.id] = prev;
  });

  saveAlertState(state);
}

/* -------------------- Gauges & history chart --------------------- */

/* Hand-rolled SVG donut gauge (no external libraries) */
function svgGauge(valuePct, color, displayText) {
  const r = 42;
  const circumference = 2 * Math.PI * r;
  const pct = clamp(valuePct == null ? 0 : valuePct, 0, 100);
  const dash = (pct / 100) * circumference;
  return `
    <svg viewBox="0 0 110 110" class="gauge" role="img">
      <circle cx="55" cy="55" r="${r}" fill="none" stroke="#1e293b" stroke-width="10"/>
      <circle cx="55" cy="55" r="${r}" fill="none" stroke="${color}" stroke-width="10"
        stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${(circumference - dash).toFixed(1)}"
        transform="rotate(-90 55 55)"/>
      <text x="55" y="55" text-anchor="middle" dominant-baseline="central" font-size="20" font-weight="700" fill="#f1f5f9">${esc(displayText)}</text>
    </svg>`;
}

function gaugeCard(title, value, color, icon, displayText, hint) {
  const hintColor = value == null ? "text-slate-500"
    : value >= 90 ? "text-red-400" : value >= 75 ? "text-amber-400" : "text-slate-500";
  return `
    <div class="bg-slate-950/60 border border-slate-800 rounded-xl p-4 text-center">
      <p class="text-[11px] uppercase tracking-wider text-slate-500 flex items-center justify-center gap-1.5">
        <i class="${icon}"></i>${esc(title)}
      </p>
      <div class="mt-3">${svgGauge(value, color, displayText)}</div>
      <p class="text-[11px] ${hintColor} mt-2">${esc(hint)}</p>
    </div>`;
}

function cpuHint(v) {
  if (v == null) return "Device unreachable";
  if (v >= 90) return "Critical load";
  if (v >= 75) return "High load";
  if (v >= 40) return "Moderate load";
  return "Healthy";
}

function memHint(v) {
  if (v == null) return "Device unreachable";
  if (v >= 92) return "Memory pressure";
  if (v >= 80) return "High usage";
  return "Healthy";
}

function tempHint(v) {
  if (v == null) return "Device unreachable";
  if (v >= 60) return "Running hot";
  if (v >= 45) return "Warm";
  return "Normal";
}

/* Renders CPU / memory / temperature gauges + history chart
   on the device details page. */
function renderPerformanceSection(device) {
  const gaugesEl = $("#perfGauges");
  if (!gaugesEl) return;
  const online = device.status === "online";

  gaugesEl.innerHTML =
    gaugeCard("CPU Utilization", online ? device.cpu : null, "#22d3ee", "fa-solid fa-microchip", online ? device.cpu + "%" : "—", cpuHint(device.cpu)) +
    gaugeCard("Memory Usage", online ? device.mem : null, "#a78bfa", "fa-solid fa-memory", online ? device.mem + "%" : "—", memHint(device.mem)) +
    gaugeCard("Temperature", online ? device.temp : null, "#fbbf24", "fa-solid fa-temperature-half", online ? device.temp + "°C" : "—", tempHint(device.temp));

  const chartEl = $("#perfChart");
  if (chartEl) {
    const metrics = getMetrics();
    const series = (metrics.perDevice && metrics.perDevice[device.id]) || [];
    chartEl.innerHTML = svgPerfChart(series);
  }
}

/* Dual-line SVG chart: CPU (cyan) and memory (violet), 0–100% scale */
function svgPerfChart(samples) {
  const pts = (samples || []).filter((s) => s.cpu != null || s.mem != null);
  if (pts.length < 2) {
    return '<p class="chart-empty"><i class="fa-solid fa-chart-line mr-2"></i>Not enough performance history yet — press Refresh Status (or wait for live polling) a few times.</p>';
  }

  const w = 640, h = 180, padL = 32, padR = 10, padT = 18, padB = 22;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const xAt = (i) => padL + (innerW * i) / (pts.length - 1);
  const yAt = (v) => padT + innerH * (1 - v / 100);

  const buildPath = (key) => {
    let d = "", started = false;
    pts.forEach((s, i) => {
      if (s[key] == null) { started = false; return; }
      d += (started ? "L" : "M") + xAt(i).toFixed(1) + "," + yAt(s[key]).toFixed(1) + " ";
      started = true;
    });
    return d.trim();
  };

  let grid = "";
  [0, 50, 100].forEach((v) => {
    const y = yAt(v).toFixed(1);
    grid += '<line x1="' + padL + '" y1="' + y + '" x2="' + (w - padR) + '" y2="' + y + '" stroke="#1e293b" stroke-width="1"/>';
    grid += '<text x="' + (padL - 6) + '" y="' + (Number(y) + 3) + '" text-anchor="end" font-size="9" fill="#64748b">' + v + '</text>';
  });

  const first = new Date(pts[0].t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const last = new Date(pts[pts.length - 1].t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return `
    <svg viewBox="0 0 ${w} ${h}" class="latency-chart" role="img" aria-label="CPU and memory history chart">
      ${grid}
      <path d="${buildPath("mem")}" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="${buildPath("cpu")}" fill="none" stroke="#22d3ee" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${(w - 150).toFixed(1)}" cy="8" r="4" fill="#22d3ee"/><text x="${(w - 142).toFixed(1)}" y="11" font-size="9" fill="#94a3b8">CPU %</text>
      <circle cx="${(w - 90).toFixed(1)}" cy="8" r="4" fill="#a78bfa"/><text x="${(w - 82).toFixed(1)}" y="11" font-size="9" fill="#94a3b8">Memory %</text>
      <text x="${padL}" y="${h - 6}" font-size="9" fill="#64748b">${first}</text>
      <text x="${w - padR}" y="${h - 6}" text-anchor="end" font-size="9" fill="#64748b">${last}</text>
    </svg>`;
}

/* ================== Dashboard summary cards ======================= */

/* "Interface Health" card on the dashboard */
function renderInterfaceHealthCard() {
  const el = $("#ifaceHealthCard");
  if (!el) return;

  const devices = getDevices();
  const ifaces = getInterfaces();
  let total = 0, up = 0, totalIn = 0, totalOut = 0;
  const busiest = [];

  devices.forEach((device) => {
    (ifaces[device.id] || []).forEach((iface) => {
      total++;
      const util = iface.status === "up" && iface.speedMbps
        ? clamp(Math.max(iface.inMbps, iface.outMbps) / iface.speedMbps * 100, 0, 100)
        : 0;
      if (iface.status === "up") {
        up++;
        totalIn += iface.inMbps || 0;
        totalOut += iface.outMbps || 0;
        busiest.push({ device: device, iface: iface, util: util });
      }
    });
  });

  const down = total - up;
  const upPct = total ? Math.round((up / total) * 100) : 0;
  const top = busiest.sort((a, b) => b.util - a.util).slice(0, 3);

  el.innerHTML = `
    <div class="grid grid-cols-3 gap-4 text-center">
      <div><p class="text-2xl font-bold text-white">${total}</p><p class="text-[11px] uppercase tracking-wider text-slate-500 mt-1">Interfaces</p></div>
      <div><p class="text-2xl font-bold text-emerald-400">${up}</p><p class="text-[11px] uppercase tracking-wider text-slate-500 mt-1">Up</p></div>
      <div><p class="text-2xl font-bold ${down ? "text-red-400" : "text-slate-400"}">${down}</p><p class="text-[11px] uppercase tracking-wider text-slate-500 mt-1">Down</p></div>
    </div>
    <div class="mt-5">
      <div class="flex justify-between text-[11px] text-slate-500 mb-1"><span>Link availability</span><span>${upPct}%</span></div>
      <div class="meter"><div class="meter-fill ${upPct >= 90 ? "bg-emerald-400" : upPct >= 70 ? "bg-amber-400" : "bg-red-400"}" style="width:${upPct}%"></div></div>
      <p class="text-[11px] text-slate-500 mt-2">
        <i class="fa-solid fa-arrow-down text-emerald-400 mr-1"></i>${fmtTraffic(totalIn)}
        <i class="fa-solid fa-arrow-up text-cyan-400 ml-2 mr-1"></i>${fmtTraffic(totalOut)} aggregate traffic
      </p>
    </div>
    <div class="mt-5 pt-4 border-t border-slate-800 space-y-2.5">
      <p class="text-[11px] uppercase tracking-wider text-slate-500">Busiest interfaces</p>
      ${top.length ? top.map((b) => `
        <div class="flex items-center gap-3 text-xs">
          <i class="fa-solid fa-ethernet text-slate-500 w-4 text-center"></i>
          <span class="flex-1 min-w-0 truncate text-slate-300" title="${esc(b.iface.name)} on ${esc(b.device.name)}">${esc(b.iface.name)} <span class="text-slate-500">· ${esc(b.device.name)}</span></span>
          <span class="w-24 meter"><span class="meter-fill ${colorForUtil(b.util)}" style="width:${Math.min(100, Math.round(b.util))}%"></span></span>
          <span class="w-10 text-right text-slate-400">${Math.round(b.util)}%</span>
        </div>`).join("")
      : '<p class="text-xs text-slate-600">No active interfaces right now</p>'}
    </div>`;
}

/* "Performance Snapshot" card on the dashboard */
function renderPerformanceCard() {
  const el = $("#perfSnapshot");
  if (!el) return;

  const devices = getDevices().filter((d) => d.status === "online");
  const th = getThresholds();
  const avg = (key) => devices.length
    ? devices.reduce((sum, d) => sum + (d[key] || 0), 0) / devices.length
    : null;

  const avgCpu = avg("cpu");
  const avgMem = avg("mem");
  const avgTemp = avg("temp");
  const cpuHot = devices.filter((d) => (d.cpu || 0) >= th.cpuWarning).length;
  const hottest = devices.slice().sort((a, b) => (b.cpu || 0) - (a.cpu || 0))[0];

  const bar = (label, value, colorCls, rightText) => value == null
    ? `<p class="text-xs text-slate-500">${esc(label)}: no online devices to measure</p>`
    : `
    <div>
      <div class="flex justify-between text-[11px] text-slate-500 mb-1">
        <span>${esc(label)}</span><span class="text-slate-300 font-medium">${esc(rightText)}</span>
      </div>
      <div class="meter"><div class="meter-fill ${colorCls}" style="width:${clamp(Math.round(value), 0, 100)}%"></div></div>
    </div>`;

  el.innerHTML = `
    <div class="space-y-4">
      ${bar("Average CPU load", avgCpu, colorForUtil(avgCpu), Math.round(avgCpu) + "% · " + (cpuHot ? cpuHot + " above " + th.cpuWarning + "%" : "all healthy"))}
      ${bar("Average memory usage", avgMem, colorForUtil(avgMem), Math.round(avgMem) + "%")}
      ${bar("Average temperature", avgTemp, avgTemp >= 60 ? "bg-red-400" : avgTemp >= 45 ? "bg-amber-400" : "bg-emerald-400", Math.round(avgTemp) + "°C")}
    </div>
    <div class="mt-5 pt-4 border-t border-slate-800 text-xs text-slate-500">
      <i class="fa-solid fa-fire text-amber-400 mr-1.5"></i>Hottest device:
      <span class="text-slate-300 font-medium">${hottest ? esc(hottest.name) : "—"}</span>
      ${hottest && hottest.cpu != null ? '<span class="text-slate-500"> (' + hottest.cpu + "% CPU)</span>" : ""}
    </div>`;
}

/* ==================== Real-time live polling =====================
   A single background timer per page: when "Live" is enabled it
   refreshes statuses, metrics and interfaces every POLL_SECONDS and
   re-renders the current page, so alerts arrive in real time. */

function isLiveEnabled() {
  return localStorage.getItem(LIVE_KEY) !== "off";
}

function setLive(enabled) {
  localStorage.setItem(LIVE_KEY, enabled ? "on" : "off");
  updateLiveToggle();
  showToast(enabled ? "Live polling resumed (every " + POLL_SECONDS + "s)" : "Live polling paused", "info");
}

/* Syncs the #liveToggle button state (dashboard + alerts page) */
function updateLiveToggle() {
  const btn = $("#liveToggle");
  if (!btn) return;
  const on = isLiveEnabled();
  const dot = $("#liveDot");
  const label = $("#liveLabel");
  if (dot) dot.className = "live-dot " + (on ? "on" : "off");
  if (label) label.textContent = on ? "Live · " + POLL_SECONDS + "s" : "Paused";
  btn.title = on ? "Live polling active — click to pause" : "Live polling paused — click to resume";
}

/* Starts the shared polling loop (idempotent across pages) */
function startLivePolling() {
  if (window.__c3LiveTimer) return;
  window.__c3LiveTimer = window.setInterval(() => {
    if (!isLiveEnabled()) return;
    refreshStatuses();
    if (typeof window.__c3Rerender === "function") window.__c3Rerender();
  }, POLL_SECONDS * 1000);
}

/* ==================== Alerts Center page ========================= */

let __alertSeverityFilter = "all";

function renderAlertsView() {
  const tbody = $("#alertTableBody");
  if (!tbody) return;

  const all = loadNotifications();
  const query = ($("#alertSearch")?.value || "").trim().toLowerCase();

  const counts = {
    critical: all.filter((n) => n.severity === "critical").length,
    warning: all.filter((n) => n.severity === "warning").length,
    info: all.filter((n) => (n.severity || "info") === "info").length,
    unread: all.filter((n) => !n.read).length
  };

  const statsEl = $("#alertStats");
  if (statsEl) statsEl.innerHTML = `
    <span class="sev sev-critical"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${counts.critical} critical</span>
    <span class="sev sev-warning"><i class="fa-solid fa-exclamation mr-1"></i>${counts.warning} warning</span>
    <span class="sev sev-info"><i class="fa-solid fa-circle-info mr-1"></i>${counts.info} info</span>
    <span class="sev sev-unread"><i class="fa-solid fa-envelope mr-1"></i>${counts.unread} unread</span>`;

  const items = all.filter((n) => {
    const sev = n.severity || "info";
    if (__alertSeverityFilter !== "all" && sev !== __alertSeverityFilter) return false;
    if (query && !String(n.message).toLowerCase().includes(query)) return false;
    return true;
  });

  if (!items.length) {
    tbody.innerHTML = emptyTableRow(4, "No alerts match the current filter.");
    return;
  }

  tbody.innerHTML = items.map((n) => {
    const meta = NOTIF_ICONS[n.kind] || NOTIF_ICONS.info;
    const sev = n.severity || "info";
    return `
    <tr class="hover:bg-slate-800/40 transition-colors">
      <td class="px-5 py-3"><span class="sev sev-${sev}">${sev}</span></td>
      <td class="px-5 py-3">
        <div class="flex items-start gap-3">
          <span class="notif-icon ${meta.cls}"><i class="${meta.icon}"></i></span>
          <span class="text-sm text-slate-200 leading-snug">${esc(n.message)}</span>
        </div>
      </td>
      <td class="px-5 py-3 text-slate-400 whitespace-nowrap">${timeAgo(n.time)}</td>
      <td class="px-5 py-3">${n.read ? '<span class="text-slate-600 text-xs">Read</span>' : '<span class="sev sev-unread">New</span>'}</td>
    </tr>`;
  }).join("");
}

/* Threshold rules form (admin / operator only — gated in HTML) */
function initThresholdForm() {
  const form = $("#thresholdForm");
  if (!form) return;

  const ids = {
    latencyWarning: "#thLatencyWarn", latencyCritical: "#thLatencyCrit",
    cpuWarning: "#thCpuWarn", cpuCritical: "#thCpuCrit",
    memWarning: "#thMemWarn", memCritical: "#thMemCrit"
  };
  const th = getThresholds();
  Object.keys(ids).forEach((key) => {
    const el = $(ids[key]);
    if (el) el.value = th[key];
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const next = {};
    Object.keys(ids).forEach((key) => { next[key] = Number($(ids[key]).value); });

    const bad = Object.values(next).some((v) => !Number.isFinite(v) || v <= 0)
      || next.latencyWarning >= next.latencyCritical || next.latencyCritical > 1000
      || next.cpuWarning >= next.cpuCritical || next.cpuCritical > 100
      || next.memWarning >= next.memCritical || next.memCritical > 100;

    if (bad) {
      showToast("Invalid rules: warning must be below critical and within range.", "error");
      return;
    }
    saveThresholds(next);
    showToast("Alert rules saved — applied on the next refresh", "success");
  });
}

function initAlertsPage() {
  renderAlertsView();

  $("#alertSearch")?.addEventListener("input", renderAlertsView);

  $$(".sev-filter").forEach((btn) => {
    btn.addEventListener("click", () => {
      __alertSeverityFilter = btn.dataset.sev || "all";
      $$(".sev-filter").forEach((b) => b.classList.toggle("active", b === btn));
      renderAlertsView();
    });
  });

  $("#alertMarkRead")?.addEventListener("click", () => {
    const items = loadNotifications();
    items.forEach((n) => { n.read = true; });
    saveNotifications(items);
    renderAlertsView();
    renderNotifications();
    showToast("All alerts marked as read", "success");
  });

  $("#alertClearAll")?.addEventListener("click", () => {
    if (!confirm("Clear the entire alert history?")) return;
    saveNotifications([]);
    renderAlertsView();
    renderNotifications();
  });

  $("#liveToggle")?.addEventListener("click", () => setLive(!isLiveEnabled()));
  updateLiveToggle();
  initThresholdForm();

  window.__c3Rerender = renderAlertsView;
}







