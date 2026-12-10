import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

await import("../src/instances.js");
await import("../src/lib.js");

const L = globalThis.PredirectLib;
const DATA = L.DATA;
const SERVICES = L.SERVICES;

describe("instance data", () => {
  test("declares the expected schema version", () => {
    expect(DATA.schemaVersion).toBe(2);
    expect(DATA.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("has the expected services", () => {
    expect(Object.keys(SERVICES).length).toBeGreaterThanOrEqual(25);
    for (const key of ["youtube", "reddit", "medium", "fandom", "ultimateGuitar", "twitch"]) {
      expect(SERVICES[key]).toBeDefined();
    }
  });

  test("hosts are bare hostnames and unique per service", () => {
    for (const svc of Object.values(SERVICES)) {
      const seen = new Set();
      for (const instance of svc.instances) {
        expect(instance.host).not.toMatch(/[/:?#\s]/);
        expect(instance.host).toMatch(/^[a-z0-9.-]+$/i);
        expect(seen.has(instance.host)).toBe(false);
        seen.add(instance.host);
      }
    }
  });

  test("defaults only enable services with a verified instance", () => {
    for (const [key, svc] of Object.entries(SERVICES)) {
      if (svc.defaultEnabled) {
        expect(svc.instances.some((instance) => instance.status === "verified")).toBe(true);
      }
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

  test("accepts http and ports only for loopback", () => {
    expect(L.parseInstance("http://localhost:8080")).toMatchObject({ scheme: "http", host: "localhost", port: "8080" });
    expect(L.parseInstance("http://127.0.0.1:8080").host).toBe("127.0.0.1");
    expect(L.parseInstance("http://example.org").error).toContain("localhost");
    expect(L.parseInstance("http://inv.example.org").error).toBeTruthy();
  });

  test("ignores paths but warns", () => {
    const parsed = L.parseInstance("https://example.org/sub/page");
    expect(parsed.host).toBe("example.org");
    expect(parsed.warning).toContain("origin");
  });

  test("rejects credentials, unsupported schemes and malformed hosts", () => {
    expect(L.parseInstance("https://user:pass@example.org").error).toContain("Basic-auth");
    expect(L.parseInstance("javascript:alert(1)").error).toBeTruthy();
    expect(L.parseInstance("javascript:").error).toContain("http(s)");
    expect(L.parseInstance("data:").error).toContain("http(s)");
    expect(L.parseInstance("file:").error).toContain("http(s)");
    expect(L.parseInstance("foo").error).toContain("hostname");
    expect(L.parseInstance("-").error).toBeTruthy();
    expect(L.parseInstance("a..b").error).toBeTruthy();
    expect(L.parseInstance("ho\nst").error).toContain("Invalid characters");
    expect(L.parseInstance("")).toBeNull();
  });
});

describe("pickInstance", () => {
  const day = new Date("2026-12-10T10:00:00Z");

  test("custom instance wins", () => {
    const picked = L.pickInstance("youtube", { youtubeInstance: "https://inv.example.org/" }, "seed", day);
    expect(picked).toMatchObject({ host: "inv.example.org", custom: true });
  });

  test("invalid custom instance fails closed", () => {
    expect(L.pickInstance("youtube", { youtubeInstance: "javascript:" }, "seed", day)).toBeNull();
    expect(L.pickInstance("youtube", { youtubeInstance: "https://user:pass@example.org" }, "seed", day)).toBeNull();
  });

  test("is stable for a seed and day", () => {
    const a = L.pickInstance("youtube", {}, "install-a", day);
    const b = L.pickInstance("youtube", {}, "install-a", day);
    expect(a.host).toBe(b.host);
  });

  test("only picks from the top five and prefers verified hosts", () => {
    for (const key of Object.keys(SERVICES)) {
      const picked = L.pickInstance(key, {}, "seed", day);
      if (!picked) continue;
      const svc = SERVICES[key];
      const candidates = svc.instances.some((i) => i.status === "verified") ? svc.instances.filter((i) => i.status === "verified") : svc.instances;
      expect(candidates.slice(0, 5).map((i) => i.host)).toContain(picked.host);
      if (svc.instances.some((i) => i.status === "verified")) expect(picked.status).toBe("verified");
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
    expect(merged.customInstances.youtubeInstance).toBe("https://x.test");
    expect(merged.customInstances.redditInstance).toBe("");
  });

  test("normalizes away credentials, paths and remote HTTP", () => {
    const merged = L.mergeSettings({
      redirectServices: {},
      customInstances: {
        youtubeInstance: "https://user:pass@inv.example.org/private?token=abc",
        redditInstance: "https://redlib.example.org/some/path",
        mediumInstance: "http://remote.example.org",
        twitterInstance: " http://localhost:8080/path ",
      },
    });
    expect(merged.customInstances.youtubeInstance).toBe(L.INVALID_CUSTOM);
    expect(merged.customInstances.redditInstance).toBe("https://redlib.example.org");
    expect(merged.customInstances.mediumInstance).toBe(L.INVALID_CUSTOM);
    expect(merged.customInstances.twitterInstance).toBe("http://localhost:8080");
    expect(merged.redirectServices.youtube).toBe(false);
    expect(merged.redirectServices.medium).toBe(false);
    expect(merged.redirectServices.twitter).toBe(false);
  });

  test("a stored credential URL is never retained", () => {
    const merged = L.mergeSettings({
      redirectServices: { youtube: true },
      customInstances: { youtubeInstance: "https://alice:supersecret@inv.example.org/private?token=abc" },
    });
    expect(JSON.stringify(merged)).not.toContain("supersecret");
    expect(JSON.stringify(merged)).not.toContain("token=abc");
    expect(merged.customInstances.youtubeInstance).toBe(L.INVALID_CUSTOM);
    expect(merged.redirectServices.youtube).toBe(false);
  });
});

describe("buildRules", () => {
  const settings = L.mergeSettings({}).redirectServices;
  const custom = L.mergeSettings({}).customInstances;
  const built = L.buildRules(settings, custom, { seed: "test-seed", date: new Date("2026-12-10T10:00:00Z") });

  test("builds rules with unique ids", () => {
    const ids = built.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(built.rules.length).toBeGreaterThan(15);
  });

  test("every redirect target is a real hostname", () => {
    for (const rule of built.rules) {
      const redirect = rule.action && rule.action.redirect;
      if (!redirect) continue;
      if (redirect.transform) expect(redirect.transform.host).toMatch(/^[a-z0-9.-]+$/i);
      if (redirect.regexSubstitution) {
        const host = redirect.regexSubstitution.replace(/^https?:\/\//, "").split("/")[0];
        expect(host).toMatch(/^[a-z0-9.-]+(:\d+)?$/i);
      }
    }
  });

  test("services without a working instance stay off", () => {
    expect(built.rules.some((r) => r.id === 24)).toBe(false);
    expect(built.rules.some((r) => r.id === 10)).toBe(false);
  });

  test("redirects youtu.be and Shorts, including trailing slashes", () => {
    const rules = built.rules.filter((r) => r.condition.regexFilter);
    const short = rules.find((r) => r.id === 43);
    const shorts = rules.find((r) => r.id === 44);
    expect(new RegExp(short.condition.regexFilter).test("https://youtu.be/abc123XYZ_/")).toBe(true);
    expect(new RegExp(short.condition.regexFilter).test("https://youtu.be/abc123XYZ_/?t=30")).toBe(true);
    expect(new RegExp(shorts.condition.regexFilter).test("http://www.youtube.com/shorts/abc123XYZ_/")).toBe(true);
  });

  test("Ultimate Guitar artist pages are not sent to Freetar's 404", () => {
    const allow = built.rules.find((r) => r.id === 50);
    expect(allow.action.type).toBe("allow");
    expect(allow.priority).toBeGreaterThan(built.rules.find((r) => r.id === 21).priority);
    expect(new RegExp(allow.condition.regexFilter).test("https://www.ultimate-guitar.com/artist/metallica-123")).toBe(true);
    expect(new RegExp(allow.condition.regexFilter).test("https://www.ultimate-guitar.com/tab/metallica/song-123")).toBe(false);
  });

  test("Twitch clips use SafeTwitch's /clip/ path", () => {
    const clip = built.rules.find((r) => r.id === 51);
    expect(clip).toBeDefined();
    expect(new RegExp(clip.condition.regexFilter).test("https://clips.twitch.tv/AwesomeSlug")).toBe(true);
    const twitch = built.used.twitch;
    const target = (twitch.scheme || "https") + "://" + twitch.host + (twitch.port ? ":" + twitch.port : "");
    expect(clip.action.redirect.regexSubstitution).toBe(target + "/clip/\\1\\2");

    // The embed form puts the slug in ?clip=; it must not be read as the slug
    // "embed" by the generic path rule.
    const embedRule = built.rules.find((r) => r.id === 52);
    expect(embedRule).toBeDefined();
    expect(embedRule.priority).toBeGreaterThan(clip.priority);
    expect(embedRule.condition.resourceTypes).toEqual(["main_frame", "sub_frame"]);
    expect(embedRule.action.redirect.regexSubstitution).toBe(target + "/clip/\\1");
    const embed = new RegExp(embedRule.condition.regexFilter).exec("https://clips.twitch.tv/embed?clip=AwesomeSlug");
    expect(embed && embed[1]).toBe("AwesomeSlug");
    const embedWithParams = new RegExp(embedRule.condition.regexFilter).exec("https://clips.twitch.tv/embed?parent=example.com&clip=AwesomeSlug&autoplay=true");
    expect(embedWithParams && embedWithParams[1]).toBe("AwesomeSlug");
  });

  test("narrow host rules keep non-frontend subdomains on the source", () => {
    const scope = L.buildRules({ ...settings, youtube: true, twitter: true }, custom, { seed: "test-seed" });
    const find = (id) => scope.rules.find((rule) => rule.id === id);

    const youtube = new RegExp(find(1).condition.regexFilter);
    expect(youtube.test("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(youtube.test("https://m.youtube.com/watch?v=abc")).toBe(true);
    for (const url of [
      "https://tv.youtube.com/",
      "https://consent.youtube.com/m?continue=x",
      "https://music.youtube.com/library",
      "https://www.youtube.com.evil.example/watch",
    ]) {
      expect(youtube.test(url)).toBe(false);
    }
    const redirect = new RegExp(find(53).condition.regexFilter);
    expect(redirect.test("https://www.youtube.com/redirect?q=https://example.com")).toBe(true);
    expect(redirect.test("https://www.youtube.com/watch?v=abc")).toBe(false);

    const twitter = new RegExp(find(4).condition.regexFilter);
    expect(twitter.test("https://twitter.com/home")).toBe(true);
    expect(twitter.test("https://mobile.x.com/home")).toBe(true);
    expect(twitter.test("https://api.twitter.com/2/users/me")).toBe(false);
    expect(twitter.test("https://platform.twitter.com/embed/x")).toBe(false);
    expect(twitter.test("https://twitter.com.evil.example/")).toBe(false);
    const oauth = new RegExp(find(54).condition.regexFilter);
    expect(oauth.test("https://twitter.com/i/oauth2/authorize?client_id=x")).toBe(true);
    expect(oauth.test("https://x.com/oauth/authorize?x=1")).toBe(true);
    expect(oauth.test("https://twitter.com/home")).toBe(false);
  });

  test("API, dashboard and developer hosts are left alone", () => {
    const exclusions = (id) => built.rules.find((rule) => rule.id === id).condition.excludedRequestDomains;
    expect(exclusions(13)).toContain("api.genius.com");
    expect(exclusions(22)).toContain("dashboard.twitch.tv");
    expect(exclusions(32)).toContain("api.soundcloud.com");
  });

  test("Fandom only mirrors wiki pages and wiki roots", () => {
    const withFandom = L.buildRules({ ...settings, fandom: true }, custom, { seed: "test-seed" });
    const pageRule = withFandom.rules.find((r) => r.id === 11);
    const rootRule = withFandom.rules.find((r) => r.id === 55);
    const page = new RegExp(pageRule.condition.regexFilter).exec("https://harrypotter.fandom.com/wiki/Harry_Potter");
    expect(page && page[2]).toBe("Harry_Potter");
    expect(new RegExp(pageRule.condition.regexFilter).test("https://harrypotter.fandom.com/wiki/Harry_Potter?x=1")).toBe(true);
    const root = new RegExp(rootRule.condition.regexFilter);
    expect(root.test("https://harrypotter.fandom.com/")).toBe(true);
    expect(root.test("https://harrypotter.fandom.com/wiki")).toBe(true);
    expect(pageRule.action.redirect.regexSubstitution).toContain("/\\1/\\2");
    expect(rootRule.action.redirect.regexSubstitution).toContain("/\\1/");
    expect(new RegExp(pageRule.condition.regexFilter).test("https://harrypotter.fandom.com/f")).toBe(false);
    expect(root.test("https://harrypotter.fandom.com/f")).toBe(false);
  });

  test("Google search matches the apex host and declares its permission", () => {
    const withSearch = L.buildRules({ ...settings, search: true }, custom, { seed: "test-seed" });
    const rule = withSearch.rules.find((r) => r.id === 37);
    expect(rule.condition.urlFilter).toBe("||google.com/search");
    expect(SERVICES.search.origins).toContain("*://google.com/*");
  });

  test("SoundCloud searches use Soundcloak's typed search paths", () => {
    const byId = (id) => built.rules.find((r) => r.id === id);
    // Host dots must stay escaped in the generated regex, or lookalike hosts
    // such as www-soundcloud-com or soundcloudXcom match.
    for (const id of [46, 47, 48, 49]) {
      expect(byId(id).condition.regexFilter).toContain("soundcloud\\.com");
      expect(new RegExp(byId(id).condition.regexFilter).test("https://www-soundcloud-com/search?q=test")).toBe(false);
      expect(new RegExp(byId(id).condition.regexFilter).test("https://soundcloudXcom/search?q=test")).toBe(false);
    }
    expect(new RegExp(byId(46).condition.regexFilter).test("https://soundcloud.com/search/sounds?q=test")).toBe(true);
    expect(new RegExp(byId(46).condition.regexFilter).test("https://m.soundcloud.com/search/sounds?q=test")).toBe(true);
    expect(new RegExp(byId(47).condition.regexFilter).test("https://soundcloud.com/search/people?q=test")).toBe(true);
    expect(new RegExp(byId(48).condition.regexFilter).test("https://soundcloud.com/search/albums?q=test")).toBe(true);
    expect(new RegExp(byId(49).condition.regexFilter).test("https://soundcloud.com/search?q=test")).toBe(true);
    for (const [id, type] of [[46, "tracks"], [47, "users"], [48, "playlists"], [49, "tracks"]]) {
      const transform = byId(id).action.redirect.transform;
      expect(byId(id).priority).toBeGreaterThan(byId(32).priority);
      expect(transform.path).toBe("/search");
      expect(transform.queryTransform.addOrReplaceParams).toEqual([{ key: "type", value: type }]);
    }
  });

  test("translate drops the legacy /translate path so instances do not 404", () => {
    const rule = built.rules.find((r) => r.id === 38);
    expect(rule).toBeDefined();
    expect(rule.condition.urlFilter).toBe("||translate.google.com/");
    expect(rule.action.redirect.transform.path).toBe("/");
    expect(rule.action.redirect.transform.queryTransform.removeParams).toContain("op");
  });

  test("keeps custom scheme and port in every substitution and transform", () => {
    const all = Object.fromEntries(Object.values(SERVICES).map((svc) => [svc.customKey, "http://localhost:8080"]));
    const allOn = Object.fromEntries(Object.keys(SERVICES).map((key) => [key, true]));
    const customBuilt = L.buildRules(allOn, all, { seed: "x" });
    for (const rule of customBuilt.rules) {
      const redirect = rule.action && rule.action.redirect;
      if (!redirect) continue;
      if (redirect.transform) {
        expect(redirect.transform.host).toBe("localhost");
        expect(redirect.transform.port).toBe("8080");
        expect(redirect.transform.scheme).toBe("http");
      }
      if (redirect.regexSubstitution) expect(redirect.regexSubstitution.startsWith("http://localhost:8080/")).toBe(true);
    }
  });

  test("uses Soundcloak direct host mapping, not removed stream endpoints", () => {
    const rule = built.rules.find((r) => r.id === 32);
    expect(rule.condition.urlFilter).toBe("||soundcloud.com/");
    expect(built.rules.some((r) => r.id === 33)).toBe(false);
    expect(built.rules.some((r) => ((r.action.redirect || {}).regexSubstitution || "").includes("/stream?url="))).toBe(false);
  });

  test("rewrites Ultimate Guitar search to Freetar's parameter", () => {
    const rule = built.rules.find((r) => r.id === 45);
    const match = new RegExp(rule.condition.regexFilter).exec("https://www.ultimate-guitar.com/search.php?search_type=title&value=hallelujah");
    expect(match && match[1]).toBe("hallelujah");
    expect(rule.action.redirect.regexSubstitution).toContain("/search?search_term=");
  });

  test("drops query strings from captured Bandcamp path values", () => {
    const rule = built.rules.find((r) => r.id === 27);
    const match = new RegExp(rule.condition.regexFilter).exec("https://artist.bandcamp.com/track/song?x=1");
    expect(match && match[3]).toBe("song");
  });

  test("media rules apply to images and media, not only main frames", () => {
    const withMedia = L.buildRules({ ...L.DEFAULT_SERVICES, twitter: true, imgur: true }, {}, { seed: "x" });
    for (const id of [7, 17]) {
      const rule = withMedia.rules.find((r) => r.id === id);
      expect(rule.condition.resourceTypes).toContain("image");
      expect(rule.condition.resourceTypes).toContain("media");
    }
  });

  test("simple URL filters have a domain boundary", () => {
    for (const rule of built.rules) {
      const filter = rule.condition.urlFilter;
      if (filter && filter.startsWith("||") && !filter.includes("/", 2)) throw new Error("unbounded " + filter);
    }
  });

  test("an invalid custom instance builds no rules for that service", () => {
    const result = L.buildRules({ ...L.DEFAULT_SERVICES, youtube: true }, { youtubeInstance: "javascript:" }, { seed: "x" });
    expect(result.rules.some((rule) => rule.id === 1)).toBe(false);
    expect(result.warnings.some((warning) => warning.includes("invalid"))).toBe(true);
  });

  test("skips a service that is enabled without any instance", () => {
    const { rules, warnings } = L.buildRules({ ...L.DEFAULT_SERVICES, wolframAlpha: true }, {}, { seed: "x" });
    expect(rules.some((r) => r.id === 24)).toBe(false);
    expect(warnings.some((w) => w.includes("WolframAlpha"))).toBe(true);
  });

  test("respects disabled services", () => {
    expect(built.rules.some((r) => r.id === 34)).toBe(false);
    expect(built.rules.some((r) => r.id === 1)).toBe(true);
  });
});

describe("manifests and pages", () => {
  test("each manifest declares every origin separately", () => {
    const chrome = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-chrome.json"), "utf8"));
    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    for (const manifest of [chrome, firefox]) {
      expect(manifest.host_permissions).toBeUndefined();
      expect(Array.isArray(manifest.optional_host_permissions)).toBe(true);
      const declared = new Set(manifest.optional_host_permissions);
      for (const svc of Object.values(SERVICES)) {
        for (const origin of svc.origins) expect(declared.has(origin)).toBe(true);
      }
    }
    expect(new Set(chrome.optional_host_permissions)).toEqual(new Set(firefox.optional_host_permissions));
  });

  test("the full service set is present and generated ids fit ALL_RULE_IDS", () => {
    const expected = [
      "youtube", "twitter", "medium", "tiktok", "quora", "fandom", "imdb", "genius",
      "ytmusic", "goodreads", "imgur", "pixiv", "ud", "ultimateGuitar", "twitch",
      "instagram", "wolframAlpha", "bandcamp", "tumblr", "soundcloud", "reddit",
      "instructables", "knowyourmeme", "search", "translate", "snopes", "reuters",
      "stackoverflow",
    ];
    expect(Object.keys(SERVICES).sort()).toEqual(expected.sort());
    const allOn = Object.fromEntries(expected.map((key) => [key, true]));
    const allCustom = Object.fromEntries(Object.values(SERVICES).map((svc) => [svc.customKey, "https://example.org"]));
    const result = L.buildRules(allOn, allCustom, { seed: "x" });
    for (const rule of result.rules) expect(L.ALL_RULE_IDS).toContain(rule.id);
    expect(new Set(result.rules.map((rule) => rule.id)).size).toBe(result.rules.length);
  });

  test("every service is feed-mapped or explicitly dormant", () => {
    const source = readFileSync(join(import.meta.dir, "../scripts/update-instances.mjs"), "utf8");
    const map = /const LIBREDIRECT = \{([\s\S]*?)\n\};/.exec(source);
    const mapped = new Set([...map[1].matchAll(/^\s{2}(\w+):/gm)].map((match) => match[1]));
    const dormantSource = /const DORMANT = new Set\(\[([^\]]*)\]\)/.exec(source);
    const dormant = new Set([...dormantSource[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]));
    for (const key of Object.keys(SERVICES)) {
      expect(mapped.has(key) || dormant.has(key)).toBe(true);
    }
    for (const key of dormant) expect(SERVICES[key] && SERVICES[key].instances.length).toBeFalsy();
  });

  test("Firefox uses optional hosts and a data-collection-compatible minimum", () => {
    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    expect(firefox.host_permissions).toBeUndefined();
    expect(Array.isArray(firefox.optional_host_permissions)).toBe(true);
    expect(Number.parseInt(firefox.browser_specific_settings.gecko.strict_min_version, 10)).toBeGreaterThanOrEqual(140);
    expect(Number.parseInt(firefox.browser_specific_settings.gecko_android.strict_min_version, 10)).toBeGreaterThanOrEqual(142);
    expect(firefox.browser_specific_settings.gecko.data_collection_permissions.required).toEqual(["none"]);
  });

  test("version is consistent across manifests, package and changelog", () => {
    const chrome = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-chrome.json"), "utf8"));
    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, "../package.json"), "utf8"));
    const changelog = readFileSync(join(import.meta.dir, "../CHANGELOG.md"), "utf8");
    expect(chrome.version).toBe(firefox.version);
    expect(pkg.version).toBe(chrome.version);
    expect(changelog).toContain("## " + chrome.version);
    expect(chrome.version).toBe("1.3.0");
  });

  test("README defaults and CHANGELOG counts match the shipped data", () => {
    const readme = readFileSync(join(import.meta.dir, "../README.md"), "utf8");
    const changelog = readFileSync(join(import.meta.dir, "../CHANGELOG.md"), "utf8");
    const aliases = { twitter: "X / Twitter", search: "Search on Google", stackoverflow: "Stack Overflow / Stack Exchange" };
    const rows = readme.split("\n").filter((line) => line.startsWith("| "));
    for (const [key, svc] of Object.entries(SERVICES)) {
      const label = aliases[key] || svc.name;
      const row = rows.find((line) => line.startsWith("| " + label + " |") || line.startsWith("| [" + label + "]("));
      expect(row, key + " has a README row").toBeDefined();
      expect(row.trim().endsWith("| " + (svc.defaultEnabled ? "on" : "off") + " |"), key + " README default").toBe(true);
    }
    const hosts = Object.values(SERVICES).reduce((sum, svc) => sum + svc.instances.length, 0);
    const verified = Object.values(SERVICES).reduce((sum, svc) => sum + svc.instances.filter((i) => i.status === "verified").length, 0);
    expect(changelog).toContain(Object.keys(SERVICES).length + " services, " + hosts + " hosts kept, " + verified + " verified");
    const names = Object.values(SERVICES).filter((svc) => svc.defaultEnabled).map((svc) => svc.name).sort();
    const match = changelog.match(/Verified and on:\s*([\s\S]*?)\./);
    expect(match, "CHANGELOG default-on list").not.toBeNull();
    const listed = match[1].replace(/\s+/g, " ").split(/,\s*/).sort();
    expect(listed).toEqual(names);
  });

  test("privacy copy names the third-party frontend and makes no absolute claim", () => {
    const onboarding = readFileSync(join(import.meta.dir, "../src/onboarding.js"), "utf8").toLowerCase();
    const readme = readFileSync(join(import.meta.dir, "../README.md"), "utf8").toLowerCase();
    expect(onboarding).not.toContain("no data leaves your browser");
    expect(onboarding).toContain("third-party frontend");
    expect(readme).toContain("third-party");
    expect(readme).toContain("frontend");
    expect(readme).toContain("optional");
  });

  test("popup has an input and checkbox for every service", () => {
    const html = readFileSync(join(import.meta.dir, "../src/popup/popup.html"), "utf8");
    for (const [key, svc] of Object.entries(SERVICES)) {
      expect(html).toContain('id="' + key + '"');
      expect(html).toContain('id="' + svc.customKey + '"');
    }
  });

  test("pages load instances before lib before their own script", () => {
    const popup = readFileSync(join(import.meta.dir, "../src/popup/popup.html"), "utf8");
    const onboarding = readFileSync(join(import.meta.dir, "../src/onboarding.html"), "utf8");
    expect(popup.indexOf('../instances.js')).toBeLessThan(popup.indexOf('../lib.js'));
    expect(popup.indexOf('../lib.js')).toBeLessThan(popup.indexOf('popup.js'));
    expect(onboarding.indexOf('./instances.js')).toBeLessThan(onboarding.indexOf('./lib.js'));
    expect(onboarding.indexOf('./lib.js')).toBeLessThan(onboarding.indexOf('./onboarding.js'));

    const firefox = JSON.parse(readFileSync(join(import.meta.dir, "../src/manifest-firefox.json"), "utf8"));
    expect(firefox.background.scripts).toEqual(["instances.js", "lib.js", "background.js"]);

    const worker = readFileSync(join(import.meta.dir, "../src/background.js"), "utf8");
    const call = /importScripts\(([^)]*)\)/.exec(worker);
    const imports = call ? [...call[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]) : [];
    expect(imports).toEqual(["instances.js", "lib.js"]);
  });

  test("scripts parse", () => {
    for (const file of ["background.js", "lib.js", "popup/popup.js", "onboarding.js"]) {
      const source = readFileSync(join(import.meta.dir, "../src", file), "utf8");
      expect(() => new Function(source)).not.toThrow();
    }
  });
});
