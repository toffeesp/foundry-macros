/* ============================================================================
   FOUNDRY VTT MACRO — Turn guide (Starfinder 2e)

   A step-by-step window for a player's turn. The steps sit in a row at the
   top and run in order:

     1. Start   Portrait, HP / temp HP / AC / shield, conditions, and the
                number of actions this turn (3, minus slowed / stunned, plus
                quickened). Dying creatures get a Recovery check button.
     2. Target  Visible enemies sorted by distance plus your current targets.
                Click a row to target or untarget it. "Nearest" targets the
                closest enemy only.
     3. Act     Action pips (click to correct), reaction toggle, and:
                  • Strikes: one row per weapon. The attack buttons are the
                    system's own variants (MAP included); the one that matches
                    the number of attacks made this turn is highlighted. After
                    an attack, Damage / Critical buttons show on that row. ▸
                    opens the weapon's auxiliary actions (Reload, Draw, grip,
                    ...).
                  • Basic actions: Stride, Step, Take Cover, Raise a Shield,
                    Interact, Seek, Demoralize, Stand / Drop Prone, Escape.
                    Each runs the system's action macro when one exists, else
                    posts a line to chat, then spends its actions.
                  • Cast a spell (opens the sheet, then pick the cost) and
                    Other (any cost, free or reaction).
     4. End     Turn log, Post summary to chat, End turn (Combat#nextTurn, so
                the system's end-of-turn automation runs), New turn.

   Notes
     • State is per client, keyed by combatant, and resets when a new turn
       starts. Nothing is synced: the pips are a reminder, not a rule engine.
     • A cancelled attack dialog spends nothing. Basic actions spend even if
       their dialog is cancelled (the system does not report it); click a pip
       to give the action back.
     • Damage is applied from the system's damage chat card, as usual.
     • The window follows the current turn when that creature is yours (or you
       are the GM); otherwise it shows your selected token, then your assigned
       character.
     • Hidden tokens and names the token's Display Name setting hides from
       you show as "Unknown creature".

   Foundry v13 - v14. Starfinder 2e (sf2e); also runs on Pathfinder 2e.
   ========================================================================== */

