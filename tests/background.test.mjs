import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

await import("../src/instances.js");
await import("../src/lib.js");

const LIB = globalThis.PredirectLib;

function makeEvent() {
  const listeners = [];
  return { listeners, addListener: (fn) => listeners.push(fn) };
}

function makeChrome(options = {}) {
  const state = { sync: {}, local: {}, rules: [], alarms: {}, tabs: [], removedOrigins: [], version: "1.3.0" };
  const OPTIONAL = [...new Set(Object.values(LIB.SERVICES).flatMap((svc) => svc.origins))];
  const events = {
    message: makeEvent(),
    installed: makeEvent(),
    startup: makeEvent(),
    alarm: makeEvent(),
    added: makeEvent(),
    removed: makeEvent(),
    storage: makeEvent(),
  };
  const rejectBatch = options.rejectBatch || (() => false);
  const denied = options.deniedServices || [];
  const grantedOrigins = new Set(
    options.granted === false ? [] : OPTIONAL.filter((origin) => !denied.some((service) => origin.includes(service)))
  );

  const chrome = {
    storage: {
      sync: {
        get: async (keys) => {
          if (keys == null) return { ...state.sync };
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in state.sync).map((k) => [k, state.sync[k]]));
        },
        set: async (values) => {
          if (options.failSyncSet) throw new Error("sync write failed");
          Object.assign(state.sync, values);
        },
      },
      local: {
        get: async (keys) => {
          if (keys == null) return { ...state.local };
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in state.local).map((k) => [k, state.local[k]]));
        },
        set: async (values) => {
          if (options.failStatusSet && values.lastApply && (values.lastApply.fingerprint || values.lastApply.error)) {
            throw new Error("status write failed");
          }
          Object.assign(state.local, values);
        },
      },
      onChanged: events.storage,
    },
    declarativeNetRequest: {
      getDynamicRules: async () => [...state.rules],
      updateDynamicRules: async ({ removeRuleIds = [], addRules = [] }) => {
        if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        if (rejectBatch(addRules)) throw new Error("batch rejected");
        const removed = new Set(removeRuleIds);
        state.rules = state.rules.filter((rule) => !removed.has(rule.id));
        const ids = new Set(state.rules.map((rule) => rule.id));
        for (const rule of addRules) {
          if (ids.has(rule.id)) throw new Error("duplicate rule id " + rule.id);
          if (rule.condition && rule.condition.regexFilter) {
            const pattern = rule.condition.regexFilter;
            new RegExp(pattern);
            const substitution = rule.action && rule.action.redirect && rule.action.redirect.regexSubstitution;
            if (substitution) {
              const groups = captureCount(pattern);
              for (const match of substitution.matchAll(/\\(\d)/g)) {
                if (Number(match[1]) > groups) {
                  throw new Error("rule " + rule.id + " references missing capture group \\" + match[1]);
                }
              }
            }
          }
          const types = rule.condition && rule.condition.resourceTypes;
          if (!Array.isArray(types) || types.length === 0) {
            throw new Error("rule " + rule.id + " has no resource types");
          }
          const type = rule.action && rule.action.type;
          const redirect = rule.action && rule.action.redirect;
          if (type === "allow" || type === "block") {
            if (redirect) throw new Error("rule " + rule.id + " has a redirect on " + type);
          } else if (!redirect || (!redirect.transform && !redirect.regexSubstitution)) {
            throw new Error("rule " + rule.id + " has no redirect target");
          }
          if (redirect && redirect.transform && !/^[a-z0-9.-]+$/i.test(redirect.transform.host || "")) {
            throw new Error("rule " + rule.id + " has an invalid host");
          }
          state.rules.push(rule);
          ids.add(rule.id);
        }
      },
    },
    alarms: {
      get: async (name) => {
        if (options.throwAlarms) throw new Error("alarms unavailable");
        return state.alarms[name];
      },
      create: async (name, info) => { state.alarms[name] = info; },
      clear: async (name) => { delete state.alarms[name]; },
      onAlarm: events.alarm,
    },
    permissions: {
      contains: async ({ origins }) => {
        if (options.granted === false) return false;
        return origins.every((origin) => grantedOrigins.has(origin));
      },
      request: async ({ origins }) => {
        if (options.granted === false) return false;
        for (const origin of origins) grantedOrigins.add(origin);
        return true;
      },
      getAll: async () => ({ origins: [...grantedOrigins] }),
      remove: async ({ origins }) => {
        for (const origin of origins) {
          if (grantedOrigins.delete(origin)) state.removedOrigins.push(origin);
        }
      },
      onAdded: events.added,
      onRemoved: events.removed,
    },
    runtime: {
      getManifest: () => ({ version: state.version, optional_host_permissions: OPTIONAL }),
      getURL: (path) => "chrome-extension://test/" + path,
      onMessage: events.message,
      onInstalled: events.installed,
      onStartup: events.startup,
    },
    tabs: {
      create: async (info) => { state.tabs.push(info); return { id: state.tabs.length }; },
    },
  };
  return { chrome, state, events };
}

