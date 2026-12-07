// Foundry VTT Script Macro: Scene Setup
// Set up the scene you are viewing, place player characters, then move the players to it.
// - "Apply Settings": save the scene settings below.
// - "Apply & Place PCs": save settings, then click the map to drop the checked PCs.
// - "Apply & Move Players": save settings, place any checked PCs, then activate the
//   scene so every player's view moves to it.
// GM only. Works with Foundry v10 - v13.

// ---- Options ----
const PC_TYPES = ["character"];  // Actor types listed as PCs (dnd5e: "character")
const CONFIRM_MOVE = true;       // Ask before moving players to the scene
// -----------------

if (!game.user.isGM) {
  return ui.notifications.warn("Only the GM can use this macro.");
}
const scene = canvas.scene;
if (!scene) {
  return ui.notifications.warn("View a scene first.");
}

const v12 = (game.release?.generation ?? 10) >= 12;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- Current settings ----------
const current = {
  navName: scene.navName ?? "",
  navigation: scene.navigation,
  ownership: scene.ownership?.default ?? CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE,
  tokenVision: scene.tokenVision,
  fogExploration: v12 ? scene.fog?.exploration : scene.fogExploration,
  globalLight: v12 ? scene.environment?.globalLight?.enabled : scene.globalLight,
  darkness: v12 ? scene.environment?.darknessLevel : scene.darkness
};

function buildUpdate(root) {
  const val = name => root.querySelector(`[name="${name}"]`);
  const s = {
    navName: val("navName").value.trim(),
    navigation: val("navigation").checked,
    ownership: Number(val("ownership").value),
    tokenVision: val("tokenVision").checked,
    fogExploration: val("fogExploration").checked,
    globalLight: val("globalLight").checked,
    darkness: Math.min(1, Math.max(0, Number(val("darkness").value) || 0))
  };

  const update = {
    navName: s.navName,
    navigation: s.navigation,
    "ownership.default": s.ownership,
    tokenVision: s.tokenVision
  };
  if (v12) {
    update["fog.exploration"] = s.fogExploration;
    update["environment.globalLight.enabled"] = s.globalLight;
    update["environment.darknessLevel"] = s.darkness;
  } else {
    update.fogExploration = s.fogExploration;
    update.globalLight = s.globalLight;
    update.darkness = s.darkness;
  }
  return update;
}

async function resetFog() {
  if (canvas.fog?.reset) return canvas.fog.reset();             // v11+
  if (canvas.sight?.resetFog) return canvas.sight.resetFog();   // v10
}

async function applySettings(root) {
  await scene.update(buildUpdate(root));
  if (root.querySelector('[name="resetFog"]').checked) await resetFog();
  ui.notifications.info(`Scene settings saved for "${scene.name}".`);
}

// ---------- Player characters ----------
const pcs = game.actors
  .filter(a => a.hasPlayerOwner && PC_TYPES.includes(a.type))
  .sort((a, b) => a.name.localeCompare(b.name));

const onScene = actor => scene.tokens.some(t => t.actorId === actor.id);

const ownersOf = actor => game.users
  .filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"))
  .map(u => u.name)
  .join(", ");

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

// Returns false when the GM cancels placement.
async function placePcs(actors) {
  if (!actors.length) return true;
  ui.notifications.info(`Click the map to place ${actors.length} PC token(s). Right-click to cancel.`);

  const click = await waitForCanvasClick();
  if (!click) {
    ui.notifications.info("PC placement cancelled.");
    return false;
  }

  const origin = snapTopLeft(click);
  const gs = canvas.grid.size;
  const cols = Math.ceil(Math.sqrt(actors.length));
  const tokenData = [];

  for (const [i, actor] of actors.entries()) {
    const proto = actor.prototypeToken;
    const step = Math.max(proto.width, proto.height, 1) * gs;
    const x = origin.x + (i % cols) * step;
    const y = origin.y + Math.floor(i / cols) * step;
    const doc = await actor.getTokenDocument({ x, y, hidden: false });
    tokenData.push(doc.toObject());
  }

  const created = await scene.createEmbeddedDocuments("Token", tokenData);
  ui.notifications.info(`Placed ${created.length} PC token(s).`);
  return true;
}

const checkedPcs = root => pcs.filter(a =>
  root.querySelector(`input[name="pc-${a.id}"]`)?.checked);

