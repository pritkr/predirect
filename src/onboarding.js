const api = globalThis.browser || chrome;
const L = globalThis.PredirectLib;

let cachedOrigins = [];
let isFirefox = false;

async function loadSettings() {
  try {
    const saved = await api.storage.sync.get(["redirectServices", "customInstances"]);
    const settings = L.mergeSettings(saved);
    const keys = Object.keys(settings.redirectServices).filter((key) => settings.redirectServices[key]);
    return { origins: L.requiredOrigins(keys), count: keys.length };
  } catch (error) {
    return { failed: true };
  }
}

function displayHost(origin) {
  return origin
    .replace(/^\*:\/\//, "")
    .replace(/\/\*$/, "")
    .replace(/^\*\./, "");
}

function render(origins) {
  const list = document.getElementById("origins");
  list.textContent = "";
  for (const origin of origins) {
    const item = document.createElement("li");
    const host = displayHost(origin);
    const link = document.createElement("a");
    link.href = "https://" + host;
    link.textContent = host;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    item.appendChild(link);
    list.appendChild(item);
  }
}

async function permissionGranted() {
  if (!cachedOrigins.length) return true;
  try {
    return await api.permissions.contains({ origins: cachedOrigins });
  } catch (error) {
    console.warn("Predirect: could not check site access", error);
    return false;
  }
}

async function currentStatus() {
  try {
    const response = await api.runtime.sendMessage({ type: "getStatus" });
    if (response && response.ok && response.status) return response.status.lastApply || null;
  } catch (error) {
    console.warn("Predirect: could not read redirect state", error);
  }
  return null;
}

function setGranted(granted, status) {
  const button = document.getElementById("request");
  const hint = document.getElementById("hint");
  if (granted) {
    button.disabled = true;
    button.textContent = "Access granted";
    button.style.backgroundColor = "var(--green-color)";
    button.style.color = "var(--green-text-color)";
    if (!cachedOrigins.length) {
      hint.textContent = "No redirects are enabled. Open the toolbar popup to choose services.";
    } else if (!status) {
      hint.textContent = "Access granted.";
    } else if (status.ok !== false && !status.pending && status.rules > 0) {
      hint.textContent = "Redirects are live. You can close this tab.";
    } else if (status.rules > 0) {
      hint.textContent = "Access granted, but some redirects could not be applied. Open the toolbar popup to check.";
    } else {
      hint.textContent = "Access granted, but no redirects are active yet. Open the toolbar popup to check your choices.";
    }
  } else {
    button.disabled = false;
    button.textContent = "Grant access";
    button.style.backgroundColor = "";
    button.style.color = "";
    hint.textContent = isFirefox
      ? "Firefox needs your approval before a redirect can run. You can review this later in the add-on's Permissions settings."
      : "Without access Predirect cannot redirect anything. You can change this later from the toolbar popup.";
  }
}

async function requestPermissions() {
  if (!cachedOrigins.length) {
    setGranted(true);
    return;
  }
  let granted = false;
  try {
    granted = await api.permissions.request({ origins: cachedOrigins });
  } catch (error) {
    console.error(error);
    document.getElementById("hint").textContent = "Could not request site access: " + String(error && error.message ? error.message : error);
    return;
  }
  if (!granted) {
    setGranted(false);
    return;
  }
  await api.runtime.sendMessage({ type: "refreshRules" }).catch(() => {});
  setGranted(true, await currentStatus());
}

document.addEventListener("DOMContentLoaded", async () => {
  isFirefox = typeof api.runtime.getBrowserInfo === "function";
  const config = await loadSettings();
  if (config.failed) {
    document.getElementById("hint").textContent = "Could not load your settings. Close this tab and reopen it before granting access.";
    document.getElementById("request").disabled = true;
    return;
  }
  const { origins, count } = config;
  cachedOrigins = origins;
  render(origins);
  document.getElementById("summary").textContent =
    origins.length + " site groups for " + count + " enabled redirects. Redirects send the address you visit to the third-party frontend you chose; settings sync through your browser account. No telemetry is collected.";
  document.getElementById("hint").textContent = isFirefox
    ? "Firefox needs your approval before a redirect can run."
    : "You can change this later from the toolbar popup.";
  document.getElementById("request").addEventListener("click", requestPermissions);
  const granted = await permissionGranted();
  setGranted(granted, granted ? await currentStatus() : null);
});
