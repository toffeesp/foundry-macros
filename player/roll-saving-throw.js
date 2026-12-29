// Foundry VTT macro (Script type) - roll a saving throw for the selected tokens.
//
// D&D 5e (dnd5e), player or GM. Select one or more tokens first, then run the
// macro, pick the ability from the dropdown, optionally enter the DC (for
// example a spell's save DC), and the save is rolled for each actor.
//
//   • Uses actor.rollSavingThrow({ ability, target: dc }) on dnd5e 4.1+ and
//     falls back to actor.rollAbilitySave() on v2/v3/4.0
//   • A DC sets the roll's target, so every roll card shows the DC and whether
//     the save succeeded or failed; the summary notification counts both
//   • Leave the DC blank for a plain saving throw with no pass/fail result
//   • Offers a Concentration save when the system supports it (DC defaults to
//     10 when left blank, as in the rules)
//   • Each token is rolled for once; linked actors shared by several tokens are
//     rolled only once (unlinked copies of the same creature each roll)
//   • The roll dialog / fast-forward behaviour follows the client's settings,
//     unless CFG.fastForward is true (then every roll skips its dialog)
//   • Rolls cancelled in their dialog are reported as skipped, not as rolled
(async () => {
  var CFG = {
    fastForward: false,  // true = skip each actor's roll configuration dialog
    defaultDC: ""        // optional pre-filled DC (for example 15); "" = blank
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

  var actorNames = actors.map(function (a) { return a.name; });
  var html =
    '<div class="form-group"><label>Saving throw</label>' +
    '<div class="form-fields"><select name="save">' +
    options.map(function (o) {
      return '<option value="' + esc(o.key) + '">' + esc(o.label) + "</option>";
    }).join("") +
    "</select></div></div>" +
    '<div class="form-group"><label>DC <span class="hint">(optional)</span></label>' +
    '<div class="form-fields"><input type="number" name="dc" min="1" max="40" step="1" ' +
    'placeholder="e.g. 15" value="' + esc(CFG.defaultDC == null ? "" : CFG.defaultDC) + '" /></div></div>' +
    '<p class="notes" style="margin:.25rem 0 0"><strong>' +
    actors.length + " actor" + (actors.length === 1 ? "" : "s") + ":</strong> " +
    esc(actorNames.join(", ")) + "</p>";

  var chosen = await pickSave(html);
  if (!chosen || !chosen.save) return;

  // Blank DC = plain saving throw with no pass/fail target.
  var dc = chosen.dc === null || chosen.dc === undefined || chosen.dc === "" ? null : Number(chosen.dc);
  if (dc !== null && (!Number.isFinite(dc) || dc < 1)) {
    return ui.notifications.warn("Enter a DC of 1 or more, or leave the DC blank.");
  }
  var hasDC = dc !== null;

  var rolled = 0;
  var skipped = 0;
  var failed = 0;
  var passed = 0;
  var missed = 0;
  var ff = !!CFG.fastForward;
  var isConc = chosen.save === CONCENTRATION;
  // Concentration saves default to DC 10 (the system sets that target itself).
  var targetDC = hasDC ? dc : (isConc ? 10 : null);

  for (var k = 0; k < actors.length; k++) {
    var who = actors[k];
    var result;
    try {
      // dnd5e 4.1+ takes (config, dialog, message); 2.x-4.0 take (ability,
      // options) / (options). Leave `configure` unset unless fast-forwarding,
      // so the client's own modifier keys / settings still apply.
      var v4 = typeof who.rollSavingThrow === "function";
      var dialogCfg = ff ? { configure: false } : {};
      if (isConc) {
        if (typeof who.rollConcentration !== "function") {
          failed += 1;
          continue;
        }
        // 4.1-4.x treat a concentration config without `legacy: false` as the
        // old options object (and warn); 5.x dropped that path.
        var concCfg;
        if (v4) {
          concCfg = isDnd5eV5() ? {} : { legacy: false };
        } else {
          concCfg = ff ? { fastForward: true } : {};
        }
        if (hasDC) concCfg.target = dc;
        result = v4 ? await who.rollConcentration(concCfg, dialogCfg) : await who.rollConcentration(concCfg);
      } else if (v4) {
        var saveCfg = { ability: chosen.save };
        if (hasDC) saveCfg.target = dc;
        // Put the DC in the roll card's flavor too, so the card itself says
        // what was rolled against ("Constitution Saving Throw · DC 13").
        var messageCfg = hasDC
          ? { data: { flavor: abilityLabel(chosen.save) + " Saving Throw · DC " + dc } }
          : {};
        result = await who.rollSavingThrow(saveCfg, dialogCfg, messageCfg);
      } else if (typeof who.rollAbilitySave === "function") {
        var oldCfg = ff ? { fastForward: true } : {};
        if (hasDC) oldCfg.target = dc;
        result = await who.rollAbilitySave(chosen.save, oldCfg);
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
    var rolls = Array.isArray(result) ? result : (result ? [result] : []);
    if (!rolls.length) {
      skipped += 1;
      continue;
    }
    rolled += 1;

    if (targetDC !== null) {
      for (var r = 0; r < rolls.length; r++) {
        var roll = rolls[r];
        if (!roll) { skipped += 1; rolled -= 1; continue; }
        var ok = typeof roll.isSuccess === "boolean"
          ? roll.isSuccess
          : Number(roll.total) >= targetDC;
        if (ok) passed += 1;
        else missed += 1;
      }
    }
  }

  var what = isConc ? "Concentration" : chosen.save.toUpperCase();
  var message = "Rolled " + what + " save for " + rolled + " actor(s)";
  if (targetDC !== null) {
    message += " vs DC " + targetDC + " (" + passed + " passed, " + missed + " failed)";
  }
  if (skipped) message += ", " + skipped + " cancelled";
  if (failed) message += ", " + failed + " failed";
  ui.notifications.info(message + ".");

  function isDnd5eV5() {
    var v = game.system.version;
    var isNewer = foundry.utils && foundry.utils.isNewerVersion;
    return typeof isNewer === "function" ? isNewer(v, "4.99") : parseInt(v, 10) >= 5;
  }

  function abilityLabel(key) {
    var entry = CONFIG.DND5E && CONFIG.DND5E.abilities && CONFIG.DND5E.abilities[key];
    var label = entry && typeof entry !== "string" ? entry.label : entry;
    if (!label) return String(key || "").toUpperCase();
    return typeof game.i18n.localize === "function" ? game.i18n.localize(label) : String(label);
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
              if (!sel) return null;
              var dcInput = root.querySelector('input[name="dc"]');
              var raw = dcInput ? String(dcInput.value == null ? "" : dcInput.value).trim() : "";
              return { save: sel.value, dc: raw === "" ? null : Number(raw) };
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
              if (!sel || !sel.length) { resolve(null); return; }
              var dcInput = root.find('input[name="dc"]');
              var raw = dcInput && dcInput.length ? String(dcInput.val() == null ? "" : dcInput.val()).trim() : "";
              resolve({ save: sel.val(), dc: raw === "" ? null : Number(raw) });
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
