<div align="center">
<img src="assets/icon.svg" height="90" alt="Predirect logo">
<h1>Predirect</h1>
<h3>A manifest v3 extension with minimal permissions that redirects popular sites to privacy-friendly frontends</h3>

<a href="https://chromewebstore.google.com/detail/predirect/aiillidfcgfckfhkpiakhkkpbkknagnp"><img src="assets/chrome.png" alt="Available in the Chrome Web Store" height="60"></a>
<a href="https://addons.mozilla.org/en-US/firefox/addon/predirector/"><img src="assets/mozilla.svg" alt="Get the addon for Firefox" height="60"></a>
<a href="https://microsoftedge.microsoft.com/addons/detail/predirect/meehajiemfkahmhbemddchfhafmjcnij"><img src="assets/edge.svg" alt="Get the addon for Microsoft Edge" height="60"></a>

[![GitHub Repo stars](https://img.shields.io/github/stars/pritkr/predirect?style=social)](https://github.com/pritkr/predirect/stargazers)
[![GitHub License](https://img.shields.io/github/license/pritkr/predirect?style=social)](./COPYING)

Works in [Firefox for Android](https://addons.mozilla.org/en-US/android/addon/predirector/).
</div>

Predirect sends the sites you open to a third-party, privacy-friendly frontend instead. It uses Manifest V3
declarative rules, so it does not read pages, inject scripts or phone home. Only the sites you
enable are requested as optional permissions.

## Redirects

| From | To | Default |
| --- | --- | --- |
| [YouTube](https://youtube.com) links, embeds, Shorts, `youtu.be` | [Invidious](https://github.com/iv-org/invidious), [Piped](https://github.com/TeamPiped/Piped), [CloudTube](https://sr.ht/~cadence/tube/) | on |
| [X / Twitter](https://x.com) | [Nitter](https://github.com/zedeus/nitter) | off |
| [Reddit](https://reddit.com) | [Redlib](https://github.com/redlib-org/redlib) | off |
| [Medium](https://medium.com) | [Scribe](https://sr.ht/~edwardloveall/Scribe/), [LibMedium](https://github.com/realaravinth/libmedium) | off |
| [TikTok](https://tiktok.com) | [ProxiTok](https://github.com/pablouser1/ProxiTok) | off |
| [Fandom](https://fandom.com) | [BreezeWiki](https://gitdab.com/cadence/breezewiki) | off |
| [IMDb](https://imdb.com) | [LibremDB](https://github.com/zyachel/libremdb) | off |
| [Genius](https://genius.com) | [Dumb](https://github.com/rramiachraf/dumb) | on |
| [YouTube Music](https://music.youtube.com) | [Hyperpipe](https://codeberg.org/Hyperpipe/Hyperpipe) | on |
| [Goodreads](https://goodreads.com) | [BiblioReads](https://github.com/nesaku/BiblioReads) | on |
| [Imgur](https://imgur.com) | [Rimgo](https://codeberg.org/rimgo/rimgo) | off |
| [Ultimate Guitar](https://ultimate-guitar.com) | [Freetar](https://github.com/kmille/freetar) | on |
| [Twitch](https://twitch.tv) | [SafeTwitch](https://codeberg.org/SafeTwitch/safetwitch) | on |
| [Bandcamp](https://bandcamp.com) | [Tent](https://forgejo.sny.sh/sun/Tent) | on |
| [Tumblr](https://tumblr.com) | [Priviblur](https://github.com/syeopite/priviblur) | off |
| [SoundCloud](https://soundcloud.com) | [Soundcloak](https://codeberg.org/soundcloak/soundcloak) | on |
| [Translate](https://translate.google.com) | [Mozhi](https://codeberg.org/aryak/mozhi), [SimplyTranslate](https://simple-web.org/projects/simplytranslate.html), [Lingva](https://github.com/TheDavidDelta/lingva-translate) | on |
| Search on Google | [SearXNG](https://github.com/searxng/searxng) | off |
| [Quora](https://quora.com) | [Quetre](https://github.com/zyachel/quetre) | off |
| [Pixiv](https://pixiv.net) | [PixivFE](https://codeberg.org/vnpower/pixivfe) | off |
| [Urban Dictionary](https://urbandictionary.com) | [Rural Dictionary](https://codeberg.org/zortazert/rural-dictionary) | off |
| [Instagram](https://instagram.com) | [Proxigram](https://codeberg.org/ThePenguinDev/proxigram) | off |
| [WolframAlpha](https://wolframalpha.com) | [Wolfree](https://codeberg.org/wolfree/wolfree-dockerfile) | off |
| [Instructables](https://instructables.com) | [Structables](https://git.vern.cc/cobra/Destructables) | off |
| [Know Your Meme](https://knowyourmeme.com) | [MeMe](https://git.vern.cc/cobra/MeMe) | off |
| [Snopes](https://snopes.com) | [Suds](https://git.vern.cc/cobra/Suds) | off |
| [Reuters](https://reuters.com) | [Neuters](https://github.com/HookedBehemoth/neuters) | off |
| [Stack Overflow / Stack Exchange](https://stackexchange.com) | [AnonymousOverflow](https://github.com/httpjamesm/AnonymousOverflow) | off |

`Default` means the service starts **on** only when the shipped data has at least one verified
instance and the service is not opt-in (Search and Stack Overflow are opt-in). Services that only
have instances behind a bot check start **off** and use those hosts only as a fallback when you turn
the service on. Anything can be pointed at a custom instance from the popup; a custom origin always
wins over the automatic list.

## Instances

Instance lists are not hand-written guesses. [`scripts/update-instances.mjs`](scripts/update-instances.mjs)
checks every known host for the expected frontend page, measures latency, notes Cloudflare and
first-party analytics, and ranks what is left. The extension then rotates daily among the top five
for each service instead of switching on every alarm.

- [INSTANCES.md](INSTANCES.md) - the last health report, with working counts per service.
- Services with no working instance are kept **off** by default instead of redirecting to a dead host.
- A custom instance with HTTP basic-auth credentials is rejected, because declarative redirects cannot carry credentials.
- WolframAlpha and Know Your Meme have no hosts in the pinned feed, so they stay off unless you add a
  custom instance.

Refresh the lists before a release:

```sh
bun run update-instances
bun test && bun run build
```

The generator refuses to overwrite good data when the pinned feed, network or probes fail. If a
host genuinely died and you accept the drop, rerun with `bun scripts/update-instances.mjs
--allow-drop`. `bun run check-instances` probes, writes nothing, and exits nonzero when hosts,
statuses, defaults, origins or service metadata would change. Probe timings and scores are refreshed
on every run and do not fail the check by themselves.

## Development

Requires [Bun](https://bun.sh), `zip`, and `curl` (the instance checker probes with curl;
tests and builds need only Bun and zip).

```sh
bun install          # dev tooling only; no runtime dependencies
bun test             # rule engine, background lifecycle, instance data and manifest checks
bun run build        # dist/predirect-chrome-<version>.zip, dist/predirect-firefox-<version>-unsigned.xpi
```

Load `dist/chrome` as an unpacked extension, or load `dist/firefox` from `about:debugging` for
development. Both browsers declare host access as optional: Chrome and Firefox ask when you enable a
service or press **Grant access**, and the popup can recover access later. Release XPI files are
unsigned, so for everyday Firefox use install the AMO build (or upload the built XPI to AMO for
signing).

## Privacy

- No analytics, telemetry, remote code or accounts.
- Settings live in `storage.sync`; the install ID used for daily instance rotation is local only.
- Host permissions are optional and limited to the sites you switch on.
- All redirects are declarative and evaluated by the browser.

See [PRIVACY.md](PRIVACY.md) for the full data and permission statement used for store review.

## Attribution

Icon modified from u-turn by Creative Stall from [Noun Project](https://thenounproject.com/browse/icons/term/u-turn/) (CC BY 3.0).
