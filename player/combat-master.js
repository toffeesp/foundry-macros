/* ============================================================================
   FOUNDRY VTT MACRO — Combat master (D&D 5e)

   One window for a player's whole turn:

     • Action economy tracker: action / bonus action / reaction / free object
       interaction / movement, with automatic movement measurement and an
       automatic reset when a combatant's turn begins.
      • Available panel: each Action / Bonus / Reaction box shows how many
        options are left, and the tabs below list them: features with uses
        left, plus standard actions (Dash, Dodge, ... ;
        Cunning Action adds bonus Dash / Disengage / Hide; Opportunity Attack is always
        listed). Other weapons are rolled from the Attack tile (the
        weapon picker), which also lists the Unarmed Strike. The Use tab lists
        objects to use (consumables in stock, equipped gear, tools) with their
        cost. Spells are not listed: use the Cast tile (under Movement).
        Bonus-action Martial Arts strikes (monks) are listed under Bonus.
        Click an option to use it.
     • Header: portrait, hit points (value / max, temp HP, bar, ±1 buttons;
       GM and owners only) and a button that opens the character sheet.
     • Target panel: this user's current targets, with distance from the
       window's token, disposition, a health bar without numbers, and AC for
       the GM and owners. Click a
       target to pan to it, ✕ to stop targeting it.
     • Features panel: limited-use features (Second Wind, Action Surge, Rage,
       Channel Divinity, Ki / Focus points, ...) with uses left and recovery.
       "Use" runs the system's own item workflow (uses are spent, healing and
       chat cards happen as on the sheet) and marks the matching action /
       bonus / reaction slot. Click a pip, or the -/+ buttons, to fix uses.
       Spell slots (levels 1-9 and Pact Magic) are tracked in the same panel.
     • Death saving throws: at 0 HP a character gets a death-save panel with
       success / failure marks, a roll button (the system's own rollDeathSave,
       so nat 1 / nat 20 and stabilising follow the 5e rules) and a clear button.
     • Conditions panel: active conditions / effects on the window's creature.
       Conditions stored by the condition helpers carry a per-turn note (for
       example "End of turn · WIS save · DC 14", from the effect text and the
       caster's spell save DC). When the turn changes, end-of-turn notes for
       the ending creature and start-of-turn / action notes for the new one are
       announced (GM and owners only; CFG.conditionReminders).
     • Automatic slots: in a started encounter, using a spell, feature, item
       or weapon (sheet, Cast tile, Features panel, weapon-attack-damage.js)
       marks its Action / Bonus / Reaction slot; opportunity attacks mark the
       Reaction. Read from chat messages, so every client agrees.
     • Turn control: "End turn" advances the combat tracker (Combat#nextTurn),
       so turn hooks and modules fire normally. Starts the encounter if needed.
     • Launchers for the other player macros, run by name from the macro
       directory: weapon attack, cast spell and saving throw, plus built-in
       Skill and Ability check tiles. The target picker is the "Pick target"
       button in the Target panel at the top.
       The opportunity-attack watcher is not a tile: the GM switches it on by
       running opportunity-attacks.js directly.

   Setup
     • Create a Script macro for each companion file, using the file name as
       the macro name (or edit CFG.macroNames below to match your names).
       attack        weapon-attack-damage.js
       cast          cast-spell.js
       save          roll-saving-throw.js  (built-in fallback if it is missing)
       target        target-next-clicked-token.js (-lite copy also accepted)
     • Create this macro as a Script macro too. Keep it in the hotbar.
     • Shortcut: a GM can run GM/install-combat-macros.js once instead. It
       creates every missing macro above with the right name and lets players
       run them.

   Notes
     • State lives in game.__actionTrackerStates, keyed by combatant, so the
       standalone action-tracker script can be run later without losing data.
     • This macro owns the tracker's hooks. Running action-tracker afterwards
       re-points the same handlers; do not run both windows at once.
     • Movement is measured on every client, so the GM and the player see the
       same numbers: on v13+ from the moveToken hook (the measured path,
       including Ctrl+Z undo), on v11/v12 from updateToken (a straight line
       from the last known position).
     • The window follows the turn only when that creature belongs to you (or
       you are the GM); otherwise it shows your selected token. Right before
       running a companion macro it selects that token and publishes the actor
       in game.__combatMasterActor (valid for 5 seconds), so the attack and cast
       macros use the same creature this window names. Hotbar runs are not
       affected.
     • End turn follows core's own rule: a GM may always advance, and a player
       may advance while their own creature has the turn. Starting the
       encounter needs a GM. The combat document has no ownership field, so a
       player can never be granted OWNER on it.
     • Run end-combat.js (GM) to close the encounter; deleting it (or its
       reset flag, when the encounter is kept) clears slots and movement on
       every client that has this window open.
     • Hidden combatants, and tokens whose Display Name setting hides the name
       from you, show as "Unknown creature" to players and in chat.
     • The window is an ApplicationV2 on Foundry v12+ and a classic Dialog on
       v11.

   Foundry v11 - v14. D&D 5e.
   ========================================================================== */

(async () => {
  if (!game?.system) return;
  if (game.system.id !== "dnd5e") {
    ui.notifications.warn("Combat master is tuned for D&D 5e.");
  }

  const CFG = {
    width: 520,
    followCombatant: true,      // window follows the current turn
    trackMovement: true,        // subtract token movement from the budget
    autoReset: true,            // refresh slots when a combatant's turn starts
    announce: "notification",   // turn change: "notification" | "chat" | "none"
    whisperGM: false,           // chat mode only
    deathSaveTypes: ["character"], // actor types that get the death-save panel
    featureTypes: ["feat"],     // item types listed in the Features panel
    featureFilter: "limited",   // "limited" = only features with uses; "active" = also any action/bonus/reaction feature
    autoMarkSlots: true,        // mark action / bonus / reaction when a spell, feature, item or attack is used in combat
    conditionReminders: true,   // announce end / start-of-turn condition notes when the turn changes
    // Standard actions offered in the Action tab (clicking one marks the slot).
    // "Use an Object" is left out: the Use tab lists the objects themselves.
    standardActions: ["Dash", "Disengage", "Dodge", "Help", "Hide", "Ready", "Search"],
    announceStandard: true,     // post "X takes the Dodge action." to chat
    macroNames: {
      attack: ["weapon-attack-damage", "Weapon Attack & Damage", "Attack"],
      cast: ["cast-spell", "Cast a spell", "Cast Spell"],
      save: [
        "roll-saving-throw",
        "Roll Saving Throw",
        "Saving Throw",
        "saving-throw",
        "roll-saving-throws",
        "Saving Throws",
        "Roll Save",
        "Save"
      ],
      target: [
        "target-next-clicked-token",
        "Target Next Clicked Token",
        "target-next-clicked-token-lite"
      ]
    },
    // Macros no tile may run, even through a loose name match ("Opportunity
    // Attacks" holds "attack"). The GM runs the opportunity watcher directly.
    reservedMacroNames: ["opportunity-attacks", "Opportunity Attacks"]
  };

  const DIALOG_KEY = "__combatMasterDialog";
  const STATE_KEY = "__actionTrackerStates";
  const POS_KEY = "__tokenPosCache";           // shared with action-tracker.js
  const CLICK_KEY = "__combatMasterClickV2";
  const KEY_KEY = "__combatMasterKeyV1";
  const ACTOR_KEY = "__combatMasterActor";     // shared with companion macros
  const HOOK_KEY = "__actionTrackerHooksV1";   // shared with action-tracker.js
  const HOOK_KEY_V2 = "__actionTrackerHooksV2"; // shared with action-tracker.js

  // Bumped whenever the window code changes, so check-combat-master.js can
  // tell a fresh paste from a stale one.
  game.__combatMasterVersion = "2027-01-02";

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };
  const normalize = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/* ===== conditions + per-turn notes (shared block) =========================
   Keep this block identical in cast-spell.js, weapon-attack-damage.js,
   combat-master.js and apply-condition-next-token.js. It reads the spell /
   feature effects, works out whether a condition needs a save or check per
   turn (from the effect text, e.g. "[[/save ability=wis]] at the end of each
   of its turns"), applies conditions to actors, stores the note on the applied
   effect as flags.world.conditionNote (the "world" flag scope works with and
   without the module enabled), relays applications the user cannot make to
   the GM, and draws the condition picker dialog.
   ========================================================================== */
const FM_ID = "world";
const FM_NOTE = "conditionNote";
const FM_ABILITY_NAMES = {
  str: "Strength", dex: "Dexterity", con: "Constitution",
  int: "Intelligence", wis: "Wisdom", cha: "Charisma"
};
const FM_SKILL_NAMES = {
  acr: "Acrobatics", ani: "Animal Handling", arc: "Arcana", ath: "Athletics",
  dec: "Deception", his: "History", ins: "Insight", itm: "Intimidation",
  inv: "Investigation", med: "Medicine", nat: "Nature", prc: "Perception",
  prf: "Performance", per: "Persuasion", rel: "Religion", slt: "Sleight of Hand",
  ste: "Stealth", sur: "Survival"
};
const FM_WHEN_LABEL = { end: "End of turn", start: "Start of turn", action: "Action", turn: "Each turn", special: "Special" };

const fmEsc = (v) => {
  const s = String(v ?? "");
  const f = foundry.utils?.escapeHTML;
  return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
};

/* ------------------------------ note parsing ----------------------------- */

function fmPlainText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6])>/gi, ". ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;|&rsquo;|&#8217;/gi, "'")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function fmParseEnricher(inner) {
  const out = {};
  for (const part of String(inner ?? "").trim().split(/\s+/)) {
    const m = part.match(/^([a-zA-Z]+)=(.+)$/);
    if (m) out[m[1].toLowerCase()] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

function fmSentenceAround(text, index) {
  const before = text.slice(0, Math.max(0, index));
  let start = Math.max(before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "));
  start = start < 0 ? 0 : start + 2;
  const after = text.slice(Math.max(0, index));
  const m = after.search(/[.!?](?:\s|$)/);
  const end = m < 0 ? text.length : index + m + 1;
  return text.slice(start, end).trim();
}

function fmPreviousSentence(text, index) {
  const before = text.slice(0, Math.max(0, index)).trimEnd();
  let cut = before.length - 1;
  while (cut > 0 && before[cut] !== "." && before[cut] !== "!" && before[cut] !== "?") cut--;
  if (cut <= 0) return "";
  const beforePrev = before.slice(0, cut);
  const start = Math.max(beforePrev.lastIndexOf(". "), beforePrev.lastIndexOf("! "), beforePrev.lastIndexOf("? "));
  return beforePrev.slice(start < 0 ? 0 : start + 2).trim();
}

function fmTiming(text) {
  const s = String(text ?? "").toLowerCase();
  if (/\b(at the end of|end of each of its|end of every|ends? its turn|at the end of its)\b/.test(s)) return "end";
  if (/\b(at the start of|start of each of its|at the start of its)\b/.test(s)) return "start";
  if (/\b(take|takes|taking|use|uses|using|spend|spends|spending)\b(?:\s+[\w'’-]+){0,4}\s+(?:an?\s+|the\s+)?(?:[\w'’-]+\s+)?action\b/.test(s)
    || /\bas an action\b/.test(s)) return "action";
  if (/\b(on each of its turns|each of its turns|every turn|on its turns?|per turn|each turn)\b/.test(s)) return "turn";
  return "";
}

// Caster's spell save DC: system.attributes.spell.dc when derived (dnd5e 3+),
// else 8 + proficiency bonus + spellcasting ability modifier.
function fmSpellDC(actor) {
  if (!actor) return null;
  const sys = actor.system ?? {};
  const d = Number(sys.attributes?.spell?.dc ?? sys.attributes?.spelldc?.value);
  if (Number.isFinite(d) && d > 0) return d;
  try {
    const prof = Number(sys.attributes?.prof);
    const ability = sys.attributes?.spellcasting;
    const mod = Number(sys.abilities?.[ability]?.mod);
    if (Number.isFinite(prof) && Number.isFinite(mod)) return 8 + prof + mod;
  } catch { /* ignore */ }
  return null;
}

function fmResolveNoteDC(raw, caster) {
  const rawStr = String(raw ?? "").trim();
  if (/^\d+$/.test(rawStr)) return Number(rawStr);
  const spellDC = fmSpellDC(caster);
  if (rawStr.startsWith("@")) return spellDC;
  if (rawStr) {
    const m = rawStr.match(/\d+/);
    return m ? Number(m[0]) : spellDC;
  }
  return spellDC;
}

// Returns a per-turn note for an effect text, or null when the text asks for
// no save / check tied to the creature's turn. Recognises dnd5e enrichers:
//   [[/save ability=wis]] / [[/save ability=con dc=@attributes.spell.dc]]
//   [[/check ability=str skill=ath]] / [[/check ability=int skill=inv dc=20]]
function fmInferNoteFromText(rawText, opts = {}) {
  const text = fmPlainText(rawText);
  if (!text) return null;
  const saveM = /\[\[\s*\/save\b([^\]]*)\]\]/i.exec(text);
  const checkM = /\[\[\s*\/check\b([^\]]*)\]\]/i.exec(text);
  if (!saveM && !checkM) return null;
  let kind, m;
  if (saveM && checkM) {
    if (checkM.index < saveM.index) { kind = "check"; m = checkM; }
    else { kind = "save"; m = saveM; }
  } else if (saveM) { kind = "save"; m = saveM; }
  else { kind = "check"; m = checkM; }

  const params = fmParseEnricher(m[1]);
  const sentence = fmSentenceAround(text, m.index);
  let when = fmTiming(sentence);
  if (!when) when = fmTiming(fmPreviousSentence(text, m.index));
  if (!when) return null;

  let ability = String(params.ability ?? "").split(/[,|/]/)[0].trim().toLowerCase();
  let skill = String(params.skill ?? "").split(/[,|/]/)[0].trim().toLowerCase();
  if (kind === "save") {
    skill = "";
    if (!(ability in FM_ABILITY_NAMES)) ability = String(opts.fallbackAbility ?? "").toLowerCase();
    if (!(ability in FM_ABILITY_NAMES)) ability = "";
  } else {
    if (ability && !(ability in FM_ABILITY_NAMES)) ability = "";
    if (skill && !(skill in FM_SKILL_NAMES)) skill = "";
  }
  const dc = fmResolveNoteDC(params.dc, opts.caster);
  return { when, roll: kind, ability, skill, dc, source: String(opts.source ?? "").trim() };
}

// "End of turn · WIS save · DC 14" / "Action · STR (Athletics) check · DC 14"
function fmNoteLabel(note) {
  if (!note) return "";
  const when = FM_WHEN_LABEL[note.when] ?? "";
  const ab = FM_ABILITY_NAMES[note.ability] ? String(note.ability).toUpperCase() : "";
  let roll = "";
  if (note.roll === "save") roll = ab ? `${ab} save` : "Save";
  else if (note.roll === "check") {
    const sk = note.skill ? (FM_SKILL_NAMES[note.skill] ?? note.skill) : "";
    roll = ab ? `${ab}${sk ? ` (${sk})` : ""} check` : (sk ? `${sk} check` : "Check");
  }
  const dc = note.dc != null && Number.isFinite(Number(note.dc)) ? `DC ${Number(note.dc)}` : "";
  return [when, roll, dc].filter(Boolean).join(" · ");
}

function fmEffectDescription(effect) {
  if (!effect) return "";
  return String(effect.description ?? effect.system?.description ?? effect._source?.description ?? "");
}

function fmNoteOf(effect) {
  let n = null;
  try { n = effect?.getFlag?.(FM_ID, FM_NOTE) ?? effect?.flags?.[FM_ID]?.[FM_NOTE] ?? null; } catch { n = effect?.flags?.[FM_ID]?.[FM_NOTE] ?? null; }
  return n && typeof n === "object" ? n : null;
}

function fmStatusesOf(effect) {
  const s = effect?.statuses;
  if (s instanceof Set) return [...s];
  if (Array.isArray(s)) return s.slice();
  const out = Array.from(s ?? []);
  if (!out.length) {
    try { const single = effect?.getFlag?.("core", "statusId"); if (single) out.push(single); } catch { /* ignore */ }
  }
  return out;
}

/* --------------------------- reading actor effects ----------------------- */

function fmConditionList(actor) {
  const out = [];
  const seen = new Set();
  for (const effect of actor?.effects ?? []) {
    if (!effect || effect.disabled) continue;
    const statuses = fmStatusesOf(effect);
    const note = fmNoteOf(effect);
    if (!statuses.length && !note) continue;
    if (seen.has(effect.id)) continue;
    seen.add(effect.id);
    out.push({
      id: effect.id,
      name: effect.name || statuses[0] || "Condition",
      img: effect.img || "",
      statuses,
      note,
      label: fmNoteLabel(note),
      source: effect.flags?.[FM_ID]?.sourceName ?? note?.source ?? ""
    });
  }
  out.sort((a, b) => (b.note ? 1 : 0) - (a.note ? 1 : 0) || a.name.localeCompare(b.name));
  return out;
}

async function fmApplicableEffects(activity) {
  if (!activity) return [];
  let refs = null;
  try { refs = activity.applicableEffects ?? activity.effects ?? null; } catch { refs = null; }
  if (!refs) return [];
  let list = [];
  try {
    list = Array.isArray(refs) ? refs.slice() : (typeof refs[Symbol.iterator] === "function" ? Array.from(refs) : Object.values(refs));
  } catch { list = []; }
  const out = [];
  for (const ref of list) {
    if (!ref) continue;
    let effect = null;
    try { if (typeof ref.getEffect === "function") effect = await ref.getEffect(); } catch { effect = null; }
    const refId = ref._id ?? ref.id ?? null;
    if (!effect && refId) {
      try { effect = activity?.item?.effects?.get?.(refId) ?? null; } catch { effect = null; }
    }
    if (!effect && ref.statuses) effect = ref;   // already an ActiveEffect document
    if (!effect) continue;
    out.push({ effect, onSave: ref.onSave === true, refId: refId ?? effect.id ?? null });
  }
  return out;
}

/* ------------------------------ applying -------------------------------- */

function fmCanEditActor(actor) {
  return !!actor && (game.user?.isGM === true || actor.isOwner === true);
}

function fmStatusConfig(statusId) {
  const list = CONFIG.statusEffects ?? [];
  if (Array.isArray(list)) return list.find((s) => s && (s.id === statusId || s._id === statusId)) ?? null;
  return list[statusId] ?? Object.values(list).find((s) => s && (s.id === statusId || s._id === statusId)) ?? null;
}

function fmStatusName(statusId) {
  const s = fmStatusConfig(statusId);
  const raw = s?.name ?? s?.label ?? statusId;
  try { return game.i18n?.localize ? game.i18n.localize(raw) : raw; } catch { return raw; }
}

function fmStatusList() {
  const list = CONFIG.statusEffects ?? [];
  const arr = Array.isArray(list) ? list.slice() : Object.values(list);
  const seen = new Set();
  const out = [];
  for (const s of arr) {
    if (!s || s.hud === false) continue;
    const id = s.id ?? s._id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: fmStatusName(id), img: s.img || s.icon || "" });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function fmDocFromUuidSync(uuid) {
  try { return typeof fromUuidSync === "function" ? fromUuidSync(uuid, { strict: false }) : null; } catch { return null; }
}
async function fmDocFromUuid(uuid) {
  try { return typeof fromUuid === "function" ? await fromUuid(uuid) : fmDocFromUuidSync(uuid); } catch { return fmDocFromUuidSync(uuid); }
}
function fmActorOfDoc(doc) {
  if (!doc) return null;
  if (doc.documentName === "Token") return doc.actor ?? null;
  if (doc.documentName === "Actor") return doc;
  return doc.actor ?? null;
}
function fmActorFromUuidSync(uuid) { return fmActorOfDoc(fmDocFromUuidSync(uuid)); }
async function fmActorFromUuid(uuid) { return fmActorOfDoc(await fmDocFromUuid(uuid)); }

// Mutable effect data cloned from `effect` (an ActiveEffect on a spell / feat),
// flagged with the per-turn note and the usual dnd5e origin data.
async function fmEffectSnapshot(effect, opts = {}) {
  const raw = typeof effect?.toObject === "function" ? effect.toObject() : foundry.utils.deepClone(effect ?? {});
  delete raw._id;
  raw.disabled = false;
  raw.transfer = false;
  const effectUuid = effect?.uuid ?? opts.sourceEffectUuid ?? null;
  if (effectUuid) {
    const stats = { ...(raw._stats ?? {}) };
    let inCompendium = false;
    try { inCompendium = effect.inCompendium === true; } catch { inCompendium = false; }
    if (inCompendium) { stats.compendiumSource = effectUuid; stats.duplicateSource = null; }
    else { stats.duplicateSource = effectUuid; stats.compendiumSource = null; }
    raw._stats = stats;
  }
  raw.flags = raw.flags ?? {};
  raw.flags[FM_ID] = { ...(raw.flags[FM_ID] ?? {}), sourceName: opts.sourceName ?? "" };
  if (effectUuid) raw.flags[FM_ID].sourceEffect = effectUuid;
  if (opts.note) raw.flags[FM_ID][FM_NOTE] = opts.note;
  else delete raw.flags[FM_ID][FM_NOTE];

  if (opts.activity) {
    const act = opts.originActivity ?? opts.activity;
    raw.system = raw.system ?? {};
    let supportsOrigin = true;
    try {
      const v = String(game.system?.version ?? "");
      if (v && foundry.utils?.isNewerVersion && foundry.utils.isNewerVersion("5.0.0", v)) supportsOrigin = false;
    } catch { supportsOrigin = true; }
    if (supportsOrigin) {
      const messageRef = opts.messageId
        ? (String(opts.messageId).includes(".") ? String(opts.messageId) : "ChatMessage." + opts.messageId)
        : null;
      raw.system.origin = {
        activity: act.uuid ?? null,
        item: act.item?.uuid ?? null,
        message: messageRef,
        profile: opts.profileId ?? null
      };
    }
    const dnd = { ...(raw.flags.dnd5e ?? {}) };
    if (opts.castLevel != null && Number.isFinite(Number(opts.castLevel))) dnd.spellLevel = Number(opts.castLevel);
    if (opts.scaling != null && Number.isFinite(Number(opts.scaling))) dnd.scaling = Number(opts.scaling);
    raw.flags.dnd5e = dnd;
    try {
      const AE = CONFIG.ActiveEffect?.documentClass ?? globalThis.ActiveEffect;
      if (opts.actor && Array.isArray(raw.system.changes) && typeof AE?.forApplication === "function") {
        raw.system.changes = await AE.forApplication(raw.system.changes, opts.activity, opts.actor);
      }
    } catch { /* keep the changes as they are */ }
  }
  return raw;
}

// Create (or refresh) an ActiveEffect on an actor from effect data. An effect
// that already came from the same source is re-enabled and updated instead of
// stacking a duplicate condition.
async function fmApplyEffectData(actor, data) {
  const AE = CONFIG.ActiveEffect?.documentClass ?? globalThis.ActiveEffect ?? null;
  if (!actor) throw new Error("No target actor");
  if (!AE) throw new Error("No ActiveEffect document class");
  const fm = data.flags?.[FM_ID] ?? {};
  const ids = [fm.sourceEffect, data._stats?.compendiumSource, data._stats?.duplicateSource].filter(Boolean);
  let existing = null;
  try {
    existing = Array.from(actor.effects ?? []).find((e) => {
      const ef = e.flags?.[FM_ID] ?? {};
      return ids.includes(ef.sourceEffect)
        || ids.includes(e._stats?.compendiumSource)
        || ids.includes(e._stats?.duplicateSource);
    }) ?? null;
  } catch { existing = null; }
  const note = fm[FM_NOTE] ?? null;
  if (existing) {
    if (existing.disabled) await existing.update({ disabled: false });
    if (note) await existing.setFlag(FM_ID, FM_NOTE, note);
    if (fm.sourceName) await existing.setFlag(FM_ID, "sourceName", fm.sourceName);
    return existing;
  }
  const createData = foundry.utils.deepClone ? foundry.utils.deepClone(data) : JSON.parse(JSON.stringify(data));
  delete createData._id;
  createData.disabled = false;
  createData.transfer = false;
  return AE.create(createData, { parent: actor });
}

