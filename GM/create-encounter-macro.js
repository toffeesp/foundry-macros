// Foundry VTT Script Macro: NPC Encounter Builder
// Opens a dialog to place NPC tokens on the map and/or build a combat encounter.
// - "Place on Map": pick NPC actors + quantities, then click the map to drop them.
// - "Add from Compendium": pick NPCs from a compendium (e.g. D&D 5e SRD Monsters),
//   import them into the world, then click the map to drop them.
// - "Encounter from Selected": add the currently selected tokens to an encounter.
// Each dialog has an Encounter dropdown: a new encounter or any encounter on this scene.
// GM only. Works with Foundry v10 - v13.

// ---- Options ----
const NPCS_ONLY = true;            // Skip tokens/actors that have a player owner
const START_NEW_ENCOUNTER = true;  // Dropdown default: true = "New encounter", false = active encounter
const ROLL_NPC_INITIATIVE = false; // Default for the "Roll initiative" checkbox
const START_COMBAT = false;        // Begin round 1 immediately
// -----------------

if (!game.user.isGM) {
  return ui.notifications.warn("Only the GM can use this macro.");
}
if (!canvas.scene) {
  return ui.notifications.warn("No active scene.");
}

// ---------- Encounter ----------
// Encounters on this scene, plus unlinked encounters (v12+), in tracker order.
const sceneCombats = () =>
  game.combats.filter(c => c.scene?.id === canvas.scene.id || c.scene === null);

function encounterLabel(combat, i) {
  const names = combat.combatants.map(c => c.name);
  const who = names.length
    ? names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "")
    : "empty";
  const state = combat.started ? `round ${combat.round}` : "not started";
  return `Encounter ${i + 1}: ${who} (${state}${combat.active ? ", active" : ""})`;
}

// Encounter dropdown + initiative checkbox, shared by both dialogs.
function encounterFields() {
  const combats = sceneCombats();
  const active = combats.find(c => c.active);
  const selectedId = START_NEW_ENCOUNTER || !active ? "new" : active.id;
  const options = [
    `<option value="new" ${selectedId === "new" ? "selected" : ""}>New encounter</option>`,
    ...combats.map((c, i) =>
      `<option value="${c.id}" ${selectedId === c.id ? "selected" : ""}>${encounterLabel(c, i)}</option>`)
  ].join("");
  return `
    <div class="form-group">
      <label>Encounter</label>
      <select name="combat">${options}</select>
    </div>
    <div class="form-group">
      <label>Roll initiative</label>
      <input type="checkbox" name="rollInitiative" ${ROLL_NPC_INITIATIVE ? "checked" : ""}>
    </div>`;
}

function readEncounterFields(root) {
  return {
    combatId: root.querySelector('select[name="combat"]').value,
    roll: root.querySelector('input[name="rollInitiative"]').checked
  };
}

async function createEncounter(tokenDocs, { combatId = "new", roll = ROLL_NPC_INITIATIVE } = {}) {
  if (NPCS_ONLY) tokenDocs = tokenDocs.filter(t => t.actor && !t.actor.hasPlayerOwner);
  if (!tokenDocs.length) {
    return ui.notifications.warn(
      NPCS_ONLY ? "Select at least one NPC token." : "Select at least one token."
    );
  }

  let combat = combatId === "new" ? null : game.combats.get(combatId);
  if (combatId !== "new" && !combat) {
    ui.notifications.warn("That encounter no longer exists. Creating a new one.");
  }

  if (!combat) {
    combat = await Combat.create({ scene: canvas.scene.id, active: true });
  } else if (!combat.active) {
    await combat.activate();
  }

  const existing = new Set(combat.combatants.map(c => c.tokenId));
  const toAdd = tokenDocs.filter(t => !existing.has(t.id));
  if (!toAdd.length) {
    return ui.notifications.info("All selected tokens are already in the encounter.");
  }

  const combatants = await combat.createEmbeddedDocuments(
    "Combatant",
    toAdd.map(t => ({
      tokenId: t.id,
      sceneId: canvas.scene.id,
      actorId: t.actor?.id,
      hidden: t.hidden
    }))
  );

  if (roll) await combat.rollInitiative(combatants.map(c => c.id));
  if (START_COMBAT && !combat.started) await combat.startCombat();

  ui.combat?.render(true);
  if (ui.sidebar?.changeTab) ui.sidebar.changeTab("combat", "primary");
  else ui.sidebar?.activateTab?.("combat");

  ui.notifications.info(`Encounter ready: added ${combatants.length} combatant(s).`);
}

// ---------- Token placement ----------
function waitForCanvasClick() {
  return new Promise(resolve => {
    const handler = event => {
      canvas.stage.off("pointerdown", handler);
      const button = event.button ?? event.data?.originalEvent?.button ?? 0;
      if (button === 2) return resolve(null); // Right-click cancels
      const pos = event.getLocalPosition
        ? event.getLocalPosition(canvas.stage)
        : event.data.getLocalPosition(canvas.stage);
      resolve({ x: pos.x, y: pos.y });
    };
    canvas.stage.on("pointerdown", handler);
  });
}

