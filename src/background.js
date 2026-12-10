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

function getInstallId() {
  if (!installIdPromise) {
    installIdPromise = (async () => {
      const stored = await api.storage.local.get("installId");
      if (stored.installId) return stored.installId;
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
      await api.storage.local.set({ installId: id });
      return id;
    })();
  }
  return installIdPromise;
}

async function getState() {
  const [saved, installId] = await Promise.all([api.storage.sync.get(["redirectServices", "customInstances"]), getInstallId()]);
  return { saved, installId };
}

async function replaceRules(rules) {
  try {
    await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ALL_RULE_IDS, addRules: rules });
    return { ok: true, applied: rules.length };
  } catch (error) {
    console.error("Predirect: rule batch rejected, retrying individually", error);
    await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ALL_RULE_IDS });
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
    return { ok: applied.length > 0, applied: applied.length, failed };
  }
}

async function applyRules(reason) {
  const { saved, installId } = await getState();
  const settings = L.mergeSettings(saved);
  const built = L.buildRules(settings.redirectServices, settings.customInstances, { seed: installId, date: new Date() });
  const result = await replaceRules(built.rules);
  const status = {
    at: new Date().toISOString(),
    reason: reason || "refresh",
    day: L.dayKey(),
    rules: result.applied,
    warnings: built.warnings,
    instances: Object.fromEntries(Object.entries(built.used).map(([key, instance]) => [key, instance.host])),
    failed: result.failed || [],
  };
  await api.storage.local.set({ lastApply: status });
  console.log("Predirect: rules applied", status);
  return status;
}

async function ensureAlarm() {
  const alarm = await api.alarms.get(REFRESH_ALARM);
  if (!alarm) {
    await api.alarms.create(REFRESH_ALARM, { delayInMinutes: 10, periodInMinutes: 360 });
  }
}

async function getStatus() {
  const [local, syncData] = await Promise.all([api.storage.local.get(["lastApply", "installId"]), api.storage.sync.get(["redirectServices", "customInstances"])]);
  const settings = L.mergeSettings(syncData);
  const required = L.requiredOrigins(
    Object.keys(settings.redirectServices).filter((key) => settings.redirectServices[key])
  );
  const granted = required.length ? await api.permissions.contains({ origins: required }) : true;
  return {
    version: api.runtime.getManifest().version,
    checkedAt: L.DATA.checkedAt,
    settings,
    permissionsGranted: granted,
    missingOrigins: granted ? [] : required,
    lastApply: local.lastApply || null,
  };
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;
  if (message.type === "updateOptions") {
    const redirectServices = message.redirectServices && typeof message.redirectServices === "object" ? message.redirectServices : {};
    const customInstances = message.customInstances && typeof message.customInstances === "object" ? message.customInstances : {};
    (async () => {
      await api.storage.sync.set({ redirectServices, customInstances });
      const status = await applyRules("options");
      sendResponse({ ok: true, status });
    })();
    return true;
  }
  if (message.type === "refreshRules") {
    (async () => sendResponse({ ok: true, status: await applyRules("refresh") }))();
    return true;
  }
  if (message.type === "getStatus") {
    (async () => sendResponse({ ok: true, status: await getStatus() }))();
    return true;
  }
  return false;
});

api.runtime.onInstalled.addListener((details) => {
  (async () => {
    if (details.reason === "install") {
      await api.tabs.create({ url: api.runtime.getURL("onboarding.html") });
    }
    await ensureAlarm();
    await applyRules("installed:" + details.reason);
  })();
});

api.runtime.onStartup.addListener(() => {
  (async () => {
    await ensureAlarm();
    await applyRules("startup");
  })();
});

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === REFRESH_ALARM) applyRules("alarm");
});

if (api.permissions && api.permissions.onAdded) {
  api.permissions.onAdded.addListener(() => applyRules("permissions-added"));
}
if (api.permissions && api.permissions.onRemoved) {
  api.permissions.onRemoved.addListener(() => applyRules("permissions-removed"));
}

(async () => {
  await ensureAlarm();
  await applyRules("load");
})();
