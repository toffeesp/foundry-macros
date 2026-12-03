/* ============================================================================
   FOUNDRY VTT MACRO — End turn -> advance to the next combatant

   Ends the active combatant's turn and moves the combat tracker on to the next
   combatant, wrapping to a new round after the last one.

   This calls Combat#nextTurn() instead of a raw combat.update({ turn }), so the
   turn-change hooks still fire and modules (Times Up, Convenient Effects, DAE,
   Midi-QOL, ...) can expire effects, prompt concentration saves and run their
   own automation at the right moment.

   Works with any system; tuned for D&D 5e. Foundry v11 - v14.

   Permissions: core allows a GM to advance any turn, and allows a player to
   advance while their own creature has the turn. The Combat document itself
   has no ownership field, so testing OWNER on it is always false for players.
   ========================================================================== */

(async () => {
  const CFG = {
    startIfNotStarted: true,   // false = refuse to run before the encounter is started (GM only)
    announce: "notification",  // "notification" | "chat" | "none"
    whisperGM: false           // chat mode only: whisper the card to the GMs
  };

  /* ------------------------------ helpers ---------------------------------- */

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };

  const MODES = globalThis.CONST?.TOKEN_DISPLAY_MODES
    ?? { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 };

  // Combatant#players: non-GM users who own it. testUserPermission covers the
  // rest (Combatant permission follows its actor).
  function ownsCombatant(c) {
    if (!c) return false;
    if (c.players?.includes?.(game.user)) return true;
    return c.testUserPermission?.(game.user, "OWNER") === true;
  }

  // Whether the audience of this announcement may see the combatant's name:
  //   • hidden combatants: GM only, never in a public card;
  //   • player-owned combatants: always named (the table knows the PCs);
  //   • otherwise the token's displayName decides. A public card needs a mode
  //     anyone can see (ALWAYS / HOVER); a GM sees everything; a player also
  //     sees OWNER / OWNER_HOVER / CONTROL names of tokens they own.
  function nameVisible(c) {
    const publicChat = CFG.announce === "chat" && !CFG.whisperGM;
    if (c.hidden && (!game.user.isGM || publicChat)) return false;
    if (c.players?.length) return true;

    const mode = c.token?.displayName;
    if (typeof mode !== "number") return true;   // no token: nothing hides the name
    const anyone = mode === MODES.ALWAYS || mode === MODES.HOVER;
    if (publicChat) return anyone;
    if (game.user.isGM || anyone) return true;
    return ownsCombatant(c)
      && (mode === MODES.OWNER || mode === MODES.OWNER_HOVER || mode === MODES.CONTROL);
  }

  const label = (c) => {
    if (!c) return "—";
    if (!nameVisible(c)) return "Unknown creature";
    return c.name ?? c.token?.name ?? "—";
  };

  // Names are user-controlled and notifications render their message as HTML
  // (v13 only sanitises it), so escape them.
  const notify = (type, text) => ui.notifications[type](esc(text));

  async function postChat(html) {
    const data = { content: html, speaker: { alias: "Combat" } };
    if (CFG.whisperGM) {
      data.whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    }
    try {
      await ChatMessage.create(data);
    } catch (err) {
      console.warn("end-turn | could not post the chat card:", err);
    }
  }

  async function announceTurn({ ending, next, roundBefore, roundAfter }) {
    const newRound = roundAfter > roundBefore;
    const roundText = newRound ? ` — Round ${roundAfter}` : "";
    const text = next
      ? `${ending} ends their turn. Now up: ${next}${roundText}.`
      : `${ending} ends their turn. No combatant is active.`;

    switch (CFG.announce) {
      case "none":
        return;
      case "chat":
        return postChat(`<p><strong>${esc(text)}</strong></p>`);
      default:
        notify("info", text);
    }
  }

  /* ------------------------------ permission ------------------------------- */

  // Same rule core uses inside Combat#nextTurn. OWNER on the Combat is not
  // available: the Combat document has no ownership field, so test the
  // current combatant (its ownership follows its actor).
  function ownsCurrentTurn(combat) {
    return ownsCombatant(combat?.combatant);
  }

  // game.combat is the encounter the Combat Tracker is viewing. It can be null,
  // or an unstarted encounter while another one runs on this scene, so prefer
  // the started encounter on the current scene. Other scenes are never used.
  function activeCombat() {
    const direct = game.combat ?? null;
    if (direct?.started) return direct;
    const sceneId = canvas?.scene?.id ?? null;
    const running = sceneId
      ? Array.from(game.combats ?? []).find((c) => c.started && c.scene?.id === sceneId)
      : null;
    return running ?? direct;
  }

  function canAdvance(combat) {
    if (game.user.isGM) return true;
    if (!combat.started) return false;   // starting the encounter is a GM action
    return ownsCurrentTurn(combat);
  }

  /* -------------------------------- main ----------------------------------- */

  // A double-click must not fire the turn hooks twice.
  if (game.__endTurnBusy) return;

  const combat = activeCombat();

  if (!combat) {
    ui.notifications.warn("No active combat encounter.");
    return;
  }

  if (!canAdvance(combat)) {
    ui.notifications.warn(
      !combat.started
        ? "Starting the encounter needs a GM."
        : "Only the creature whose turn it is can end it. Ask the GM to advance."
    );
    return;
  }

  game.__endTurnBusy = true;
  try {
    // Not started yet: starting the encounter makes the first combatant active.
    if (!combat.started) {
      if (!CFG.startIfNotStarted) {
        ui.notifications.warn("The combat encounter has not been started yet.");
        return;
      }
      try {
        await combat.startCombat();
      } catch (err) {
        console.error("end-turn | startCombat failed:", err);
        notify("error", `Combat not started: ${err?.message ?? err}`);
        return;
      }
      if (combat.active !== true && typeof combat.activate === "function") {
        try {
          await combat.activate();
        } catch (err) {
          console.warn("end-turn | could not activate the encounter:", err);
        }
      }
      const first = combat.combatant;
      notify("info", first ? `Combat started — ${label(first)} is up first.` : "Combat started.");
      return;
    }

    const ending = label(combat.combatant);
    const roundBefore = combat.round ?? 0;
    const turnBefore = combat.turn;

    // A GM marks a started encounter active, so it becomes the tracker's
    // default encounter on every client.
    if (game.user.isGM && combat.active !== true && typeof combat.activate === "function") {
      try {
        await combat.activate();
      } catch (err) {
        console.warn("end-turn | could not activate the encounter:", err);
      }
    }

    // Fires the turn-end hooks, then moves the pointer forward (skipping defeated
    // combatants, and rolling over into a new round when the last turn ends).
    try {
      await combat.nextTurn();
    } catch (err) {
      console.error("end-turn | nextTurn failed:", err);
      notify("error", `Turn not advanced: ${err?.message ?? err}`);
      return;
    }

    // A hook can cancel the update; then nothing moved and there is nothing to announce.
    const roundAfter = combat.round ?? 0;
    if (roundAfter === roundBefore && combat.turn === turnBefore) {
      ui.notifications.warn("The turn did not advance.");
      return;
    }

    await announceTurn({
      ending,
      next: combat.combatant ? label(combat.combatant) : null,
      roundBefore,
      roundAfter
    });
  } finally {
    game.__endTurnBusy = false;
  }
})();