function snapTopLeft(point) {
  if (canvas.grid.getTopLeftPoint) return canvas.grid.getTopLeftPoint(point); // v12+
  const [x, y] = canvas.grid.getTopLeft(point.x, point.y);                    // v10-v11
  return { x, y };
}

async function placeNpcs(selections, hidden) {
  const total = selections.reduce((n, s) => n + s.qty, 0);
  ui.notifications.info(`Click the map to place ${total} NPC token(s). Right-click to cancel.`);

  const click = await waitForCanvasClick();
  if (!click) {
    ui.notifications.info("Placement cancelled.");
    return [];
  }

  const origin = snapTopLeft(click);
  const gs = canvas.grid.size;
  const cols = Math.ceil(Math.sqrt(total));
  const tokenData = [];
  let i = 0;

  for (const { actor, qty } of selections) {
    for (let n = 1; n <= qty; n++) {
      const proto = actor.prototypeToken;
      const step = Math.max(proto.width, proto.height, 1) * gs;
      const x = origin.x + (i % cols) * step;
      const y = origin.y + Math.floor(i / cols) * step;
      const doc = await actor.getTokenDocument({ x, y, hidden });
      const data = doc.toObject();
      if (qty > 1 && !proto.actorLink) data.name = `${data.name} ${n}`;
      tokenData.push(data);
      i++;
    }
  }

  const created = await canvas.scene.createEmbeddedDocuments("Token", tokenData);
  ui.notifications.info(`Placed ${created.length} NPC token(s).`);
  return created;
}

// ---------- Compendium ----------
const DEFAULT_PACKS = ["dnd5e.monsters24", "dnd5e.monsters"]; // First found is selected
const IMPORT_FOLDER = "Compendium NPCs";                       // World folder for imported actors

