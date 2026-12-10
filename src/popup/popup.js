const api = globalThis.browser || chrome;
const L = globalThis.PredirectLib;
const SERVICES = L.SERVICES;

let saveTimer = null;
let persistChain = Promise.resolve();
let isFirefox = false;
let activeHosts = {};
// Service keys whose stored custom instance was invalid. The field is shown
// empty, but the reason stays visible until the user edits or re-enables it.
const invalidCustoms = new Set();

function applyActiveHosts() {
  for (const [key, svc] of Object.entries(SERVICES)) {
    const active = activeHosts[key];
    if (!active || !active.host) continue;
    const input = el(svc.customKey);
    if (input && !input.value.trim()) {
      input.placeholder = "Auto: " + active.host + (active.port ? ":" + active.port : "") + (active.custom ? " (custom)" : "");
    }
    const stat = document.querySelector('[data-stat="' + key + '"]');
    if (stat && active.custom) stat.title = "Custom instance: " + active.host;
  }
}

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

function persist() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const payload = collect();
  const run = persistChain.then(async () => {
    const response = await api.runtime.sendMessage({ type: "updateOptions", ...payload });
    if (response && response.ok === false) throw new Error(response.error || "Could not save settings");
  });
  // Keep the chain usable after a failure, but tell the user instead of
  // resolving as if the settings were saved.
  persistChain = run.catch(() => {});
  return run.then(
    () => true,
    (error) => {
      const message = String(error && error.message ? error.message : error);
      console.warn("Predirect: could not update rules", error);
      showBanner("Could not save settings: " + message + " Close and reopen the popup to try again.");
      return false;
    }
  );
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persist().then((saved) => {
      if (!saved) return;
      uncheckInvalid();
      refreshStatus();
    });
  }, 400);
}

/** The background fails closed on an invalid custom instance; mirror that by
 * unchecking the service so the popup does not show it as active. */
function uncheckInvalid() {
  for (const [key, svc] of Object.entries(SERVICES)) {
    const box = el(key);
    const input = el(svc.customKey);
    if (!box || !input || !box.checked) continue;
    const raw = input.value.trim();
    const parsed = raw ? L.parseInstance(raw) : null;
    if (parsed && parsed.error) {
      box.checked = false;
      decorate(key, svc);
    }
  }
}

async function refreshStatus() {
  const node = el("applyStatus");
  if (!node) return;
  let status = null;
  let readError = null;
  try {
    const response = await api.runtime.sendMessage({ type: "getStatus" });
    if (response && response.ok) status = response.status;
    else readError = (response && response.error) || "Could not read redirect status.";
  } catch (error) {
    readError = String(error && error.message ? error.message : error);
  }
  if (readError) {
    showBanner(readError + " Close and reopen the popup to refresh.");
    return null;
  }
  const last = status && status.lastApply;
  if (last && last.instances && typeof last.instances === "object") {
    activeHosts = last.instances;
    applyActiveHosts();
  }
  const problems = [];
  if (last) {
    const failed = Array.isArray(last.failed) ? last.failed : [];
    if (last.ok === false) {
      if (last.rules > 0) {
        problems.push(
          "Some redirects are active; " +
            (failed.length ? failed.length + " rule(s) were rejected by the browser." : "the rule set is incomplete.")
        );
      } else {
        problems.push(
          (last.error || "Rules were not applied.") +
            (failed.length ? " " + failed.length + " rule(s) were rejected by the browser." : "")
        );
      }
    } else if (failed.length) {
      problems.push(failed.length + " rule(s) were rejected by the browser.");
    }
    if (Array.isArray(last.warnings) && last.warnings.length) {
      const shown = last.warnings.slice(0, 3).join("; ");
      const more = last.warnings.length - 3;
      problems.push(more > 0 ? shown + "; and " + more + " more." : shown);
    }
  }
  node.hidden = problems.length === 0;
  node.textContent = problems.join(" ");
  return last;
}

function showBanner(text) {
  const banner = el("banner");
  const bannerText = el("bannerText");
  if (!banner || !bannerText) return;
  banner.hidden = false;
  bannerText.textContent = text;
}

