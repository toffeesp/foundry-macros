/* ============================================================================
   FOUNDRY VTT MODULE — Foundry Macros

   Creates the bundled script macros in the world. A GM confirms once per
   bundle version. Nothing is overwritten unless the GM asks for it.

   Console API (GM):
     game.foundryMacros.open()                    show the install dialog
     game.foundryMacros.install()                 same as open()
     game.foundryMacros.install({ players: true, replace: false })
     game.foundryMacros.macros()                  read the bundled macros

   Foundry v11 - v14.
   ========================================================================== */

import { BUNDLE_HASH, MACROS } from "./manifest.js";

const MODULE_ID = "foundry-macros";
const INSTALLED_KEY = "installedBundle";
const FOLDER_TYPE = "Macro";
const LEGACY_FOLDER_NAMES = new Set(["Foundry Macros", "Combat master"]);
const ATTACK_ARM_KEY = "__wpnArmOnly";

let armPromise = null;

const levels = () => CONST.DOCUMENT_OWNERSHIP_LEVELS ?? { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
const playerRole = () => (CONST.USER_ROLES ?? { PLAYER: 1 }).PLAYER;

const esc = (v) => {
  const s = String(v ?? "");
  const f = foundry.utils?.escapeHTML;
  return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
};
const normalize = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const sameCode = (a, b) =>
  String(a ?? "").replace(/\r\n/g, "\n").trim() === String(b ?? "").replace(/\r\n/g, "\n").trim();

let cachedBundle = null;

function moduleVersion() {
  return game.modules.get(MODULE_ID)?.version ?? "";
}

/* ------------------------------- bundle -------------------------------- */

async function loadBundle() {
  if (cachedBundle) return cachedBundle;

  const version = moduleVersion();
  const bundle = [];

  for (const entry of MACROS) {
    const url = new URL(`../macros/${entry.key}.js`, import.meta.url);
    url.searchParams.set("v", version);

    let response;
    try {
      response = await fetch(url, { cache: "no-cache" });
    } catch (err) {
      throw new Error(`${entry.name}: ${err.message}`);
    }
    if (!response.ok) throw new Error(`${entry.name}: HTTP ${response.status}`);

    const command = (await response.text()).replace(/\r\n/g, "\n");
    bundle.push({ ...entry, command });
  }

  cachedBundle = bundle;
  return bundle;
}

const macros = () => game.macros?.contents ?? Array.from(game.macros ?? []);
const allFolders = () => game.folders?.contents ?? Array.from(game.folders ?? []);
const folderIdOf = (ref) => (typeof ref === "string" ? ref : ref?.id ?? null);
const macroFolderId = (macro) => folderIdOf(macro?.folder);
const parentFolderId = (folder) => folderIdOf(folder?.folder);

// The Roll Damage / GM Apply buttons on Weapon Attack cards use delegated
// handlers that weapon-attack-damage.js normally installs when it is run. Run
// the bundled script once in arm-only mode at startup so a GM (or a player who
// reloaded) can use the buttons without having launched the macro first.
function armWeaponCardHandlers() {
  if (typeof game.__wpnApplyHandler === "function"
      && typeof game.__wpnDamageHandler === "function"
      && typeof game.__wpnAttackHandler === "function") {
    return Promise.resolve(true);
  }
  if (game.system?.id !== "dnd5e" || typeof document === "undefined") return Promise.resolve(false);
  if (armPromise) return armPromise;

  armPromise = (async () => {
    try {
      const url = new URL("../macros/attack.js", import.meta.url);
      url.searchParams.set("v", moduleVersion());
      const response = await fetch(url, { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const command = (await response.text()).replace(/\r\n/g, "\n");
      const AsyncFunction = foundry.utils?.AsyncFunction
        ?? Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction(
        "speaker", "actor", "token", "character", "scope",
        `{${command}\n}`
      );
      game[ATTACK_ARM_KEY] = true;
      try {
        await fn.call(null, undefined, undefined, undefined, undefined, {});
      } finally {
        delete game[ATTACK_ARM_KEY];
      }
      if (typeof game.__wpnApplyHandler !== "function") throw new Error("handlers were not registered");
      return true;
    } catch (err) {
      console.warn(`${MODULE_ID} | could not prepare the Weapon Attack card buttons:`, err);
      return false;
    } finally {
      armPromise = null;
    }
  })();

  return armPromise;
}

// Exact name first, then the aliases, in the order the launchers try them.
function findExisting(entry) {
  const all = macros();
  for (const name of [entry.name, ...entry.aliases].map(normalize)) {
    const hit = all.find((m) => normalize(m.name) === name);
    if (hit) return hit;
  }
  return null;
}

const playersCanRun = (macro) => (Number(macro?.ownership?.default) || 0) >= levels().LIMITED;

function planFor(bundle) {
  return bundle.map((entry) => {
    const macro = findExisting(entry);
    let state = "missing";
    if (macro) state = macro.type === "script" && sameCode(macro.command, entry.command) ? "same" : "differs";
    return { entry, macro, state };
  });
}

/* ------------------------------- dialog -------------------------------- */

const STATE_TEXT = {
  missing: ["Missing", "will be created", "#b42318"],
  same: ["Installed", "up to date", "#1a7f37"],
  differs: ["Installed", "differs from bundle", "#94660d"]
};

function dialogContent(plan, installed) {
  const rows = plan.map(({ entry, macro, state }) => {
    const [label, detail, color] = STATE_TEXT[state];
    const access = entry.players
      ? (macro && !playersCanRun(macro) ? " · players cannot run it yet" : "")
      : " · GM only";
    return `
      <tr>
        <td style="padding:3px 6px"><strong>${esc(entry.name)}</strong>${
          macro && macro.name !== entry.name ? `<br><span style="opacity:.7;font-size:.85em">as "${esc(macro.name)}"</span>` : ""}</td>
        <td style="padding:3px 6px;color:${color};white-space:nowrap"><strong>${label}</strong></td>
        <td style="padding:3px 6px;opacity:.8;font-size:.9em">${esc(detail + access)}</td>
      </tr>`;
  }).join("");

  const missingCount = plan.filter((p) => p.state === "missing").length;
  const differsCount = plan.filter((p) => p.state === "differs").length;
  const upgrade = Boolean(installed) && installed !== BUNDLE_HASH;

  const scriptRoles = game.permissions?.MACRO_SCRIPT;
  const playersScript = Array.isArray(scriptRoles) ? scriptRoles.includes(playerRole()) : true;

  return `
    <div style="display:flex;flex-direction:column;gap:8px">
      <p style="margin:0">
        ${upgrade ? "Bundle updated." : "Bundle"} <code>${esc(BUNDLE_HASH)}</code>.
        ${missingCount} missing, ${differsCount} different.
      </p>
      <table style="width:100%;border-collapse:collapse;margin:0">
        <tbody>${rows}</tbody>
      </table>
      <label style="display:flex;gap:6px;align-items:center">
        <input type="checkbox" name="players" checked />
        Let players run the player macros (default ownership Observer)
      </label>
      <label style="display:flex;gap:6px;align-items:center">
        <input type="checkbox" name="replace" />
        Replace macros that differ from the bundle (overwrites your edits)
      </label>
      ${playersScript ? "" : `
      <p style="margin:0;padding:5px 8px;border-radius:4px;background:rgba(180,35,24,.1);color:#b42318">
        Players do not have the <strong>Use Script Macros</strong> permission, so they cannot run any of
        these. Grant it in Game Settings &rarr; Configure Permissions.
      </p>`}
    </div>`;
}

function readForm(root) {
  const get = (name) => root?.querySelector?.(`input[name="${name}"]`)?.checked === true;
  return { players: get("players"), replace: get("replace") };
}

async function ask(plan) {
  const installed = game.settings.get(MODULE_ID, INSTALLED_KEY);
  const content = dialogContent(plan, installed);
  const title = installed ? "Update Foundry macros" : "Install Foundry macros";

  const DV2 = foundry.applications?.api?.DialogV2;
  if (DV2 && typeof DV2.wait === "function") {
    return DV2.wait({
      window: { title },
      position: { width: 620 },
      content,
      buttons: [
        {
          action: "install",
          label: installed ? "Update" : "Install",
          default: true,
          callback: (event, button, dialog) => readForm(button?.form ?? dialog?.element ?? dialog)
        },
        { action: "cancel", label: "Cancel", callback: () => null }
      ],
      rejectClose: false
    });
  }

  return new Promise((resolve) => {
    new Dialog({
      title,
      content,
      buttons: {
        install: {
          label: installed ? "Update" : "Install",
          callback: (html) => resolve(readForm(html instanceof HTMLElement ? html : html?.[0]))
        },
        cancel: { label: "Cancel", callback: () => resolve(null) }
      },
      default: "install",
      close: () => resolve(null)
    }, { width: 620 }).render(true);
  });
}

/* ------------------------------- install ------------------------------- */

function findMacroFolder(name) {
  return allFolders().find((f) =>
    f.type === FOLDER_TYPE && f.name === name && parentFolderId(f) === null
  ) ?? null;
}

async function ensureMacroFolder(name) {
  const existing = findMacroFolder(name);
  if (existing) return existing;
  try {
    return await Folder.create({ name, type: FOLDER_TYPE });
  } catch (err) {
    console.warn(`${MODULE_ID} | folder "${name}" not created:`, err);
    return null;
  }
}

async function resolveFolders(plan) {
  const folders = new Map();
  for (const { entry } of plan) {
    if (folders.has(entry.folder)) continue;
    folders.set(entry.folder, await ensureMacroFolder(entry.folder));
  }
  return folders;
}

// After moving bundled macros out of an old default folder, delete that folder
// if the installer created it and nothing else is left in it.
async function removeVacatedLegacyFolders(folderIds, done) {
  for (const id of folderIds) {
    const folder = allFolders().find((f) => f.id === id) ?? game.folders?.get?.(id);
    if (!folder || folder.type !== FOLDER_TYPE) continue;
    if (parentFolderId(folder) !== null) continue;
    if (!LEGACY_FOLDER_NAMES.has(folder.name)) continue;
    if (macros().some((m) => macroFolderId(m) === folder.id)) continue;
    if (allFolders().some((f) => parentFolderId(f) === folder.id)) continue;
    try {
      await folder.delete();
      done.removedFolders.push(folder.name);
    } catch (err) {
      console.warn(`${MODULE_ID} | folder "${folder.name}" not removed:`, err);
    }
  }
}

async function install(choice = null, bundle = null) {
  if (!game.user.isGM) {
    ui.notifications.warn("Only a GM can install the Foundry macros.");
    return null;
  }

  bundle ??= await loadBundle();
  const plan = planFor(bundle);

  if (choice === null) {
    choice = await ask(plan);
    if (!choice) return null;
  }

  const folders = await resolveFolders(plan);
  const done = { created: [], replaced: [], opened: [], moved: [], removedFolders: [], failed: [] };
  const vacatedFolders = new Set();

  for (const { entry, macro, state } of plan) {
    const bundleFlag = { key: entry.key, hash: entry.hash, bundle: BUNDLE_HASH };
    const folder = folders.get(entry.folder) ?? null;

    try {
      if (state === "missing") {
        const desiredOwnership = entry.players && choice.players ? levels().OBSERVER : levels().NONE;
        await Macro.create({
          name: entry.name,
          type: "script",
          img: entry.img,
          command: entry.command,
          folder: folder?.id ?? null,
          ownership: { default: desiredOwnership },
          flags: { world: { foundryMacros: bundleFlag } }
        });
        done.created.push(entry.name);
        continue;
      }

      const update = {};
      const previousFolderId = macroFolderId(macro);
      if (folder && previousFolderId !== folder.id) update.folder = folder.id;
      if (state === "differs" && choice.replace) {
        update.type = "script";
        update.command = entry.command;
        update.img = entry.img;
        update["flags.world.foundryMacros"] = bundleFlag;
      }
      if (entry.players && choice.players && !playersCanRun(macro)) {
        update["ownership.default"] = levels().OBSERVER;
      }
      if (!Object.keys(update).length) continue;

      await macro.update(update);
      if (update.command) done.replaced.push(macro.name);
      if (update["ownership.default"] !== undefined) done.opened.push(macro.name);
      if (update.folder !== undefined) {
        done.moved.push(macro.name);
        if (previousFolderId) vacatedFolders.add(previousFolderId);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | ${entry.name} failed:`, err);
      done.failed.push(entry.name);
    }
  }

  await removeVacatedLegacyFolders(vacatedFolders, done);

  if (!done.failed.length) {
    try {
      await game.settings.set(MODULE_ID, INSTALLED_KEY, BUNDLE_HASH);
    } catch (err) {
      console.warn(`${MODULE_ID} | could not save the installed bundle:`, err);
    }
  }

  // An open Combat master window re-resolves its tiles on render.
  game.__combatMasterRefresh?.();

  const parts = [];
  if (done.created.length) parts.push(`created ${done.created.join(", ")}`);
  if (done.replaced.length) parts.push(`replaced ${done.replaced.join(", ")}`);
  if (done.opened.length) parts.push(`opened to players ${done.opened.join(", ")}`);
  if (done.moved.length) parts.push(`filed ${done.moved.length} in their folders`);
  if (done.removedFolders.length) parts.push(`removed empty folder ${done.removedFolders.join(", ")}`);
  const summary = parts.length ? parts.join("; ") : "nothing to change";

  if (done.failed.length) {
    ui.notifications.error(`Foundry macros: ${summary}. Failed: ${done.failed.join(", ")} (see console).`);
  } else {
    ui.notifications.info(`Foundry macros: ${summary}.`);
  }

  const scriptRoles = game.permissions?.MACRO_SCRIPT;
  if (Array.isArray(scriptRoles) && !scriptRoles.includes(playerRole())) {
    ui.notifications.warn("Players still need the Use Script Macros permission (Configure Permissions).");
  }

  console.log(`${MODULE_ID} |`, done);
  return { ...done, summary };
}

/* ------------------------------- prompt -------------------------------- */

async function maybePrompt(force = false) {
  if (!game.user.isGM) return null;

  let bundle;
  try {
    bundle = await loadBundle();
  } catch (err) {
    console.error(`${MODULE_ID} | bundled macros could not be read:`, err);
    ui.notifications.error("Foundry Macros: could not read the bundled macros (see console).");
    return null;
  }

  const installed = game.settings.get(MODULE_ID, INSTALLED_KEY);
  if (!force && installed === BUNDLE_HASH) return null;

  return install(null, bundle);
}

/* -------------------------------- setup -------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, INSTALLED_KEY, {
    name: "Installed bundle",
    hint: "Bundle hash of the macros installed in this world.",
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
});

Hooks.once("ready", () => {
  const api = {
    bundleHash: BUNDLE_HASH,
    open: () => maybePrompt(true),
    install: (choice) => install(choice ?? null),
    macros: () => loadBundle()
  };

  game.foundryMacros = api;

  // Harmless on clients that never touch a Weapon Attack card; it keeps the
  // Roll Damage / GM Apply buttons working without running the macro first.
  void armWeaponCardHandlers();

  if (!game.user.isGM) return;

  // Only the active GM asks, so several GM clients do not prompt at once.
  const activeGM = game.users?.activeGM;
  if (activeGM && activeGM.id !== game.user.id) return;

  void maybePrompt(false);
});