function loadBackground(chrome) {
  const source = readFileSync(join(import.meta.dir, "../src/background.js"), "utf8");
  new Function("chrome", source)(chrome);
}

function send(events, message) {
  return new Promise((resolve) => {
    let settled = false;
    for (const listener of events.message.listeners) {
      const keepOpen = listener(message, {}, (response) => { settled = true; resolve(response); });
      if (keepOpen === false && !settled) resolve(undefined);
    }
  });
}

async function settle(ms = 40) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function captureCount(pattern) {
  let count = 0;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "(" && pattern[i + 1] !== "?") count++;
    if (ch === "(" && pattern[i + 1] === "?" && pattern[i + 2] === "<" && pattern[i + 3] !== "=" && pattern[i + 3] !== "!") count++;
  }
  return count;
}

function allServices(value) {
  return Object.fromEntries(Object.keys(LIB.SERVICES).map((key) => [key, value]));
}

function emptyCustom() {
  return Object.fromEntries(Object.values(LIB.SERVICES).map((svc) => [svc.customKey, ""]));
}

describe("background service worker", () => {
  test("applies valid rules on load and skips disabled services", async () => {
    const { chrome, state } = makeChrome();
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(15);
    expect(state.rules.some((rule) => rule.id === 22)).toBe(true);
    expect(state.rules.some((rule) => rule.id === 10)).toBe(false);
    expect(state.local.lastApply).toBeDefined();
    expect(state.local.lastApply.rules).toBe(state.rules.length);
    expect(state.local.lastApply.failed).toEqual([]);
    expect(state.alarms.refreshRulesAlarm).toBeDefined();
    expect(state.alarms.refreshRulesAlarm.periodInMinutes).toBe(1440);
    expect(state.alarms.refreshRulesAlarm.delayInMinutes).toBeLessThanOrEqual(1440);
    for (const rule of state.rules) {
      const redirect = rule.action && rule.action.redirect;
      if (!redirect) continue;
      if (redirect.transform) expect(redirect.transform.host).toMatch(/^[a-z0-9.-]+$/i);
      if (redirect.regexSubstitution) {
        expect(redirect.regexSubstitution).not.toMatch(/\s/);
        expect(redirect.regexSubstitution).toMatch(/^https?:\/\/[a-z0-9.-]+/i);
      }
    }
  });

  test("applies settings synced from another device", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();
    expect(state.rules.some((rule) => rule.id === 4)).toBe(false);

    // Host permissions are not synced, so this device must grant them before
    // the newly enabled service can apply.
    await chrome.permissions.request({ origins: LIB.SERVICES.twitter.origins });
    state.sync.redirectServices = { ...(state.sync.redirectServices || {}), twitter: true };
    await events.storage.listeners[0](
      { redirectServices: { newValue: state.sync.redirectServices } },
      "sync"
    );
    await settle();

    expect(state.rules.some((rule) => rule.id === 4)).toBe(true);
  });

  test("a permission grant is not revoked before the enabling settings land", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();
    expect(state.rules.some((rule) => rule.id === 4)).toBe(false);

    // The grant can arrive before storage.sync carries the new toggle.
    await chrome.permissions.request({ origins: LIB.SERVICES.twitter.origins });
    await events.added.listeners[0]();
    await settle();
    expect((await chrome.permissions.getAll()).origins).toContain("*://*.twitter.com/*");

    state.sync.redirectServices = { ...(state.sync.redirectServices || {}), twitter: true };
    await events.storage.listeners[0]({ redirectServices: { newValue: state.sync.redirectServices } }, "sync");
    await settle();
    expect(state.rules.some((rule) => rule.id === 4)).toBe(true);
  });

  test("rebuilds rules when instance data changes on the same day", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();
    expect(state.rules.some((rule) => rule.id === 1)).toBe(true);

    const youtube = LIB.DATA.services.youtube;
    const original = youtube.instances;
    youtube.instances = [];
    try {
      await events.alarm.listeners[0]({ name: "refreshRulesAlarm" });
      await settle();
      expect(state.rules.some((rule) => rule.id === 1)).toBe(false);
    } finally {
      youtube.instances = original;
    }
  });

  test("rebuilds stale dynamic rules after an extension update", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const before = state.rules.filter((rule) => rule.action.type === "redirect").length;
    expect(before).toBeGreaterThan(0);
    // Chrome keeps dynamic rules across updates. Simulate an old ruleset with the
    // same rule count so only the version can reveal that it is stale.
    state.rules = state.rules.map((rule) => ({ ...rule, action: { type: "allow" } }));
    state.version = "1.3.1";
    await events.installed.listeners[0]({ reason: "update" });
    await settle();

    expect(state.rules.some((rule) => rule.action.type === "redirect")).toBe(true);
    expect(state.rules.length).toBeGreaterThanOrEqual(before);
  });

  test("opens onboarding only on first install", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    await events.installed.listeners[0]({ reason: "update" });
    await settle();
    expect(state.tabs.length).toBe(0);

    await events.installed.listeners[0]({ reason: "install" });
    await settle();
    expect(state.tabs.length).toBe(1);
    expect(state.tabs[0].url).toBe("chrome-extension://test/onboarding.html");
  });

  test("recovers when the browser rejects the whole rule batch", async () => {
    const { chrome, state } = makeChrome({ rejectBatch: (rules) => rules.length > 1 });
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(15);
    expect(state.local.lastApply.failed).toEqual([]);
    expect(state.local.lastApply.rules).toBe(state.rules.length);
  });

  test("a single unfixable rule does not disable the rest", async () => {
    const { chrome, state } = makeChrome({
      rejectBatch: (rules) => rules.length > 1 || rules.some((rule) => rule.id === 22),
    });
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(15);
    expect(state.rules.some((rule) => rule.id === 22)).toBe(false);
    expect(state.local.lastApply.failed).toEqual([{ id: 22, error: "batch rejected" }]);
    expect(state.local.lastApply.pending).toBe(true);
  });

  test("a transient rule rejection is retried on the next apply", async () => {
    let reject = true;
    const { chrome, state, events } = makeChrome({
      rejectBatch: (rules) => reject && (rules.length > 1 || rules.some((rule) => rule.id === 22)),
    });
    loadBackground(chrome);
    await settle();
    expect(state.rules.some((rule) => rule.id === 22)).toBe(false);
    expect(state.local.lastApply.pending).toBe(true);

    reject = false;
    await send(events, { type: "refreshRules" });
    await settle();
    expect(state.rules.some((rule) => rule.id === 22)).toBe(true);
    expect(state.local.lastApply.ok).toBe(true);
    expect(state.local.lastApply.pending).toBe(false);
  });

  test("a partial apply keeps pending set if the status write fails", async () => {
    const { chrome, state } = makeChrome({
      rejectBatch: (rules) => rules.length > 1 || rules.some((rule) => rule.id === 22),
      failStatusSet: true,
    });
    loadBackground(chrome);
    await settle();

    expect(state.rules.some((rule) => rule.id === 22)).toBe(false);
    expect(state.local.lastApply.pending).toBe(true);
  });

  test("updateOptions stores settings and rebuilds rules from them", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    const response = await send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: emptyCustom() });
    expect(response.ok).toBe(true);
    expect(state.sync.redirectServices.youtube).toBe(true);
    expect(state.sync.redirectServices.twitch).toBe(false);

    const ids = state.rules.map((rule) => rule.id);
    expect(ids).toContain(1);
    expect(ids).not.toContain(22);
    expect(ids.every((id) => LIB.ALL_RULE_IDS.includes(id))).toBe(true);
  });

  test("serializes concurrent updates so the newest settings win", async () => {
    const { chrome, state, events } = makeChrome({ delayMs: 15 });
    loadBackground(chrome);
    await settle(80);

    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    const twitchOnly = allServices(false);
    twitchOnly.twitch = true;
    const first = send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: emptyCustom() });
    const second = send(events, { type: "updateOptions", redirectServices: twitchOnly, customInstances: emptyCustom() });
    await Promise.all([first, second]);

    const ids = state.rules.map((rule) => rule.id);
    expect(ids).toContain(22);
    expect(ids).not.toContain(1);
  });

  test("does not install rules for a service without host access", async () => {
    const { chrome, state } = makeChrome({ deniedServices: ["youtube"] });
    loadBackground(chrome);
    await settle();

    expect(state.rules.some((rule) => rule.id === 1)).toBe(false);
    expect(state.local.lastApply.warnings.some((warning) => warning.includes("YouTube"))).toBe(true);
  });

  test("fails closed when a custom instance is invalid", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    const custom = emptyCustom();
    custom.youtubeInstance = "javascript:";
    const response = await send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: custom });

    expect(response.ok).toBe(true);
    expect(state.sync.redirectServices.youtube).toBe(false);
    expect(state.sync.customInstances.youtubeInstance).toBe(LIB.INVALID_CUSTOM);
    expect(state.rules.some((rule) => rule.id === 1)).toBe(false);
    expect(state.local.lastApply.warnings.some((warning) => warning.includes("invalid"))).toBe(true);
  });

  test("never persists credentials from a custom instance", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    const custom = emptyCustom();
    custom.youtubeInstance = "https://alice:supersecret@inv.example.org/private?token=abc";
    const response = await send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: custom });

    expect(response.ok).toBe(true);
    const stored = JSON.stringify(state.sync);
    expect(stored).not.toContain("supersecret");
    expect(stored).not.toContain("token=abc");
    expect(state.sync.customInstances.youtubeInstance).toBe(LIB.INVALID_CUSTOM);
    expect(state.sync.redirectServices.youtube).toBe(false);
    expect(state.rules.some((rule) => rule.id === 1)).toBe(false);
  });

  test("applies a normalized custom scheme and port", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    const custom = emptyCustom();
    custom.youtubeInstance = "https://inv.example.org:8443/some/path";
    const response = await send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: custom });

    expect(response.ok).toBe(true);
    expect(state.sync.customInstances.youtubeInstance).toBe("https://inv.example.org:8443");
    const rule = state.rules.find((entry) => entry.id === 1);
    expect(rule.action.redirect.transform).toMatchObject({ scheme: "https", host: "inv.example.org", port: "8443" });
  });

  test("revokes host access when the user disables a service", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    await chrome.permissions.request({ origins: LIB.SERVICES.medium.origins });
    const both = allServices(false);
    both.youtube = true;
    both.medium = true;
    await send(events, { type: "updateOptions", redirectServices: both, customInstances: emptyCustom() });
    expect(state.rules.some((rule) => rule.id === 8)).toBe(true);

    state.removedOrigins.length = 0;
    const youtubeOnly = allServices(false);
    youtubeOnly.youtube = true;
    await send(events, { type: "updateOptions", redirectServices: youtubeOnly, customInstances: emptyCustom() });

    for (const origin of LIB.SERVICES.medium.origins) expect(state.removedOrigins).toContain(origin);
    for (const origin of LIB.SERVICES.youtube.origins) expect(state.removedOrigins).not.toContain(origin);
    expect(state.rules.some((rule) => rule.id === 8)).toBe(false);
  });

  test("rebuilds rules on startup, alarm and permission changes", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    await send(events, { type: "updateOptions", redirectServices: allServices(false), customInstances: emptyCustom() });
    expect(state.rules.length).toBe(0);

    const syncSettings = { redirectServices: allServices(false), customInstances: emptyCustom() };
    syncSettings.redirectServices.youtube = true;
    await chrome.storage.sync.set(syncSettings);
    await chrome.permissions.request({ origins: LIB.SERVICES.youtube.origins });

    await events.startup.listeners[0]();
    await settle();
    expect(state.rules.some((rule) => rule.id === 1)).toBe(true);

    await send(events, { type: "updateOptions", redirectServices: allServices(false), customInstances: emptyCustom() });
    await chrome.storage.sync.set(syncSettings);
    await chrome.permissions.request({ origins: LIB.SERVICES.youtube.origins });
    await events.alarm.listeners[0]({ name: "refreshRulesAlarm" });
    await settle();
    expect(state.rules.some((rule) => rule.id === 1)).toBe(true);

    await chrome.permissions.remove({ origins: LIB.SERVICES.youtube.origins });
    await events.removed.listeners[0]();
    await settle();
    expect(state.rules.some((rule) => rule.id === 1)).toBe(false);

    await chrome.permissions.request({ origins: LIB.SERVICES.youtube.origins });
    await events.added.listeners[0]();
    await settle();
    expect(state.rules.some((rule) => rule.id === 1)).toBe(true);
  });

  test("getStatus lists exactly the origins that are missing", async () => {
    const { chrome, events } = makeChrome({ deniedServices: ["youtube"] });
    loadBackground(chrome);
    await settle();

    const response = await send(events, { type: "getStatus" });
    expect(new Set(response.status.missingOrigins)).toEqual(new Set(LIB.SERVICES.youtube.origins));
    expect(response.status.lastApply.instances).toBeDefined();
  });

  test("getStatus reports the actual missing origins", async () => {
    const { chrome, events } = makeChrome({ deniedServices: ["youtube"] });
    loadBackground(chrome);
    await settle();

    const response = await send(events, { type: "getStatus" });
    expect(response.ok).toBe(true);
    expect(response.status.permissionsGranted).toBe(false);
    expect(response.status.missingOrigins.some((origin) => origin.includes("youtube"))).toBe(true);
    expect(response.status.missingOrigins.some((origin) => origin.includes("medium"))).toBe(false);
    expect(response.status.version).toBe("1.3.0");
  });

  test("getStatus reports missing permissions when everything is denied", async () => {
    const { chrome, events } = makeChrome({ granted: false });
    loadBackground(chrome);
    await settle();

    const response = await send(events, { type: "getStatus" });
    expect(response.ok).toBe(true);
    expect(response.status.permissionsGranted).toBe(false);
    expect(response.status.missingOrigins.length).toBeGreaterThan(0);
  });

  test("responds with an error when settings cannot be saved", async () => {
    const { chrome, events } = makeChrome({ failSyncSet: true });
    loadBackground(chrome);
    await settle();

    const response = await send(events, { type: "updateOptions", redirectServices: allServices(false), customInstances: emptyCustom() });
    expect(response.ok).toBe(false);
    expect(response.error).toContain("sync write failed");
  });

  test("still applies rules when alarms are unavailable", async () => {
    const { chrome, state } = makeChrome({ throwAlarms: true });
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(15);
    expect(state.local.lastApply).toBeDefined();
  });
});
