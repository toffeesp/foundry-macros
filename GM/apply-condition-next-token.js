// Foundry VTT macro (Script type) - apply a condition to the next token you click.
//
// Run the macro, pick a condition from the dropdown, then click any token.
// The condition is added with Actor#toggleStatusEffect(id, { active: true }) on
// v12+ (Token#toggleEffect on v11), so an already-present condition is not
// duplicated.
//
//   • Shift-click removes the condition instead of adding it
//   • Click empty canvas / press Esc / change scene / re-run the macro -> cancel
//   • Tokens without an actor, or whose actor you do not own, are refused
//   • Your token selection is restored after the click
//   • dnd5e Exhaustion is a level (system.attributes.exhaustion), not a toggle:
//     click sets the level picked in the dialog (or +1), Shift-click lowers it by 1
//   • Uses DialogV2 on v12+ and the classic Dialog on v11; re-running the macro
//     while the dialog is open closes it
(async () => {
  var KEY = "__nextTokenCondition";

  // Re-running the macro while it is open or armed cancels it.
  if (game[KEY] && game[KEY].cancel) { game[KEY].cancel(); return; }

  if (!canvas || !canvas.ready || !canvas.tokens) {
    return ui.notifications.warn("Open a scene first.");
  }

  if (!canvas.tokens.placeables.length) return ui.notifications.warn("This scene has no tokens.");

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };

  // dnd5e stores exhaustion as a level; other systems treat it like any status.
  var EXHAUSTION = "exhaustion";
  var isDnd5e = game.system && game.system.id === "dnd5e";
  var exhaustionCfg = isDnd5e && CONFIG.DND5E && CONFIG.DND5E.conditionTypes
    ? CONFIG.DND5E.conditionTypes.exhaustion : null;
  var maxExhaustion = (exhaustionCfg && exhaustionCfg.levels) || 6;

  var effects = (CONFIG.statusEffects || [])
    .filter(function (s) { return s && s.id && s.hud !== false; })
    .map(function (s) {
      return { id: s.id, name: game.i18n.localize(s.name || s.label || s.id) };
    });
  if (isDnd5e && !effects.some(function (e) { return e.id === EXHAUSTION; })) {
    effects.push({
      id: EXHAUSTION,
      name: game.i18n.localize((exhaustionCfg && (exhaustionCfg.name || exhaustionCfg.label)) || "Exhaustion")
    });
  }
  effects.sort(function (a, b) { return a.name.localeCompare(b.name); });

  if (!effects.length) return ui.notifications.warn("No status effects are configured.");

  var options = effects.map(function (e) {
    return '<option value="' + esc(e.id) + '">' + esc(e.name) + "</option>";
  }).join("");

  var content =
    '<div class="form-group"><label>Condition</label>' +
    '<div class="form-fields"><select name="condition">' + options + "</select></div></div>";

  if (isDnd5e) {
    var levels = '<option value="inc">+1 level</option>';
    for (var lv = 0; lv <= maxExhaustion; lv++) {
      levels += '<option value="' + lv + '">Set to ' + lv + "</option>";
    }
    content +=
      '<div class="form-group"><label>Exhaustion level</label>' +
      '<div class="form-fields"><select name="exhaustion">' + levels + "</select></div>" +
      '<p class="hint">Only used when Exhaustion is picked. Shift-click lowers it by 1.</p></div>';
  }

  // Claim the slot before the dialog opens, so a re-run while it is open
  // closes the dialog instead of arming a second, uncancellable picker.
  var pendingCancelled = false;
  var picker = null;
  var pending = {
    cancel: function () {
      pendingCancelled = true;
      release();
      if (picker) {
        try { picker.close(); } catch (err) { console.warn("Could not close the condition dialog:", err); }
      }
      ui.notifications.info("Condition picker cancelled.");
    }
  };
  game[KEY] = pending;

  function release() {
    if (game[KEY] === pending) delete game[KEY];
  }

  var result;
  try {
    picker = pickCondition(content);
    result = await picker.promise;
  } catch (err) {
    release();
    throw err;
  }
  if (pendingCancelled) return;
  if (!result || result === "cancel" || !result.condition) { release(); return; }

  var chosen = result.condition;
  var exhaustionMode = result.exhaustion || "inc";
  var effect = effects.find(function (e) { return e.id === chosen; });
  if (!effect) { release(); return ui.notifications.warn("Unknown condition: " + chosen); }

  // The scene may have changed while the dialog was open.
  if (!canvas || !canvas.ready || !canvas.tokens) {
    release();
    return ui.notifications.warn("Open a scene first.");
  }
  var tokens = canvas.tokens.placeables;
  if (!tokens.length) { release(); return ui.notifications.warn("This scene has no tokens."); }

  // Tokens only receive clicks while the Token layer is active.
  if (!canvas.tokens.active) canvas.tokens.activate();

  // ---------------------------------------------------------------------
  // Arm a one-shot "click a token" picker.
  // ---------------------------------------------------------------------
  var bound = [];
  var done = false;
  var view = canvas.app && canvas.app.view ? canvas.app.view : null;
  var oldCursor = view ? view.style.cursor : "";
  var prevControlled = canvas.tokens.controlled.slice();
  var TokenClass = CONFIG.Token && CONFIG.Token.objectClass;

  function cleanup() {
    for (var i = 0; i < bound.length; i++) {
      var l = bound[i];
      if (l[0].off) l[0].off(l[1], l[2]);
      else if (l[0].removeListener) l[0].removeListener(l[1], l[2]);
    }
    bound = [];
    window.removeEventListener("keydown", onKey, true);
    Hooks.off("canvasTearDown", onScene);
    Hooks.off("canvasReady", onScene);
    if (view) view.style.cursor = oldCursor;
    delete game[KEY];
  }

  function stop(message) {
    if (done) return false;
    done = true;
    cleanup();
    if (message) ui.notifications.info(message);
    return true;
  }

  function isTyping(event) {
    var el = event.target;
    return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ""));
  }

  function onKey(event) {
    if (event.key !== "Escape" || isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    stop("Condition picker cancelled.");
  }

  function onScene() { stop(null); }

  // Walk up from the clicked PIXI object to a Token placeable. Looks at the
  // live token list, so tokens created after arming are found too.
  function findToken(event) {
    var live = canvas.tokens ? canvas.tokens.placeables : [];
    var obj = event.target;
    while (obj) {
      if ((TokenClass && obj instanceof TokenClass) || live.indexOf(obj) !== -1) return obj;
      obj = obj.parent;
    }
    return null;
  }

  // Clicking a token also selects it; put the previous selection back after
  // Foundry's own pointerup handler has run.
  function restoreSelection() {
    function restore() {
      try {
        if (!canvas.tokens) return;
        var current = canvas.tokens.controlled;
        var same = current.length === prevControlled.length &&
          prevControlled.every(function (t) { return current.indexOf(t) !== -1; });
        if (same) return;
        canvas.tokens.releaseAll();
        prevControlled.forEach(function (t) {
          if (!t.destroyed && typeof t.control === "function") t.control({ releaseOthers: false });
        });
      } catch (err) {
        console.warn("Could not restore the token selection:", err);
      }
    }

    var timer = null;
    function onUp() {
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setTimeout(restore, 0);
    }
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    // Fallback in case the pointerup never reaches the window.
    timer = setTimeout(onUp, 1000);
  }

  async function onClick(event) {
    if (event.button > 0) return;

    var token = findToken(event);
    if (!token) { stop("Condition picker cancelled."); return; }
    if (!stop(null)) return;

    restoreSelection();

    if (!token.actor) {
      return ui.notifications.warn(token.name + " has no actor - no condition applied.");
    }
    if (!token.actor.isOwner) {
      return ui.notifications.warn("You do not own " + token.name + " - no condition applied.");
    }

    var remove = event.shiftKey === true;

    if (isDnd5e && effect.id === EXHAUSTION) {
      var current = foundry.utils.getProperty(token.actor, "system.attributes.exhaustion");
      if (typeof current !== "number") {
        return ui.notifications.warn(token.name + " does not track exhaustion - nothing changed.");
      }
      var next;
      if (remove) next = current - 1;
      else if (exhaustionMode === "inc") next = current + 1;
      else next = Number(exhaustionMode);
      next = Math.max(0, Math.min(maxExhaustion, next));
      if (next === current) {
        return ui.notifications.info(token.name + " is already at exhaustion " + current + ".");
      }
      try {
        await token.actor.update({ "system.attributes.exhaustion": next });
        ui.notifications.info(token.name + ": exhaustion " + current + " -> " + next + ".");
      } catch (err) {
        console.error(err);
        ui.notifications.error("Could not change exhaustion - see the console.");
      }
      return;
    }

    try {
      if (typeof token.actor.toggleStatusEffect === "function") {
        await token.actor.toggleStatusEffect(effect.id, { active: !remove });
      } else {
        // v11: no Actor#toggleStatusEffect, use the token's status toggle.
        var status = CONFIG.statusEffects.find(function (s) { return s && s.id === effect.id; });
        await token.toggleEffect(status, { active: !remove });
      }
      ui.notifications.info(
        (remove ? 'Removed "' : 'Applied "') + effect.name + '" ' +
        (remove ? "from " : "to ") + token.name + "."
      );
    } catch (err) {
      console.error(err);
      ui.notifications.error("Could not apply the condition - see the console.");
    }
  }

  for (var i = 0; i < tokens.length; i++) {
    tokens[i].on("pointerdown", onClick);
    bound.push([tokens[i], "pointerdown", onClick]);
  }
  if (canvas.stage) {
    canvas.stage.on("pointerdown", onClick);
    bound.push([canvas.stage, "pointerdown", onClick]);
  }

  window.addEventListener("keydown", onKey, true);
  Hooks.on("canvasTearDown", onScene);
  Hooks.on("canvasReady", onScene);
  if (view) view.style.cursor = "crosshair";

  game[KEY] = { cancel: function () { stop("Condition picker cancelled."); } };
  var shiftHint = isDnd5e && effect.id === EXHAUSTION ? "Shift-click to lower" : "Shift-click to remove";
  ui.notifications.info('"' + effect.name + '" armed - click a token (' + shiftHint + ", Esc to cancel).");

  // ---------------------------------------------------------------------
  // Dropdown dialog (DialogV2 on v12+, classic Dialog on v11).
  // Returns { promise, close }. The promise resolves to
  // { condition, exhaustion }, "cancel" for the Cancel button, or null if the
  // dialog is closed. close() lets a re-run of the macro dismiss the dialog.
  // ---------------------------------------------------------------------
  function pickCondition(html) {
    var api = foundry.applications && foundry.applications.api;
    var DV2 = api && api.DialogV2;
    var dialog = null;
    var promise;

    if (DV2) {
      promise = new Promise(function (resolve) {
        dialog = new DV2({
          window: { title: "Condition for next token" },
          content: html,
          buttons: [
            {
              action: "ok",
              label: "Arm",
              default: true,
              callback: (ev, button) => {
                var els = button.form.elements;
                return {
                  condition: els.condition.value,
                  exhaustion: els.exhaustion ? els.exhaustion.value : null
                };
              }
            },
            { action: "cancel", label: "Cancel" }
          ],
          submit: function (value) { resolve(value); }
        });
        // Fires after submit too; the promise is already settled by then.
        dialog.addEventListener("close", function () { resolve(null); }, { once: true });
        dialog.render({ force: true });
      });
    } else {
      promise = new Promise(function (resolve) {
        dialog = new Dialog({
          title: "Condition for next token",
          content: html,
          buttons: {
            ok: {
              label: "Arm",
              callback: function (root) {
                var sel = root.find('select[name="condition"]');
                var lvl = root.find('select[name="exhaustion"]');
                resolve(sel && sel.length ? {
                  condition: sel.val(),
                  exhaustion: lvl && lvl.length ? lvl.val() : null
                } : null);
              }
            },
            cancel: { label: "Cancel", callback: function () { resolve(null); } }
          },
          default: "ok",
          close: function () { resolve(null); }
        });
        dialog.render(true);
      });
    }

    return {
      promise: promise,
      close: function () {
        if (!dialog) return;
        Promise.resolve(dialog.close()).catch(function (err) {
          console.warn("Could not close the condition dialog:", err);
        });
      }
    };
  }
})();
