// Foundry VTT macro (Script type) - cast one of the current user's spells.
//
// D&D 5e (dnd5e) with the 2024 rules / PHB 2024 spell activities. Select your
// token (or have a character assigned to your user), run the macro, pick a
// spell from the list, check the cast options, and cast it through the normal
// dnd5e activity workflow (slot consumption, templates, concentration, effects).
//
//   • Spells are grouped by level, with a searchable list and slot counters
//   • Each row shows school, casting time, range, concentration/ritual flags,
//     the saving throw DC / spell attack bonus, the damage or healing roll at
//     the spell's own level, the upcast increase, area of effect, unprepared
//     state and slots
//   • Click a row (or focus it and press Enter) to open the Cast dialog; Enter
//     in the search box opens the first visible spell
//   • The Cast dialog picks the activity (when a spell has several), the slot
//     level it is cast at (regular or Pact Magic), and previews the area of
//     effect, the save DC, the scaled damage or healing roll, the targets and
//     the save outcome
//   • While the Cast dialog is open for an area spell, a read-only overlay of
//     the spell's template is shown on the map: move the pointer over the map
//     to preview where it would land, creatures it would catch are outlined in
//     gold and listed, and changing the activity or cast level updates the
//     overlay. Nothing is placed or spent until Cast is confirmed
//   • Casting an area spell (Fireball, Burning Hands, Lightning Bolt, ...)
//     places the system's area template on the map first: the ghost area
//     follows the cursor, tokens caught in it are outlined and listed, and
//     cancelling placement does not spend the slot. Every creature caught in
//     the placed template becomes the target for the saves and damage, and the
//     usage card records those targets so the damage tray applies each
//     creature's own save result
//   • Casting uses the chosen slot level and the system scales the spell to it:
//     damage and healing roll at that level (e.g. Fireball at 5th = 10d6)
//   • Save spells: the targets' saving throws are rolled against the caster's
//     spell DC, then the damage is rolled and linked to the cast card, so the
//     GM's system damage tray applies full damage on a failed save and half
//     (or none) on a successful one
//   • Attack spells open the attack roll dialog, then the card's Damage button
//     rolls the spell's damage at the level it was cast
//   • Multi-projectile damage spells (Magic Missile) split their darts between
//     the targeted creatures as evenly as possible (first targets take any
//     remainder) and roll each target's share on its own linked damage card;
//     a single target takes every dart. The Cast dialog previews the split
//   • Asks for confirmation before casting an unprepared spell or a spell with
//     no slot left at its level or higher
//   • Works on dnd5e v2 to v6+ (legacy item.use() fallback for old spells)