// Toggle a plain status condition on (dnd5e Actor#toggleStatusEffect) and
// attach the per-turn note flag to the resulting ActiveEffect.
async function fmApplyStatusNow(actor, statusId, note, opts = {}) {
  if (!actor) throw new Error("No target actor");
  let result = null;
  if (typeof actor.toggleStatusEffect === "function") {
    result = await actor.toggleStatusEffect(statusId, { active: true });
  } else {
    const status = fmStatusConfig(statusId);
    const token = actor.getActiveTokens?.()?.[0] ?? actor.token?.object ?? null;
    if (token?.toggleEffect) result = await token.toggleEffect(status, { active: true });
    else throw new Error("This actor cannot toggle conditions");
  }
  let effect = result && typeof result === "object" && result.id ? result : null;
  if (!effect) {
    const list = Array.from(actor.effects ?? []);
    effect = list.find((e) => fmStatusesOf(e).includes(statusId) && !e.disabled)
      ?? list.find((e) => fmStatusesOf(e).includes(statusId)) ?? null;
  }
  if (effect && note) await effect.setFlag(FM_ID, FM_NOTE, note);
  if (effect && opts.source) await effect.setFlag(FM_ID, "sourceName", opts.source);
  return effect;
}

/* ---------------------- pending (GM applies) conditions ------------------ */

function fmPendingRowHtml(e) {
  const label = e.kind === "status" ? fmStatusName(e.statusId) : (e.data?.name || "Effect");
  const note = fmNoteLabel(e.note);
  const done = e.applied ? ` <span style="color:#1a7f37;font-weight:600">applied</span>` : "";
  const failed = e.failed ? ` <span style="color:#b42318;font-weight:600">failed</span>` : "";
  return `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:baseline"><strong>${fmEsc(e.name || "Target")}</strong><span>${fmEsc(label)}</span>${note ? `<span style="opacity:.8">${fmEsc(note)}</span>` : ""}${done}${failed}</div>`;
}

function fmPendingCardHtml(flag) {
  const rows = (flag.entries ?? []).map((e) => fmPendingRowHtml(e)).join("");
  const who = flag.casterName ? ` <span style="opacity:.7">(${fmEsc(flag.casterName)})</span>` : "";
  const btn = flag.done ? "" : `<button type="button" class="fm-pending-apply" style="margin-top:6px;width:100%;height:auto;min-height:0;padding:4px 8px;cursor:pointer;border:1px solid rgba(122,92,46,.55);border-radius:4px;background:rgba(243,230,200,.55)">Apply</button>`;
  return `<div class="fm-pending-card" style="padding:6px 8px;border:1px solid rgba(127,127,127,.35);border-left:3px solid #7a5c2e;border-radius:5px;line-height:1.35">`
    + `<div style="font-weight:600;margin-bottom:3px">${fmEsc(flag.source || "Condition")}${who} <span style="font-weight:400;opacity:.75">— the GM applies:</span></div>`
    + `<div style="display:flex;flex-direction:column;gap:2px">${rows}</div>${btn}</div>`;
}

async function fmPostPendingConditions(report) {
  const entries = report?.entries ?? [];
  if (!entries.length) return null;
  const gmIds = (game.users ? Array.from(game.users) : []).filter((u) => u.isGM && u.active !== false).map((u) => u.id);
  const flag = {
    source: report.source || "Condition",
    casterName: report.casterName || "",
    casterDC: report.casterDC ?? null,
    entries,
    createdAt: Date.now()
  };
  return ChatMessage.create({
    content: fmPendingCardHtml(flag),
    whisper: gmIds,
    speaker: { alias: "Conditions" },
    flags: { [FM_ID]: { pendingConditions: flag } }
  });
}

async function fmResolvePendingConditions(message) {
  if (!message) return null;
  if (game.user?.isGM !== true) { ui.notifications.warn("Only a GM can apply pending conditions."); return null; }
  const flag = message.flags?.[FM_ID]?.pendingConditions ?? null;
  if (!flag || flag.done) return null;
  const now = Date.now();
  if (flag.claimedBy && flag.claimedBy !== game.user.id && (now - (Number(flag.claimedAt) || 0)) < 15000) return null;
  flag.claimedBy = game.user.id;
  flag.claimedAt = now;
  try { await message.setFlag(FM_ID, "pendingConditions", flag); }
  catch (err) { console.warn("foundry-macros | could not claim pending conditions:", err); }

  const applied = [];
  const failed = [];
  const entries = Array.isArray(flag.entries) ? flag.entries : [];
  for (const e of entries) {
    if (e.applied) continue;
    const actor = await fmActorFromUuid(e.uuid);
    if (!actor) { e.failed = true; failed.push(e.name || "target"); continue; }
    try {
      if (e.kind === "status") await fmApplyStatusNow(actor, e.statusId, e.note ?? null, { source: flag.source });
      else if (e.kind === "effect" && e.data) await fmApplyEffectData(actor, e.data);
      else throw new Error("Unknown pending condition entry");
      e.applied = true;
      delete e.failed;
      applied.push(e.name || actor.name);
    } catch (err) {
      console.error("foundry-macros | could not apply pending condition to " + (e.name || "target") + ":", err);
      e.failed = true;
      failed.push(e.name || "target");
    }
  }
  const remaining = entries.filter((e) => !e.applied).length;
  if (applied.length) ui.notifications.info(`${flag.source || "Condition"}: applied to ${applied.join(", ")}.`);
  if (!remaining) {
    flag.done = true;
    try { await message.delete(); }
    catch { try { await message.setFlag(FM_ID, "pendingConditions", flag); } catch { /* ignore */ } }
  } else {
    if (failed.length) ui.notifications.warn(`${flag.source || "Condition"}: could not apply to ${failed.join(", ")}.`);
    try {
      await message.setFlag(FM_ID, "pendingConditions", flag);
      await message.update({ content: fmPendingCardHtml(flag) });
    } catch (err) { console.warn("foundry-macros | could not update the pending conditions card:", err); }
  }
  return { applied, failed };
}

// Runs only on the active GM client; players post the whisper card and the GM
// applies it without anyone clicking.
function fmOnPendingMessage(message) {
  if (game.user?.isGM !== true) return;
  const flag = message?.flags?.[FM_ID]?.pendingConditions ?? null;
  if (!flag || flag.done) return;
  const activeGM = game.users?.activeGM ?? null;
  if (activeGM && activeGM.id !== game.user.id) return;
  setTimeout(() => {
    fmResolvePendingConditions(message).catch((err) => console.warn("foundry-macros | pending conditions failed:", err));
  }, 80);
}

/* ------------------------- automatic spell effects ----------------------- */

function fmIsSelfActivity(activity) {
  const t = activity?.target ?? {};
  const tpl = String(t.template?.type ?? "").toLowerCase();
  if (tpl) return tpl === "self";
  const r = activity?.range ?? {};
  if (r.units === "self" || t.affects?.type === "self") return true;
  if (r.units == null || r.override === false) {
    const itemRange = activity?.item?.system?.range ?? {};
    if (itemRange.units === "self") return true;
  }
  return false;
}

async function fmTargetsFromMessage(message, caster) {
  const out = [];
  const seen = new Set();
  const descs = Array.isArray(message?.system?.targets) ? message.system.targets : [];
  for (const d of descs) {
    const key = d?.token || d?.actor;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let actor = null;
    if (d.token) actor = await fmActorFromUuid(d.token);
    if (!actor && d.actor) actor = await fmActorFromUuid(d.actor);
    if (actor) out.push({ actor, tokenUuid: d.token ?? null, name: d.name || actor.name });
  }
  return out;
}

// targets: [{ actor, outcome?: "failed" | "passed" | "hit" | "miss" | null }]
async function fmApplyActivityEffects(activity, opts = {}) {
  const effects = await fmApplicableEffects(activity);
  if (!effects.length) return { applied: [], pending: [] };
  const sourceName = opts.sourceName || activity?.item?.name || activity?.name || "";
  const caster = opts.caster ?? activity?.item?.actor ?? activity?.actor ?? null;
  let fallbackAbility = "";
  try {
    const ab = activity?.save?.ability;
    fallbackAbility = typeof ab === "string" ? ab : String(Array.from(ab ?? [])[0] ?? "");
  } catch { fallbackAbility = ""; }
  // A scaled activity lives on a temporary item clone whose effects have no
  // stable uuid; use the real item's effect documents and activity when we can.
  let sourceItem = activity?.item ?? null;
  let originActivity = activity;
  try {
    if (sourceItem && (!sourceItem.isEmbedded || !sourceItem.parent?.items?.get?.(sourceItem.id))) {
      const owner = caster ?? activity?.actor ?? null;
      const real = owner?.items?.get?.(sourceItem.id) ?? null;
      if (real) {
        sourceItem = real;
        originActivity = real.system?.activities?.get?.(activity.id) ?? activity;
      }
    }
  } catch { /* keep the activity's own item */ }
  const resolved = effects.map((item) => ({
    ...item,
    effect: sourceItem?.effects?.get?.(item.effect.id ?? "") ?? item.effect
  }));
  const applied = [];
  const pending = [];
  for (const t of (opts.targets ?? [])) {
    const actor = t?.actor;
    if (!actor || t.outcome === "miss") continue;
    for (const item of resolved) {
      if (t.outcome === "passed" && !item.onSave) continue;
      const effect = item.effect;
      const note = fmInferNoteFromText(fmEffectDescription(effect), { caster, fallbackAbility, source: sourceName });
      const data = await fmEffectSnapshot(effect, {
        note, sourceName, activity, originActivity,
        messageId: opts.messageId ?? null,
        scaling: opts.scaling, castLevel: opts.castLevel,
        profileId: item.refId, actor
      });
      if (fmCanEditActor(actor)) {
        try {
          await fmApplyEffectData(actor, data);
          applied.push({ name: actor.name, effectName: effect.name || "Effect", note });
        } catch (err) {
          console.error("foundry-macros | could not apply " + (effect.name || "effect") + " to " + actor.name + ":", err);
        }
      } else {
        pending.push({ uuid: actor.uuid ?? "", name: t.name || actor.name, kind: "effect", data, note });
      }
    }
  }
  if (applied.length) {
    const text = applied.map((a) => `${a.effectName} → ${a.name}${a.note ? " (" + fmNoteLabel(a.note) + ")" : ""}`).join(" · ");
    ui.notifications.info(`${sourceName ? sourceName + ": " : ""}${text}`);
  }
  if (pending.length) {
    try { await fmPostPendingConditions({ source: sourceName, casterName: caster?.name ?? "", casterDC: fmSpellDC(caster), entries: pending }); }
    catch (err) { console.error("foundry-macros | could not post the pending conditions card:", err); }
  }
  return { applied, pending };
}

// Applies the effects of an already-used dnd5e activity (utility / damage /
// heal / save with rolled outcomes) to the targets recorded on its usage card.
// Attack activities are handled by the attack-roll hook (cast-spell) or the
// system's own effects tray.
async function fmAutoApplyFromMessage(message, opts = {}) {
  let activity = null;
  try { activity = message?.getAssociatedActivity?.({ scaled: true }) ?? null; } catch { activity = null; }
  if (!activity) return null;
  if (activity.type === "attack") return null;
  const effects = await fmApplicableEffects(activity);
  if (!effects.length) return null;
  let caster = opts.caster ?? null;
  if (!caster) { try { caster = message.getAssociatedActor?.() ?? activity.actor ?? null; } catch { caster = activity.actor ?? null; } }
  let targets = [];
  if (!fmIsSelfActivity(activity)) targets = await fmTargetsFromMessage(message, caster);
  if (!targets.length && caster) targets = [{ actor: caster, tokenUuid: null, name: caster.name }];
  if (!targets.length) return null;

  if (activity.type === "save") {
    let outcomes = null;
    try { outcomes = message.system?.outcomes ?? null; } catch { outcomes = null; }
    const known = [];
    for (const t of targets) {
      let outcome = null;
      try {
        if (outcomes && typeof outcomes.get === "function" && t.tokenUuid) {
          const o = outcomes.get(t.tokenUuid);
          if (o === "success") outcome = "passed";
          else if (o === "failure") outcome = "failed";
        }
      } catch { outcome = null; }
      if (outcome) known.push({ ...t, outcome });
    }
    if (!known.length) return null;     // saves not rolled yet: do not guess
    targets = known;
  }
  return fmApplyActivityEffects(activity, {
    targets, caster,
    sourceName: opts.sourceName || activity.item?.name || "",
    messageId: opts.messageId ?? message.id,
    castLevel: opts.castLevel, scaling: opts.scaling
  });
}

/* ------------------------------ condition picker ------------------------- */

function fmPickerHtml(targets, opts = {}) {
  const names = targets.map((t) => fmEsc(t.name || "target")).join(", ");
  const statuses = fmStatusList();
  const optsHtml = statuses.map((s) => `<option value="${fmEsc(s.id)}">${fmEsc(s.name)}</option>`).join("");
  const whenHtml = [["none", "No note"], ["end", "End of its turn"], ["start", "Start of its turn"], ["action", "Uses its action"], ["turn", "Each turn"]]
    .map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  const saves = Object.entries(FM_ABILITY_NAMES).map(([k, n]) => `<option value="save:${k}">${n} save</option>`).join("");
  const abilities = Object.entries(FM_ABILITY_NAMES).map(([k, n]) => `<option value="check:${k}">${n} check</option>`).join("");
  const skills = Object.entries(FM_SKILL_NAMES).map(([k, n]) => `<option value="check:${k}">${n} check</option>`).join("");
  const casterDC = Number(opts.casterDC);
  const hasDC = Number.isFinite(casterDC) && casterDC > 0;
  const dcHint = hasDC ? `Caster's spell save DC is ${casterDC} — leave blank to use it.` : "Leave blank for no DC.";
  return `<div class="fm-cond-pick" style="display:flex;flex-direction:column;gap:8px">`
    + `<p style="margin:0">Apply a condition to <strong>${names}</strong>${opts.source ? ` <span style="opacity:.7">(${fmEsc(opts.source)})</span>` : ""}.</p>`
    + `<div class="form-group"><label>Condition</label><div class="form-fields"><select name="condition">${optsHtml}</select></div></div>`
    + `<div class="form-group"><label>Per-turn note</label><div class="form-fields"><select name="when">${whenHtml}</select></div>`
    + `<p class="hint">Adds a reminder to Combat master. "No note" applies the condition only.</p></div>`
    + `<div class="form-group"><label>Check / save</label><div class="form-fields"><select name="roll"><option value="none">None</option>`
    + `<optgroup label="Saving throws">${saves}</optgroup><optgroup label="Ability checks">${abilities}</optgroup><optgroup label="Skill checks">${skills}</optgroup></select></div></div>`
    + `<div class="form-group"><label>DC</label><div class="form-fields"><input type="number" name="dc" min="1" step="1" placeholder="${hasDC ? "DC " + casterDC : "No DC"}"></div>`
    + `<p class="hint">${dcHint}</p></div></div>`;
}

function fmPickDialog(title, content, okLabel = "Apply") {
  const DV2 = foundry.applications?.api?.DialogV2;
  const read = (root) => {
    const el = root instanceof Element ? root : (root?.[0] ?? root);
    const get = (name) => el?.querySelector?.(`[name="${name}"]`)?.value ?? "";
    return { condition: get("condition"), when: get("when"), roll: get("roll"), dc: get("dc") };
  };
  if (DV2 && typeof DV2.wait === "function") {
    return DV2.wait({
      window: { title },
      content,
      buttons: [
        { action: "apply", label: okLabel, default: true, callback: (event, button) => read(button.form) },
        { action: "cancel", label: "Cancel", callback: () => null }
      ],
      rejectClose: false
    }).catch((err) => { console.warn("foundry-macros | condition dialog failed:", err); return null; });
  }
  return new Promise((resolve) => {
    new Dialog({
      title,
      content,
      buttons: {
        apply: { label: okLabel, callback: (html) => resolve(read(html)) },
        cancel: { label: "Cancel", callback: () => resolve(null) }
      },
      default: "apply",
      close: () => resolve(null)
    }).render(true);
  });
}

function fmNoteFromPicker(result, opts = {}) {
  if (!result) return null;
  const whenRaw = String(result.when ?? "none");
  const rollRaw = String(result.roll ?? "none");
  let rollInfo = null;
  if (rollRaw.startsWith("save:")) {
    const ability = rollRaw.slice(5);
    rollInfo = { roll: "save", ability: FM_ABILITY_NAMES[ability] ? ability : "", skill: "" };
  } else if (rollRaw.startsWith("check:")) {
    const key = rollRaw.slice(6);
    if (FM_ABILITY_NAMES[key]) rollInfo = { roll: "check", ability: key, skill: "" };
    else if (FM_SKILL_NAMES[key]) rollInfo = { roll: "check", ability: "", skill: key };
    else rollInfo = { roll: "check", ability: "", skill: "" };
  }
  let when = ["end", "start", "action", "turn", "special"].includes(whenRaw) ? whenRaw : "none";
  if (when === "none") {
    if (!rollInfo) return null;
    when = "turn";
  }
  const dcRaw = String(result.dc ?? "").trim();
  let dc = null;
  if (/^\d+$/.test(dcRaw)) dc = Number(dcRaw);
  else if (rollInfo) {
    const casterDC = Number(opts.casterDC);
    if (Number.isFinite(casterDC) && casterDC > 0) dc = casterDC;
  }
  return { when, roll: rollInfo?.roll ?? "", ability: rollInfo?.ability ?? "", skill: rollInfo?.skill ?? "", dc, source: opts.source || "" };
}

async function fmApplyConditionToTargets({ targets, conditionId, note, source, casterName, casterDC }) {
  const now = [];
  const pending = [];
  for (const t of (targets ?? [])) {
    const actor = t.actor ?? await fmActorFromUuid(t.uuid);
    if (!actor) continue;
    const name = t.name || actor.name;
    if (fmCanEditActor(actor)) {
      try { await fmApplyStatusNow(actor, conditionId, note, { source }); now.push(name); }
      catch (err) { console.error("foundry-macros | could not apply " + conditionId + " to " + name + ":", err); }
    } else {
      pending.push({ uuid: actor.uuid ?? t.uuid, name, kind: "status", statusId: conditionId, note });
    }
  }
  if (now.length) {
    ui.notifications.info(`Applied ${fmStatusName(conditionId)} to ${now.join(", ")}${note ? " — " + fmNoteLabel(note) : ""}.`);
  }
  if (pending.length) {
    try { await fmPostPendingConditions({ source, casterName, casterDC, entries: pending }); }
    catch (err) { console.error("foundry-macros | could not post the pending conditions card:", err); }
  }
  return { applied: now, pending };
}

async function fmOpenConditionPicker({ targets, source, casterDC, casterName, title } = {}) {
  const view = (targets ?? []).map((t) => ({
    uuid: t.uuid ?? t.actor?.uuid ?? "",
    name: t.name || t.actor?.name || "target",
    actor: t.actor ?? null
  })).filter((t) => t.uuid || t.actor);
  if (!view.length) { ui.notifications.warn("No target for the condition."); return null; }
  const result = await fmPickDialog(title || "Apply condition", fmPickerHtml(view, { source, casterDC }), "Apply");
  if (!result) return null;
  const conditionId = String(result.condition ?? "");
  if (!conditionId) return null;
  const note = fmNoteFromPicker(result, { source, casterDC });
  const sourceName = source || "Condition";
  const done = await fmApplyConditionToTargets({ targets: view, conditionId, note, source: sourceName, casterName, casterDC });
  return { conditionId, note, ...done };
}

async function fmOnConditionButton(btn) {
  const card = btn?.closest?.("[data-message-id]");
  const message = card ? game.messages?.get?.(card.dataset.messageId) : null;
  if (!message) { ui.notifications.warn("That card is no longer available."); return null; }
  const flags = message.flags?.[FM_ID] ?? {};
  const targets = Array.isArray(flags.conditionTargets) ? flags.conditionTargets : [];
  if (!targets.length) { ui.notifications.warn("No target on this card."); return null; }
  return fmOpenConditionPicker({
    targets,
    source: flags.conditionSource || "",
    casterDC: flags.casterDC ?? null,
    casterName: flags.casterName || ""
  });
}

