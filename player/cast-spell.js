// Foundry VTT macro (Script type) - cast one of the current user's spells.
//
// D&D 5e (dnd5e). Select your token (or have a character assigned to your user),
// run the macro, pick a spell from the list, and it is cast through the normal
// dnd5e item workflow (slot consumption, attack/save/damage cards, etc.).
//
//   • Spells are grouped by level, with a searchable list and slot counters
//   • Each row shows school, casting time, range, concentration/ritual flags,
//     unprepared state and whether a slot is available
//   • Click a row (or focus it and press Enter) to cast it; Enter in the search
//     box casts the first visible spell
//   • Asks for confirmation before casting an unprepared spell or a spell with
//     no slot left at its level or higher
//   • Works on dnd5e v2 to v5 (uses item.use(), which forwards to activities on v4+)

(async () => {
  if (!game.system || game.system.id !== "dnd5e") {
    return ui.notifications.warn("This macro is written for the D&D 5e system.");
  }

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

  function spellTags(sp, level) {
    const tags = [];
    const school = schoolText(sp);
    if (school) tags.push(`<span class="wpn-tag">${esc(school)}</span>`);
    const act = activationText(sp);
    if (act) tags.push(`<span class="wpn-tag">${esc(act)}</span>`);
    const range = rangeText(sp);
    if (range) tags.push(`<span class="wpn-tag">${esc(range)}</span>`);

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
      const search = [sp.name, school, act, range, groupTitle(level), ordinal(level)]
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

  /* ------------------------------- picker -------------------------------- */

  const chosen = await pickSpell(content);
  if (!chosen) return;

  const spell = actor.items.get(chosen);
  if (!spell) return ui.notifications.warn("That spell is no longer on the actor.");

  // dnd5e lets these casts through without asking; check with the player first.
  const spellLevel = Number(spell.system && spell.system.level) || 0;
  const warnings = [];
  if (isUnprepared(spell, spellLevel)) warnings.push("is not prepared");
  if (noSlots(spell, spellLevel)) warnings.push("has no spell slot left at its level or higher");
  if (warnings.length) {
    const ok = await confirmCast(
      "Cast anyway?",
      `<p><strong>${esc(spell.name)}</strong> ${esc(warnings.join(" and "))}. Cast it anyway?</p>`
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
    if (typeof spell.use === "function") {
      await spell.use(useConfig);
    } else if (typeof spell.roll === "function") {
      await spell.roll();
    } else {
      ui.notifications.warn("This spell cannot be used from a macro.");
    }
  } catch (err) {
    console.error(err);
    ui.notifications.error("Could not cast " + spell.name + " - see the console.");
  }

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
