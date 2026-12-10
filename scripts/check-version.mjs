#!/usr/bin/env bun
/** Fail when the release tag, package.json, manifests and CHANGELOG disagree. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const chrome = JSON.parse(readFileSync(join(ROOT, "src/manifest-chrome.json"), "utf8"));
const firefox = JSON.parse(readFileSync(join(ROOT, "src/manifest-firefox.json"), "utf8"));
const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
// A branch or pull request also sets GITHUB_REF_NAME (for example "main" or
// "42/merge"); only a tag run may enforce tag equality.
const tag = process.argv[2] || (process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME || "" : "");

const errors = [];
if (chrome.version !== pkg.version) errors.push("manifest-chrome " + chrome.version + " != package " + pkg.version);
if (firefox.version !== pkg.version) errors.push("manifest-firefox " + firefox.version + " != package " + pkg.version);
if (!new RegExp("^## " + pkg.version.replace(/\./g, "\\.") + "\\b", "m").test(changelog)) {
  errors.push("CHANGELOG.md has no ## " + pkg.version + " section");
}
if (tag && tag !== "v" + pkg.version) errors.push("tag " + tag + " != v" + pkg.version);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("Version " + pkg.version + " is consistent" + (tag ? " with " + tag : ""));
