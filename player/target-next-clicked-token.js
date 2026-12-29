/**
 * Foundry VTT — "Target the next token you click"
 *
 * Type: Script macro
 *
 * Run the macro, then click a token: that token becomes your target and the
 * picker switches itself off.
 *
 *   • Shift-click  → start a multi-target selection: the clicked token is added
 *     and the picker stays armed. Click more tokens to add or remove them;
 *     right-click, Enter, Esc or clicking empty canvas finishes.
 *   • Combat master's "Pick multiple" button arms the same multi-target mode
 *     straight away (every click toggles a target).
 *   • After the pick, the view snaps back to the token you had selected when
 *     you armed the macro (your character), so you can carry on from there
 *     (set CFG.panOnlyIfOffscreen to pan only when that token is off-screen).
 *     In multi-target mode the previous token selection is restored after each
 *     click and the view is not moved.
 *   • Click empty canvas, press Esc, right-click, change scene, or re-run the
 *     macro → cancel (or finish, once multi-target mode is active).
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

  // Combat master publishes its hint right before it runs this macro; `multi`
  // makes the "Pick multiple" button open the picker in multi-target mode.
  const hint = game.__combatMasterActor;
  const hintActive = !!hint && Date.now() - (hint.at ?? 0) < 5000;
  let multi = hintActive && hint.multi === true;

  // The token the view (and, if needed, control) returns to after a single pick.
  const focusToken = findFocusToken();
  // In multi-target mode every click is a target toggle, so restore whatever
  // was selected before instead of letting the clicked token take over.
  const initialControlled = [...(canvas.tokens.controlled ?? [])];
  const TokenClass = CONFIG.Token?.objectClass ?? null;

  const bound = [];
  const handled = new WeakSet();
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
    window.removeEventListener("contextmenu", onContextMenu, true);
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

  function finishMulti() {
    if (!finish()) return;
    const n = game.user.targets?.size ?? 0;
    ui.notifications.info(
      n
        ? `Targeting finished — ${n} target${n === 1 ? "" : "s"}.`
        : "Targeting finished — no targets."
    );
  }

  function isTyping(event) {
    const el = event.target;
    return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ""));
  }

  function onKeyDown(event) {
    if (isTyping(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (multi) finishMulti();
      else cancel();
      return;
    }
    if (event.key === "Enter" && multi) {
      event.preventDefault();
      event.stopPropagation();
      finishMulti();
    }
  }

  function onContextMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    if (multi) finishMulti();
    else cancel();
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

  // mode: "replace" | "acquire" (add) | "release" (remove)
  function applyTarget(token, mode = "replace") {
    if (typeof canvas.tokens.setTargets === "function") {
      canvas.tokens.setTargets([token.id], { mode });
    } else {
      token.setTarget(mode !== "release", { releaseOthers: mode === "replace" });
    }
  }

  function isTargeted(token) {
    return Array.from(game.user.targets ?? []).some((t) => t.id === token.id);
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

    afterPointerUp(restore);
  }

  // Run `fn` after Foundry's own pointerup handler has applied token selection.
  function afterPointerUp(fn) {
    let timer = null;
    const onUp = () => {
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setTimeout(fn, 0);
    };
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    // Fallback in case the pointerup never reaches the window.
    timer = setTimeout(onUp, 1000);
  }

  // Multi-target mode: keep clicking without changing the selected/controlled
  // tokens (Combat master follows the controlled token). Shift-clicking makes
  // Foundry add the clicked token to the selection, so restore only when the
  // selection actually differs, and always release the extras.
  function restoreSelectionSoon() {
    afterPointerUp(async () => {
      try {
        const live = initialControlled.filter((t) => t && !t.destroyed);
        if (!live.length) {
          canvas.tokens?.releaseAll?.();
          return;
        }
        const current = canvas.tokens.controlled ?? [];
        const same = current.length === live.length && live.every((t) => current.includes(t));
        if (same) return;
        let first = true;
        for (const token of live) {
          if (typeof token.control !== "function") continue;
          await token.control({ releaseOthers: first });
          first = false;
        }
      } catch (err) {
        console.warn("Could not restore the token selection:", err);
      }
    });
  }

  function announceTargets() {
    const names = Array.from(game.user.targets ?? []).map((t) => t.name);
    if (names.length) {
      ui.notifications.info(
        `Targets (${names.length}): ${names.join(", ")} — click more tokens, right-click or Enter to finish.`
      );
    } else {
      ui.notifications.info("No targets — click a token to add it, Esc to finish.");
    }
  }

  function toggleToken(token) {
    applyTarget(token, isTargeted(token) ? "release" : "acquire");
    restoreSelectionSoon();
    announceTargets();
  }

  function onPointerDown(event) {
    if ((event.button ?? 0) !== 0) return; // left button only
    // A token's pointerdown bubbles to the stage; handle each DOM event once.
    // PIXI may reuse its wrapper object, so key on the native DOM event.
    const key = event.nativeEvent ?? event;
    if (handled.has(key)) return;
    handled.add(key);

    const token = tokenFrom(event);
    if (!token) {
      if (multi) finishMulti(); // clicked empty canvas: keep what was picked
      else cancel();
      return;
    }

    if (multi) {
      toggleToken(token);
      return;
    }

    if (event.shiftKey === true) {
      // Shift-click starts a multi-target selection and stays armed.
      multi = true;
      if (!isTargeted(token)) applyTarget(token, "acquire");
      restoreSelectionSoon();
      announceTargets();
      return;
    }

    if (!finish()) return; // already handled by the token listener
    applyTarget(token, "replace");
    ui.notifications.info(`Target: ${token.name}`);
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
  window.addEventListener("contextmenu", onContextMenu, true);
  Hooks.on("canvasTearDown", onSceneChange);
  Hooks.on("canvasReady", onSceneChange);
  if (view) view.style.cursor = "crosshair";

  game[KEY] = { cancel };
  if (multi) {
    ui.notifications.info(
      "Multi-target picker armed — click tokens to add or remove targets, right-click or Enter to finish."
    );
  } else {
    ui.notifications.info(
      "Target picker armed — click a token (Shift-click to pick several, Esc to cancel)."
    );
  }
})();
