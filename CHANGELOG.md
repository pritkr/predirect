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
- Rule application is serialized, permission-aware and recovered on startup, alarm, install and
  permission changes. Rejected rules are isolated instead of taking down every redirect.
- An invalid custom instance fails closed rather than leaking traffic to an unrelated public host.
- The popup surfaces rejected rules and instance warnings instead of failing silently, reports partial
  failures accurately, and refreshes after custom edits and permission grants. A failed save or status
  read now shows a banner instead of pretending the settings were stored, and onboarding claims
  redirects are live only when the complete rule set applied.
- A host permission granted just before the settings write is no longer revoked by the permission
  event, and a partial rule set stays pending even if the status write fails.
- A rejected custom instance stays explained in the popup; the user is told whether re-enabling will
  use automatic rotation, instead of a silent fallback to a public host. An invalid custom also
  unchecks its service, and the grant-access message only claims redirects are active after the rule
  set actually applied.
- Daily rotation uses a UTC-midnight alarm, so it no longer drifts with the browser session.
- SoundCloud search paths now become Soundcloak's typed search instead of 404ing, and legacy
  `translate.google.com/translate` links land on the frontend root instead of a dead path.
- Ultimate Guitar artist pages are left on Ultimate Guitar because Freetar has none, and
  `clips.twitch.tv` links (including `embed?clip=` URLs) get SafeTwitch's `/clip/` prefix.
- SoundCloud search rules match the exact host, so lookalike domains are not redirected.
- Redirect rules now cover only the hosts and paths each frontend serves: YouTube TV, consent and
  Music subdomains, YouTube `/redirect` links, Twitter/X OAuth sign-in endpoints, the Twitch creator
  dashboard, Genius and SoundCloud API hosts, and Fandom discussions stay on the original site.
- A rule rejected during a partial apply stays pending and is retried on the next refresh, alarm or
  startup instead of being cached until the day or settings change.
- Google Search also matches the bare `google.com` host, so saved apex links are redirected before
  the query reaches Google.
- Chrome/Edge require version 101 or newer, the oldest version that supports the rule conditions used.
- An extension update or refreshed instance list now rebuilds the dynamic rules immediately instead
  of waiting for the next daily alarm; cached rules are no longer mistaken for current ones.
- A same-day instance refresh and settings synced from another device now rebuild the dynamic rules
  immediately; the fingerprint hashes the instance payload instead of the date alone.
- The instance checker refuses numeric, loopback-like and private redirect targets, including
  hex/octal forms, and builds validate the background dependencies and strip stray temporary files.
- Instance regeneration refuses to overwrite data when a service loses every verified instance or
  the previous file cannot be parsed, keeps rate-limited hosts as fallbacks, and ranks verified hosts
  ahead of challenges with a stable tie-break so `--check` does not flap.
- The version gate only compares a tag on tag builds, so branch and pull-request runs pass it.
- `check-instances` compares origins and service metadata as well as hosts, statuses and defaults;
  probe timings and scores are intentionally ignored so the check does not flap.
- The Firefox linter is a locked dev dependency, so `bun install --frozen-lockfile` now actually
  pins the toolchain used by CI.
- Firefox 140 (desktop) and 142 (Android) are now the minimum supported versions; older builds stop
  receiving updates.
- Popup and onboarding controls work with screen readers, keyboard-only use and forced-colors mode:
  a single status region replaces one alert per service, onboarding links show focus and open in a
  new tab, dark-mode links meet contrast, and checkboxes stay visible under forced colors.
- A failed settings read stops the popup and onboarding from overwriting real settings with defaults,
  a pending custom-instance edit is saved when the popup closes, and onboarding only claims redirects
  are live after the rule set actually applied.

### Added

- `youtu.be` links and YouTube Shorts redirect to the chosen frontend.
- Per-service working-instance counts in the popup, plus a permission banner with a one-click grant.
- Daily, health-ranked instance rotation (top five, weighted by score) instead of a new random host
  every three minutes.
- Instance checker and report: `scripts/update-instances.mjs` and [INSTANCES.md](INSTANCES.md).
- Test suite covering rule generation, daily selection, settings migration, manifests and page ids.
- Reproducible `dist/` builds for Chrome/Edge and Firefox, a version-consistency gate and a CI
  workflow that publishes release assets on `v*` tags.
- Firefox host access is now optional (`optional_host_permissions`) and recoverable at runtime.
- The instance generator refuses to overwrite good data when the feed, network or probes fail, and
  writes files atomically.

### Instance defaults

The lists were rebuilt from live checks on 2026-12-10: 28 services, 102 hosts kept, 40 verified.
Defaults now follow verified data only. A service starts on only when at least one instance served a
real frontend page.

- Verified and on: YouTube, Genius, YouTube Music, Goodreads, Ultimate Guitar, Twitch, Bandcamp,
  SoundCloud, Translate.
- Challenge-only and off: Twitter, Medium, IMDb, Imgur, Tumblr, Reddit, Fandom, Quora, Pixiv. When
  enabled manually they use those bot-check hosts as a fallback.
- Off with no working instance: TikTok, Urban Dictionary, Instagram, WolframAlpha, Instructables,
  Know Your Meme, Snopes, Reuters.
- Off by design even though hosts verified: Search and Stack Overflow are opt-in.

## 1.2 - 2024-01-21

- Search, translate, Stack Overflow, Reuters, Know Your Meme, Instructables and Snopes redirects.
- One codebase for Chrome and Firefox.
