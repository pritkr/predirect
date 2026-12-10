# Privacy

Predirect is a redirector. It does not read page content, inject scripts, run remote code or collect
analytics.

## What is stored

- **Settings** (`storage.sync`): which services you enabled and any custom instance hostnames. This
  syncs through your browser account if you have sync turned on.
- **Install ID** (`storage.local`): a random value used only to rotate instance choice deterministically
  per install and day. It never leaves the browser.
- **Last apply status** (`storage.local`): rule counts, warnings, timestamps, chosen instance hosts,
  failed rule IDs and a settings fingerprint, used to recover after a restart and skip redundant work.

Nothing is sent to the developer. There is no telemetry, account, advertising or third-party SDK.

## Network access

When you enable a service, the browser asks for access to that service's sites. Redirects are
declarative: the browser rewrites the address before the request leaves the machine. The selected
third-party frontend then receives the URL you were visiting (for example the YouTube video ID), just
as it would if you had opened that frontend directly. Predirect does not proxy or inspect that
traffic.

The extension only requests the origins listed in its manifests, and only when you enable the
corresponding service or press **Grant access**. Revoking site access in the browser immediately
disables those rules.

## Permissions

| Permission | Why it is needed |
|---|---|
| `declarativeNetRequestWithHostAccess` | Rewrite requests for the sites you enabled. Rules are evaluated by the browser, not by JavaScript. |
| `storage` | Save your toggles and custom instances; remember the last rule status. |
| `alarms` | Refresh the daily instance choice while the browser is idle. |
| Optional host permissions | Access only the sites whose redirects you switched on. Host access is optional, not granted at install. |

Firefox declares `data_collection_permissions.required: ["none"]` because the extension collects no
data. Chrome Web Store and AMO reviewers can use this page as the permission justification.

## Contact

Open an issue at <https://github.com/pritkr/predirect/issues>.
