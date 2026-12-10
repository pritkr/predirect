const api = globalThis.browser || chrome;
const L = globalThis.PredirectLib;
const SERVICES = L.SERVICES;

let saveTimer = null;

function el(id) {
  return document.getElementById(id);
}

function customValue(service) {
  const input = el(SERVICES[service].customKey);
  return input ? input.value.trim() : "";
}

function collect() {
  const redirectServices = {};
  const customInstances = {};
  for (const [key, svc] of Object.entries(SERVICES)) {
    redirectServices[key] = Boolean(el(key) && el(key).checked);
    customInstances[svc.customKey] = customValue(key);
  }
  return { redirectServices, customInstances };
}

async function persist() {
  const payload = collect();
  try {
    await api.runtime.sendMessage({ type: "updateOptions", ...payload });
  } catch (error) {
    console.warn("Predirect: could not update rules", error);
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 400);
}

function decorate(key, svc) {
  const checkbox = el(key);
  const input = el(svc.customKey);
  const stat = document.querySelector('[data-stat="' + key + '"]');
  const errorEl = document.querySelector('[data-error="' + svc.customKey + '"]');
  const instances = Array.isArray(svc.instances) ? svc.instances : [];
  const working = instances.filter((i) => i.status === "verified").length;
  const challenged = instances.filter((i) => i.status === "challenge").length;
  const hasCustom = Boolean(input && input.value.trim());

  if (stat) {
    if (working > 0) {
      stat.textContent = working + "/" + instances.length + " verified";
      stat.className = "stat good";
    } else if (challenged > 0) {
      stat.textContent = challenged + " bot-check";
      stat.className = "stat warn";
    } else if (instances.length > 0) {
      stat.textContent = instances.length + " unverified";
      stat.className = "stat warn";
    } else if (hasCustom) {
      stat.textContent = "custom";
      stat.className = "stat good";
    } else {
      stat.textContent = "no instances";
      stat.className = "stat bad";
    }
    stat.title = instances.slice(0, 6).map((i) => i.host + " (" + i.status + ")").join("\n") || "No working instance was found for this service.";
  }

  let error = "";
  if (input) {
    const parsed = input.value.trim() ? L.parseInstance(input.value) : null;
    error = (parsed && parsed.error) || "";
    input.placeholder = hasCustom ? "Custom instance" : instances.length ? "Auto: " + instances[0].host : "No working instance";
    input.classList.toggle("invalid", Boolean(error));
    input.title = error || (hasCustom ? "Custom instance used instead of the automatic list." : "");
  }
  if (errorEl) errorEl.textContent = error;

  if (checkbox) {
    const usable = instances.length > 0 || hasCustom;
    checkbox.disabled = !usable;
    checkbox.parentElement.title = usable ? "" : "No working instance - enter a custom one first";
  }
}

let isAndroid = false;
let isFirefox = false;

async function requiredOrigins() {
  const keys = Object.keys(SERVICES).filter((key) => el(key) && el(key).checked);
  return L.requiredOrigins(keys);
}

async function refreshPermissionBanner() {
  const banner = el("banner");
  const origins = await requiredOrigins();
  let granted = true;
  try {
    granted = !origins.length || (await api.permissions.contains({ origins }));
  } catch {
    granted = true;
  }
  banner.hidden = granted || isAndroid;
  if (!granted && !isAndroid) {
    el("grant").hidden = isFirefox;
    el("bannerText").textContent = isFirefox
      ? "Site access is off. Re-enable it in the add-on's Permissions settings."
      : "Site access is needed for the redirects you enabled.";
  }
}

async function requestMissing() {
  if (isAndroid || isFirefox) return true;
  const origins = await requiredOrigins();
  if (!origins.length) return true;
  const granted = await api.permissions.request({ origins });
  if (granted) {
    await refreshPermissionBanner();
    api.runtime.sendMessage({ type: "refreshRules" }).catch(() => {});
  } else {
    el("banner").hidden = false;
    el("bannerText").textContent = "Site access was declined. Redirects stay off until it is granted.";
  }
  return granted;
}

document.addEventListener("DOMContentLoaded", async () => {
  const platform = await api.runtime.getPlatformInfo().catch(() => ({ os: "unknown" }));
  isAndroid = platform.os === "android";
  isFirefox = typeof api.runtime.getBrowserInfo === "function";
  const data = await api.storage.sync.get(["redirectServices", "customInstances"]).catch(() => ({}));
  const settings = L.mergeSettings(data);

  for (const [key, svc] of Object.entries(SERVICES)) {
    const checkbox = el(key);
    const input = el(svc.customKey);
    if (checkbox) checkbox.checked = Boolean(settings.redirectServices[key]);
    if (input) input.value = settings.customInstances[svc.customKey] || "";
    decorate(key, svc);

    if (checkbox) {
      checkbox.addEventListener("change", async () => {
        if (checkbox.checked && !isAndroid && !isFirefox) {
          const granted = await api.permissions.request({ origins: svc.origins });
          if (!granted) {
            checkbox.checked = false;
            el("banner").hidden = false;
            el("bannerText").textContent = "Site access for " + svc.name + " was declined.";
            return;
          }
        }
        decorate(key, svc);
        await persist();
        await refreshPermissionBanner();
      });
    }

    if (input) {
      input.addEventListener("input", () => {
        decorate(key, svc);
        scheduleSave();
      });
      input.addEventListener("blur", persist);
    }
  }

  el("grant").addEventListener("click", requestMissing);

  const meta = el("meta");
  if (meta) {
    const version = api.runtime.getManifest().version;
    const total = Object.values(SERVICES).reduce((sum, svc) => sum + (svc.instances || []).filter((i) => i.status === "verified").length, 0);
    meta.textContent = "v" + version + " · " + total + " verified instances · checked " + L.DATA.checkedAt;
  }

  await refreshPermissionBanner();
});
