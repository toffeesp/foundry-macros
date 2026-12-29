// Builds the Foundry VTT module from tools/macros.mjs and module-src/.
//
//   node tools/build-module.mjs
//   MODULE_REPO=owner/repo node tools/build-module.mjs
//
// Outputs:
//   dist/foundry-macros/        installable module folder (manual copy)
//   dist/release/module.json    GitHub release manifest asset
//   dist/release/foundry-macros.zip  GitHub release download asset
//
// Re-run after editing any bundled macro or module-src/scripts/main.js.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MACROS } from "./macros.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist/foundry-macros");
const release = join(root, "dist/release");

// Fail early on a duplicated key or name: both would overwrite files or make
// an existing macro look like two different entries.
const keys = new Set();
const names = new Set();
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
for (const m of MACROS) {
  if (keys.has(m.key)) throw new Error(`Duplicate macro key: ${m.key}`);
  keys.add(m.key);
  if (typeof m.folder !== "string" || !m.folder.trim()) {
    throw new Error(`Macro ${m.key} has no folder name.`);
  }

  const own = new Set();
  for (const name of [m.name, ...m.aliases]) {
    const n = norm(name);
    if (own.has(n)) continue;
    own.add(n);
    if (names.has(n)) throw new Error(`Duplicate macro name or alias: ${name} (${m.key})`);
    names.add(n);
  }
}

const entries = MACROS.map((m) => {
  const command = readFileSync(join(root, m.file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const hash = createHash("sha1").update(command).digest("hex").slice(0, 12);
  return { ...m, hash, command };
});

// The folder name is part of the hash so a changed folder assignment makes
// existing worlds prompt for an update and move their macros.
const bundleHash = createHash("sha1")
  .update(entries.map((e) => `${e.folder}\0${e.hash}`).join(""))
  .digest("hex")
  .slice(0, 12);

const moduleJson = JSON.parse(readFileSync(join(root, "module-src/module.json"), "utf8"));
if (moduleJson.id !== "foundry-macros") {
  throw new Error(`module.json id is "${moduleJson.id}", expected "foundry-macros".`);
}

const repo = (process.env.MODULE_REPO ?? "OWNER/REPO")
  .trim()
  .replace(/^https?:\/\/github\.com\//i, "")
  .replace(/\.git$/i, "")
  .replace(/\/+$/, "");
if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
  throw new Error(`MODULE_REPO must look like "owner/repo", got "${repo}".`);
}
const placeholderRepo = repo === "OWNER/REPO";
const repoUrl = `https://github.com/${repo}`;

moduleJson.url = repoUrl;
moduleJson.manifest = `${repoUrl}/releases/latest/download/module.json`;
moduleJson.download = `${repoUrl}/releases/download/${moduleJson.version}/foundry-macros.zip`;
const moduleJsonText = `${JSON.stringify(moduleJson, null, 2)}\n`;

rmSync(out, { recursive: true, force: true });
rmSync(release, { recursive: true, force: true });
mkdirSync(join(out, "scripts"), { recursive: true });
mkdirSync(join(out, "macros"), { recursive: true });
mkdirSync(release, { recursive: true });

writeFileSync(join(out, "module.json"), moduleJsonText, "utf8");
copyFileSync(join(root, "module-src/scripts/main.js"), join(out, "scripts/main.js"));
copyFileSync(join(root, "module-src/README.md"), join(out, "README.md"));

const manifest = [
  "// GENERATED FILE — do not edit. Run `node tools/build-module.mjs`.",
  `export const BUNDLE_HASH = ${JSON.stringify(bundleHash)};`,
  "export const MACROS = [",
  entries.map((e) => `  ${JSON.stringify({
    key: e.key,
    name: e.name,
    aliases: e.aliases,
    folder: e.folder,
    img: e.img,
    players: e.players,
    hash: e.hash
  })}`).join(",\n"),
  "];",
  ""
].join("\n");

writeFileSync(join(out, "scripts/manifest.js"), manifest, "utf8");

for (const e of entries) {
  writeFileSync(join(out, "macros", `${e.key}.js`), e.command, "utf8");
  console.log(`${e.name.padEnd(30)} ${e.hash}  ${e.command.length} chars`);
}

/* ----------------------------- release zip ----------------------------- */

// Foundry expects module.json at the root of the zip. Use zip where it is
// available, then bsdtar (Windows), which also writes a real .zip with -a.
const zipPath = join(release, "foundry-macros.zip");
const zipFiles = ["module.json", "README.md", "macros", "scripts"];
let zipTool = null;

const tries = process.platform === "win32"
  ? [["tar", ["-a", "-c", "-f", zipPath, ...zipFiles]], ["zip", ["-qr", zipPath, ...zipFiles]]]
  : [["zip", ["-qr", zipPath, ...zipFiles]], ["tar", ["-a", "-c", "-f", zipPath, ...zipFiles]]];

for (const [command, args] of tries) {
  try {
    execFileSync(command, args, { cwd: out, stdio: "pipe" });
    zipTool = command;
    break;
  } catch (err) {
    // Try the next tool; report only if every one fails.
    if (command === tries.at(-1)[0]) {
      console.warn(`Release zip not created (${err.message}). The module folder is still in dist/foundry-macros.`);
    }
  }
}

writeFileSync(join(release, "module.json"), moduleJsonText, "utf8");

console.log(`module ${moduleJson.version} -> dist/foundry-macros (${entries.length} macros)`);
console.log(`release assets -> dist/release${zipTool ? ` (${zipTool})` : ""}`);
if (placeholderRepo) {
  console.warn("MODULE_REPO not set: manifest/download use OWNER/REPO. Set it before publishing:");
  console.warn("  $env:MODULE_REPO=\"your-name/foundry-macros\"; node tools/build-module.mjs");
}