(async () => {
  if (!game.system || game.system.id !== "dnd5e") {
    return ui.notifications.warn("This macro is written for the D&D 5e system.");
  }

  const CFG = {
    autoRollSaves: true,   // save spells: roll each target's save against the spell DC after casting
    autoRollDamage: true   // save spells: roll the spell's damage at the slot level used, linked to the card
  };

  const esc = (v) => {
    const s = String(v ?? "");
    const f = foundry.utils?.escapeHTML;
    return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  };

  const titleCase = (s) => String(s ?? "").replace(/\b\w/g, (c) => c.toUpperCase());

  // ---- who is casting? ----
  // Combat master publishes the actor it is showing right before it launches
  // this macro; honour that hint only while it is fresh, so a stale hint never
  // overrides the token the user has selected since.
  function combatMasterActor() {
    const hint = game.__combatMasterActor;
    if (!hint) return null;
    if (!(Date.now() - (hint.at ?? 0) < 5000)) return null;

    // An unlinked token's actor only exists on the token; never fall back to the
    // world actor in that case, or slots would be spent on the prototype.
    if (hint.tokenUuid) return fromUuidSync(hint.tokenUuid)?.actor ?? null;
    if (hint.actorUuid) {
      const doc = fromUuidSync(hint.actorUuid);
      return doc?.documentName === "Actor" ? doc : null;
    }
    return null;
  }

  let actor = combatMasterActor();

  if (!actor) {
    const controlled = canvas?.ready ? canvas.tokens.controlled : [];
    if (controlled.length > 1) {
      return ui.notifications.warn("Select only one token to cast from.");
    }
    if (controlled.length === 1) actor = controlled[0].actor || null;
  }
  if (!actor) actor = game.user.character || null;
  if (!actor) {
    return ui.notifications.warn("Select your token (or assign a character to your user) first.");
  }
  if (!actor.isOwner) {
    return ui.notifications.warn("You do not own " + actor.name + ", so you cannot cast its spells.");
  }

  const spells = actor.items.filter((i) => i.type === "spell");
  if (!spells.length) return ui.notifications.warn(actor.name + " has no spells.");

  // ---- group by spell level ----
  const groups = {};
  for (const item of spells) {
    const level = Number(item.system && item.system.level) || 0;
    if (!groups[level]) groups[level] = [];
    groups[level].push(item);
  }

  const levels = Object.keys(groups).map(Number).sort((a, b) => a - b);

  /* ------------------------------- styles -------------------------------- */

  const style = `
    .wpn-spells {
      display: flex; flex-direction: column; gap: 8px;
      line-height: 1.3;
    }
    .wpn-spells [hidden] { display: none !important; }

    .wpn-spell-head {
      display: flex; align-items: center; gap: 10px;
      padding-bottom: 8px; border-bottom: 1px solid rgba(0, 0, 0, .12);
    }
    .wpn-spell-portrait {
      width: 40px; height: 40px; flex: 0 0 40px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .2); border-radius: 5px;
      background: rgba(0, 0, 0, .05);
    }
    .wpn-spell-actor { font-size: 1.05em; font-weight: 700; line-height: 1.2; }
    .wpn-spell-sub { font-size: .82em; opacity: .7; }

    .wpn-spell-search-wrap { position: relative; display: flex; align-items: center; }
    .wpn-spell-search-wrap i {
      position: absolute; left: 8px; font-size: .9em; opacity: .5; pointer-events: none;
    }
    .wpn-spell-search {
      width: 100%; height: auto; min-height: 2rem; line-height: normal;
      padding: 6px 8px 6px 28px;
      font: inherit; color: inherit;
      background: rgba(0, 0, 0, .05);
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
      outline: none;
    }
    .wpn-spell-search:focus {
      border-color: #7a5c2e; box-shadow: 0 0 0 2px rgba(122, 92, 46, .18);
    }

    .wpn-spell-list {
      display: flex; flex-direction: column; gap: 2px;
      /* Fixed pixel range: vh alone grows past the dialog on tall monitors. */
      max-height: clamp(220px, 46vh, 480px);
      min-height: 0; flex: 1 1 auto;
      overflow-y: auto; overflow-x: hidden;
      overscroll-behavior: contain;
      scrollbar-gutter: stable;
      scrollbar-width: thin;
      margin: 0 -4px; padding: 0 6px 2px 4px;
    }
    .wpn-spell-list::-webkit-scrollbar { width: 8px; }
    .wpn-spell-list::-webkit-scrollbar-thumb {
      background: rgba(0, 0, 0, .22); border-radius: 999px;
    }
    .wpn-spell-list::-webkit-scrollbar-track { background: transparent; }
    .wpn-spell-group { display: flex; flex-direction: column; gap: 2px; }
    .wpn-group-head {
      display: flex; align-items: center; gap: 6px;
      padding: 7px 4px 2px;
      font-size: .76em; font-weight: 600;
      text-transform: uppercase; letter-spacing: .06em; opacity: .75;
    }
    .wpn-group-head::after {
      content: ""; flex: 1 1 auto; height: 1px; background: rgba(0, 0, 0, .12);
    }
    .wpn-slot-badge {
      padding: 0 6px; border-radius: 999px;
      font-size: .95em; font-weight: 600; letter-spacing: 0; text-transform: none;
      background: rgba(0, 0, 0, .07); opacity: .9;
    }
    .wpn-slot-none { color: #b42318; }
    .wpn-slot-cantrip { opacity: .6; font-weight: 500; }

    .wpn-spell-row {
      display: flex; align-items: center; gap: 8px; width: 100%;
      /* Foundry core gives every <button> height: var(--button-size); rows need
         to grow with their two lines of content or icons overlap the text. */
      height: auto; min-height: 44px; line-height: 1.2;
      padding: 4px 6px; flex: 0 0 auto;
      font-family: inherit; font-size: inherit; text-align: left;
      color: inherit; background: transparent; cursor: pointer;
      border: 1px solid transparent; border-radius: 4px;
      transition: background .1s ease, border-color .1s ease;
    }
    .wpn-spell-row:hover { background: rgba(0, 0, 0, .055); border-color: rgba(0, 0, 0, .12); }
    .wpn-spell-row:active { background: rgba(0, 0, 0, .09); }
    .wpn-spell-row:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-spell-row.wpn-selected {
      background: rgba(122, 92, 46, .14); border-color: rgba(122, 92, 46, .45);
    }

    .wpn-spell-icon {
      flex: 0 0 34px; width: 34px; height: 34px;
      display: block; box-sizing: border-box; align-self: center;
      object-fit: cover; object-position: center;
      border-radius: 4px; overflow: hidden;
      border: 1px solid rgba(0, 0, 0, .15); background: rgba(0, 0, 0, .05);
    }
    .wpn-spell-main { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
    .wpn-spell-name {
      font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .wpn-spell-unprepared .wpn-spell-name { opacity: .7; font-style: italic; }
    .wpn-spell-tags { display: flex; flex-wrap: wrap; gap: 4px; }

    .wpn-tag {
      padding: 0 5px; border-radius: 999px;
      font-size: .72em; background: rgba(0, 0, 0, .07); opacity: .8;
    }
    .wpn-tag-warn {
      color: #8a5a00; background: rgba(176, 132, 24, .16);
      opacity: 1; font-weight: 600;
    }
    .wpn-tag-bad {
      color: #b42318; background: rgba(180, 35, 24, .12);
      opacity: 1; font-weight: 600;
    }
    .wpn-tag-save {
      color: #8a5a00; background: rgba(176, 132, 24, .16); opacity: .95;
    }
    .wpn-tag-atk {
      color: #1d4ed8; background: rgba(37, 99, 235, .12); opacity: .95;
    }
    .wpn-tag-dmg, .wpn-tag-heal {
      color: #8f2d17; background: rgba(180, 60, 30, .11); opacity: .95;
    }
    .wpn-tag-heal {
      color: #1a7f37; background: rgba(26, 127, 55, .12);
    }
    .wpn-tag-up {
      color: #1a7f37; background: rgba(26, 127, 55, .10); opacity: .95;
    }
    .wpn-tag-area {
      color: #5b21b6; background: rgba(109, 40, 217, .10); opacity: .95;
    }

    .wpn-spell-level {
      flex: 0 0 auto; align-self: center;
      padding: 1px 7px; border-radius: 999px; white-space: nowrap;
      font-size: .78em; font-weight: 600;
      background: rgba(0, 0, 0, .07); opacity: .85;
    }
    .wpn-go {
      flex: 0 0 16px; text-align: center; align-self: center;
      opacity: .35; transition: opacity .1s ease;
    }
    .wpn-spell-row:hover .wpn-go { opacity: .9; }

    .wpn-spell-hint {
      display: flex; align-items: center; gap: 5px;
      margin: 0; font-size: .8em; opacity: .65;
    }
    .wpn-spell-empty {
      margin: 6px 0 0; text-align: center;
      font-size: .85em; opacity: .65;
    }

    /* Row clicks submit the dialog themselves; keep the plumbing button out of sight. */
    button[data-action="wpn-cast-spell"],
    .wpn-spell-dialog button[data-button="cast"] { display: none !important; }

    /* Cast options dialog */
    .wpn-cast { display: flex; flex-direction: column; gap: 8px; line-height: 1.3; }
    .wpn-cast-head {
      display: flex; align-items: center; gap: 10px;
      padding-bottom: 8px; border-bottom: 1px solid rgba(0, 0, 0, .12);
    }
    .wpn-cast-name { font-size: 1.05em; font-weight: 700; line-height: 1.2; }
    .wpn-cast-meta { font-size: .82em; opacity: .7; }
    .wpn-cast-tags { display: flex; flex-wrap: wrap; gap: 4px; }
    .wpn-cast-fields { display: flex; flex-wrap: wrap; gap: 8px; }
    .wpn-cast-field {
      display: flex; flex-direction: column; gap: 3px;
      flex: 1 1 190px; min-width: 0; font-size: .82em;
    }
    .wpn-cast-field[hidden] { display: none !important; }
    .wpn-cast-field > span { font-weight: 600; opacity: .75; }
    .wpn-cast-field select {
      width: 100%; height: auto; min-height: 2rem; line-height: normal;
      padding: 4px 6px; font: inherit; font-size: 1.08em; color: inherit;
      background: rgba(0, 0, 0, .05);
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
    }
    .wpn-cast-effect {
      display: flex; flex-direction: column; gap: 4px;
      padding: 8px 10px; border-radius: 5px;
      background: rgba(0, 0, 0, .04); border: 1px solid rgba(0, 0, 0, .1);
    }
    .wpn-cast-line { display: flex; align-items: flex-start; gap: 7px; }
    .wpn-cast-line > i { width: 1em; margin-top: .2em; text-align: center; opacity: .65; flex: 0 0 1em; }
    .wpn-cast-up { font-size: .85em; opacity: .72; }
    .wpn-cast-warn { color: #8a5a00; opacity: .95; font-weight: 600; }
    .wpn-cast-targets { display: flex; align-items: flex-start; gap: 7px; font-size: .88em; }
    .wpn-cast-targets > i { width: 1em; margin-top: .2em; text-align: center; opacity: .65; flex: 0 0 1em; }
    .wpn-cast-targets-none { opacity: .72; }
    .wpn-cast-options { display: flex; flex-direction: column; gap: 4px; }
    .wpn-cast-options[hidden] { display: none !important; }
    .wpn-cast-opt { display: flex; align-items: flex-start; gap: 6px; font-size: .9em; }
    .wpn-cast-opt input { margin-top: .2em; flex: 0 0 auto; }
    .wpn-cast-opt-off { opacity: .55; }
    .wpn-cast-note { margin: 0; font-size: .85em; opacity: .72; }

    /* Live "caught in the area" hint shown while placing a template. */
    .wpn-area-hint {
      position: fixed; z-index: 10000; pointer-events: none;
      max-width: 320px; padding: 7px 10px;
      font-size: 13px; line-height: 1.35; color: #f4f1ea;
      background: rgba(24, 22, 20, .92);
      border: 1px solid rgba(255, 200, 87, .55); border-radius: 6px;
      box-shadow: 0 3px 12px rgba(0, 0, 0, .45);
    }
    .wpn-area-hint[hidden] { display: none !important; }
    .wpn-area-hint-title { font-weight: 700; }
    .wpn-area-hint-title > span { font-weight: 500; opacity: .8; }
    .wpn-area-hint-list { margin-top: 2px; }
    .wpn-area-hint-foot { margin-top: 3px; font-size: .85em; opacity: .6; }
  `;

  // Foundry v13 DialogV2 sanitizes its content string and drops inline
  // <style> blocks, which left the rows unstyled (full-size item art, no
  // layout). Inject the stylesheet into the document head once instead.
  const STYLE_ID = "wpn-cast-spell-styles";

  function installStyle(css) {
    let tag = document.getElementById(STYLE_ID);
    if (!tag) {
      tag = document.createElement("style");
      tag.id = STYLE_ID;
      document.head.appendChild(tag);
    }
    if (tag.textContent !== css) tag.textContent = css;
  }

  installStyle(style);

  /* ------------------------------ helpers -------------------------------- */

  function ordinal(n) {
    const names = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];
    return names[n] || n + "th";
  }

  // dnd5e 5.1+ stores the spellcasting method in system.method ("spell", "pact",
  // "atwill", "innate", "ritual"; may be "") and system.prepared as a number;
  // system.preparation is only a deprecated getter there, so never read it.
  // 2.x-5.0 use system.preparation.mode ("prepared", "always", "pact",
  // "atwill", "innate").
  function hasMethodField(sys) {
    return typeof sys.method === "string";
  }

  function spellMethod(sp) {
    const sys = sp.system || {};
    if (hasMethodField(sys)) return sys.method || "spell";
    return (sys.preparation && sys.preparation.mode) || "prepared";
  }

  function usesSlots(sp, level) {
    if (!level) return false;
    const method = spellMethod(sp);
    return method !== "atwill" && method !== "innate" && method !== "ritual";
  }

  function slotData() {
    return (actor.system && actor.system.spells) || {};
  }

  // Badge text for a spell level group: regular slots, plus pact slots when the
  // pact slot level can cast spells of this level.
  function slotsLeft(level) {
    const sp = slotData();
    const parts = [];
    const slot = sp["spell" + level];
    if (slot && Number(slot.max) > 0) parts.push((Number(slot.value) || 0) + "/" + slot.max);
    const pact = sp.pact;
    if (pact && Number(pact.max) > 0 && Number(pact.level) >= level) {
      parts.push((Number(pact.value) || 0) + "/" + pact.max + " pact");
    }
    return parts.length ? parts : null;
  }

  // True when any slot of this level or higher (or a pact slot of a high enough
  // level) is left, i.e. the spell can still be cast, upcast if necessary.
  function hasSlotFor(level) {
    const sp = slotData();
    for (let l = level; l <= 9; l++) {
      const slot = sp["spell" + l];
      if (slot && Number(slot.max) > 0 && Number(slot.value) > 0) return true;
    }
    const pact = sp.pact;
    return !!(pact && Number(pact.value) > 0 && Number(pact.level) >= level);
  }

  function noSlots(sp, level) {
    return usesSlots(sp, level) && !hasSlotFor(level);
  }

  // Concentration / ritual: a Set in system.properties on dnd5e 3.0+, booleans
  // in system.components on 2.x.
  function hasSpellProperty(sp, key) {
    const sys = sp.system || {};
    const props = sys.properties;
    if (props && typeof props.has === "function") return props.has(key);
    return !!(sys.components && sys.components[key]);
  }

  function groupTitle(level) {
    return level === 0 ? "Cantrips" : ordinal(level) + " level";
  }

  function activationText(sp) {
    const label = sp.labels && sp.labels.activation;
    if (typeof label === "string" && label.trim()) return label.trim();
    const act = sp.system && sp.system.activation;
    if (!act || !act.type) return "";
    return act.value ? act.value + " " + act.type : titleCase(act.type);
  }

  function rangeText(sp) {
    const label = sp.labels && sp.labels.range;
    if (typeof label === "string" && label.trim()) return label.trim();
    const range = sp.system && sp.system.range;
    if (!range) return "";
    if (range.units === "self") return "Self";
    if (range.units === "touch") return "Touch";
    if (range.units === "spec") return range.special || "Special";
    return range.value ? range.value + " " + range.units : titleCase(range.units || "");
  }

  function schoolText(sp) {
    const label = sp.labels && sp.labels.school;
    if (typeof label === "string" && label.trim()) return label.trim();
    return titleCase((sp.system && sp.system.school) || "");
  }

  function isUnprepared(sp, level) {
    if (level === 0) return false;
    const sys = sp.system || {};
    // dnd5e 5.1+: methods whose config says `prepares` ("spell" and "pact")
    // with prepared 0 (1 = prepared, 2 = always prepared).
    if (hasMethodField(sys)) {
      const canPrepare = typeof sys.canPrepare === "boolean"
        ? sys.canPrepare
        : !!CONFIG.DND5E?.spellcasting?.[sys.method]?.prepares;
      const unprepared = CONFIG.DND5E?.spellPreparationStates?.unprepared?.value ?? 0;
      return canPrepare && Number(sys.prepared) === unprepared;
    }
    const prep = sys.preparation || {};
    return prep.mode === "prepared" && !prep.prepared;
  }

  function methodTag(sp, level) {
    if (!level) return "";
    const method = spellMethod(sp);
    if (method === "atwill") return "At will";
    if (method === "innate") return "Innate";
    if (method === "pact") return "Pact";
    return "";
  }

  /* --------------------------- spell activities --------------------------- */

  // Activities the macro can run itself without the system's usage dialog. The
  // usage config is complete (chosen slot + scaling), so the system still does
  // slot consumption, scaling, templates, concentration and effect cards.
  const DIRECT_ACTIVITY_TYPES = new Set(["save", "attack", "damage", "heal"]);

  function activitiesOf(sp) {
    const acts = sp?.system?.activities;
    if (!acts) return [];
    let list = [];
    try { list = Array.from(acts); } catch { list = Object.values(acts); }
    const usable = list.filter((a) => a && a.canUse !== false);
    return (usable.length ? usable : list)
      .slice()
      .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
  }

  // A clone of the spell scaled to the given number of slot levels above its
  // own level, exactly as the system's chat-card handlers scale it. Cantrips
  // scale from the actor's character level automatically.
  function scaledActivityFor(sp, activity, scaling) {
    const inc = Math.max(0, Number(scaling) || 0);
    try {
      const clone = sp.scaledClone(inc);
      return clone?.system?.activities?.get?.(activity.id) ?? activity;
    } catch (err) {
      console.debug("cast-spell | could not scale the spell for preview:", err);
      return activity;
    }
  }

  function abilityName(key) {
    const entry = (CONFIG.DND5E?.abilities ?? {})[key];
    const raw = String(entry?.label ?? key ?? "");
    return /^[A-Z]{2,4}$/.test(raw) ? titleCase(raw) : raw;
  }

  function abilityShort(key) {
    const entry = (CONFIG.DND5E?.abilities ?? {})[key];
    const raw = String(entry?.abbreviation ?? key ?? "");
    return /^[A-Za-z]{2,4}$/.test(raw) ? raw.toUpperCase() : titleCase(raw);
  }

  // Damage / healing labels at the activity's current scaling, e.g.
  // ["8d6 Fire"] or ["2d8 + 3 Hit Points"].
  function damageLabels(activity) {
    const source = activity?.labels?.damages ?? activity?.labels?.damage;
    const list = Array.isArray(source) ? source : source ? [source] : [];
    const labels = list.map((d) => (typeof d === "string" ? d : d?.label || d?.formula || "")).filter(Boolean);
    if (labels.length) return labels;
    try {
      const cfg = activity?.getDamageConfig?.({}, { formulaOptions: { modifiers: false } });
      return (cfg?.rolls ?? []).map((r) => (r.parts ?? []).join(" + ")).filter(Boolean);
    } catch {
      return [];
    }
  }

  function saveInfo(activity) {
    const save = activity?.save;
    if (!save) return null;
    let abilities = [];
    if (typeof save.ability === "string") abilities = [save.ability];
    else { try { abilities = Array.from(save.ability ?? []); } catch { abilities = []; } }
    abilities = abilities.filter(Boolean);
    const dc = Number(save.dc?.value);
    return {
      abilities,
      dc: Number.isFinite(dc) ? dc : null,
      onSave: activity?.damage?.onSave ?? null
    };
  }

  function attackInfo(activity) {
    const toHit = activity?.labels?.toHit ?? activity?.labels?.modifier ?? "";
    const raw = activity?.attack?.type?.value ?? activity?.attack?.type ?? "";
    const kind = String(raw).toLowerCase() === "ranged" ? "Ranged"
      : String(raw).toLowerCase() === "melee" ? "Melee" : "";
    return { toHit: typeof toHit === "string" ? toHit : "", kind };
  }

  // "8d6 Fire" -> "9d6 Fire" gives "+1d6"; healing "2d8 + 3 Hit Points" -> "4d8 + 3" gives "+2d8".
  function upcastHint(sp, activity, baseLabels) {
    const level = Number(sp.system?.level) || 0;
    if (level < 1 || activity?.canScale === false) return "";
    const base = baseLabels?.[0];
    if (!base) return "";
    const next = damageLabels(scaledActivityFor(sp, activity, 1))[0];
    if (!next || next === base) return "";
    const re = /^(\d+)d(\d+)/i;
    const a = String(base).match(re);
    const b = String(next).match(re);
    if (a && b && a[2] === b[2]) {
      const delta = Number(b[1]) - Number(a[1]);
      if (delta > 0) return "+" + delta + "d" + b[2];
    }
    return next;
  }

  /* --------------------------- area of effect ----------------------------- */

  // Area template of an activity as prepared by dnd5e (e.g. Fireball's 20-foot
  // Sphere), or null when the activity has no template.
  function areaInfo(activity) {
    const tpl = activity?.target?.template;
    if (!tpl || !tpl.type) return null;
    const desc = activity?.labels?.description?.template
      || tpl.labels?.description
      || tpl.label
      || "";
    let text = typeof desc === "string" ? desc.trim() : "";
    if (!text) {
      const typeLabel = CONFIG.DND5E?.areaTargetTypes?.[tpl.type]?.label || titleCase(tpl.type);
      const size = tpl.size ? `${tpl.size}-${tpl.units || "ft"} ` : "";
      text = (size + typeLabel).trim();
    }
    return { type: tpl.type, text: text || titleCase(tpl.type), count: Number(tpl.count) || 1 };
  }

  // dnd5e 6.x places measured templates as Regions through TemplatePlacement.
  function templatePlacementApi() {
    try {
      const api = dnd5e.canvas?.TemplatePlacement;
      if (api && typeof api.fromActivity === "function") return api;
    } catch { /* older dnd5e has no TemplatePlacement */ }
    return null;
  }

  // True when this client can place a template on the current map right now.
  function canPlaceArea() {
    if (!canvas?.ready || !canvas.scene) return false;
    if (!templatePlacementApi()) return false;
    try { return game.user.can("REGION_CREATE"); } catch { return false; }
  }

  // Tokens inside any of the given regions: visible to the user, with an actor,
  // and not the caster's own token.
  function tokensInsideRegions(regions, caster) {
    const scene = regions[0]?.parent ?? canvas?.scene;
    if (!scene) return [];
    const casters = new Set();
    if (caster) {
      if (caster.id) casters.add(caster.id);
      if (caster.uuid) casters.add(caster.uuid);
    }
    const out = [];
    for (const tokenDoc of scene.tokens) {
      const tokenActor = tokenDoc.actor;
      if (!tokenActor) continue;
      if (casters.has(tokenDoc.actorId) || casters.has(tokenActor.id) || casters.has(tokenActor.uuid)) continue;
      if (!isTokenVisibleToUser(tokenDoc)) continue;
      let inside = false;
      for (const region of regions) {
        try { if (tokenDoc.testInsideRegion(region)) { inside = true; break; } } catch { /* ignore */ }
      }
      if (inside) out.push(tokenDoc);
    }
    return out;
  }

  // The template Region dnd5e creates is restricted against walls
  // (restriction: { enabled: true, type: "move" }), while Foundry's placement
  // preview is not. Rebuild the preview as the region that will be created so
  // the live "caught" list matches the final result.
  function constrainedAreaDocument(previewDoc) {
    try {
      const data = previewDoc.toObject();
      delete data._id;
      data._shapeConstraints = null;
      data.restriction = { enabled: true, type: "move" };
      data.levels = [canvas.level.id];
      const doc = new CONFIG.Region.documentClass(data, { parent: canvas.scene });
      if (typeof doc.updateShapeConstraints === "function") doc.updateShapeConstraints({ save: false });
      return doc;
    } catch (err) {
      console.debug("cast-spell | could not constrain the area preview:", err);
      return previewDoc;
    }
  }

  // Region shape for one dnd5e area template, built the same way as the
  // system's TemplatePlacement so the overlay matches the area that will be
  // placed when the spell is cast. `size` and `width` are in scene units.
  function areaShapeData({ type, size, width }) {
    const gridMultiplier = canvas.scene.grid.size / canvas.scene.grid.distance;
    const px = (Number(size) || 0) * gridMultiplier;
    const w = (Number(width) || 0) * gridMultiplier;
    const data = { x: 0, y: 0, rotation: 0, type };
    switch (type) {
      case "circle": return { ...data, radius: px };
      case "cone": return { ...data, angle: CONFIG.MeasuredTemplate?.defaults?.angle ?? 53.13, radius: px };
      case "emanation": return {
        base: {
          ...data, width: 1, height: 1, type: "token",
          shape: canvas.grid.isHexagonal ? CONST.TOKEN_SHAPES.ELLIPSE_1 : CONST.TOKEN_SHAPES.RECTANGLE_1
        },
        radius: px, type: "emanation"
      };
      case "ray":
      case "line": return { ...data, length: px, width: w, type: "line" };
      case "rect":
      case "rectangle": return { ...data, width: px, height: px, type: "rectangle" };
      case "ring": return { ...data, radius: px, outerWidth: w, innerWidth: 0 };
      default: return null;
    }
  }

  // Preview shape for the scaled activity's template, or null when it has no
  // placeable area on this map. `key` identifies the shape so the overlay is
  // only rebuilt when the activity or cast level changes the area.
  function areaPreviewShape(activity) {
    try {
      const target = activity?.target?.template ?? {};
      const templateShape = CONFIG.DND5E?.areaTargetTypes?.[target.type]?.template;
      if (!templateShape) return null;
      const convert = dnd5e.utils?.convertLength;
      if (typeof convert !== "function") return null;
      const toScene = (v) => (v === null || v === undefined || v === "") ? undefined
        : convert(Number(v), target.units, { to: canvas.scene.grid.units, legacy: false }).value;
      const shape = areaShapeData({
        type: templateShape,
        size: toScene(target.size),
        width: toScene(target.width)
      });
      if (!shape) return null;
      return { shape, attachToToken: shape.type === "emanation", key: JSON.stringify(shape) };
    } catch (err) {
      console.debug("cast-spell | could not build the area preview shape:", err);
      return null;
    }
  }

  // Read-only area overlay shown on the map while the Cast dialog is open.
  // It uses Foundry's Region placement preview (the same ghost the system
  // shows when placing the template) with confirm/skip disabled, so moving
  // the pointer previews the area and clicking the map does nothing. update()
  // rebuilds the overlay only when the area shape changes; stop() tears it
  // down without creating a Region.
  function createAreaOverlay() {
    let marker = null;
    let key = null;
    let stopHint = null;
    let restoreEdgePan = null;
    let seq = 0;

    // Foundry's Region placement pans the canvas when its pointermove runs
    // near a screen edge. The preview starts with Foundry's emulated move at
    // the last known map pointer position (which may be at an edge), and edge
    // panning while picking options in the dialog is unwanted, so disable it
    // for the lifetime of the overlay and restore it on stop.
    function suppressEdgePan() {
      try {
        const hadOwn = Object.prototype.hasOwnProperty.call(canvas, "_onDragCanvasPan");
        const previous = canvas._onDragCanvasPan;
        canvas._onDragCanvasPan = () => {};
        restoreEdgePan = () => {
          if (hadOwn) canvas._onDragCanvasPan = previous;
          else delete canvas._onDragCanvasPan;
        };
      } catch (err) {
        console.debug("cast-spell | could not pause map edge panning for the preview:", err);
      }
    }

    function restorePan() {
      if (!restoreEdgePan) return;
      const restore = restoreEdgePan;
      restoreEdgePan = null;
      try { restore(); } catch { /* ignore */ }
    }

    function stop() {
      seq++;
      key = null;
      if (stopHint) {
        try { stopHint(); } catch { /* ignore */ }
        stopHint = null;
      }
      const ctx = canvas?.regions?._placementContext;
      const same = marker && ctx?.preview?.document?.flags?.["wpn-macro"]?.castPreview === marker;
      if (same) {
        try { canvas.regions._cancelPlacement(); } catch (err) { console.debug("cast-spell | could not stop the area preview:", err); }
      }
      marker = null;
      restorePan();
    }

    function update(activity) {
      const shapeInfo = activity ? areaPreviewShape(activity) : null;
      const wantKey = shapeInfo ? shapeInfo.key : null;
      if (wantKey === key) return !!wantKey;
      stop();
      if (!shapeInfo || !canPlaceArea() || typeof canvas?.regions?.placeRegions !== "function") return false;
      const id = foundry.utils.randomID(12);
      const mySeq = ++seq;
      marker = id;
      key = wantKey;
      const regionData = {
        name: activity.item?.name ?? activity.name ?? "Area",
        color: game.user.color,
        shapes: [shapeInfo.shape],
        displayMeasurements: true,
        highlightMode: "coverage",
        levels: [canvas.level.id],
        restriction: { enabled: true, type: "move" },
        flags: {
          core: { MeasuredTemplate: true },
          "wpn-macro": { castPreview: id }
        }
      };
      try {
        suppressEdgePan();
        stopHint = startAreaPreview(activity, { preview: true });
        Promise.resolve(canvas.regions.placeRegions([regionData], {
          create: false,
          attachToToken: shapeInfo.attachToToken,
          allowRotation: true,
          // A click on the map must not confirm (or spend) anything while
          // choosing options in the dialog.
          preConfirm: () => false,
          preSkip: () => false,
          onRotate: ({ shape }) => {
            if (shape.type === "rectangle" && dnd5e.settings?.gridAlignedSquareTemplates) return false;
          }
        })).catch((err) => {
          console.debug("cast-spell | area preview stopped:", err);
        }).finally(() => {
          // Placement was ended outside stop() (for example Esc or another
          // placement taking over): drop our hint so no outline is left behind.
          if (seq === mySeq && marker === id) {
            marker = null;
            key = null;
            if (stopHint) {
              try { stopHint(); } catch { /* ignore */ }
              stopHint = null;
            }
            restorePan();
          }
        });
      } catch (err) {
        console.debug("cast-spell | could not start the area preview:", err);
        marker = null;
        key = null;
        if (stopHint) { try { stopHint(); } catch { /* ignore */ } stopHint = null; }
        restorePan();
        return false;
      }
      return true;
    }

    return { update, stop, get active() { return !!marker; } };
  }

  // A hidden token must not be auto-targeted (or revealed) for a player who
  // cannot see it. The placeable's visibility covers hidden tokens and vision.
  function isTokenVisibleToUser(tokenDoc) {
    const obj = tokenDoc.object;
    if (obj && typeof obj.isVisible === "boolean") {
      try { return obj.isVisible; } catch { /* fall through */ }
    }
    return game.user.isGM || !tokenDoc.hidden;
  }

  // Same shape as dnd5e's TargetsField.getDescriptors (not exported by the
  // system), used to record the caught tokens as the usage card's targets.
  function targetDescriptors(tokens) {
    const out = [];
    for (const tokenDoc of tokens) {
      const tokenActor = tokenDoc.actor;
      if (!tokenActor) continue;
      let ac = null;
      try {
        const statuses = tokenActor.statuses;
        if (!(statuses && typeof statuses.has === "function" && statuses.has("coverTotal"))) {
          ac = tokenActor.system?.attributes?.ac?.value ?? null;
        }
      } catch { ac = null; }
      out.push({
        actor: tokenActor.uuid,
        ac: Number.isFinite(ac) ? ac : null,
        img: tokenDoc.texture?.src,
        name: tokenDoc.name,
        token: tokenDoc.uuid
      });
    }
    return out;
  }

  // Compact tags for the picker: save DC / attack bonus, damage or healing at
  // the spell's own level, and how much it scales with a higher-level slot.
  function effectInfo(sp) {
    const activity = activitiesOf(sp)[0];
    if (!activity) return { tagsHtml: "", search: "", primary: null };
    const scaled = scaledActivityFor(sp, activity, 0);
    const tags = [];
    const words = [];
    const damages = damageLabels(scaled);

    if (activity.type === "save" || activity.save) {
      const info = saveInfo(activity);
      if (info?.abilities.length) {
        const abbr = info.abilities.map(abilityShort).join("/");
        const full = info.abilities.map(abilityName).join(" or ");
        tags.push(`<span class="wpn-tag wpn-tag-save" title="${esc(full)} saving throw${info.dc != null ? " against DC " + info.dc : ""}">${esc(abbr)} save${info.dc != null ? " · DC " + info.dc : ""}</span>`);
        words.push(full, "save", "saving throw", ...info.abilities);
      }
    } else if (activity.type === "attack") {
      const atk = attackInfo(scaled);
      tags.push(`<span class="wpn-tag wpn-tag-atk">${esc((atk.kind ? atk.kind + " " : "") + "attack" + (atk.toHit ? " " + atk.toHit : ""))}</span>`);
      words.push("attack", atk.kind, atk.toHit);
    }

    if (damages.length) {
      const text = damages.join(" + ");
      const cls = activity.type === "heal" ? "wpn-tag-heal" : "wpn-tag-dmg";
      tags.push(`<span class="wpn-tag ${cls}">${esc(text)}</span>`);
      words.push(text);
    }

    const up = upcastHint(sp, activity, damages);
    if (up) {
      tags.push(`<span class="wpn-tag wpn-tag-up" title="Scales when cast with a higher-level slot">↑ ${esc(up)}/slot</span>`);
      words.push("upcast", "higher level", up);
    }

    const area = areaInfo(scaled);
    if (area) {
      tags.push(`<span class="wpn-tag wpn-tag-area" title="Area of effect: ${esc(area.text)}">${esc(area.text)}</span>`);
      words.push(area.text, area.type, "area", "aoe", "template");
    }

    return { tagsHtml: tags.join(""), search: words.join(" "), primary: activity };
  }

  function spellTags(sp, level) {
    const tags = [];
    const school = schoolText(sp);
    if (school) tags.push(`<span class="wpn-tag">${esc(school)}</span>`);
    const act = activationText(sp);
    if (act) tags.push(`<span class="wpn-tag">${esc(act)}</span>`);
    const range = rangeText(sp);
    if (range) tags.push(`<span class="wpn-tag">${esc(range)}</span>`);

    const effect = effectInfo(sp);
    if (effect.tagsHtml) tags.push(effect.tagsHtml);

    const method = methodTag(sp, level);
    if (method) tags.push(`<span class="wpn-tag">${esc(method)}</span>`);
    if (hasSpellProperty(sp, "concentration")) tags.push(`<span class="wpn-tag wpn-tag-warn">Concentration</span>`);
    if (hasSpellProperty(sp, "ritual")) tags.push(`<span class="wpn-tag">Ritual</span>`);
    if (isUnprepared(sp, level)) tags.push(`<span class="wpn-tag wpn-tag-warn">Unprepared</span>`);
    if (noSlots(sp, level)) tags.push(`<span class="wpn-tag wpn-tag-bad">No slots</span>`);
    return tags.join("");
  }

  /* ------------------------------ markup --------------------------------- */

  const dcRaw = actor.system && actor.system.attributes && actor.system.attributes.spelldc;
  const dc = Number(dcRaw && typeof dcRaw === "object" ? dcRaw.value : dcRaw);
  const subParts = [spells.length + (spells.length === 1 ? " spell" : " spells")];
  if (Number.isFinite(dc)) subParts.push("Spell DC " + dc);

  let spellGroups = "";
  for (const level of levels) {
    const list = groups[level].slice().sort((a, b) => a.name.localeCompare(b.name));

    let badge;
    if (level === 0) {
      badge = `<span class="wpn-slot-badge wpn-slot-cantrip">At will</span>`;
    } else {
      const slots = slotsLeft(level);
      if (slots) {
        // Red only when nothing at this level or above can cast these spells.
        const empty = !hasSlotFor(level);
        const text = slots.map((s) => (s.endsWith(" pact") ? s : s + (s === "1/1" ? " slot" : " slots")))
          .join(" · ");
        badge = `<span class="wpn-slot-badge${empty ? " wpn-slot-none" : ""}">${esc(text)}</span>`;
      } else {
        badge = "";
      }
    }

    const rows = list.map((sp) => {
      const school = schoolText(sp);
      const act = activationText(sp);
      const range = rangeText(sp);
      const search = [sp.name, school, act, range, groupTitle(level), ordinal(level), effectInfo(sp).search]
        .join(" ").toLowerCase();
      const unprepared = isUnprepared(sp, level);

      return `
        <button type="button" class="wpn-spell-row${unprepared ? " wpn-spell-unprepared" : ""}"
                data-spell-id="${esc(sp.id)}" data-search="${esc(search)}"
                title="Cast ${esc(sp.name)}">
          <img class="wpn-spell-icon" src="${esc(sp.img || "icons/svg/daze.svg")}" alt="" />
          <span class="wpn-spell-main">
            <span class="wpn-spell-name">${esc(sp.name)}</span>
            <span class="wpn-spell-tags">${spellTags(sp, level)}</span>
          </span>
          <span class="wpn-spell-level">${level === 0 ? "Cantrip" : ordinal(level)}</span>
          <i class="fa-solid fa-wand-magic-sparkles wpn-go" aria-hidden="true"></i>
        </button>`;
    }).join("");

    spellGroups += `
      <div class="wpn-spell-group" data-level="${level}">
        <div class="wpn-group-head">
          <span>${esc(groupTitle(level))}</span>${badge}
        </div>
        ${rows}
      </div>`;
  }

  const content = `
    <div class="wpn-spells">
      <header class="wpn-spell-head">
        <img class="wpn-spell-portrait" src="${esc(actor.img || "icons/svg/mystery-man.svg")}" alt="" />
        <div>
          <div class="wpn-spell-actor">${esc(actor.name)}</div>
          <div class="wpn-spell-sub">${esc(subParts.join(" · "))}</div>
        </div>
      </header>

      <div class="wpn-spell-search-wrap">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <input class="wpn-spell-search" type="search" placeholder="Search spells…"
               aria-label="Search spells" autocomplete="off" autofocus />
      </div>

      <div class="wpn-spell-list">${spellGroups}</div>
      <p class="wpn-spell-empty" hidden>No spells match your search.</p>

      <p class="wpn-spell-hint">
        <i class="fa-solid fa-hand-pointer" aria-hidden="true"></i>
        Click a spell to cast it.
      </p>

      <input type="hidden" name="spell" value="" />
    </div>`;

  /* --------------------------- row interaction ---------------------------- */

  // Rows submit the dialog through the hidden "cast" button; the visible
  // button callback only reads the hidden input. This keeps the same
  // DialogV2.wait() / classic Dialog code path on every Foundry version.

  function rootOf(el) {
    return el.closest("dialog, .app, .window-app") || null;
  }

  function commitSpellRow(row) {
    const id = row && row.dataset ? row.dataset.spellId : null;
    if (!id) return;

    const root = rootOf(row);
    if (!root) return;

    const input = root.querySelector('input[name="spell"]');
    if (input) input.value = id;

    root.querySelectorAll(".wpn-spell-row.wpn-selected")
      .forEach((el) => el.classList.remove("wpn-selected"));
    row.classList.add("wpn-selected");

    const cast = root.querySelector('button[data-action="wpn-cast-spell"]')
      || root.querySelector('button[data-button="cast"]');
    if (cast) {
      cast.click();
      return;
    }

    // Last-resort fallback for DialogV2 builds that name the footer button
    // differently: submit the dialog's first footer button (the cast action).
    const footer = root.querySelector(".form-footer, .dialog-buttons");
    footer?.querySelector("button")?.click();
  }

  function filterSpellList(input) {
    const root = rootOf(input) || document;
    const query = input.value.trim().toLowerCase();
    let visible = 0;

    for (const row of root.querySelectorAll(".wpn-spell-row")) {
      const match = !query || String(row.dataset.search || "").includes(query);
      row.hidden = !match;
      if (match) visible++;
    }

    for (const group of root.querySelectorAll(".wpn-spell-group")) {
      group.hidden = !group.querySelector(".wpn-spell-row:not([hidden])");
    }

    const empty = root.querySelector(".wpn-spell-empty");
    if (empty) empty.hidden = visible > 0;
  }

  // Delegated listeners: registered once per page load, but they call handlers
  // looked up on `game` at click time, so re-running the macro after edits swaps
  // in the new behaviour without stacking listeners.
  if (!game.__wpnSpellClickV1) {
    game.__wpnSpellClickV1 = true;
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const row = target.closest("button.wpn-spell-row[data-spell-id]");
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      game.__wpnSpellCommit?.(row);
    });
  }

  if (!game.__wpnSpellInputV1) {
    game.__wpnSpellInputV1 = true;
    document.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.matches?.(".wpn-spell-search")) return;
      game.__wpnSpellFilter?.(target);
    });
  }

  // Enter in the search box would otherwise submit the dialog with no spell
  // chosen and close it. Capture phase so it runs before the dialog's own
  // Enter handling; cast the first visible row instead.
  if (!game.__wpnSpellKeyV1) {
    game.__wpnSpellKeyV1 = true;
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const target = event.target;
      if (!(target instanceof Element) || !target.matches?.(".wpn-spell-search")) return;
      event.preventDefault();
      event.stopPropagation();
      game.__wpnSpellEnter?.(target);
    }, true);
  }

  function castFirstVisible(input) {
    const root = rootOf(input);
    if (!root) return;
    const row = root.querySelector(".wpn-spell-group:not([hidden]) .wpn-spell-row:not([hidden])");
    if (row) commitSpellRow(row);
  }

  game.__wpnSpellCommit = commitSpellRow;
  game.__wpnSpellFilter = filterSpellList;
  game.__wpnSpellEnter = castFirstVisible;

  /* ----------------------------- cast dialog ------------------------------ */

  if (!game.__wpnSpellChangeV1) {
    game.__wpnSpellChangeV1 = true;
    document.addEventListener("change", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.matches?.(".wpn-cast select")) return;
      game.__wpnCastChanged?.(target);
    });
  }

  // Spell slots that can pay for this spell: regular slots of its level or
  // higher, plus a Pact Magic slot when its level is high enough.
  function slotOptionsFor(sp) {
    const level = Number(sp?.system?.level) || 0;
    const acts = activitiesOf(sp);
    const usesSlot = level > 0 && acts.some((a) => a.requiresSpellSlot);
    const result = { usesSlot, options: [] };
    if (!usesSlot) return result;
    try { if (sp.getFlag?.("dnd5e", "spellLevel")) return result; } catch { /* ignore */ }

    const data = slotData();
    const options = [];
    for (let l = level; l <= 9; l++) {
      const s = data["spell" + l];
      if (!s || Number(s.max) <= 0) continue;
      options.push({
        key: "spell" + l, level: l,
        value: Math.max(0, Number(s.value) || 0), max: Number(s.max) || 0, pact: false
      });
    }
    const pact = data.pact;
    const pactLevel = Number(pact?.level) || 0;
    if (pact && Number(pact.max) > 0 && pactLevel >= level) {
      options.push({
        key: "pact", level: pactLevel,
        value: Math.max(0, Number(pact.value) || 0), max: Number(pact.max) || 0, pact: true
      });
    }
    options.sort((a, b) => (a.level - b.level) || (Number(a.pact) - Number(b.pact)));
    // No slots at all: still let the spell be cast (after a warning) at its
    // own level, without spending a slot.
    if (!options.length) {
      options.push({ key: "spell" + level, level, value: 0, max: 0, pact: false, missing: true });
    }
    result.options = options;
    return result;
  }

  function slotOptionLabel(opt) {
    if (opt.missing) return ordinal(opt.level) + " level (no slots left)";
    const left = opt.value + "/" + opt.max;
    const where = opt.pact ? "Pact Magic " + ordinal(opt.level) + " level" : ordinal(opt.level) + " level";
    return where + " · " + left + (opt.max === 1 ? " slot" : " slots");
  }

  function castLine(icon, html) {
    return `<div class="wpn-cast-line"><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${html}</span></div>`;
  }

  function castCheckbox(name, checked, label, disabled) {
    return `<label class="wpn-cast-opt${disabled ? " wpn-cast-opt-off" : ""}">`
      + `<input type="checkbox" name="${name}"${checked ? " checked" : ""}${disabled ? " disabled" : ""} />`
      + `<span>${label}</span></label>`;
  }

  function saveOutcomeText(info) {
    if (!info) return "";
    if (info.onSave === "half") return "half damage on a successful save";
    if (info.onSave === "none") return "no damage on a successful save";
    if (info.onSave === "full") return "full damage on a successful save";
    return "";
  }

  // Targets row of the Cast dialog. Area spells target whoever is caught in the
  // template placed after Cast, so pre-targeted tokens are only informational.
  function targetsHtmlFor(targets, placeArea) {
    const list = targets ?? [];
    const names = list.map((t) => t.name || t.document?.name || "Unnamed");
    const shown = names.slice(0, 12);
    const more = names.length > shown.length ? `, +${names.length - shown.length} more` : "";
    const icon = `<i class="fa-solid fa-crosshairs" aria-hidden="true"></i>`;
    if (placeArea) {
      if (!list.length) {
        return `${icon}<span class="wpn-cast-targets-none">Area spell: move the pointer over the map to preview the area and the creatures it would catch (outlined in gold). After Cast you place the template; every creature caught inside becomes a target.</span>`;
      }
      return `${icon}<span>Area spell: move the pointer over the map to preview the area; after Cast you place the template and the creatures caught inside become the targets (currently targeted: <strong>${esc(shown.join(", "))}${more}</strong>).</span>`;
    }
    if (list.length) {
      return `${icon}<span>Targets (${list.length}): <strong>${esc(shown.join(", "))}${more}</strong></span>`;
    }
    return `${icon}<span class="wpn-cast-targets-none">No targets selected. Right-click a token and choose <em>Target</em> before casting to roll saves against it.</span>`;
  }

  function castHintText(placeArea) {
    return placeArea
      ? "Move the pointer over the map to preview the area. You place it after Cast; the spell slot is spent when you confirm it."
      : "The spell slot is spent when you click Cast.";
  }

  /* --------------------------- multi-hit spells --------------------------- */

  // Damage spells that fire several projectiles which can be spread over
  // several targets (Magic Missile's darts), so their damage has to be split
  // between the targets instead of applying one roll to all of them. The 2024
  // spell data carries the count as a labelled formula in the description,
  // e.g. `[[2 + @item.level]]{... darts}`; legacy / imported data has no
  // formula, so known spells also have a fallback count below.
  const MULTI_HIT_SPELLS = [
    { test: /magic missile/i, noun: "dart", count: ({ castLevel }) => 2 + castLevel }
  ];

  // Labelled inline formula from the spell description whose label mentions
  // darts, rays or beams: `[[2 + @item.level]]{Level ... darts}`. Returns
  // { count, noun } or null.
  function inlineInstanceFormula(sp, rollData) {
    const desc = String(sp?.system?.description?.value ?? "");
    if (!desc) return null;
    const re = /\[\[([^\[\]]+)\]\]\{([^{}]*)\}/g;
    let match;
    while ((match = re.exec(desc))) {
      const formula = match[1].trim();
      const label = match[2];
      if (!formula || formula.startsWith("/") || formula.startsWith("lookup ")) continue;
      const nounMatch = label.match(/darts?|rays?|beams?/i);
      if (!nounMatch) continue;
      try {
        const roll = new Roll(formula, rollData ?? {});
        roll.evaluateSync();
        const count = Math.floor(Number(roll.total));
        if (Number.isFinite(count) && count >= 1) {
          return { count, noun: nounMatch[0].toLowerCase().replace(/s$/, "") };
        }
      } catch (err) {
        console.debug("cast-spell | could not evaluate the projectile count formula:", err);
      }
    }
    return null;
  }

  // Number of projectiles a damage spell fires at the chosen level:
  // { count, noun, plural } or null. Only damage activities without an area
  // template qualify (an area template decides who is hit; attack spells keep
  // the system's attack-roll flow).
  function multiHitInfo(sp, activity, scaling, castLevel) {
    if (!sp || !activity || activity.type !== "damage") return null;
    if (activity.target?.template?.type) return null;
    if (!damageLabels(activity).length) return null;
    const entry = MULTI_HIT_SPELLS.find((e) => e.test.test(`${sp.system?.identifier ?? ""} ${sp.name ?? ""}`));
    let scaled = null;
    try { scaled = sp.scaledClone(scaling); } catch { scaled = null; }
    const source = scaled ?? sp;
    let rollData = {};
    try { rollData = source.getRollData?.() ?? {}; } catch { rollData = {}; }
    const inline = inlineInstanceFormula(source, rollData);
    const noun = entry?.noun ?? inline?.noun ?? "hit";
    let count = inline?.count ?? null;
    if (entry) count ??= entry.count({ castLevel, scaling });
    if (!Number.isFinite(count) || count < 1) return null;
    return { count, noun, plural: count === 1 ? noun : noun + "s" };
  }

  // Split `count` projectiles as evenly as possible across the targets; the
  // first targets take any remainder. No targets means one share holding all
  // of them (rolled together without a target).
  function splitAcrossTargets(count, targets) {
    const list = targets ?? [];
    if (!list.length) return [{ target: null, count }];
    const base = Math.floor(count / list.length);
    const extra = count % list.length;
    return list.map((target, index) => ({ target, count: base + (index < extra ? 1 : 0) }));
  }

  // "1d4 + 1 Force" for two hits -> "2d4 + 2 Force". Formulas that are not a
  // simple dice + flat bonus are shown as "2 × (...)".
  function multiplyDamageLabel(label, count) {
    if (count === 1) return label;
    const match = String(label).match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?(.*)$/i);
    if (!match) return `${count} × ${label}`;
    const dice = (match[1] === "" ? 1 : Number(match[1])) * count;
    const flat = match[4] ? Number(match[4]) * count : 0;
    return `${dice}d${match[2]}${flat ? (match[3] === "-" ? " - " : " + ") + flat : ""}${match[5] ?? ""}`;
  }

  // "2d4 + 2" style version of a raw damage formula part. Simple formulas are
  // scaled by multiplying dice and flat bonuses; anything else is repeated
  // `count` times as an additive term.
  function multiplyDamagePart(part, count) {
    if (count === 1) return part;
    const match = String(part).match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?$/i);
    if (match) {
      const dice = (match[1] === "" ? 1 : Number(match[1])) * count;
      const flat = match[4] ? Number(match[4]) * count : 0;
      return `${dice}d${match[2]}${flat ? (match[3] === "-" ? " - " : " + ") + flat : ""}`;
    }
    return Array.from({ length: count }, () => `(${part})`).join(" + ");
  }

  // Note under the damage line in the Cast dialog: how the projectiles are
  // split across the currently targeted tokens.
  function splitPreviewHtml(multi, damages, targets) {
    const label = damages[0] ?? "damage";
    const list = targets ?? [];
    const nameOf = (t) => t?.name || t?.document?.name || "Unnamed";
    const head = `<strong>${multi.count} ${esc(multi.plural)}</strong>`;
    if (!list.length) {
      return `${head} and no targets selected: rolled together as <strong>${esc(multiplyDamageLabel(label, multi.count))}</strong>. Target creatures before Cast to split them between targets.`;
    }
    if (list.length === 1) {
      return `${head} at ${esc(nameOf(list[0]))}: <strong>${esc(multiplyDamageLabel(label, multi.count))}</strong>. Damage is rolled automatically.`;
    }
    const shares = splitAcrossTargets(multi.count, list);
    const parts = shares.map(({ target, count }) => (count > 0
      ? `${esc(nameOf(target))} ×${count} (${esc(multiplyDamageLabel(label, count))})`
      : `${esc(nameOf(target))} ×0`));
    const unused = shares.filter((s) => s.count === 0).length;
    const note = unused
      ? ` ${unused === 1 ? "One target gets" : unused + " targets get"} no ${esc(multi.noun)}; target fewer creatures to hit each one.`
      : "";
    return `Split across ${list.length} targets: ${parts.join(", ")}.${note} Each target's share is rolled on its own damage card.`;
  }

  // Preview for the selected activity at the selected slot level. Returns the
  // HTML for the effect box and the auto-roll checkboxes, plus whether the
  // activity uses a spell slot.
  function castPreview(sp, activity, slotOpt, targets, keep) {
    const spellLevel = Number(sp.system?.level) || 0;
    const useSlot = !!(slotOpt && activity.requiresSpellSlot);
    const showLevel = !!(slotOpt && activity.requiresSpellSlot);
    const scaling = useSlot ? Math.max(0, slotOpt.level - spellLevel) : 0;
    const scaled = scaledActivityFor(sp, activity, scaling);
    const damages = damageLabels(scaled);
    const damageStr = damages.join(" + ");
    const castLevel = useSlot ? slotOpt.level : spellLevel;
    const nTargets = (targets ?? []).length;
    const targetWord = nTargets === 1 ? "target" : "targets";
    const type = activity.type;
    const area = areaInfo(scaled);
    const direct = DIRECT_ACTIVITY_TYPES.has(type);
    const splitDamage = multiHitInfo(sp, activity, scaling, castLevel);
    // Area templates are placed by this macro for direct activities (save,
    // attack, damage, heal); other activities place them in the system dialog.
    const placeArea = !!area && direct && canPlaceArea();

    let effectHtml = "";
    let optionsHtml = "";

    if (area) {
      const note = placeArea
        ? "Preview it on the map now by moving the pointer; after Cast, place it — creatures caught inside become the targets."
        : direct
          ? templatePlacementApi()
            ? "No map available to place it on; the cast uses your selected targets."
            : "Placed by the system after Cast; the cast uses your selected targets."
          : "Placed from the system's casting dialog.";
      effectHtml += castLine("fa-bullseye", `Area: <strong>${esc(area.text)}</strong> — ${esc(note)}`);
    }

    if (type === "save" || activity.save) {
      const info = saveInfo(activity);
      const abs = info ? info.abilities.map(abilityName).join(" or ") : "";
      if (info && info.abilities.length) {
        effectHtml += castLine("fa-shield-halved",
          `<strong>${esc(abs)} saving throw</strong> · DC <strong>${info.dc != null ? esc(info.dc) : "?"}</strong>`);
      }
      if (damageStr) {
        const outcome = saveOutcomeText(info);
        effectHtml += castLine("fa-burst",
          `<strong>${esc(damageStr)}</strong> damage${outcome ? " · " + esc(outcome) : ""}`);
      } else {
        effectHtml += castLine("fa-burst", "No damage on this activity; the saving throw decides the effect.");
      }
      if (useSlot && castLevel > spellLevel) {
        effectHtml += `<div class="wpn-cast-up">Upcast at ${esc(ordinal(castLevel))} level${damageStr ? ": rolls " + esc(damageStr) : ""}.</div>`;
      }

      const savesChecked = keep && typeof keep.rollSaves === "boolean" ? keep.rollSaves : CFG.autoRollSaves;
      const dmgChecked = keep && typeof keep.rollDamage === "boolean" ? keep.rollDamage : CFG.autoRollDamage;
      if (info && info.abilities.length === 1 && info.dc != null) {
        const who = esc(abilityName(info.abilities[0]));
        const saveLabel = placeArea
          ? `Roll ${who} saving throws for each creature caught in the area (DC ${esc(info.dc)})`
          : nTargets
            ? `Roll ${who} saving ${nTargets === 1 ? "throw" : "throws"} for ${nTargets} ${targetWord} against DC ${esc(info.dc)}`
            : `Roll ${who} saving throws against DC ${esc(info.dc)} (no targets selected)`;
        optionsHtml += castCheckbox("rollSaves", savesChecked, saveLabel, nTargets === 0 && !placeArea);
      } else if (info && info.abilities.length > 1) {
        optionsHtml += `<p class="wpn-cast-note">This spell offers more than one saving throw — use the save button on the spell card.</p>`;
      }
      if (damages.length) {
        optionsHtml += castCheckbox("rollDamage", dmgChecked,
          `Roll ${esc(damageStr)} damage after the save${nTargets === 1 ? "" : "s"}`, false);
      }
    } else if (type === "attack") {
      const atk = attackInfo(scaled);
      effectHtml += castLine("fa-sword",
        `${esc((atk.kind ? atk.kind + " " : "") + "spell attack")}${atk.toHit ? " <strong>" + esc(atk.toHit) + "</strong>" : ""}`
        + (damageStr ? ` · <strong>${esc(damageStr)}</strong> damage` : ""));
      const castNote = useSlot && castLevel > spellLevel
        ? `The attack roll opens after Cast. The card's Damage button rolls ${esc(damageStr || "damage")} at the level cast (${esc(ordinal(castLevel))}).`
        : "The attack roll opens after Cast; roll damage from the spell card.";
      effectHtml += `<div class="wpn-cast-up">${castNote}</div>`;
    } else if (type === "heal") {
      effectHtml += castLine("fa-heart",
        `Heals <strong>${esc(damageStr || "—")}</strong>${useSlot && castLevel > spellLevel ? " at " + esc(ordinal(castLevel)) + " level" : ""}`);
      effectHtml += `<div class="wpn-cast-up">Healing is rolled automatically at the level cast.</div>`;
    } else if (type === "damage") {
      const perHit = splitDamage
        ? ` per ${esc(splitDamage.noun)} · <strong>${splitDamage.count} ${esc(splitDamage.plural)}</strong>`
        : "";
      effectHtml += castLine("fa-burst",
        `Deals <strong>${esc(damageStr || "—")}</strong>${perHit}${useSlot && castLevel > spellLevel ? " at " + esc(ordinal(castLevel)) + " level" : ""}`);
      if (splitDamage) {
        effectHtml += `<div class="wpn-cast-up">${splitPreviewHtml(splitDamage, damages, targets)}</div>`;
      } else {
        effectHtml += `<div class="wpn-cast-up">Damage is rolled automatically at the level cast.</div>`;
      }
    } else {
      effectHtml += castLine("fa-wand-magic-sparkles",
        "No attack roll, saving throw, or damage. The system's casting dialog opens for this activity.");
    }

    // Some spells add targets or attacks when upcast instead of changing
    // their damage formula (Magic Missile's darts, Scorching Ray's rays). Say
    // so plainly instead of letting an unchanged formula look like a bug.
    // Split damage spells (Magic Missile) already show their extra darts above
    // and roll them automatically, so they do not need this warning.
    if (useSlot && castLevel > spellLevel && damageStr && !splitDamage
        && damageStr === damageLabels(scaledActivityFor(sp, activity, 0)).join(" + ")) {
      effectHtml += `<div class="wpn-cast-up wpn-cast-warn">The ${type === "heal" ? "healing" : "damage"} roll (${esc(damageStr)}) is the same at ${esc(ordinal(castLevel))} level: this spell's data adds targets or attacks when upcast rather than changing the formula. Roll any extra missiles or rays separately.</div>`;
    }

    return {
      effectHtml,
      optionsHtml,
      showLevel,
      placeArea,
      previewAreaActivity: placeArea ? scaled : null,
      targetsHtml: targetsHtmlFor(targets, placeArea),
      hint: castHintText(placeArea)
    };
  }

  function refreshCastDialog(input) {
    const state = game.__wpnCastState;
    if (!state) return;
    const root = rootOf(input);
    if (!root) return;
    const activityId = root.querySelector('select[name="activity"]')?.value || state.acts[0]?.id || "";
    const activity = state.acts.find((a) => a.id === activityId) ?? state.acts[0];
    if (!activity) return;
    const levelKey = root.querySelector('select[name="level"]')?.value || null;
    const slotOpt = state.slotInfo.options.find((o) => o.key === levelKey)
      ?? state.slotInfo.options.find((o) => o.value > 0)
      ?? state.slotInfo.options[0] ?? null;
    const keep = {
      rollSaves: root.querySelector('input[name="rollSaves"]')?.checked,
      rollDamage: root.querySelector('input[name="rollDamage"]')?.checked
    };
    const view = castPreview(state.spell, activity, slotOpt, state.targets, keep);
    const effectEl = root.querySelector(".wpn-cast-effect");
    const optionsEl = root.querySelector(".wpn-cast-options");
    const levelField = root.querySelector('[data-cast-field="level"]');
    const targetsEl = root.querySelector(".wpn-cast-targets");
    const hintEl = root.querySelector("[data-cast-hint-text]");
    if (effectEl) effectEl.innerHTML = view.effectHtml;
    if (optionsEl) {
      optionsEl.innerHTML = view.optionsHtml;
      optionsEl.hidden = !view.optionsHtml;
    }
    if (levelField) levelField.hidden = !view.showLevel;
    if (targetsEl) targetsEl.innerHTML = view.targetsHtml;
    if (hintEl) hintEl.textContent = view.hint;
    // Refresh the read-only map overlay for the newly chosen activity/level.
    state.overlay?.update(view.previewAreaActivity);
  }

  function openCastDialog(content, title) {
    const read = (root) => {
      // HTMLFormElement has numeric indices for its controls, so only unwrap a
      // jQuery object (v11 Dialog) and never index a form or dialog element.
      const el = root?.querySelector ? root : (root?.[0] ?? root);
      if (!el?.querySelector) return null;
      return {
        activityId: el.querySelector('select[name="activity"]')?.value || null,
        slotKey: el.querySelector('select[name="level"]')?.value || null,
        rollSaves: el.querySelector('input[name="rollSaves"]')?.checked === true,
        rollDamage: el.querySelector('input[name="rollDamage"]')?.checked === true
      };
    };
    const api = foundry.applications && foundry.applications.api;
    const DV2 = api && api.DialogV2;

    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title, resizable: true },
        position: { width: 560 },
        content,
        buttons: [
          {
            action: "wpn-cast-now",
            label: "Cast",
            default: true,
            callback: function (event, button, dialog) {
              return read(button?.form || dialog?.element || dialog);
            }
          },
          { action: "cancel", label: "Cancel", callback: function () { return null; } }
        ],
        rejectClose: false
      });
    }

    return new Promise((resolve) => {
      new Dialog({
        title,
        content,
        buttons: {
          cast: { label: "Cast", callback: function (root) { resolve(read(root)); } },
          cancel: { label: "Cancel", callback: function () { resolve(null); } }
        },
        default: "cast",
        close: function () { resolve(null); },
        render: function (html) {
          html.find('select[name="activity"], select[name="level"]').trigger("focus");
        }
      }, {
        classes: ["dialog", "wpn-spell-dialog", "wpn-cast-dialog"],
        width: 560,
        resizable: true
      }).render(true);
    });
  }

  async function chooseSpellCast(sp) {
    const acts = activitiesOf(sp);
    if (!acts.length) return null;

    const spellLevel = Number(sp.system.level) || 0;
    const slotInfo = slotOptionsFor(sp);
    const targets = Array.from(game.user.targets ?? []);
    const defaultSlot = slotInfo.options.find((o) => o.value > 0) ?? slotInfo.options[0] ?? null;
    const activity = acts[0];
    const view = castPreview(sp, activity, defaultSlot, targets, null);

    // Shared dialog pieces
    const metaParts = [];
    metaParts.push(spellLevel === 0 ? "Cantrip" : ordinal(spellLevel) + "-level");
    const school = schoolText(sp);
    if (school) metaParts.push(school);
    const act = activationText(sp);
    if (act) metaParts.push(act);
    const range = rangeText(sp);
    if (range) metaParts.push(range);

    const tagParts = [];
    const method = methodTag(sp, spellLevel);
    if (method) tagParts.push(`<span class="wpn-tag">${esc(method)}</span>`);
    if (hasSpellProperty(sp, "concentration")) tagParts.push(`<span class="wpn-tag wpn-tag-warn">Concentration</span>`);
    if (hasSpellProperty(sp, "ritual")) tagParts.push(`<span class="wpn-tag">Ritual</span>`);
    if (isUnprepared(sp, spellLevel)) tagParts.push(`<span class="wpn-tag wpn-tag-warn">Unprepared</span>`);
    if (noSlots(sp, spellLevel)) tagParts.push(`<span class="wpn-tag wpn-tag-bad">No slots</span>`);

    const activityField = acts.length > 1 ? `
        <label class="wpn-cast-field">
          <span>Activity</span>
          <select name="activity">
            ${acts.map((a) => {
              const label = a.name || titleCase(a.type || "use");
              return `<option value="${esc(a.id)}">${esc(label)}</option>`;
            }).join("")}
          </select>
        </label>` : "";

    const levelField = slotInfo.usesSlot ? `
        <label class="wpn-cast-field" data-cast-field="level"${view.showLevel ? "" : " hidden"}>
          <span>Cast at level</span>
          <select name="level">
            ${slotInfo.options.map((o) => `<option value="${esc(o.key)}"${defaultSlot && o.key === defaultSlot.key ? " selected" : ""}>${esc(slotOptionLabel(o))}</option>`).join("")}
          </select>
        </label>` : "";

    const fields = activityField || levelField
      ? `<div class="wpn-cast-fields">${activityField}${levelField}</div>`
      : "";

    const content = `
      <div class="wpn-cast wpn-cast-dialog">
        <header class="wpn-cast-head">
          <img class="wpn-spell-icon" src="${esc(sp.img || "icons/svg/daze.svg")}" alt="" />
          <div>
            <div class="wpn-cast-name">${esc(sp.name)}</div>
            <div class="wpn-cast-meta">${esc(metaParts.join(" · "))}</div>
          </div>
        </header>
        ${tagParts.length ? `<div class="wpn-cast-tags">${tagParts.join("")}</div>` : ""}
        ${fields}
        <div class="wpn-cast-effect">${view.effectHtml}</div>
        <div class="wpn-cast-targets">${view.targetsHtml}</div>
        <div class="wpn-cast-options"${view.optionsHtml ? "" : " hidden"}>${view.optionsHtml}</div>
        <p class="wpn-spell-hint">
          <i class="fa-solid fa-hand-pointer" aria-hidden="true"></i>
          <span data-cast-hint-text>${esc(view.hint)}</span>
        </p>
      </div>`;

    // Read-only area overlay on the map while the dialog is open (no-op for
    // spells without an area or when this client cannot place templates).
    const overlay = createAreaOverlay();
    overlay.update(view.previewAreaActivity);

    game.__wpnCastState = { spell: sp, acts, slotInfo, spellLevel, targets, overlay };
    game.__wpnCastChanged = refreshCastDialog;
    try {
      const result = await openCastDialog(content, "Cast " + sp.name);
      // DialogV2 resolves a Cancel button to its action string ("cancel")
      // because null callbacks fall back to the action name.
      return result && typeof result === "object" ? result : null;
    } finally {
      delete game.__wpnCastChanged;
      // Tear down the overlay before casting starts (the real placement then
      // opens its own template placement) or before the dialog is dismissed.
      overlay.stop();
      game.__wpnCastState = null;
    }
  }

  /* ------------------------------ resolution ------------------------------ */

  // Resolve the targets recorded on the usage card. Unlinked tokens keep their
  // synthetic actor because the token document is resolved first.
  function targetsFromMessage(message) {
    const out = [];
    const seen = new Set();
    for (const desc of message.system?.targets ?? []) {
      const key = desc?.token ?? desc?.actor ?? null;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let tokenDoc = null;
      let actor = null;
      if (desc.token) {
        try {
          const doc = fromUuidSync(desc.token, { strict: false });
          if (doc?.documentName === "Token") tokenDoc = doc;
        } catch { /* ignore */ }
      }
      actor = tokenDoc?.actor ?? null;
      if (!actor && desc.actor) {
        try {
          const doc = fromUuidSync(desc.actor, { strict: false });
          if (doc?.documentName === "Actor") actor = doc;
        } catch { /* ignore */ }
      }
      if (!actor) continue;
      out.push({ tokenDoc, actor });
    }
    return out;
  }

  // Roll the spell's damage (or healing) with a scaled clone of the activity,
  // linked to the usage card as origin so dnd5e's damage tray can match save
  // outcomes and show half / no damage for successful saves. configure:false
  // skips the extra roll dialog: the cast level was already chosen.
  async function rollLinkedDamage(sp, activity, message, scaling) {
    let damageActivity = null;
    try { damageActivity = message.getAssociatedActivity?.({ scaled: true }) ?? null; } catch { /* ignore */ }
    if (!damageActivity) damageActivity = scaledActivityFor(sp, activity, scaling);
    if (!damageLabels(damageActivity).length || typeof damageActivity.rollDamage !== "function") return null;
    const rolls = await damageActivity.rollDamage(
      {},
      { configure: false },
      { data: { system: { targets: message.system.targets ?? [], origin: message.id } } }
    );
    const roll = Array.isArray(rolls) ? rolls[0] : rolls;
    return roll ? { total: roll.total, formula: roll.formula } : null;
  }

  // One damage card for a multi-hit spell's share on a single target: the
  // scaled activity's formula is multiplied by `count` (the number of darts /
  // hits that land on this target) and only this target is recorded on the
  // card, so dnd5e's damage tray applies the roll to that target alone.
  async function rollLinkedDamageShare(sp, damageActivity, message, descriptor, count) {
    const targets = descriptor ? [descriptor] : [];
    let rolls;
    if (count === 1) {
      rolls = await damageActivity.rollDamage(
        {},
        { configure: false },
        { data: { system: { targets, origin: message.id } } }
      );
    } else {
      rolls = await rollMultipliedDamage(sp, damageActivity, message, targets, count);
    }
    const list = Array.isArray(rolls) ? rolls : rolls ? [rolls] : [];
    if (!list.length) return null;
    const total = list.reduce((sum, roll) => sum + (Number(roll.total) || 0), 0);
    const formula = list.map((roll) => roll.formula).join(" + ");
    return { total, formula };
  }

  // Roll the scaled damage activity with every formula part multiplied
  // `count` times, using the same dnd5e damage-roll pipeline as
  // Activity#rollDamage but without the configuration dialog and with a
  // restricted target list. Older data models without the 5.x/6.x damage
  // config API fall back to rolling the base formula `count` times.
  async function rollMultipliedDamage(sp, damageActivity, message, targets, count) {
    const DamageRoll = CONFIG.Dice?.DamageRoll;
    const rollBaseRepeatedly = async () => {
      const out = [];
      for (let i = 0; i < count; i++) {
        const rolls = await damageActivity.rollDamage(
          {},
          { configure: false },
          { data: { system: { targets, origin: message.id } } }
        );
        const list = Array.isArray(rolls) ? rolls : rolls ? [rolls] : [];
        out.push(...list);
      }
      return out;
    };
    if (typeof damageActivity.getDamageConfig !== "function" || typeof DamageRoll?.build !== "function") {
      return rollBaseRepeatedly();
    }
    try {
      const rollConfig = damageActivity.getDamageConfig({});
      rollConfig.hookNames = [...(rollConfig.hookNames ?? []), "damage"];
      rollConfig.subject = damageActivity;
      for (const rollCfg of rollConfig.rolls ?? []) {
        rollCfg.parts = (rollCfg.parts ?? []).map((part) => multiplyDamagePart(part, count));
      }
      const dialogConfig = {
        configure: false,
        options: {
          buildConfig: typeof damageActivity._buildDamageConfig === "function"
            ? damageActivity._buildDamageConfig.bind(damageActivity)
            : undefined,
          position: { top: null, left: window.innerWidth - 710 },
          window: {
            title: damageActivity.damageFlavor ?? "Damage Roll",
            subtitle: damageActivity.item?.name,
            icon: damageActivity.item?.img
          }
        }
      };
      const messageConfig = {
        create: true,
        data: {
          flavor: `${damageActivity.item?.name ?? sp.name} - ${damageActivity.damageFlavor ?? "Damage Roll"}`,
          speaker: ChatMessage.getSpeaker({ actor: damageActivity.actor ?? sp.actor }),
          system: {
            ...(damageActivity.messageSources ?? {}),
            targets,
            origin: message.id
          },
          type: "damage"
        }
      };
      const rolls = await DamageRoll.build(rollConfig, dialogConfig, messageConfig);
      if (!rolls?.length) return [];
      Hooks.callAll("dnd5e.rollDamage", rolls, { subject: damageActivity });
      Hooks.callAll("dnd5e.rollDamageV2", rolls, { subject: damageActivity });
      return rolls;
    } catch (err) {
      console.warn("cast-spell | multiplied damage roll failed, rolling the base formula instead:", err);
      return rollBaseRepeatedly();
    }
  }

  // Multi-hit damage spell (Magic Missile): split the projectiles across the
  // targets recorded on the usage card and roll each target's share on its own
  // damage card, linked to the usage card as origin.
  async function rollSplitDamage(sp, activity, message, scaling, multi) {
    let damageActivity = null;
    try { damageActivity = message.getAssociatedActivity?.({ scaled: true }) ?? null; } catch { /* ignore */ }
    if (!damageActivity) damageActivity = scaledActivityFor(sp, activity, scaling);
    if (!damageLabels(damageActivity).length || typeof damageActivity.rollDamage !== "function") return null;
    const shares = splitAcrossTargets(multi.count, message.system?.targets ?? []);
    const results = [];
    for (const { target, count } of shares) {
      if (count <= 0) continue;
      try {
        const rolled = await rollLinkedDamageShare(sp, damageActivity, message, target, count);
        if (!rolled) continue;
        results.push({ name: target?.name ?? null, count, ...rolled });
      } catch (err) {
        console.error("cast-spell | damage roll failed for " + (target?.name ?? sp.name) + ":", err);
      }
    }
    return results.length ? { count: multi.count, noun: multi.noun, plural: multi.plural, shares: results } : null;
  }

  // Save spell: roll each target's saving throw against the caster's spell DC,
  // then roll the spell's damage at the cast level. Both rolls are linked to
  // the usage card (origin), so dnd5e's damage tray applies half / none to
  // targets whose save succeeded.
  async function resolveSaveSpell(sp, activity, message, opts) {
    const save = saveInfo(activity);
    const targets = targetsFromMessage(message);
    const result = { saved: [], failed: [], skipped: 0, damage: null };
    const ability = save?.abilities?.length === 1 ? save.abilities[0] : null;
    const dc = save?.dc ?? null;

    if (opts.rollSaves && ability && dc != null && targets.length) {
      for (const { tokenDoc, actor } of targets) {
        if (typeof actor.rollSavingThrow !== "function") { result.skipped += 1; continue; }
        let speaker;
        try { speaker = ChatMessage.getSpeaker({ actor, scene: tokenDoc?.parent ?? canvas?.scene ?? null, token: tokenDoc }); }
        catch { speaker = ChatMessage.getSpeaker({ actor }); }
        try {
          const rolls = await actor.rollSavingThrow(
            { ability, target: dc },
            { configure: false },
            {
              data: {
                flavor: abilityName(ability) + " Saving Throw · DC " + dc,
                speaker,
                system: { ...activity.messageSources, origin: message.id }
              }
            }
          );
          const roll = Array.isArray(rolls) ? rolls[0] : rolls;
          if (!roll) { result.skipped += 1; continue; }
          const passed = roll.isSuccess === true
            || (roll.isSuccess === undefined && Number(roll.total) >= Number(dc));
          const name = tokenDoc?.name ?? actor.name;
          if (passed) result.saved.push(name);
          else result.failed.push(name);
        } catch (err) {
          console.error("cast-spell | saving throw failed for " + (actor?.name ?? "target") + ":", err);
          result.skipped += 1;
        }
      }
    }

    if (opts.rollDamage) {
      try {
        result.damage = await rollLinkedDamage(sp, activity, message, opts.scaling);
      } catch (err) {
        console.error("cast-spell | damage roll failed for " + sp.name + ":", err);
        ui.notifications.error("Could not roll damage for " + sp.name + " - see the console.");
      }
    }

    const parts = [];
    if (opts.rollSaves && ability && dc != null) {
      if (targets.length) {
        const who = [];
        if (result.saved.length) who.push("passed: " + result.saved.join(", "));
        if (result.failed.length) who.push("failed: " + result.failed.join(", "));
        parts.push("DC " + dc + " " + abilityName(ability) + " save — " + (who.join("; ") || "no saves rolled"));
        if (result.skipped) parts.push(result.skipped + " save(s) skipped");
      } else {
        parts.push("DC " + dc + " " + abilityName(ability) + " save — " + (opts.area ? "no creatures in the area" : "no targets selected"));
      }
    }
    if (result.damage) parts.push(result.damage.total + " damage (" + result.damage.formula + ")");
    if (parts.length) {
      ui.notifications.info(sp.name + (opts.castLevel ? " (" + ordinal(opts.castLevel) + " level)" : "") + ": " + parts.join(" · "));
    }
    return result;
  }

  /* --------------------------- area placement ----------------------------- */

  // Floating "who is caught" hint and token outlines shown while the player
  // moves the template preview over the map. With `preview` the hint describes
  // the read-only overlay shown in the Cast dialog instead of placement. Stops
  // when stop() is called.
  function startAreaPreview(activity, { preview = false } = {}) {
    const area = areaInfo(activity);
    const title = activity?.item?.name || activity?.name || "";
    let tip = null;
    let timer = 0;
    let lastEvent = null;
    const highlights = new Map();

    const removeHighlight = (id) => {
      const g = highlights.get(id);
      if (!g) return;
      highlights.delete(id);
      try { g.parent?.removeChild(g); g.destroy(); } catch { /* ignore */ }
    };

    function clearHighlights() {
      for (const id of Array.from(highlights.keys())) removeHighlight(id);
    }

    function addHighlight(tokenDoc) {
      if (highlights.has(tokenDoc.id)) return;
      const obj = tokenDoc.object;
      if (!obj || typeof obj.addChild !== "function") return;
      try {
        const size = typeof obj.document?.getSize === "function" ? obj.document.getSize() : { width: 0, height: 0 };
        const w = Number(obj.w) || size.width || 0;
        const h = Number(obj.h) || size.height || 0;
        if (!w || !h) return;
        const g = new PIXI.Graphics();
        if (g.eventMode !== undefined) g.eventMode = "none";
        const pad = 3;
        if (typeof g.lineStyle === "function") {
          g.lineStyle(5, 0xffc857, 0.95);
          g.drawRoundedRect(-pad, -pad, w + pad * 2, h + pad * 2, 10);
        } else if (typeof g.roundRect === "function") {
          g.roundRect(-pad, -pad, w + pad * 2, h + pad * 2, 10).stroke({ width: 5, color: 0xffc857, alpha: 0.95 });
        } else {
          return;
        }
        g.__wpnAreaHighlight = true;
        obj.addChild(g);
        highlights.set(tokenDoc.id, g);
      } catch (err) {
        console.debug("cast-spell | could not highlight a token:", err);
      }
    }

    function update() {
      const ctx = canvas?.regions?._placementContext;
      const previewDoc = ctx?.preview?.document ?? null;
      if (!previewDoc) {
        clearHighlights();
        if (tip) tip.hidden = true;
        return;
      }
      let caught = [];
      try {
        caught = tokensInsideRegions([constrainedAreaDocument(previewDoc)], actor);
      } catch { caught = []; }
      const caughtIds = new Set(caught.map((t) => t.id));
      for (const id of Array.from(highlights.keys())) {
        if (!caughtIds.has(id)) removeHighlight(id);
      }
      for (const tokenDoc of caught) addHighlight(tokenDoc);

      if (!tip) {
        tip = document.createElement("div");
        tip.className = preview ? "wpn-area-hint wpn-area-hint-preview" : "wpn-area-hint";
        tip.hidden = true;
        document.body.appendChild(tip);
      }
      if (lastEvent) {
        const x = Math.min(Math.max(8, window.innerWidth - 340), Math.max(8, lastEvent.clientX + 18));
        const y = Math.min(Math.max(8, window.innerHeight - 120), Math.max(8, lastEvent.clientY + 18));
        tip.style.left = x + "px";
        tip.style.top = y + "px";
      }
      const counts = new Map();
      for (const tokenDoc of caught) counts.set(tokenDoc.name, (counts.get(tokenDoc.name) ?? 0) + 1);
      const list = Array.from(counts.entries()).map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(", ");
      const caughtLabel = preview ? "Would catch:" : "Caught:";
      const noneLabel = preview ? "Would catch no creatures" : "No creatures caught";
      const foot = preview
        ? "Area preview · nothing is placed yet"
        : "Left-click to place · Right-click to cancel";
      tip.innerHTML = `<div class="wpn-area-hint-title">${esc(title)}${area ? ` <span>· ${esc(area.text)}</span>` : ""}</div>`
        + `<div class="wpn-area-hint-list">${caught.length ? `${caughtLabel} <strong>${esc(list)}</strong>` : noneLabel}</div>`
        + `<div class="wpn-area-hint-foot">${esc(foot)}</div>`;
      // In preview mode the dialog is also under the pointer: only float the
      // hint while the pointer is actually over the map.
      const overCanvas = !preview || lastEvent?.target instanceof HTMLCanvasElement;
      tip.hidden = !overCanvas;
    }

    function schedule() {
      if (timer) return;
      timer = window.setTimeout(() => { timer = 0; update(); }, 0);
    }
    function onPointerMove(event) { lastEvent = event; schedule(); }
    function onPointerDown(event) { lastEvent = event; schedule(); window.setTimeout(schedule, 40); }

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    schedule();

    return function stop() {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      if (timer) window.clearTimeout(timer);
      timer = 0;
      clearHighlights();
      if (tip) { tip.remove(); tip = null; }
    };
  }

  // Place the activity's area template through dnd5e's own TemplatePlacement
  // API (the same call the system makes during activity.use) and collect the
  // tokens caught in it. Returns { status: "placed", regions, tokens },
  // { status: "cancelled" } or { status: "error" }.
  async function placeAreaTemplate(sp, activity, scaled) {
    const api = templatePlacementApi();
    if (!api) return { status: "error" };
    const stopPreview = startAreaPreview(activity);
    try {
      const regions = await api.fromActivity(scaled);
      if (!regions || !regions.length) return { status: "cancelled" };
      const tokens = tokensInsideRegions(regions, actor);
      return { status: "placed", regions, tokens };
    } catch (err) {
      console.error("cast-spell | template placement failed for " + sp.name + ":", err);
      ui.notifications.error("Could not place the area for " + sp.name + " - see the console.");
      return { status: "error" };
    } finally {
      stopPreview();
    }
  }

  // Make sure the usage card records exactly the creatures caught in the area,
  // so the system's damage tray offers them and applies each target's own save
  // outcome. The targets are already passed when the card is created; this is
  // only a safety net.
  async function syncUsageTargets(message, descriptors) {
    if (!message?.id || !Array.isArray(descriptors)) return;
    const have = (message.system?.targets ?? []).map((t) => t?.token ?? null);
    const want = descriptors.map((t) => t?.token ?? null);
    if (have.length === want.length && have.every((v, i) => v === want[i])) return;
    try {
      await message.update({ "system.targets": descriptors });
    } catch (err) {
      console.warn("cast-spell | could not update the usage card targets:", err);
    }
  }

  async function castChosenSpell(sp, choice) {
    const acts = activitiesOf(sp);
    if (!acts.length) return legacyCast(sp);
    const activity = acts.find((a) => a.id === choice?.activityId) ?? acts[0];
    if (!activity) return;

    const spellLevel = Number(sp.system?.level) || 0;
    const slotInfo = slotOptionsFor(sp);
    const slotOpt = slotInfo.options.find((o) => o.key === choice?.slotKey)
      ?? slotInfo.options.find((o) => o.value > 0)
      ?? slotInfo.options[0] ?? null;
    const useSlot = !!(slotInfo.usesSlot && activity.requiresSpellSlot && slotOpt);
    const spendSlot = useSlot && !slotOpt.missing && slotOpt.value > 0;
    const scaling = useSlot ? Math.max(0, slotOpt.level - spellLevel) : 0;
    const castLevel = useSlot ? slotOpt.level : spellLevel;
    const direct = DIRECT_ACTIVITY_TYPES.has(activity.type);
    const scaled = scaledActivityFor(sp, activity, scaling);
    const area = areaInfo(scaled);
    const multi = multiHitInfo(sp, activity, scaling, castLevel);

    // dnd5e lets these casts through without asking; check with the player first.
    const warnings = [];
    if (isUnprepared(sp, spellLevel)) warnings.push("is not prepared");
    if (useSlot && !spendSlot) {
      warnings.push("has no " + ordinal(slotOpt.level) + "-level spell slot left");
    } else if (usesSlots(sp, spellLevel) && !hasSlotFor(spellLevel)) {
      warnings.push("has no spell slot left at its level or higher");
    }
    if (warnings.length) {
      const ok = await confirmCast(
        "Cast anyway?",
        `<p><strong>${esc(sp.name)}</strong> ${esc(warnings.join(" and "))}. Cast it anyway?</p>`
      );
      if (!ok) return;
    }

    // Area template: place it through the system's TemplatePlacement API before
    // the cast, so cancelling placement does not spend the slot. Direct
    // activities then skip the system's own template prompt.
    let placed = null;
    if (direct && area && canPlaceArea()) {
      placed = await placeAreaTemplate(sp, activity, scaled);
      if (placed.status === "cancelled") {
        ui.notifications.info(sp.name + " was not cast — no area was placed.");
        return;
      }
    }
    const areaPlaced = placed?.status === "placed";
    const caughtDescriptors = areaPlaced ? targetDescriptors(placed.tokens) : null;

    const usage = {};
    if (useSlot) {
      usage.spell = { slot: slotOpt.key };
      usage.scaling = scaling;
      // Casting without a slot left is a GM override: keep the chosen cast
      // level for scaling, but do not try to spend a slot the actor lacks.
      if (!spendSlot) usage.consume = { spellSlot: false };
    }
    if (direct && area && templatePlacementApi()) {
      // The macro already placed the template (or there is no map to place it
      // on); stop activity.use from prompting for a second one.
      usage.create = { measuredTemplate: false };
    }
    // Damage and healing activities normally pop the system's roll dialog
    // after the usage card. We roll the scaled damage/healing ourselves
    // without that extra confirmation (attack rolls keep their dialog).
    const autoFollowUp = activity.type === "damage" || activity.type === "heal";
    if (autoFollowUp) usage.subsequentActions = false;

    if (!direct) {
      // Utility, summon, check, etc.: the system's own usage dialog covers any
      // extra configuration; our chosen slot and scaling are already in usage.
      if (typeof activity.use !== "function") return legacyCast(sp);
      try {
        await activity.use(usage, {}, {});
      } catch (err) {
        console.error(err);
        ui.notifications.error("Could not cast " + sp.name + " - see the console.");
      }
      return;
    }

    let results;
    try {
      // configure:false skips the system usage dialog: the cast level was
      // chosen in our dialog, and the complete usage config is passed above.
      // The usage card records the creatures caught in the area as targets.
      const messageConfig = caughtDescriptors
        ? { data: { system: { targets: caughtDescriptors } } }
        : {};
      results = await activity.use(usage, { configure: false }, messageConfig);
    } catch (err) {
      console.error(err);
      ui.notifications.error("Could not cast " + sp.name + " - see the console.");
      return;
    }

    const message = results?.message;
    if (!message || !message.id) return;
    if (caughtDescriptors) await syncUsageTargets(message, caughtDescriptors);

    if (activity.type === "save") {
      await resolveSaveSpell(sp, activity, message, {
        scaling,
        castLevel,
        area: areaPlaced,
        rollSaves: choice?.rollSaves === true,
        rollDamage: choice?.rollDamage === true
      });
    } else if (autoFollowUp) {
      try {
        const levelNote = useSlot && castLevel !== spellLevel ? " (" + ordinal(castLevel) + " level)" : "";
        if (multi) {
          // Multi-hit damage spell (Magic Missile): one damage card per target
          // with that target's share of the darts.
          const split = await rollSplitDamage(sp, activity, message, scaling, multi);
          if (split) {
            const head = split.count + " " + (split.count === 1 ? split.noun : split.plural);
            const parts = split.shares.map((share) => (share.name
              ? `${share.name} ${share.total} (${share.formula})`
              : `${share.total} damage (${share.formula})`));
            const noTargets = split.shares.length === 1 && !split.shares[0].name ? " — no targets selected" : "";
            ui.notifications.info(`${sp.name}${levelNote}: ${head} — ${parts.join(" · ")}${noTargets}`);
          } else {
            ui.notifications.error("Could not roll damage for " + sp.name + " - see the console.");
          }
        } else {
          const rolled = await rollLinkedDamage(sp, activity, message, scaling);
          if (rolled) {
            ui.notifications.info(
              sp.name + levelNote
              + ": " + rolled.total + (activity.type === "heal" ? " healing" : " damage")
              + " (" + rolled.formula + ")"
            );
          }
        }
      } catch (err) {
        console.error("cast-spell | roll failed for " + sp.name + ":", err);
        ui.notifications.error("Could not roll " + sp.name + " - see the console.");
      }
    }
  }

  async function legacyCast(sp) {
    const spellLevel = Number(sp.system && sp.system.level) || 0;
    const warnings = [];
    if (isUnprepared(sp, spellLevel)) warnings.push("is not prepared");
    if (noSlots(sp, spellLevel)) warnings.push("has no spell slot left at its level or higher");
    if (warnings.length) {
      const ok = await confirmCast(
        "Cast anyway?",
        `<p><strong>${esc(sp.name)}</strong> ${esc(warnings.join(" and "))}. Cast it anyway?</p>`
      );
      if (!ok) return;
    }

    // dnd5e 4.x changed Item5e#use to (config, dialog, message) and warns unless
    // config.legacy is false; 5.x removed the legacy path, 2.x/3.x take
    // (config, options). Only 4.x gets the flag.
    const newer = (v) => (foundry.utils?.isNewerVersion
      ? foundry.utils.isNewerVersion(game.system.version, v)
      : parseFloat(game.system.version) > parseFloat(v));
    const useConfig = newer("3.99") && !newer("4.99") ? { legacy: false } : {};

    try {
      if (typeof sp.use === "function") {
        await sp.use(useConfig);
      } else if (typeof sp.roll === "function") {
        await sp.roll();
      } else {
        ui.notifications.warn("This spell cannot be used from a macro.");
      }
    } catch (err) {
      console.error(err);
      ui.notifications.error("Could not cast " + sp.name + " - see the console.");
    }
  }

  /* ------------------------------- picker -------------------------------- */

  const chosen = await pickSpell(content);
  // DialogV2 resolves its Close button to the action string "cancel".
  if (!chosen || chosen === "cancel") return;

  const spell = actor.items.get(chosen);
  if (!spell) return ui.notifications.warn("That spell is no longer on the actor.");

  // Spells without activities (dnd5e 2.x/3.x or homebrew items) use the legacy
  // system workflow; everything else goes through the Cast dialog.
  if (!activitiesOf(spell).length) {
    await legacyCast(spell);
    return;
  }

  const choice = await chooseSpellCast(spell);
  if (!choice) return;
  await castChosenSpell(spell, choice);

  // ---- yes/no confirmation (DialogV2 on v12+, classic Dialog on v11) ----
  async function confirmCast(title, html) {
    const DV2 = foundry.applications?.api?.DialogV2;
    try {
      if (DV2 && typeof DV2.confirm === "function") {
        return !!(await DV2.confirm({ window: { title }, content: html, rejectClose: false }));
      }
      return !!(await Dialog.confirm({ title, content: html, defaultYes: false }));
    } catch (err) {
      return false;
    }
  }

  // ---- spell picker (DialogV2 on v12+, classic Dialog on v11) ----
  function pickSpell(content) {
    const api = foundry.applications && foundry.applications.api;
    const DV2 = api && api.DialogV2;

    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: "Cast a spell", resizable: true },
        position: { width: 560 },
        content: content,
        buttons: [
          {
            action: "wpn-cast-spell",
            label: "Cast",
            callback: function (event, button, dialog) {
              // v12 passes the dialog's element, v13+ the DialogV2 instance.
              const root = button?.form || dialog?.element || dialog;
              const sel = root?.querySelector?.('input[name="spell"]');
              return sel && sel.value ? sel.value : null;
            }
          },
          { action: "cancel", label: "Close", callback: function () { return null; } }
        ],
        rejectClose: false
      });
    }

    return new Promise((resolve) => {
      new Dialog({
        title: "Cast a spell",
        content: content,
        buttons: {
          cast: {
            label: "Cast",
            callback: function (root) {
              const sel = root.find('input[name="spell"]');
              resolve(sel && sel.length ? (sel.val() || null) : null);
            }
          },
          close: { label: "Close", callback: function () { resolve(null); } }
        },
        close: function () { resolve(null); },
        render: function (html) {
          html.find(".wpn-spell-search").trigger("focus");
        }
      }, {
        classes: ["dialog", "wpn-spell-dialog"],
        width: 560,
        resizable: true
      }).render(true);
    });
  }
})();
