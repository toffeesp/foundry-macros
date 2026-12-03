/* ============================================================================
   FOUNDRY VTT MACRO — End combat for everyone (D&D 5e)

   GM macro. Closes the active encounter and clears the combat-master /
   action-tracker state on every connected client.

   What it does
     1. Asks for confirmation (combat name, round, combatant count, and how
        many defeated NPC tokens the cleanup will delete).
     2. Ends the encounter:
          • deleteCombat: true (default) deletes the Combat document. The
            deleteCombat hook fires on every client, and the tracker macros
            reset their slots and movement from it.
          • deleteCombat: false keeps the encounter: writes a reset flag on the
            Combat document, sets round 0, and resets initiative (resetAll).
        Combat#endCombat() is not used: it opens a second confirm dialog of its
        own and always deletes the encounter.
     3. Clears the local tracker state and closes the old tracker window.
     4. Cleans the encounter's scene: releases targets, deletes measured
        templates, and removes this encounter's defeated NPC tokens.
     5. Posts a short chat card so the table sees the fight is over.

   Why a flag and not a socket
     Sockets need "socket": true in a module manifest, and a macro world has
     none. Document flags sync through the normal update pipeline, so every
     client sees them without a module. The flag uses the "world" scope, the
     only free scope a macro world has.

   Permissions: core only lets a GM update or delete a Combat document.

   Foundry v11 - v14. D&D 5e.
   ========================================================================== */

