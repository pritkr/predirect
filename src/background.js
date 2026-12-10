/* Predirect background service worker.
 * Builds declarativeNetRequest rules from src/instances.js, stores settings in
 * chrome.storage.sync and keeps rules in sync with permissions.
 */
if (typeof importScripts === "function" && !globalThis.PredirectLib) {
  importScripts("instances.js", "lib.js");
}

const api = globalThis.browser || chrome;
const L = globalThis.PredirectLib;
const ALL_RULE_IDS = L.ALL_RULE_IDS;
const REFRESH_ALARM = "refreshRulesAlarm";

let installIdPromise = null;
let applyChain = Promise.resolve();

function getInstallId() {
  if (!installIdPromise) {
    installIdPromise = (async () => {
      const stored = await api.storage.local.get("installId");
      if (stored.installId) return stored.installId;
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
      await api.storage.local.set({ installId: id });
      return id;
    })().catch((error) => {
      installIdPromise = null;
      throw error;
    });
  }
  return installIdPromise;
}

async function getInstallIdSafe() {
  try {
    return await getInstallId();
  } catch (error) {
    console.warn("Predirect: install ID unavailable, using a stable fallback", error);
    return "install";
  }
}

async function getState() {
  const [saved, installId] = await Promise.all([api.storage.sync.get(["redirectServices", "customInstances"]), getInstallIdSafe()]);
  return { saved, installId };
}

async function dynamicRuleIds() {
  try {
    if (api.declarativeNetRequest.getDynamicRules) {
      const rules = await api.declarativeNetRequest.getDynamicRules();
      return rules.map((rule) => rule.id);
    }
  } catch (error) {
    console.warn("Predirect: could not read existing dynamic rules", error);
  }
  return [];
}

async function dynamicRuleCount() {
  try {
    if (!api.declarativeNetRequest.getDynamicRules) return null;
    const rules = await api.declarativeNetRequest.getDynamicRules();
    return rules.length;
  } catch {
    return null;
  }
}

async function markPending(pending) {
  try {
    const stored = await api.storage.local.get("lastApply");
    await api.storage.local.set({ lastApply: Object.assign({}, stored.lastApply || {}, { pending }) });
  } catch (error) {
    console.warn("Predirect: could not persist apply state", error);
  }
}

async function replaceRules(rules) {
  const existing = await dynamicRuleIds();
  const removeRuleIds = [...new Set([...existing, ...ALL_RULE_IDS])];
  try {
    await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: rules });
    return { ok: true, applied: rules.length };
  } catch (error) {
    console.error("Predirect: rule batch rejected, retrying individually", error);
    await markPending(true);
    let completed = false;
    let fullyApplied = false;
    try {
      await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
      const applied = [];
      const failed = [];
      for (const rule of rules) {
        try {
          await api.declarativeNetRequest.updateDynamicRules({ addRules: [rule] });
          applied.push(rule);
        } catch (ruleError) {
          failed.push({ id: rule.id, error: String(ruleError && ruleError.message ? ruleError.message : ruleError) });
        }
      }
      completed = true;
      fullyApplied = failed.length === 0;
      // A partial apply is not final: leave it pending so the next alarm,
      // startup or refresh retries the rejected rules instead of caching them.
      return { ok: applied.length === rules.length, applied: applied.length, failed, pending: failed.length > 0 };
    } catch (fallbackError) {
      return { ok: false, applied: 0, pending: true, failed: [{ id: 0, error: String(fallbackError && fallbackError.message ? fallbackError.message : fallbackError) }] };
    } finally {
      // Only a fully applied set clears the pending marker. Clearing it after
      // a partial apply would let a crash before the status write cache the
      // incomplete set as final.
      if (completed && fullyApplied) await markPending(false);
    }
  }
}

/**
 * Drop optional host permissions for services the user turned off. Revoking is
 * safe after the rules are replaced; re-enabling a service prompts again.
 */
async function pruneHostPermissions(required) {
  if (!api.permissions || typeof api.permissions.remove !== "function") return [];
  let optional = [];
  try {
    optional = (api.runtime.getManifest() || {}).optional_host_permissions || [];
  } catch {
    return [];
  }
  if (!optional.length) return [];
  let granted = [];
  try {
    const all = await api.permissions.getAll();
    granted = (all && all.origins) || [];
  } catch (error) {
    console.warn("Predirect: could not read granted host permissions", error);
    return [];
  }
  const allowed = new Set(optional);
  const needed = new Set(required);
  const obsolete = granted.filter((origin) => allowed.has(origin) && !needed.has(origin));
  if (!obsolete.length) return [];
  try {
    await api.permissions.remove({ origins: obsolete });
    return obsolete;
  } catch (error) {
    console.warn("Predirect: could not revoke unused host permissions", error);
    return [];
  }
}

