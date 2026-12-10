# Instance health

Checked **2026-12-10**. Instances that answered with a real frontend page are kept; challenge pages (Anubis / Cloudflare) are kept as fallbacks and ranked lower.

| Service | Frontend | Working / tested | Challenge | Preferred instances | Default |
|---|---|---|---|---|---|
| YouTube | Invidious / Piped / CloudTube | 3 / 10 (30%) | 2 | `piped.ducks.party`, `piped.private.coffee`, `yt.chocolatemoo53.com`, `invidious.tiekoetter.com`, `invidious.nerdvpn.de` | on |
| Twitter / X | Nitter | 0 / 7 (0%) | 1 | `nitter.tiekoetter.com` | on |
| Medium | Scribe / LibMedium | 2 / 11 (18%) | 0 | `scribe.nixnet.services`, `scribe.rawbit.ninja` | on |
| TikTok | ProxiTok | 0 / 14 (0%) | 0 |  | off |
| Quora | Quetre | 0 / 22 (0%) | 0 |  | off |
| Fandom | BreezeWiki | 2 / 13 (15%) | 3 | `breezewiki.com`, `bw.artemislena.eu`, `breezewiki.woodland.cafe`, `breeze.hostux.net`, `breeze.mint.lgbt` | on |
| IMDb | LibremDB | 0 / 23 (0%) | 2 | `libremdb.canine.tools`, `libremdb.darkness.services` | on |
| Genius | Dumb | 2 / 6 (33%) | 3 | `dumb.bloat.cat`, `dumb.ducks.party`, `dumb.canine.tools`, `dumb.artemislena.eu`, `genius.fsky.io` | on |
| YouTube Music | Hyperpipe | 1 / 12 (8%) | 0 | `hyperpipe.surge.sh` | on |
| Goodreads | BiblioReads | 5 / 17 (29%) | 1 | `biblioreads.ducks.party`, `br.bloat.cat`, `biblioreads.mooo.com`, `biblioreads.eu.org`, `biblioreads.canine.tools` | on |
| Imgur | Rimgo | 0 / 22 (0%) | 8 | `r.opnxng.com`, `anaimg.starbeamrainbowlabs.com`, `rmgur.com`, `rimgo.4o1x5.dev`, `rimgo.canine.tools` | on |
| Pixiv | PixivFE | 0 / 6 (0%) | 0 |  | off |
| Urban Dictionary | Rural Dictionary | 0 / 2 (0%) | 0 |  | off |
| Ultimate Guitar | Freetar | 3 / 4 (75%) | 0 | `freetar.habedieeh.re`, `tabs.utilibre.org`, `freetar.de` | on |
| Twitch | SafeTwitch | 3 / 12 (25%) | 0 | `safetwitch.ducks.party`, `twitch.sudovanilla.org`, `safetwitch.darkness.services` | on |
| Instagram | Proxigram | 0 / 5 (0%) | 0 |  | off |
| WolframAlpha | Wolfree | 0 / 0 (0%) | 0 |  | off |
| Bandcamp | Tent | 2 / 10 (20%) | 1 | `tent.sny.sh`, `tn.maid.zone`, `tent.canine.tools` | on |
| Tumblr | Priviblur | 0 / 9 (0%) | 5 | `tb.opnxng.com`, `pb.bloat.cat`, `priviblur.canine.tools`, `priviblur.privadency.com`, `tumblr.nerdvpn.de` | on |
| SoundCloud | Soundcloak | 6 / 11 (55%) | 1 | `sc1.maid.zone`, `sc2.maid.zone`, `soundcloak.nadeko.net`, `sc3.maid.zone`, `soundcloak.tijn.dev` | on |
| Reddit | Redlib | 0 / 11 (0%) | 3 | `redlib.privadency.com`, `redlib.hbubli.cc`, `redlib.utilibre.org` | on |
| Instructables | Structables | 0 / 4 (0%) | 0 |  | off |
| Know Your Meme | MeMe | 0 / 0 (0%) | 0 |  | off |
| Search | SearXNG | 54 / 79 (68%) | 13 | `opnxng.com`, `oziway.net`, `searxng.jaydenha.uk`, `failsearx.culturanerd.it`, `find.xenorio.xyz` | off |
| Translate | Mozhi / SimplyTranslate / Lingva | 4 / 15 (27%) | 2 | `simplytranslate.org`, `mozhi.ducks.party`, `simplytranslate.ducks.party`, `mozhi.catsarch.com`, `mozhi.canine.tools` | on |
| Snopes | Suds | 0 / 1 (0%) | 0 |  | off |
| Reuters | Neuters | 0 / 2 (0%) | 0 |  | off |
| Stack Overflow | AnonymousOverflow | 0 / 34 (0%) | 4 | `overflow.hostux.net`, `overflow.canine.tools`, `soflow.nerdvpn.de`, `anonflow.aketawi.space` | off |

Default instances are ranked by health, latency, Cloudflare presence and first-party analytics, then rotated daily among the top few. Regenerate with `bun scripts/update-instances.mjs`.
