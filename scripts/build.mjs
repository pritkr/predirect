#!/usr/bin/env bun
/** Package the extension for Chrome/Edge and Firefox. */
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const FIXED_TIME = new Date("1980-01-01T00:00:00Z");
const targets = [
  { name: "chrome", manifest: "manifest-chrome.json", ext: "zip", suffix: "" },
  { name: "firefox", manifest: "manifest-firefox.json", ext: "xpi", suffix: "-unsigned" },
];

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = JSON.parse(readFileSync(join(ROOT, "src/manifest-chrome.json"), "utf8")).version;
if (pkg.version !== version) throw new Error("package.json version " + pkg.version + " does not match manifest version " + version);

const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
if (!new RegExp("^## " + version.replace(/\./g, "\\.") + "\\b", "m").test(changelog)) {
  throw new Error("CHANGELOG.md has no ## " + version + " section");
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function ensureFile(dir, rel, label) {
  const full = join(dir, rel);
  try {
    if (!statSync(full).isFile()) throw new Error("not a file");
  } catch {
    throw new Error(label + ": missing " + rel);
  }
}

function htmlRefs(html, baseDir) {
  const refs = [];
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const value = match[1];
    if (/^(?:[a-z]+:|\/\/|#)/i.test(value)) continue;
    const clean = value.split(/[?#]/)[0];
    if (clean) refs.push(join(baseDir, clean));
  }
  return refs;
}

function validateTarget(dir, manifest, target) {
  const refs = new Set();
  for (const icon of Object.values(manifest.icons || {})) refs.add(icon);
  const action = manifest.action || {};
  if (typeof action.default_icon === "string") refs.add(action.default_icon);
  else for (const icon of Object.values(action.default_icon || {})) refs.add(icon);
  if (action.default_popup) refs.add(action.default_popup);
  const background = manifest.background || {};
  for (const file of [background.service_worker, ...(background.scripts || [])].filter(Boolean)) refs.add(file);
  // Chrome loads the dependencies through importScripts rather than the manifest.
  const worker = background.service_worker && join(dir, background.service_worker);
  if (worker) {
    const source = readFileSync(worker, "utf8");
    for (const call of source.matchAll(/importScripts\(([^)]*)\)/g)) {
      for (const quoted of call[1].matchAll(/["']([^"']+)["']/g)) refs.add(quoted[1]);
    }
  }
  for (const entry of manifest.web_accessible_resources || []) {
    for (const resource of entry.resources || []) refs.add(resource);
  }
  for (const ref of refs) ensureFile(dir, ref, target.name + " manifest");

  for (const file of walk(dir).filter((path) => path.endsWith(".html"))) {
    const html = readFileSync(file, "utf8");
    const base = dirname(relative(dir, file));
    for (const ref of htmlRefs(html, base)) ensureFile(dir, ref, target.name + " " + relative(dir, file));
  }
}

function releaseNotes() {
  const heading = new RegExp("^## " + version.replace(/\./g, "\\.") + "\\b[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))", "m");
  const match = heading.exec(changelog);
  const section = match ? match[0].trim() : "## " + version;
  return section + "\n\n---\n\n" +
    "The Firefox XPI attached here is unsigned. Stable Firefox will refuse it; " +
    "install the AMO build instead, or upload this file to AMO for signing.\n";
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

for (const target of targets) {
  const dir = join(DIST, target.name);
  cpSync(join(ROOT, "src"), dir, { recursive: true });
  // Never package editor or generator leftovers.
  for (const path of walk(dir)) {
    if (/\.(?:tmp|swp)-[0-9a-z]+$/i.test(path) || /(^|\/)(?:\.DS_Store|\._[^/]+)$/.test(path)) unlinkSync(path);
  }
  renameSync(join(dir, target.manifest), join(dir, "manifest.json"));
  for (const other of targets) if (other.manifest !== target.manifest) rmSync(join(dir, other.manifest), { force: true });

  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (!manifest.version) throw new Error(target.name + ": manifest has no version");
  if (manifest.version !== version) throw new Error(target.name + ": manifest version mismatch");
  validateTarget(dir, manifest, target);

  const files = walk(dir)
    .map((path) => relative(dir, path))
    .sort();
  for (const file of files) utimesSync(join(dir, file), FIXED_TIME, FIXED_TIME);

  const file = "predirect-" + target.name + "-" + version + target.suffix + "." + target.ext;
  const archive = join(DIST, file);
  const zipped = Bun.spawnSync(["zip", "-qX", archive, ...files], { cwd: dir, env: { ...process.env, TZ: "UTC" } });
  if (zipped.exitCode !== 0) throw new Error("zip failed: " + zipped.stderr.toString());
  const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
  console.log(target.name.padEnd(8), archive, hash.slice(0, 16) + "...");
}

writeFileSync(join(DIST, "RELEASE_NOTES.md"), releaseNotes());
writeFileSync(join(DIST, "SHA256SUMS"), targets.map((t) => {
  const file = "predirect-" + t.name + "-" + version + t.suffix + "." + t.ext;
  return createHash("sha256").update(readFileSync(join(DIST, file))).digest("hex") + "  " + file;
}).join("\n") + "\n");

console.log("Built Predirect", version);