async function permissionState(services) {
  const state = {};
  for (const [key, svc] of Object.entries(L.SERVICES)) {
    if (!services[key]) {
      state[key] = true;
      continue;
    }
    try {
      state[key] = await api.permissions.contains({ origins: svc.origins });
    } catch (error) {
      // Rules without host access are inert; do not delete a working rule set
      // because of a transient permissions API failure.
      console.warn("Predirect: could not check permission for " + key, error);
      state[key] = true;
    }
  }
  return state;
}

function fingerprintFor(settings, permissions, installId, day) {
  let version = "";
  try { version = api.runtime.getManifest().version; } catch {}
  return L.hash(JSON.stringify({
    services: settings.redirectServices,
    custom: settings.customInstances,
    permissions,
    installId,
    day,
    // Dynamic rules survive extension updates, so a new build or refreshed
    // instance data must invalidate the cached fingerprint even when the rule
    // count happens to be unchanged. Hash the payload: checkedAt is date-only,
    // so two regenerations on the same day would otherwise look identical.
    version,
    data: L.hash(JSON.stringify(L.DATA.services || {})),
  }));
}

async function runApply(reason) {
  try {
    const { saved, installId } = await getState();
    const settings = L.mergeSettings(saved);
    const permissions = await permissionState(settings.redirectServices);
    const effective = Object.assign({}, settings.redirectServices);
    const warnings = [];
    for (const key of L.SERVICE_KEYS) {
      if (effective[key] && !permissions[key]) {
        effective[key] = false;
        warnings.push(L.SERVICES[key].name + ": site access is not granted");
      }
    }

    const day = L.dayKey();
    const fingerprint = fingerprintFor(settings, permissions, installId, day);
    const local = await api.storage.local.get("lastApply");
    const previous = local.lastApply || null;
    if (previous && !previous.pending && previous.fingerprint === fingerprint) {
      const count = await dynamicRuleCount();
      if (count === null || count === previous.rules) return previous;
    }

    const built = L.buildRules(effective, settings.customInstances, { seed: installId, date: new Date() });
    const result = await replaceRules(built.rules);
    const required = L.requiredOrigins(L.SERVICE_KEYS.filter((key) => effective[key]));
    // A permission grant can arrive before the settings write that enabled the
    // service; pruning here would revoke the permission that was just granted.
    const revoked = reason === "permissions-added" ? [] : await pruneHostPermissions(required);
    const status = {
      at: new Date().toISOString(),
      reason: reason || "refresh",
      ok: Boolean(result.ok),
      day,
      rules: result.applied,
      warnings: warnings.concat(built.warnings),
      failed: result.failed || [],
      fingerprint,
      pending: Boolean(result.pending),
      instances: built.used,
      revoked,
    };
    await api.storage.local.set({ lastApply: status });
    if (status.ok) console.log("Predirect: rules applied", status.rules, status.day);
    else console.warn("Predirect: rule application incomplete", status.failed);
    return status;
  } catch (error) {
    const status = {
      at: new Date().toISOString(),
      reason: reason || "refresh",
      ok: false,
      error: String(error && error.message ? error.message : error),
    };
    try { await api.storage.local.set({ lastApply: status }); } catch {}
    console.error("Predirect: rules could not be applied", error);
    return status;
  }
}

/** Serialize applies so a slow alarm cannot overwrite newer popup settings. */
function applyRules(reason) {
  const run = () => runApply(reason);
  const next = applyChain.then(run, run);
  applyChain = next.then(() => undefined, () => undefined);
  return next;
}

async function ensureAlarm() {
  const alarm = await api.alarms.get(REFRESH_ALARM);
  if (alarm && alarm.periodInMinutes === 1440) return;
  if (alarm && typeof api.alarms.clear === "function") await api.alarms.clear(REFRESH_ALARM);
  const now = new Date();
  const next = new Date(now.getTime());
  next.setUTCHours(24, 0, 0, 0);
  const delay = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60000));
  await api.alarms.create(REFRESH_ALARM, { delayInMinutes: delay, periodInMinutes: 1440 });
}