// ---------- Move players ----------
async function movePlayers() {
  if (CONFIRM_MOVE) {
    const ok = await Dialog.confirm({
      title: "Move Players",
      content: `<p>Activate <b>${esc(scene.name)}</b>? Every connected player's view moves to this scene.</p>`
    });
    if (!ok) return;
  }
  await scene.activate();
  ui.notifications.info(`"${scene.name}" is now the active scene.`);
}

// ---------- Dialog ----------
const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
const ownershipOptions = [
  [L.NONE, "None"], [L.LIMITED, "Limited"], [L.OBSERVER, "Observer"]
].map(([v, label]) =>
  `<option value="${v}" ${current.ownership === v ? "selected" : ""}>${label}</option>`).join("");

const pcRows = pcs.map(a => {
  const placed = onScene(a);
  const owners = ownersOf(a);
  return `
    <label style="display:flex;align-items:center;gap:6px;margin:2px 0;">
      <input type="checkbox" name="pc-${a.id}" ${placed ? "" : "checked"} style="flex:0 0 auto;">
      <img src="${esc(a.img)}" width="28" height="28" style="border:none;flex:0 0 28px;">
      <span style="flex:1;">${esc(a.name)}${owners ? ` <span style="opacity:0.7;">(${esc(owners)})</span>` : ""}</span>
      ${placed ? '<span style="flex:0 0 auto;opacity:0.7;">on map</span>' : ""}
    </label>`;
}).join("");

const checkbox = (name, label, checked) => `
  <div class="form-group">
    <label>${label}</label>
    <input type="checkbox" name="${name}" ${checked ? "checked" : ""}>
  </div>`;

const content = `
  <form>
    <h3 style="margin:4px 0;">${esc(scene.name)}${scene.active ? " (active)" : ""}</h3>
    <div class="form-group">
      <label>Navigation name</label>
      <input type="text" name="navName" value="${esc(current.navName)}" placeholder="${esc(scene.name)}">
    </div>
    ${checkbox("navigation", "Show in navigation bar", current.navigation)}
    <div class="form-group">
      <label>Player permission</label>
      <select name="ownership">${ownershipOptions}</select>
    </div>
    <hr>
    ${checkbox("tokenVision", "Token vision", current.tokenVision)}
    ${checkbox("fogExploration", "Fog exploration", current.fogExploration)}
    ${checkbox("resetFog", "Reset fog of war", false)}
    ${checkbox("globalLight", "Global illumination", current.globalLight)}
    <div class="form-group">
      <label>Darkness <span class="darkness-value">${Number(current.darkness ?? 0).toFixed(2)}</span></label>
      <input type="range" name="darkness" min="0" max="1" step="0.05" value="${current.darkness ?? 0}">
    </div>
    <hr>
    <p style="margin:4px 0;"><b>Player characters</b> (checked PCs are placed)</p>
    <div style="max-height:220px;overflow-y:auto;margin:4px 0;">
      ${pcRows || "<p>No player-owned characters found.</p>"}
    </div>
  </form>`;

const rootOf = html => (html instanceof HTMLElement ? html : html[0]);

new Dialog({
  title: "Scene Setup",
  content,
  buttons: {
    apply: {
      icon: '<i class="fas fa-save"></i>',
      label: "Apply Settings",
      callback: html => applySettings(rootOf(html))
    },
    place: {
      icon: '<i class="fas fa-users"></i>',
      label: "Apply & Place PCs",
      callback: async html => {
        const root = rootOf(html);
        const actors = checkedPcs(root);
        await applySettings(root);
        if (!actors.length) return ui.notifications.warn("Check at least one PC to place.");
        await placePcs(actors);
      }
    },
    move: {
      icon: '<i class="fas fa-map-marked-alt"></i>',
      label: "Apply & Move Players",
      callback: async html => {
        const root = rootOf(html);
        const actors = checkedPcs(root);
        await applySettings(root);
        if (!(await placePcs(actors))) return;
        await movePlayers();
      }
    }
  },
  default: "apply",
  render: html => {
    const root = rootOf(html);
    const range = root.querySelector('input[name="darkness"]');
    const label = root.querySelector(".darkness-value");
    range.addEventListener("input", () => { label.textContent = Number(range.value).toFixed(2); });
  }
}, { width: 420 }).render(true);
