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
  // Stored when the user typed something unparseable. It carries no URL data,
  // and keeps the service fail-closed instead of falling back to a public host.
  const INVALID_CUSTOM = "!invalid";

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
    if (/[\u0000-\u001f\u007f]/.test(raw)) return { error: "Invalid characters in URL" };
    if (/^[a-z][a-z0-9+.-]*:$/i.test(raw)) return { error: "Only http(s) instances are supported" };
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : "https://" + raw;
    let url;
    try { url = new URL(withScheme); } catch { return { error: "Not a valid URL" }; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http(s) instances are supported" };
    if (url.username || url.password) return { error: "Basic-auth URLs are not supported" };
    const host = url.hostname.toLowerCase();
    if (!host) return { error: "Not a valid hostname" };
    if (!host.includes(".") && host !== "localhost") return { error: "Enter a full hostname, e.g. example.org" };
    const labels = host.split(".");
    if (labels.some((label) => !label || label.length > 63 || !/^[a-z0-9-]+$/.test(label) || label.startsWith("-") || label.endsWith("-"))) {
      return { error: "Not a valid hostname" };
    }
    // IPv6 literals are rejected by the hostname/label checks above, so the
    // only custom loopback forms that can work are these two.
    const loopback = host === "localhost" || host === "127.0.0.1";
    if (url.protocol === "http:" && !loopback) return { error: "HTTP is only allowed for localhost" };
    const originOnly = url.pathname === "/" && !url.search && !url.hash;
    let warning = originOnly ? "" : "Only the origin is used; the path is ignored";
    if (url.protocol === "http:") {
      warning = "HTTP is not encrypted. Use it only for a local instance." + (warning ? " " + warning : "");
    }
    return {
      scheme: url.protocol.slice(0, -1),
      host,
      port: url.port || "",
      warning,
    };
  }

  /** Canonical stored form: scheme://host[:port], or "" when invalid. */
  function normalizeCustom(value) {
    if (value == null || !String(value).trim()) return "";
    const parsed = parseInstance(value);
    if (!parsed || parsed.error) return "";
    return parsed.scheme + "://" + parsed.host + (parsed.port ? ":" + parsed.port : "");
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
   * An invalid custom value fails closed instead of leaking traffic to an
   * unrelated public instance. Automatic picks prefer verified hosts and only
   * fall back to challenge hosts when no verified instance exists.
   */
  function pickInstance(service, customInstances, seed, date) {
    const svc = SERVICES[service];
    if (!svc) return null;
    const rawCustom = customInstances && customInstances[svc.customKey];
    if (rawCustom && String(rawCustom).trim()) {
      const custom = parseInstance(rawCustom);
      if (!custom || custom.error) return null;
      return { scheme: custom.scheme, host: custom.host, port: custom.port, custom: true, warning: custom.warning };
    }
    const pool = instancesFor(service);
    const verified = pool.filter((instance) => instance.status === "verified");
    const candidates = verified.length ? verified : pool;
    if (!candidates.length) return null;
    const top = candidates.slice(0, 5);
    const picked = weightedPick(top, [seed || "install", dayKey(date), service].join("|"));
    return { scheme: "https", host: picked.host, port: "", custom: false, score: picked.score, status: picked.status };
  }

  function mergeSettings(saved) {
    const services = {};
    const customInstances = {};
    const stored = (saved && saved.redirectServices) || {};
    const storedCustom = (saved && saved.customInstances) || {};
    for (const [key, svc] of Object.entries(SERVICES)) {
      const raw = storedCustom[svc.customKey];
      let invalid = false;
      let custom = "";
      if (typeof raw === "string" && raw.trim()) {
        if (raw === INVALID_CUSTOM) invalid = true;
        else {
          custom = normalizeCustom(raw);
          if (!custom) invalid = true;
        }
      }
      customInstances[svc.customKey] = invalid ? INVALID_CUSTOM : custom;
      const enabled = typeof stored[key] === "boolean" ? stored[key] : Boolean(svc.defaultEnabled);
      services[key] = invalid ? false : enabled;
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
    const origin = (instance) => (instance.scheme || "https") + "://" + instance.host + (instance.port ? ":" + instance.port : "");

    function customError(service) {
      const svc = SERVICES[service];
      const raw = svc && customInstances && customInstances[svc.customKey];
      if (!raw || !String(raw).trim()) return "";
      const parsed = parseInstance(raw);
      return parsed && parsed.error ? parsed.error : "";
    }

    function pick(service) {
      const invalid = customError(service);
      if (invalid) {
        warnings.push(SERVICES[service].name + ": custom instance is invalid (" + invalid + ")");
        return null;
      }
      const instance = opts.resolve ? opts.resolve(service) : pickInstance(service, customInstances, opts.seed, opts.date);
      if (!instance) return null;
      used[service] = instance;
      return instance;
    }

    const youtube = enabled.youtube ? pick("youtube") : null;
    if (enabled.youtube && !youtube) warnings.push("YouTube is enabled but has no working instance");
    if (youtube) {
      // Chrome's ||youtube.com/ also matches tv., consent. and music.
      // subdomains, which Piped cannot serve. Limit the redirect to the site
      // itself, and leave /redirect links (used by "copy link" outbound
      // warnings) on YouTube.
      ruleBook.push({
        id: 1,
        priority: 1,
        condition: {
          regexFilter: "^https?://(?:www\\.|m\\.)?youtube\\.com/",
          resourceTypes: ["main_frame"],
          excludedInitiatorDomains: [youtube.host],
          excludedRequestDomains: [youtube.host],
        },
        action: { type: "redirect", redirect: { transform: transformFor(youtube) } },
      });
      ruleBook.push({
        id: 53,
        priority: 4,
        condition: {
          regexFilter: "^https?://(?:www\\.|m\\.)?youtube\\.com/redirect(?:[/?#]|$)",
          resourceTypes: ["main_frame"],
        },
        action: { type: "allow" },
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
      ruleBook.push(substitutionRule(43, 2, "^https?://youtu\\.be/([A-Za-z0-9_-]{6,})(?:[/?#].*)?$", origin(youtube) + "/watch?v=\\1", { excludedRequestDomains: [youtube.host] }));
      ruleBook.push(substitutionRule(44, 2, "^https?://(?:www\\.|m\\.)?youtube\\.com/shorts/([A-Za-z0-9_-]{6,})(?:[/?#].*)?$", origin(youtube) + "/watch?v=\\1", { excludedRequestDomains: [youtube.host] }));
    }

    const twitter = enabled.twitter ? pick("twitter") : null;
    if (enabled.twitter && !twitter) warnings.push("Twitter is enabled but has no working instance");
    if (twitter) {
      // Keep api./platform. hosts and OAuth endpoints on Twitter: Nitter does
      // not implement them, so redirecting breaks third-party sign-in.
      ruleBook.push({
        id: 4,
        priority: 1,
        condition: {
          regexFilter: "^https?://(?:www\\.|mobile\\.)?(?:twitter|x)\\.com/",
          resourceTypes: ["main_frame"],
          excludedInitiatorDomains: [twitter.host],
          excludedRequestDomains: [twitter.host],
        },
        action: { type: "redirect", redirect: { transform: transformFor(twitter) } },
      });
      ruleBook.push({
        id: 54,
        priority: 4,
        condition: {
          regexFilter: "^https?://(?:www\\.|mobile\\.)?(?:twitter|x)\\.com/(?:i/oauth2|oauth)(?:[/?#]|$)",
          resourceTypes: ["main_frame", "sub_frame"],
        },
        action: { type: "allow" },
      });
      ruleBook.push(substitutionRule(6, 1, "^https?://t\\.co/([^?#]+)(?:[?#].*)?$", origin(twitter) + "/t.co/\\1", { excludedRequestDomains: [twitter.host] }));
      ruleBook.push(substitutionRule(7, 1, "^https?://(pbs|video)\\.twimg\\.com/([^?#]+)(?:[?#].*)?$", origin(twitter) + "/pic/\\1.twimg.com/\\2", { resourceTypes: ["main_frame", "image", "media"], excludedRequestDomains: [twitter.host] }));
    }

    const simple = [
      ["medium", 8, "||medium.com/"],
      ["tiktok", 9, "||tiktok.com/"],
      ["quora", 10, "||quora.com/"],
      ["imdb", 12, "||imdb.com/"],
      ["genius", 13, "||genius.com/", ["api.genius.com", "docs.genius.com"]],
      ["goodreads", 15, "||goodreads.com/"],
      ["ud", 20, "||urbandictionary.com/"],
      ["twitch", 22, "||twitch.tv/", ["dashboard.twitch.tv", "dev.twitch.tv"]],
      ["instagram", 23, "||instagram.com/"],
      ["wolframAlpha", 24, "||wolframalpha.com/"],
      ["reddit", 34, "||reddit.com/"],
      ["instructables", 35, "||instructables.com/"],
      ["knowyourmeme", 36, "||knowyourmeme.com/"],
      ["snopes", 39, "||snopes.com/"],
      ["reuters", 40, "||reuters.com/"],
    ];
    for (const [service, id, filter, extraHosts] of simple) {
      if (!enabled[service]) continue;
      const instance = pick(service);
      if (!instance) { warnings.push(SERVICES[service].name + " is enabled but has no working instance"); continue; }
      const extra = extraHosts
        ? { excludedRequestDomains: [instance.host, ...extraHosts] }
        : undefined;
      ruleBook.push(redirectRule(id, 1, filter, instance, extra));
    }

    if (used.twitch) {
      // SafeTwitch serves clips at /clip/<slug>; clips.twitch.tv/<slug> would
      // otherwise be passed through as the bare slug.
      ruleBook.push(substitutionRule(51, 2, "^https?://clips\\.twitch\\.tv/([^?#]+)(\\?[^#]*)?(?:#.*)?$", origin(used.twitch) + "/clip/\\1\\2", { excludedRequestDomains: [used.twitch.host] }));
      // The embed form carries the slug in ?clip=, so the generic path rule
      // would otherwise rewrite /embed?clip=... to the slug "embed".
      ruleBook.push(substitutionRule(52, 3, "^https?://clips\\.twitch\\.tv/embed\\?(?:[^#]*&)?clip=([^&#]+)(?:[&#].*)?$", origin(used.twitch) + "/clip/\\1", { resourceTypes: ["main_frame", "sub_frame"], excludedRequestDomains: [used.twitch.host] }));
    }

    const ultimateGuitar = enabled.ultimateGuitar ? pick("ultimateGuitar") : null;
    if (enabled.ultimateGuitar && !ultimateGuitar) warnings.push("Ultimate Guitar is enabled but has no working instance");
    if (ultimateGuitar) {
      ruleBook.push(redirectRule(21, 1, "||ultimate-guitar.com/", ultimateGuitar));
      // Freetar has no artist pages, so let them load on Ultimate Guitar itself
      // instead of redirecting to a 404.
      ruleBook.push({
        id: 50,
        priority: 4,
        condition: { regexFilter: "^https?://(?:www\\.)?ultimate-guitar\\.com/artist(?:/|$)", resourceTypes: ["main_frame"] },
        action: { type: "allow" },
      });
      ruleBook.push(substitutionRule(45, 2, "^https?://(?:www\\.)?ultimate-guitar\\.com/search\\.php\\?(?:[^#]*&)?value=([^&#]*)(?:[&#].*)?$", origin(ultimateGuitar) + "/search?search_term=\\1", { excludedRequestDomains: [ultimateGuitar.host] }));
    }

    const fandom = enabled.fandom ? pick("fandom") : null;
    if (enabled.fandom && !fandom) warnings.push("Fandom is enabled but has no working instance");
    if (fandom) {
      // BreezeWiki serves wiki pages and roots, not Fandom discussions
      // (/f), maps, or other app paths. Two disjoint rules avoid relying on
      // unmatched backreferences in regexSubstitution.
      ruleBook.push(substitutionRule(11, 2, "^https?://([^/.]+)\\.fandom\\.com/wiki/([^?#]*)(?:[?#].*)?$", origin(fandom) + "/\\1/\\2", { excludedRequestDomains: ["www.fandom.com", fandom.host] }));
      ruleBook.push(substitutionRule(55, 2, "^https?://([^/.]+)\\.fandom\\.com(?:/wiki)?/?(?:[?#].*)?$", origin(fandom) + "/\\1/", { excludedRequestDomains: ["www.fandom.com", fandom.host] }));
    }

    const ytmusic = enabled.ytmusic ? pick("ytmusic") : null;
    if (enabled.ytmusic && !ytmusic) warnings.push("YouTube Music is enabled but has no working instance");
    if (ytmusic) {
      ruleBook.push({
        id: 14,
        priority: 2,
        condition: { urlFilter: "||music.youtube.com/", resourceTypes: ["main_frame"], excludedInitiatorDomains: [ytmusic.host], excludedRequestDomains: [ytmusic.host] },
        action: { type: "redirect", redirect: { transform: transformFor(ytmusic) } },
      });
    }

    const imgur = enabled.imgur ? pick("imgur") : null;
    if (enabled.imgur && !imgur) warnings.push("Imgur is enabled but has no working instance");
    if (imgur) {
      ruleBook.push(redirectRule(16, 1, "||imgur.com/", imgur));
      ruleBook.push(substitutionRule(17, 2, "^https?://i\\.stack\\.imgur\\.com(/[^?#]*)?(?:[?#].*)?$", origin(imgur) + "/stack\\1", { resourceTypes: ["main_frame", "image", "media"], excludedRequestDomains: [imgur.host] }));
    }

    const pixiv = enabled.pixiv ? pick("pixiv") : null;
    if (enabled.pixiv && !pixiv) warnings.push("Pixiv is enabled but has no working instance");
    if (pixiv) {
      ruleBook.push(redirectRule(18, 1, "||pixiv.net/", pixiv));
      ruleBook.push(substitutionRule(19, 2, "^https?://(?:www\\.)?pixiv\\.net/en/([^?#]*)(?:[?#].*)?$", origin(pixiv) + "/\\1", { excludedRequestDomains: [pixiv.host] }));
    }

    const bandcamp = enabled.bandcamp ? pick("bandcamp") : null;
    if (enabled.bandcamp && !bandcamp) warnings.push("Bandcamp is enabled but has no working instance");
    if (bandcamp) {
      ruleBook.push(redirectRule(25, 1, "||bandcamp.com/", bandcamp));
      ruleBook.push(substitutionRule(26, 2, "^https?://([^/.]+)\\.bandcamp\\.com/?(?:\\?.*)?$", origin(bandcamp) + "/artist.php?name=\\1", { excludedRequestDomains: ["www.bandcamp.com", bandcamp.host] }));
      ruleBook.push(substitutionRule(27, 3, "^https?://([^/.]+)\\.bandcamp\\.com/(track|album)/([^?#]+)(?:[?#].*)?$", origin(bandcamp) + "/release.php?artist=\\1&type=\\2&name=\\3", { excludedRequestDomains: [bandcamp.host] }));
      ruleBook.push(substitutionRule(28, 2, "^https?://bandcamp\\.com/search\\?(?:[^#]*&)?q=([^&#]*)(?:[&#].*)?$", origin(bandcamp) + "/search.php?query=\\1", { excludedRequestDomains: [bandcamp.host] }));
    }

    const tumblr = enabled.tumblr ? pick("tumblr") : null;
    if (enabled.tumblr && !tumblr) warnings.push("Tumblr is enabled but has no working instance");
    if (tumblr) {
      ruleBook.push(redirectRule(29, 1, "||tumblr.com/", tumblr));
      ruleBook.push(substitutionRule(31, 3, "^https?://([^/.]+)\\.tumblr\\.com/post/([^?#]+)(?:[?#].*)?$", origin(tumblr) + "/\\1/\\2", { excludedRequestDomains: ["www.tumblr.com", tumblr.host] }));
      ruleBook.push(substitutionRule(30, 2, "^https?://([^/.]+)\\.tumblr\\.com/([^?#]*)(?:[?#].*)?$", origin(tumblr) + "/\\1/\\2", { excludedRequestDomains: ["www.tumblr.com", tumblr.host] }));
    }

    const soundcloud = enabled.soundcloud ? pick("soundcloud") : null;
    if (enabled.soundcloud && !soundcloud) warnings.push("SoundCloud is enabled but has no working instance");
    if (soundcloud) {
      // api. and developers. hosts have no Soundcloak route and are not part
      // of the consumer site.
      ruleBook.push(redirectRule(32, 2, "||soundcloud.com/", soundcloud, {
        excludedRequestDomains: ["api.soundcloud.com", "developers.soundcloud.com", soundcloud.host],
      }));
      // Soundcloak only serves /search with a type filter; SoundCloud's own
      // /search, /search/sounds, /search/people and /search/albums paths 404 or
      // 500 when passed through unchanged.
      const soundcloakSearch = (id, pattern, type) => {
        const transform = transformFor(soundcloud);
        transform.path = "/search";
        transform.queryTransform = { addOrReplaceParams: [{ key: "type", value: type }] };
        ruleBook.push({
          id,
          priority: 3,
          condition: {
            regexFilter: pattern,
            resourceTypes: ["main_frame"],
            excludedInitiatorDomains: [soundcloud.host],
            excludedRequestDomains: [soundcloud.host],
          },
          action: { type: "redirect", redirect: { transform } },
        });
      };
      soundcloakSearch(46, "^https?://(?:www\\.|m\\.)?soundcloud\\.com/search/sounds(?:[/?#]|$)", "tracks");
      soundcloakSearch(47, "^https?://(?:www\\.|m\\.)?soundcloud\\.com/search/people(?:[/?#]|$)", "users");
      soundcloakSearch(48, "^https?://(?:www\\.|m\\.)?soundcloud\\.com/search/(?:albums|sets)(?:[/?#]|$)", "playlists");
      soundcloakSearch(49, "^https?://(?:www\\.|m\\.)?soundcloud\\.com/search(?:[?#]|$)", "tracks");
    }

    const search = enabled.search ? pick("search") : null;
    if (enabled.search && !search) warnings.push("Search is enabled but has no working instance");
    if (search) {
      const transform = transformFor(search);
      transform.queryTransform = {
        removeParams: ["client", "sclient", "source", "aq", "pq", "sa", "swrnum", "as_q", "oi", "resnum", "sourceid", "ie", "gs_lcrp", "oq", "newwindow", "safe", "pws", "complete", "as_qdr", "adtest"],
      };
      ruleBook.push({
        id: 37,
        priority: 1,
        condition: { urlFilter: "||google.com/search", resourceTypes: ["main_frame"], excludedInitiatorDomains: [search.host], excludedRequestDomains: [search.host] },
        action: { type: "redirect", redirect: { transform } },
      });
    }

    const translate = enabled.translate ? pick("translate") : null;
    if (enabled.translate && !translate) warnings.push("Translate is enabled but has no working instance");
    if (translate) {
      const transform = transformFor(translate);
      // Google served the classic share form at /translate?u=...; the frontends
      // only have a root UI, so drop the path instead of redirecting to a 404.
      transform.path = "/";
      transform.queryTransform = { removeParams: ["op"] };
      ruleBook.push({
        id: 38,
        priority: 1,
        condition: { urlFilter: "||translate.google.com/", resourceTypes: ["main_frame"], excludedInitiatorDomains: [translate.host], excludedRequestDomains: [translate.host] },
        action: { type: "redirect", redirect: { transform } },
      });
    }

    const stackoverflow = enabled.stackoverflow ? pick("stackoverflow") : null;
    if (enabled.stackoverflow && !stackoverflow) warnings.push("Stack Overflow is enabled but has no working instance");
    if (stackoverflow) {
      ruleBook.push(redirectRule(41, 1, "||stackoverflow.com/", stackoverflow));
      ruleBook.push(substitutionRule(42, 1, "^https?://([^/.]+)\\.stackexchange\\.com/questions/([^?#]+)(?:[?#].*)?$", origin(stackoverflow) + "/exchange/\\1/questions/\\2", { excludedRequestDomains: [stackoverflow.host] }));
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
    INVALID_CUSTOM,
    dayKey,
    hash,
    instancesFor,
    mergeSettings,
    parseInstance,
    normalizeCustom,
    pickInstance,
    requiredOrigins,
    buildRules,
  };
})(globalThis);