async function getStatus() {
  const [local, syncData] = await Promise.all([api.storage.local.get(["lastApply", "installId"]), api.storage.sync.get(["redirectServices", "customInstances"])]);
  const settings = L.mergeSettings(syncData);
  const enabledKeys = Object.keys(settings.redirectServices).filter((key) => settings.redirectServices[key]);
  const missing = new Set();
  for (const key of enabledKeys) {
    const svc = L.SERVICES[key];
    if (!svc) continue;
    try {
      const granted = await api.permissions.contains({ origins: svc.origins });
      if (!granted) for (const origin of svc.origins) missing.add(origin);
    } catch {
      for (const origin of svc.origins) missing.add(origin);
    }
  }
  return {
    version: api.runtime.getManifest().version,
    checkedAt: L.DATA.checkedAt,
    settings,
    permissionsGranted: missing.size === 0,
    missingOrigins: [...missing],
    lastApply: local.lastApply || null,
  };
}

async function updateOptions(message) {
  const stored = await api.storage.sync.get(["redirectServices", "customInstances"]);
  const merged = L.mergeSettings(stored);
  const requestedServices = message.redirectServices;
  if (requestedServices && typeof requestedServices === "object" && !Array.isArray(requestedServices)) {
    for (const key of L.SERVICE_KEYS) {
      if (typeof requestedServices[key] === "boolean") merged.redirectServices[key] = requestedServices[key];
    }
  }
  const requestedCustom = message.customInstances;
  const rejected = [];
  if (requestedCustom && typeof requestedCustom === "object" && !Array.isArray(requestedCustom)) {
    for (const [key, svc] of Object.entries(L.SERVICES)) {
      const raw = requestedCustom[svc.customKey];
      if (typeof raw !== "string") continue;
      if (!raw.trim()) {
        merged.customInstances[svc.customKey] = "";
        continue;
      }
      const normalized = L.normalizeCustom(raw);
      if (normalized) {
        merged.customInstances[svc.customKey] = normalized;
      } else {
        // Never persist a credential-bearing URL, and never silently fall back
        // to a public instance when the user asked for a custom one.
        merged.customInstances[svc.customKey] = L.INVALID_CUSTOM;
        merged.redirectServices[key] = false;
        rejected.push(key);
      }
    }
  }
  await api.storage.sync.set(merged);
  const status = await applyRules("options");
  if (rejected.length && status) {
    status.warnings = (status.warnings || []).concat(
      rejected.map((key) => L.SERVICES[key].name + ": custom instance is invalid and the service was turned off")
    );
    try {
      const local = await api.storage.local.get("lastApply");
      await api.storage.local.set({ lastApply: Object.assign({}, local.lastApply || {}, status) });
    } catch {}
  }
  return { ok: status.ok !== false, status };
}

function respondWith(sendResponse, promise) {
  promise.then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
  });
  return true;
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;
  if (sender && sender.id && api.runtime.id && sender.id !== api.runtime.id) return false;
  if (message.type === "updateOptions") return respondWith(sendResponse, updateOptions(message));
  if (message.type === "refreshRules") return respondWith(sendResponse, applyRules("refresh").then((status) => ({ ok: status.ok !== false, status })));
  if (message.type === "getStatus") return respondWith(sendResponse, getStatus().then((status) => ({ ok: true, status })));
  return false;
});

function runSafely(label, promise) {
  Promise.resolve(promise).catch((error) => console.error("Predirect: " + label + " failed", error));
}

api.runtime.onInstalled.addListener((details) => {
  const reason = (details && details.reason) || "unknown";
  if (reason === "install" && api.tabs && api.tabs.create) {
    runSafely("onboarding tab", api.tabs.create({ url: api.runtime.getURL("onboarding.html") }));
  }
  runSafely("installed rules", applyRules("installed:" + reason));
  runSafely("installed alarm", ensureAlarm());
});

api.runtime.onStartup.addListener(() => {
  runSafely("startup rules", applyRules("startup"));
  runSafely("startup alarm", ensureAlarm());
});

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === REFRESH_ALARM) runSafely("alarm rules", applyRules("alarm"));
});

if (api.permissions && api.permissions.onAdded) {
  api.permissions.onAdded.addListener(() => runSafely("permission added", applyRules("permissions-added")));
}
if (api.permissions && api.permissions.onRemoved) {
  api.permissions.onRemoved.addListener(() => runSafely("permission removed", applyRules("permissions-removed")));
}
if (api.storage && api.storage.onChanged) {
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (!changes || (!changes.redirectServices && !changes.customInstances)) return;
    runSafely("synced settings", applyRules("storage-changed"));
  });
}

runSafely("load rules", applyRules("load"));
runSafely("load alarm", ensureAlarm());
