// Foundry VTT macro (Script type) - opportunity attack watcher for D&D 5e.
//
// Run the macro to toggle the watcher on/off (GM only). While it is on, whenever a
// player-owned token moves out of an enemy's reach, a chat card is whispered to the
// GMs listing the enemies that can make an opportunity attack, each with a
// "Roll attack" button.
//
//   • Reach is the best of 5 ft, a melee weapon's Reach property (10 ft) and the
//     weapon's own reach value (dnd5e 4+ system.range.reach). Creature size does
//     not add reach; size is accounted for by measuring between occupied squares
//   • Reach is converted to the scene's grid units: metre scenes (m, meter, metre)
//     use 1.5 m per 5 ft; any other unit is treated as feet (noted in the console)
//   • Only hostile, non-hidden, non-incapacitated enemies that carry a melee
//     weapon are considered (unarmed-only creatures are not flagged). Enemies
//     whose reaction is already marked as used (a "reaction" status, as set by
//     Midi-QOL and similar modules) are skipped, as are movers that are
//     disengaging (a "disengaged" status or an effect named "Disengage")
//   • Foundry v13+: the whole movement path is checked square by square, so
//     leaving reach part-way along a path triggers even if the token ends back
//     inside it. Teleport segments (movement actions flagged as teleport, e.g.
//     Blink / Displace) and undo moves never trigger
//   • Foundry v11/v12: start -> end position only, so a path that leaves and
//     re-enters reach does not trigger; updates flagged as teleport are ignored
//   • Distances are measured between the closest occupied grid spaces using the
//     scene's grid and diagonal rules (edge to edge on gridless scenes); a
//     difference in elevation counts as distance too
//   • Movement is seen on the GM's client (moveToken on v13+, updateToken plus a
//     position cache before), so player moves are caught. The GM must be viewing
//     the scene the token moves on
//   • Only the active GM posts cards, so several GMs do not double-post
//   • Re-running the macro after editing it uses the new code immediately
(async () => {
  var KEY = "__oaWatcher";
  var CACHE_KEY = "__oaPosCache";
  var HOOK_GUARD = "__oaHooksV2";
  var MOVE_HOOK_GUARD = "__oaMoveHookV1";
  var CLICK_GUARD = "__oaClickV2";
  var ONLY_PLAYER_TOKENS = true;
  var EPSILON = 1e-6;

  if (!game.system || game.system.id !== "dnd5e") {
    return ui.notifications.warn("This macro is written for the D&D 5e system.");
  }
  if (!game.user.isGM) {
    return ui.notifications.warn("Only a GM can watch for opportunity attacks.");
  }

  // Foundry v13 added TokenDocument movement data and the moveToken hook.
  var HAS_MOVE_API = !!(game.release && game.release.generation >= 13);

  // Older versions of this macro registered hooks that closed over their own
  // state object; switching that object off retires them for good.
  var prev = game[KEY];
  var wasEnabled = !!(prev && prev.enabled);
  var W = prev && prev.version === 2 ? prev : { version: 2, enabled: false };
  if (prev && prev !== W) {
    prev.enabled = false;
    prev.hooked = true;
  }
  game[KEY] = W;

  // Handlers are looked up on game[KEY] at call time, so re-running the macro
  // after an edit swaps in the new code without stacking hooks.
  W.onUpdate = onUpdateToken;
  W.onMove = onMoveToken;
  W.onCreate = onCreateToken;
  W.onDelete = onDeleteToken;
  W.onCanvasReady = seedCache;
  W.onClick = onChatClick;

  if (!game[HOOK_GUARD]) {
    game[HOOK_GUARD] = true;
    Hooks.on("updateToken", function () {
      var h = game[KEY] && game[KEY].onUpdate;
      if (h) h.apply(null, arguments);
    });
    Hooks.on("createToken", function () {
      var h = game[KEY] && game[KEY].onCreate;
      if (h) h.apply(null, arguments);
    });
    Hooks.on("deleteToken", function () {
      var h = game[KEY] && game[KEY].onDelete;
      if (h) h.apply(null, arguments);
    });
    Hooks.on("canvasReady", function () {
      var h = game[KEY] && game[KEY].onCanvasReady;
      if (h) h();
    });
  }

  if (HAS_MOVE_API && !game[MOVE_HOOK_GUARD]) {
    game[MOVE_HOOK_GUARD] = true;
    Hooks.on("moveToken", function () {
      var h = game[KEY] && game[KEY].onMove;
      if (h) h.apply(null, arguments);
    });
  }

  if (!game[CLICK_GUARD]) {
    game[CLICK_GUARD] = true;
    document.addEventListener("click", function (event) {
      var h = game[KEY] && game[KEY].onClick;
      if (h) h(event);
    });
  }

  seedCache();

  // Toggle off.
  if (wasEnabled) {
    W.enabled = false;
    ui.notifications.info("Opportunity-attack watcher disabled.");
    return;
  }

  W.enabled = true;
  ui.notifications.info(
    "Opportunity-attack watcher enabled - moving a player token out of an enemy's reach posts an attack prompt."
  );
  if (!isPrimaryGM()) {
    ui.notifications.warn(
      "You are not the active GM, so this watcher will stay silent. The active GM has to run it."
    );
  }

  // =====================================================================
  // Position cache (v11/v12: updateToken only sees the new position)
  // =====================================================================
  function snapshot(doc) {
    return {
      x: doc.x,
      y: doc.y,
      width: doc.width || 1,
      height: doc.height || 1,
      elevation: Number(doc.elevation) || 0,
      shape: doc.shape
    };
  }

  function seedCache() {
    var cache = { sceneId: null, tokens: {} };
    if (canvas && canvas.ready && canvas.scene) {
      cache.sceneId = canvas.scene.id;
      var placeables = canvas.tokens.placeables;
      for (var i = 0; i < placeables.length; i++) {
        var doc = placeables[i].document;
        if (doc) cache.tokens[doc.id] = snapshot(doc);
      }
    }
    game[CACHE_KEY] = cache;
  }

  function posCache() {
    var cache = game[CACHE_KEY];
    if (!cache || !canvas.scene || cache.sceneId !== canvas.scene.id) {
      seedCache();
      cache = game[CACHE_KEY];
    }
    return cache;
  }

  function onCreateToken(doc) {
    if (!canvas.scene || doc.parent !== canvas.scene) return;
    posCache().tokens[doc.id] = snapshot(doc);
  }

  function onDeleteToken(doc) {
    var cache = game[CACHE_KEY];
    if (cache && cache.tokens) delete cache.tokens[doc.id];
  }

  // =====================================================================
  // Movement detection
  // =====================================================================

  // Foundry v11/v12: compare the cached position with the new one.
  function onUpdateToken(doc, change, options, userId) {
    if (!canvas || !canvas.ready || !canvas.scene || doc.parent !== canvas.scene) return;

    // Always keep the cache current, even while the watcher is off.
    var cache = posCache();
    var before = cache.tokens[doc.id];
    var now = snapshot(doc);
    cache.tokens[doc.id] = now;

    // v13+ is handled by onMoveToken. Reading options.teleport there would also
    // trigger its deprecation shim.
    if (HAS_MOVE_API) return;

    if (!W.enabled) return;
    if (!isPrimaryGM()) return;
    if (!change || (change.x === undefined && change.y === undefined)) return;
    if (options && options.teleport) return;
    if (!before) return;
    if (before.x === now.x && before.y === now.y) return;

    checkMovement(doc, [before, now]);
  }

  // Foundry v13+: moveToken fires on every client with the movement's origin
  // and the waypoints passed in this update.
  function onMoveToken(doc, movement, operation, user) {
    if (!W.enabled) return;
    if (!isPrimaryGM()) return;
    if (!canvas || !canvas.ready || !canvas.scene || doc.parent !== canvas.scene) return;
    if (!movement || !movement.origin) return;
    if (movement.method === "undo") return;

    var passed = (movement.passed && movement.passed.waypoints) || [];
    if (!passed.length) return;

    var origin = movement.origin;
    var waypoints = [{
      x: origin.x,
      y: origin.y,
      elevation: origin.elevation,
      width: origin.width,
      height: origin.height,
      shape: origin.shape,
      action: passed[0].action
    }].concat(Array.from(passed));

    // Fill in every grid step between waypoints so a path that brushes past an
    // enemy is checked square by square.
    var path = waypoints;
    if (typeof doc.getCompleteMovementPath === "function") {
      try {
        var complete = doc.getCompleteMovementPath(waypoints);
        if (complete && complete.length) path = complete;
      } catch (err) {
        console.warn("Opportunity attacks: could not expand the movement path:", err);
      }
    }

    var positions = [];
    for (var i = 0; i < path.length; i++) {
      var p = path[i];
      positions.push({
        x: p.x,
        y: p.y,
        width: p.width || doc.width || 1,
        height: p.height || doc.height || 1,
        elevation: Number(p.elevation) || 0,
        shape: p.shape !== undefined ? p.shape : doc.shape,
        // The action is the one used to reach this waypoint from the previous one.
        teleport: i > 0 && isTeleportAction(p.action)
      });
    }
    checkMovement(doc, positions);
  }

  function isTeleportAction(action) {
    var actions = CONFIG.Token && CONFIG.Token.movement && CONFIG.Token.movement.actions;
    var cfg = actions && action ? actions[action] : null;
    return !!(cfg && cfg.teleport);
  }

  // positions: the mover's footprint along its path, oldest first.
  function checkMovement(doc, positions) {
    if (positions.length < 2) return;

    var mover = doc.object;
    if (!mover) return;
    if (doc.hidden) return;
    if (ONLY_PLAYER_TOKENS && !(doc.actor && doc.actor.hasPlayerOwner)) return;
    if (isDisengaged(doc.actor)) return;

    var found = [];

    var placeables = canvas.tokens.placeables;
    for (var i = 0; i < placeables.length; i++) {
      var attacker = placeables[i];
      var adoc = attacker.document;
      if (!adoc || adoc === doc) continue;
      if (adoc.hidden) continue;
      if (!isHostilePair(adoc, doc)) continue;
      if (!attacker.actor) continue;
      if (isIncapacitated(attacker.actor)) continue;
      if (reactionUsed(attacker.actor)) continue;

      var reachFt = threatReach(attacker);
      if (!reachFt) continue;
      var reach = feetToSceneUnits(reachFt);
      var other = snapshot(adoc);

      var wasIn = spaceDistance(doc, positions[0], adoc, other) <= reach + EPSILON;
      for (var k = 1; k < positions.length; k++) {
        var isIn = spaceDistance(doc, positions[k], adoc, other) <= reach + EPSILON;
        if (wasIn && !isIn && !positions[k].teleport) {
          found.push({ attacker: attacker, reachFt: reachFt, reach: reach });
          break;
        }
        wasIn = isIn;
      }
    }

    if (found.length) postOpportunities(mover, found);
  }

  function isPrimaryGM() {
    if (!game.user.isGM) return false;
    if (game.users && "activeGM" in game.users) {
      var active = game.users.activeGM;
      return !!active && active.id === game.user.id;
    }
    var all = game.users.contents || Array.from(game.users);
    var gms = all.filter(function (u) { return u.isGM && u.active; });
    gms.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    return gms.length > 0 && gms[0].id === game.user.id;
  }

  // Only creatures on opposite sides of a fight attack each other. One of the
  // two must actually be hostile (disposition -1), so neutral vs friendly and
  // neutral vs neutral never trigger.
  function isHostilePair(a, b) {
    if (a.disposition === b.disposition) return false;
    return a.disposition === -1 || b.disposition === -1;
  }

  // =====================================================================
  // Units
  // =====================================================================
  function sceneUnits() {
    var scene = canvas.scene;
    if (!scene) return "";
    var u = scene.grid && typeof scene.grid === "object" ? scene.grid.units : undefined;   // v12+
    if (u === undefined) u = scene.gridUnits;                                               // v11
    return String(u || "").trim().toLowerCase().replace(/\.$/, "");
  }

  var FEET_UNITS = ["ft", "feet", "foot", "'"];
  var METRE_UNITS = ["m", "meter", "meters", "metre", "metres"];

  // dnd5e reach is in feet; scenes measured in metres use 1.5 m per 5 ft.
  function feetToSceneUnits(feet) {
    var u = sceneUnits();
    if (METRE_UNITS.indexOf(u) !== -1) return feet * 0.3;
    if (FEET_UNITS.indexOf(u) === -1 && W.unitNote !== u) {
      W.unitNote = u;
      console.info('Opportunity attacks: scene grid units "' + u + '" are not recognised; treating them as feet.');
    }
    return feet;
  }

  function formatReach(f) {
    var text = f.reachFt + " ft";
    if (Math.abs(f.reach - f.reachFt) > EPSILON) {
      text += " / " + (Math.round(f.reach * 10) / 10) + " " + (sceneUnits() || "m");
    }
    return text;
  }

  // =====================================================================
  // Distance
  // =====================================================================

  // Foundry v12+ uses grid.measurePath() (honours the scene's diagonal rule);
  // v11 needs measureDistance() with gridSpaces, or diagonals come out as 7.07 ft.
  function measure(a, b) {
    var grid = canvas.grid;
    if (grid && typeof grid.measurePath === "function") {
      var r = grid.measurePath([a, b]);
      return Number(r && r.distance) || 0;
    }
    if (grid && typeof grid.measureDistance === "function") {
      return Number(grid.measureDistance(a, b, { gridSpaces: true })) || 0;
    }
    var dim = canvas.dimensions;
    return (Math.hypot(b.x - a.x, b.y - a.y) / dim.size) * dim.distance;
  }

  function gridType() {
    var t = canvas.grid && canvas.grid.type;
    if (typeof t === "number") return t;
    return canvas.scene && canvas.scene.grid && typeof canvas.scene.grid.type === "number"
      ? canvas.scene.grid.type : 1;
  }

  // Closest pair of indices between two ranges of cells on one axis.
  function closestOnAxis(a0, a1, b0, b1) {
    if (a1 < b0) return [a1, b0];
    if (b1 < a0) return [a0, b1];
    var m = Math.max(a0, b0);
    return [m, m];
  }

  // v13+: exact occupied grid spaces (any grid type, token shapes included).
  function occupiedOffsets(doc, pos) {
    if (!doc || typeof doc.getOccupiedGridSpaceOffsets !== "function") return null;
    if (!canvas.grid || typeof canvas.grid.getCenterPoint !== "function") return null;
    try {
      var data = { x: pos.x, y: pos.y, width: pos.width, height: pos.height };
      if (pos.shape !== undefined) data.shape = pos.shape;
      var offsets = doc.getOccupiedGridSpaceOffsets(data);
      return offsets && offsets.length ? offsets : null;
    } catch (err) {
      return null;
    }
  }

  // Distance in scene units between the closest grid spaces two tokens occupy,
  // with the elevation difference counted as well (5e grid style: the larger of
  // the two).
  function spaceDistance(aDoc, a, bDoc, b) {
    var dim = canvas.dimensions;
    var gs = dim.size;
    var unit = dim.distance;
    var type = gridType();
    var flat;

    var offA = type !== 0 ? occupiedOffsets(aDoc, a) : null;
    var offB = offA ? occupiedOffsets(bDoc, b) : null;

    if (offA && offB) {
      flat = Infinity;
      for (var i = 0; i < offA.length; i++) {
        var pa = canvas.grid.getCenterPoint(offA[i]);
        for (var j = 0; j < offB.length; j++) {
          var d = measure(pa, canvas.grid.getCenterPoint(offB[j]));
          if (d < flat) flat = d;
        }
      }
    } else if (type === 0) {
      // Gridless: edge-to-edge distance between the two token rectangles.
      var ax1 = a.x + a.width * gs, ay1 = a.y + a.height * gs;
      var bx1 = b.x + b.width * gs, by1 = b.y + b.height * gs;
      var dx = Math.max(0, b.x - ax1, a.x - bx1);
      var dy = Math.max(0, b.y - ay1, a.y - by1);
      // Touching tokens count as adjacent (one grid unit apart), as on a grid.
      flat = (Math.hypot(dx, dy) / gs) * unit + unit;
    } else if (type === 1) {
      var ac0 = Math.round(a.x / gs), ar0 = Math.round(a.y / gs);
      var bc0 = Math.round(b.x / gs), br0 = Math.round(b.y / gs);
      var ac1 = ac0 + Math.max(1, Math.ceil(a.width)) - 1;
      var ar1 = ar0 + Math.max(1, Math.ceil(a.height)) - 1;
      var bc1 = bc0 + Math.max(1, Math.ceil(b.width)) - 1;
      var br1 = br0 + Math.max(1, Math.ceil(b.height)) - 1;
      var cols = closestOnAxis(ac0, ac1, bc0, bc1);
      var rows = closestOnAxis(ar0, ar1, br0, br1);
      var half = gs / 2;
      flat = measure(
        { x: cols[0] * gs + half, y: rows[0] * gs + half },
        { x: cols[1] * gs + half, y: rows[1] * gs + half }
      );
    } else {
      // Hex grids before v13: centre to centre, minus the extra radius of large tokens.
      var ca = { x: a.x + (a.width * gs) / 2, y: a.y + (a.height * gs) / 2 };
      var cb = { x: b.x + (b.width * gs) / 2, y: b.y + (b.height * gs) / 2 };
      var sa = (Math.max(a.width, a.height) - 1) * unit / 2;
      var sb = (Math.max(b.width, b.height) - 1) * unit / 2;
      flat = Math.max(0, measure(ca, cb) - sa - sb);
    }

    var rise = Math.abs((a.elevation || 0) - (b.elevation || 0));
    return Math.max(flat, rise);
  }

  // =====================================================================
  // Who can attack
  // =====================================================================

  function hasWeaponProperty(sys, key) {
    var props = sys && sys.properties;
    if (!props) return false;
    if (typeof props.has === "function") return props.has(key);     // dnd5e 3.0+
    if (Array.isArray(props)) return props.indexOf(key) !== -1;
    return props[key] === true;                                      // dnd5e 2.x
  }

  // Reach in feet for a token that can actually make a melee attack, or 0 if it
  // has no melee weapon at all (so the card never offers a dead-end button).
  function threatReach(token) {
    var actor = token.actor;
    if (!actor || !actor.items) return 0;

    var reach = 5;
    var hasMelee = false;
    var items = actor.items.contents || Array.from(actor.items);
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!isMeleeWeapon(item)) continue;
      hasMelee = true;

      var sys = item.system || {};
      if (hasWeaponProperty(sys, "rch")) reach = Math.max(reach, 10);
      var r = sys.range && sys.range.reach;                         // dnd5e 4+
      if (typeof r === "number" && r > reach) reach = r;
    }
    return hasMelee ? reach : 0;
  }

  function statusSet(actor) {
    return (actor && actor.statuses) || null;
  }

  function isIncapacitated(actor) {
    var statuses = statusSet(actor);
    if (!statuses) return false;
    var bad = ["dead", "incapacitated", "stunned", "unconscious", "paralyzed", "petrified"];
    for (var i = 0; i < bad.length; i++) if (statuses.has(bad[i])) return true;
    return false;
  }

  // dnd5e itself does not track reactions; this honours the "reaction" status
  // that Midi-QOL and similar modules apply once a reaction is spent.
  function reactionUsed(actor) {
    var statuses = statusSet(actor);
    return !!(statuses && (statuses.has("reaction") || statuses.has("reactionUsed")));
  }

  function isDisengaged(actor) {
    if (!actor) return false;
    var statuses = statusSet(actor);
    if (statuses && (statuses.has("disengaged") || statuses.has("disengage"))) return true;
    var effects = actor.appliedEffects || (actor.effects && (actor.effects.contents || Array.from(actor.effects))) || [];
    for (var i = 0; i < effects.length; i++) {
      var e = effects[i];
      if (!e || e.disabled) continue;
      if (/disengag/i.test(e.name || e.label || "")) return true;
    }
    return false;
  }

  // =====================================================================
  // Chat card
  // =====================================================================
  function postOpportunities(mover, found) {
    var sceneId = canvas.scene ? canvas.scene.id : "";
    var rows = "";
    for (var i = 0; i < found.length; i++) {
      var f = found[i];
      rows +=
        "<li><strong>" + esc(f.attacker.name) + "</strong> (reach " + esc(formatReach(f)) + ") " +
        '<button type="button" data-oa-attack data-oa-scene="' + esc(sceneId) +
        '" data-oa-attacker="' + esc(f.attacker.id) +
        '" data-oa-target="' + esc(mover.id) + '">Roll attack</button></li>';
    }

    var content =
      '<div class="oa-card"><h3>⚔ Opportunity Attack</h3>' +
      "<p><strong>" + esc(mover.name) + "</strong> left the reach of:</p>" +
      "<ul>" + rows + "</ul></div>";

    var gmIds = (game.users.contents || Array.from(game.users))
      .filter(function (u) { return u.isGM; })
      .map(function (u) { return u.id; });

    Promise.resolve()
      .then(function () {
        return ChatMessage.create({
          content: content,
          speaker: { alias: "Opportunity Attack" },
          whisper: gmIds
        });
      })
      .catch(function (err) {
        console.error("Opportunity attack card failed:", err);
      });
  }

  function esc(v) {
    var s = String(v === undefined || v === null ? "" : v);
    var f = foundry.utils && foundry.utils.escapeHTML;
    if (typeof f === "function") return f(s);
    return s.replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // =====================================================================
  // Chat button -> roll the attack (one delegated document listener)
  // =====================================================================
  function onChatClick(event) {
    var target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    var btn = target.closest("button[data-oa-attack]");
    if (!btn) return;
    // Bound directly by an older version of this macro still loaded on this page.
    if (btn.dataset.oaBound === "1") return;
    event.preventDefault();
    rollOpportunityAttack(btn.dataset.oaAttacker, btn.dataset.oaTarget, btn.dataset.oaScene)
      .catch(function (err) {
        console.error(err);
        ui.notifications.error("Could not roll the opportunity attack - see the console.");
      });
  }

  // dnd5e 4.x: Item5e#use(config, dialog, message) warns unless config.legacy is
  // false. 5.x dropped the legacy path; 2.x/3.x take (config, options).
  function useConfig() {
    var v = game.system.version;
    var isNewer = foundry.utils && foundry.utils.isNewerVersion;
    var v4 = typeof isNewer === "function" ? isNewer(v, "3.99") : parseInt(v, 10) >= 4;
    var v5 = typeof isNewer === "function" ? isNewer(v, "4.99") : parseInt(v, 10) >= 5;
    return v4 && !v5 ? { legacy: false } : {};
  }

  function targetToken(target) {
    var layer = canvas.tokens;
    // v13+: TokenLayer#setTargets(ids, { mode: "replace" }).
    if (layer && typeof layer.setTargets === "function") {
      layer.setTargets([target.id], { mode: "replace" });
      return;
    }
    if (typeof target.setTarget === "function") {
      target.setTarget(true, { releaseOthers: true });
    }
  }

  async function rollOpportunityAttack(attackerId, targetId, sceneId) {
    if (!canvas || !canvas.ready || (sceneId && canvas.scene && canvas.scene.id !== sceneId)) {
      return ui.notifications.warn("Switch to the scene this opportunity attack happened on first.");
    }

    var attacker = canvas.tokens.get(attackerId);
    if (!attacker || !attacker.actor) {
      return ui.notifications.warn("The attacking token is no longer on the scene.");
    }

    var target = canvas.tokens.get(targetId);
    if (!target) {
      return ui.notifications.warn("The moving token is no longer on the scene.");
    }

    var weapons = meleeWeapons(attacker.actor);
    if (!weapons.length) {
      return ui.notifications.warn(attacker.name + " has no melee weapon to attack with.");
    }

    var weapon = null;
    if (weapons.length === 1) {
      weapon = weapons[0];
    } else {
      var chosen = await pickWeapon(weapons);
      if (!chosen) return;
      for (var i = 0; i < weapons.length; i++) {
        if (weapons[i].id === chosen) {
          weapon = weapons[i];
          break;
        }
      }
      if (!weapon) return;
    }

    // Target the mover so the attack card links to the right token.
    try {
      targetToken(target);
    } catch (err) {
      console.warn("Could not target the moving token:", err);
    }

    // Combat master marks slots from usage cards. A weapon's activation is an
    // action, but an opportunity attack spends the reaction, so stamp this
    // weapon's usage card with flags.world.cmSlot before it is created.
    var stampId = Hooks.on("preCreateChatMessage", function (doc) {
      var f = (doc.flags && doc.flags.dnd5e) || {};
      var itemUuid = (f.item && f.item.uuid) || (f.use && f.use.itemUuid);
      if (itemUuid !== weapon.uuid) return;
      if (f.roll || (f.messageType && f.messageType !== "usage")) return;
      doc.updateSource({ "flags.world.cmSlot": "reaction" });
    });

    try {
      await weapon.use(useConfig());
    } catch (err) {
      console.error(err);
      ui.notifications.error("Could not roll the opportunity attack - see the console.");
    } finally {
      Hooks.off("preCreateChatMessage", stampId);
    }
  }

  function isMeleeWeapon(item) {
    if (!item || item.type !== "weapon") return false;
    var sys = item.system || {};

    // dnd5e v4+: the attack type lives on the item's activities. If the weapon
    // has attack activities, they decide.
    var acts = sys.activities;
    if (acts) {
      var list = acts.contents || Array.from(acts);
      var sawAttack = false;
      for (var i = 0; i < list.length; i++) {
        var act = list[i];
        if (!act || act.type !== "attack") continue;
        sawAttack = true;
        var kind = act.attack && act.attack.type && act.attack.type.value;
        if (kind === "melee") return true;
      }
      if (sawAttack) return false;
    }

    // dnd5e v3 and earlier: the action type is decisive when set, so ranged
    // natural attacks (e.g. a spit) are not treated as melee.
    if (typeof sys.actionType === "string" && sys.actionType) return sys.actionType === "mwak";
    var t = sys.type && sys.type.value;
    return t === "simpleM" || t === "martialM" || t === "natural" || t === "improv";
  }

  function meleeWeapons(actor) {
    if (!actor || !actor.items) return [];
    return actor.items.filter(isMeleeWeapon);
  }

  function pickWeapon(weapons) {
    var options = weapons.map(function (w) {
      return '<option value="' + esc(w.id) + '">' + esc(w.name) + "</option>";
    }).join("");

    var content =
      '<div class="form-group"><label>Weapon</label>' +
      '<div class="form-fields"><select name="weapon">' + options + "</select></div></div>";

    return pickFromDialog("Opportunity attack", "Roll", content, "weapon");
  }

  // =====================================================================
  // Dialog helper (DialogV2 on v12+, classic Dialog on v11)
  // =====================================================================
  function pickFromDialog(title, okLabel, content, field) {
    var api = foundry.applications && foundry.applications.api;
    var DV2 = api && api.DialogV2;

    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: title },
        content: content,
        buttons: [
          {
            action: "ok",
            label: okLabel,
            default: true,
            callback: function (event, button, dialog) {
              // v12 passes the dialog's element, v13+ the DialogV2 instance.
              var root = (button && button.form) || (dialog && dialog.element) || dialog;
              var sel = root && root.querySelector ? root.querySelector('select[name="' + field + '"]') : null;
              return sel ? sel.value : null;
            }
          },
          { action: "cancel", label: "Cancel", callback: function () { return null; } }
        ],
        rejectClose: false
      });
    }

    return new Promise(function (resolve) {
      new Dialog({
        title: title,
        content: content,
        buttons: {
          ok: {
            label: okLabel,
            callback: function (root) {
              var sel = root.find('select[name="' + field + '"]');
              resolve(sel && sel.length ? sel.val() : null);
            }
          },
          cancel: { label: "Cancel", callback: function () { resolve(null); } }
        },
        default: "ok",
        close: function () { resolve(null); }
      }).render(true);
    });
  }
})();
