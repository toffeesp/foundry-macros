// Foundry VTT macro (Script type) - roll a saving throw for the selected tokens.
//
// D&D 5e (dnd5e). Select one or more tokens first, then run the macro, pick
// the ability from the dropdown, and the save is rolled for each actor.
//
//   • Uses actor.rollSavingThrow({ ability }) on dnd5e 4.1+ and falls back to
//     actor.rollAbilitySave() on v2/v3/4.0
//   • Offers a Concentration save when the system supports it
//   • Each token is rolled for once; linked actors shared by several tokens are
//     rolled only once (unlinked copies of the same creature each roll)
//   • The roll dialog / fast-forward behaviour follows the client's settings,
//     unless CFG.fastForward is true (then every roll skips its dialog)
//   • Rolls cancelled in their dialog are reported as skipped, not as rolled
(async () => {
  var CFG = {
    fastForward: false   // true = skip each actor's roll configuration dialog
  };

  if (!canvas || !canvas.ready) return ui.notifications.warn("Open a scene first.");
  if (!game.system || game.system.id !== "dnd5e") {
    return ui.notifications.warn("This macro is written for the D&D 5e system.");
  }

  function esc(v) {
    var s = String(v === undefined || v === null ? "" : v);
    var f = foundry.utils && foundry.utils.escapeHTML;
    if (typeof f === "function") return f(s);
    return s.replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var CONCENTRATION = "__concentration";

  var tokens = canvas.tokens.controlled.slice();
  // Want targeted tokens to work as a fallback too? Uncomment the next line.
  // if (!tokens.length) tokens = Array.from(game.user.targets);
  if (!tokens.length) {
    return ui.notifications.warn("Select at least one token first.");
  }

  // Deduplicate by uuid: an unlinked token's actor shares its id with the world
  // actor, so ids would collapse several goblins into one roll.
  var actors = [];
  var seen = {};
  for (var i = 0; i < tokens.length; i++) {
    var actor = tokens[i].actor;
    if (!actor) continue;
    var uid = actor.uuid || actor.id;
    if (seen[uid]) continue;
    seen[uid] = true;
    actors.push(actor);
  }
  if (!actors.length) return ui.notifications.warn("The selected tokens have no actors.");

  // Build the dropdown from the system's ability config.
  var abilities = (CONFIG.DND5E && CONFIG.DND5E.abilities) || {};
  var keys = Object.keys(abilities);
  var options = [];

  for (var j = 0; j < keys.length; j++) {
    var key = keys[j];
    var entry = abilities[key];
    if (!entry) continue;
    var label = typeof entry === "string" ? entry : entry.label || entry.abbreviation || key;
    var abbr = typeof entry === "string" ? key.toUpperCase() : entry.abbreviation || key.toUpperCase();
    options.push({
      key: key,
      label: game.i18n.localize(label) + " (" + game.i18n.localize(abbr) + ")"
    });
  }

  if (!options.length) {
    options = ["str", "dex", "con", "int", "wis", "cha"].map(function (k) {
      return { key: k, label: k.toUpperCase() };
    });
  }

  var canConcentrate = actors.some(function (a) { return typeof a.rollConcentration === "function"; });
  if (canConcentrate) options.push({ key: CONCENTRATION, label: "Concentration" });

  var html =
    '<div class="form-group"><label>Saving throw</label>' +
    '<div class="form-fields"><select name="save">' +
    options.map(function (o) {
      return '<option value="' + esc(o.key) + '">' + esc(o.label) + "</option>";
    }).join("") +
    "</select></div></div>";

  var chosen = await pickSave(html);
  if (!chosen) return;

  var rolled = 0;
  var skipped = 0;
  var failed = 0;
  var ff = !!CFG.fastForward;

  for (var k = 0; k < actors.length; k++) {
    var who = actors[k];
    var result;
    try {
      // dnd5e 4.1+ takes (config, dialog, message); 2.x-4.0 take (ability,
      // options) / (options). Leave `configure` unset unless fast-forwarding,
      // so the client's own modifier keys / settings still apply.
      var v4 = typeof who.rollSavingThrow === "function";
      var dialogCfg = ff ? { configure: false } : {};
      if (chosen === CONCENTRATION) {
        if (typeof who.rollConcentration !== "function") {
          failed += 1;
          continue;
        }
        // 4.1-4.x treat a concentration config without `legacy: false` as the
        // old options object (and warn); 5.x dropped that path.
        result = v4
          ? await who.rollConcentration(isDnd5eV5() ? {} : { legacy: false }, dialogCfg)
          : await who.rollConcentration(ff ? { fastForward: true } : {});
      } else if (v4) {
        result = await who.rollSavingThrow({ ability: chosen }, dialogCfg);
      } else if (typeof who.rollAbilitySave === "function") {
        result = await who.rollAbilitySave(chosen, ff ? { fastForward: true } : {});
      } else {
        failed += 1;
        continue;
      }
    } catch (err) {
      console.error(err);
      failed += 1;
      continue;
    }

    // A cancelled roll dialog resolves to null (or an empty array on v4+).
    if (!result || (Array.isArray(result) && !result.length)) skipped += 1;
    else rolled += 1;
  }

  var what = chosen === CONCENTRATION ? "Concentration" : chosen.toUpperCase();
  var message = "Rolled " + what + " save for " + rolled + " actor(s)";
  if (skipped) message += ", " + skipped + " cancelled";
  if (failed) message += ", " + failed + " failed";
  ui.notifications.info(message + ".");

  function isDnd5eV5() {
    var v = game.system.version;
    var isNewer = foundry.utils && foundry.utils.isNewerVersion;
    return typeof isNewer === "function" ? isNewer(v, "4.99") : parseInt(v, 10) >= 5;
  }

  // ---------------------------------------------------------------------
  // Dropdown dialog (DialogV2 on v12+, classic Dialog on v11).
  // ---------------------------------------------------------------------
  function pickSave(content) {
    var api = foundry.applications && foundry.applications.api;
    var DV2 = api && api.DialogV2;

    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: "Roll saving throw" },
        content: content,
        buttons: [
          {
            action: "ok",
            label: "Roll",
            default: true,
            callback: function (event, button, dialog) {
              // v12 passes the dialog's element, v13+ the DialogV2 instance.
              var root = (button && button.form) || (dialog && dialog.element) || dialog;
              var sel = root && root.querySelector ? root.querySelector('select[name="save"]') : null;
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
        title: "Roll saving throw",
        content: content,
        buttons: {
          ok: {
            label: "Roll",
            callback: function (root) {
              var sel = root.find('select[name="save"]');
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