(async () => {
  if (!game?.system) return;
  if (!["sf2e", "pf2e"].includes(game.system.id)) {
    ui.notifications.warn("Turn guide is built for Starfinder 2e (sf2e).");
  }

  const CFG = {
    width: 480,
    followCombatant: true,   // window follows the current turn when it is yours
    baseActions: 3,
    enemyLimit: 8,           // enemies listed in the Target step
    announceFallback: true,  // chat line when an action has no system macro
    basicActions: [
      { id: "stride", label: "Stride", cost: 1, icon: "fa-person-walking", hint: "Move up to your Speed" },
      { id: "step", label: "Step", cost: 1, icon: "fa-shoe-prints", hint: "Move 5 feet without triggering reactions" },
      { id: "take-cover", label: "Take Cover", cost: 1, icon: "fa-person-shelter", hint: "Gain greater cover, or standard cover when prone" },
      { id: "raise-a-shield", label: "Raise a Shield", cost: 1, icon: "fa-shield-halved", needs: "shield", hint: "Shield bonus to AC until your next turn" },
      { id: "interact", label: "Interact", cost: 1, icon: "fa-hand", hint: "Draw, stow, reload, open a door" },
      { id: "seek", label: "Seek", cost: 1, icon: "fa-eye", hint: "Perception check to find hidden creatures" },
      { id: "demoralize", label: "Demoralize", cost: 1, icon: "fa-face-angry", needs: "target", hint: "Intimidation against the target's Will DC" },
      { id: "stand", label: "Stand", cost: 1, icon: "fa-person-arrow-up-from-line", needs: "prone", hint: "Stand up from prone" },
      { id: "drop-prone", label: "Drop Prone", cost: 1, icon: "fa-person-falling", needs: "notProne", hint: "Fall prone (helps against ranged attacks with Take Cover)" },
      { id: "escape", label: "Escape", cost: 1, icon: "fa-unlock", needs: "held", hint: "Break free from grabbed, restrained or immobilized" }
    ]
  };

  const DIALOG_KEY = "__sf2eTurnGuideDialog";
  const STATE_KEY = "__sf2eTurnGuideStates";
  const CLICK_KEY = "__sf2eTurnGuideClickV1";
  const HOOK_KEY = "__sf2eTurnGuideHooksV1";

  const STEPS = [
    { id: "start", label: "Start", icon: "fa-flag-checkered" },
    { id: "target", label: "Target", icon: "fa-crosshairs" },
    { id: "act", label: "Act", icon: "fa-bolt" },
    { id: "end", label: "End", icon: "fa-hourglass-end" }
  ];

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const glyph = (cost) => {
    if (cost === "reaction") return "⟲";
    if (cost === "free" || cost === 0) return "◇";
    return "◆".repeat(Math.max(1, num(cost)));
  };

  let busy = false;

  /* ----------------------------- state store ------------------------------ */

  const freshState = () => ({
    step: "start",
    spent: 0,
    reaction: false,
    attacks: 0,
    log: [],
    openStrike: null,   // strike key whose auxiliary actions are shown
    lastStrike: null,   // strike key that gets the Damage / Critical buttons
    pick: null          // "cast" | "other" while the cost picker is open
  });

  const states = () => (game[STATE_KEY] ??= {});
  const getState = (key) => (states()[key] ??= freshState());

  /* ---------------------------- actor resolution --------------------------- */

  function activeEntry() {
    const combat = game.combat;
    const currentActor = combat?.started ? combat.combatant?.actor : null;
    const ownsTurn = !!currentActor && (game.user.isGM || currentActor.isOwner);
    const current = CFG.followCombatant && ownsTurn ? currentActor : null;

    const actor = current
      ?? canvas?.tokens?.controlled?.[0]?.actor
      ?? game.user.character
      ?? null;
    if (!actor) return null;

    const combatant = combat?.started
      ? (combat.combatant?.actor === actor ? combat.combatant : combat.combatants.find((c) => c.actor === actor)) ?? null
      : null;
    const token = (combatant?.tokenId ? canvas?.tokens?.get(combatant.tokenId) : null)
      ?? canvas?.tokens?.controlled?.find((t) => t.actor === actor)
      ?? actor.getActiveTokens?.()?.[0]
      ?? null;
    const key = combatant ? `c:${combatant.id}` : `a:${actor.uuid}`;
    return { actor, combatant, token, key, st: getState(key) };
  }

  /* ------------------------------- actor data ------------------------------ */

  function conditionMap(actor) {
    const list = actor?.itemTypes?.condition ?? actor?.items?.filter((i) => i.type === "condition") ?? [];
    const map = {};
    for (const c of list) {
      if (c.active === false) continue;
      const slug = c.slug ?? c.system?.slug;
      if (!slug) continue;
      const value = c.value ?? c.system?.value?.value ?? null;
      const prev = map[slug];
      if (!prev || num(value) > num(prev.value)) map[slug] = { name: c.name, value };
    }
    return map;
  }

  function budget(actor) {
    const c = conditionMap(actor);
    const notes = [];
    let max = CFG.baseActions;

    if (c.quickened) {
      max += 1;
      notes.push("Quickened: +1 action, only for the use the effect lists.");
    }
    const stunned = num(c.stunned?.value);
    const slowed = num(c.slowed?.value);
    if (stunned) notes.push(`Stunned ${stunned}: lose ${stunned} action${stunned > 1 ? "s" : ""}; stunned then drops by the same amount.`);
    if (slowed) notes.push(`Slowed ${slowed}: lose ${slowed} action${slowed > 1 ? "s" : ""}.`);
    max -= Math.max(stunned, slowed);

    const helpless = ["dying", "unconscious", "paralyzed", "petrified"].filter((s) => c[s]);
    if (helpless.length) {
      max = 0;
      notes.push(`${helpless.map((s) => c[s].name).join(", ")}: no actions.`);
    }
    if (c.prone) notes.push("Prone: Stand costs 1 action.");
    if (c.grabbed || c.restrained || c.immobilized) notes.push("Held in place: Escape costs 1 action.");
    return { max: Math.max(0, max), notes, conditions: c };
  }

  function hpOf(actor) {
    const hp = actor?.system?.attributes?.hp ?? {};
    return { value: num(hp.value), max: num(hp.max), temp: num(hp.temp) };
  }

  const acOf = (actor) => actor?.armorClass?.value ?? actor?.system?.attributes?.ac?.value ?? null;

  function shieldOf(actor) {
    const sh = actor?.attributes?.shield ?? actor?.system?.attributes?.shield ?? null;
    if (!sh?.itemId) return null;
    return { raised: !!sh.raised, hp: num(sh.hp?.value), max: num(sh.hp?.max), hardness: num(sh.hardness), broken: !!sh.broken };
  }

  const strikeKey = (s) => `${s.item?.id ?? ""}:${s.slug ?? s.label ?? ""}`;

  function strikesOf(actor) {
    const list = actor?.system?.actions ?? [];
    return list.filter((s) => s && (s.type === "strike" || s.variants) && s.visible !== false);
  }

  const findStrike = (actor, key) => strikesOf(actor).find((s) => strikeKey(s) === key) ?? null;

  const hasSpells = (actor) => (actor?.itemTypes?.spell?.length ?? 0) > 0;

  /* ------------------------------- targets -------------------------------- */

  const DISP = CONST.TOKEN_DISPOSITIONS ?? { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };
  const MODES = CONST.TOKEN_DISPLAY_MODES ?? { HOVER: 30, ALWAYS: 50 };

  function tokenName(t) {
    const doc = t?.document;
    if (!doc) return "—";
    if (game.user.isGM || doc.isOwner) return doc.name;
    if (doc.hidden || doc.disposition === DISP.SECRET) return "Unknown creature";
    const visible = doc.playersCanSeeName
      ?? (Number(doc.displayName) === MODES.HOVER || Number(doc.displayName) === MODES.ALWAYS);
    return visible ? doc.name : "Unknown creature";
  }

  function distance(a, b) {
    if (!a || !b) return null;
    try {
      if (typeof a.distanceTo === "function") return Math.round(a.distanceTo(b));
    } catch { /* fall through to the grid */ }
    const d = canvas?.grid?.measurePath?.([a.center, b.center])?.distance;
    return Number.isFinite(d) ? Math.round(d) : null;
  }

  function isEnemy(me, t) {
    const mine = me?.document?.disposition ?? DISP.FRIENDLY;
    const theirs = t.document.disposition;
    if (mine === DISP.HOSTILE) return theirs === DISP.FRIENDLY;
    return theirs === DISP.HOSTILE;
  }

  function targetRows(entry) {
    const me = entry.token;
    const targeted = new Set([...game.user.targets].map((t) => t.id));
    const rows = new Map();
    for (const t of canvas?.tokens?.placeables ?? []) {
      if (!t.actor || t === me) continue;
      const hiddenFromMe = !game.user.isGM && (t.document.hidden || !t.visible);
      if (hiddenFromMe) continue;
      const enemy = isEnemy(me, t) && hpOf(t.actor).value > 0;
      if (!enemy && !targeted.has(t.id)) continue;
      rows.set(t.id, { t, enemy, targeted: targeted.has(t.id), dist: distance(me, t) });
    }
    const list = [...rows.values()].sort((a, b) =>
      (b.targeted - a.targeted) || ((a.dist ?? 1e9) - (b.dist ?? 1e9)));
    const shown = list.filter((r) => r.targeted);
    for (const r of list) {
      if (r.targeted) continue;
      if (shown.length >= CFG.enemyLimit + targeted.size) break;
      shown.push(r);
    }
    return shown;
  }

  async function setTargets(ids) {
    const layer = canvas?.tokens;
    if (typeof layer?.setTargets === "function") return layer.setTargets(ids, { mode: "replace" });
    const want = new Set(ids);
    for (const t of layer?.placeables ?? []) {
      const on = want.has(t.id);
      if (t.isTargeted !== on) t.setTarget?.(on, { releaseOthers: false, groupSelection: true });
    }
  }

  function healthBar(actor) {
    const { value, max } = hpOf(actor);
    const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
    const fill = Math.round(pct * 10) * 10;
    const tier = value <= 0 ? "dead" : pct <= 0.25 ? "low" : pct <= 0.5 ? "mid" : "ok";
    return `<span class="tg-bar tg-${tier}"><span style="width:${fill}%"></span></span>`;
  }

  /* ------------------------------- actions -------------------------------- */

  const camel = (slug) => slug.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

  // New-style actions live in game.pf2e.actions (a Map keyed by slug); older
  // ones are functions on the same object (game.pf2e.actions.raiseAShield).
  async function runSystemAction(slug, actor, event) {
    const actions = game.pf2e?.actions;
    const modern = typeof actions?.get === "function" ? actions.get(slug) : null;
    if (typeof modern?.use === "function") {
      await modern.use({ actors: [actor], event });
      return true;
    }
    const legacy = actions?.[camel(slug)];
    if (typeof legacy === "function") {
      await legacy({ actors: [actor], event });
      return true;
    }
    return false;
  }

  async function announce(entry, label, cost) {
    if (!CFG.announceFallback) return;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: entry.actor, token: entry.token?.document }),
      content: `<p><strong>${esc(entry.actor.name)}</strong> uses <strong>${esc(label)}</strong> ${glyph(cost)}</p>`
    });
  }

  function spend(entry, cost, label) {
    const st = entry.st;
    if (cost === "reaction") {
      if (st.reaction) ui.notifications.warn("Reaction already used since your last turn.");
      st.reaction = true;
    } else if (num(cost) > 0) {
      const { max } = budget(entry.actor);
      if (st.spent + num(cost) > max) ui.notifications.warn(`${label} needs ${num(cost)} action(s); only ${Math.max(0, max - st.spent)} left.`);
      st.spent = Math.min(max, st.spent + num(cost));
    }
    st.log.push({ label, cost });
  }

  async function useBasic(entry, id, event) {
    const def = CFG.basicActions.find((a) => a.id === id);
    if (!def) return;
    const ran = await runSystemAction(def.id, entry.actor, event);
    if (!ran) await announce(entry, def.label, def.cost);
    spend(entry, def.cost, def.label);
  }

  async function rollStrike(entry, key, index, event) {
    const strike = findStrike(entry.actor, key);
    const variant = strike?.variants?.[index];
    if (!variant?.roll) return ui.notifications.warn("That attack is not available.");
    const roll = await variant.roll({ event });
    if (!roll) return;   // dialog cancelled
    entry.st.attacks += 1;
    entry.st.lastStrike = key;
    spend(entry, 1, `Strike: ${strike.label}${index ? ` (MAP ${index})` : ""}`);
  }

  async function rollDamage(entry, key, crit, event) {
    const strike = findStrike(entry.actor, key);
    const fn = crit ? strike?.critical : strike?.damage;
    if (typeof fn !== "function") return ui.notifications.warn("No damage roll for that attack.");
    await fn.call(strike, { event });
  }

  async function runAux(entry, key, index) {
    const strike = findStrike(entry.actor, key);
    const aux = strike?.auxiliaryActions?.[index];
    if (!aux?.execute) return;
    await aux.execute();
    spend(entry, aux.actions ?? 1, `${aux.label} (${strike.label})`);
  }

  async function openSpells(actor) {
    const sheet = actor.sheet;
    await sheet.render(true);
    try {
      if (typeof sheet.changeTab === "function") sheet.changeTab("spellcasting", "primary");
      else sheet.activateTab?.("spellcasting");
    } catch { /* tab names differ between sheets */ }
  }

  async function endTurn(entry) {
    const combat = game.combat;
    if (!combat) return ui.notifications.warn("No encounter is running.");
    if (!combat.started) {
      if (!game.user.isGM) return ui.notifications.warn("The GM has not started the encounter.");
      await combat.startCombat();
      return;
    }
    const cur = combat.combatant;
    const mayAdvance = game.user.isGM || cur?.isOwner || cur?.actor?.isOwner;
    if (!mayAdvance) return ui.notifications.warn("Only the creature whose turn it is can end the turn.");
    if (cur && entry.combatant && cur.id !== entry.combatant.id) {
      return ui.notifications.warn(`It is not ${entry.actor.name}'s turn.`);
    }
    await combat.nextTurn();
  }

  async function postSummary(entry) {
    const st = entry.st;
    const { max } = budget(entry.actor);
    const lines = st.log.length
      ? st.log.map((l) => `<li>${glyph(l.cost)} ${esc(l.label)}</li>`).join("")
      : "<li>No actions logged.</li>";
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: entry.actor, token: entry.token?.document }),
      content: `<p><strong>${esc(entry.actor.name)}</strong> — turn summary (${st.spent}/${max} actions${st.reaction ? ", reaction used" : ""})</p><ul>${lines}</ul>`
    });
  }

  /* ------------------------------- markup --------------------------------- */

  const STYLE = `<style>
    .sf2e-tg { display:flex; flex-direction:column; gap:8px; font-size:13px; }
    .sf2e-tg button { margin:0; line-height:1.2; }
    .sf2e-tg .tg-steps { display:flex; gap:4px; }
    .sf2e-tg .tg-steps button { flex:1; padding:4px 2px; border-radius:4px; opacity:.75; }
    .sf2e-tg .tg-steps button.tg-on { opacity:1; outline:2px solid #4fc3f7; font-weight:bold; }
    .sf2e-tg .tg-steps button.tg-done { opacity:.9; }
    .sf2e-tg .tg-steps .tg-n { display:inline-block; min-width:1.4em; border-radius:50%; background:rgba(0,0,0,.35); margin-right:3px; }
    .sf2e-tg .tg-panel { border:1px solid rgba(127,127,127,.4); border-radius:6px; padding:6px 8px; }
    .sf2e-tg h3 { margin:0 0 4px; font-size:13px; border:none; }
    .sf2e-tg .tg-head { display:flex; gap:8px; align-items:center; }
    .sf2e-tg .tg-head img { width:48px; height:48px; border:none; border-radius:4px; object-fit:cover; }
    .sf2e-tg .tg-head .tg-name { font-weight:bold; font-size:14px; }
    .sf2e-tg .tg-stats { display:flex; gap:10px; flex-wrap:wrap; }
    .sf2e-tg .tg-chips { display:flex; flex-wrap:wrap; gap:4px; }
    .sf2e-tg .tg-chip { padding:1px 6px; border-radius:10px; background:rgba(127,127,127,.25); }
    .sf2e-tg .tg-note { opacity:.8; font-size:12px; margin:2px 0; }
    .sf2e-tg .tg-warn { color:#ffb74d; }
    .sf2e-tg .tg-bar { display:inline-block; width:70px; height:6px; background:rgba(127,127,127,.35); border-radius:3px; overflow:hidden; vertical-align:middle; }
    .sf2e-tg .tg-bar span { display:block; height:100%; }
    .sf2e-tg .tg-ok span { background:#66bb6a; } .sf2e-tg .tg-mid span { background:#ffb300; }
    .sf2e-tg .tg-low span { background:#e53935; } .sf2e-tg .tg-dead span { background:#9e9e9e; }
    .sf2e-tg .tg-rows { display:flex; flex-direction:column; gap:3px; max-height:220px; overflow-y:auto; }
    .sf2e-tg .tg-row { display:flex; align-items:center; gap:6px; padding:2px 4px; border-radius:4px; }
    .sf2e-tg .tg-row.tg-sel { background:rgba(79,195,247,.18); }
    .sf2e-tg .tg-row .tg-grow { flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .sf2e-tg .tg-pips { display:flex; gap:4px; align-items:center; }
    .sf2e-tg .tg-pip { width:26px; height:26px; padding:0; font-size:15px; }
    .sf2e-tg .tg-pip.tg-used { opacity:.3; }
    .sf2e-tg .tg-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:4px; }
    .sf2e-tg .tg-grid button { padding:4px; font-size:12px; text-align:left; }
    .sf2e-tg .tg-grid .tg-cost, .sf2e-tg .tg-cost { float:right; opacity:.8; }
    .sf2e-tg .tg-variants { display:flex; gap:3px; flex-wrap:wrap; }
    .sf2e-tg .tg-variants button { padding:2px 6px; font-size:12px; width:auto; }
    .sf2e-tg .tg-variants button.tg-rec { outline:2px solid #66bb6a; font-weight:bold; }
    .sf2e-tg .tg-strike { border-bottom:1px dashed rgba(127,127,127,.3); padding:3px 0; }
    .sf2e-tg .tg-strike:last-child { border-bottom:none; }
    .sf2e-tg .tg-banner { padding:4px 8px; border-radius:4px; background:rgba(255,183,77,.2); }
    .sf2e-tg .tg-nav { display:flex; gap:6px; }
    .sf2e-tg .tg-nav button { flex:1; }
    .sf2e-tg .tg-primary { background:rgba(79,195,247,.3); font-weight:bold; }
    .sf2e-tg button:disabled { opacity:.4; cursor:not-allowed; }
  </style>`;

  const btn = (action, labelHtml, attrs = "", cls = "") =>
    `<button type="button" class="${cls}" data-tg="${action}" ${attrs}>${labelHtml}</button>`;

  function stepper(st) {
    const idx = STEPS.findIndex((s) => s.id === st.step);
    return `<div class="tg-steps">${STEPS.map((s, i) => {
      const cls = i === idx ? "tg-on" : i < idx ? "tg-done" : "";
      const mark = i < idx ? `<i class="fa-solid fa-check"></i>` : `<i class="fa-solid ${s.icon}"></i>`;
      return btn("goto", `<span class="tg-n">${i + 1}</span>${mark} ${s.label}`, `data-step="${s.id}"`, cls);
    }).join("")}</div>`;
  }

  function turnNotice(entry) {
    const combat = game.combat;
    if (!combat) return `<p class="tg-note">No encounter: practice mode, nothing is tracked by the combat tracker.</p>`;
    if (!combat.started) return `<p class="tg-note tg-warn">The encounter has not started yet.</p>`;
    if (!entry.combatant) return `<p class="tg-note tg-warn">${esc(entry.actor.name)} is not in this encounter.</p>`;
    if (combat.combatant?.id !== entry.combatant.id) {
      const cur = combat.combatant;
      const name = cur?.token?.object ? tokenName(cur.token.object) : (cur?.hidden && !game.user.isGM ? "Unknown creature" : cur?.name);
      return `<p class="tg-note tg-warn">Not your turn: ${esc(name ?? "someone")} is acting.</p>`;
    }
    return `<p class="tg-note">Round ${combat.round}: your turn.</p>`;
  }

  function startView(entry) {
    const { actor, st } = entry;
    const hp = hpOf(actor);
    const ac = acOf(actor);
    const sh = shieldOf(actor);
    const b = budget(actor);
    const conds = Object.entries(b.conditions)
      .map(([, c]) => `<span class="tg-chip">${esc(c.name)}${c.value ? ` ${c.value}` : ""}</span>`).join("");
    const dying = !!b.conditions.dying;

    return `
      <div class="tg-panel">
        <div class="tg-head">
          <img src="${esc(actor.img)}" alt="">
          <div style="flex:1">
            <div class="tg-name">${esc(actor.name)}</div>
            <div class="tg-stats">
              <span><i class="fa-solid fa-heart"></i> ${hp.value} / ${hp.max}${hp.temp ? ` (+${hp.temp} temp)` : ""}</span>
              ${ac !== null ? `<span><i class="fa-solid fa-shield"></i> AC ${ac}</span>` : ""}
              ${sh ? `<span><i class="fa-solid fa-shield-halved"></i> Shield ${sh.hp}/${sh.max}, Hardness ${sh.hardness}${sh.raised ? " · raised" : ""}${sh.broken ? " · broken" : ""}</span>` : ""}
            </div>
            ${healthBar(actor)}
          </div>
          ${btn("sheet", `<i class="fa-solid fa-id-card"></i> Sheet`, `style="width:auto"`)}
        </div>
      </div>
      ${turnNotice(entry)}
      <div class="tg-panel">
        <h3>Conditions</h3>
        ${conds ? `<div class="tg-chips">${conds}</div>` : `<p class="tg-note">None.</p>`}
      </div>
      <div class="tg-panel">
        <h3>Actions this turn: ${b.max ? glyph(b.max) : "none"} (${b.max}) + ⟲ reaction</h3>
        ${b.notes.map((n) => `<p class="tg-note">${esc(n)}</p>`).join("")}
        ${dying ? btn("recovery", `<i class="fa-solid fa-heart-pulse"></i> Roll Recovery check`, "", "tg-primary") : ""}
        <p class="tg-note">Start-of-turn effects (persistent damage, frightened, sustained effects) resolve in chat.</p>
        ${st.spent || st.log.length ? `<p class="tg-note">${st.spent} action(s) already spent this turn.</p>` : ""}
      </div>`;
  }

  function targetView(entry) {
    if (!canvas?.ready) return `<div class="tg-panel"><p class="tg-note">No scene is open.</p></div>`;
    const rows = targetRows(entry);
    const body = rows.length
      ? rows.map((r) => {
          const ac = (game.user.isGM || r.t.document.isOwner) ? acOf(r.t.actor) : null;
          return `<div class="tg-row ${r.targeted ? "tg-sel" : ""}">
            ${btn("target", `<i class="fa-solid ${r.targeted ? "fa-square-check" : "fa-square"}"></i>`, `data-id="${r.t.id}" title="Target / untarget" style="width:28px"`)}
            <span class="tg-grow" title="${esc(tokenName(r.t))}">${esc(tokenName(r.t))}${r.enemy ? "" : " <em>(not hostile)</em>"}</span>
            ${healthBar(r.t.actor)}
            ${ac !== null ? `<span class="tg-note">AC ${ac}</span>` : ""}
            <span class="tg-note">${r.dist !== null ? `${r.dist} ft` : ""}</span>
            ${btn("pan", `<i class="fa-solid fa-location-crosshairs"></i>`, `data-id="${r.t.id}" title="Pan to token" style="width:28px"`)}
          </div>`;
        }).join("")
      : `<p class="tg-note">No visible enemies. Target a token on the canvas (T) instead.</p>`;
    const count = game.user.targets.size;
    return `
      <div class="tg-panel">
        <h3>Targets (${count})
          <span style="float:right; display:flex; gap:4px">
            ${btn("nearest", "Nearest", `style="width:auto"`)}
            ${btn("clear-targets", "Clear", `style="width:auto"`)}
          </span>
        </h3>
        <div class="tg-rows">${body}</div>
        ${entry.token ? "" : `<p class="tg-note tg-warn">${esc(entry.actor.name)} has no token on this scene; distances are unknown.</p>`}
      </div>`;
  }

  function strikesPanel(entry) {
    const { actor, st } = entry;
    const strikes = strikesOf(actor);
    if (!strikes.length) return `<div class="tg-panel"><h3>Strikes</h3><p class="tg-note">No strikes on this actor.</p></div>`;
    const rec = Math.min(st.attacks, 2);
    const rows = strikes.map((s) => {
      const key = strikeKey(s);
      const ready = s.ready !== false;
      const variants = (s.variants ?? []).map((v, i) =>
        btn("strike", esc(v.label ?? `#${i + 1}`), `data-key="${esc(key)}" data-i="${i}" ${ready ? "" : "disabled"} title="${i ? `Multiple attack penalty ${i}` : "First attack"}"`, i === rec && ready ? "tg-rec" : "")
      ).join("");
      const dmg = st.lastStrike === key
        ? btn("damage", `<i class="fa-solid fa-burst"></i> Damage`, `data-key="${esc(key)}"`) + btn("critical", `<i class="fa-solid fa-star"></i> Critical`, `data-key="${esc(key)}"`)
        : "";
      const aux = s.auxiliaryActions ?? [];
      const open = st.openStrike === key;
      const auxRow = open && aux.length
        ? `<div class="tg-variants" style="margin-top:3px">${aux.map((a, i) =>
            btn("aux", `${esc(a.label)} <span class="tg-cost">${glyph(a.actions ?? 1)}</span>`, `data-key="${esc(key)}" data-i="${i}"`)).join("")}</div>`
        : "";
      return `<div class="tg-strike">
        <div class="tg-row">
          ${aux.length ? btn("toggle-aux", `<i class="fa-solid ${open ? "fa-caret-down" : "fa-caret-right"}"></i>`, `data-key="${esc(key)}" title="Reload, draw, grip, ..." style="width:24px"`) : `<span style="width:24px"></span>`}
          <img src="${esc(s.item?.img ?? s.imageUrl ?? "")}" alt="" style="width:22px;height:22px;border:none">
          <span class="tg-grow">${esc(s.label)}${ready ? "" : " <em>(not ready)</em>"}</span>
        </div>
        <div class="tg-variants" style="margin-left:30px">${variants}${dmg}</div>
        ${auxRow}
      </div>`;
    }).join("");
    return `<div class="tg-panel"><h3>Strikes <span class="tg-cost">◆ each · attacks this turn: ${st.attacks}</span></h3>${rows}</div>`;
  }

  function costPicker(st) {
    if (!st.pick) return "";
    const title = st.pick === "cast" ? "Spell cost" : "Other action cost";
    const costs = st.pick === "cast" ? [1, 2, 3] : [1, 2, 3, "free", "reaction"];
    return `<div class="tg-panel">
      <h3>${title}</h3>
      ${st.pick === "other" ? `<input type="text" class="tg-other-label" placeholder="Action name (optional)" style="margin-bottom:4px">` : ""}
      <div class="tg-variants">
        ${costs.map((c) => btn("cost", glyph(c), `data-cost="${c}"`)).join("")}
        ${btn("cancel-pick", "Cancel")}
      </div>
    </div>`;
  }

  function actView(entry) {
    const { actor, st } = entry;
    const b = budget(actor);
    const c = b.conditions;
    const held = !!(c.grabbed || c.restrained || c.immobilized);
    const pips = Array.from({ length: b.max }, (_, i) =>
      btn("pip", "◆", `data-i="${i}" title="Click to correct"`, `tg-pip ${i < st.spent ? "tg-used" : ""}`)).join("");
    const left = Math.max(0, b.max - st.spent);

    const basics = CFG.basicActions.filter((a) => {
      if (a.needs === "shield") return !!shieldOf(actor);
      if (a.needs === "prone") return !!c.prone;
      if (a.needs === "notProne") return !c.prone;
      if (a.needs === "held") return held;
      return true;
    }).map((a) => {
      const blocked = a.needs === "target" && !game.user.targets.size;
      return btn("basic", `<i class="fa-solid ${a.icon}"></i> ${esc(a.label)} <span class="tg-cost">${glyph(a.cost)}</span>`,
        `data-id="${a.id}" title="${esc(blocked ? "Target a creature first" : a.hint ?? "")}" ${blocked ? "disabled" : ""}`);
    }).join("");

    const spells = hasSpells(actor);
    const extra =
      btn("cast", `<i class="fa-solid fa-wand-magic-sparkles"></i> Cast a spell <span class="tg-cost">◆–◆◆◆</span>`, spells ? "" : `disabled title="No spells"`) +
      btn("other", `<i class="fa-solid fa-ellipsis"></i> Other <span class="tg-cost">?</span>`, `title="Any other action"`);

    const log = st.log.length
      ? st.log.map((l) => `<span class="tg-chip">${glyph(l.cost)} ${esc(l.label)}</span>`).join("")
      : `<span class="tg-note">Nothing yet.</span>`;

    return `
      ${turnNotice(entry)}
      <div class="tg-panel">
        <div class="tg-pips">
          <strong style="margin-right:4px">Actions ${left}/${b.max}</strong>${pips}
          <span style="flex:1"></span>
          ${btn("reaction", `⟲ Reaction${st.reaction ? " (used)" : ""}`, `style="width:auto" title="Click to toggle"`, st.reaction ? "tg-pip tg-used" : "")}
        </div>
        ${left === 0 ? `<p class="tg-banner" style="margin:4px 0 0">Out of actions. Roll any pending damage, then go to <strong>End</strong>.</p>` : ""}
        ${game.user.targets.size ? "" : `<p class="tg-note tg-warn" style="margin-top:4px">No target selected.</p>`}
      </div>
      ${strikesPanel(entry)}
      <div class="tg-panel">
        <h3>Basic actions</h3>
        <div class="tg-grid">${basics}${extra}</div>
      </div>
      ${costPicker(st)}
      <div class="tg-panel"><h3>This turn</h3><div class="tg-chips">${log}</div></div>`;
  }

  function endView(entry) {
    const { actor, st } = entry;
    const b = budget(actor);
    const log = st.log.length
      ? st.log.map((l) => `<div class="tg-row"><span class="tg-cost" style="float:none;min-width:3em">${glyph(l.cost)}</span><span class="tg-grow">${esc(l.label)}</span></div>`).join("")
      : `<p class="tg-note">No actions logged.</p>`;
    const unspent = Math.max(0, b.max - st.spent);
    const combat = game.combat;
    const myTurn = !!combat?.started && !!entry.combatant && combat.combatant?.id === entry.combatant.id;
    return `
      ${turnNotice(entry)}
      <div class="tg-panel">
        <h3>Turn summary: ${st.spent}/${b.max} actions${st.reaction ? ", reaction used" : ", reaction ready"}</h3>
        <div class="tg-rows">${log}</div>
        ${unspent ? `<p class="tg-note tg-warn">${unspent} action(s) left unused. Raise a Shield or Take Cover?</p>` : ""}
        <p class="tg-note">End-of-turn effects (frightened, persistent damage, durations) resolve when the turn ends.</p>
      </div>
      <div class="tg-nav">
        ${btn("post", `<i class="fa-solid fa-comment"></i> Post summary`)}
        ${btn("end-turn", `<i class="fa-solid fa-forward-step"></i> End turn`, combat?.started && !myTurn && !game.user.isGM ? "disabled" : "", "tg-primary")}
        ${btn("reset", `<i class="fa-solid fa-rotate-left"></i> New turn`, `title="Clear this turn's log and pips"`)}
      </div>`;
  }

  function content() {
    const entry = activeEntry();
    if (!entry) {
      return `${STYLE}<div class="sf2e-tg"><p>Select your token, or ask the GM to assign you a character.</p></div>`;
    }
    const { st } = entry;
    const idx = STEPS.findIndex((s) => s.id === st.step);
    const views = { start: startView, target: targetView, act: actView, end: endView };
    const nav = `<div class="tg-nav">
      ${btn("back", `<i class="fa-solid fa-arrow-left"></i> Back`, idx <= 0 ? "disabled" : "")}
      ${idx < STEPS.length - 1 ? btn("next", `Next: ${STEPS[idx + 1].label} <i class="fa-solid fa-arrow-right"></i>`, "", "tg-primary") : ""}
    </div>`;
    return `${STYLE}<div class="sf2e-tg">${stepper(st)}${views[st.step](entry)}${nav}</div>`;
  }

  /* --------------------------- window plumbing ---------------------------- */

  const dialogRoot = (app) => {
    const el = app?.element;
    return el instanceof HTMLElement ? el : el?.[0] ?? null;
  };

  const windowTitle = () => {
    const entry = activeEntry();
    return entry ? `Turn guide — ${entry.actor.name}` : "Turn guide";
  };

  function render() {
    const root = dialogRoot(game[DIALOG_KEY]);
    if (!root?.isConnected) return false;
    const body = root.querySelector(".window-content");
    if (!body) return false;
    const list = body.querySelector(".tg-rows");
    const listTop = list?.scrollTop ?? 0;
    const scrollTop = body.scrollTop;
    body.innerHTML = content();
    body.scrollTop = scrollTop;
    const newList = body.querySelector(".tg-rows");
    if (newList) newList.scrollTop = listTop;
    const title = root.querySelector(".window-title");
    if (title) title.textContent = windowTitle();
    return true;
  }

  const AppV2 = foundry.applications.api.ApplicationV2;

  class TurnGuideApp extends AppV2 {
    static DEFAULT_OPTIONS = {
      id: "sf2e-turn-guide",
      classes: ["sf2e-turn-guide"],
      tag: "div",
      window: { title: "Turn guide", icon: "fa-solid fa-list-ol", resizable: true },
      position: { width: CFG.width, height: "auto" }
    };

    get title() {
      return windowTitle();
    }

    async _renderHTML() {
      return content();
    }

    _replaceHTML(result, contentEl) {
      contentEl.innerHTML = result;
    }

    _onClose(options) {
      super._onClose?.(options);
      if (game[DIALOG_KEY] === this) game[DIALOG_KEY] = null;
    }
  }

  /* ------------------------------- clicks --------------------------------- */

  async function onClick(el, event) {
    const action = el.dataset.tg;
    const entry = activeEntry();
    if (!entry) return render();
    const { actor, st } = entry;
    const idx = STEPS.findIndex((s) => s.id === st.step);

    if (busy && !["goto", "back", "next"].includes(action)) return;
    busy = true;
    try {
      switch (action) {
        case "goto": st.step = el.dataset.step; break;
        case "back": st.step = STEPS[Math.max(0, idx - 1)].id; break;
        case "next": st.step = STEPS[Math.min(STEPS.length - 1, idx + 1)].id; break;

        case "sheet": actor.sheet?.render(true); break;
        case "recovery":
          if (typeof actor.rollRecovery === "function") await actor.rollRecovery(event);
          else ui.notifications.warn("This system version has no recovery roll.");
          break;

        case "target": {
          const ids = new Set([...game.user.targets].map((t) => t.id));
          const id = el.dataset.id;
          if (ids.has(id)) ids.delete(id); else ids.add(id);
          await setTargets([...ids]);
          break;
        }
        case "nearest": {
          const first = targetRows(entry).filter((r) => r.enemy).sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9))[0];
          if (!first) ui.notifications.info("No visible enemy.");
          else await setTargets([first.t.id]);
          break;
        }
        case "clear-targets": await setTargets([]); break;
        case "pan": {
          const t = canvas.tokens.get(el.dataset.id);
          if (t) await canvas.animatePan({ x: t.center.x, y: t.center.y });
          break;
        }

        case "pip": {
          const i = Number(el.dataset.i);
          st.spent = i < st.spent ? i : i + 1;
          break;
        }
        case "reaction": st.reaction = !st.reaction; break;

        case "strike": await rollStrike(entry, el.dataset.key, Number(el.dataset.i), event); break;
        case "damage": await rollDamage(entry, el.dataset.key, false, event); break;
        case "critical": await rollDamage(entry, el.dataset.key, true, event); break;
        case "toggle-aux": st.openStrike = st.openStrike === el.dataset.key ? null : el.dataset.key; break;
        case "aux": await runAux(entry, el.dataset.key, Number(el.dataset.i)); break;

        case "basic": await useBasic(entry, el.dataset.id, event); break;
        case "cast":
          st.pick = "cast";
          await openSpells(actor);
          break;
        case "other": st.pick = "other"; break;
        case "cancel-pick": st.pick = null; break;
        case "cost": {
          const raw = el.dataset.cost;
          const cost = raw === "free" || raw === "reaction" ? raw : Number(raw);
          const typed = el.closest(".tg-panel")?.querySelector(".tg-other-label")?.value?.trim();
          const label = st.pick === "cast" ? "Cast a spell" : (typed || "Other action");
          if (st.pick === "other") await announce(entry, label, cost);
          spend(entry, cost, label);
          st.pick = null;
          break;
        }

        case "post": await postSummary(entry); break;
        case "end-turn": await endTurn(entry); break;
        case "reset":
          states()[entry.key] = { ...freshState(), step: "start" };
          break;
      }
    } finally {
      busy = false;
    }
    render();
  }

  if (!game[CLICK_KEY]) {
    game[CLICK_KEY] = true;
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const el = target?.closest?.("[data-tg]");
      if (!el || !el.closest(".sf2e-tg") || el.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve()
        .then(() => game.__sf2eTurnGuideClick?.(el, event))
        .catch((err) => {
          busy = false;
          console.error("sf2e-turn-guide | action failed:", err);
          ui.notifications.error(`Turn guide: ${err?.message ?? err}`);
        });
    });
    // Space on a focused button would also toggle the game pause.
    document.addEventListener("keydown", (event) => {
      if (event.key !== " " && event.key !== "Enter") return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest?.(".sf2e-tg [data-tg]")) event.stopPropagation();
    }, true);
  }
  game.__sf2eTurnGuideClick = onClick;

  /* -------------------------------- hooks --------------------------------- */

  const refresh = foundry.utils.debounce(() => render(), 100);

  function onTurn(combat, changed) {
    if (!("turn" in changed) && !("round" in changed)) return refresh();
    // A creature regains its actions and its reaction when its turn starts.
    const cur = combat.combatant;
    if (cur) states()[`c:${cur.id}`] = freshState();
    refresh();
  }

  function onDeleteCombat(combat) {
    for (const c of combat.combatants ?? []) delete states()[`c:${c.id}`];
    refresh();
  }

  game.__sf2eTurnGuideRefresh = refresh;
  game.__sf2eTurnGuideOnTurn = onTurn;
  game.__sf2eTurnGuideOnDelete = onDeleteCombat;

  // Registered once; re-running the macro re-points the handlers above.
  if (!game[HOOK_KEY]) {
    game[HOOK_KEY] = true;
    Hooks.on("updateCombat", (c, ch) => game.__sf2eTurnGuideOnTurn?.(c, ch));
    Hooks.on("deleteCombat", (c) => game.__sf2eTurnGuideOnDelete?.(c));
    Hooks.on("targetToken", (u) => { if (u === game.user) game.__sf2eTurnGuideRefresh?.(); });
    Hooks.on("controlToken", () => game.__sf2eTurnGuideRefresh?.());
    Hooks.on("updateToken", () => game.__sf2eTurnGuideRefresh?.());
    Hooks.on("updateActor", () => game.__sf2eTurnGuideRefresh?.());
    for (const hook of ["createItem", "updateItem", "deleteItem"]) {
      Hooks.on(hook, () => game.__sf2eTurnGuideRefresh?.());
    }
    Hooks.on("canvasReady", () => game.__sf2eTurnGuideRefresh?.());
  }

  /* -------------------------------- open ---------------------------------- */

  const existing = game[DIALOG_KEY];
  if (dialogRoot(existing)?.isConnected) {
    if (existing.minimized) existing.maximize?.();
    existing.bringToFront?.();
    render();
    return;
  }
  const app = new TurnGuideApp();
  game[DIALOG_KEY] = app;
  try {
    await app.render({ force: true });
  } catch (err) {
    game[DIALOG_KEY] = null;
    console.error("sf2e-turn-guide | window failed:", err);
    ui.notifications.error(`Turn guide failed: ${err?.message ?? err}`);
  }
})();