function decorate(key, svc) {
  const checkbox = el(key);
  const input = el(svc.customKey);
  const stat = document.querySelector('[data-stat="' + key + '"]');
  const errorEl = document.querySelector('[data-error="' + svc.customKey + '"]');
  const instances = Array.isArray(svc.instances) ? svc.instances : [];
  const working = instances.filter((i) => i.status === "verified").length;
  const challenged = instances.filter((i) => i.status === "challenge").length;
  const parsed = input && input.value.trim() ? L.parseInstance(input.value) : null;
  const customError = parsed && parsed.error ? parsed.error : "";
  const customWarning = parsed && !parsed.error ? parsed.warning || "" : "";
  const priorInvalid = invalidCustoms.has(key);
  const hasError = Boolean(customError || priorInvalid);
  const hasCustom = Boolean(parsed && !parsed.error);
  const usable = hasCustom || (instances.length > 0 && !customError);

  if (stat) {
    if (customError) {
      stat.textContent = "invalid custom";
      stat.className = "stat bad";
    } else if (hasCustom) {
      stat.textContent = "custom";
      stat.className = "stat good";
    } else if (working > 0) {
      stat.textContent = working + "/" + instances.length + " verified";
      stat.className = "stat good";
    } else if (challenged > 0) {
      stat.textContent = challenged + " bot-check";
      stat.className = "stat warn";
    } else if (instances.length > 0) {
      stat.textContent = instances.length + " unverified";
      stat.className = "stat warn";
    } else {
      stat.textContent = "no instances";
      stat.className = "stat bad";
    }
    stat.title = instances.slice(0, 6).map((i) => i.host + " (" + i.status + ")").join("\n") || "No working instance was found for this service.";
    stat.id = key + "Stat";
  }

  if (input) {
    const active = activeHosts[key];
    const autoLabel = active && active.host ? "Auto: " + active.host + (active.custom ? " (custom)" : "") : "Auto: rotated daily";
    input.placeholder = hasCustom ? "Custom instance" : instances.length || active ? autoLabel : "No working instance";
    input.classList.toggle("invalid", hasError);
    input.title = (priorInvalid ? "Previous custom instance was invalid." : "") || customError || customWarning || (hasCustom ? "Custom instance used instead of the automatic list." : "");
    input.setAttribute("aria-label", svc.name + " custom instance");
    input.setAttribute("aria-describedby", key + "Stat " + svc.customKey + "Error");
    input.setAttribute("aria-invalid", hasError ? "true" : "false");
  }
  if (errorEl) {
    errorEl.id = svc.customKey + "Error";
    errorEl.className = hasError ? "error" : "error warn";
    errorEl.textContent =
      customError ||
      (priorInvalid
        ? "Previous custom instance was invalid. " +
          (instances.length
            ? "Enter a new address, or leave empty and enable to use automatic rotation."
            : "Enter a new address; this service has no automatic instances.")
        : "") ||
      customWarning ||
      (!usable ? "No working instance. Enter a custom one to enable this service." : "");
  }

  if (checkbox) {
    // An upgraded install may have a stored "on" value for a service whose
    // instances disappeared. Never trap the user with a checked, disabled box.
    checkbox.disabled = !usable && !checkbox.checked;
    checkbox.parentElement.classList.toggle("disabled", checkbox.disabled);
    checkbox.setAttribute("aria-describedby", key + "Stat " + svc.customKey + "Error");
    checkbox.parentElement.title = usable || checkbox.checked ? "" : "No working instance - enter a custom one first";
  }
}

function requiredOrigins() {
  const keys = Object.keys(SERVICES).filter((key) => el(key) && el(key).checked);
  return L.requiredOrigins(keys);
}

async function refreshPermissionBanner() {
  const banner = el("banner");
  const origins = requiredOrigins();
  let granted = false;
  try {
    granted = !origins.length || (await api.permissions.contains({ origins }));
  } catch (error) {
    console.warn("Predirect: could not check site access", error);
    granted = false;
  }
  banner.hidden = granted;
  if (!granted) {
    el("grant").hidden = false;
    el("bannerText").textContent = isFirefox
      ? "Site access is off. Grant it here or review it in the add-on's Permissions settings."
      : "Site access is needed for the redirects you enabled.";
  }
}

async function requestMissing() {
  const origins = requiredOrigins();
  if (!origins.length) return true;
  try {
    const granted = await api.permissions.request({ origins });
    if (granted) {
      await refreshPermissionBanner();
      try {
        await api.runtime.sendMessage({ type: "refreshRules" });
      } catch (error) {
        console.warn("Predirect: could not refresh rules", error);
      }
      const last = await refreshStatus();
      const live = el("liveStatus");
      if (live) {
        live.textContent =
          last && last.rules > 0 && last.ok !== false
            ? "Site access granted. Redirects are now active."
            : "Site access granted.";
      }
      const first = document.querySelector(".service input[type=checkbox]:not(:disabled)");
      if (first) first.focus();
    } else {
      showBanner("Site access was declined. Redirects stay off until it is granted.");
    }
    return granted;
  } catch (error) {
    showBanner("Could not request site access: " + String(error && error.message ? error.message : error));
    return false;
  }
}

window.addEventListener("pagehide", () => {
  if (saveTimer) persist();
});

document.addEventListener("DOMContentLoaded", async () => {
  isFirefox = typeof api.runtime.getBrowserInfo === "function";
  let data;
  try {
    data = await api.storage.sync.get(["redirectServices", "customInstances"]);
  } catch (error) {
    // Loading defaults here and saving all 28 keys later would silently replace
    // the user's real settings, so refuse to render controls at all.
    showBanner("Could not load your settings. Close and reopen the popup before changing anything.");
    el("grant").hidden = true;
    return;
  }
  const settings = L.mergeSettings(data);

  for (const [key, svc] of Object.entries(SERVICES)) {
    const checkbox = el(key);
    const input = el(svc.customKey);
    if (checkbox) checkbox.checked = Boolean(settings.redirectServices[key]);
    if (input) {
      const storedCustom = settings.customInstances[svc.customKey] || "";
      if (storedCustom === L.INVALID_CUSTOM) invalidCustoms.add(key);
      input.value = storedCustom === L.INVALID_CUSTOM ? "" : storedCustom;
    }
    decorate(key, svc);

    if (checkbox) {
      checkbox.addEventListener("change", async () => {
        if (checkbox.checked) {
          try {
            const granted = await api.permissions.request({ origins: svc.origins });
            if (!granted) {
              checkbox.checked = false;
              showBanner("Site access for " + svc.name + " was declined.");
              return;
            }
          } catch (error) {
            checkbox.checked = false;
            showBanner("Could not request site access for " + svc.name + ": " + String(error && error.message ? error.message : error));
            return;
          }
        }
        if (checkbox.checked) invalidCustoms.delete(key);
        decorate(key, svc);
        if (!(await persist())) return;
        uncheckInvalid();
        await refreshPermissionBanner();
        await refreshStatus();
      });
    }

    if (input) {
      input.addEventListener("input", () => {
        invalidCustoms.delete(key);
        if (!input.value.trim()) delete activeHosts[key];
        decorate(key, svc);
        scheduleSave();
      });
      input.addEventListener("blur", () => {
        persist().then((saved) => {
          if (!saved) return;
          uncheckInvalid();
          refreshStatus();
        });
      });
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
  await refreshStatus();
});
