import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

await import("../src/instances.js");
await import("../src/lib.js");

const L = globalThis.PredirectLib;
const DATA = L.DATA;
const SERVICES = L.SERVICES;

describe("instance data", () => {
  test("has the expected services", () => {
    expect(Object.keys(SERVICES).length).toBeGreaterThanOrEqual(25);
    for (const key of ["youtube", "reddit", "medium", "fandom", "ultimateGuitar", "twitch"]) {
      expect(SERVICES[key]).toBeDefined();
    }
  });

  test("hosts are bare hostnames and unique per service", () => {
    for (const [key, svc] of Object.entries(SERVICES)) {
      const seen = new Set();
      for (const instance of svc.instances) {
        expect(instance.host).not.toMatch(/[/:?#\s]/);
        expect(instance.host).toMatch(/^[a-z0-9.-]+$/i);
        expect(seen.has(instance.host)).toBe(false);
        seen.add(instance.host);
      }
    }
  });

  test("never enables a service with zero instances", () => {
    for (const [key, svc] of Object.entries(SERVICES)) {
      if (svc.defaultEnabled) expect(svc.instances.length).toBeGreaterThan(0);
    }
  });

  test("instances are ranked by score", () => {
    for (const svc of Object.values(SERVICES)) {
      const scores = svc.instances.map((i) => i.score);
      expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    }
  });
});

describe("parseInstance", () => {
  test("accepts a bare hostname", () => {
    expect(L.parseInstance("yewtu.be")).toMatchObject({ scheme: "https", host: "yewtu.be", port: "" });
  });

  test("accepts http and ports", () => {
    expect(L.parseInstance("http://localhost:8080")).toMatchObject({ scheme: "http", host: "localhost", port: "8080" });
  });

  test("ignores paths but warns", () => {
    const parsed = L.parseInstance("https://example.org/sub/page");
    expect(parsed.host).toBe("example.org");
    expect(parsed.warning).toContain("origin");
  });

  test("rejects credentials and unsupported schemes", () => {
    expect(L.parseInstance("https://user:pass@example.org").error).toContain("Basic-auth");
    expect(L.parseInstance("example.org/@user").host).toBe("example.org");
    expect(L.parseInstance("javascript:alert(1)").error).toBeTruthy();
    expect(L.parseInstance("")).toBeNull();
  });
});

describe("pickInstance", () => {
  const day = new Date("2026-12-10T10:00:00Z");

  test("custom instance wins", () => {
    const picked = L.pickInstance("youtube", { youtubeInstance: "https://inv.example.org/" }, "seed", day);
    expect(picked).toMatchObject({ host: "inv.example.org", custom: true });
  });

  test("is stable for a seed and day", () => {
    const a = L.pickInstance("youtube", {}, "install-a", day);
    const b = L.pickInstance("youtube", {}, "install-a", day);
    expect(a.host).toBe(b.host);
  });

  test("only picks from the top five", () => {
    for (const key of Object.keys(SERVICES)) {
      const picked = L.pickInstance(key, {}, "seed", day);
      if (!picked) continue;
      expect(SERVICES[key].instances.slice(0, 5).map((i) => i.host)).toContain(picked.host);
    }
  });

  test("returns null when a service has no instances", () => {
    expect(L.pickInstance("wolframAlpha", {}, "seed", day)).toBeNull();
  });
});

describe("mergeSettings", () => {
  test("fills new defaults and keeps explicit choices", () => {
    const merged = L.mergeSettings({ redirectServices: { youtube: false, unknown: true }, customInstances: { youtubeInstance: "x.test" } });
    expect(merged.redirectServices.youtube).toBe(false);
    expect(merged.redirectServices.unknown).toBeUndefined();
    expect(merged.redirectServices.medium).toBe(SERVICES.medium.defaultEnabled);
    expect(merged.customInstances.youtubeInstance).toBe("x.test");
    expect(merged.customInstances.redditInstance).toBe("");
  });
});

describe("buildRules", () => {
  const settings = L.mergeSettings({}).redirectServices;
  const custom = L.mergeSettings({}).customInstances;
  const built = L.buildRules(settings, custom, { seed: "test-seed", date: new Date("2026-12-10T10:00:00Z") });

  test("builds rules with unique ids", () => {
    const ids = built.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(built.rules.length).toBeGreaterThan(20);
  });

  test("every redirect target is a real hostname", () => {
    for (const rule of built.rules) {
      const redirect = rule.action.redirect;
      if (redirect.transform) expect(redirect.transform.host).toMatch(/^[a-z0-9.-]+$/i);
      if (redirect.regexSubstitution) {
        const host = redirect.regexSubstitution.replace(/^https?:\/\//, "").split("/")[0];
        expect(host).toMatch(/^[a-z0-9.-]+(:\d+)?$/i);
      }
    }
  });

  test("does not create broken rules for services without instances", () => {
    expect(built.rules.some((r) => r.id >= 24 && r.id <= 24)).toBe(false);
    expect(built.warnings.some((w) => w.includes("WolframAlpha"))).toBe(false);
  });

  test("adds youtu.be and Shorts handling", () => {
    const regexes = built.rules.map((r) => r.condition.regexFilter).filter(Boolean);
    expect(regexes.some((r) => r.includes("youtu\\.be"))).toBe(true);
    expect(regexes.some((r) => r.includes("shorts"))).toBe(true);
  });

  test("skips a service that is enabled without any instance", () => {
    const { rules, warnings } = L.buildRules({ ...L.DEFAULT_SERVICES, quora: true }, {}, { seed: "x" });
    expect(rules.some((r) => r.id === 10)).toBe(false);
    expect(warnings.some((w) => w.includes("Quora"))).toBe(true);
  });

  test("respects disabled services", () => {
    expect(built.rules.some((r) => r.id === 10)).toBe(false);
    expect(built.rules.some((r) => r.id === 34)).toBe(true);
  });
});

describe("manifests and pages", () => {
  test("all origins are declared in both manifests", () => {
    const chrome = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-chrome.json"), "utf8"));
    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    const declared = new Set([...chrome.optional_host_permissions, ...firefox.host_permissions]);
    for (const svc of Object.values(SERVICES)) {
      for (const origin of svc.origins) expect(declared.has(origin)).toBe(true);
    }
  });

  test("version is consistent", () => {
    const chrome = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-chrome.json"), "utf8"));
    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    expect(chrome.version).toBe(firefox.version);
    expect(chrome.version).toBe("1.3.0");
  });

  test("popup has an input and checkbox for every service", () => {
    const html = readFileSync(join(import.meta.dir, "../src/popup/popup.html"), "utf8");
    for (const [key, svc] of Object.entries(SERVICES)) {
      expect(html).toContain('id="' + key + '"');
      expect(html).toContain('id="' + svc.customKey + '"');
    }
  });

  test("pages load the shared library before their own script", () => {
    const popup = readFileSync(join(import.meta.dir, "../src/popup/popup.html"), "utf8");
    const onboarding = readFileSync(join(import.meta.dir, "../src/onboarding.html"), "utf8");
    expect(popup.indexOf('../lib.js')).toBeLessThan(popup.indexOf('popup.js'));
    expect(onboarding.indexOf('./lib.js')).toBeLessThan(onboarding.indexOf('./onboarding.js'));
    expect(popup).toContain('../instances.js');
    expect(onboarding).toContain('./instances.js');
  });

  test("scripts parse", () => {
    for (const file of ["background.js", "lib.js", "popup/popup.js", "onboarding.js"]) {
      const source = readFileSync(join(import.meta.dir, "../src", file), "utf8");
      expect(() => new Function(source)).not.toThrow();
    }
  });
});
