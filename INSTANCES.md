# Instance health

Checked **2026-12-10**. Instances that answered with a real frontend page are kept; challenge pages (Anubis / Cloudflare) are kept as fallbacks only for services with no verified host, and ranked lower. Candidate hosts come from the previous list and the pinned LibRedirect feed (`5b11a002b7c19b65e46aa0845925a2aafc105dc6`).

| Service | Frontend | Working / tested | Challenge | Preferred instances | Default |
|---|---|---|---|---|---|
| YouTube | Invidious / Piped / CloudTube | 2 / 10 (20%) | 4 | `piped.ducks.party`, `piped.private.coffee`, `invidious.tiekoetter.com`, `yt.chocolatemoo53.com`, `inv.nadeko.net` | on |
| Twitter / X | Nitter | 0 / 7 (0%) | 4 | `nitter.privacyredirect.com`, `nitter.catsarch.com`, `nitter.tiekoetter.com`, `nuku.trabun.org` | off |
| Medium | Scribe / LibMedium | 0 / 11 (0%) | 1 | `scribe.privacyredirect.com` | off |
| TikTok | ProxiTok | 0 / 14 (0%) | 0 |  | off |
| Quora | Quetre | 0 / 22 (0%) | 1 | `quetre.jeikobu.net` | off |
| Fandom | BreezeWiki | 0 / 13 (0%) | 5 | `breezewiki.com`, `breezewiki.woodland.cafe`, `breeze.hostux.net`, `bw.artemislena.eu`, `breeze.mint.lgbt` | off |
| IMDb | LibremDB | 0 / 23 (0%) | 4 | `libremdb.pussthecat.org`, `libremdb.canine.tools`, `libremdb.darkness.services`, `libremdb.jeikobu.net` | off |
| Genius | Dumb | 1 / 6 (17%) | 4 | `dumb.bloat.cat`, `dumb.canine.tools`, `dumb.artemislena.eu`, `genius.fsky.io`, `dumb.jeikobu.net` | on |
| YouTube Music | Hyperpipe | 1 / 12 (8%) | 0 | `hyperpipe.surge.sh` | on |
| Goodreads | BiblioReads | 5 / 17 (29%) | 3 | `biblioreads.ducks.party`, `br.bloat.cat`, `biblioreads.mooo.com`, `biblioreads.utilibre.org`, `biblioreads.privacyredirect.com` | on |
| Imgur | Rimgo | 0 / 22 (0%) | 12 | `ri.bcow.xyz`, `anaimg.starbeamrainbowlabs.com`, `r.opnxng.com`, `rmgur.com`, `rimgo.4o1x5.dev` | off |
| Pixiv | PixivFE | 0 / 6 (0%) | 1 | `pixiv.perennialte.ch` | off |
| Urban Dictionary | Rural Dictionary | 0 / 2 (0%) | 0 |  | off |
| Ultimate Guitar | Freetar | 3 / 4 (75%) | 0 | `freetar.habedieeh.re`, `freetar.de`, `tabs.utilibre.org` | on |
| Twitch | SafeTwitch | 3 / 12 (25%) | 0 | `safetwitch.ducks.party`, `safetwitch.darkness.services`, `twitch.sudovanilla.org` | on |
| Instagram | Proxigram | 0 / 5 (0%) | 0 |  | off |
| WolframAlpha | Wolfree | 0 / 0 (0%) | 0 |  | off |
| Bandcamp | Tent | 2 / 10 (20%) | 2 | `tn.maid.zone`, `tent.sny.sh`, `tent.private.coffee`, `tent.canine.tools` | on |
| Tumblr | Priviblur | 0 / 9 (0%) | 6 | `tb.opnxng.com`, `pb.bloat.cat`, `priviblur.canine.tools`, `priviblur.pussthecat.org`, `priviblur.privadency.com` | off |
| SoundCloud | Soundcloak | 6 / 11 (55%) | 1 | `sc1.maid.zone`, `sc2.maid.zone`, `soundcloak.nadeko.net`, `sc3.maid.zone`, `soundcloak.tijn.dev` | on |
| Reddit | Redlib | 0 / 11 (0%) | 6 | `redlib.hbubli.cc`, `redlib.catsarch.com`, `redlib.privadency.com`, `redlib.nadeko.net`, `redlib.cow.rip` | off |
| Instructables | Structables | 0 / 4 (0%) | 0 |  | off |
| Know Your Meme | MeMe | 0 / 0 (0%) | 0 |  | off |
| Search | SearXNG | 12 / 79 (15%) | 0 | `oziway.net`, `searxng.jaydenha.uk`, `opnxng.com`, `failsearx.culturanerd.it`, `grep.vim.wtf` | off |
| Translate | Mozhi / SimplyTranslate / Lingva | 4 / 15 (27%) | 3 | `mozhi.ducks.party`, `mozhi.catsarch.com`, `simplytranslate.org`, `simplytranslate.ducks.party`, `translate.privacyredirect.com` | on |
| Snopes | Suds | 0 / 1 (0%) | 0 |  | off |
| Reuters | Neuters | 0 / 2 (0%) | 0 |  | off |
| Stack Overflow | AnonymousOverflow | 1 / 35 (3%) | 5 | `anonymousoverflow.nookito.net`, `overflow.hostux.net`, `overflow.canine.tools`, `soflow.nerdvpn.de`, `ao.owo.si` | off |

Default instances are ranked by health, latency, Cloudflare presence and first-party analytics, then rotated daily among the top few. Regenerate with `bun scripts/update-instances.mjs`.
