const api = globalThis.browser || chrome;
const L = globalThis.PredirectLib;

async function enabledOrigins() {
  const saved = await api.storage.sync.get(["redirectServices", "customInstances"]).catch(() => ({}));
  const settings = L.mergeSettings(saved);
  const keys = Object.keys(settings.redirectServices).filter((key) => settings.redirectServices[key]);
  return { origins: L.requiredOrigins(keys), count: keys.length };
}

function render(origins) {
  const list = document.getElementById("origins");
  list.textContent = "";
  for (const origin of origins) {
    const item = document.createElement("li");
    const host = origin.replace(/^\*:\/\//, "").replace(/\/\*$/, "");
    const link = document.createElement("a");
    link.href = "https://" + host;
    link.textContent = host;
    link.rel = "noreferrer";
    item.appendChild(link);
    list.appendChild(item);
  }
}

async function requestPermissions() {
  const button = document.getElementById("request");
  const { origins } = await enabledOrigins();
  if (!origins.length) {
    button.textContent = "Nothing to grant";
    return;
  }
  let granted = false;
  try {
    granted = await api.permissions.request({ origins });
  } catch (error) {
    console.error(error);
  }
  button.textContent = granted ? "Access granted" : "Access declined";
  button.style.backgroundColor = granted ? "var(--green-color)" : "var(--red-color)";
  if (granted) {
    await api.runtime.sendMessage({ type: "refreshRules" }).catch(() => {});
    document.getElementById("hint").textContent = "Redirects are live. You can close this tab.";
  } else {
    document.getElementById("hint").textContent = "Without access Predirect cannot redirect anything. Click the button to try again.";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const platform = await api.runtime.getPlatformInfo().catch(() => ({ os: "unknown" }));
  const isAndroid = platform.os === "android";
  const isFirefox = typeof api.runtime.getBrowserInfo === "function";
  const { origins, count } = await enabledOrigins();
  render(origins);
  document.getElementById("summary").textContent =
    origins.length + " site groups for " + count + " enabled redirects. Everything runs locally - no data leaves your browser.";
  if (isAndroid || isFirefox) {
    const button = document.getElementById("request");
    button.disabled = true;
    button.textContent = "Access granted";
    button.style.backgroundColor = "var(--green-color)";
    document.getElementById("hint").textContent = isAndroid
      ? "Firefox for Android grants site access when the add-on is installed."
      : "Firefox grants site access when the add-on is installed. Review it any time in the add-on's Permissions settings.";
  } else {
    document.getElementById("hint").textContent = origins.length ? "You can change this later from the toolbar popup." : "All redirects are currently off.";
    document.getElementById("request").addEventListener("click", requestPermissions);
  }
});
