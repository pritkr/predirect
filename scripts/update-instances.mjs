#!/usr/bin/env bun
/**
 * Checks every known frontend instance and regenerates src/instances.js + INSTANCES.md.
 *
 *   bun scripts/update-instances.mjs            # probe live, rewrite files
 *   bun scripts/update-instances.mjs --check    # probe, report, do not write
 *
 * Sources: the lists already in src/instances.js (or src/background.js), plus the
 * daily-tested LibRedirect instance feed. Results are ranked by HTTP health,
 * latency, Cloudflare presence and first-party analytics - the same ranking the
 * extension uses to pick a default instance.
 */
import { readFileSync, writeFileSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WRITE = !process.argv.includes("--check");
const ALLOW_DROP = process.argv.includes("--allow-drop");
// Pin the feed to an immutable commit. Bump this deliberately when refreshing;
// override with LIBREDIRECT_COMMIT for a reviewed upstream update.
const FEED_COMMIT = process.env.LIBREDIRECT_COMMIT || "5b11a002b7c19b65e46aa0845925a2aafc105dc6";
if (!/^[0-9a-f]{40}$/i.test(FEED_COMMIT)) throw new Error("LIBREDIRECT_COMMIT must be a 40-character commit SHA");
const FEED_URL = "https://raw.githubusercontent.com/libredirect/instances/" + FEED_COMMIT + "/data.json";

function hostAllowed(host) {
  const value = String(host || "").toLowerCase();
  if (!value || value.length > 253 || value.includes(":")) return false;
  if (value === "localhost" || value.endsWith(".localhost") || value.endsWith(".local") || value.endsWith(".internal")) return false;
  // Numeric, dotted and shorthand forms (127.1, 10.1, 192.168.1) can resolve to
  // loopback or private ranges; never probe or ship them.
  if (/^[0-9.]+$/.test(value)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) {
    const p = value.split(".").map(Number);
    if (p.some((n) => n > 255)) return false;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return false;
    if (p[0] === 169 && p[1] === 254) return false;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;
    if (p[0] === 192 && p[1] === 168) return false;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false;
  }
  const labels = value.split(".");
  if (labels.length < 2) return false;
  // Hex/octal IPv4 labels (0x7f.0.0.1, 0177.0.0.1) and bare number labels can
  // resolve to private space just like dotted decimals.
  if (labels.every((label) => /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(label))) return false;
  return labels.every((label) => label && label.length <= 63 && /^[a-z0-9-]+$/.test(label) && !label.startsWith("-") && !label.endsWith("-"));
}
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// origins are requested as optional host permissions
const SERVICES = {
  youtube: { name: "YouTube", frontend: "Invidious / Piped / CloudTube", customKey: "youtubeInstance", origins: ["*://*.youtube.com/*", "*://*.youtube-nocookie.com/*", "*://youtu.be/*"], path: "/watch?v=dQw4w9WgXcQ", marker: /rick astley|never gonna give|invidious|piped|cloudtube|<video/i, defaultEnabled: true },
  twitter: { name: "Twitter / X", frontend: "Nitter", customKey: "twitterInstance", origins: ["*://*.twitter.com/*", "*://*.x.com/*", "*://*.t.co/*", "*://*.twimg.com/*"], path: "/search?f=tweets&q=test", marker: /nitter|tweet|search/i, defaultEnabled: true },
  medium: { name: "Medium", frontend: "Scribe / LibMedium", customKey: "mediumInstance", origins: ["*://*.medium.com/*"], path: "/@medium", marker: /scribe|medium|libmedium/i, defaultEnabled: true },
  tiktok: { name: "TikTok", frontend: "ProxiTok", customKey: "tiktokInstance", origins: ["*://*.tiktok.com/*"], path: "/@tiktok", marker: /proxitok|tiktok/i, defaultEnabled: true },
  quora: { name: "Quora", frontend: "Quetre", customKey: "quoraInstance", origins: ["*://*.quora.com/*"], path: "/What-is-life", marker: /quetre|quora|answer/i, defaultEnabled: false },
  fandom: { name: "Fandom", frontend: "BreezeWiki", customKey: "fandomInstance", origins: ["*://*.fandom.com/*"], path: "/wiki/Main_Page", marker: /breeze|fandom|wiki/i, defaultEnabled: true },
  imdb: { name: "IMDb", frontend: "LibremDB", customKey: "imdbInstance", origins: ["*://*.imdb.com/*"], path: "/title/tt0111161", marker: /libremdb|imdb|shawshank/i, defaultEnabled: true },
  genius: { name: "Genius", frontend: "Dumb", customKey: "geniusInstance", origins: ["*://*.genius.com/*"], path: "/artists", marker: /dumb|genius|artist/i, defaultEnabled: true },
  ytmusic: { name: "YouTube Music", frontend: "Hyperpipe", customKey: "ytmusicInstance", origins: ["*://*.youtube.com/*"], path: "/", marker: /hyperpipe|beatbump|music/i, defaultEnabled: true },
  goodreads: { name: "Goodreads", frontend: "BiblioReads", customKey: "goodreadsInstance", origins: ["*://*.goodreads.com/*"], path: "/search?q=test", marker: /biblioreads|goodreads|book/i, defaultEnabled: true },
  imgur: { name: "Imgur", frontend: "Rimgo", customKey: "imgurInstance", origins: ["*://*.imgur.com/*"], path: "/gallery", marker: /rimgo|imgur|gallery/i, defaultEnabled: true },
  pixiv: { name: "Pixiv", frontend: "PixivFE", customKey: "pixivInstance", origins: ["*://*.pixiv.net/*"], path: "/artworks", marker: /pixiv|artwork/i, defaultEnabled: false },
  ud: { name: "Urban Dictionary", frontend: "Rural Dictionary", customKey: "udInstance", origins: ["*://*.urbandictionary.com/*"], path: "/define/test", marker: /rural|dictionary|define/i, defaultEnabled: false },
  ultimateGuitar: { name: "Ultimate Guitar", frontend: "Freetar", customKey: "ultimateGuitarInstance", origins: ["*://*.ultimate-guitar.com/*"], path: "/", marker: /freetar|guitar|tab/i, defaultEnabled: true },
  twitch: { name: "Twitch", frontend: "SafeTwitch", customKey: "twitchInstance", origins: ["*://*.twitch.tv/*"], path: "/directory", marker: /safetwitch|twitch|stream/i, defaultEnabled: true },
  instagram: { name: "Instagram", frontend: "Proxigram", customKey: "instagramInstance", origins: ["*://*.instagram.com/*"], path: "/", marker: /proxigram|instagram|gram/i, defaultEnabled: false },
  wolframAlpha: { name: "WolframAlpha", frontend: "Wolfree", customKey: "wolframAlphaInstance", origins: ["*://*.wolframalpha.com/*"], path: "/", marker: /wolfree|wolfram/i, defaultEnabled: false },
  bandcamp: { name: "Bandcamp", frontend: "Tent", customKey: "bandcampInstance", origins: ["*://*.bandcamp.com/*"], path: "/discover", marker: /tent|bandcamp|discover/i, defaultEnabled: true },
  tumblr: { name: "Tumblr", frontend: "Priviblur", customKey: "tumblrInstance", origins: ["*://*.tumblr.com/*"], path: "/search/test", marker: /priviblur|tumblr|post/i, defaultEnabled: true },
  soundcloud: { name: "SoundCloud", frontend: "Soundcloak", customKey: "soundcloudInstance", origins: ["*://*.soundcloud.com/*"], path: "/discover", marker: /soundcloak|soundcloud|track/i, defaultEnabled: true },
  reddit: { name: "Reddit", frontend: "Redlib", customKey: "redditInstance", origins: ["*://*.reddit.com/*"], path: "/r/popular", marker: /redlib|reddit/i, defaultEnabled: true },
  instructables: { name: "Instructables", frontend: "Structables", customKey: "instructablesInstance", origins: ["*://*.instructables.com/*"], path: "/", marker: /structables|instructable/i, defaultEnabled: false },
  knowyourmeme: { name: "Know Your Meme", frontend: "MeMe", customKey: "knowyourmemeInstance", origins: ["*://*.knowyourmeme.com/*"], path: "/", marker: /meme|knowyourmeme/i, defaultEnabled: false },
  search: { name: "Search", frontend: "SearXNG", customKey: "searchInstance", origins: ["*://google.com/*", "*://www.google.com/*"], path: "/search?q=test", marker: /searx/i, defaultEnabled: false },
  translate: { name: "Translate", frontend: "Mozhi / SimplyTranslate / Lingva", customKey: "translateInstance", origins: ["*://translate.google.com/*"], path: "/?sl=auto&tl=es&text=hello", marker: /mozhi|simplytranslate|lingva|translate/i, defaultEnabled: true },
  snopes: { name: "Snopes", frontend: "Suds", customKey: "snopesInstance", origins: ["*://*.snopes.com/*"], path: "/", marker: /suds|snopes/i, defaultEnabled: false },
  reuters: { name: "Reuters", frontend: "Neuters", customKey: "reutersInstance", origins: ["*://*.reuters.com/*"], path: "/", marker: /neuters|reuters/i, defaultEnabled: false },
  stackoverflow: { name: "Stack Overflow", frontend: "AnonymousOverflow", customKey: "stackoverflowInstance", origins: ["*://*.stackoverflow.com/*", "*://*.stackexchange.com/*"], path: "/questions", marker: /anonymousoverflow|anonymous overflow|stack/i, defaultEnabled: false },
};

// LibRedirect service keys -> our service keys
const LIBREDIRECT = {
  youtube: ["invidious", "piped", "cloudtube"],
  twitter: ["nitter"],
  medium: ["scribe", "libMedium"],
  tiktok: ["proxiTok"],
  quora: ["quetre"],
  fandom: ["breezeWiki"],
  imdb: ["libremdb"],
  genius: ["dumb"],
  ytmusic: ["hyperpipe"],
  goodreads: ["biblioReads"],
  imgur: ["rimgo"],
  pixiv: ["pixivFe"],
  ud: ["ruralDictionary"],
  ultimateGuitar: ["freetar"],
  twitch: ["safetwitch"],
  instagram: ["proxigram"],
  bandcamp: ["tent"],
  tumblr: ["priviblur"],
  soundcloud: ["soundcloak"],
  reddit: ["redlib"],
  instructables: ["structables"],
  search: ["searxng"],
  translate: ["mozhi", "simplyTranslate"],
  snopes: ["suds"],
  reuters: ["neuters"],
  stackoverflow: ["anonymousOverflow"],
};

// Services with no entry in the pinned feed and no known hosts. They can only
// be enabled with a custom instance, so the generator cannot discover them;
// tests keep this list in sync with the service table.
const DORMANT = new Set(["wolframAlpha", "knowyourmeme"]);

const CHALLENGE = [/just a moment/i, /making sure you.{0,5}re not a bot/i, /checking (?:if|whether) (?:the site connection|you|wolf)/i, /not a bot/i, /attention required/i, /enable javascript and cookies/i, /ddos-guard/i, /verify you are human/i, /checking your browser/i, /gandalf/i];
const DEAD = [/domain (is )?for sale/i, /porkbun\.com/i, /afternic/i, /sedo\.com/i, /currently unavailable/i, /decommissioned/i, /service (is )?(unavailable|suspended)/i, /welcome to nginx/i, /site not found/i, /account suspended/i, /410 gone/i, /parklogic/i, /parkingcrew/i, /sedoparking/i, /hugedomains/i, /dan\.com/i, /domain parking/i];
const BAD = [/error parsing the url/i, /not built to browse/i, /^error\b/i, /page not found/i, /internal server error/i, /bad gateway/i, /502 bad gateway/i, /422 unprocessable/i];
const ANALYTICS = [/googletagmanager/i, /google-analytics/i, /adsbygoogle/i, /doubleclick/i, /cloudflareinsights/i, /plausible\.io/i, /umami/i, /matomo/i];

// A page only counts when it mentions the frontend it is supposed to be. Several
// dead domains now serve generated dummy prose that answers 200.
const BRAND = {
  youtube: /invidious|piped|cloudtube/i,
  twitter: /nitter/i,
  medium: /scribe|libmedium/i,
  tiktok: /proxitok/i,
  quora: /quetre/i,
  fandom: /breezewiki|antifandom/i,
  imdb: /libremdb/i,
  genius: /\bdumb\b/i,
  ytmusic: /hyperpipe|beatbump/i,
  goodreads: /biblioreads/i,
  imgur: /rimgo/i,
  pixiv: /pixivfe/i,
  ud: /rural dictionary|ruraldictionary/i,
  ultimateGuitar: /freetar/i,
  twitch: /safetwitch/i,
  instagram: /proxigram/i,
  bandcamp: /<title>\s*tent|tent is an? (free|open)|tent\./i,
  tumblr: /priviblur/i,
  soundcloud: /soundcloak/i,
  reddit: /redlib/i,
  instructables: /structables/i,
  knowyourmeme: /meme/i,
  search: /searx/i,
  translate: /mozhi|simplytranslate|lingva/i,
  snopes: /suds/i,
  reuters: /neuters/i,
  stackoverflow: /anonymousoverflow/i,
  wolframAlpha: /wolfree/i,
};
const DUMMY = [/Dummy\./, /cheekbones/i, /Winston Smith|Lenina|soma\b/i];
// Hosts that only list or describe frontends, rather than serving one.
const EXCLUDE_HOSTS = new Set(["about.opnxng.com"]);
const MAX_PER_SERVICE = 12;

function existingSource() {
  const inst = join(ROOT, "src/instances.js");
  const bg = join(ROOT, "src/background.js");
  return existsSync(inst) ? readFileSync(inst, "utf8") : existsSync(bg) ? readFileSync(bg, "utf8") : "";
}

/** Read the committed data file. Returns null when it is absent or unreadable. */
function previousData() {
  const src = existingSource();
  const match = src.match(/globalThis\.PREDIRECT_DATA\s*=\s*(\{[\s\S]*\});\s*$/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (error) {
    console.warn("! could not parse existing instances.js:", error.message);
    return null;
  }
}

function legacyCandidates() {
  const out = {};
  const src = existingSource();
  const data = previousData();
  if (data) {
    for (const [key, svc] of Object.entries(data.services || {})) {
      out[key] = new Set();
      for (const instance of svc.instances || []) {
        if (instance && instance.host && hostAllowed(instance.host)) out[key].add(String(instance.host).toLowerCase());
      }
    }
    return out;
  }

  const re = /(?:const (\w+)Instances = \[|["']?(\w+)["']?: \[)([\s\S]*?)\];?/g;
  let m;
  while ((m = re.exec(src))) {
    const key = m[1] || m[2];
    const svc = Object.keys(SERVICES).find((s) => s.toLowerCase() === key.toLowerCase());
    if (!svc) continue;
    out[svc] ||= new Set();
    for (const h of m[3].matchAll(/["']([^"']+)["']/g)) {
      try {
        const parsed = new URL(h[1].startsWith("http") ? h[1] : "https://" + h[1]).hostname.toLowerCase();
        if (hostAllowed(parsed)) out[svc].add(parsed);
      } catch {}
    }
  }
  return out;
}

let feedFailed = false;

async function candidates() {
  const out = {};
  for (let [svc, set] of Object.entries(legacyCandidates())) out[svc] = new Set(set);
  try {
    const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const lib = await res.json();
    for (const [svc, keys] of Object.entries(LIBREDIRECT)) {
      out[svc] ||= new Set();
      for (const k of keys) for (const u of lib[k]?.clearnet || []) {
        try {
          const h = new URL(u).hostname.toLowerCase();
          if (!h.endsWith(".onion") && !h.endsWith(".i2p") && !h.endsWith(".ygg") && hostAllowed(h)) out[svc].add(h);
        } catch {}
      }
    }
  } catch (e) {
    feedFailed = true;
    console.warn("! could not fetch LibRedirect data:", e.message);
  }
  return out;
}

function curl(host, path) {
  const args = ["-sS", "-L", "-m", "20", "--max-redirs", "5", "--proto-redir", "=https", "--compressed", "--noproxy", "*", "-A", UA, "-H", "Accept: text/html,application/xhtml+xml", "-H", "Accept-Language: en-US,en;q=0.9"];
  args.push("-w", "\n__META__%{http_code}|%{time_total}|%{url_effective}|%{size_download}|%header{cf-ray}");
  args.push("https://" + host + path);
  return Bun.spawn(["curl", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ALL_PROXY: "", HTTPS_PROXY: "", HTTP_PROXY: "", all_proxy: "", https_proxy: "", http_proxy: "" },
  });
}

async function probe(job) {
  const { service, host } = job;
  const svc = SERVICES[service];
  const rec = { service, host, ok: false, kind: "dead", status: 0, ms: 0, final: "", title: "", note: "", bytes: 0, cf: false, analytics: [] };
  try {
    const p = curl(host, svc.path);
    const text = await new Response(p.stdout).text();
    const err = await new Response(p.stderr).text();
    await p.exited;
    const at = text.lastIndexOf("__META__");
    const body = at >= 0 ? text.slice(0, at) : text;
    const meta = at >= 0 ? text.slice(at + 8).trim().split("|") : [];
    rec.status = Number(meta[0] || 0);
    rec.ms = Math.round(Number(meta[1] || 0) * 1000);
    rec.final = meta[2] || "";
    rec.bytes = Number(meta[3] || body.length);
    rec.cf = Boolean(meta[4]);
    rec.title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 100);
    rec.analytics = ANALYTICS.filter((r) => r.test(body)).map((r) => r.source);
    const finalHost = (() => { try { return new URL(rec.final).hostname.replace(/^www\./, ""); } catch { return ""; } })();
    const brand = (BRAND[service] || svc.marker).test(body);
    const hay = body + " " + rec.title;
    const badTitle = Boolean(rec.title) && (/^\s*(?:error|404|not found|forbidden|unauthori[sz]ed)\b/i.test(rec.title) || BAD.some((r) => r.test(rec.title)));
    if (!rec.status) { rec.kind = "dead"; rec.note = (err || "unreachable").trim().slice(0, 80); }
    else if (CHALLENGE.some((r) => r.test(hay))) { rec.kind = "challenge"; }
    else if (badTitle) { rec.kind = "dead"; rec.note = "error title"; }
    else if (DEAD.some((r) => r.test(hay)) || DUMMY.some((r) => r.test(hay)) || BAD.some((r) => r.test(hay))) { rec.kind = "dead"; rec.note = "error page"; }
    // The redirect keeps the path, so a host that 404s the representative path
    // is not a safe verified pick. Rate limits are transient, so keep them as
    // fallbacks instead of deleting the host outright.
    else if (rec.status === 429) { rec.kind = "challenge"; rec.note = "rate limited"; }
    else if (rec.status >= 400) { rec.kind = "dead"; rec.note = "HTTP " + rec.status; }
    else if (rec.bytes < 200) { rec.kind = "dead"; rec.note = "empty"; }
    else if (finalHost && finalHost !== host.replace(/^www\./, "")) {
      if (!hostAllowed(finalHost)) { rec.kind = "dead"; rec.note = "bad redirect host"; }
      else if (EXCLUDE_HOSTS.has(finalHost)) { rec.kind = "dead"; rec.note = "aggregator"; }
      else if (brand) { rec.host = finalHost; rec.kind = "verified"; rec.note = "via " + finalHost; }
      else { rec.kind = "redirect"; rec.note = "to " + finalHost; }
    }
    else if (brand) { rec.kind = "verified"; rec.note = ""; }
    else { rec.kind = "unverified"; rec.note = "no marker"; }
  } catch (e) { rec.note = String(e?.message || e).slice(0, 80); }
  rec.ok = rec.kind === "verified";
  rec.ms ||= 0;
  return rec;
}

function score(rec) {
  let s = rec.kind === "verified" ? 100 : rec.kind === "challenge" ? 78 : 55;
  if (rec.cf) s -= 12;
  if (rec.analytics.length) s -= 8;
  s -= Math.min(12, rec.ms / 400);
  return Math.max(1, Math.round(s));
}

const previous = previousData();
if (WRITE && !previous && existsSync(join(ROOT, "src/instances.js"))) {
  console.error("! src/instances.js exists but could not be parsed; refusing to overwrite it without a baseline.");
  process.exit(1);
}
const found = await candidates();
if (feedFailed) {
  console.error("! Refusing to touch the instance data: the LibRedirect feed could not be fetched.");
  process.exit(1);
}

const jobs = [];
for (const [service, hosts] of Object.entries(found)) for (const host of hosts) if (!EXCLUDE_HOSTS.has(host)) jobs.push({ service, host });
if (!jobs.length) {
  console.error("! No candidate instances were found; keeping the current data.");
  process.exit(1);
}
console.log("Probing " + jobs.length + " instances...");

const results = [];
let cursor = 0;
let done = 0;
async function worker() {
  while (true) {
    const i = cursor++;
    if (i >= jobs.length) return;
    const rec = await probe(jobs[i]);
    rec.score = score(rec);
    results.push(rec);
    if (++done % 50 === 0) console.log("  " + done + "/" + jobs.length);
  }
}
await Promise.all(Array.from({ length: 10 }, worker));

const unreachable = results.filter((r) => !r.status);
if (unreachable.length === results.length) {
  console.error("! Every probe failed (is curl installed and is the network up?). Refusing to overwrite the instance data.");
  process.exit(1);
}
if (unreachable.length > results.length / 2) {
  console.error("! " + Math.round((unreachable.length / results.length) * 100) + "% of probes failed; refusing to overwrite the instance data.");
  process.exit(1);
}

const data = { schemaVersion: 2, checkedAt: new Date().toISOString().slice(0, 10), source: "https://github.com/libredirect/instances", feedCommit: FEED_COMMIT, services: {} };
const report = [];
const dropped = [];
const prevServices = (previous && previous.services) || {};
for (const [key, svc] of Object.entries(SERVICES)) {
  const all = results.filter((r) => r.service === key);
  const usable = all.filter((r) => r.kind === "verified" || r.kind === "challenge");
  const byHost = new Map();
  for (const rec of usable) {
    const host = String(rec.host || "").toLowerCase();
    if (!host) continue;
    const current = byHost.get(host);
    if (!current || rec.score > current.score) byHost.set(host, rec);
  }
  // Verified hosts must never be displaced by a challenge host in the cap, and
  // ties need a stable order or --check flaps between runs.
  const picked = [...byHost.values()]
    .sort((a, b) => {
      const av = a.kind === "verified" ? 1 : 0;
      const bv = b.kind === "verified" ? 1 : 0;
      return bv - av || b.score - a.score || String(a.host).localeCompare(String(b.host));
    })
    .slice(0, MAX_PER_SERVICE);
  const instances = picked.map((r) => ({
    host: r.host,
    score: r.score,
    status: r.kind === "verified" ? "verified" : "challenge",
    cf: r.cf,
    ms: r.ms,
    checked: data.checkedAt,
  }));
  const verified = instances.filter((i) => i.status === "verified");
  const prevUsable = (prevServices[key] && prevServices[key].instances || []).filter((i) => i && (i.status === "verified" || i.status === "challenge"));
  const prevVerifiedForService = prevUsable.filter((i) => i.status === "verified").length;
  if (prevUsable.length && !instances.length) dropped.push(svc.name + " lost every working instance");
  else if (prevVerifiedForService > 0 && !verified.length) dropped.push(svc.name + " lost every verified instance");
  // Defaults are only allowed for services with at least one verified host.
  const defaultEnabled = Boolean(svc.defaultEnabled) && verified.length > 0;
  data.services[key] = { name: svc.name, frontend: svc.frontend, customKey: svc.customKey, origins: svc.origins, defaultEnabled, instances };
  report.push({ key, name: svc.name, frontend: svc.frontend, total: all.length, verified: verified.length, challenge: instances.filter((i) => i.status === "challenge").length, kept: instances.length, defaultEnabled, instances });
}

const prevVerified = Object.values(prevServices).reduce((n, svc) => n + (svc.instances || []).filter((i) => i && i.status === "verified").length, 0);
const nextVerified = Object.values(data.services).reduce((n, svc) => n + svc.instances.filter((i) => i.status === "verified").length, 0);
if (nextVerified === 0) dropped.push("no verified instances remain");
else if (prevVerified > 0 && nextVerified < Math.floor(prevVerified / 2)) dropped.push("verified instances fell from " + prevVerified + " to " + nextVerified);
if (dropped.length) {
  console.error("! Refusing to overwrite the instance data:\n  - " + dropped.join("\n  - "));
  if (!ALLOW_DROP) {
    console.error("Re-run with --allow-drop if this is expected.");
    process.exit(1);
  }
  console.warn("Continuing because --allow-drop was passed.");
}

const js = "// Generated by scripts/update-instances.mjs - do not edit by hand.\n" +
  "// Checked " + data.checkedAt + " against " + data.source + " @ " + data.feedCommit + "\n" +
  "globalThis.PREDIRECT_DATA = " + JSON.stringify(data, null, 2) + ";\n";

const tick = String.fromCharCode(96);
const rows = report.map((r) => {
  const pct = r.total ? Math.round((r.verified / r.total) * 100) : 0;
  return "| " + r.name + " | " + r.frontend + " | " + r.verified + " / " + r.total + " (" + pct + "%) | " + r.challenge + " | " + r.instances.slice(0, 5).map((i) => tick + i.host + tick).join(", ") + " | " + (r.defaultEnabled ? "on" : "off") + " |";
}).join("\n");
const md = "# Instance health\n\nChecked **" + data.checkedAt + "**. Instances that answered with a real frontend page are kept; challenge pages (Anubis / Cloudflare) are kept but only used as fallbacks when no verified host exists. Candidate hosts come from the previous list and the pinned LibRedirect feed (" + tick + data.feedCommit + tick + ").\n\n" +
  "| Service | Frontend | Working / tested | Challenge | Preferred instances | Default |\n|---|---|---|---|---|---|\n" + rows + "\n\n" +
  "Default instances are ranked by health, latency, Cloudflare presence and first-party analytics, then rotated daily among the top few. Regenerate with " + tick + "bun scripts/update-instances.mjs" + tick + ".\n";

function writeAtomic(target, content) {
  const tmp = target + ".tmp-" + process.pid;
  writeFileSync(tmp, content);
  try {
    renameSync(tmp, target);
  } catch (error) {
    try { unlinkSync(tmp); } catch {}
    throw error;
  }
}

function signature(source) {
  const out = {};
  for (const [key, svc] of Object.entries((source && source.services) || {})) {
    out[key] = {
      name: svc.name,
      frontend: svc.frontend,
      customKey: svc.customKey,
      origins: svc.origins || [],
      defaultEnabled: Boolean(svc.defaultEnabled),
      instances: (svc.instances || [])
        .filter((i) => i && (i.status === "verified" || i.status === "challenge"))
        .map((i) => i.host + "|" + i.status)
        .sort(),
    };
  }
  return JSON.stringify(out);
}

if (WRITE) {
  writeAtomic(join(ROOT, "src/instances.js"), js);
  writeAtomic(join(ROOT, "INSTANCES.md"), md);
}

for (const r of report) console.log(r.key.padEnd(16) + " verified " + String(r.verified).padStart(2) + "/" + String(r.total).padEnd(3) + " challenge " + String(r.challenge).padStart(2) + "  " + (r.defaultEnabled ? "DEFAULT ON" : "default off") + "  " + r.instances.slice(0, 4).map((i) => i.host).join(" "));

if (WRITE) {
  console.log("\nWrote src/instances.js and INSTANCES.md");
} else {
  console.log("\nCheck only - nothing written");
  if (!previous) {
    console.error("! src/instances.js is missing or unreadable.");
    process.exit(1);
  }
  if (signature(previous) !== signature(data)) {
    console.error("! src/instances.js would change (hosts, statuses, defaults, origins or service metadata differ).");
    process.exit(1);
  }
}
