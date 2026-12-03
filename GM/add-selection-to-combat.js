// Foundry VTT macro (Script type) - add every selected token to the encounter.
//
// Select one or more tokens (click, Ctrl-click, or drag a selection box), then run
// this macro. Each selected token that has an actor becomes a combatant in the
// encounter you are viewing (if it belongs to this scene or is unlinked), else
// the first encounter on this scene, else a new one (created active).
//
//   • Tokens already in the encounter are skipped
//   • Tokens with no actor (pure image tiles) are skipped
//   • Works on v11, v12 and v13+
(async () => {
  if (!game.user.isGM) {
    return ui.notifications.warn("Only a GM can add combatants to an encounter.");
  }

  if (!canvas || !canvas.ready || !canvas.scene || !canvas.tokens) {
    return ui.notifications.warn("Open a scene first.");
  }

  const tokens = canvas.tokens.controlled;
  if (!tokens.length) {
    return ui.notifications.warn("Select the tokens you want in combat first.");
  }

  try {
    const sceneId = canvas.scene.id;

    // Prefer the encounter being viewed (if it is for this scene or unlinked),
    // then any encounter on this scene, else create a new active one.
    let combat = game.combat ?? null;
    if (combat && combat.scene && combat.scene.id !== sceneId) combat = null;
    if (!combat) combat = game.combats.find((c) => c.scene && c.scene.id === sceneId) ?? null;
    if (!combat) {
      const cls = getDocumentClass("Combat");
      combat = await cls.create({ scene: sceneId, active: true });
    } else if (combat !== game.combat) {
      // Make it the viewed encounter so the tracker shows the new combatants.
      await combat.activate();
    }

    const already = new Set(combat.combatants.map((c) => c.tokenId));
    const docs = [];
    let skipped = 0;

    for (const token of tokens) {
      // Add `&& token.actor.type === "character"` here to limit this to PCs.
      if (!token.actor || already.has(token.id)) {
        skipped += 1;
        continue;
      }
      already.add(token.id);
      docs.push(token.document);
    }

    if (!docs.length) {
      return ui.notifications.info(
        `No new combatants added (${skipped} skipped: already in combat or no actor).`
      );
    }

    const TokenDoc = TokenDocument.implementation ?? TokenDocument;
    if (typeof TokenDoc.createCombatants === "function") {
      await TokenDoc.createCombatants(docs, { combat });
    } else {
      await combat.createEmbeddedDocuments(
        "Combatant",
        docs.map((doc) => ({
          tokenId: doc.id,
          sceneId: sceneId,
          actorId: doc.actorId,
          hidden: doc.hidden,
        }))
      );
    }

    // Uncomment the next line if the macro should also start the encounter.
    // if (!combat.started) await combat.startCombat();

    const extra = skipped ? ` (${skipped} skipped)` : "";
    const name = combat.name || "the encounter";
    ui.notifications.info(`Added ${docs.length} combatant(s) to "${name}"${extra}.`);
  } catch (err) {
    console.error(err);
    ui.notifications.error("Could not add combatants - see the console for details.");
  }
})();
