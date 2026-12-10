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
  const state = { sync: {}, local: {}, rules: [], alarms: {}, tabs: [] };
  const events = {
    message: makeEvent(),
    installed: makeEvent(),
    startup: makeEvent(),
    alarm: makeEvent(),
    added: makeEvent(),
    removed: makeEvent(),
  };
  const rejectBatch = options.rejectBatch || (() => false);

  const chrome = {
    storage: {
      sync: {
        get: async (keys) => {
          if (keys == null) return { ...state.sync };
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in state.sync).map((k) => [k, state.sync[k]]));
        },
        set: async (values) => { Object.assign(state.sync, values); },
      },
      local: {
        get: async (keys) => {
          if (keys == null) return { ...state.local };
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in state.local).map((k) => [k, state.local[k]]));
        },
        set: async (values) => { Object.assign(state.local, values); },
      },
    },
    declarativeNetRequest: {
      updateDynamicRules: async ({ removeRuleIds = [], addRules = [] }) => {
        if (rejectBatch(addRules)) throw new Error("batch rejected");
        const removed = new Set(removeRuleIds);
        state.rules = state.rules.filter((rule) => !removed.has(rule.id));
        const ids = new Set(state.rules.map((rule) => rule.id));
        for (const rule of addRules) {
          if (ids.has(rule.id)) throw new Error("duplicate rule id " + rule.id);
          const redirect = rule.action && rule.action.redirect;
          if (!redirect || (!redirect.transform && !redirect.regexSubstitution)) {
            throw new Error("rule " + rule.id + " has no redirect target");
          }
          if (redirect.transform && !/^[a-z0-9.-]+$/i.test(redirect.transform.host || "")) {
            throw new Error("rule " + rule.id + " has an invalid host");
          }
          state.rules.push(rule);
          ids.add(rule.id);
        }
      },
    },
    alarms: {
      get: async (name) => state.alarms[name],
      create: async (name, info) => { state.alarms[name] = info; },
      onAlarm: events.alarm,
    },
    permissions: {
      contains: async () => options.granted !== false,
      onAdded: events.added,
      onRemoved: events.removed,
    },
    runtime: {
      getManifest: () => ({ version: "1.3.0" }),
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
  // `chrome` is a parameter so the script's `globalThis.browser || chrome` resolves here.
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

async function settle(ms = 30) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("background service worker", () => {
  test("applies valid rules on load and skips disabled services", async () => {
    const { chrome, state } = makeChrome();
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(20);
    expect(state.rules.some((rule) => rule.id === 22)).toBe(true); // twitch is on
    expect(state.rules.some((rule) => rule.id === 10)).toBe(false); // quora is off
    expect(state.local.lastApply).toBeDefined();
    expect(state.local.lastApply.rules).toBe(state.rules.length);
    expect(state.local.lastApply.failed).toEqual([]);
    expect(state.alarms.refreshRulesAlarm).toBeDefined();
    for (const rule of state.rules) {
      const redirect = rule.action.redirect;
      if (redirect.transform) expect(redirect.transform.host).toMatch(/^[a-z0-9.-]+$/i);
      if (redirect.regexSubstitution) {
        expect(redirect.regexSubstitution).not.toMatch(/\s/);
        expect(redirect.regexSubstitution).toMatch(/^https?:\/\/[a-z0-9.-]+/i);
      }
    }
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

    expect(state.rules.length).toBeGreaterThan(20);
    expect(state.local.lastApply.failed).toEqual([]);
    expect(state.local.lastApply.rules).toBe(state.rules.length);
  });

  test("a single unfixable rule does not disable the rest", async () => {
    const { chrome, state } = makeChrome({
      rejectBatch: (rules) => rules.length > 1 || rules.some((rule) => rule.id === 22),
    });
    loadBackground(chrome);
    await settle();

    expect(state.rules.length).toBeGreaterThan(20);
    expect(state.rules.some((rule) => rule.id === 22)).toBe(false);
    expect(state.local.lastApply.failed).toEqual([{ id: 22, error: "batch rejected" }]);
  });

  test("updateOptions stores settings and rebuilds rules from them", async () => {
    const { chrome, state, events } = makeChrome();
    loadBackground(chrome);
    await settle();

    const redirectServices = Object.fromEntries(Object.keys(LIB.SERVICES).map((key) => [key, key === "youtube"]));
    const customInstances = Object.fromEntries(Object.values(LIB.SERVICES).map((svc) => [svc.customKey, ""]));

    const response = await send(events, { type: "updateOptions", redirectServices, customInstances });
    expect(response.ok).toBe(true);
    expect(state.sync.redirectServices.youtube).toBe(true);
    expect(state.sync.redirectServices.twitch).toBe(false);

    const ids = state.rules.map((rule) => rule.id);
    expect(ids).toContain(1);
    expect(ids).not.toContain(22);
    expect(ids.every((id) => id <= 44)).toBe(true);
  });

  test("getStatus reports missing permissions", async () => {
    const { chrome, events } = makeChrome({ granted: false });
    loadBackground(chrome);
    await settle();

    const response = await send(events, { type: "getStatus" });
    expect(response.ok).toBe(true);
    expect(response.status.permissionsGranted).toBe(false);
    expect(response.status.missingOrigins.length).toBeGreaterThan(0);
    expect(response.status.version).toBe("1.3.0");
  });
});