(async () => {
  if (!game?.system) return;

  const CFG = {
    requireConfirm: true,     // false = end as soon as the macro runs
    deleteCombat: true,       // false = keep the encounter in the tracker, reset to round 0
    postCard: true,           // false = no chat card (remote clients still reset)
    announce: true,           // toast on the GM client
    sceneReset: {
      enabled: true,
      clearTargets: true,     // release every target on this client
      clearTemplates: true,   // delete measured templates from the scene
      clearRegions: false,    // true = also delete Regions (dnd5e 5 / area effects stored as regions)
      removeDefeatedNpcs: true // delete this encounter's defeated NPC tokens (and their combatants)
    }
  };

  const RESET_SCOPE = "world";
  const RESET_KEY = "combatMasterReset";
  const TRACKER_STATE_KEY = "__actionTrackerStates";
  const TRACKER_DIALOG_KEY = "__actionTrackerDialog";

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };

  // game.combat is the encounter the Combat Tracker is viewing; prefer the
  // started encounter on the current scene. Other scenes are never used.
  function activeCombat() {
    const direct = game.combat ?? null;
    if (direct?.started) return direct;
    const sceneId = canvas?.scene?.id ?? null;
    const running = sceneId
      ? Array.from(game.combats ?? []).find((c) => c.started && c.scene?.id === sceneId)
      : null;
    return running ?? direct;
  }

  if (!game.user.isGM) {
    return ui.notifications.warn("Only a GM can end combat for everyone.");
  }

  const combat = activeCombat();
  if (!combat) {
    return ui.notifications.warn("No active combat encounter.");
  }

  const round = Number(combat.round) || 0;
  const count = combat.combatants?.size ?? 0;
  const name = combat.name || "Combat";

  // The encounter's own scene, not whatever scene the GM is looking at.
  const scene = combat.scene ?? canvas?.scene ?? null;
  const onCanvas = !!scene && !!canvas?.ready && scene === canvas.scene;

  // Collected before the encounter is deleted: its combatants are the source.
  const defeated = CFG.sceneReset.enabled && CFG.sceneReset.removeDefeatedNpcs && scene
    ? findDefeatedNpcs(combat, scene)
    : { tokenIds: [], combatantIds: [] };

  /* ----------------------------- confirmation ----------------------------- */

  if (CFG.requireConfirm) {
    const ok = await confirmEnd({ name, round, count, defeated: defeated.tokenIds.length });
    if (!ok) return;
  }

  /* ------------------------------ end combat ------------------------------ */

  // deleteCombat: the deleteCombat hook resets every client.
  // keep: the reset flag resets every client. `at` makes each client apply a
  // given reset once, even if the document updates again afterwards.
  let flagged = false;
  try {
    if (CFG.deleteCombat) {
      await combat.delete();
      flagged = true;
    } else {
      try {
        await combat.setFlag(RESET_SCOPE, RESET_KEY, { at: Date.now(), by: game.user.id });
        flagged = true;
      } catch (err) {
        console.warn("end-combat | could not write the reset flag:", err);
      }
      // Round 0 un-starts the encounter; resetAll() clears initiative and lets
      // each core version put the turn pointer back itself.
      await combat.update({ round: 0 });
      await combat.resetAll();
    }
  } catch (err) {
    console.error("end-combat |", err);
    return ui.notifications.error("Combat could not be ended — see the console.");
  }

  resetLocal();

  let sceneSummary = { targets: 0, templates: 0, regions: 0, tokens: 0 };
  if (CFG.sceneReset.enabled && scene) {
    try {
      sceneSummary = await resetScene(scene, onCanvas, defeated);
    } catch (err) {
      // Never let a cleanup failure swallow the end-of-combat card or toast.
      console.error("end-combat | scene cleanup failed:", err);
      ui.notifications.warn("Combat ended, but the scene cleanup failed — see the console.");
    }
  }

  console.info(
    "end-combat | scene summary:",
    `${sceneSummary.templates} template(s), ${sceneSummary.regions} region(s), `
    + `${sceneSummary.tokens} defeated NPC token(s), ${sceneSummary.targets} target(s)`
  );

  /* --------------------------------- card --------------------------------- */

  if (CFG.postCard) {
    await postSummary({ name, round, count, deleted: CFG.deleteCombat, scene: sceneSummary });
  }

  if (CFG.announce) {
    const cleared = [];
    if (sceneSummary.templates) cleared.push(`${sceneSummary.templates} template${sceneSummary.templates === 1 ? "" : "s"}`);
    if (sceneSummary.regions) cleared.push(`${sceneSummary.regions} area${sceneSummary.regions === 1 ? "" : "s"}`);
    if (sceneSummary.tokens) cleared.push(`${sceneSummary.tokens} defeated token${sceneSummary.tokens === 1 ? "" : "s"}`);
    if (sceneSummary.targets) cleared.push("targets");

    const sceneNote = cleared.length ? ` Scene cleared: ${cleared.join(", ")}.` : "";

    ui.notifications.info(
      `Combat ended. Action state reset${flagged ? " for all clients" : " on this client only"}.${sceneNote}`
    );
  }

  /* ------------------------------- helpers -------------------------------- */

  async function resetScene(targetScene, isOnCanvas, dead) {
    const summary = { targets: 0, templates: 0, regions: 0, tokens: 0 };
    const opts = CFG.sceneReset;

    // Targets are per client, so this clears only the GM's own reticle set.
    // They live on canvas placeables: skip when the encounter is on another scene.
    if (opts.clearTargets && isOnCanvas) {
      for (const token of Array.from(game.user.targets ?? [])) {
        try {
          token.setTarget(false, { releaseOthers: false });
          summary.targets += 1;
        } catch (err) {
          console.warn("end-combat | could not clear a target:", err);
        }
      }
    }

    // Area effects: every measured template on the scene, not just the ones
    // tied to this encounter.
    if (opts.clearTemplates) {
      summary.templates = await clearTemplates(targetScene);
    }

    if (opts.clearRegions) {
      summary.regions = await clearRegions(targetScene);
    } else if ((targetScene.regions?.contents ?? []).length) {
      console.info(
        "end-combat | scene has Regions left. If your area effects are Regions, set sceneReset.clearRegions = true."
      );
    }

    if (opts.removeDefeatedNpcs) {
      summary.tokens = await removeDeadNpcs(targetScene, dead);
    }

    return summary;
  }

  async function clearTemplates(targetScene) {
    // Copy first: per-document deletes mutate the collection while iterating.
    const templates = Array.from(targetScene.templates?.contents ?? targetScene.templates ?? []);
    const ids = templates.map((t) => t.id).filter(Boolean);
    if (!ids.length) return 0;

    try {
      await targetScene.deleteEmbeddedDocuments("MeasuredTemplate", ids);
    } catch (err) {
      console.warn("end-combat | bulk template delete failed, trying one by one:", err);
      for (const doc of templates) {
        try {
          await doc.delete();
        } catch (inner) {
          console.warn("end-combat | could not delete template", doc.id, inner);
        }
      }
    }

    // Report what actually left the scene.
    return ids.filter((id) => !targetScene.templates?.get(id)).length;
  }

  async function clearRegions(targetScene) {
    const regions = Array.from(targetScene.regions?.contents ?? targetScene.regions ?? []);
    const ids = regions.map((r) => r.id).filter(Boolean);
    if (!ids.length) return 0;

    try {
      await targetScene.deleteEmbeddedDocuments("Region", ids);
    } catch (err) {
      console.warn("end-combat | bulk region delete failed, trying one by one:", err);
      for (const doc of regions) {
        try {
          await doc.delete();
        } catch (inner) {
          console.warn("end-combat | could not delete region", doc.id, inner);
        }
      }
    }

    return ids.filter((id) => !targetScene.regions?.get(id)).length;
  }

  // Only this encounter's combatants: NPC actors with no player owner, a real
  // HP pool (max > 0), and either 0 HP or marked defeated in the tracker.
  // Corpses, loot piles and scenery outside the encounter are left alone.
  function findDefeatedNpcs(activeCombat, targetScene) {
    const tokenIds = new Set();
    const combatantIds = [];

    for (const combatant of activeCombat.combatants ?? []) {
      if (!combatant.tokenId) continue;
      const tokenDoc = targetScene.tokens?.get(combatant.tokenId);
      if (!tokenDoc) continue;
      const actor = combatant.actor ?? tokenDoc.actor;
      if (!actor || actor.type !== "npc" || actor.hasPlayerOwner) continue;

      const hp = actor.system?.attributes?.hp ?? {};
      const max = Number(hp.max);
      if (!Number.isFinite(max) || max <= 0) continue;
      if (!isDeadActor(actor) && combatant.defeated !== true) continue;

      tokenIds.add(tokenDoc.id);
      combatantIds.push(combatant.id);
    }

    return { tokenIds: Array.from(tokenIds), combatantIds };
  }

  async function removeDeadNpcs(targetScene, dead) {
    const ids = dead.tokenIds.filter((id) => targetScene.tokens?.get(id));
    if (!ids.length) return 0;

    try {
      await targetScene.deleteEmbeddedDocuments("Token", ids);
    } catch (err) {
      console.warn("end-combat | bulk token delete failed, trying one by one:", err);
      for (const id of ids) {
        try {
          await targetScene.tokens?.get(id)?.delete?.();
        } catch (inner) {
          console.warn("end-combat | could not delete token", id, inner);
        }
      }
    }

    // A kept encounter would show ghosts for the deleted tokens; a deleted
    // encounter has no combatants left to clean.
    if (!CFG.deleteCombat) {
      const combatantIds = dead.combatantIds.filter((id) => combat.combatants?.get(id));
      if (combatantIds.length) {
        try {
          await combat.deleteEmbeddedDocuments("Combatant", combatantIds);
        } catch (err) {
          console.warn("end-combat | could not delete defeated combatants:", err);
        }
      }
    }

    return ids.filter((id) => !targetScene.tokens?.get(id)).length;
  }

  function isDeadActor(actor) {
    const hp = Number(actor.system?.attributes?.hp?.value ?? 1);
    return Number.isFinite(hp) && hp <= 0;
  }

  function resetLocal() {
    const states = game[TRACKER_STATE_KEY];
    if (states) {
      for (const key of Object.keys(states)) delete states[key];
    }

    game.__combatMasterPrevPositions?.clear?.();
    game.__actionTrackerPrevPositions?.clear?.();

    // The shared position cache holds token positions, not combat state, so it
    // stays valid. Re-seed it only when a tracker that owns a seeder is loaded.
    game.__actionTrackerSeedPositions?.();

    // Old standalone tracker window has nothing left to show.
    game[TRACKER_DIALOG_KEY]?.close?.();

    // Re-render the hub if it is open; it will fall back to "No combat".
    game.__combatMasterRefresh?.();
    game.__actionTrackerRefresh?.();
  }

  async function postSummary(info) {
    const cleared = [];
    if (info.scene?.templates) cleared.push(`${info.scene.templates} template${info.scene.templates === 1 ? "" : "s"}`);
    if (info.scene?.regions) cleared.push(`${info.scene.regions} area${info.scene.regions === 1 ? "" : "s"}`);
    if (info.scene?.tokens) cleared.push(`${info.scene.tokens} defeated token${info.scene.tokens === 1 ? "" : "s"}`);

    const sceneLine = cleared.length
      ? `<p class="ce-note">Scene cleared: ${esc(cleared.join(", "))}.</p>`
      : "";

    const lines = [
      `<div class="ce-card">`,
      `<div class="ce-head">`,
      `<img class="ce-icon" src="icons/svg/sword.svg" alt="" />`,
      `<div class="ce-title"><strong>${esc(info.name)} ended</strong>`,
      `<span>${info.round ? `Round ${info.round} · ` : ""}${info.count} combatant${info.count === 1 ? "" : "s"}</span>`,
      `</div></div>`,
      `<p class="ce-note">Action state reset. Turns, slots and movement cleared.</p>`,
      sceneLine,
      `</div>`
    ].join("");

    const content = `<style>${cardStyle()}</style>${lines}`;

    try {
      await ChatMessage.create({ content, speaker: { alias: "Combat" } });
    } catch (err) {
      console.warn("end-combat | could not post the summary card:", err);
    }
  }

  function cardStyle() {
    return `
      .ce-card {
        position: relative; padding: 8px 10px 9px 13px;
        border: 1px solid rgba(0, 0, 0, .14); border-radius: 6px;
        background: rgba(255, 255, 255, .28); line-height: 1.35;
      }
      .ce-card::before {
        content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 4px;
        background: #7a5c2e; border-radius: 6px 0 0 6px;
      }
      .ce-head { display: flex; align-items: center; gap: 8px; }
      .ce-icon {
        width: 30px; height: 30px; flex: 0 0 30px; object-fit: cover;
        border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
        background: rgba(0, 0, 0, .05); padding: 4px;
      }
      .ce-title { display: flex; flex-direction: column; min-width: 0; }
      .ce-title strong { font-size: 1.02em; }
      .ce-title span { font-size: .8em; opacity: .7; }
      .ce-note {
        margin: 7px 0 0; padding-top: 6px; font-size: .86em; opacity: .8;
        border-top: 1px solid rgba(0, 0, 0, .12);
      }
    `;
  }

  function confirmEnd(info) {
    const api = foundry.applications?.api;
    const DV2 = api?.DialogV2;

    const defeatedText = info.defeated
      ? `${info.defeated} defeated NPC token${info.defeated === 1 ? "" : "s"} deleted (cannot be undone)`
      : "no defeated NPC tokens to delete";

    const body = `
      <div style="display:flex;flex-direction:column;gap:8px;line-height:1.35">
        <p style="margin:0">
          End <strong>${esc(info.name)}</strong>?
          ${info.round ? `Round ${info.round} · ` : ""}${info.count} combatant${info.count === 1 ? "" : "s"}.
        </p>
        <p style="margin:0;font-size:.9em;opacity:.75">
          ${CFG.deleteCombat
            ? "The encounter is deleted from the tracker"
            : "The encounter stays in the tracker, reset to round 0 with initiative cleared"},
          and action slots and movement are cleared for everyone.
        </p>
        ${CFG.sceneReset.enabled
          ? `<p style="margin:0;font-size:.9em;opacity:.75">
               Scene cleanup runs too: ${[
                 CFG.sceneReset.clearTargets ? "targets released" : "",
                 CFG.sceneReset.clearTemplates ? "measured templates deleted" : "",
                 CFG.sceneReset.clearRegions ? "region areas deleted" : "",
                 CFG.sceneReset.removeDefeatedNpcs ? defeatedText : ""
               ].filter(Boolean).join(", ")}.
             </p>`
          : ""}
      </div>`;

    // DialogV2 exists from v12; the V1 Dialog (deprecated since v13) is only
    // touched on v11, so v13+ logs no deprecation warning.
    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: "End combat" },
        content: body,
        buttons: [
          {
            action: "end",
            label: "End combat",
            default: true,
            callback: () => true
          },
          { action: "cancel", label: "Cancel", callback: () => false }
        ],
        rejectClose: false
      }).then((v) => v === true, () => false);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      new Dialog({
        title: "End combat",
        content: body,
        buttons: {
          end: { label: "End combat", callback: () => finish(true) },
          cancel: { label: "Cancel", callback: () => finish(false) }
        },
        default: "end",
        close: () => finish(false)
      }, { classes: ["dialog", "wpn-end-combat"], width: 420 }).render(true);
    });
  }
})();
