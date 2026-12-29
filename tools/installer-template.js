/* ============================================================================
   FOUNDRY VTT MACRO (GM only) — Install the Combat master macros

   GENERATED FILE — do not edit. Edit the bundled macros, then run
   `node tools/build-installer.mjs` to rebuild it.

   Combat master runs its companion macros by name. Any that are missing show
   "Macro not found" on their tile. This macro carries all of them and:

     • creates every missing macro, with the exact name Combat master looks
       for, in the Player or GM macro folder;
     • moves installed macros into their folder (Player / GM) and removes an
       emptied old "Combat master" or "Foundry Macros" folder;
     • lets players run the player macros (default ownership Observer;
       opportunity-attacks stays GM only; it has no Combat master tile, the
       GM runs it from the hotbar to switch the watcher on);
     • optionally replaces existing copies that differ from the bundled
       version (off by default, because it overwrites your edits);
     • warns when players lack the "Use Script Macros" permission, which every
       one of these macros needs.

   Existing macros are found by the same names Combat master accepts, so a
   macro you renamed to "Attack" or "Save" counts as installed.

   Foundry v11 - v14.
   ========================================================================== */

(async () => {
  if (!game.user.isGM) {
    return ui.notifications.warn("Only a GM can install the Combat master macros.");
  }

  const BUNDLE_HASH = /*@@BUNDLE_HASH@@*/"";
  const BUNDLE = /*@@BUNDLE@@*/[];
  const FOLDER_TYPE = "Macro";
  const LEGACY_FOLDER_NAMES = new Set(["Foundry Macros", "Combat master"]);

  const LEVELS = CONST.DOCUMENT_OWNERSHIP_LEVELS ?? { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
  const ROLES = CONST.USER_ROLES ?? { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 };

  const esc = (v) => {
    const s = String(v ?? "");
    const f = foundry.utils?.escapeHTML;
    return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  };
  const normalize = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const sameCode = (a, b) =>
    String(a ?? "").replace(/\r\n/g, "\n").trim() === String(b ?? "").replace(/\r\n/g, "\n").trim();

  const macros = () => game.macros?.contents ?? Array.from(game.macros ?? []);
  const allFolders = () => game.folders?.contents ?? Array.from(game.folders ?? []);
  const folderIdOf = (ref) => (typeof ref === "string" ? ref : ref?.id ?? null);
  const macroFolderId = (macro) => folderIdOf(macro?.folder);
  const parentFolderId = (folder) => folderIdOf(folder?.folder);

  // Exact name first, then the aliases, in the order Combat master tries them.
  function findExisting(entry) {
    const all = macros();
    for (const name of [entry.name, ...entry.aliases].map(normalize)) {
      const hit = all.find((m) => normalize(m.name) === name);
      if (hit) return hit;
    }
    return null;
  }

  const playersCanRun = (macro) => (Number(macro?.ownership?.default) || 0) >= LEVELS.LIMITED;

  const plan = BUNDLE.map((entry) => {
    const macro = findExisting(entry);
    let state = "missing";
    if (macro) state = macro.type === "script" && sameCode(macro.command, entry.command) ? "same" : "differs";
    return { entry, macro, state };
  });

  // Every bundled macro is a script macro; players need this core permission.
  const scriptRoles = game.permissions?.MACRO_SCRIPT;
  const playersScript = Array.isArray(scriptRoles) ? scriptRoles.includes(ROLES.PLAYER) : true;

  /* ------------------------------- dialog -------------------------------- */

  const STATE_TEXT = {
    missing: ["Missing", "will be created", "#b42318"],
    same: ["Installed", "up to date", "#1a7f37"],
    differs: ["Installed", "differs from bundle", "#94660d"]
  };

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

  const content = `
    <div style="display:flex;flex-direction:column;gap:8px">
      <p style="margin:0">Bundle <code>${esc(BUNDLE_HASH)}</code>. ${missingCount} missing, ${differsCount} different.</p>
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

  function readForm(root) {
    const get = (name) => root?.querySelector?.(`input[name="${name}"]`)?.checked === true;
    return { players: get("players"), replace: get("replace") };
  }

  async function ask() {
    const DV2 = foundry.applications?.api?.DialogV2;
    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: "Install Combat master macros" },
        position: { width: 560 },
        content,
        buttons: [
          {
            action: "install",
            label: "Install",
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
        title: "Install Combat master macros",
        content,
        buttons: {
          install: {
            label: "Install",
            callback: (html) => resolve(readForm(html instanceof HTMLElement ? html : html?.[0]))
          },
          cancel: { label: "Cancel", callback: () => resolve(null) }
        },
        default: "install",
        close: () => resolve(null)
      }, { width: 560 }).render(true);
    });
  }

  const choice = await ask();
  if (!choice || typeof choice !== "object") return;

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
      console.warn("install-combat-macros | folder not created:", err);
      return null;
    }
  }

  async function resolveFolders() {
    const folders = new Map();
    for (const { entry } of plan) {
      if (folders.has(entry.folder)) continue;
      folders.set(entry.folder, await ensureMacroFolder(entry.folder));
    }
    return folders;
  }

  // After moving bundled macros out of an old default folder, delete that
  // folder if the installer created it and nothing else is left in it.
  async function removeVacatedLegacyFolders(folderIds) {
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
        console.warn("install-combat-macros | folder not removed:", err);
      }
    }
  }

  const folders = await resolveFolders();
  const done = { created: [], replaced: [], opened: [], moved: [], removedFolders: [], failed: [] };
  const vacatedFolders = new Set();

  for (const { entry, macro, state } of plan) {
    const ownershipDefault = entry.players && choice.players ? LEVELS.OBSERVER : LEVELS.NONE;
    const bundleFlag = { key: entry.key, hash: entry.hash, bundle: BUNDLE_HASH };
    const folder = folders.get(entry.folder) ?? null;

    try {
      if (state === "missing") {
        await Macro.create({
          name: entry.name,
          type: "script",
          img: entry.img,
          command: entry.command,
          folder: folder?.id ?? null,
          ownership: { default: ownershipDefault },
          flags: { world: { combatMasterBundle: bundleFlag } }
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
        update["flags.world.combatMasterBundle"] = bundleFlag;
      }
      if (entry.players && choice.players && !playersCanRun(macro)) {
        update["ownership.default"] = LEVELS.OBSERVER;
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
      console.error(`install-combat-macros | ${entry.name} failed:`, err);
      done.failed.push(entry.name);
    }
  }

  await removeVacatedLegacyFolders(vacatedFolders);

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
    ui.notifications.error(`Combat master macros: ${esc(summary)}. Failed: ${esc(done.failed.join(", "))} (see console).`);
  } else {
    ui.notifications.info(`Combat master macros: ${esc(summary)}.`);
  }
  if (!playersScript) {
    ui.notifications.warn("Players still need the Use Script Macros permission (Configure Permissions).");
  }
  console.log("install-combat-macros |", done);
})();
