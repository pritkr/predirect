# Changelog

## 1.3.0 - 2026-12-10

### Fixed

- **Fresh installs applied no rules at all.** Enabled services with an empty instance list
  (Ultimate Guitar) produced rules with an undefined host, and Chrome rejects the whole
  `updateDynamicRules` batch. Empty services are now skipped and a rejected batch is retried rule by
  rule so one bad rule can no longer disable every redirect.
- Onboarding opened after every update because `reason === "install" || "update"` was always true.
- Imgur and Pixiv substitutions contained trailing whitespace in the redirect URL.
- Custom instance URLs with a path, a port or HTTP basic-auth credentials are handled explicitly
  instead of silently producing broken rules.
- Settings saved by an older version no longer resurrect removed services, and new services get
  their defaults.

### Added

- `youtu.be` links and YouTube Shorts redirect to the chosen frontend.
- Per-service working-instance counts in the popup, plus a permission banner with a one-click grant.
- Daily, health-ranked instance rotation (top five, weighted by score) instead of a new random host
  every three minutes.
- Instance checker and report: `scripts/update-instances.mjs` and [INSTANCES.md](INSTANCES.md).
- Test suite covering rule generation, daily selection, settings migration, manifests and page ids.
- Reproducible `dist/` builds for Chrome/Edge and Firefox, and a CI workflow that publishes release
  assets on `v*` tags.

### Instance defaults

The lists were rebuilt from live checks. Defaults now follow the data: a service is on only if at
least one instance answered. TikTok, Quora, Pixiv, Urban Dictionary, Instagram, WolframAlpha,
Instructables, Know Your Meme, Snopes and Reuters are off because no instance responded. Twitch was
enabled (three verified SafeTwitch instances), and Ultimate Guitar was kept on with three Freetar
instances.

Twitter, IMDb, Imgur, Tumblr and Reddit currently depend on instances behind Anubis/Cloudflare bot
checks; they stay on, but are ranked below verified hosts.

## 1.2 - 2024-01-21

- Search, translate, Stack Overflow, Reuters, Know Your Meme, Instructables and Snopes redirects.
- One codebase for Chrome and Firefox.
