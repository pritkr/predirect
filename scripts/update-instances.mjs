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
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WRITE = !process.argv.includes("--check");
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
  search: { name: "Search", frontend: "SearXNG", customKey: "searchInstance", origins: ["*://www.google.com/*"], path: "/search?q=test", marker: /searx/i, defaultEnabled: false },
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

const CHALLENGE = [/just a moment/i, /making sure you.{0,5}re not a bot/i, /checking if (the site connection|wolf)/i, /attention required/i, /enable javascript and cookies/i, /ddos-guard/i, /verify you are human/i, /checking your browser/i, /gandalf/i];
const DEAD = [/domain (is )?for sale/i, /porkbun\.com/i, /afternic/i, /sedo\.com/i, /currently unavailable/i, /decommissioned/i, /service (is )?(unavailable|suspended)/i, /welcome to nginx/i, /site not found/i, /account suspended/i, /410 gone/i, /parklogic/i, /parkingcrew/i, /sedoparking/i, /hugedomains/i, /dan\.com/i, /domain parking/i];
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
  genius: /dumb/i,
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

function legacyCandidates() {
  const out = {};
  const inst = join(ROOT, "src/instances.js");
  const bg = join(ROOT, "src/background.js");
  let src = existsSync(inst) ? readFileSync(inst, "utf8") : existsSync(bg) ? readFileSync(bg, "utf8") : "";
  const re = /(?:const (\w+)Instances = \[|["']?(\w+)["']?: \[)([\s\S]*?)\];?/g;
  let m;
  while ((m = re.exec(src))) {
    const key = m[1] || m[2];
    const svc = Object.keys(SERVICES).find((s) => s.toLowerCase() === key.toLowerCase());
    if (!svc) continue;
    out[svc] ||= new Set();
    for (const h of m[3].matchAll(/["']([^"']+)["']/g)) {
      try { out[svc].add(new URL(h[1].startsWith("http") ? h[1] : "https://" + h[1]).hostname.toLowerCase()); } catch {}
    }
  }
  return out;
}

async function candidates() {
  const out = {};
  for (let [svc, set] of Object.entries(legacyCandidates())) out[svc] = new Set(set);
  try {
    const res = await fetch("https://raw.githubusercontent.com/libredirect/instances/main/data.json", { signal: AbortSignal.timeout(20000) });
    const lib = await res.json();
    for (const [svc, keys] of Object.entries(LIBREDIRECT)) {
      out[svc] ||= new Set();
      for (const k of keys) for (const u of lib[k]?.clearnet || []) {
        try {
          const h = new URL(u).hostname.toLowerCase();
          if (!h.endsWith(".onion") && !h.endsWith(".i2p") && !h.endsWith(".ygg")) out[svc].add(h);
        } catch {}
      }
    }
  } catch (e) {
    console.warn("! could not fetch LibRedirect data:", e.message);
  }
  return out;
}

function curl(host, path, viaProxy) {
  const args = ["-sS", "-L", "-m", "20", "--compressed", "-A", UA, "-H", "Accept: text/html,application/xhtml+xml", "-H", "Accept-Language: en-US,en;q=0.9"];
  if (!viaProxy) args.push("--noproxy", "*");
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
  for (const viaProxy of [false, true]) {
    try {
      const p = curl(host, svc.path, viaProxy);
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
      if (!rec.status) { rec.kind = "dead"; rec.note = (err || "unreachable").trim().slice(0, 80); }
      else if (rec.status >= 400) { rec.kind = "dead"; rec.note = "HTTP " + rec.status; }
      else if (CHALLENGE.some((r) => r.test(body))) { rec.kind = "challenge"; }
      else if (DEAD.some((r) => r.test(body)) || DUMMY.some((r) => r.test(body))) { rec.kind = "dead"; rec.note = "dead page"; }
      else if (finalHost && finalHost !== host.replace(/^www\./, "")) { rec.kind = "redirect"; rec.note = "to " + finalHost; }
      else if (rec.bytes < 200) { rec.kind = "dead"; rec.note = "empty"; }
      else if ((BRAND[service] || svc.marker).test(body)) { rec.kind = "verified"; rec.note = ""; }
      else { rec.kind = "unverified"; rec.note = "no marker"; }
      if (viaProxy) rec.note = (rec.note ? rec.note + " " : "") + "via proxy";
      break;
    } catch (e) { rec.note = String(e?.message || e).slice(0, 80); }
  }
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

const found = await candidates();
const jobs = [];
for (const [service, hosts] of Object.entries(found)) for (const host of hosts) jobs.push({ service, host });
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

const data = { schemaVersion: 2, checkedAt: new Date().toISOString().slice(0, 10), source: "https://github.com/libredirect/instances", services: {} };
const report = [];
for (const [key, svc] of Object.entries(SERVICES)) {
  const all = results.filter((r) => r.service === key);
  const usable = all.filter((r) => r.kind === "verified" || r.kind === "challenge");
  const picked = [...usable].sort((a, b) => b.score - a.score);
  const instances = picked.map((r) => ({
    host: r.host,
    score: r.score,
    status: r.kind === "verified" ? "verified" : r.kind === "challenge" ? "challenge" : "unverified",
    cf: r.cf,
    ms: r.ms,
    checked: data.checkedAt,
  }));
  data.services[key] = { name: svc.name, frontend: svc.frontend, customKey: svc.customKey, origins: svc.origins, defaultEnabled: svc.defaultEnabled && usable.length > 0, instances };
  report.push({ key, name: svc.name, frontend: svc.frontend, total: all.length, verified: all.filter((r) => r.kind === "verified").length, challenge: all.filter((r) => r.kind === "challenge").length, kept: instances.length, defaultEnabled: data.services[key].defaultEnabled, instances });
}

const js = "// Generated by scripts/update-instances.mjs - do not edit by hand.\n" +
  "// Checked " + data.checkedAt + " against " + data.source + "\n" +
  "globalThis.PREDIRECT_DATA = " + JSON.stringify(data, null, 2) + ";\n";
if (WRITE) writeFileSync(join(ROOT, "src/instances.js"), js);

const rows = report.map((r) => {
  const pct = r.total ? Math.round((r.verified / r.total) * 100) : 0;
  return "| " + r.name + " | " + r.frontend + " | " + r.verified + " / " + r.total + " (" + pct + "%) | " + r.challenge + " | " + r.instances.slice(0, 5).map((i) => "\`" + i.host + "\`").join(", ") + " | " + (r.defaultEnabled ? "on" : "off") + " |";
}).join("\n");
const md = "# Instance health\n\nChecked **" + data.checkedAt + "**. Instances that answered with a real frontend page are kept; challenge pages (Anubis / Cloudflare) are kept as fallbacks and ranked lower.\n\n" +
  "| Service | Frontend | Working / tested | Challenge | Preferred instances | Default |\n|---|---|---|---|---|---|\n" + rows + "\n\n" +
  "Default instances are ranked by health, latency, Cloudflare presence and first-party analytics, then rotated daily among the top few. Regenerate with \`bun scripts/update-instances.mjs\`.\n";
if (WRITE) writeFileSync(join(ROOT, "INSTANCES.md"), md);

for (const r of report) console.log(r.key.padEnd(16) + " verified " + String(r.verified).padStart(2) + "/" + String(r.total).padEnd(3) + " challenge " + String(r.challenge).padStart(2) + "  " + (r.defaultEnabled ? "DEFAULT ON" : "default off") + "  " + r.instances.slice(0, 4).map((i) => i.host).join(" "));
console.log("\n" + (WRITE ? "Wrote src/instances.js and INSTANCES.md" : "Check only - nothing written"));
