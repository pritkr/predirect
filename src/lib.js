/* Predirect rule engine and settings helpers.
 * Loaded as a classic script (service worker importScripts / Firefox background.scripts)
 * and as a side-effect module by the tests. Exposes globalThis.PredirectLib.
 */
(function (root) {
  "use strict";

  const DATA = root.PREDIRECT_DATA || { services: {} };
  const SERVICES = DATA.services || {};
  const SERVICE_KEYS = Object.keys(SERVICES);
  const ALL_RULE_IDS = Array.from({ length: 80 }, (_, i) => i + 1);

  const DEFAULT_SERVICES = {};
  const DEFAULT_CUSTOM_INSTANCES = {};
  for (const [key, svc] of Object.entries(SERVICES)) {
    DEFAULT_SERVICES[key] = Boolean(svc.defaultEnabled);
    DEFAULT_CUSTOM_INSTANCES[svc.customKey] = "";
  }

  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function dayKey(date) {
    return (date || new Date()).toISOString().slice(0, 10);
  }

  /** Parse a user-supplied instance. Rejects credentials because DNR cannot carry them. */
  function parseInstance(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : "https://" + raw;
    let url;
    try { url = new URL(withScheme); } catch { return { error: "Not a valid URL" }; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http(s) instances are supported" };
    if (url.username || url.password) return { error: "Basic-auth URLs are not supported" };
    const host = url.hostname;
    if (!host || !/^[a-z0-9.-]+$/i.test(host) || host.startsWith(".") || host.endsWith(".")) return { error: "Not a valid hostname" };
    const originOnly = url.pathname === "/" && !url.search && !url.hash;
    return {
      scheme: url.protocol.slice(0, -1),
      host,
      port: url.port || "",
      warning: originOnly ? "" : "Only the origin is used; the path is ignored",
    };
  }

  function instancesFor(service) {
    const svc = SERVICES[service];
    if (!svc || !Array.isArray(svc.instances)) return [];
    return svc.instances.filter((i) => i && typeof i.host === "string" && i.host);
  }

  function weightedPick(list, seed) {
    const total = list.reduce((sum, item) => sum + Math.max(1, item.score || 1), 0);
    let target = hash(seed) % total;
    for (const item of list) {
      target -= Math.max(1, item.score || 1);
      if (target < 0) return item;
    }
    return list[list.length - 1];
  }

  /**
   * Pick the instance for a service. A valid custom instance always wins.
   * Otherwise the daily seed picks from the five highest-ranked instances, so
   * load is spread without ever landing on a dead host.
   */
  function pickInstance(service, customInstances, seed, date) {
    const svc = SERVICES[service];
    if (!svc) return null;
    const custom = parseInstance(customInstances && customInstances[svc.customKey]);
    if (custom && !custom.error) return { scheme: custom.scheme, host: custom.host, port: custom.port, custom: true, warning: custom.warning };
    const pool = instancesFor(service);
    if (!pool.length) return null;
    const top = pool.slice(0, 5);
    const picked = weightedPick(top, [seed || "install", dayKey(date), service].join("|"));
    return { scheme: "https", host: picked.host, port: "", custom: false, score: picked.score, status: picked.status };
  }

  function mergeSettings(saved) {
    const services = {};
    const customInstances = {};
    const stored = (saved && saved.redirectServices) || {};
    const storedCustom = (saved && saved.customInstances) || {};
    for (const [key, svc] of Object.entries(SERVICES)) {
      services[key] = typeof stored[key] === "boolean" ? stored[key] : Boolean(svc.defaultEnabled);
      customInstances[svc.customKey] = typeof storedCustom[svc.customKey] === "string" ? storedCustom[svc.customKey] : "";
    }
    return { redirectServices: services, customInstances };
  }

  function transformFor(instance) {
    const transform = { scheme: instance.scheme || "https", host: instance.host };
    if (instance.port) transform.port = instance.port;
    return transform;
  }

  function redirectRule(id, priority, filter, instance, extraCondition) {
    return {
      id,
      priority,
      condition: Object.assign(
        { urlFilter: filter, resourceTypes: ["main_frame"], excludedInitiatorDomains: [instance.host], excludedRequestDomains: [instance.host] },
        extraCondition || {}
      ),
      action: { type: "redirect", redirect: { transform: transformFor(instance) } },
    };
  }

  function substitutionRule(id, priority, regexFilter, substitution, extraCondition) {
    return {
      id,
      priority,
      condition: Object.assign({ regexFilter, resourceTypes: ["main_frame"] }, extraCondition || {}),
      action: { type: "redirect", redirect: { regexSubstitution: substitution } },
    };
  }

  function buildRules(settings, customInstances, options) {
    const opts = options || {};
    const ruleBook = [];
    const warnings = [];
    const used = {};
    const enabled = settings || {};
    const origin = (instance) => (instance.scheme || "https") + "://" + instance.host;

    function pick(service) {
      const instance = opts.resolve ? opts.resolve(service) : pickInstance(service, customInstances, opts.seed, opts.date);
      if (!instance) return null;
      used[service] = instance;
      return instance;
    }

    const youtube = enabled.youtube ? pick("youtube") : null;
    if (enabled.youtube && !youtube) warnings.push("YouTube is enabled but has no working instance");
    if (youtube) {
      ruleBook.push({
        id: 1,
        priority: 1,
        condition: {
          urlFilter: "||youtube.com",
          resourceTypes: ["main_frame"],
          excludedInitiatorDomains: [youtube.host],
          excludedRequestDomains: ["accounts.youtube.com", "studio.youtube.com"],
        },
        action: { type: "redirect", redirect: { transform: transformFor(youtube) } },
      });
      ruleBook.push({
        id: 2,
        priority: 1,
        condition: { urlFilter: "||youtube.com/embed", resourceTypes: ["sub_frame"] },
        action: { type: "redirect", redirect: { transform: transformFor(youtube) } },
      });
      ruleBook.push({
        id: 3,
        priority: 1,
        condition: { urlFilter: "||youtube-nocookie.com/embed", resourceTypes: ["sub_frame"] },
        action: { type: "redirect", redirect: { transform: transformFor(youtube) } },
      });
      ruleBook.push(substitutionRule(43, 2, "^https?://youtu\\.be/([A-Za-z0-9_-]{6,})(?:[?#].*)?$", "https://" + youtube.host + "/watch?v=\\1"));
      ruleBook.push(substitutionRule(44, 2, "^https?://(?:www\\.|m\\.)?youtube\\.com/shorts/([A-Za-z0-9_-]{6,})(?:[?#].*)?$", "https://" + youtube.host + "/watch?v=\\1"));
    }

    const twitter = enabled.twitter ? pick("twitter") : null;
    if (enabled.twitter && !twitter) warnings.push("Twitter is enabled but has no working instance");
    if (twitter) {
      ruleBook.push(redirectRule(4, 1, "||twitter.com", twitter));
      ruleBook.push(redirectRule(5, 1, "||x.com", twitter));
      ruleBook.push(substitutionRule(6, 1, "^https://t\\.co/(.*)$", origin(twitter) + "/t.co/\\1"));
      ruleBook.push(substitutionRule(7, 1, "^https://(pbs|video)\\.twimg\\.com/(.*)$", origin(twitter) + "/pic/\\1.twimg.com/\\2"));
    }

    const simple = [
      ["medium", 8, "||medium.com"],
      ["tiktok", 9, "||tiktok.com"],
      ["quora", 10, "||quora.com"],
      ["imdb", 12, "||imdb.com"],
      ["genius", 13, "||genius.com"],
      ["goodreads", 15, "||goodreads.com"],
      ["ud", 20, "||urbandictionary.com"],
      ["ultimateGuitar", 21, "||ultimate-guitar.com"],
      ["twitch", 22, "||twitch.tv"],
      ["instagram", 23, "||instagram.com"],
      ["wolframAlpha", 24, "||wolframalpha.com"],
      ["reddit", 34, "||reddit.com"],
      ["instructables", 35, "||instructables.com"],
      ["knowyourmeme", 36, "||knowyourmeme.com"],
      ["snopes", 39, "||snopes.com"],
      ["reuters", 40, "||reuters.com"],
    ];
    for (const [service, id, filter] of simple) {
      if (!enabled[service]) continue;
      const instance = pick(service);
      if (!instance) { warnings.push(SERVICES[service].name + " is enabled but has no working instance"); continue; }
      ruleBook.push(redirectRule(id, 1, filter, instance));
    }

    const fandom = enabled.fandom ? pick("fandom") : null;
    if (enabled.fandom && !fandom) warnings.push("Fandom is enabled but has no working instance");
    if (fandom) {
      ruleBook.push(substitutionRule(11, 2, "^https://([^/.]+)\\.fandom\\.com/(.*)$", origin(fandom) + "/\\1/\\2", { excludedRequestDomains: ["www.fandom.com"] }));
    }

    const ytmusic = enabled.ytmusic ? pick("ytmusic") : null;
    if (enabled.ytmusic && !ytmusic) warnings.push("YouTube Music is enabled but has no working instance");
    if (ytmusic) {
      ruleBook.push({
        id: 14,
        priority: 2,
        condition: { urlFilter: "||music.youtube.com", resourceTypes: ["main_frame"], excludedInitiatorDomains: [ytmusic.host], excludedRequestDomains: [ytmusic.host] },
        action: { type: "redirect", redirect: { transform: transformFor(ytmusic) } },
      });
    }

    const imgur = enabled.imgur ? pick("imgur") : null;
    if (enabled.imgur && !imgur) warnings.push("Imgur is enabled but has no working instance");
    if (imgur) {
      ruleBook.push(redirectRule(16, 1, "||imgur.com", imgur));
      ruleBook.push(substitutionRule(17, 2, "^https?://i\\.stack\\.imgur\\.com(/.*)?$", origin(imgur) + "/stack\\1"));
    }

    const pixiv = enabled.pixiv ? pick("pixiv") : null;
    if (enabled.pixiv && !pixiv) warnings.push("Pixiv is enabled but has no working instance");
    if (pixiv) {
      ruleBook.push(redirectRule(18, 1, "||pixiv.net", pixiv));
      ruleBook.push(substitutionRule(19, 2, "^https?://(?:www\\.)?pixiv\\.net/en(/.*)?$", origin(pixiv) + "\\1"));
    }

    const bandcamp = enabled.bandcamp ? pick("bandcamp") : null;
    if (enabled.bandcamp && !bandcamp) warnings.push("Bandcamp is enabled but has no working instance");
    if (bandcamp) {
      ruleBook.push(redirectRule(25, 1, "||bandcamp.com", bandcamp));
      ruleBook.push(substitutionRule(26, 2, "^https://([^/.]+)\\.bandcamp\\.com/$", origin(bandcamp) + "/artist.php?name=\\1"));
      ruleBook.push(substitutionRule(27, 3, "^https://([^/.]+)\\.bandcamp\\.com/(track|album)/(.*)$", origin(bandcamp) + "/release.php?artist=\\1&type=\\2&name=\\3"));
      ruleBook.push(substitutionRule(28, 2, "^https://bandcamp\\.com/search\\?q=(.*)$", origin(bandcamp) + "/search.php?query=\\1"));
    }

    const tumblr = enabled.tumblr ? pick("tumblr") : null;
    if (enabled.tumblr && !tumblr) warnings.push("Tumblr is enabled but has no working instance");
    if (tumblr) {
      ruleBook.push(redirectRule(29, 1, "||tumblr.com", tumblr));
      ruleBook.push(substitutionRule(30, 2, "^https://([^/.]+)\\.tumblr\\.com/(.*)$", origin(tumblr) + "/\\1/\\2", { excludedRequestDomains: ["www.tumblr.com"] }));
      ruleBook.push(substitutionRule(31, 3, "^https://([^/.]+)\\.tumblr\\.com/post/(.*)$", origin(tumblr) + "/\\1/\\2", { excludedRequestDomains: ["www.tumblr.com"] }));
    }

    const soundcloud = enabled.soundcloud ? pick("soundcloud") : null;
    if (enabled.soundcloud && !soundcloud) warnings.push("SoundCloud is enabled but has no working instance");
    if (soundcloud) {
      ruleBook.push(substitutionRule(32, 2, "^https?://(?:www\\.)?soundcloud\\.com/?$", origin(soundcloud) + "/kiosk?serviceId=1", { excludedInitiatorDomains: [soundcloud.host] }));
      ruleBook.push(substitutionRule(33, 1, "^https://soundcloud\\.com/(.*)$", origin(soundcloud) + "/stream?url=https://soundcloud.com/\\1"));
    }

    const search = enabled.search ? pick("search") : null;
    if (enabled.search && !search) warnings.push("Search is enabled but has no working instance");
    if (search) {
      ruleBook.push({
        id: 37,
        priority: 1,
        condition: { urlFilter: "||www.google.com/search", resourceTypes: ["main_frame"], excludedInitiatorDomains: [search.host] },
        action: {
          type: "redirect",
          redirect: {
            transform: {
              scheme: search.scheme || "https",
              host: search.host,
              queryTransform: {
                removeParams: ["client", "sclient", "source", "aq", "pq", "sa", "swrnum", "as_q", "oi", "resnum", "sourceid", "ie", "gs_lcrp", "oq", "newwindow", "safe", "pws", "complete", "as_qdr", "adtest"],
              },
            },
          },
        },
      });
    }

    const translate = enabled.translate ? pick("translate") : null;
    if (enabled.translate && !translate) warnings.push("Translate is enabled but has no working instance");
    if (translate) {
      ruleBook.push({
        id: 38,
        priority: 1,
        condition: { urlFilter: "||translate.google.com", resourceTypes: ["main_frame"], excludedInitiatorDomains: [translate.host] },
        action: { type: "redirect", redirect: { transform: { scheme: translate.scheme || "https", host: translate.host, queryTransform: { removeParams: ["op"] } } } },
      });
    }

    const stackoverflow = enabled.stackoverflow ? pick("stackoverflow") : null;
    if (enabled.stackoverflow && !stackoverflow) warnings.push("Stack Overflow is enabled but has no working instance");
    if (stackoverflow) {
      ruleBook.push(redirectRule(41, 1, "||stackoverflow.com", stackoverflow));
      ruleBook.push(substitutionRule(42, 1, "^https://([^/.]+)\\.stackexchange\\.com/questions/(.*)$", origin(stackoverflow) + "/exchange/\\1/questions/\\2"));
    }

    const ids = new Set();
    for (const rule of ruleBook) {
      if (ids.has(rule.id)) throw new Error("Duplicate rule id " + rule.id);
      ids.add(rule.id);
    }
    return { rules: ruleBook, warnings, used };
  }

  function requiredOrigins(serviceKeys, services) {
    const keys = serviceKeys || SERVICE_KEYS;
    const set = new Set();
    for (const key of keys) {
      const svc = (services || SERVICES)[key];
      if (svc && Array.isArray(svc.origins)) for (const origin of svc.origins) set.add(origin);
    }
    return [...set];
  }

  root.PredirectLib = {
    DATA,
    SERVICES,
    SERVICE_KEYS,
    DEFAULT_SERVICES,
    DEFAULT_CUSTOM_INSTANCES,
    ALL_RULE_IDS,
    dayKey,
    hash,
    instancesFor,
    mergeSettings,
    parseInstance,
    pickInstance,
    requiredOrigins,
    buildRules,
  };
})(globalThis);
