#!/usr/bin/env bun
/** Package the extension for Chrome/Edge and Firefox. */
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const targets = [
  { name: "chrome", manifest: "manifest-chrome.json", ext: "zip" },
  { name: "firefox", manifest: "manifest-firefox.json", ext: "xpi" },
];

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

const version = JSON.parse(readFileSync(join(ROOT, "src/manifest-chrome.json"), "utf8")).version;

for (const target of targets) {
  const dir = join(DIST, target.name);
  cpSync(join(ROOT, "src"), dir, { recursive: true });
  renameSync(join(dir, target.manifest), join(dir, "manifest.json"));
  for (const other of targets) if (other.manifest !== target.manifest) rmSync(join(dir, other.manifest), { force: true });

  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (!manifest.version) throw new Error(target.name + ": manifest has no version");
  const entry = target.name === "chrome" ? manifest.background.service_worker : manifest.background.scripts;
  const files = Array.isArray(entry) ? entry : [entry];
  for (const file of files) readFileSync(join(dir, file));
  for (const required of ["instances.js", "lib.js"]) readFileSync(join(dir, required));

  const archive = join(DIST, "predirect-" + target.name + "-" + version + "." + target.ext);
  const zipped = Bun.spawnSync(["zip", "-qr", archive, "."], { cwd: dir });
  if (zipped.exitCode !== 0) throw new Error("zip failed: " + zipped.stderr.toString());
  const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
  console.log(target.name.padEnd(8), archive, hash.slice(0, 16) + "...");
}

writeFileSync(join(DIST, "SHA256SUMS"), targets.map((t) => {
  const file = "predirect-" + t.name + "-" + version + "." + t.ext;
  return createHash("sha256").update(readFileSync(join(DIST, file))).digest("hex") + "  " + file;
}).join("\n") + "\n");

console.log("Built Predirect", version);
