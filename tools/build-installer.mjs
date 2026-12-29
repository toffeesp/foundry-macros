// Builds GM/install-combat-macros.js: one GM macro that carries every macro
// Combat master links to and creates the missing ones in the world.
//
//   node tools/build-installer.mjs
//
// Re-run after editing any of the bundled files.

import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MACROS } from "./macros.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const BUNDLE = MACROS.filter((m) => m.installer);

const entries = BUNDLE.map((b) => {
  const command = readFileSync(join(root, b.file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const hash = createHash("sha1").update(command).digest("hex").slice(0, 12);
  return { ...b, hash, command };
});

const bundleHash = createHash("sha1")
  .update(entries.map((e) => `${e.folder}\0${e.hash}`).join(""))
  .digest("hex")
  .slice(0, 12);

const template = readFileSync(join(root, "tools/installer-template.js"), "utf8").replace(/\r\n/g, "\n");
// Function replacers: the bundled code contains "$" sequences that a string
// replacement would expand.
const out = template
  .replace("/*@@BUNDLE_HASH@@*/\"\"", () => JSON.stringify(bundleHash))
  .replace("/*@@BUNDLE@@*/[]", () => JSON.stringify(entries, null, 2));

if (out === template) throw new Error("Template placeholders not found.");
writeFileSync(join(root, "GM/install-combat-macros.js"), out, "utf8");

for (const e of entries) console.log(`${e.name.padEnd(28)} ${e.hash}  ${e.command.length} chars`);
console.log(`bundle ${bundleHash} -> GM/install-combat-macros.js (${out.length} chars)`);
