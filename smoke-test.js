/* Temporary functional smoke test for the new features (Node.js).
   Stubs just enough of the browser environment to exercise the
   RBAC, alert-engine, interface & performance-metric logic. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const store = {};
const sandbox = {
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  },
  window: { location: { href: "", replace: () => {} }, setInterval: () => 1, clearInterval: () => {} },
  document: {
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    body: { dataset: { page: "test" }, appendChild: () => {} },
    createElement: () => ({ classList: { add: () => {}, remove: () => {}, toggle: () => {} }, style: {} })
  },
  confirm: () => true,
  console: console,
  URLSearchParams: URLSearchParams,
  Blob: class {}, URL: { createObjectURL: () => "", revokeObjectURL: () => {} }
};
vm.createContext(sandbox);

const base = path.join(__dirname);
for (const file of ["js/auth.js", "js/monitoring.js", "js/app.js"]) {
  vm.runInContext(fs.readFileSync(path.join(base, file), "utf8"), sandbox, { filename: file });
}

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log("PASS  " + name); }
  else { failed++; console.log("FAIL  " + name); }
}

/* ---- RBAC ---- */
check("seeds 3 default users", sandbox.getUsers().length === 3);
check("valid admin login", sandbox.login("admin", "admin123").ok === true);
check("valid operator login", sandbox.login("operator", "operator123").ok === true);
check("wrong password rejected", sandbox.login("admin", "nope").ok === false);
check("unknown user rejected", sandbox.login("ghost", "admin123").ok === false);
check("currentUser is operator", sandbox.currentUser().role === "operator");
check("operator can manage devices", sandbox.hasPermission("manage-devices") === true);
check("operator cannot manage users", sandbox.hasPermission("manage-users") === false);
check("operator can view credentials", sandbox.hasPermission("view-credentials") === true);
sandbox.login("viewer", "viewer123");
check("viewer cannot manage devices", sandbox.hasPermission("manage-devices") === false);
check("viewer cannot view credentials", sandbox.hasPermission("view-credentials") === false);
sandbox.login("admin", "admin123");

/* ---- alerts / notifications ---- */
sandbox.saveNotifications([]);
sandbox.addNotification("cpu", "Core Router 01 CPU at 95%", "critical", { silent: true });
sandbox.addNotification("iface", "Interface Gi0/0 down on Core Router 01", "critical", { silent: true });
const notifs = sandbox.loadNotifications();
check("notifications have severity", notifs[0].severity === "critical" && notifs[1].severity === "critical");
sandbox.addNotification("bogus", "x", "info", { silent: true });
check("unknown kind falls back to info", sandbox.loadNotifications()[0].kind === "info");

/* ---- thresholds & levels ---- */
const th = sandbox.getThresholds();
check("default thresholds merged", th.cpuCritical === 90 && th.latencyWarning === 60);
check("levelOf critical", sandbox.levelOf(95, 75, 90) === "critical");
check("levelOf warning", sandbox.levelOf(80, 75, 90) === "warning");
check("levelOf ok", sandbox.levelOf(10, 75, 90) === "ok");
check("levelOf null ok", sandbox.levelOf(null, 75, 90) === "ok");

/* ---- SMOKE-PART2 ---- */