const formatCR = cr => {
  if (cr === undefined || cr === null || cr === "") return "";
  return { 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" }[cr] ?? String(cr);
};

async function getImportFolder() {
  return game.folders.find(f => f.type === "Actor" && f.name === IMPORT_FOLDER)
    ?? Folder.create({ name: IMPORT_FOLDER, type: "Actor" });
}

// Reuse an actor already imported from this compendium entry, otherwise import it.
async function getWorldActor(pack, entry) {
  const uuids = [entry.uuid, `Compendium.${pack.collection}.Actor.${entry._id}`,
    `Compendium.${pack.collection}.${entry._id}`].filter(Boolean);
  const existing = game.actors.find(a =>
    uuids.includes(a._stats?.compendiumSource) || uuids.includes(a.getFlag("core", "sourceId")));
  if (existing) return existing;
  const folder = await getImportFolder();
  return game.actors.importFromCompendium(pack, entry._id, { folder: folder.id });
}

async function openCompendiumDialog() {
  const packs = game.packs.filter(p => p.documentName === "Actor");
  if (!packs.length) return ui.notifications.warn("No Actor compendiums found.");

  const defaultPack = DEFAULT_PACKS.map(id => game.packs.get(id)).find(Boolean) ?? packs[0];
  let pack = defaultPack;
  let entries = [];

  const options = packs.map(p =>
    `<option value="${p.collection}" ${p === defaultPack ? "selected" : ""}>${p.title}</option>`).join("");

  const content = `
    <form>
      <div class="form-group">
        <label>Compendium</label>
        <select name="pack">${options}</select>
      </div>
      <div class="form-group">
        <input type="text" name="npc-filter" placeholder="Filter by name...">
      </div>
      <div class="npc-list" style="max-height:350px;overflow-y:auto;margin:4px 0;">
        <p>Loading...</p>
      </div>
      <div class="form-group">
        <label>Place tokens hidden</label>
        <input type="checkbox" name="hidden">
      </div>
      <div class="form-group">
        <label>Add placed NPCs to encounter</label>
        <input type="checkbox" name="addToCombat" checked>
      </div>
      ${encounterFields()}
    </form>`;

  const loadPack = async root => {
    const list = root.querySelector(".npc-list");
    list.innerHTML = "<p>Loading...</p>";
    const index = await pack.getIndex({ fields: ["img", "type", "system.details.cr"] });
    entries = index
      .filter(e => !e.type || e.type === "npc")
      .sort((a, b) => a.name.localeCompare(b.name));
    list.innerHTML = entries.map(e => `
      <div class="npc-row" data-name="${e.name.toLowerCase()}"
           style="display:flex;align-items:center;gap:6px;margin:2px 0;">
        <img src="${e.img}" width="28" height="28" style="border:none;flex:0 0 28px;">
        <span style="flex:1;">${e.name}</span>
        <span style="flex:0 0 55px;opacity:0.7;">${formatCR(e.system?.details?.cr) ? `CR ${formatCR(e.system.details.cr)}` : ""}</span>
        <input type="number" name="${e._id}" value="0" min="0" max="50" style="width:50px;flex:0 0 50px;">
      </div>`).join("") || "<p>No NPCs in this compendium.</p>";
    applyFilter(root);
  };

  const applyFilter = root => {
    const q = root.querySelector('input[name="npc-filter"]').value.toLowerCase();
    root.querySelectorAll(".npc-row").forEach(row => {
      row.style.display = row.dataset.name.includes(q) ? "flex" : "none";
    });
  };

  new Dialog({
    title: "Add NPCs from Compendium",
    content,
    buttons: {
      place: {
        icon: '<i class="fas fa-user-plus"></i>',
        label: "Place on Map",
        callback: async html => {
          const root = rootOf(html);
          const picked = entries
            .map(entry => ({
              entry,
              qty: parseInt(root.querySelector(`input[name="${entry._id}"]`)?.value) || 0
            }))
            .filter(s => s.qty > 0);

          if (!picked.length) return ui.notifications.warn("Set a quantity for at least one NPC.");

          const hidden = root.querySelector('input[name="hidden"]').checked;
          const addToCombat = root.querySelector('input[name="addToCombat"]').checked;
          const encounter = readEncounterFields(root);

          const selections = [];
          for (const { entry, qty } of picked) {
            selections.push({ actor: await getWorldActor(pack, entry), qty });
          }

          const created = await placeNpcs(selections, hidden);
          if (addToCombat && created.length) await createEncounter(created, encounter);
        }
      },
      cancel: { icon: '<i class="fas fa-times"></i>', label: "Cancel" }
    },
    default: "place",
    render: html => {
      const root = rootOf(html);
      root.querySelector('select[name="pack"]').addEventListener("change", ev => {
        pack = game.packs.get(ev.target.value);
        loadPack(root);
      });
      root.querySelector('input[name="npc-filter"]').addEventListener("input", () => applyFilter(root));
      loadPack(root);
    }
  }, { width: 450 }).render(true);
}

// ---------- Dialog ----------
const actors = game.actors
  .filter(a => !NPCS_ONLY || !a.hasPlayerOwner)
  .sort((a, b) => a.name.localeCompare(b.name));

const rows = actors.map(a => `
  <div class="npc-row" data-name="${a.name.toLowerCase()}"
       style="display:flex;align-items:center;gap:6px;margin:2px 0;">
    <img src="${a.img}" width="28" height="28" style="border:none;flex:0 0 28px;">
    <span style="flex:1;">${a.name}</span>
    <input type="number" name="${a.id}" value="0" min="0" max="50" style="width:50px;flex:0 0 50px;">
  </div>`).join("");

const content = `
  <form>
    <div class="form-group">
      <input type="text" name="npc-filter" placeholder="Filter NPCs...">
    </div>
    <div style="max-height:300px;overflow-y:auto;margin:4px 0;">
      ${rows || "<p>No NPC actors found.</p>"}
    </div>
    <div class="form-group">
      <label>Place tokens hidden</label>
      <input type="checkbox" name="hidden">
    </div>
    <div class="form-group">
      <label>Add placed NPCs to encounter</label>
      <input type="checkbox" name="addToCombat" checked>
    </div>
    ${encounterFields()}
  </form>`;

const rootOf = html => (html instanceof HTMLElement ? html : html[0]);

new Dialog({
  title: "NPC Encounter Builder",
  content,
  buttons: {
    place: {
      icon: '<i class="fas fa-user-plus"></i>',
      label: "Place on Map",
      callback: async html => {
        const root = rootOf(html);
        const selections = actors
          .map(actor => ({
            actor,
            qty: parseInt(root.querySelector(`input[name="${actor.id}"]`)?.value) || 0
          }))
          .filter(s => s.qty > 0);

        if (!selections.length) return ui.notifications.warn("Set a quantity for at least one NPC.");

        const hidden = root.querySelector('input[name="hidden"]').checked;
        const addToCombat = root.querySelector('input[name="addToCombat"]').checked;
        const encounter = readEncounterFields(root);
        const created = await placeNpcs(selections, hidden);
        if (addToCombat && created.length) await createEncounter(created, encounter);
      }
    },
    compendium: {
      icon: '<i class="fas fa-book"></i>',
      label: "Add from Compendium",
      callback: () => openCompendiumDialog()
    },
    encounter: {
      icon: '<i class="fas fa-swords"></i>',
      label: "Encounter from Selected",
      callback: html => createEncounter(
        canvas.tokens.controlled.map(t => t.document),
        readEncounterFields(rootOf(html))
      )
    }
  },
  default: "place",
  render: html => {
    const root = rootOf(html);
    root.querySelector('input[name="npc-filter"]')?.addEventListener("input", ev => {
      const q = ev.target.value.toLowerCase();
      root.querySelectorAll(".npc-row").forEach(row => {
        row.style.display = row.dataset.name.includes(q) ? "flex" : "none";
      });
    });
  }
}, { width: 400 }).render(true);