function fmInstallConditionRuntime() {
  game.__fmCondOnMessage = fmOnPendingMessage;
  if (!game.__fmCondHookV1) {
    game.__fmCondHookV1 = true;
    Hooks.on("createChatMessage", (m) => {
      try { game.__fmCondOnMessage?.(m); } catch (err) { console.warn("foundry-macros | condition hook failed:", err); }
    });
  }
  if (!game.__fmCondClickV1 && typeof document !== "undefined") {
    game.__fmCondClickV1 = true;
    document.addEventListener("click", (event) => {
      const el = event.target instanceof Element ? event.target : null;
      if (!el) return;
      const condBtn = el.closest("button.fm-cond-btn");
      if (condBtn && !condBtn.disabled) {
        event.preventDefault();
        event.stopPropagation();
        Promise.resolve(fmOnConditionButton(condBtn)).catch((err) => {
          console.error("foundry-macros | condition button failed:", err);
          ui.notifications.error("Could not open the condition picker — see the console.");
        });
        return;
      }
      const pendBtn = el.closest("button.fm-pending-apply");
      if (pendBtn && !pendBtn.disabled) {
        event.preventDefault();
        event.stopPropagation();
        const card = pendBtn.closest("[data-message-id]");
        const message = card ? game.messages?.get?.(card.dataset.messageId) : null;
        if (!message) return ui.notifications.warn("That conditions card is no longer available.");
        Promise.resolve(fmResolvePendingConditions(message)).catch((err) => {
          console.error("foundry-macros | pending conditions failed:", err);
          ui.notifications.error("Could not apply the pending conditions — see the console.");
        });
      }
    });
  }
}
fmInstallConditionRuntime();
/* ===== end conditions + per-turn notes =================================== */






  // Hidden combatants keep their secret: players (and anything posted to chat)
  // only learn that something acts.
  const isSecret = (c, publicView = false) => !!c?.hidden && (publicView || !game.user.isGM);

  // A name is also secret when the token's own "Display Name" setting would
  // not show it to this user (CONST.TOKEN_DISPLAY_MODES): non-owners only see
  // names set to Hover or Always. Secret-disposition tokens never show it.
  // Chat posts are read by everyone, so publicView applies the non-owner rule
  // even for the GM.
  function nameVisible(c, publicView = false) {
    if (!publicView && game.user.isGM) return true;
    const doc = c?.token ?? null;            // Combatant#token is the TokenDocument
    if (!doc) return true;
    if (!publicView && (doc.isOwner || c?.isOwner)) return true;

    const dispositions = CONST.TOKEN_DISPOSITIONS ?? {};
    if (dispositions.SECRET !== undefined && doc.disposition === dispositions.SECRET) return false;

    const modes = CONST.TOKEN_DISPLAY_MODES ?? { HOVER: 30, ALWAYS: 50 };
    const mode = Number(doc.displayName);
    return mode === modes.HOVER || mode === modes.ALWAYS;
  }

  const label = (c, publicView = false) =>
    isSecret(c, publicView) || !nameVisible(c, publicView)
      ? "Unknown creature"
      : (c?.name ?? c?.token?.name ?? "—");

  const SLOTS = [
    { id: "action", label: "Action", icon: "fa-bolt", cls: "wpn-cm-action" },
    { id: "bonus", label: "Bonus", icon: "fa-circle-plus", cls: "wpn-cm-bonus" },
    { id: "reaction", label: "Reaction", icon: "fa-reply", cls: "wpn-cm-reaction" }
  ];

  const LAUNCHERS = [
    // placement "move": drawn in the row under the Movement panel.
    { id: "attack", label: "Attack", icon: "fa-dice-d20", hint: "Weapon attack, then damage", placement: "move" },
    {
      id: "cast",
      label: "Cast",
      icon: "fa-wand-magic-sparkles",
      hint: "Pick a spell, cast level, saves and damage",
      placement: "move",
      // Same test cast-spell.js uses before it opens.
      unavailableHint: "No spells",
      unavailable: (entry) =>
        entry && !entry.actor.items?.some?.((i) => i.type === "spell") ? `${entry.actor.name} has no spells` : ""
    },
    {
      id: "skill",
      label: "Skill",
      icon: "fa-person-running",
      hint: "Skill check (Athletics, Stealth, …)",
      builtInOnly: true,
      unavailableHint: "No actor",
      unavailable: (entry) => (entry ? "" : "Select a token or assign a character first")
    },
    {
      id: "ability",
      label: "Ability",
      icon: "fa-dumbbell",
      hint: "Ability check (Str, Dex, …)",
      builtInOnly: true,
      unavailableHint: "No actor",
      unavailable: (entry) => (entry ? "" : "Select a token or assign a character first")
    },
    { id: "save", label: "Save", icon: "fa-shield-halved", hint: "Saving throw for selected tokens" },
    // Not a grid tile: shown as "Pick target" in the Target panel at the top.
    { id: "target", label: "Target", icon: "fa-crosshairs", hint: "Click a token to target it", placement: "top" }
  ];

  let view = "hub";
  let lastStatus = "";
  let busy = null;
  let lastTurnCombatantId = null;   // for end-of-turn condition reminders

  /* ----------------------------- state store ------------------------------ */

  const freshState = () => ({
    action: false, bonus: false, reaction: false, free: false, dash: false, moved: 0
  });

  function states() {
    return (game[STATE_KEY] ??= {});
  }

  function getState(key) {
    return (states()[key] ??= freshState());
  }

  /* ---------------------------- actor resolution --------------------------- */

  function combatantFor(actor) {
    const combat = activeCombat();
    if (!combat?.started || !actor) return null;
    if (combat.combatant?.actor === actor) return combat.combatant;
    return combat.combatants?.find((c) => c.actor === actor) ?? null;
  }

  function activeEntry() {
    const combat = activeCombat();
    const currentActor = combat?.started ? combat.combatant?.actor : null;

    // Follow the turn only when the turn belongs to this user. Otherwise a
    // player whose turn is not up would see (and roll for) another creature.
    const ownsTurn = !!currentActor && (game.user.isGM || currentActor.isOwner);
    const current = CFG.followCombatant && ownsTurn ? currentActor : null;

    const actor = current
      ?? canvas?.tokens?.controlled?.[0]?.actor
      ?? game.user.character
      ?? null;
    if (!actor) return null;

    const combatant = combatantFor(actor);
    const key = combatant ? `c:${combatant.id}` : `a:${actor.id}`;
    const tokenId = combatant?.tokenId
      ?? canvas?.tokens?.controlled?.find((t) => t.actor === actor)?.id
      ?? (actor.isToken ? actor.token?.id ?? null : null);

    return { actor, combatant, key, tokenId };
  }

  // Companion macros are separate scripts, so they cannot see `entry`. Publish
  // the actor this window is showing, and select its token, so a macro that
  // reads canvas.tokens.controlled[0] resolves the same actor. Called only
  // right before a launch: consumers honour the hint for 5 seconds, so hotbar
  // runs keep using the user's own selection. UUIDs keep unlinked tokens
  // pointing at their synthetic actor instead of the base actor.
  // `extra` carries per-launch requests: { itemId } makes the weapon macro
  // attack with that weapon straight away, { slot } tells it which slot the
  // attack spends ("reaction" for an opportunity attack).
  function publishActiveActor(entry, extra = {}) {
    if (!entry) {
      game[ACTOR_KEY] = null;
      return entry;
    }

    const token = entry.tokenId ? canvas?.tokens?.get?.(entry.tokenId) ?? null : null;
    game[ACTOR_KEY] = {
      actorUuid: entry.actor.uuid,
      tokenUuid: token?.document?.uuid ?? null,
      actorId: entry.actor.id,
      tokenId: entry.tokenId ?? null,
      name: entry.actor.name,
      combatId: activeCombat()?.id ?? null,
      ...extra,
      at: Date.now()
    };

    return entry;
  }

  // Returns true when the window's token is the only selection afterwards.
  // A multi-token selection is left alone: the Save tile rolls for all of them.
  async function selectActiveToken(entry) {
    if (!entry?.tokenId || !canvas?.tokens) return false;

    const controlled = canvas.tokens.controlled ?? [];
    if (controlled.length > 1) return false;

    const token = canvas.tokens.get(entry.tokenId);
    if (!token || token.isPreview) return false;
    if (controlled.length === 1 && controlled[0].id === token.id) return true;

    try {
      if (typeof token.control !== "function") return false;
      // control() returns false when this user may not control the token.
      return (await token.control({ releaseOthers: true })) !== false;
    } catch (err) {
      console.debug("combat-master | cannot select the token:", err);
      return false;
    }
  }

  /* ------------------------------- helpers -------------------------------- */

  const MOVE_MODES = ["walk", "fly", "swim", "climb", "burrow"];

  // Budget is the creature's fastest speed (a flying-only creature is not
  // stuck at 0), doubled while Dash is on.
  function movementFor(actor, st = null) {
    const attrs = actor?.system?.attributes ?? {};
    const move = attrs.movement ?? {};
    const units = move.units || attrs.speed?.units || canvas?.scene?.grid?.units || "ft";

    let best = null;
    let mode = "walk";
    for (const m of MOVE_MODES) {
      const raw = move[m];
      if (raw === null || raw === undefined || raw === "") continue;
      const v = Number(raw);
      if (Number.isFinite(v) && (best === null || v > best)) {
        best = v;
        mode = m;
      }
    }
    if (best === null) {
      const legacy = Number(attrs.speed?.value);
      best = Number.isFinite(legacy) ? legacy : 30;
    }

    const base = Math.max(0, best);
    const dash = !!st?.dash;
    return { max: dash ? base * 2 : base, base, units, mode, dash };
  }

  // Step for the ± buttons: one grid space in the scene's own units.
  function gridStep() {
    const grid = canvas?.scene?.grid ?? {};
    const distance = Number(grid.distance);
    return {
      step: Number.isFinite(distance) && distance > 0 ? distance : 5,
      units: grid.units || "ft"
    };
  }

  // Foundry v12+ uses grid.measurePath(); v11 uses grid.measureDistance().
  function measureBetween(from, to) {
    const grid = canvas?.grid;
    if (!grid) return 0;
    if (typeof grid.measurePath === "function") {
      return Number(grid.measurePath([from, to])?.distance) || 0;
    }
    if (typeof grid.measureDistance === "function") {
      return Number(grid.measureDistance(from, to, { gridSpaces: true })) || 0;
    }
    const size = canvas.dimensions?.size || 1;
    const unit = canvas.dimensions?.distance || 5;
    return (Math.hypot(to.x - from.x, to.y - from.y) / size) * unit;
  }

  /* ------------------------------- targets -------------------------------- */
  // Targets belong to the user, not the token: this lists what this user has
  // targeted (what the attack and cast macros will use), measured from the
  // token this window shows.

  // Grid-cell centres a token covers, so large creatures measure from their
  // nearest square, as 5e does.
  function tokenCells(token) {
    const doc = token.document ?? token;
    const size = canvas.dimensions?.size || canvas.grid?.size || 100;
    const w = Math.max(Number(doc.width) || 1, 0.1);
    const h = Math.max(Number(doc.height) || 1, 0.1);
    const nx = Math.max(1, Math.ceil(w));
    const ny = Math.max(1, Math.ceil(h));
    const cells = [];
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        cells.push({
          x: doc.x + ((i + 0.5) * w * size) / nx,
          y: doc.y + ((j + 0.5) * h * size) / ny
        });
      }
    }
    return cells;
  }

  // Scene units between the closest squares; height counts like a diagonal.
  function tokenDistance(a, b) {
    let best = Infinity;
    const cellsB = tokenCells(b);
    for (const p of tokenCells(a)) {
      for (const q of cellsB) {
        const d = measureBetween(p, q);
        if (Number.isFinite(d) && d < best) best = d;
      }
    }
    const dz = Math.abs((Number(a.document?.elevation) || 0) - (Number(b.document?.elevation) || 0));
    return Math.max(best, dz);
  }

  function currentTargets() {
    const scene = canvas?.scene;
    return Array.from(game.user.targets ?? [])
      .filter((t) => t?.document && (!scene || t.document.parent === scene));
  }

  // Same naming rules as combatants: hidden or unnamed tokens stay "Unknown
  // creature" for players and in chat.
  function tokenLabel(token, publicView = false) {
    const doc = token.document;
    return label({ token: doc, hidden: doc.hidden, isOwner: doc.isOwner, name: doc.name }, publicView);
  }

  function dispositionOf(token) {
    const D = CONST.TOKEN_DISPOSITIONS ?? { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };
    const d = token.document?.disposition;
    if (d === D.HOSTILE) return { cls: "is-hostile", text: "Hostile" };
    if (d === D.FRIENDLY) return { cls: "is-friendly", text: "Friendly" };
    if (d === D.NEUTRAL) return { cls: "is-neutral", text: "Neutral" };
    return { cls: "", text: "" };
  }

  function targetDistanceText(entry, target) {
    const from = (entry?.tokenId ? canvas?.tokens?.get?.(entry.tokenId) : null)
      ?? entry?.actor?.getActiveTokens?.()?.[0]
      ?? null;
    if (!from || from === target) return "";
    const d = tokenDistance(from, target);
    if (!Number.isFinite(d)) return "";
    const units = canvas?.scene?.grid?.units || canvas?.scene?.gridUnits || "ft";
    return `${Math.round(d * 10) / 10} ${units}`;
  }

  // AC only for the GM and the target's owners. Hit points are never shown as
  // numbers: see targetHealth().
  function targetStats(target) {
    const actor = target.actor;
    if (!actor || !(game.user.isGM || actor.isOwner)) return "";
    const ac = Number(actor.system?.attributes?.ac?.value);
    return Number.isFinite(ac) ? `AC ${ac}` : "";
  }

  // Health bar with no values, shown to everyone. The fill snaps to 10% steps
  // (any creature above 0 keeps a sliver), so the width does not give the
  // exact hit points away.
  function targetHealth(target) {
    const hp = target.actor?.system?.attributes?.hp;
    const value = Number(hp?.value);
    const max = Number(hp?.effectiveMax ?? hp?.max);
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;

    const ratio = Math.max(0, Math.min(1, value / max));
    const pct = ratio <= 0 ? 0 : Math.max(10, Math.ceil(ratio * 10) * 10);
    if (pct <= 0) return { pct, cls: "is-down", text: "Down" };
    if (pct <= 25) return { pct, cls: "is-low", text: "Badly hurt" };
    if (pct <= 50) return { pct, cls: "is-mid", text: "Bloodied" };
    return { pct, cls: "is-high", text: "Healthy" };
  }

  // Exact hit points for the window's own creature. Only the GM and owners
  // see them; temp HP is shown separately and is spent first on damage.
  function actorHp(actor) {
    const hp = actor?.system?.attributes?.hp;
    const value = Number(hp?.value);
    const max = Number(hp?.effectiveMax ?? hp?.max);
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return null;
    const temp = Math.max(0, Number(hp?.temp) || 0);
    const ratio = Math.max(0, Math.min(1, value / max));
    const cls = value <= 0 ? "is-down" : ratio <= .25 ? "is-low" : ratio <= .5 ? "is-mid" : "is-high";
    return { value, max, temp, pct: Math.round(ratio * 100), cls };
  }

  async function changeHp(actor, delta) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    const hp = actorHp(actor);
    if (!hp || !delta) return;

    if (delta < 0) {
      const fromTemp = Math.min(hp.temp, -delta);
      const fromValue = -delta - fromTemp;
      await actor.update({
        "system.attributes.hp.temp": hp.temp - fromTemp,
        "system.attributes.hp.value": Math.max(0, hp.value - fromValue)
      });
    } else {
      await actor.update({ "system.attributes.hp.value": Math.min(hp.max, hp.value + delta) });
    }
  }

  async function untarget(tokens) {
    for (const t of tokens) {
      try {
        t.setTarget(false, { releaseOthers: false, groupSelection: true });
      } catch (err) {
        console.warn("combat-master | could not release target:", err);
      }
    }
    game.user.broadcastActivity?.({ targets: Array.from(game.user.targets ?? []).map((t) => t.id) });
  }

  // Replace the user's targets with `tokens` (tokens already targeted stay so
  // they are not released and re-acquired).
  async function setTargetsTo(tokens) {
    const want = new Set(tokens);
    for (const t of currentTargets()) {
      if (want.has(t)) continue;
      try {
        t.setTarget(false, { releaseOthers: false, groupSelection: true });
      } catch (err) {
        console.warn("combat-master | could not release target:", err);
      }
    }
    for (const t of tokens) {
      if (Array.from(game.user.targets ?? []).some((x) => x.id === t.id)) continue;
      try {
        t.setTarget(true, { releaseOthers: false, groupSelection: true });
      } catch (err) {
        console.warn("combat-master | could not add target:", err);
      }
    }
    game.user.broadcastActivity?.({ targets: Array.from(game.user.targets ?? []).map((t) => t.id) });
  }

  // Target every visible, still-standing token hostile to the window's token
  // (for a player's friendly token: the enemies; for a monster's token: the
  // party). A neutral or tokenless window targets hostile-disposition tokens.
  async function targetHostiles(entry) {
    if (!canvas?.ready) return ui.notifications.warn("Open a scene first.");
    const D = CONST.TOKEN_DISPOSITIONS ?? { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };
    const from = (entry?.tokenId ? canvas?.tokens?.get?.(entry.tokenId) : null)
      ?? entry?.actor?.getActiveTokens?.()?.[0]
      ?? null;
    const want = from?.document?.disposition === D.HOSTILE ? D.FRIENDLY : D.HOSTILE;
    const hostiles = (canvas.tokens?.placeables ?? []).filter((t) => {
      if (!t?.actor || t === from) return false;
      if (!t.visible) return false;
      if (t.document?.disposition !== want) return false;
      if (targetHealth(t)?.pct === 0) return false;      // down / defeated
      return true;
    });
    if (!hostiles.length) return ui.notifications.info("No visible hostiles to target.");
    await setTargetsTo(hostiles);
    ui.notifications.info(`Targeted ${hostiles.length} hostile${hostiles.length === 1 ? "" : "s"}.`);
  }

  function panTo(token) {
    const c = token?.center;
    if (!c || !token.visible) return;
    canvas.animatePan?.({ x: c.x, y: c.y });
  }

  // The running encounter on the scene this user is looking at. game.combat
  // may point at a viewed but unstarted encounter, so a started one on the
  // current scene wins. Encounters on other scenes are never returned: their
  // tokens are not on this canvas.
  function activeCombat() {
    const direct = game.combat;
    if (direct?.started) return direct;

    const sceneId = canvas?.scene?.id;
    const startedHere = sceneId
      ? game.combats?.find?.((c) => c.started && c.scene?.id === sceneId)
      : null;
    if (startedHere) return startedHere;

    return game.combat ?? null;
  }

  // Turn numbers skip hidden combatants for players and for chat posts, so the
  // count does not reveal that something unseen is in the fight.
  function combatLine(actor, publicView = false) {
    const combat = activeCombat();
    if (!combat?.started) return "Out of combat";

    const turns = Array.from(combat.turns ?? []).filter((t) => !isSecret(t, publicView));
    const current = combat.combatant;
    const index = current ? turns.indexOf(current) : -1;
    const turnText = index >= 0 ? ` · Turn ${index + 1} of ${turns.length}` : "";
    const line = `Round ${combat.round ?? 1}${turnText}`;
    return current?.actor === actor ? line : `${line} · not current turn`;
  }

  // Core's own rule for Combat#nextTurn: the GM may always advance, and a
  // player may advance while their own creature has the turn. The combat
  // document itself has no ownership field, so testing OWNER on the Combat is
  // always false for players and must not be used here.
  function ownsCurrentTurn(combat) {
    const combatant = combat?.combatant;
    if (!combatant) return false;

    // Core's own turn test, used by the tracker to decide who may act.
    if (combatant.players?.includes?.(game.user)) return true;
    if (combatant.isOwner === true) return true;
    if (typeof combatant.testUserPermission === "function") {
      return combatant.testUserPermission(game.user, "OWNER") === true;
    }

    const actor = combatant.actor;
    if (!actor) return false;
    if (typeof actor.testUserPermission === "function") {
      return actor.testUserPermission(game.user, "OWNER") === true;
    }
    return actor.isOwner === true;
  }

  function canEndTurn() {
    const combat = activeCombat();
    if (!combat) return false;
    if (game.user.isGM) return true;
    // Only a GM can start the encounter.
    if (!combat.started) return false;
    return ownsCurrentTurn(combat);
  }

  /* ---------------------------- macro lookup ------------------------------ */

  function allMacros() {
    return game.macros?.contents ?? Array.from(game.macros ?? []);
  }

  // Loose (substring) matches need at least this many characters, so short
  // macro names such as "At" or "Ca" never hijack a launcher.
  const MIN_LOOSE = 4;

  // A macro this user cannot run must not shadow a built-in fallback.
  const usable = (m) => !!m && m.canExecute !== false;

  function exactMatch(macros, candidates) {
    for (const name of candidates.map(normalize).filter(Boolean)) {
      const hit = macros.find((m) => normalize(m.name) === name);
      if (hit) return hit;
    }
    return null;
  }

  function resolveMacro(id) {
    const macros = allMacros().filter(usable);
    const own = CFG.macroNames[id] ?? [];

    const exact = exactMatch(macros, own);
    if (exact) return exact;

    // Macros another launcher (or the reserved list) claims by exact name are
    // off limits, and so is a macro whose name holds a longer candidate of
    // theirs (for example "Opportunity Attacks" is never the Attack tile's
    // macro).
    const claimed = new Set();
    const otherNames = [];
    const groups = [...Object.entries(CFG.macroNames), ["__reserved", CFG.reservedMacroNames ?? []]];
    for (const [other, names] of groups) {
      if (other === id) continue;
      const hit = exactMatch(macros, names);
      if (hit) claimed.add(hit.id);
      otherNames.push(...names.map(normalize).filter((n) => n.length >= MIN_LOOSE));
    }

    for (const name of own.map(normalize).filter((n) => n.length >= MIN_LOOSE)) {
      const loose = macros.find((m) => {
        if (claimed.has(m.id)) return false;
        const n = normalize(m.name);
        if (!n.includes(name)) return false;
        return !otherNames.some((o) => o.length > name.length && n.includes(o));
      });
      if (loose) return loose;
    }
    return null;
  }

  // Lookups are cached for one render pass; render() clears the cache.
  let macroCache = null;

  function launcherMacro(id) {
    macroCache ??= new Map();
    if (!macroCache.has(id)) macroCache.set(id, resolveMacro(id));
    return macroCache.get(id);
  }

  async function runMacroDoc(macro) {
    // Never retry after a throw: a failed run may already have posted a roll.
    // Macro#execute may resolve before the companion finishes (an inner async
    // IIFE, or a dialog still open), so success only means "started".
    if (!usable(macro)) throw new Error(`You do not have permission to run "${macro.name}".`);
    return macro.execute();
  }

  /* ------------------------- built-in saving throw ------------------------- */
  // The Save tile must work even when roll-saving-throw.js is not in the world
  // (never created, renamed, or hidden from players). This is a trimmed copy:
  // pick an ability, roll it for every controlled token. The standalone macro
  // remains the full version and is preferred whenever it resolves.

  const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"];

  function abilityOptions() {
    const abilities = CONFIG?.DND5E?.abilities ?? {};
    const keys = Object.keys(abilities);
    const list = keys.length ? keys : ABILITY_KEYS;

    return list.map((key) => {
      const entry = abilities[key];
      const rawName = typeof entry === "string" ? entry : entry?.label ?? entry?.abbreviation ?? key;
      const rawAbbr = typeof entry === "string" ? key : entry?.abbreviation ?? key;
      const name = game.i18n?.localize?.(rawName) ?? rawName;
      const abbr = game.i18n?.localize?.(rawAbbr) ?? rawAbbr;
      return { key, label: `${name} (${abbr})` };
    });
  }

  function pickSave(content) {
    const DV2 = foundry.applications?.api?.DialogV2;

    if (DV2 && typeof DV2.wait === "function") {
      return DV2.wait({
        window: { title: "Roll saving throw" },
        content,
        buttons: [
          {
            action: "ok",
            label: "Roll",
            default: true,
            // v12 passes the <dialog> element as the third argument, v13+ the
            // application; the button's own form works on both.
            callback: (event, button, dialog) => {
              const root = button?.form ?? dialog?.element ?? dialog;
              return root?.querySelector?.('select[name="save"]')?.value ?? null;
            }
          },
          { action: "cancel", label: "Cancel", callback: () => null }
        ],
        rejectClose: false
      });
    }

    return new Promise((resolve) => {
      new Dialog({
        title: "Roll saving throw",
        content,
        buttons: {
          ok: {
            label: "Roll",
            callback: (root) => {
              // Classic Dialog hands back a jQuery object, v12+ a plain element.
              const sel = typeof root?.find === "function"
                ? root.find('select[name="save"]')[0]
                : root?.querySelector?.('select[name="save"]');
              resolve(sel?.value ?? null);
            }
          },
          cancel: { label: "Cancel", callback: () => resolve(null) }
        },
        default: "ok",
        close: () => resolve(null)
      }).render(true);
    });
  }

  async function runBuiltInSave() {
    const tokens = canvas?.tokens?.controlled ?? [];
    if (!tokens.length) {
      return ui.notifications.warn("Select at least one token first.");
    }

    const actors = [];
    const seen = new Set();
    for (const token of tokens) {
      const actor = token?.actor;
      if (!actor || seen.has(actor.id)) continue;
      seen.add(actor.id);
      actors.push(actor);
    }
    if (!actors.length) {
      return ui.notifications.warn("The selected tokens have no actors.");
    }

    const options = abilityOptions()
      .map((o) => `<option value="${esc(o.key)}">${esc(o.label)}</option>`)
      .join("");

    const content = `
      <div class="form-group">
        <label>Saving throw</label>
        <div class="form-fields"><select name="save">${options}</select></div>
      </div>`;

    const ability = await pickSave(content);
    // DialogV2 falls back to the button's action name ("ok") when a callback
    // yields nothing, so accept known ability keys only.
    if (!ability || !abilityOptions().some((o) => o.key === ability)) return;

    let rolled = 0;
    let failed = 0;

    for (const actor of actors) {
      try {
        if (typeof actor.rollSavingThrow === "function") {
          await actor.rollSavingThrow({ ability });
        } else if (typeof actor.rollAbilitySave === "function") {
          await actor.rollAbilitySave(ability);
        } else {
          failed += 1;
          continue;
        }
        rolled += 1;
      } catch (err) {
        console.error("combat-master | built-in saving throw failed:", err);
        failed += 1;
      }
    }

    const tail = failed ? `, ${failed} failed` : "";
    ui.notifications.info(`Rolled ${ability.toUpperCase()} save for ${rolled} actor(s)${tail}.`);
  }

  /* ------------------------ skill and ability checks ------------------------ */
  // Built in, for the actor the window shows. The system's own roll runs, so
  // its advantage / situational-bonus dialog and any module hooks apply.
  // dnd5e 4.1+ takes config objects (rollSkill({ skill }),
  // rollAbilityCheck({ ability })); older versions take the key
  // (rollSkill(key), rollAbilityTest(key)).

  const localize = (s) => game.i18n?.localize?.(s) ?? s;
  const signedMod = (n) => `${n >= 0 ? "+" : "−"}${Math.abs(n)}`;

  function abilityAbbr(key) {
    const entry = CONFIG?.DND5E?.abilities?.[key];
    const raw = typeof entry === "string" ? key : entry?.abbreviation ?? key;
    const text = localize(raw);
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
  }

  function skillChoices(actor) {
    const skills = actor?.system?.skills ?? {};
    const config = CONFIG?.DND5E?.skills ?? {};
    return Object.keys(skills).map((key) => {
      const entry = config[key];
      const name = localize(typeof entry === "string" ? entry : entry?.label ?? key);
      const ability = skills[key]?.ability ?? entry?.ability ?? "";
      const total = Number(skills[key]?.total ?? skills[key]?.mod);
      const abbr = ability ? ` (${abilityAbbr(ability)})` : "";
      return { key, name, label: `${name}${abbr}${Number.isFinite(total) ? `  ${signedMod(total)}` : ""}` };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  function abilityChoices(actor) {
    const abilities = actor?.system?.abilities ?? {};
    const config = CONFIG?.DND5E?.abilities ?? {};
    const keys = Object.keys(config).length ? Object.keys(config) : ABILITY_KEYS;
    return keys.filter((key) => key in abilities).map((key) => {
      const entry = config[key];
      const name = localize(typeof entry === "string" ? entry : entry?.label ?? key);
      const mod = Number(abilities[key]?.mod);
      return { key, name, label: `${name}${Number.isFinite(mod) ? `  ${signedMod(mod)}` : ""}` };
    });
  }

  // One dropdown, Roll / Cancel. Resolves to the chosen key or null.
  function pickFromList({ title, label, choices, selected }) {
    const options = choices
      .map((c) => `<option value="${esc(c.key)}"${c.key === selected ? " selected" : ""}>${esc(c.label)}</option>`)
      .join("");
    const content = `
      <div class="form-group">
        <label>${esc(label)}</label>
        <div class="form-fields"><select name="pick">${options}</select></div>
      </div>`;
    const valid = (v) => (choices.some((c) => c.key === v) ? v : null);

    const DV2 = foundry.applications?.api?.DialogV2;
    if (DV2 && typeof DV2.wait === "function") {
      return Promise.resolve(DV2.wait({
        window: { title },
        content,
        buttons: [
          {
            action: "ok",
            label: "Roll",
            default: true,
            callback: (event, button, dialog) => {
              const root = button?.form ?? dialog?.element ?? dialog;
              return root?.querySelector?.('select[name="pick"]')?.value ?? null;
            }
          },
          { action: "cancel", label: "Cancel", callback: () => null }
        ],
        rejectClose: false
      })).then(valid);
    }

    return new Promise((resolve) => {
      new Dialog({
        title,
        content,
        buttons: {
          ok: {
            label: "Roll",
            callback: (root) => {
              const sel = typeof root?.find === "function"
                ? root.find('select[name="pick"]')[0]
                : root?.querySelector?.('select[name="pick"]');
              resolve(valid(sel?.value ?? null));
            }
          },
          cancel: { label: "Cancel", callback: () => resolve(null) }
        },
        default: "ok",
        close: () => resolve(null)
      }).render(true);
    });
  }

  async function runBuiltInCheck(entry, kind) {
    const actor = entry?.actor;
    if (!actor) return ui.notifications.warn("Select a token or assign a character first.");
    if (!actor.isOwner) return ui.notifications.warn(`You do not own ${actor.name}.`);

    const isSkill = kind === "skill";
    const choices = isSkill ? skillChoices(actor) : abilityChoices(actor);
    if (!choices.length) return ui.notifications.warn(`${actor.name} has no ${isSkill ? "skills" : "abilities"}.`);

    const memoKey = isSkill ? "__cmLastSkill" : "__cmLastAbility";
    const key = await pickFromList({
      title: `${isSkill ? "Skill" : "Ability"} check — ${actor.name}`,
      label: isSkill ? "Skill" : "Ability",
      choices,
      selected: game[memoKey]
    });
    if (!key) return;
    game[memoKey] = key;

    const modern = typeof actor.rollAbilityCheck === "function";
    if (isSkill) {
      if (typeof actor.rollSkill !== "function") throw new Error("This system version cannot roll skill checks.");
      return modern ? actor.rollSkill({ skill: key }) : actor.rollSkill(key);
    }
    if (modern) return actor.rollAbilityCheck({ ability: key });
    if (typeof actor.rollAbilityTest === "function") return actor.rollAbilityTest(key);
    throw new Error("This system version cannot roll ability checks.");
  }

  // Launchers that still work without their companion macro. Skill and
  // Ability have no companion macro at all (builtInOnly).
  const BUILT_IN = {
    save: { hint: "Built in", run: runBuiltInSave },
    skill: { hint: "Built in", run: (entry) => runBuiltInCheck(entry, "skill") },
    ability: { hint: "Built in", run: (entry) => runBuiltInCheck(entry, "ability") }
  };

  /* --------------------------- death saving throws -------------------------- */
  // Shown while a character is at 0 HP, or still carries marks (for example
  // after being healed mid-fight, until the marks are cleared). Rolling goes
  // through the system's own rollDeathSave, so the 5e rules (nat 1 counts as
  // two failures, nat 20 regains 1 HP, three successes stabilise) and any
  // module hooks apply. The marks are plain actor data, so every client sees
  // them through updateActor.

  const DEATH_MAX = 3;

  function deathInfo(actor) {
    if (!actor) return null;
    if (!(CFG.deathSaveTypes ?? []).includes(actor.type)) return null;

    const attrs = actor.system?.attributes ?? {};
    const death = attrs.death;
    if (!death) return null;

    const clamp = (v) => Math.max(0, Math.min(DEATH_MAX, Number(v) || 0));
    const success = clamp(death.success);
    const failure = clamp(death.failure);
    const hp = Number(attrs.hp?.value);
    const dying = Number.isFinite(hp) && hp <= 0;
    if (!dying && !success && !failure) return null;

    return {
      hp,
      success,
      failure,
      dying,
      stable: success >= DEATH_MAX,
      dead: failure >= DEATH_MAX
    };
  }

  function deathStateText(info) {
    if (info.dead) return "Dead";
    if (info.stable) return "Stable";
    if (info.dying) return "Dying · 0 HP";
    return "Conscious";
  }

  async function rollDeathSave(actor) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    if (typeof actor.rollDeathSave !== "function") {
      return ui.notifications.warn("This system version cannot roll death saving throws.");
    }
    const info = deathInfo(actor);
    if (info?.dead) return ui.notifications.warn(`${actor.name} has already failed three death saves.`);
    if (info?.stable) return ui.notifications.info(`${actor.name} is already stable.`);
    await actor.rollDeathSave();
  }

  // Clicking the highest filled mark removes it; any other mark sets the count.
  async function setDeathMark(actor, kind, count) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    if (kind !== "success" && kind !== "failure") return;
    const info = deathInfo(actor);
    if (!info) return;

    const n = Math.max(0, Math.min(DEATH_MAX, Number(count) || 0));
    const next = info[kind] === n ? n - 1 : n;
    await actor.update({ [`system.attributes.death.${kind}`]: next });
  }

  /* ------------------------------- features ------------------------------- */
  // Class and species features with limited uses. dnd5e 4.x+ stores uses as
  // { max, spent, recovery: [{ period }] } with a derived value; 2.x / 3.x
  // store { value, max, per }. Activation comes from the first activity (4.x+)
  // or system.activation (2.x / 3.x).

  const FEATURE_SLOTS = ["action", "bonus", "reaction"];
  const ACTIVATION_LABEL = {
    action: "Action", bonus: "Bonus", reaction: "Reaction", minute: "Minute", hour: "Hour",
    day: "Day", special: "Special", legendary: "Legendary", lair: "Lair", mythic: "Mythic",
    crew: "Crew", none: ""
  };
  const PIP_LIMIT = 6;   // more uses than this show a counter instead of pips

  function firstActivity(item) {
    const acts = item.system?.activities;
    if (!acts) return null;
    try {
      const all = typeof acts.values === "function" ? [...acts.values()] : Object.values(acts);
      return all[0] ?? null;
    } catch {
      return null;
    }
  }

  function featureActivation(item) {
    return String(firstActivity(item)?.activation?.type ?? item.system?.activation?.type ?? "");
  }

  function featureUses(item) {
    const uses = item?.system?.uses;
    if (!uses) return null;
    const max = Number(uses.max);
    if (!Number.isFinite(max) || max <= 0) return null;

    let value = Number(uses.value);
    if (!Number.isFinite(value)) value = max - (Number(uses.spent) || 0);
    value = Math.max(0, Math.min(max, Math.round(value)));

    const period = uses.recovery?.[0]?.period ?? uses.per ?? "";
    return { value, max, period };
  }

  function periodLabel(period) {
    if (!period) return "";
    const entry = CONFIG?.DND5E?.limitedUsePeriods?.[period];
    const raw = typeof entry === "string" ? entry : entry?.label ?? period;
    const text = game.i18n?.localize?.(raw) ?? raw;
    return period === "charges" ? "" : text;
  }

  function featureList(actor) {
    if (!actor?.items) return [];
    const types = CFG.featureTypes ?? ["feat"];
    const order = (a) => {
      const i = FEATURE_SLOTS.indexOf(a);
      return i === -1 ? FEATURE_SLOTS.length : i;
    };

    return actor.items
      .filter((item) => types.includes(item.type))
      .map((item) => ({ item, uses: featureUses(item), activation: featureActivation(item) }))
      .filter((f) => f.uses || (CFG.featureFilter === "active" && FEATURE_SLOTS.includes(f.activation)))
      .sort((a, b) => order(a.activation) - order(b.activation) || a.item.name.localeCompare(b.item.name));
  }

  // Plain-text item description for hover tooltips. Strips HTML and turns
  // enrichers (@UUID[...]{Label}, [[/r 1d6]], &Reference[...]) into their text.
  const DESC_LIMIT = 700;
  const descCache = new Map();

  function itemDescription(item) {
    const sys = item?.system ?? {};
    const raw = typeof sys.description === "string" ? sys.description : sys.description?.value ?? "";
    if (!raw) return "";
    const cacheKey = `${item.uuid ?? item.id}:${raw.length}:${raw.slice(0, 32)}`;
    if (descCache.has(cacheKey)) return descCache.get(cacheKey);

    let html = String(raw)
      .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
      .replace(/&\w+\[([^\]]*)\]/g, "$1")
      .replace(/@\w+\[([^\]]*)\]/g, (_, ref) => ref.split(/[.|]/).pop().replace(/^\w+=/, ""))
      .replace(/\[\[\/\w+\s+([^\]]*)\]\](\{([^}]*)\})?/g, (_, roll, __, label) => label || roll)
      .replace(/\[\[([^\]]*)\]\]/g, "$1")
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\s*li[^>]*>/gi, "\n• ")
      .replace(/<\/\s*(p|div|h[1-6]|li|tr|blockquote|section)\s*>/gi, "\n");

    const doc = new DOMParser().parseFromString(html, "text/html");
    let text = (doc.body?.textContent ?? "")
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text.length > DESC_LIMIT) text = `${text.slice(0, DESC_LIMIT).replace(/\s+\S*$/, "")}…`;

    descCache.set(cacheKey, text);
    return text;
  }

  // Hover tooltip attributes: Foundry's own tooltip (data-tooltip), styled
  // through the wpn-cm-tooltip class so long descriptions wrap.
  function tipAttrs(item, lead = "") {
    const desc = itemDescription(item);
    const text = [lead, desc].filter(Boolean).join("\n\n");
    if (!text) return "";
    return ` data-tooltip="${esc(text)}" data-tooltip-class="wpn-cm-tooltip"`;
  }

  async function useFeature(entry, itemId) {
    const actor = entry.actor;
    const item = actor.items?.get?.(itemId);
    if (!item) return ui.notifications.warn("That feature no longer exists.");
    if (!actor.isOwner) return ui.notifications.warn("You do not own this creature.");

    const uses = featureUses(item);
    if (uses && uses.value <= 0) {
      const when = periodLabel(uses.period);
      return ui.notifications.warn(`${item.name} has no uses left${when ? ` (recovers: ${when})` : ""}.`);
    }

    // Templates and self-targeted healing follow the window's token.
    await selectActiveToken(entry);

    const result = await useItemActivity(item, null);
    if (result === false) return ui.notifications.warn("This system version cannot use items from here.");

    // A cancelled usage dialog resolves to nothing: keep the slot free.
    if (!result) return;

    const slot = featureActivation(item);
    if (CFG.autoMarkSlots && FEATURE_SLOTS.includes(slot)) {
      getState(entry.key)[slot] = true;
    }

    // A feature with configured effects (e.g. a monster feature that
    // frightens) applies them to the targets recorded on its usage card, with
    // the per-turn note stored on the effect for the Conditions panel.
    if (result?.message) {
      try {
        await fmAutoApplyFromMessage(result.message, { caster: actor, sourceName: item.name });
      } catch (err) {
        console.warn("combat-master | could not apply " + item.name + " effects:", err);
      }
    }
  }

  // Spell slots live on the actor: system.spells.spell1..spell9 and .pact,
  // each { value, max } with max already derived from class levels. Same
  // layout on dnd5e 2.x - 5.x.
  const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

  function spellSlots(actor) {
    const spells = actor?.system?.spells;
    if (!spells) return [];
    const out = [];
    const read = (key, label) => {
      const s = spells[key];
      const max = Number(s?.max);
      if (!Number.isFinite(max) || max <= 0) return;
      const value = Math.max(0, Math.min(max, Math.round(Number(s.value) || 0)));
      out.push({ key, label, value, max });
    };
    for (let lvl = 1; lvl <= 9; lvl++) read(`spell${lvl}`, ORDINAL[lvl]);
    const pactLevel = Number(spells.pact?.level);
    read("pact", Number.isFinite(pactLevel) && pactLevel > 0 ? `Pact (${ORDINAL[pactLevel] ?? pactLevel})` : "Pact");
    return out;
  }

  async function setSpellSlots(actor, key, value) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    const slot = spellSlots(actor).find((s) => s.key === key);
    if (!slot) return;
    const v = Math.max(0, Math.min(slot.max, Math.round(Number(value) || 0)));
    await actor.update({ [`system.spells.${key}.value`]: v });
  }

  /* ------------------------- available options ---------------------------- */
  // What the actor can do with each slot right now: its items (by the
  // activation type of each activity on 4.x+, of the item on 2.x / 3.x) plus
  // the standard actions everyone has. Only usable things are listed: features
  // with uses left. Weapons and the Unarmed Strike go through the Attack tile's
  // picker. Non-weapon objects (consumables in stock, equipped gear, tools) go
  // to the separate Use tab. Spells are left out: the Cast tile covers them.

  const OPTION_ITEM_TYPES = ["feat"];
  const MARTIAL_ARTS_ID = "unarmed-strike:flurry";  // the bonus-action Martial Arts strike
  const hasMartialArts = (actor) => !!actor.items?.some?.((i) =>
    (i.type === "feat" && /^martial arts$/i.test(i.name ?? ""))
    || (i.type === "class" && /^monk$/i.test(i.name ?? "")));
  const USE_ITEM_TYPES = ["consumable", "equipment", "tool", "loot"];
  const KIND_ORDER = { weapon: 1, feat: 2, consumable: 3, equipment: 4, tool: 5, loot: 6, standard: 7 };
  const USE_TAB = { id: "use", label: "Use", icon: "fa-hand", cls: "wpn-cm-usetab" };
  const AVAIL_TABS = [...SLOTS, USE_TAB];

  // dnd5e 4.x warns unless Item5e#use gets { legacy: false }; 5.x dropped the
  // legacy path, 2.x / 3.x take (config, options).
  function sysNewer(v) {
    const version = String(game.system?.version ?? "0");
    const isNewer = foundry.utils?.isNewerVersion;
    return typeof isNewer === "function" ? isNewer(version, v) : parseFloat(version) > parseFloat(v);
  }
  const itemUseConfig = () => (sysNewer("3.99") && !sysNewer("4.99") ? { legacy: false } : {});

  // Runs one activity (4.x+) or the whole item. Resolves to the system's
  // result (falsy when the usage dialog was cancelled), or false when the
  // item cannot be used from a macro.
  async function useItemActivity(item, activityId) {
    const activity = activityId ? item.system?.activities?.get?.(activityId) ?? null : null;
    if (activity && typeof activity.use === "function") return (await activity.use()) ?? null;
    if (typeof item.use === "function") return (await item.use(itemUseConfig())) ?? null;
    if (typeof item.roll === "function") return (await item.roll()) ?? null;
    return false;
  }

  // [{ type, activityId }] per activation type. Several activities of the same
  // type collapse to the item, so the system asks which one to use.
  function itemActivations(item) {
    const acts = item.system?.activities;
    let list = [];
    try {
      list = acts ? (typeof acts.values === "function" ? [...acts.values()] : Object.values(acts)) : [];
    } catch {
      list = [];
    }
    if (!list.length) {
      const t = String(item.system?.activation?.type ?? "");
      return t ? [{ type: t, activityId: null }] : [];
    }

    const byType = new Map();
    for (const a of list) {
      const t = String(a?.activation?.type ?? "");
      if (!t) continue;
      byType.set(t, byType.has(t) ? null : a.id);
    }
    return [...byType].map(([type, activityId]) => ({ type, activityId }));
  }

  // Same rules as cast-spell.js: 5.1+ uses system.method / system.prepared,
  // older versions system.preparation.
  function spellMethod(sp) {
    const sys = sp.system ?? {};
    if (typeof sys.method === "string") return sys.method || "spell";
    return sys.preparation?.mode || "prepared";
  }

  function spellUnprepared(sp) {
    const sys = sp.system ?? {};
    if (!(Number(sys.level) > 0)) return false;
    if (typeof sys.method === "string") {
      const canPrepare = typeof sys.canPrepare === "boolean"
        ? sys.canPrepare
        : !!CONFIG.DND5E?.spellcasting?.[sys.method]?.prepares;
      const unprepared = CONFIG.DND5E?.spellPreparationStates?.unprepared?.value ?? 0;
      return canPrepare && Number(sys.prepared) === unprepared;
    }
    return sys.preparation?.mode === "prepared" && !sys.preparation?.prepared;
  }

  function hasSlotFor(actor, level) {
    const spells = actor.system?.spells ?? {};
    for (let l = level; l <= 9; l++) {
      const s = spells[`spell${l}`];
      if (Number(s?.max) > 0 && Number(s?.value) > 0) return true;
    }
    const pact = spells.pact;
    return Number(pact?.value) > 0 && Number(pact?.level) >= level;
  }

  function spellCastable(actor, sp) {
    const level = Number(sp.system?.level) || 0;
    if (!level) return true;
    if (spellUnprepared(sp)) return false;
    const method = spellMethod(sp);
    if (method === "atwill" || method === "innate") return true;
    if (method === "ritual") return false;
    return hasSlotFor(actor, level);
  }

  function itemAvailable(actor, item) {
    const sys = item.system ?? {};
    if (item.type === "equipment" && sys.equipped === false) return false;

    const qty = Number(sys.quantity);
    if (item.type === "consumable" && Number.isFinite(qty) && qty <= 0) return false;

    const uses = featureUses(item);
    // An empty consumable with more in the stack opens the next one.
    if (uses && uses.value <= 0 && !(item.type === "consumable" && qty > 1)) return false;

    return item.type === "spell" ? spellCastable(actor, item) : true;
  }

  function optionTag(item) {
    const sys = item.system ?? {};
    if (item.type === "spell") {
      const level = Number(sys.level) || 0;
      if (!level) return "Cantrip";
      const method = spellMethod(item);
      const extra = method === "pact" ? " · Pact" : method === "atwill" ? " · At will" : method === "innate" ? " · Innate" : "";
      return `${ORDINAL[level] ?? level}${extra}`;
    }
    const uses = featureUses(item);
    const usesText = uses ? ` · ${uses.value}/${uses.max}` : "";
    if (item.type === "weapon") return `Weapon${usesText}`;
    if (item.type === "feat") return `Feature${usesText}`;
    const qty = Number(sys.quantity);
    return `Item${Number.isFinite(qty) && qty > 1 ? ` ×${qty}` : ""}${usesText}`;
  }

  const hasItemNamed = (actor, re) => actor.items?.some?.((i) => re.test(i.name ?? ""));

  // Standard options everyone has. Cunning Action adds Dash / Disengage /
  // Hide as bonus actions. Every character can make an Unarmed Strike, so
  // Opportunity Attack is always offered.
  function standardOptions(actor) {
    const out = { action: [...(CFG.standardActions ?? [])], bonus: [], reaction: [] };
    if (hasItemNamed(actor, /cunning action/i)) out.bonus.push("Dash", "Disengage", "Hide");
    out.reaction.push("Opportunity Attack");
    return out;
  }

  // Cached per render so a click resolves the exact option it was drawn from.
  let optionCache = new Map();

  function availableOptions(actor) {
    const groups = { action: [], bonus: [], reaction: [], use: [] };
    if (!actor?.items) return groups;

    for (const item of actor.items) {
      if (USE_ITEM_TYPES.includes(item.type)) {
        const activations = itemActivations(item);
        if (!activations.length || !itemAvailable(actor, item)) continue;
        // One row per object: several activities leave the choice to the
        // system's usage dialog.
        const only = activations.length === 1 ? activations[0] : null;
        const costs = activations
          .map((a) => ACTIVATION_LABEL[a.type] ?? a.type)
          .filter(Boolean);
        groups.use.push({
          key: `use:${item.id}:${only?.activityId ?? ""}`,
          slot: FEATURE_SLOTS.includes(only?.type) ? only.type : null,
          kind: item.type,
          itemId: item.id,
          activityId: only?.activityId ?? null,
          name: item.name,
          img: item.img,
          tag: [optionTag(item), ...new Set(costs)].join(" · "),
          level: 0
        });
        continue;
      }
      if (!OPTION_ITEM_TYPES.includes(item.type)) continue;
      const activations = itemActivations(item).filter((a) => FEATURE_SLOTS.includes(a.type));
      if (!activations.length || !itemAvailable(actor, item)) continue;
      for (const { type, activityId } of activations) {
        groups[type].push({
          key: `${type}:${item.id}:${activityId ?? ""}`,
          slot: type,
          kind: item.type,
          itemId: item.id,
          activityId,
          name: item.name,
          img: item.img,
          tag: optionTag(item),
          level: Number(item.system?.level) || 0
        });
      }
    }

    if (hasMartialArts(actor)) {
      groups.bonus.push({
        key: `weapon:${MARTIAL_ARTS_ID}::`,
        slot: "bonus",
        kind: "weapon",
        itemId: MARTIAL_ARTS_ID,
        activityId: null,
        name: "Martial Arts Strike",
        img: "icons/skills/melee/unarmed-punch-fist.webp",
        tag: "Weapon",
        level: 0
      });
    }

    for (const slot of [...FEATURE_SLOTS, USE_TAB.id]) {
      groups[slot].sort((a, b) =>
        (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
        || a.level - b.level
        || a.name.localeCompare(b.name));
    }
    return groups;
  }

  // Standard actions: mark the slot (Dash also doubles movement) and, when
  // CFG.announceStandard is on, tell the table in chat.
  async function takeStandard(entry, slot, name) {
    const st = getState(entry.key);
    st[slot] = true;
    if (/^dash$/i.test(name)) st.dash = true;
    const slotName = SLOTS.find((s) => s.id === slot)?.label ?? slot;
    lastStatus = `${slotName} used: ${name}.`;

    if (!CFG.announceStandard) return;
    const who = entry.combatant ? label(entry.combatant, true) : entry.actor.name;
    const how = slot === "action" ? "" : slot === "bonus" ? " as a bonus action" : " as a reaction";
    try {
      await ChatMessage.create(applyMessageMode({
        speaker: ChatMessage.getSpeaker({ actor: entry.actor }),
        content: `<p><strong>${esc(who)}</strong> takes the <strong>${esc(name)}</strong> action${how}.</p>`
      }));
    } catch (err) {
      console.warn("combat-master | standard action message failed:", err);
    }
  }

  async function useOption(entry, key) {
    const opt = optionCache.get(key);
    if (!opt) return;
    if (!entry.actor.isOwner) return ui.notifications.warn("You do not own this creature.");

    if (opt.kind === "standard") {
      if (opt.name === "Opportunity Attack") {
        if (resolveMacro("attack")) return launch("attack", { slot: "reaction" });
        getState(entry.key).reaction = true;
        return ui.notifications.info("Reaction marked. Roll the attack from the sheet.");
      }
      return takeStandard(entry, opt.slot, opt.name);
    }

    // Weapon attacks go through the weapon macro, preselected, so they get
    // its hit / damage / apply card. The macro stamps the slot on the card.
    // The built-in Unarmed Strike has no item, so it is passed by its id.
    if (opt.kind === "weapon" && resolveMacro("attack")) {
      return launch("attack", { itemId: opt.itemId, slot: opt.slot });
    }

    const item = entry.actor.items?.get?.(opt.itemId);
    if (!item) return ui.notifications.warn("That item no longer exists.");

    // launch() keeps its own busy flag, so only the direct use sets it here.
    busy = "option";
    render();
    try {
      await selectActiveToken(entry);
      const result = await useItemActivity(item, opt.activityId);
      if (result === false) ui.notifications.warn("This system version cannot use items from here.");
      // In combat the usage card marks the slot (see onChatMessageCreated).
      if (result?.message) {
        try {
          await fmAutoApplyFromMessage(result.message, { caster: entry.actor, sourceName: item.name });
        } catch (err) {
          console.warn("combat-master | could not apply " + item.name + " effects:", err);
        }
      }
    } finally {
      busy = null;
      render();
    }
  }

  async function setFeatureUses(actor, itemId, value) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    const item = actor.items?.get?.(itemId);
    const uses = featureUses(item);
    if (!uses) return;

    const v = Math.max(0, Math.min(uses.max, Math.round(Number(value) || 0)));
    // 4.x+ stores spent uses; older versions store the remaining value.
    const spentModel = item._source?.system?.uses?.spent !== undefined;
    await item.update(spentModel
      ? { "system.uses.spent": uses.max - v }
      : { "system.uses.value": v });
  }

  async function clearDeathMarks(actor) {
    if (!actor?.isOwner) return ui.notifications.warn("You do not own this creature.");
    await actor.update({
      "system.attributes.death.success": 0,
      "system.attributes.death.failure": 0
    });
  }

  /* ------------------------------- styles --------------------------------- */

  const style = `
    /* Keep the window on screen and scroll its body when content is taller. */
    .wpn-combat-master { max-height: calc(100vh - 20px); }
    .wpn-combat-master .window-content {
      min-height: 0; overflow-x: hidden; overflow-y: auto;
      scrollbar-gutter: stable; scrollbar-width: thin;
    }

    .wpn-cm {
      --cm-action: #1a7f37;
      --cm-bonus: #94660d;
      --cm-reaction: #2c5f9e;
      --cm-move: #7a5c2e;
      --cm-use: #6b4c9a;
      display: flex; flex-direction: column; gap: 12px;
      padding: 2px 2px 4px;
      line-height: 1.35;
    }

    .wpn-cm-head {
      display: flex; align-items: center; gap: 12px;
      padding-bottom: 10px; border-bottom: 1px solid rgba(0, 0, 0, .12);
    }
    .wpn-cm-portrait {
      width: 44px; height: 44px; flex: 0 0 44px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .2); border-radius: 6px;
      background: rgba(0, 0, 0, .05);
    }
    #tooltip.wpn-cm-tooltip, .wpn-cm-tooltip {
      max-width: 340px; text-align: left; white-space: pre-line;
      font-size: 12px; line-height: 1.4;
    }
    .wpn-cm-head-text { flex: 1 1 auto; min-width: 0; }
    .wpn-cm-hp {
      display: flex; flex-direction: column; align-items: stretch; gap: 3px;
      flex: 0 0 auto; min-width: 76px; padding: 3px 6px;
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 6px; background: rgba(0, 0, 0, .04);
      line-height: 1.1; text-align: center;
    }
    .wpn-cm-hp-row { display: flex; align-items: center; justify-content: center; gap: 4px; }
    .wpn-cm-hp-val { font-weight: 700; font-size: 1em; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .wpn-cm-hp-val small { font-weight: 400; font-size: .8em; opacity: .7; }
    .wpn-cm-hp-temp { font-size: .72em; color: #2c5f9e; font-weight: 700; white-space: nowrap; }
    .wpn-cm-hp .wpn-cm-hpbar { min-width: 0; margin-top: 0; height: 5px; }
    .wpn-cm-hp button {
      flex: 0 0 auto; width: 18px; height: 18px; min-height: 0; padding: 0; margin: 0;
      font-size: 12px; line-height: 1; cursor: pointer;
    }
    .wpn-cm-sheet {
      flex: 0 0 auto; align-self: flex-start;
      width: auto; height: auto; min-height: 0; margin: 0; padding: 3px 8px;
      font-size: .8em; line-height: 1.2; white-space: nowrap; cursor: pointer;
    }
    .wpn-cm-sheet i { margin-right: 4px; }
    .wpn-cm-name { font-size: 1.05em; font-weight: 700; line-height: 1.2; }
    .wpn-cm-sub {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
      font-size: .8em; opacity: .72;
    }
    .wpn-cm-badge {
      padding: 0 6px; border-radius: 999px; opacity: 1;
      background: rgba(26, 127, 55, .14); color: #1a7f37; font-weight: 700;
    }

    .wpn-cm-slots { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .wpn-cm-slot {
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      height: auto; min-height: 0; padding: 10px 6px;
      font-family: inherit; font-size: inherit; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .04);
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 6px;
      transition: background .1s ease, border-color .1s ease, opacity .1s ease;
    }
    .wpn-cm-slot:hover { background: rgba(0, 0, 0, .07); border-color: rgba(0, 0, 0, .24); }
    .wpn-cm-slot:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-slot i { font-size: 1.2em; color: var(--slot); }
    .wpn-cm-slot-name {
      font-size: .78em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em;
    }
    .wpn-cm-slot-state { font-size: .74em; opacity: .6; }
    .wpn-cm-slot.is-used { opacity: .5; border-style: dashed; background: transparent; }
    .wpn-cm-slot.is-used .wpn-cm-slot-name { text-decoration: line-through; }
    .wpn-cm-slot.is-used .wpn-cm-slot-state { opacity: .9; }
    .wpn-cm-action { --slot: var(--cm-action); }
    .wpn-cm-bonus { --slot: var(--cm-bonus); }
    .wpn-cm-reaction { --slot: var(--cm-reaction); }
    .wpn-cm-usetab { --slot: var(--cm-use); }

    .wpn-cm-avail {
      display: flex; flex-direction: column; gap: 8px;
      padding: 10px 12px; background: rgba(0, 0, 0, .03);
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 5px;
    }
    .wpn-cm-avail-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .wpn-cm-avail-tab {
      display: flex; align-items: center; justify-content: center; gap: 6px;
      height: auto; min-height: 28px; padding: 4px 8px; margin: 0;
      font-family: inherit; font-size: .84em; font-weight: 700; color: inherit; cursor: pointer;
      background: transparent; border: 1px solid rgba(0, 0, 0, .14); border-radius: 4px;
      box-shadow: inset 0 -2px 0 transparent;
    }
    .wpn-cm-avail-tab:hover { background: rgba(0, 0, 0, .05); }
    .wpn-cm-avail-tab:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-avail-tab.is-active { background: rgba(0, 0, 0, .06); box-shadow: inset 0 -3px 0 var(--slot); }
    .wpn-cm-avail-tab.is-used { opacity: .6; }
    .wpn-cm-avail-count {
      min-width: 18px; padding: 0 5px; border-radius: 999px;
      font-size: .9em; background: rgba(0, 0, 0, .08); font-variant-numeric: tabular-nums;
    }
    .wpn-cm-avail-used {
      display: flex; align-items: center; gap: 6px; margin: 0;
      font-size: .82em; color: #94660d;
    }
    .wpn-cm-avail.is-spent .wpn-cm-opts, .wpn-cm-avail.is-spent .wpn-cm-chips { opacity: .6; }
    .wpn-cm-avail-none { margin: 0; font-size: .84em; opacity: .65; }
    .wpn-cm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .wpn-cm-chip {
      flex: 0 0 auto; width: auto; height: auto; min-height: 24px; padding: 2px 10px; margin: 0;
      font-family: inherit; font-size: .8em; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .05); border: 1px solid rgba(0, 0, 0, .16); border-radius: 999px;
    }
    .wpn-cm-chip:hover:not(:disabled) { background: rgba(0, 0, 0, .1); }
    .wpn-cm-chip:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-opts { display: flex; flex-direction: column; gap: 4px; max-height: 230px; overflow-y: auto; }
    .wpn-cm-opt {
      display: flex; align-items: center; gap: 9px; width: 100%;
      height: auto; min-height: 0; padding: 5px 8px 5px 6px; margin: 0;
      font-family: inherit; font-size: inherit; color: inherit; text-align: left; cursor: pointer;
      background: rgba(0, 0, 0, .04); border: 1px solid transparent; border-radius: 4px;
    }
    .wpn-cm-opt:hover:not(:disabled) { background: rgba(0, 0, 0, .08); border-color: rgba(0, 0, 0, .14); }
    .wpn-cm-opt:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-opt:disabled { cursor: default; opacity: .6; }
    .wpn-cm-opt-img {
      width: 26px; height: 26px; flex: 0 0 26px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px; background: rgba(0, 0, 0, .05);
    }
    .wpn-cm-opt-name { flex: 1 1 auto; min-width: 0; font-weight: 600; font-size: .9em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wpn-cm-opt-tag { flex: 0 0 auto; font-size: .76em; opacity: .7; white-space: nowrap; }

    .wpn-cm-free {
      display: flex; align-items: center; gap: 8px; width: 100%;
      height: auto; min-height: 0; padding: 8px 10px;
      font-family: inherit; font-size: .88em; color: inherit; text-align: left; cursor: pointer;
      background: rgba(0, 0, 0, .03);
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 5px;
    }
    .wpn-cm-free:hover { background: rgba(0, 0, 0, .06); }
    .wpn-cm-free:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-free-state { margin-left: auto; font-size: .85em; opacity: .6; }
    .wpn-cm-free.is-used { opacity: .55; }
    .wpn-cm-free.is-used .wpn-cm-free-label { text-decoration: line-through; }

    .wpn-cm-move {
      padding: 10px 12px; background: rgba(0, 0, 0, .03);
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 5px;
    }
    .wpn-cm-move-head {
      display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
    }
    .wpn-cm-move-title {
      font-size: .72em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em; opacity: .65;
    }
    .wpn-cm-move-value { font-weight: 700; font-variant-numeric: tabular-nums; }
    .wpn-cm-move.is-over .wpn-cm-move-value { color: #b42318; }
    .wpn-cm-bar {
      height: 9px; margin: 8px 0 8px;
      border-radius: 999px; background: rgba(0, 0, 0, .1); overflow: hidden;
    }
    .wpn-cm-bar span {
      display: block; height: 100%; border-radius: 999px;
      background: var(--cm-move); transition: width .15s ease;
    }
    .wpn-cm-bar.is-over span { background: #b42318; }
    .wpn-cm-move-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: .86em;
    }
    .wpn-cm-move-left { opacity: .7; }
    .wpn-cm-adjust { display: flex; gap: 6px; }
    .wpn-cm-adjust button {
      height: auto; min-height: 24px; padding: 2px 8px;
      font-family: inherit; font-size: 11px; font-weight: 600; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .06);
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 3px;
    }
    .wpn-cm-adjust button:hover { background: rgba(0, 0, 0, .1); }
    .wpn-cm-adjust button.is-on {
      background: rgba(122, 92, 46, .22); border-color: rgba(122, 92, 46, .5);
    }
    .wpn-cm-adjust button:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }

    .wpn-cm-death {
      --death: #b42318;
      padding: 10px 12px; background: rgba(180, 35, 24, .06);
      border: 1px solid rgba(180, 35, 24, .35); border-radius: 5px;
    }
    .wpn-cm-death.is-stable { --death: #1a7f37; background: rgba(26, 127, 55, .06); border-color: rgba(26, 127, 55, .35); }
    .wpn-cm-death.is-dead { background: rgba(0, 0, 0, .08); border-color: rgba(0, 0, 0, .3); }
    .wpn-cm-death-head {
      display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
    }
    .wpn-cm-death-title {
      font-size: .72em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em; opacity: .65;
    }
    .wpn-cm-death-state { font-weight: 700; color: var(--death); }
    .wpn-cm-death.is-dead .wpn-cm-death-state { color: inherit; }
    .wpn-cm-death-rows { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 8px 0 10px; }
    .wpn-cm-death-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: .86em; }
    .wpn-cm-pips { display: flex; gap: 4px; }
    .wpn-cm-pip {
      width: 24px; height: 24px; min-height: 0; padding: 0; margin: 0;
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; line-height: 1; color: inherit; cursor: pointer;
      background: transparent; border: 1px solid transparent; border-radius: 50%;
    }
    .wpn-cm-pip:hover:not(:disabled) { background: rgba(0, 0, 0, .07); }
    .wpn-cm-pip:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-pip:disabled { cursor: default; }
    .wpn-cm-pip i { margin: 0; opacity: .45; }
    .wpn-cm-pip.is-on i { opacity: 1; }
    .wpn-cm-pip.is-success.is-on i { color: #1a7f37; }
    .wpn-cm-pip.is-failure.is-on i { color: #b42318; }
    .wpn-cm-death-foot { display: flex; gap: 8px; }
    .wpn-cm-death-foot button {
      display: flex; align-items: center; justify-content: center; gap: 5px;
      height: auto; min-height: 28px; padding: 4px 10px; margin: 0;
      font-family: inherit; font-size: .86em; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .05);
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 4px;
    }
    .wpn-cm-death-foot button:hover:not(:disabled) { background: rgba(0, 0, 0, .09); }
    .wpn-cm-death-foot button:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-death-foot button:disabled { opacity: .5; cursor: default; }
    .wpn-cm-death-foot button.is-primary {
      flex: 1 1 auto; font-weight: 700;
      background: rgba(180, 35, 24, .12); border-color: rgba(180, 35, 24, .4);
    }
    .wpn-cm-death-foot button.is-primary:hover:not(:disabled) { background: rgba(180, 35, 24, .2); }

    .wpn-cm-conds {
      padding: 8px 10px; border-radius: 5px;
      background: rgba(176, 132, 24, .07); border: 1px solid rgba(176, 132, 24, .3);
    }
    .wpn-cm-conds-head {
      display: flex; align-items: center; gap: 6px;
      font-size: .72em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em; opacity: .7;
      margin-bottom: 5px;
    }
    .wpn-cm-conds-list { display: flex; flex-direction: column; gap: 4px; }
    .wpn-cm-cond {
      display: flex; align-items: flex-start; gap: 7px;
      padding: 3px 6px; border-radius: 4px; background: rgba(0, 0, 0, .04);
    }
    .wpn-cm-cond.has-note { background: rgba(176, 132, 24, .12); }
    .wpn-cm-cond-img {
      width: 20px; height: 20px; flex: 0 0 20px; object-fit: cover;
      margin: 0; border: 0; border-radius: 3px;
    }
    .wpn-cm-cond > i { width: 20px; flex: 0 0 20px; text-align: center; opacity: .7; }
    .wpn-cm-cond-text {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px;
      min-width: 0; font-size: .86em;
    }
    .wpn-cm-cond-name { font-weight: 700; }
    .wpn-cm-cond-source { opacity: .62; font-size: .9em; }
    .wpn-cm-cond-note {
      flex: 1 1 100%; font-weight: 600; color: #8a5a00;
      font-variant-numeric: tabular-nums;
    }

    .wpn-cm-grid {
      display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
      align-items: stretch;
    }
    .wpn-cm-launch {
      display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 3px 10px;
      align-items: center; width: 100%; box-sizing: border-box;
      height: auto; min-height: 52px; padding: 9px 12px;
      font-family: inherit; font-size: inherit; text-align: left;
      color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .04);
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 6px;
      transition: background .1s ease, border-color .1s ease;
    }
    .wpn-cm-launch:hover { background: rgba(0, 0, 0, .075); border-color: rgba(0, 0, 0, .24); }
    .wpn-cm-launch:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-launch i { grid-row: 1 / span 2; font-size: 1.15em; color: #7a5c2e; text-align: center; }
    .wpn-cm-launch-label { font-weight: 700; font-size: .94em; }
    .wpn-cm-launch-hint {
      font-size: .76em; opacity: .65;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .wpn-cm-launch.is-busy { opacity: .6; pointer-events: none; }
    .wpn-cm-launch.is-blocked { opacity: .55; }
    .wpn-cm-launch.is-unavailable,
    .wpn-cm-launch.is-unavailable:hover {
      opacity: .45; cursor: default; filter: grayscale(1);
      background: rgba(0, 0, 0, .02); border-color: rgba(0, 0, 0, .12);
    }
    .wpn-cm-launch.is-missing { border-style: dashed; }
    .wpn-cm-launch.is-missing i { color: #b42318; }
    .wpn-cm-launch.is-built-in { border-style: dotted; }
    .wpn-cm-launch.is-built-in i { color: var(--cm-reaction); }
    .wpn-cm-launch.is-wide { grid-column: 1 / -1; }

    .wpn-cm-status {
      margin: 0; padding: 7px 10px; border-radius: 5px;
      font-size: .82em; background: rgba(0, 0, 0, .04);
    }
    .wpn-cm-status.is-bad { color: #b42318; background: rgba(180, 35, 24, .08); }

    .wpn-cm-foot { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
    .wpn-cm-foot-row { display: flex; align-items: stretch; gap: 8px; }
    .wpn-cm-foot-row button {
      flex: 1 1 0; display: flex; align-items: center; justify-content: center; gap: 5px;
      height: auto; min-height: 32px; padding: 6px 10px; min-width: 0;
      font-family: inherit; font-size: .86em; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .05);
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 4px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .wpn-cm-foot-row button:hover { background: rgba(0, 0, 0, .09); }
    .wpn-cm-foot-row button:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-foot-row button.is-primary {
      font-weight: 700;
      background: rgba(122, 92, 46, .16);
      border-color: rgba(122, 92, 46, .45);
    }
    .wpn-cm-foot-row button.is-primary:hover { background: rgba(122, 92, 46, .26); }
    .wpn-cm-foot-row button:disabled { opacity: .5; cursor: default; }
    .wpn-cm-foot-row button.is-icon {
      flex: 0 0 42px; width: 42px; padding: 6px 0;
    }
    .wpn-cm-foot-row button.is-icon i { margin: 0; }

    .wpn-cm-empty { margin: 4px 0; text-align: center; font-size: .9em; opacity: .7; }

    .wpn-cm-feats {
      display: flex; flex-direction: column; gap: 7px;
      padding: 10px 12px; background: rgba(0, 0, 0, .03);
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 5px;
    }
    .wpn-cm-feats-head {
      display: flex; align-items: center; gap: 5px;
      font-size: .72em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em; opacity: .65;
    }
    .wpn-cm-feats-list { display: flex; flex-direction: column; gap: 5px; max-height: 240px; overflow-y: auto; }
    .wpn-cm-feat {
      display: flex; align-items: center; gap: 9px;
      padding: 5px 8px 5px 6px; border-radius: 4px; background: rgba(0, 0, 0, .04);
    }
    .wpn-cm-feat.is-empty { opacity: .55; }
    .wpn-cm-feat-img {
      width: 28px; height: 28px; flex: 0 0 28px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px; background: rgba(0, 0, 0, .05);
    }
    .wpn-cm-feat-text { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; line-height: 1.2; }
    .wpn-cm-feat-name { font-weight: 700; font-size: .9em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wpn-cm-feat-sub { font-size: .75em; opacity: .7; }
    .wpn-cm-feat-sub .is-spent { color: #b42318; opacity: 1; }
    .wpn-cm-feat-uses { display: flex; align-items: center; gap: 3px; flex: 0 0 auto; }
    .wpn-cm-feat-count { min-width: 34px; text-align: center; font-weight: 700; font-size: .86em; font-variant-numeric: tabular-nums; }
    .wpn-cm-feat .wpn-cm-pip { width: 20px; height: 20px; font-size: 12px; }
    .wpn-cm-feat .wpn-cm-pip.is-on i { color: #2c5f9e; }
    .wpn-cm-feats button.wpn-cm-mini {
      flex: 0 0 auto; height: auto; min-height: 22px; padding: 1px 7px; margin: 0; width: auto;
      font-family: inherit; font-size: 11px; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .06); border: 1px solid rgba(0, 0, 0, .16); border-radius: 3px;
    }
    .wpn-cm-feats button.wpn-cm-mini:hover:not(:disabled) { background: rgba(0, 0, 0, .1); }
    .wpn-cm-feats button.wpn-cm-mini:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-feats button.wpn-cm-mini:disabled { opacity: .5; cursor: default; }
    .wpn-cm-slotgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; }
    .wpn-cm-slotlvl {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 4px 8px; border-radius: 4px; background: rgba(0, 0, 0, .04);
    }
    .wpn-cm-slotlvl.is-empty { opacity: .55; }
    .wpn-cm-slotlvl.is-pact { grid-column: 1 / -1; }
    .wpn-cm-slotlvl-label { font-weight: 700; font-size: .82em; white-space: nowrap; }
    .wpn-cm-slotlvl .wpn-cm-pip { width: 18px; height: 18px; font-size: 11px; }
    .wpn-cm-slotlvl .wpn-cm-pip.is-on i { color: #6b3fa0; }
    .wpn-cm-feats-list + .wpn-cm-feats-head { margin-top: 8px; }
    .wpn-cm-feats button.wpn-cm-use {
      font-weight: 700; padding: 2px 10px; min-height: 26px;
      background: rgba(44, 95, 158, .12); border-color: rgba(44, 95, 158, .4);
    }
    .wpn-cm-feats button.wpn-cm-use:hover:not(:disabled) { background: rgba(44, 95, 158, .22); }
    .wpn-cm-feats button.wpn-cm-use.is-slot-used { background: rgba(148, 102, 13, .12); border-color: rgba(148, 102, 13, .45); }

    .wpn-cm-targets {
      display: flex; flex-direction: column; gap: 7px;
      padding: 10px 12px; background: rgba(0, 0, 0, .03);
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 5px;
    }
    .wpn-cm-targets-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .wpn-cm-targets-title {
      display: flex; align-items: center; gap: 5px;
      font-size: .72em; font-weight: 700;
      text-transform: uppercase; letter-spacing: .05em; opacity: .65;
    }
    .wpn-cm-targets-none { margin: 0; font-size: .84em; opacity: .65; }
    .wpn-cm-targets-actions {
      display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px;
    }
    .wpn-cm-targets button.wpn-cm-target-pick {
      display: inline-flex; align-items: center; gap: 5px;
      min-height: 26px; padding: 2px 10px; font-weight: 700;
      background: rgba(122, 92, 46, .16); border-color: rgba(122, 92, 46, .45);
    }
    .wpn-cm-targets button.wpn-cm-target-pick:hover:not(:disabled) { background: rgba(122, 92, 46, .26); }
    .wpn-cm-targets button.wpn-cm-target-pick:disabled { opacity: .5; cursor: default; }
    .wpn-cm-targets button.wpn-cm-target-pick.is-missing { border-style: dashed; color: #b42318; }
    .wpn-cm-targets button.wpn-cm-target-pick i { margin: 0; }
    .wpn-cm-targets button[data-cm-action="targetHostiles"] {
      display: inline-flex; align-items: center; gap: 5px;
      min-height: 26px; padding: 2px 8px; font-weight: 600;
    }
    .wpn-cm-targets button[data-cm-action="targetHostiles"] i { margin: 0; }
    .wpn-cm-targets button[data-cm-action="targetHostiles"]:disabled { opacity: .5; cursor: default; }
    .wpn-cm-target {
      --disp: rgba(0, 0, 0, .3);
      display: flex; align-items: center; gap: 9px;
      padding: 6px 8px 6px 10px; border-radius: 4px;
      background: rgba(0, 0, 0, .04); box-shadow: inset 3px 0 0 var(--disp);
    }
    .wpn-cm-target.is-hostile { --disp: #b42318; }
    .wpn-cm-target.is-friendly { --disp: #1a7f37; }
    .wpn-cm-target.is-neutral { --disp: #94660d; }
    .wpn-cm-target-main {
      display: flex; align-items: center; gap: 9px; flex: 1 1 auto; min-width: 0;
      height: auto; min-height: 0; padding: 0; margin: 0;
      font-family: inherit; font-size: inherit; color: inherit; text-align: left; cursor: pointer;
      background: transparent; border: 0;
    }
    .wpn-cm-target-main:focus-visible { outline: 2px solid #7a5c2e; outline-offset: 1px; }
    .wpn-cm-target-img {
      width: 28px; height: 28px; flex: 0 0 28px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px; background: rgba(0, 0, 0, .05);
    }
    .wpn-cm-target-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
    .wpn-cm-target-name { font-weight: 700; font-size: .92em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wpn-cm-target-sub { font-size: .76em; opacity: .7; }
    .wpn-cm-hpbar {
      display: block; width: 100%; min-width: 80px; height: 6px; margin-top: 3px;
      border-radius: 999px; background: rgba(0, 0, 0, .14); overflow: hidden;
    }
    .wpn-cm-hpbar span { display: block; height: 100%; border-radius: 999px; transition: width .2s ease; }
    .wpn-cm-hpbar.is-high span { background: #1a7f37; }
    .wpn-cm-hpbar.is-mid span { background: #94660d; }
    .wpn-cm-hpbar.is-low span { background: #b42318; }
    .wpn-cm-hpbar.is-down span { background: #6b6b6b; }
    .wpn-cm-target-dist { font-weight: 700; font-size: .88em; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .wpn-cm-targets button.wpn-cm-mini {
      flex: 0 0 auto; height: auto; min-height: 22px; padding: 1px 7px; margin: 0; width: auto;
      font-family: inherit; font-size: 11px; line-height: 1.2; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .06); border: 1px solid rgba(0, 0, 0, .16); border-radius: 3px;
    }
    .wpn-cm-targets button.wpn-cm-mini:hover { background: rgba(0, 0, 0, .1); }
    .wpn-cm-targets button.wpn-cm-mini:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }
    .wpn-cm-targets button.wpn-cm-mini i { margin: 0; }

    .wpn-cm-diag { display: flex; flex-direction: column; gap: 5px; font-size: .85em; }
    .wpn-cm-diag-row {
      display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
      padding: 6px 10px; border-radius: 4px; background: rgba(0, 0, 0, .04);
    }
    .wpn-cm-diag-row strong { font-weight: 700; }
    .wpn-cm-diag-row span { opacity: .7; font-variant-numeric: tabular-nums; }
    .wpn-cm-diag-row.is-missing { background: rgba(180, 35, 24, .08); }
    .wpn-cm-diag-row.is-missing span { color: #b42318; opacity: 1; }
  `;

  /* ------------------------------ chat card ------------------------------- */

  const chatStyle = `
    .wpn-at-chat {
      position: relative; padding: 8px 10px 9px 13px;
      border: 1px solid rgba(0, 0, 0, .14); border-radius: 6px;
      background: rgba(255, 255, 255, .28); line-height: 1.35;
    }
    .wpn-at-chat::before {
      content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 4px;
      background: #7a5c2e; border-radius: 6px 0 0 6px;
    }
    .wpn-at-chat-head { display: flex; align-items: center; gap: 8px; }
    .wpn-at-chat-icon {
      width: 30px; height: 30px; flex: 0 0 30px; object-fit: cover;
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
      background: rgba(0, 0, 0, .05);
    }
    .wpn-at-chat-title { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
    .wpn-at-chat-title strong { font-size: 1.02em; }
    .wpn-at-chat-sub { font-size: .8em; opacity: .7; }
    .wpn-at-chat-rows {
      display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 8px;
    }
    .wpn-at-chat-row {
      display: flex; align-items: center; gap: 5px;
      padding: 3px 6px; border-radius: 4px;
      background: rgba(0, 0, 0, .05); font-size: .84em;
    }
    .wpn-at-chat-row i { width: 14px; text-align: center; opacity: .8; }
    .wpn-at-chat-row strong { margin-left: auto; font-size: .9em; }
    .wpn-at-chat-row.is-used { opacity: .55; }
    .wpn-at-chat-row.is-used span { text-decoration: line-through; }
    .wpn-at-chat-row.wpn-at-chat-wide { grid-column: 1 / -1; }
    .wpn-at-chat-move {
      display: flex; justify-content: space-between; gap: 8px;
      margin-top: 7px; padding-top: 6px;
      border-top: 1px solid rgba(0, 0, 0, .12); font-size: .86em;
    }
    .wpn-at-chat-move strong { font-variant-numeric: tabular-nums; }
    .wpn-at-chat-move.is-over { color: #b42318; }
    .wpn-at-chat-death {
      display: flex; justify-content: space-between; gap: 8px;
      margin-top: 7px; padding: 4px 6px; border-radius: 4px;
      background: rgba(180, 35, 24, .08); font-size: .86em;
    }
    .wpn-at-chat-death strong { font-variant-numeric: tabular-nums; }
  `;

  function chatContent(entry) {
    const { actor, key } = entry;
    const st = getState(key);
    const mv = movementFor(actor, st);
    const moved = Math.round(st.moved);
    const over = moved > mv.max;

    const rows = SLOTS.map((s) => {
      const used = !!st[s.id];
      return `
        <div class="wpn-at-chat-row${used ? " is-used" : ""}">
          <i class="fa-solid ${s.icon}" aria-hidden="true"></i>
          <span>${s.label}</span>
          <strong>${used ? "Used" : "Ready"}</strong>
        </div>`;
    }).join("");

    const freeRow = `
      <div class="wpn-at-chat-row wpn-at-chat-wide${st.free ? " is-used" : ""}">
        <i class="${st.free ? "fa-solid fa-square-check" : "fa-regular fa-square"}" aria-hidden="true"></i>
        <span>Free object interaction</span>
        <strong>${st.free ? "Used" : "Ready"}</strong>
      </div>`;

    const death = deathInfo(actor);
    const deathRow = death
      ? `
        <div class="wpn-at-chat-death">
          <span>Death saves · ${esc(deathStateText(death))}</span>
          <strong>${death.success} ✓ / ${death.failure} ✗</strong>
        </div>`
      : "";

    // Chat is public: names follow the public rules, and no HP or AC.
    const targets = currentTargets();
    const targetRow = targets.length
      ? `
        <div class="wpn-at-chat-move">
          <span>Target</span>
          <strong>${targets.map((t) => {
            const dist = targetDistanceText(entry, t);
            return esc(tokenLabel(t, true) + (dist ? ` (${dist})` : ""));
          }).join(", ")}</strong>
        </div>`
      : "";

    return `
      <style>${chatStyle}</style>
      <div class="wpn-at-chat">
        <div class="wpn-at-chat-head">
          <img class="wpn-at-chat-icon" src="${esc(actor.img || "icons/svg/mystery-man.svg")}" alt="" />
          <div class="wpn-at-chat-title">
            <strong>${esc(actor.name)}</strong>
            <span class="wpn-at-chat-sub">Combat · ${esc(combatLine(actor, true))}</span>
          </div>
        </div>
        ${deathRow}
        <div class="wpn-at-chat-rows">${rows}${freeRow}</div>
        <div class="wpn-at-chat-move${over ? " is-over" : ""}">
          <span>Movement</span>
          <strong>${moved} / ${mv.max} ${esc(mv.units)}${mv.dash ? " (dash)" : ""}${over ? " (over budget)" : ""}</strong>
        </div>
        ${targetRow}
      </div>`;
  }

  // v14 replaced roll modes with message visibility modes:
  // ChatMessage.applyMode(data) applies the user's current mode by itself.
  // v11-v13 use ChatMessage.applyRollMode(data, core.rollMode).
  function applyMessageMode(base) {
    if (typeof ChatMessage.applyMode === "function") return ChatMessage.applyMode(base);
    if (typeof ChatMessage.applyRollMode !== "function") return base;

    let mode = "publicroll";
    try {
      mode = game.settings.get("core", "rollMode") || "publicroll";
    } catch {
      /* setting renamed or missing: post publicly */
    }
    return ChatMessage.applyRollMode(base, mode);
  }

  async function postSummary(entry) {
    const base = {
      speaker: ChatMessage.getSpeaker({ actor: entry.actor }),
      content: chatContent(entry)
    };
    await ChatMessage.create(applyMessageMode(base));
  }

  /* ------------------------------- content -------------------------------- */

  function slotsMarkup(entry, counts = {}) {
    const st = getState(entry.key);
    return SLOTS.map((s) => {
      const used = !!st[s.id];
      const n = counts[s.id] ?? 0;
      const countText = used ? "" : ` · ${n} option${n === 1 ? "" : "s"}`;
      return `
        <button type="button" class="wpn-cm-slot ${s.cls}${used ? " is-used" : ""}"
                data-cm-action="toggle" data-slot="${s.id}"
                aria-pressed="${used}" title="${used ? "Mark" : "Use"} ${s.label.toLowerCase()}">
          <i class="fa-solid ${s.icon}" aria-hidden="true"></i>
          <span class="wpn-cm-slot-name">${s.label}</span>
          <span class="wpn-cm-slot-state">${used ? "Used" : "Ready"}${countText}</span>
        </button>`;
    }).join("");
  }

  // Which tab of the Available panel is open. null = automatic: the first
  // slot that is still free. A click pins the tab until the turn changes.
  let availTab = null;

  function availableMarkup(entry, groups, standard) {
    const st = getState(entry.key);
    const owned = entry.actor.isOwner === true;
    const tab = availTab ?? SLOTS.find((s) => !st[s.id])?.id ?? "action";
    optionCache = new Map();

    const tabs = AVAIL_TABS.map((s) => {
      const n = groups[s.id].length + (standard[s.id]?.length ?? 0);
      const on = s.id === tab;
      return `<button type="button" class="wpn-cm-avail-tab ${s.cls}${on ? " is-active" : ""}${st[s.id] ? " is-used" : ""}"
                data-cm-action="availTab" data-slot="${s.id}" aria-pressed="${on}">
        ${s.label} <span class="wpn-cm-avail-count">${n}</span>
      </button>`;
    }).join("");

    const slotLabel = AVAIL_TABS.find((s) => s.id === tab)?.label ?? tab;
    const usedNote = st[tab]
      ? `<p class="wpn-cm-avail-used"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
           ${esc(slotLabel)} already used this turn.</p>`
      : "";

    const chips = (standard[tab] ?? []).map((name) => {
      const key = `${tab}:std:${name}`;
      optionCache.set(key, { key, slot: tab, kind: "standard", name });
      return `<button type="button" class="wpn-cm-chip" data-cm-action="option" data-slot="${esc(key)}"
                title="${esc(name)}"${owned ? "" : " disabled"}>${esc(name)}</button>`;
    }).join("");

    const rows = groups[tab].map((opt) => {
      optionCache.set(opt.key, opt);
      const item = entry.actor.items?.get?.(opt.itemId);
      return `<button type="button" class="wpn-cm-opt" data-cm-action="option" data-slot="${esc(opt.key)}"
                aria-label="Use ${esc(opt.name)}"${tipAttrs(item, `Use ${opt.name}`)}${owned && !busy ? "" : " disabled"}>
        <img class="wpn-cm-opt-img" src="${esc(opt.img || "icons/svg/book.svg")}" alt="" />
        <span class="wpn-cm-opt-name">${esc(opt.name)}</span>
        <span class="wpn-cm-opt-tag">${esc(opt.tag)}</span>
      </button>`;
    }).join("");

    const empty = !rows && !chips
      ? `<p class="wpn-cm-avail-none">${tab === USE_TAB.id
          ? "No objects to use."
          : `Nothing available as a ${esc(slotLabel.toLowerCase())}.`}</p>`
      : "";

    return `
      <div class="wpn-cm-avail${st[tab] ? " is-spent" : ""}">
        <div class="wpn-cm-avail-tabs">${tabs}</div>
        ${usedNote}
        ${chips ? `<div class="wpn-cm-chips">${chips}</div>` : ""}
        ${rows ? `<div class="wpn-cm-opts">${rows}</div>` : ""}
        ${empty}
      </div>`;
  }

  function movementMarkup(entry) {
    const st = getState(entry.key);
    const mv = movementFor(entry.actor, st);
    const { step, units: stepUnits } = gridStep();
    const moved = Math.round(st.moved);
    const over = moved > mv.max;
    const pct = mv.max > 0 ? Math.min(100, (moved / mv.max) * 100) : 0;
    const left = Math.max(0, mv.max - moved);
    const modeText = mv.mode !== "walk" ? ` · ${mv.mode}` : "";

    return `
      <div class="wpn-cm-move${over ? " is-over" : ""}">
        <div class="wpn-cm-move-head">
          <span class="wpn-cm-move-title">Movement${esc(modeText)}</span>
          <span class="wpn-cm-move-value">${moved} / ${mv.max} ${esc(mv.units)}</span>
        </div>
        <div class="wpn-cm-bar${over ? " is-over" : ""}"><span style="width:${pct}%"></span></div>
        <div class="wpn-cm-move-foot">
          <span class="wpn-cm-move-left">${over
            ? `Over by ${moved - mv.max} ${esc(mv.units)}`
            : `${left} ${esc(mv.units)} left`}</span>
          <span class="wpn-cm-adjust">
            <button type="button" class="${mv.dash ? "is-on" : ""}" data-cm-action="toggle" data-slot="dash"
                    aria-pressed="${mv.dash}" title="Dash: double the movement budget">Dash</button>
            <button type="button" data-cm-action="move" data-delta="${-step}"
                    title="Undo ${esc(step)} ${esc(stepUnits)} of movement">−${esc(step)} ${esc(stepUnits)}</button>
            <button type="button" data-cm-action="move" data-delta="${step}"
                    title="Use ${esc(step)} ${esc(stepUnits)} of movement">+${esc(step)} ${esc(stepUnits)}</button>
          </span>
        </div>
      </div>`;
  }

  function targetsMarkup(entry) {
    const targets = currentTargets();

    const rows = targets.map((t) => {
      const disp = dispositionOf(t);
      const dist = targetDistanceText(entry, t);
      const sub = [disp.text, targetStats(t)].filter(Boolean).join(" · ");
      const name = tokenLabel(t);
      const health = targetHealth(t);
      const bar = health
        ? `<span class="wpn-cm-hpbar ${health.cls}" role="img" aria-label="Health: ${health.text}" title="Health: ${health.text}">
             <span style="width:${health.pct}%"></span>
           </span>`
        : "";
      return `
        <div class="wpn-cm-target ${disp.cls}">
          <button type="button" class="wpn-cm-target-main" data-cm-action="panTarget" data-slot="${esc(t.id)}"
                  title="Pan to ${esc(name)}">
            <img class="wpn-cm-target-img" src="${esc(t.document.texture?.src || t.document.img || "icons/svg/mystery-man.svg")}" alt="" />
            <span class="wpn-cm-target-text">
              <span class="wpn-cm-target-name">${esc(name)}</span>
              ${sub ? `<span class="wpn-cm-target-sub">${esc(sub)}</span>` : ""}
              ${bar}
            </span>
          </button>
          ${dist ? `<span class="wpn-cm-target-dist" title="Distance from ${esc(entry.actor.name)}">${esc(dist)}</span>` : ""}
          <button type="button" class="wpn-cm-mini" data-cm-action="untarget" data-slot="${esc(t.id)}"
                  title="Stop targeting ${esc(name)}">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>`;
    }).join("");

    const clear = targets.length > 1
      ? `<button type="button" class="wpn-cm-mini" data-cm-action="clearTargets" title="Clear all targets">Clear</button>`
      : "";

    return `
      <div class="wpn-cm-targets">
        <div class="wpn-cm-targets-head">
          <span class="wpn-cm-targets-title">
            <i class="fa-solid fa-crosshairs" aria-hidden="true"></i>
            ${targets.length > 1 ? `Targets (${targets.length})` : "Target"}
          </span>
          <span class="wpn-cm-targets-actions">${targetHostilesMarkup()}${clear}${targetPickMarkup()}</span>
        </div>
        ${rows || `<p class="wpn-cm-targets-none">No target. Use Pick target or Pick multiple, or press T over a token.</p>`}
      </div>`;
  }

  // Target all visible, standing hostiles relative to the window's token.
  function targetHostilesMarkup() {
    const blocked = !canvas?.ready;
    return `<button type="button" class="wpn-cm-mini" data-cm-action="targetHostiles"
              title="Target every visible hostile token"${blocked ? " disabled" : ""}>
      <i class="fa-solid fa-skull" aria-hidden="true"></i> Hostiles
    </button>`;
  }

  // The Target launchers, shown at the top of the window instead of the grid.
  // "Pick target" replaces the targets with one click; "Pick multiple" opens
  // the same macro in multi-target mode (each click toggles a target).
  function targetPickMarkup() {
    const macro = launcherMacro("target");
    const blocked = !canvas?.ready;
    const names = (CFG.macroNames.target ?? []).join(" / ");
    const off = blocked || busy === "target";
    if (!macro) {
      const title = blocked ? "Open a scene first" : `Target macro not found: ${names}`;
      return `<button type="button" class="wpn-cm-mini wpn-cm-target-pick is-missing"
                data-cm-launch="target" title="${esc(title)}"${off ? " disabled" : ""}>
        <i class="fa-solid fa-crosshairs" aria-hidden="true"></i> Pick target
      </button>`;
    }
    return `
      <button type="button" class="wpn-cm-mini wpn-cm-target-pick"
                data-cm-launch="target"
                title="Click a token to replace your targets — runs ${esc(macro.name)}"${off ? " disabled" : ""}>
        <i class="fa-solid fa-crosshairs" aria-hidden="true"></i> Pick target
      </button>
      <button type="button" class="wpn-cm-mini wpn-cm-target-pick"
                data-cm-launch="target" data-cm-multi="1"
                title="Click tokens to add or remove targets; right-click or Enter to finish — runs ${esc(macro.name)}"${off ? " disabled" : ""}>
        <i class="fa-solid fa-bullseye" aria-hidden="true"></i> Pick multiple
      </button>`;
  }

  function slotsTrackerMarkup(entry) {
    const slots = spellSlots(entry.actor);
    if (!slots.length) return "";
    const owned = entry.actor.isOwner === true;

    const chips = slots.map((s) => {
      const key = esc(s.key);
      let uses;
      if (s.max <= PIP_LIMIT) {
        uses = Array.from({ length: s.max }, (_, i) => {
          const n = i + 1;
          const on = n <= s.value;
          return `<button type="button" class="wpn-cm-pip${on ? " is-on" : ""}"
                    data-cm-action="slotUses" data-slot="${key}:${n}" aria-pressed="${on}"
                    title="${esc(s.label)} slot ${n}: ${on ? "available" : "spent"}"${owned ? "" : " disabled"}>
            <i class="${on ? "fa-solid fa-circle" : "fa-regular fa-circle"}" aria-hidden="true"></i>
          </button>`;
        }).join("");
      } else {
        uses = `
          <button type="button" class="wpn-cm-mini" data-cm-action="slotUses" data-slot="${key}:${s.value - 1}"
                  title="Spend a ${esc(s.label)} slot"${owned && s.value > 0 ? "" : " disabled"}>−</button>
          <span class="wpn-cm-feat-count">${s.value}/${s.max}</span>
          <button type="button" class="wpn-cm-mini" data-cm-action="slotUses" data-slot="${key}:${s.value + 1}"
                  title="Restore a ${esc(s.label)} slot"${owned && s.value < s.max ? "" : " disabled"}>+</button>`;
      }
      return `
        <div class="wpn-cm-slotlvl${s.value <= 0 ? " is-empty" : ""}${s.key === "pact" ? " is-pact" : ""}">
          <span class="wpn-cm-slotlvl-label">${esc(s.label)}</span>
          <span class="wpn-cm-feat-uses">${uses}</span>
        </div>`;
    }).join("");

    return `
      <div class="wpn-cm-feats-head">
        <i class="fa-solid fa-wand-sparkles" aria-hidden="true"></i> Spell slots
      </div>
      <div class="wpn-cm-slotgrid">${chips}</div>`;
  }

  function featuresMarkup(entry) {
    const features = featureList(entry.actor);
    const slotsHtml = slotsTrackerMarkup(entry);
    if (!features.length && !slotsHtml) return "";

    const owned = entry.actor.isOwner === true;
    const st = getState(entry.key);

    const rows = features.map(({ item, uses, activation }) => {
      const id = esc(item.id);
      const empty = uses && uses.value <= 0;
      const slotUsed = FEATURE_SLOTS.includes(activation) && !!st[activation];
      const when = uses ? periodLabel(uses.period) : "";
      const sub = [
        ACTIVATION_LABEL[activation] ?? (activation ? activation : ""),
        when ? `Recovers: ${when}` : ""
      ].filter(Boolean).join(" · ");
      const slotNote = slotUsed ? ` · <span class="is-spent">${esc(ACTIVATION_LABEL[activation])} used</span>` : "";

      let usesHtml = "";
      if (uses && uses.max <= PIP_LIMIT) {
        usesHtml = Array.from({ length: uses.max }, (_, i) => {
          const n = i + 1;
          const on = n <= uses.value;
          return `<button type="button" class="wpn-cm-pip${on ? " is-on" : ""}"
                    data-cm-action="featureUses" data-slot="${id}:${n}" aria-pressed="${on}"
                    title="${on ? "Available" : "Spent"} — set to ${on && n === uses.value ? n - 1 : n}"${owned ? "" : " disabled"}>
            <i class="${on ? "fa-solid fa-circle" : "fa-regular fa-circle"}" aria-hidden="true"></i>
          </button>`;
        }).join("");
      } else if (uses) {
        usesHtml = `
          <button type="button" class="wpn-cm-mini" data-cm-action="featureUses" data-slot="${id}:${uses.value - 1}"
                  title="Spend one"${owned && uses.value > 0 ? "" : " disabled"}>−</button>
          <span class="wpn-cm-feat-count">${uses.value}/${uses.max}</span>
          <button type="button" class="wpn-cm-mini" data-cm-action="featureUses" data-slot="${id}:${uses.value + 1}"
                  title="Restore one"${owned && uses.value < uses.max ? "" : " disabled"}>+</button>`;
      }

      const useTip = !owned
        ? "Only the owner can use this"
        : empty
          ? "No uses left"
          : slotUsed
            ? `Use ${item.name} (your ${ACTIVATION_LABEL[activation].toLowerCase()} is already marked used)`
            : `Use ${item.name}`;

      return `
        <div class="wpn-cm-feat${empty ? " is-empty" : ""}">
          <img class="wpn-cm-feat-img" src="${esc(item.img || "icons/svg/book.svg")}" alt=""${tipAttrs(item, item.name)} />
          <span class="wpn-cm-feat-text"${tipAttrs(item, item.name)}>
            <span class="wpn-cm-feat-name">${esc(item.name)}</span>
            <span class="wpn-cm-feat-sub">${esc(sub)}${slotNote}</span>
          </span>
          <span class="wpn-cm-feat-uses">${usesHtml}</span>
          <button type="button" class="wpn-cm-mini wpn-cm-use${slotUsed ? " is-slot-used" : ""}"
                  data-cm-action="useFeature" data-slot="${id}" title="${esc(useTip)}"${
                    owned && !empty && busy !== "feature" ? "" : " disabled"}>Use</button>
        </div>`;
    }).join("");

    const featuresHtml = features.length
      ? `
        <div class="wpn-cm-feats-head">
          <i class="fa-solid fa-star" aria-hidden="true"></i> Features
        </div>
        <div class="wpn-cm-feats-list">${rows}</div>`
      : "";

    return `
      <div class="wpn-cm-feats">
        ${featuresHtml}
        ${slotsHtml}
      </div>`;
  }

  // Active conditions and other applied effects on the window's creature,
  // with the per-turn save / check note stored on the effect by the condition
  // helpers (flags.world.conditionNote).
  function conditionsMarkup(entry) {
    const list = fmConditionList(entry?.actor);
    if (!list.length) return "";
    const rows = list.map((c) => {
      const note = c.label ? `<span class="wpn-cm-cond-note">${esc(c.label)}</span>` : "";
      const source = c.source && c.source !== c.name ? `<span class="wpn-cm-cond-source">${esc(c.source)}</span>` : "";
      const img = c.img
        ? `<img class="wpn-cm-cond-img" src="${esc(c.img)}" alt="" />`
        : `<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>`;
      const tip = [c.name, c.label, c.source].filter(Boolean).join(" — ");
      return `<div class="wpn-cm-cond${c.note ? " has-note" : ""}" title="${esc(tip)}">${img}
        <span class="wpn-cm-cond-text"><span class="wpn-cm-cond-name">${esc(c.name)}</span>${source}${note}</span>
      </div>`;
    }).join("");
    return `
      <div class="wpn-cm-conds">
        <div class="wpn-cm-conds-head"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Conditions</div>
        <div class="wpn-cm-conds-list">${rows}</div>
      </div>`;
  }

  function deathMarkup(entry) {
    const info = deathInfo(entry.actor);
    if (!info) return "";

    const owned = entry.actor.isOwner === true;
    const locked = info.stable || info.dead;
    const state = info.dead ? " is-dead" : info.stable ? " is-stable" : "";

    const pips = (kind, icon) => {
      const count = info[kind];
      return Array.from({ length: DEATH_MAX }, (_, i) => {
        const n = i + 1;
        const on = n <= count;
        return `<button type="button" class="wpn-cm-pip is-${kind}${on ? " is-on" : ""}"
                  data-cm-action="deathMark" data-slot="${kind}:${n}"
                  aria-pressed="${on}" title="${kind === "success" ? "Success" : "Failure"} ${n}"${owned ? "" : " disabled"}>
          <i class="${on ? `fa-solid ${icon}` : "fa-regular fa-circle"}" aria-hidden="true"></i>
        </button>`;
      }).join("");
    };

    const rollTip = !owned
      ? "Only the owner can roll"
      : info.dead
        ? "Three failures: the creature is dead"
        : info.stable
          ? "Three successes: the creature is stable"
          : "Roll a death saving throw";

    return `
      <div class="wpn-cm-death${state}">
        <div class="wpn-cm-death-head">
          <span class="wpn-cm-death-title">Death saves</span>
          <span class="wpn-cm-death-state">${esc(deathStateText(info))}</span>
        </div>
        <div class="wpn-cm-death-rows">
          <div class="wpn-cm-death-row">
            <span>Successes</span>
            <span class="wpn-cm-pips">${pips("success", "fa-circle-check")}</span>
          </div>
          <div class="wpn-cm-death-row">
            <span>Failures</span>
            <span class="wpn-cm-pips">${pips("failure", "fa-circle-xmark")}</span>
          </div>
        </div>
        <div class="wpn-cm-death-foot">
          <button type="button" class="is-primary" data-cm-action="deathRoll"
                  title="${esc(rollTip)}"${owned && !locked && busy !== "death" ? "" : " disabled"}>
            <i class="fa-solid fa-skull" aria-hidden="true"></i> Roll death save
          </button>
          <button type="button" data-cm-action="deathClear" title="Clear all death-save marks"${owned ? "" : " disabled"}>
            <i class="fa-solid fa-eraser" aria-hidden="true"></i> Clear
          </button>
        </div>
      </div>`;
  }

  function freeMarkup(entry) {
    const used = !!getState(entry.key).free;
    return `
      <button type="button" class="wpn-cm-free${used ? " is-used" : ""}"
              data-cm-action="toggle" data-slot="free" aria-pressed="${used}">
        <i class="${used ? "fa-solid fa-square-check" : "fa-regular fa-square"}" aria-hidden="true"></i>
        <span class="wpn-cm-free-label">Free object interaction</span>
        <span class="wpn-cm-free-state">${used ? "Used" : "Ready"}</span>
      </button>`;
  }

  function launcherMarkup(launcher, opts = {}) {
    const macro = launcherMacro(launcher.id);
    const builtIn = macro ? null : BUILT_IN[launcher.id] ?? null;
    const gmBlocked = launcher.gmOnly && !game.user.isGM;
    const canvasBlocked = !canvas?.ready;
    // A built-in fallback means the tile still works, so it is not "missing".
    const missing = !macro && !builtIn;
    // Nothing to do for this actor (for example Cast with no spells).
    const unavailable = launcher.unavailable?.(opts.entry ?? null) || "";

    // Built-in-only tiles look like normal tiles; the dotted "fallback" look is
    // for a missing companion macro.
    const fallback = builtIn && !launcher.builtInOnly;

    const classes = [
      "wpn-cm-launch",
      opts.wide ? "is-wide" : "",
      missing && !unavailable ? "is-missing" : "",
      fallback ? "is-built-in" : "",
      gmBlocked || canvasBlocked ? "is-blocked" : "",
      unavailable ? "is-unavailable" : "",
      busy === launcher.id ? "is-busy" : ""
    ].filter(Boolean).join(" ");

    let hint = launcher.hint;
    if (gmBlocked) hint = "GM only";
    else if (canvasBlocked) hint = "Open a scene first";
    else if (unavailable) hint = launcher.unavailableHint ?? "Unavailable";
    else if (fallback) hint = builtIn.hint;
    else if (missing) hint = "Macro not found";

    const title = unavailable
      ? `${launcher.label} — ${unavailable}`
      : [
          launcher.label,
          hint,
          missing
            ? `Missing macro: ${(CFG.macroNames[launcher.id] ?? []).join(" / ")}`
            : macro
              ? `Runs ${macro.name}`
              : launcher.builtInOnly
                ? "Built in"
                : "Built in — no companion macro needed"
        ].join(" — ");

    return `<button type="button" class="${classes}" data-cm-launch="${launcher.id}" title="${esc(title)}"${
      unavailable ? ` disabled aria-disabled="true"` : ""}>
      <i class="fa-solid ${launcher.icon}" aria-hidden="true"></i>
      <span class="wpn-cm-launch-label">${esc(launcher.label)}</span>
      <span class="wpn-cm-launch-hint">${esc(hint)}</span>
    </button>`;
  }

  // GM-only launchers are dropped for players, so the grid stays even. An odd
  // last button then spans both columns instead of sitting half-width.
  // `placements` picks which launchers to draw: [undefined] is the main grid,
  // ["move"] the Attack / Cast row under Movement.
  function launchersMarkup(entry = null, placements = [undefined]) {
    const visible = LAUNCHERS.filter((l) =>
      placements.includes(l.placement) && !(l.gmOnly && !game.user.isGM));
    return visible
      .map((launcher, i) =>
        launcherMarkup(launcher, {
          entry,
          wide: visible.length % 2 === 1 && i === visible.length - 1
        }))
      .join("");
  }

  function endTurnMarkup() {
    const combat = activeCombat();
    const allowed = canEndTurn();
    const started = !!combat?.started;
    const text = !combat ? "No combat" : started ? "End turn" : "Start combat";
    const tip = !combat
      ? "No active combat encounter"
      : allowed
        ? (started ? "End this turn and advance the tracker" : "Start the encounter")
        : started
          ? "Only the creature whose turn it is can end it. Ask the GM to advance."
          : "Starting the encounter needs a GM";

    return `<button type="button" class="is-primary" data-cm-action="endTurn"
              title="${esc(tip)}"${allowed && combat ? "" : " disabled"}>
      <i class="fa-solid fa-forward" aria-hidden="true"></i> ${esc(text)}
    </button>`;
  }

  function canViewSheet(actor) {
    return !!actor?.sheet && (game.user.isGM || actor.testUserPermission?.(game.user, "OBSERVER") === true);
  }

  function hpMarkup(actor) {
    if (!(game.user.isGM || actor.isOwner)) return "";
    const hp = actorHp(actor);
    if (!hp) return "";
    const owned = actor.isOwner === true;
    const text = `${hp.value} / ${hp.max}${hp.temp ? ` (+${hp.temp} temp)` : ""}`;
    return `
      <div class="wpn-cm-hp" title="Hit points: ${esc(text)}">
        <div class="wpn-cm-hp-row">
          <button type="button" data-cm-action="hp" data-slot="-1"
                  title="Lose 1 HP (temp HP first)"${owned && (hp.value > 0 || hp.temp > 0) ? "" : " disabled"}>−</button>
          <span class="wpn-cm-hp-val">${hp.value}<small>/${hp.max}</small></span>
          <button type="button" data-cm-action="hp" data-slot="1"
                  title="Heal 1 HP"${owned && hp.value < hp.max ? "" : " disabled"}>+</button>
        </div>
        <span class="wpn-cm-hpbar ${hp.cls}" aria-hidden="true"><span style="width:${hp.pct}%"></span></span>
        ${hp.temp ? `<span class="wpn-cm-hp-temp">+${hp.temp} temp</span>` : ""}
      </div>`;
  }

  function hubMarkup() {
    const entry = activeEntry();

    if (!entry) {
      return `
        <style>${style}</style>
        <div class="wpn-cm">
          <header class="wpn-cm-head">
            <img class="wpn-cm-portrait" src="icons/svg/mystery-man.svg" alt="" />
            <div>
              <div class="wpn-cm-name">No actor</div>
              <div class="wpn-cm-sub"><span>Select your token or assign a character</span></div>
            </div>
          </header>
          ${targetsMarkup(null)}
          <p class="wpn-cm-empty">Select a token, assign a character, or start combat.</p>
          <div class="wpn-cm-grid">${launchersMarkup(null, ["move", undefined])}</div>
          <div class="wpn-cm-foot">
            <div class="wpn-cm-foot-row">${endTurnMarkup()}</div>
            <div class="wpn-cm-foot-row">
              <button type="button" class="is-icon" data-cm-action="refresh" title="Refresh">
                <i class="fa-solid fa-rotate" aria-hidden="true"></i>
              </button>
              <button type="button" class="is-icon" data-cm-action="diagnose" title="Check companion macros">
                <i class="fa-solid fa-stethoscope" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>`;
    }

    const { actor } = entry;
    const isCurrent = activeCombat()?.combatant?.actor === actor;
    const optionGroups = availableOptions(actor);
    const standardGroups = standardOptions(actor);
    const optionCounts = Object.fromEntries(SLOTS.map((s) =>
      [s.id, optionGroups[s.id].length + standardGroups[s.id].length]));
    const owned = actor.isOwner === true;

    const status = lastStatus
      ? `<p class="wpn-cm-status${lastStatus.startsWith("!") ? " is-bad" : ""}">${esc(lastStatus.replace(/^!/, ""))}</p>`
      : "";

    return `
      <style>${style}</style>
      <div class="wpn-cm">
        <header class="wpn-cm-head">
          <img class="wpn-cm-portrait" src="${esc(actor.img || "icons/svg/mystery-man.svg")}" alt="" />
          ${hpMarkup(actor)}
          <div class="wpn-cm-head-text">
            <div class="wpn-cm-name">${esc(actor.name)}</div>
            <div class="wpn-cm-sub">
              <span>${esc(combatLine(actor))}</span>
              ${isCurrent && activeCombat()?.started && owned
                ? `<span class="wpn-cm-badge">Acting now</span>` : ""}
            </div>
          </div>
          <button type="button" class="wpn-cm-sheet" data-cm-action="openSheet"
                  title="Open ${esc(actor.name)}'s character sheet"${canViewSheet(actor) ? "" : " disabled"}>
            <i class="fa-solid fa-id-card" aria-hidden="true"></i>Sheet
          </button>
        </header>

        ${targetsMarkup(entry)}
        ${conditionsMarkup(entry)}
        ${deathMarkup(entry)}
        <div class="wpn-cm-slots">${slotsMarkup(entry, optionCounts)}</div>
        ${availableMarkup(entry, optionGroups, standardGroups)}
        ${movementMarkup(entry)}
        <div class="wpn-cm-grid">${launchersMarkup(entry, ["move"])}</div>
        ${freeMarkup(entry)}
        ${featuresMarkup(entry)}

        <div class="wpn-cm-grid">${launchersMarkup(entry)}</div>

        ${status}

        <div class="wpn-cm-foot">
          <div class="wpn-cm-foot-row">${endTurnMarkup()}</div>
          <div class="wpn-cm-foot-row">
            <button type="button" data-cm-action="reset" title="Refresh the current turn's resources">
              <i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Reset
            </button>
            <button type="button" data-cm-action="post" title="Post this summary to chat">
              <i class="fa-solid fa-comment-dots" aria-hidden="true"></i> Post
            </button>
            <button type="button" class="is-icon" data-cm-action="refresh" title="Refresh">
              <i class="fa-solid fa-rotate" aria-hidden="true"></i>
            </button>
            <button type="button" class="is-icon" data-cm-action="diagnose" title="Check companion macros">
              <i class="fa-solid fa-stethoscope" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </div>`;
  }

  function diagnosticMarkup() {
    const visible = LAUNCHERS.filter((l) => !(l.gmOnly && !game.user.isGM));
    const rows = visible.map((launcher) => {
      const macro = launcherMacro(launcher.id);
      const builtIn = macro ? null : BUILT_IN[launcher.id] ?? null;
      const names = (CFG.macroNames[launcher.id] ?? []).join(", ");
      const state = macro ? esc(macro.name) : builtIn ? "built in — no macro needed" : "not found";
      const bad = !macro && !builtIn;

      return `<div class="wpn-cm-diag-row${bad ? " is-missing" : ""}">
        <strong>${esc(launcher.label)}</strong>
        <span>${state}</span>
      </div>
      ${bad ? `<div class="wpn-cm-diag-row is-missing"><span>${esc(names)}</span></div>` : ""}`;
    }).join("");

    return `
      <style>${style}</style>
      <div class="wpn-cm">
        <p class="wpn-cm-status">Companion macros are matched by name. Rename a macro or edit CFG.macroNames.</p>
        ${rows.includes("is-missing") ? `<p class="wpn-cm-status is-bad">${game.user.isGM
          ? "Run the install-combat-macros macro (GM folder) to create the missing macros."
          : "Ask the GM to run install-combat-macros. A macro you lack permission for also shows as not found."}</p>` : ""}
        <div class="wpn-cm-diag">${rows}</div>
        <div class="wpn-cm-foot">
          <div class="wpn-cm-foot-row">
            <button type="button" data-cm-action="back" title="Back to combat">
              <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back
            </button>
          </div>
        </div>
      </div>`;
  }

  function content() {
    return view === "diagnose" ? diagnosticMarkup() : hubMarkup();
  }

  /* --------------------------- dialog plumbing ---------------------------- */

  function dialogRoot(dialog) {
    const el = dialog?.element;
    return el instanceof HTMLElement ? el : el?.[0] ?? null;
  }

  function windowTitle() {
    const entry = activeEntry();
    return entry ? `Combat — ${entry.actor.name}` : "Combat";
  }

  // Re-renders the open window in place (content and title), keeping focus.
  // Returns false when there is no window body to write into.
  function render() {
    const root = dialogRoot(game[DIALOG_KEY]);
    if (!root?.isConnected) return false;

    const body = root.querySelector(".dialog-content")
      ?? root.querySelector(".window-content");
    if (!body) return false;

    macroCache = null;

    const focused = body.querySelector("[data-cm-action]:focus, [data-cm-launch]:focus");
    const focusInfo = focused
      ? {
          action: focused.dataset.cmAction ?? "",
          launch: focused.dataset.cmLaunch ?? "",
          slot: focused.dataset.slot ?? ""
        }
      : null;

    // Keep the scroll positions of the window and its inner lists.
    const scroller = root.querySelector(".window-content");
    const scrollTop = scroller?.scrollTop ?? 0;
    const LISTS = [".wpn-cm-opts", ".wpn-cm-feats-list"];
    const listTops = LISTS.map((sel) => body.querySelector(sel)?.scrollTop ?? 0);

    body.innerHTML = content();

    if (scroller) scroller.scrollTop = scrollTop;
    LISTS.forEach((sel, i) => {
      const el = body.querySelector(sel);
      if (el) el.scrollTop = listTops[i];
    });

    const title = root.querySelector(".window-title");
    if (title) title.textContent = windowTitle();

    if (focusInfo) {
      const sel = focusInfo.launch
        ? `[data-cm-launch="${focusInfo.launch}"]`
        : `[data-cm-action="${focusInfo.action}"]`
          + (focusInfo.slot ? `[data-slot="${focusInfo.slot}"]` : "");
      body.querySelector(sel)?.focus();
    }
    return true;
  }

  function onWindowClosed(app) {
    if (game[DIALOG_KEY] === app) game[DIALOG_KEY] = null;
    busy = null;
    // Companion macros fall back to the token selection once the window
    // is gone.
    game[ACTOR_KEY] = null;
  }

  // ApplicationV2 (v12+) avoids the V1 Dialog deprecation warnings of v13+.
  // V1 Dialog stays as the v11 fallback. Both render the same markup, and
  // render() above updates either one in place.
  const AppV2 = foundry.applications?.api?.ApplicationV2 ?? null;

  function createWindow() {
    if (AppV2) {
      class CombatMasterApp extends AppV2 {
        static DEFAULT_OPTIONS = {
          id: "wpn-combat-master",
          classes: ["wpn-combat-master"],
          tag: "div",
          window: { title: "Combat", icon: "fa-solid fa-swords", resizable: true },
          position: { width: CFG.width, height: "auto" }
        };

        // The header reads this on every frame render; render() updates the
        // live header text between full renders.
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
          onWindowClosed(this);
        }
      }
      return new CombatMasterApp();
    }

    let dialog;
    dialog = new Dialog({
      // ApplicationV1 assigns the title with textContent, so pass it raw.
      title: windowTitle(),
      content: content(),
      buttons: { close: { label: "Close" } },
      close: () => onWindowClosed(dialog)
    }, {
      classes: ["dialog", "wpn-combat-master"],
      width: CFG.width,
      resizable: true
    });
    return dialog;
  }

  function showWindow(app) {
    if (AppV2 && app instanceof AppV2) return app.render({ force: true });
    return app.render(true, { focus: true });
  }

  function openHub() {
    const app = game[DIALOG_KEY];
    const existing = dialogRoot(app);
    if (existing?.isConnected) {
      // Re-running the macro must bring a minimized or buried window back:
      // updating its content alone leaves it exactly where it was, which looks
      // like the macro did nothing.
      if ((app?.minimized ?? app?._minimized) === true) app.maximize?.();
      try {
        if (typeof app?.bringToFront === "function") app.bringToFront();
        else app?.bringToTop?.();
      } catch { /* not rendered yet */ }
      if (!render()) showWindow(app);
      return;
    }
    if (app) game[DIALOG_KEY] = null;   // stale instance, its window is gone

    view = "hub";
    lastStatus = "";
    macroCache = null;
    const openingCombat = activeCombat();
    lastTurnCombatantId = openingCombat?.started ? openingCombat.combatant?.id ?? null : null;

    const created = createWindow();
    game[DIALOG_KEY] = created;
    Promise.resolve(showWindow(created)).catch((err) => {
      console.error("combat-master | window failed:", err);
      ui.notifications.error(`Combat window failed: ${err?.message ?? err}`);
      onWindowClosed(created);
    });
  }

  /* -------------------------------- turn ---------------------------------- */

  // Takes combatants, not names: a chat post is public, so hidden creatures
  // are masked there even for the GM.
  function announceTurn({ ending, next, roundBefore, roundAfter }) {
    const newRound = roundAfter > roundBefore;
    const roundText = newRound ? ` — Round ${roundAfter}` : "";
    const publicView = CFG.announce === "chat" && !CFG.whisperGM;
    const endingName = label(ending, publicView);
    const text = next
      ? `${endingName} ends their turn. Now up: ${label(next, publicView)}${roundText}.`
      : `${endingName} ends their turn. No combatant is active.`;

    switch (CFG.announce) {
      case "none":
        return;
      case "chat": {
        const data = {
          content: `<p><strong>${esc(text)}</strong></p>`,
          speaker: { alias: "Combat" }
        };
        if (CFG.whisperGM) {
          data.whisper = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
        }
        Promise.resolve(ChatMessage.create(data)).catch((err) =>
          console.error("combat-master | turn announcement failed:", err));
        return;
      }
      default:
        ui.notifications.info(text);
    }
  }

  async function endTurn() {
    const combat = activeCombat();
    if (!combat) return ui.notifications.warn("No active combat encounter.");
    if (!canEndTurn()) {
      return ui.notifications.warn(
        !combat.started
          ? "Starting the encounter needs a GM."
          : "Only the creature whose turn it is can end it. Ask the GM to advance."
      );
    }

    // Not started yet: starting the encounter makes the first combatant active.
    if (!combat.started) {
      try {
        await combat.startCombat();
      } catch (err) {
        console.error("combat-master | startCombat failed:", err);
        return ui.notifications.error(`Combat did not start: ${err?.message ?? err}`);
      }
      // Mark it active too, so game.combat resolves on every client even when
      // the Combat Tracker sidebar tab is closed.
      if (combat.active !== true && typeof combat.activate === "function") {
        try {
          await combat.activate();
        } catch (err) {
          console.warn("combat-master | could not activate the encounter:", err);
        }
      }
      const first = combat.combatant;
      ui.notifications.info(
        first ? `Combat started — ${label(first)} is up first.` : "Combat started."
      );
      render();
      return;
    }

    const ending = combat.combatant ?? null;
    const roundBefore = combat.round ?? 0;

    // A GM can mark a started encounter active, so game.combat resolves for
    // players who have the Combat Tracker sidebar tab closed.
    if (game.user.isGM && combat.active !== true && typeof combat.activate === "function") {
      try {
        await combat.activate();
      } catch (err) {
        console.warn("combat-master | could not activate the encounter:", err);
      }
    }

    // Fires the turn-end hooks, then moves the pointer forward (skipping
    // defeated combatants, rolling over into a new round at the end). Core
    // rejects this if this client neither is the GM nor owns the combatant.
    try {
      await combat.nextTurn();
    } catch (err) {
      console.error("combat-master | nextTurn failed:", err);
      return ui.notifications.error(`Turn not advanced: ${err?.message ?? err}`);
    }

    announceTurn({
      ending,
      next: combat.combatant ?? null,
      roundBefore,
      roundAfter: combat.round ?? 0
    });
    render();
  }

  /* ----------------------------- interaction ------------------------------ */

  async function onTrackerAction(action, btn) {
    // Turn control and targeting hostiles do not depend on this window having an actor.
    if (action === "endTurn") return endTurn();
    if (action === "targetHostiles") {
      await targetHostiles(activeEntry());
      render();
      return;
    }

    const entry = activeEntry();
    if (!entry) return;

    const st = getState(entry.key);

    if (action === "toggle") {
      const slot = btn.dataset.slot;
      // States created by an older action-tracker have no `dash` key yet.
      if (slot && (slot in st || slot === "dash")) st[slot] = !st[slot];
      render();
    } else if (action === "move") {
      const delta = Number(btn.dataset.delta) || 0;
      st.moved = Math.max(0, st.moved + delta);
      render();
    } else if (action === "reset") {
      states()[entry.key] = freshState();
      render();
    } else if (action === "availTab") {
      if (AVAIL_TABS.some((t) => t.id === btn.dataset.slot)) availTab = btn.dataset.slot;
      render();
    } else if (action === "option") {
      if (busy) return;
      await useOption(entry, btn.dataset.slot);
      render();
    } else if (action === "useFeature") {
      if (busy) return;
      busy = "feature";
      render();
      try {
        await useFeature(entry, btn.dataset.slot);
      } finally {
        busy = null;
        render();
      }
    } else if (action === "slotUses") {
      const [key, raw] = String(btn.dataset.slot ?? "").split(":");
      let n = Number(raw);
      // Pips: clicking the highest available pip spends it.
      const slot = spellSlots(entry.actor).find((s) => s.key === key);
      if (slot && btn.classList.contains("wpn-cm-pip") && n === slot.value) n -= 1;
      await setSpellSlots(entry.actor, key, n);
      render();
    } else if (action === "featureUses") {
      const raw = String(btn.dataset.slot ?? "");
      const cut = raw.lastIndexOf(":");
      const itemId = raw.slice(0, cut);
      let n = Number(raw.slice(cut + 1));
      // Pips: clicking the highest available pip spends it.
      const uses = featureUses(entry.actor.items?.get?.(itemId));
      if (uses && uses.max <= PIP_LIMIT && btn.classList.contains("wpn-cm-pip") && n === uses.value) n -= 1;
      await setFeatureUses(entry.actor, itemId, n);
      render();
    } else if (action === "panTarget") {
      panTo(currentTargets().find((t) => t.id === btn.dataset.slot));
    } else if (action === "untarget") {
      const t = currentTargets().find((x) => x.id === btn.dataset.slot);
      if (t) await untarget([t]);
      render();
    } else if (action === "clearTargets") {
      await untarget(currentTargets());
      render();
    } else if (action === "deathRoll") {
      if (busy) return;
      busy = "death";
      render();
      try {
        await rollDeathSave(entry.actor);
      } finally {
        busy = null;
        render();
      }
    } else if (action === "deathMark") {
      const [kind, count] = String(btn.dataset.slot ?? "").split(":");
      await setDeathMark(entry.actor, kind, count);
      render();
    } else if (action === "deathClear") {
      await clearDeathMarks(entry.actor);
      render();
    } else if (action === "post") {
      await postSummary(entry);
    } else if (action === "hp") {
      await changeHp(entry.actor, Number(btn.dataset.slot) || 0);
      render();
    } else if (action === "openSheet") {
      if (!canViewSheet(entry.actor)) return ui.notifications.warn("You cannot view that sheet.");
      entry.actor.sheet?.render(true);
    } else if (action === "refresh") {
      render();
    } else if (action === "diagnose") {
      view = "diagnose";
      render();
    } else if (action === "back") {
      view = "hub";
      render();
    }
  }

  async function launch(id, extra = {}) {
    const launcher = LAUNCHERS.find((l) => l.id === id);
    if (!launcher) return;

    if (launcher.gmOnly && !game.user.isGM) {
      return ui.notifications.warn("That action is GM only.");
    }
    if (!canvas?.ready) return ui.notifications.warn("Open a scene first.");
    const reason = launcher.unavailable?.(activeEntry()) || "";
    if (reason) return ui.notifications.info(`${reason}.`);
    // One launch at a time: keyboard activation ignores the busy tile's
    // pointer-events, and overlapping runs would fight over `busy`.
    if (busy) return;

    const macro = resolveMacro(id);
    const builtIn = macro ? null : BUILT_IN[id] ?? null;

    if (!macro && !builtIn) {
      view = "diagnose";
      render();
      return;
    }

    busy = id;
    lastStatus = "";
    render();

    const name = macro?.name ?? `${launcher.label} (built in)`;

    try {
      // Picking again switches modes cleanly: stop an armed target picker first
      // instead of letting the macro's own re-run toggle cancel it.
      if (id === "target") {
        try { game.__nextTokenTargetPicker?.cancel?.(false); } catch { /* ignore */ }
      }
      // Make the companion macro work on the actor this window shows. The
      // hint is stamped last, right before the run, so its 5 s window holds.
      const entry = activeEntry();
      await selectActiveToken(entry);
      publishActiveActor(entry, extra);

      if (macro) await runMacroDoc(macro);
      else await builtIn.run(entry);
      lastStatus = macro ? `Started ${macro.name}.` : launcher.builtInOnly ? "" : `${launcher.label}: built in.`;
    } catch (err) {
      console.error(`combat-master | ${name} failed:`, err);
      lastStatus = `!${name} failed: ${err?.message ?? err}`;
      ui.notifications.error(`${name} failed — see the console.`);
    } finally {
      busy = null;
      setTimeout(render, 0);
    }
  }

  function onClick(btn) {
    const action = btn.dataset.cmAction;
    if (action) return onTrackerAction(action, btn);

    const id = btn.dataset.cmLaunch;
    if (id) return launch(id, btn.dataset.cmMulti === "1" ? { multi: true } : {});
  }

  if (!game[CLICK_KEY]) {
    game[CLICK_KEY] = true;
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const btn = target.closest("[data-cm-action], [data-cm-launch]");
      if (!btn || !btn.closest(".wpn-cm")) return;
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve()
        .then(() => game.__combatMasterClick?.(btn))
        .catch((err) => {
          console.error("combat-master | action failed:", err);
          ui.notifications.error(`Combat master: ${err?.message ?? err}`);
        });
    });
  }
  game.__combatMasterClick = onClick;

  // The V1 Dialog (v11 fallback) treats Enter anywhere inside it as "submit
  // the focused or default dialog button"; on one of our buttons that has no
  // choice and throws. With either window, Space on a focused button also
  // reaches core's pause keybinding.
  // Stop both keys before they bubble (capture phase on document runs before
  // the Dialog and KeyboardManager listeners); the browser's native button
  // activation still fires a click, which the listener above handles.
  if (!game[KEY_KEY]) {
    game[KEY_KEY] = true;
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target instanceof Element ? event.target : null;
      const btn = target?.closest?.("[data-cm-action], [data-cm-launch]");
      if (!btn || !btn.closest(".wpn-cm")) return;
      event.stopPropagation();
    }, true);
  }

  /* -------------------------------- hooks --------------------------------- */

  // Last known position of every token on the canvas. updateToken fires on
  // every client, so each client measures moves itself (preUpdateToken only
  // fires on the client that made the change).
  const posCache = (game[POS_KEY] ??= new Map());

  function seedPositions() {
    posCache.clear();
    for (const token of canvas?.tokens?.placeables ?? []) {
      const doc = token.document ?? token;
      if (doc?.id) posCache.set(doc.id, { x: doc.x, y: doc.y });
    }
  }

  // Drop combatant-keyed state for combats that no longer exist.
  function pruneStates(deletedId = null) {
    const live = new Set();
    for (const combat of game.combats ?? []) {
      if (deletedId && combat.id === deletedId) continue;
      for (const c of combat.combatants ?? []) live.add(`c:${c.id}`);
    }
    for (const key of Object.keys(states())) {
      if (key.startsWith("c:") && !live.has(key)) delete states()[key];
    }
  }

  function resetAllState() {
    for (const key of Object.keys(states())) delete states()[key];
  }

  /* ------------------------- end-combat broadcast -------------------------- */

  // end-combat.js deletes the encounter by default (handled in onDeleteCombat).
  // When it keeps the encounter it writes world.combatMasterReset on the
  // Combat document; flags reach every client through the normal update
  // pipeline, so no module socket is needed. Only an update that carries the
  // flag counts, so a stale flag never fires again on later turn changes.
  function onResetBroadcast(combat, changed) {
    if (!foundry.utils.hasProperty(changed ?? {}, "flags.world.combatMasterReset")) return false;
    const flag = combat?.flags?.world?.combatMasterReset;
    if (!flag) return false;

    const at = Number(flag.at) || 0;
    if (game.__cmSeenReset === at) return false;
    game.__cmSeenReset = at;

    resetAllState();
    // end-combat.js already told the user who ran it.
    if (flag.by !== game.user.id) ui.notifications.info("Combat ended — action state reset.");
    return true;
  }

  // Per-turn condition notes for one creature (Combat master's Conditions
  // panel): notes whose timing matches `whens`.
  function conditionNotesFor(actor, whens) {
    return fmConditionList(actor).filter((c) => c.note && whens.includes(c.note.when));
  }

  function noteSummary(list) {
    return list.map((c) => `${c.name} — ${c.label}`).join("; ");
  }

  // Turn reminder: the ending creature's end-of-turn notes and the new
  // creature's start-of-turn / action notes. Only GM and owners are told
  // about a creature's conditions (a player is not shown a monster's notes),
  // and only while the Combat master window is open on this client.
  function announceConditionReminders(combat) {
    const previousId = lastTurnCombatantId;
    const current = combat?.started ? combat.combatant ?? null : null;
    lastTurnCombatantId = current?.id ?? null;
    if (!CFG.conditionReminders) return;
    if (!dialogRoot(game[DIALOG_KEY])?.isConnected) return;

    const canKnow = (combatant) => !!combatant?.actor && (game.user.isGM || combatant.actor.isOwner === true);
    const lines = [];
    if (previousId && previousId !== current?.id) {
      const ending = combat.combatants?.get?.(previousId) ?? null;
      if (canKnow(ending)) {
        const notes = conditionNotesFor(ending.actor, ["end"]);
        if (notes.length) lines.push(`${label(ending)} ends its turn: ${noteSummary(notes)}`);
      }
    }
    if (canKnow(current)) {
      const starts = conditionNotesFor(current.actor, ["start"]);
      if (starts.length) lines.push(`${label(current)} starts its turn: ${noteSummary(starts)}`);
      const during = conditionNotesFor(current.actor, ["action", "turn"]);
      if (during.length) lines.push(`${label(current)} this turn: ${noteSummary(during)}`);
    }
    for (const line of lines) {
      try { ui.notifications.info(line); } catch { /* ignore */ }
    }
  }

  function onTurnChange(combat, changed) {
    if (!combat) return;
    const wasReset = onResetBroadcast(combat, changed);

    const turnChanged = "turn" in changed || "round" in changed || "started" in changed;
    if (turnChanged) {
      try { announceConditionReminders(combat); } catch (err) { console.warn("combat-master | condition reminder failed:", err); }
      availTab = null;
      const combatant = combat.started ? combat.combatant : null;
      if (CFG.autoReset && combatant) {
        const key = `c:${combatant.id}`;
        if (states()[key]) states()[key] = freshState();
      }
    }
    if (wasReset || turnChanged) refreshAll();
  }

  // The shared hooks call whichever script ran last, so refresh both windows.
  function refreshAll() {
    render();
    game.__actionTrackerHudRefresh?.();
  }

  // v13+ fires the documented moveToken hook on every client with the measured
  // path of the move (movement.passed.distance) and its method ("undo" for
  // Ctrl+Z). There updateToken only keeps the position cache current, so a
  // move is never counted twice. v11/v12 measure a straight line from the
  // cache in updateToken.
  const HAS_MOVE_HOOK = Number(game.release?.generation) >= 13;

  // The combatant whose turn it is, when `doc` is its token.
  function movingCombatant(doc) {
    if (!CFG.trackMovement) return null;
    if (!canvas?.scene || doc?.parent !== canvas.scene) return null;

    const combat = activeCombat();
    if (!combat?.started) return null;

    const combatant = combat.combatant;
    return combatant && combatant.tokenId === doc.id ? combatant : null;
  }

  function addMovement(combatant, distance, isUndo) {
    if (!Number.isFinite(distance) || distance <= 0.01) return;
    const st = getState(`c:${combatant.id}`);
    // Ctrl+Z on a move gives the distance back instead of spending it again.
    st.moved = isUndo ? Math.max(0, st.moved - distance) : st.moved + distance;
    refreshAll();
  }

  function onMove(doc, changes, options) {
    if (!("x" in changes) && !("y" in changes)) return;
    if (!canvas?.scene || doc.parent !== canvas.scene) return;

    const prev = posCache.get(doc.id) ?? null;
    posCache.set(doc.id, { x: doc.x, y: doc.y });
    if (HAS_MOVE_HOOK || !prev) return;

    const combatant = movingCombatant(doc);
    if (!combatant) return;

    // `isUndo` is what v11/v12 PlaceablesLayer#undoHistory passes; it is not
    // in the public API docs, so a missing flag simply counts the move.
    addMovement(combatant, measureBetween(prev, { x: doc.x, y: doc.y }), options?.isUndo === true);
  }

  function onMoveToken(doc, movement) {
    if (doc?.id && canvas?.scene && doc.parent === canvas.scene) {
      posCache.set(doc.id, { x: doc.x, y: doc.y });
    }
    const combatant = movingCombatant(doc);
    if (!combatant) return;

    let distance = Number(movement?.passed?.distance);
    if (!Number.isFinite(distance) || distance < 0) {
      // Malformed movement data: fall back to the straight line.
      const origin = movement?.origin;
      const dest = movement?.destination;
      distance = origin && dest ? measureBetween(origin, dest) : NaN;
    }
    addMovement(combatant, distance, movement?.method === "undo");
  }

  // One handler for both scripts: drop state of the deleted encounter, or all
  // state once no encounter is left.
  function onDeleteCombat(combat) {
    const remaining = Array.from(game.combats ?? []).filter((c) => c.id !== combat?.id);
    if (!remaining.length) resetAllState();
    else pruneStates(combat?.id ?? null);
    refreshAll();
  }

  // V1 listeners (older sessions) stay registered; their handlers are cleared
  // so they do nothing. The flag is still set so an old action-tracker copy
  // does not register a second V1 set.
  game[HOOK_KEY] = true;
  game.__actionTrackerOnTurn = null;
  game.__actionTrackerPreMove = null;
  game.__actionTrackerOnMove = null;
  game.__combatMasterResetCheck = null;

  if (!game[HOOK_KEY_V2]) {
    game[HOOK_KEY_V2] = true;
    Hooks.on("updateCombat", (c, ch, o, u) => game.__actionTrackerOnTurnV2?.(c, ch, o, u));
    Hooks.on("updateToken", (d, ch, o, u) => game.__actionTrackerOnMoveV2?.(d, ch, o, u));
    Hooks.on("canvasReady", () => game.__actionTrackerSeedPositions?.());
    Hooks.on("deleteCombat", (c) => game.__actionTrackerOnDeleteCombatV2?.(c));
    Hooks.on("controlToken", () => game.__actionTrackerRefresh?.());
  }

  // Registered by both scripts under their own flag, so they exist whichever
  // script ran first.
  if (!game.__actionTrackerHooksV2b) {
    game.__actionTrackerHooksV2b = true;
    Hooks.on("createToken", (d) => game.__tokenPosCache?.set?.(d.id, { x: d.x, y: d.y }));
    Hooks.on("updateActor", () => game.__actionTrackerRefresh?.());
  }

  // v13+ only: the moveToken hook carries the measured movement path.
  if (HAS_MOVE_HOOK && !game.__combatMasterHooksV3) {
    game.__combatMasterHooksV3 = true;
    Hooks.on("moveToken", (d, m, o, u) => game.__combatMasterOnMoveToken?.(d, m, o, u));
  }
  game.__combatMasterOnMoveToken = onMoveToken;

  // Target panel: redraw when this user's targets change, or when a token
  // moves, changes elevation or visibility, or is deleted while something is
  // targeted. Several events in a row (clearing many targets) share one render.
  let targetRenderQueued = false;
  function scheduleTargetRender() {
    if (targetRenderQueued) return;
    targetRenderQueued = true;
    setTimeout(() => {
      targetRenderQueued = false;
      render();
    }, 0);
  }

  const TARGET_FIELDS = ["x", "y", "elevation", "hidden", "disposition", "name", "displayName", "width", "height"];

  function onTargetToken(user) {
    if (user?.id === game.user.id) scheduleTargetRender();
  }

  function onTargetTokenChanged(doc, changes) {
    if (!game.user.targets?.size) return;
    if (changes && !TARGET_FIELDS.some((k) => k in changes)) return;
    scheduleTargetRender();
  }

  if (!game.__combatMasterHooksTarget) {
    game.__combatMasterHooksTarget = true;
    Hooks.on("targetToken", (u, t, on) => game.__combatMasterOnTarget?.(u, t, on));
    Hooks.on("updateToken", (d, ch) => game.__combatMasterOnTargetMove?.(d, ch));
    Hooks.on("deleteToken", (d) => game.__combatMasterOnTargetMove?.(d, null));
  }
  /* ------------------------ automatic slot marking ------------------------ */
  // Every client sees every new chat message, so marking from messages keeps
  // the GM's and the player's windows in step without a socket:
  //   • dnd5e usage cards (sheet, Cast tile, Features panel): the activity's
  //     (4.x+) or item's (2.x / 3.x) activation type. Roll messages (attack,
  //     damage, save) are skipped, so one use marks one slot.
  //   • weapon-attack-damage.js attack cards: the weapon's attack activation.
  //   • flags.world.cmSlot overrides the slot (opportunity-attacks.js stamps
  //     "reaction" on the attack it rolls).
  // Only creatures in a started encounter are marked: nothing resets the slots
  // outside combat. Turn start still resets them (CFG.autoReset), so an action
  // used off-turn is cleared at the creature's own turn, while a reaction stays
  // spent until then, as in the rules.

  function docFromUuid(uuid) {
    if (!uuid) return null;
    try {
      return fromUuidSync(uuid) ?? null;
    } catch {
      return null;
    }
  }

  function actorFromRef(ref) {
    const doc = docFromUuid(ref);
    if (doc?.documentName === "Token") return doc.actor ?? null;
    return doc?.documentName === "Actor" ? doc : null;
  }

  function activityActivation(item, activityId, preferType = "") {
    const acts = item?.system?.activities;
    let act = null;
    if (acts) {
      try {
        act = (activityId && acts.get?.(activityId))
          || (preferType && acts.getByType?.(preferType)?.[0])
          || null;
      } catch {
        act = null;
      }
    }
    return String((act ?? firstActivity(item))?.activation?.type ?? item?.system?.activation?.type ?? "");
  }

  function slotFromMessage(message) {
    const flags = message?.flags ?? {};
    const d = flags.dnd5e ?? {};
    const wpn = flags["wpn-macro"];
    let item = null;
    let activation = "";

    if (wpn?.kind === "attack") {
      item = actorFromRef(wpn.actorRef)?.items?.get?.(wpn.itemId) ?? null;
      activation = activityActivation(item, null, "attack") || "action";
    } else {
      // Usage cards only: 4.x+ marks them messageType "usage"; 2.x / 3.x item
      // cards carry flags.dnd5e.use. Rolls carry flags.dnd5e.roll.
      if (d.roll) return null;
      if (d.messageType && d.messageType !== "usage") return null;
      if (!d.activity && !d.use) return null;

      item = docFromUuid(d.item?.uuid ?? d.use?.itemUuid);
      if (!item && d.use?.itemId) {
        const speaker = ChatMessage.getSpeakerActor?.(message.speaker) ?? null;
        item = speaker?.items?.get?.(d.use.itemId) ?? null;
      }
      activation = activityActivation(item, d.activity?.id ?? null);
    }

    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor") return null;

    const slot = flags.world?.cmSlot || activation;
    return FEATURE_SLOTS.includes(slot) ? { actor, item, slot } : null;
  }

  function onChatMessageCreated(message) {
    if (!CFG.autoMarkSlots) return;
    const hit = slotFromMessage(message);
    if (!hit) return;

    const combatant = combatantFor(hit.actor);
    if (!combatant) return;

    const st = getState(`c:${combatant.id}`);
    if (st[hit.slot]) return;
    st[hit.slot] = true;

    if (activeEntry()?.actor === hit.actor) {
      const slotName = SLOTS.find((s) => s.id === hit.slot)?.label ?? hit.slot;
      lastStatus = `${slotName} used: ${hit.item.name}.`;
    }
    refreshAll();
  }

  if (!game.__combatMasterHooksChat) {
    game.__combatMasterHooksChat = true;
    Hooks.on("createChatMessage", (m) => game.__combatMasterOnChat?.(m));
  }
  game.__combatMasterOnChat = onChatMessageCreated;

  // Features panel: uses change on the item, not the actor (spending a use,
  // short / long rests, adding or removing features).
  function onFeatureItemChanged(item) {
    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor") return;
    if (activeEntry()?.actor !== actor) return;
    scheduleTargetRender();
  }

  if (!game.__combatMasterHooksFeatures) {
    game.__combatMasterHooksFeatures = true;
    for (const hook of ["createItem", "updateItem", "deleteItem"]) {
      Hooks.on(hook, (item) => game.__combatMasterOnFeatureItem?.(item));
    }
  }
  game.__combatMasterOnFeatureItem = onFeatureItemChanged;

  // Conditions panel: redraw when an effect on the shown creature changes
  // (condition applied / removed, note updated).
  function onShownActorEffect(effect) {
    const actor = effect?.parent ?? null;
    if (!actor || actor.documentName !== "Actor") return;
    if (activeEntry()?.actor !== actor) return;
    scheduleTargetRender();
  }

  if (!game.__combatMasterHooksEffects) {
    game.__combatMasterHooksEffects = true;
    for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hook, (effect) => { try { game.__combatMasterShownEffect?.(effect); } catch { /* ignore */ } });
    }
  }
  game.__combatMasterShownEffect = onShownActorEffect;

  game.__combatMasterOnTarget = onTargetToken;
  game.__combatMasterOnTargetMove = onTargetTokenChanged;

  game.__actionTrackerOnTurnV2 = onTurnChange;
  game.__actionTrackerOnMoveV2 = onMove;
  game.__actionTrackerSeedPositions = seedPositions;
  game.__actionTrackerOnDeleteCombatV2 = onDeleteCombat;
  game.__actionTrackerRefresh = refreshAll;
  game.__combatMasterRefresh = render;

  seedPositions();

  /* --------------------------------- run ---------------------------------- */

  if (!activeEntry()) {
    ui.notifications.info("Select your token or assign a character to see combat options.");
  }

  try {
    openHub();
  } catch (err) {
    console.error("combat-master | window failed:", err);
    ui.notifications.error(`Combat window failed: ${err?.message ?? err}`);
  }
})();
