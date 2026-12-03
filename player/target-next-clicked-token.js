/**
 * Foundry VTT — "Target the next token you click"
 *
 * Type: Script macro
 *
 * Run the macro, then click a token: that token becomes your target and the
 * picker switches itself off.
 *
 *   • Shift-click  → add to the current targets instead of replacing them
 *   • After targeting, the view snaps back to the token you had selected when
 *     you armed the macro (your character), so you can carry on from there
 *     (set CFG.panOnlyIfOffscreen to pan only when that token is off-screen)
 *   • Click empty canvas, press Esc, change scene, or re-run the macro → cancel
 *
 * Version support: v11, v12 and v13+. Uses TokenLayer#setTargets(ids, {mode})
 * where available (v13+), else Token#setTarget(targeted, {releaseOthers}).
 */
(() => {
  const KEY = "__nextTokenTargetPicker";

  const CFG = {
    // true: only pan back when your token is outside the visible canvas area.
    panOnlyIfOffscreen: false,
  };

  // Running the macro again while it is armed cancels the picker.
  if (game[KEY]?.cancel) {
    game[KEY].cancel();
    return;
  }

  if (!canvas?.ready || !canvas.tokens) {
    ui.notifications.warn("Open a scene before picking a target.");
    return;
  }

  const tokens = canvas.tokens.placeables ?? [];
  if (!tokens.length) {
    ui.notifications.warn("This scene has no tokens to target.");
    return;
  }

  // Tokens only receive clicks while the Token layer is active.
  if (!canvas.tokens.active) canvas.tokens.activate();

  // The token the view (and, if needed, control) returns to after the pick.
  const focusToken = findFocusToken();
  const TokenClass = CONFIG.Token?.objectClass ?? null;

  const bound = [];
  const view = canvas.app?.view ?? null;
  const oldCursor = view?.style.cursor ?? "";
  let done = false;

  function detach() {
    for (const [emitter, type, fn] of bound) {
      if (typeof emitter.off === "function") emitter.off(type, fn);
      else emitter.removeListener?.(type, fn);
    }
    bound.length = 0;
    window.removeEventListener("keydown", onKeyDown, true);
    Hooks.off("canvasTearDown", onSceneChange);
    Hooks.off("canvasReady", onSceneChange);
    if (view) view.style.cursor = oldCursor;
    delete game[KEY];
  }

  function finish() {
    if (done) return false;
    done = true;
    detach();
    return true;
  }

  function cancel(notify = true) {
    if (!finish()) return;
    if (notify) ui.notifications.info("Target picker cancelled.");
  }

  function isTyping(event) {
    const el = event.target;
    return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ""));
  }

  function onKeyDown(event) {
    if (event.key !== "Escape" || isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  function onSceneChange() {
    cancel(false);
  }

  // Walk up from the clicked PIXI object to the Token placeable, if any.
  // Uses the live token list, so tokens created after arming are found too.
  function tokenFrom(event) {
    const live = canvas.tokens?.placeables ?? [];
    let obj = event.target ?? null;
    while (obj) {
      if ((TokenClass && obj instanceof TokenClass) || live.includes(obj)) return obj;
      obj = obj.parent ?? null;
    }
    return null;
  }

  // Which token should the view return to? Prefer the single token you had
  // selected when arming the picker, then your assigned character (linked or
  // unlinked token; a controlled one first, then a linked one), then (for
  // players) the first token you own. A GM with nothing selected gets no pan.
  function findFocusToken() {
    const controlled = canvas.tokens.controlled;
    if (controlled.length === 1) return controlled[0];

    const character = game.user.character;
    if (character) {
      const mine = tokens.filter(
        (t) => t.document?.actorId === character.id || t.actor?.id === character.id
      );
      const pick =
        mine.find((t) => t.controlled) ?? mine.find((t) => t.document?.actorLink) ?? mine[0];
      if (pick) return pick;
    }

    if (!game.user.isGM) {
      for (const token of tokens) {
        if (isOwnedByMe(token)) return token;
      }
    }
    return null;
  }

  function isOwnedByMe(token) {
    if (!token) return false;
    if (token.actor && token.actor.isOwner === true) return true;
    return !!(token.document && token.document.isOwner === true);
  }

  // Is the canvas point inside the visible part of the canvas?
  function isOnScreen(point) {
    try {
      const p = canvas.stage.worldTransform.apply(point);
      const screen = canvas.app.screen;
      return p.x >= 0 && p.y >= 0 && p.x <= screen.width && p.y <= screen.height;
    } catch (err) {
      return false;
    }
  }

  function applyTarget(token, add) {
    if (typeof canvas.tokens.setTargets === "function") {
      canvas.tokens.setTargets([token.id], { mode: add ? "acquire" : "replace" });
    } else {
      token.setTarget(true, { releaseOthers: !add });
    }
  }

  // Recenter on the player's token and give control back if clicking the
  // target moved it (Foundry applies token selection on pointerup).
  function focusBack(clicked) {
    const token = focusToken;
    if (!token || token.destroyed || token === clicked) return;

    try {
      const point = token.center;
      if (!CFG.panOnlyIfOffscreen || !isOnScreen(point)) {
        if (typeof canvas.animatePan === "function") {
          canvas.animatePan({ x: point.x, y: point.y, duration: 250 });
        } else if (typeof canvas.pan === "function") {
          canvas.pan({ x: point.x, y: point.y });
        }
      }
    } catch (err) {
      console.warn("Could not recenter on the player token:", err);
    }

    const restore = () => {
      try {
        if (token.destroyed) return;
        const isControlled = canvas.tokens.controlled.includes(token);
        if (!isControlled && typeof token.control === "function") {
          token.control({ releaseOthers: true });
        }
      } catch (err) {
        console.warn("Could not reselect the player token:", err);
      }
    };

    // Run after Foundry's own pointerup handler has applied token selection.
    let timer = null;
    const onUp = () => {
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setTimeout(restore, 0);
    };
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    // Fallback in case the pointerup never reaches the window.
    timer = setTimeout(onUp, 1000);
  }

  function onPointerDown(event) {
    if ((event.button ?? 0) !== 0) return; // left button only

    const token = tokenFrom(event);
    if (!token) {
      cancel(); // clicked empty canvas
      return;
    }
    if (!finish()) return; // already handled by the token listener

    const add = event.shiftKey === true;
    applyTarget(token, add);
    ui.notifications.info(`${add ? "Added target" : "Target"}: ${token.name}`);
    focusBack(token);
  }

  // Bind on the tokens themselves: the interaction manager may stop the event
  // from bubbling, so a stage-only listener would miss token clicks.
  for (const token of tokens) {
    token.on("pointerdown", onPointerDown);
    bound.push([token, "pointerdown", onPointerDown]);
  }

  // The stage also sees clicks that miss every token, which cancel the picker.
  if (canvas.stage) {
    canvas.stage.on("pointerdown", onPointerDown);
    bound.push([canvas.stage, "pointerdown", onPointerDown]);
  }

  window.addEventListener("keydown", onKeyDown, true);
  Hooks.on("canvasTearDown", onSceneChange);
  Hooks.on("canvasReady", onSceneChange);
  if (view) view.style.cursor = "crosshair";

  game[KEY] = { cancel };
  ui.notifications.info(
    "Target picker armed — click a token (Shift-click to add, Esc to cancel)."
  );
})();
