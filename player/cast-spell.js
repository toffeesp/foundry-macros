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
//     creature's own save result. Every placed area records the casting token
//     in flags.dnd5e.origin, and areas that originate from the caster's token
//     (Self range, emanation; Burning Hands, Thunderwave, Lightning Bolt, ...)
//     are attached to that token. Once the cast has resolved, the placed area
//     is removed from the map for instantaneous spells (Fireball, Burning
//     Hands, ...); areas that last for a duration (Moonbeam, Web, ...) stay
//   • Casting uses the chosen slot level and the system scales the spell to it:
//     damage and healing roll at that level (e.g. Fireball at 5th = 10d6)
//   • Save spells: the targets' saving throws are rolled against the caster's
//     spell DC, then the damage is rolled and linked to the cast card, so the
//     GM's system damage tray applies full damage on a failed save and half
//     (or none) on a successful one
//   • Attack spells open the attack roll dialog, then the card's Damage button
//     rolls the spell's damage at the level it was cast
//   • Multi-projectile attack spells (Scorching Ray's rays, Eldritch Blast's
//     beams) split the projectiles across targets. Each projectile makes its
//     own attack roll; every hit rolls damage automatically, and a critical
//     hit rolls the damage dice twice
//   • Multi-projectile damage spells (Magic Missile) split their darts between
//     the targeted creatures. With two or more targets the Cast dialog lets you
//     choose how many each one takes (default: even split, first targets take
//     any remainder); each share is rolled on its own linked damage card. One
//     target takes every dart, and with none selected the darts roll together
//   • Conditions / applied effects: the spell's configured effects are applied
//     to the targets that are hit (attack spells, multi-projectile spells),
//     that fail their save (effects marked "always apply" also on a success),
//     or that are targeted by a utility / damage / healing spell (self-range
//     spells apply to the caster). Effects whose text asks for a save or check
//     per turn get a note, e.g. "End of turn · WIS save · DC 14", stored on
//     the applied effect as flags.world.conditionNote and shown in
//     Combat master. Targets the caster cannot edit are relayed to the GM.
//     Multi-projectile attack cards also have an Apply Condition button for
//     extra conditions (with an optional per-turn note and DC).
//   • Asks for confirmation before casting an unprepared spell or a spell with
//     no slot left at its level or higher
//   • Works on dnd5e v2 to v6+ (legacy item.use() fallback for old spells)

(async () => {
  if (!game.system || game.system.id !== "dnd5e") {
    return ui.notifications.warn("This macro is written for the D&D 5e system.");
  }

  const CFG = {
    autoRollSaves: true,   // save spells: roll each target's save against the spell DC after casting
    autoRollDamage: true,  // save spells: roll the spell's damage at the slot level used, linked to the card
    removeAreaAfterCast: "instant" // "instant": remove the placed template when an instantaneous area spell resolves; "always": every area spell; "never": leave it
  };

  const esc = (v) => {
    const s = String(v ?? "");
    const f = foundry.utils?.escapeHTML;
    return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  };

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

    /* Manual projectile allocation (Magic Missile darts; reusable for rays). */
    .wpn-cast-alloc {
      display: flex; flex-direction: column; gap: 4px;
      margin-top: 2px; padding-top: 6px;
      border-top: 1px solid rgba(0, 0, 0, .1);
      font-size: .92em; color: inherit;
    }
    .wpn-cast-alloc-head {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      font-weight: 600;
    }
    .wpn-cast-alloc-total {
      font-variant-numeric: tabular-nums; font-weight: 600; opacity: .8;
    }
    .wpn-cast-alloc-list {
      display: flex; flex-direction: column; gap: 3px;
      max-height: 11em; overflow-y: auto;
    }
    .wpn-cast-alloc-row {
      display: flex; align-items: center; gap: 6px; min-width: 0;
    }
    .wpn-cast-alloc-name {
      flex: 1 1 auto; min-width: 0;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .wpn-cast .wpn-cast-alloc-step,
    .wpn-cast .wpn-cast-alloc-reset {
      height: auto; min-height: 0; line-height: 1;
      font-family: inherit; font-weight: 600; color: inherit; cursor: pointer;
      background: rgba(0, 0, 0, .06);
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
    }
    .wpn-cast .wpn-cast-alloc-step:hover,
    .wpn-cast .wpn-cast-alloc-reset:hover { background: rgba(0, 0, 0, .12); }
    .wpn-cast .wpn-cast-alloc-step {
      flex: 0 0 1.8em; width: 1.8em; padding: 0;
      font-size: 1em; text-align: center;
    }
    .wpn-cast .wpn-cast-alloc-reset {
      margin-left: auto; padding: 3px 7px; font-size: .85em;
    }
    .wpn-cast .wpn-cast-alloc-num {
      flex: 0 0 3.4em; width: 3.4em; max-width: 3.4em;
      height: 1.8em; min-height: 0; padding: 0 2px;
      text-align: center; font: inherit; color: inherit;
      background: rgba(0, 0, 0, .05);
      border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px;
    }
    .wpn-cast .wpn-cast-alloc-num:focus {
      border-color: #7a5c2e; outline: none;
      box-shadow: 0 0 0 2px rgba(122, 92, 46, .18);
    }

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

  // Single-target attack spells keep the system's attack flow. This hook
  // watches for the system's attack roll cards and applies the spell's
  // configured effects to every target the attack hit (the usage card was
  // stamped with flags.world.spellCast when it was cast here).
  if (!game.__fmSpellAttackHookV1) {
    game.__fmSpellAttackHookV1 = true;
    Hooks.on("createChatMessage", (m) => {
      Promise.resolve(game.__fmSpellAttackMessage?.(m)).catch((err) => {
        console.warn("cast-spell | auto spell effects failed:", err);
      });
    });
  }
  game.__fmSpellAttackMessage = onSpellAttackMessage;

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

  // Allocation stepper / reset clicks and number-input edits. Registered once
  // per page load; the handlers are looked up on `game` at event time so a
  // re-run of the macro swaps in new behaviour without stacking listeners.
  // Scoped to `.wpn-cast` so other dialogs and macros are left alone. Input
  // events bubble from both DialogV2 and the v11 classic Dialog.
  if (!game.__wpnSpellAllocV1) {
    game.__wpnSpellAllocV1 = true;
    document.addEventListener("click", (event) => {
      const raw = event.target;
      const target = raw instanceof Element ? raw : raw?.parentElement;
      if (!target) return;
      const button = target.closest("button[data-cast-alloc-step], button[data-cast-alloc-reset]");
      if (!button || !button.closest(".wpn-cast")) return;
      event.preventDefault();
      game.__wpnCastAllocClick?.(button);
    });
    const onAllocField = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.matches?.("input[data-cast-alloc]")) return;
      if (!target.closest(".wpn-cast")) return;
      game.__wpnCastAllocInput?.(target, event.type === "change");
    };
    document.addEventListener("input", onAllocField);
    document.addEventListener("change", onAllocField);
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

  // Spells that fire several projectiles which can be spread over several
  // targets. Damage spells (Magic Missile's darts) split one damage roll per
  // target. Attack spells (Scorching Ray's rays, Eldritch Blast's beams) roll
  // one attack per projectile, then one damage card per target for the hits.
  // The Cast dialog defaults to an even split; with two or more targets the
  // player can move projectiles between them. The 2024 spell data carries the
  // count as a labelled formula in the description, e.g.
  // `[[2 + @item.level]]{... darts}`; legacy / imported data has no formula,
  // so known spells also have a fallback count below.
  const MULTI_HIT_SPELLS = [
    { test: /magic missile/i, noun: "dart", count: ({ castLevel }) => 2 + castLevel },
    // Base spell is 2nd level: 3 rays, plus one ray per slot level above that.
    { test: /scorching[- ]ray/i, noun: "ray", count: ({ castLevel }) => (Number(castLevel) || 0) + 1 },
    // 1 beam below 5th, 2 at 5–10, 3 at 11–16, 4 at 17+. Same brackets as the
    // 2024 formula floor((level + 1) / 6) + 1.
    { test: /eldritch[- ]blast/i, noun: "beam", count: ({ level }) => eldritchBlastBeams(level) }
  ];

  function eldritchBlastBeams(level) {
    const n = Number(level);
    if (!Number.isFinite(n) || n < 5) return 1;
    if (n < 11) return 2;
    if (n < 17) return 3;
    return 4;
  }

  // Character level for cantrip beam counts. The actor's sheet wins; roll data
  // from the scaled clone is the fallback (the same @details.level the 2024
  // inline formula uses).
  function casterLevel(sp, rollData) {
    const fromActor = Number(sp?.actor?.system?.details?.level);
    if (Number.isFinite(fromActor) && fromActor > 0) return fromActor;
    const fromRoll = Number(rollData?.details?.level);
    if (Number.isFinite(fromRoll) && fromRoll > 0) return fromRoll;
    return 1;
  }

  // True when this client can roll one configured attack per projectile and
  // post native damage cards from the usage message. Older dnd5e keeps the
  // system's single attack dialog.
  function multiAttackSupported(activity) {
    const proto = CONFIG.ChatMessage?.documentClass?.prototype
      ?? (typeof ChatMessage !== "undefined" && ChatMessage.prototype)
      ?? null;
    return typeof activity?.rollAttack === "function"
      && typeof CONFIG.Dice?.D20Roll?.buildConfigure === "function"
      && typeof proto?.getAssociatedActivity === "function";
  }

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

  // Number of projectiles a spell fires at the chosen level:
  // { count, noun, plural, kind } or null. `kind` is the activity type
  // ("damage" or "attack"). Area templates are skipped — the template decides
  // who is caught — and so are activities with no damage roll.
  function multiHitInfo(sp, activity, scaling, castLevel) {
    if (!sp || !activity) return null;
    if (activity.type !== "damage" && activity.type !== "attack") return null;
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
    if (entry && count == null) {
      count = entry.count({ castLevel, scaling, level: casterLevel(sp, rollData) });
    }
    if (!Number.isFinite(count) || count < 1) return null;
    return { count, noun, plural: count === 1 ? noun : noun + "s", kind: activity.type };
  }

  // An allocation is an array of non-negative integers, one per target, summing
  // to the projectile count. Damage spells and multi-projectile attack spells
  // both use it.

  // Even split as a plain array. The first entries take any remainder — the
  // same rule splitAcrossTargets has always used.
  function evenAllocation(count, n) {
    const size = Math.max(0, Math.floor(Number(n)) || 0);
    if (!size) return [];
    const total = Number.isFinite(Number(count)) ? Number(count) : 0;
    const base = Math.floor(total / size);
    const extra = total % size;
    return Array.from({ length: size }, (_, index) => base + (index < extra ? 1 : 0));
  }

  // True when `allocation` is one non-negative integer per slot and sums to count.
  function allocationValid(allocation, count, n) {
    if (!Array.isArray(allocation) || allocation.length !== n || n < 1) return false;
    if (!Number.isFinite(Number(count))) return false;
    let sum = 0;
    for (const value of allocation) {
      if (!Number.isInteger(value) || value < 0) return false;
      sum += value;
    }
    return sum === count;
  }

  // Next index after `index`, wrapping, that satisfies `pred`. Never returns
  // `index` itself; -1 when nothing else matches.
  function nextAllocIndex(allocation, index, pred) {
    const n = allocation.length;
    for (let step = 1; step < n; step++) {
      const j = (index + step) % n;
      if (pred(allocation[j], j)) return j;
    }
    return -1;
  }

  // Copy of `allocation` with target `index` nudged by +1 or -1, borrowing or
  // giving a projectile so the sum stays the same.
  //   +1: take 1 from the next target after index that still has some (no-op
  //       when every projectile is already on index).
  //   -1: if index has any, give 1 to the next target after index.
  function stepAllocation(allocation, index, delta) {
    const next = allocation.slice();
    const n = next.length;
    if (!Number.isInteger(index) || index < 0 || index >= n) return next;
    if (delta > 0) {
      const donor = nextAllocIndex(next, index, (value) => value > 0);
      if (donor < 0) return next;
      next[index] += 1;
      next[donor] -= 1;
      return next;
    }
    if (delta < 0) {
      if (next[index] <= 0) return next;
      next[index] -= 1;
      next[(index + 1) % n] += 1;
    }
    return next;
  }

  // Set target `index` toward `value` (clamped to [0, count]). An increase
  // takes the difference from later targets that still have projectiles,
  // wrapping and draining the nearest first (the same rule as repeated +).
  // A decrease hands the difference to the later targets one each, round-robin,
  // skipping index itself. The result always sums to `count`.
  function applyAllocationValue(allocation, index, value, count) {
    const next = allocation.slice();
    const n = next.length;
    if (!Number.isInteger(index) || index < 0 || index >= n) return next;
    const total = Number.isFinite(Number(count)) ? Number(count) : next.reduce((sum, v) => sum + v, 0);
    let clamped = Math.floor(Number(value));
    if (!Number.isFinite(clamped)) return next;
    clamped = Math.max(0, Math.min(total, clamped));
    if (clamped === next[index]) return next;
    if (clamped > next[index]) {
      let need = clamped - next[index];
      while (need > 0) {
        const donor = nextAllocIndex(next, index, (v) => v > 0);
        if (donor < 0) break;
        next[donor] -= 1;
        next[index] += 1;
        need -= 1;
      }
      return next;
    }
    let give = next[index] - clamped;
    next[index] = clamped;
    if (n < 2) {
      next[index] += give;
      return next;
    }
    let cursor = index;
    while (give > 0) {
      cursor = (cursor + 1) % n;
      if (cursor === index) continue;
      next[cursor] += 1;
      give -= 1;
    }
    return next;
  }

  // Split `count` projectiles across the targets. `allocation`, when it is one
  // non-negative integer per target and sums to `count`, is used as-is;
  // otherwise the projectiles are split evenly and the first targets take any
  // remainder. No targets means one share holding all of them (rolled together
  // without a target).
  function splitAcrossTargets(count, targets, allocation) {
    const list = targets ?? [];
    if (!list.length) return [{ target: null, count }];
    const counts = allocationValid(allocation, count, list.length)
      ? allocation
      : evenAllocation(count, list.length);
    return list.map((target, index) => ({ target, count: counts[index] }));
  }

  // Some spell data keeps all projectiles' damage in one formula: Magic
  // Missile imported as "3d4 + 3" for three darts instead of "1d4 + 1" per
  // dart. Divide a simple die formula ("NdM + K") by `divisor`; null when it
  // is not that shape or the dice or flat bonus do not divide evenly.
  function divideDamageFormula(formula, divisor) {
    const d = Math.floor(Number(divisor));
    if (!Number.isFinite(d) || d < 2) return formula;
    const match = String(formula).match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?$/i);
    if (!match) return null;
    const dice = match[1] === "" ? 1 : Number(match[1]);
    const flat = match[4] ? Number(match[4]) : 0;
    if (dice % d || flat % d) return null;
    const outFlat = flat / d;
    return `${dice / d}d${match[2]}${outFlat ? " " + match[3] + " " + outFlat : ""}`;
  }

  // "3d4 + 3 Force" / 3 -> "1d4 + 1 Force", keeping the damage type suffix.
  function divideDamageLabel(label, divisor) {
    const match = String(label).match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?(.*)$/i);
    if (!match) return null;
    const formula = `${match[1] ?? ""}d${match[2]}${match[4] ? " " + match[3] + " " + match[4] : ""}`;
    const divided = divideDamageFormula(formula, divisor);
    return divided == null ? null : divided + (match[5] ?? "");
  }

  // Per-projectile damage of a multi-hit damage spell. Usually the activity's
  // formula is already one projectile's damage; when the base-level formula
  // divides evenly by the base projectile count it holds the whole volley
  // instead ("3d4 + 3" for three darts -> divisor 3, "1d4 + 1" per dart), and
  // rolls must divide it before multiplying a target's share.
  function projectileDamageInfo(sp, activity, multi, scaledDamages) {
    const fallback = { divisor: 1, labels: scaledDamages };
    if (!multi || multi.kind !== "damage") return fallback;
    const baseLevel = Number(sp?.system?.level) || 0;
    const base = multiHitInfo(sp, activity, 0, baseLevel);
    if (!base || base.kind !== "damage" || base.count < 2) return fallback;
    const baseLabels = damageLabels(activity);
    if (!baseLabels.length) return fallback;
    const labels = baseLabels.map((label) => divideDamageLabel(label, base.count));
    if (labels.some((label) => label == null)) return fallback;
    return { divisor: base.count, labels };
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

  // Scale one damage-config part for `hits` projectiles of which `crits` are
  // critical. Dice are rolled once per hit and again for each crit (dnd5e's
  // default critical doubles dice, not modifiers); flat bonuses apply once per
  // hit. `crits === 0` is exactly multiplyDamagePart, so Magic Missile's
  // "2d4 + 2" style formulas stay unchanged.
  function multiplyDamagePartForHits(part, hits, crits = 0) {
    const n = Math.max(0, Math.floor(Number(hits)) || 0);
    const extra = Math.max(0, Math.floor(Number(crits)) || 0);
    if (!extra) return multiplyDamagePart(part, n);
    if (n < 1) return part;
    const simple = String(part).match(/^(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?$/i);
    if (simple) {
      const dice = (simple[1] === "" ? 1 : Number(simple[1])) * (n + extra);
      const flat = simple[4] ? Number(simple[4]) * n : 0;
      return `${dice}d${simple[2]}${flat ? (simple[3] === "-" ? " - " : " + ") + flat : ""}`;
    }
    return scaleMixedDamagePart(part, n, extra);
  }

  // Formulas multiplyDamagePart cannot rewrite as one dice term plus a flat
  // number ("1d10 + @mod", "2d6kh1"). Dice scale by hits + crits; a die with
  // keep/drop modifiers is repeated so the modifier still applies to each
  // copy. Numbers and @terms are modifiers and scale by hits only.
  function scaleMixedDamagePart(part, hits, crits) {
    const diceMult = hits + crits;
    const held = [];
    let next = String(part).replace(
      /(^|[^\w.@])(\d*)d(\d+)((?:[a-z]+[<>=]*\d*)*)/gi,
      (full, pre, count, faces, mods) => {
        const dieN = count === "" ? 1 : Number(count);
        // Letters, not digits: the flat-number pass below must not rewrite the
        // placeholder (or the hit-count inserted into an @term).
        const token = `\u0000${String.fromCharCode(65 + held.length)}\u0000`;
        if (mods) {
          const one = `${dieN}d${faces}${mods}`;
          held.push(`(${Array.from({ length: diceMult }, () => one).join(" + ")})`);
        } else {
          held.push(`${dieN * diceMult}d${faces}`);
        }
        return pre + token;
      }
    );
    if (!held.length) {
      if (hits === 1) return part;
      return Array.from({ length: hits }, () => `(${part})`).join(" + ");
    }
    if (hits !== 1) {
      next = next.replace(/\d+/g, (num) => String(Number(num) * hits));
      next = next.replace(/@([A-Za-z_][\w.]*)/g, (_, name) => `(${hits} * @${name})`);
    }
    return next.replace(/\u0000([A-Z])\u0000/g, (_, id) => held[id.charCodeAt(0) - 65]);
  }

  // Note under the damage line in the Cast dialog: how the projectiles are
  // split across the currently targeted tokens. A valid `allocation` overrides
  // the even split; the 0- and 1-target wording is unchanged, and an even
  // allocation keeps the original sentence.
  function splitPreviewHtml(multi, damages, targets, allocation) {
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
    const shares = splitAcrossTargets(multi.count, list, allocation);
    const parts = shares.map(({ target, count }) => (count > 0
      ? `${esc(nameOf(target))} ×${count} (${esc(multiplyDamageLabel(label, count))})`
      : `${esc(nameOf(target))} ×0`));
    const unused = shares.filter((s) => s.count === 0).length;
    const note = unused
      ? ` ${unused === 1 ? "One target gets" : unused + " targets get"} no ${esc(multi.noun)}; target fewer creatures to hit each one.`
      : "";
    return `Split across ${list.length} targets: ${parts.join(", ")}.${note} Each target's share is rolled on its own damage card.`;
  }

  // Same layout as the damage split note, for rays / beams: each projectile
  // attacks on its own, and hits roll damage (crits roll extra dice).
  function attackSplitPreviewHtml(multi, targets, allocation) {
    const list = targets ?? [];
    const nameOf = (t) => t?.name || t?.document?.name || "Unnamed";
    const head = `<strong>${multi.count} ${esc(multi.plural)}</strong>`;
    const noun = esc(multi.noun);
    if (!list.length) {
      return `${head} and no targets selected: the attack rolls are made without a target; damage is rolled once for the hits.`;
    }
    if (list.length === 1) {
      return `${head} at ${esc(nameOf(list[0]))}: each ${noun} makes its own attack roll and hits roll damage automatically.`;
    }
    const shares = splitAcrossTargets(multi.count, list, allocation);
    const parts = shares.map(({ target, count }) => `${esc(nameOf(target))} ×${count}`);
    const unused = shares.filter((s) => s.count === 0).length;
    const unusedNote = unused
      ? ` ${unused === 1 ? "One target gets" : unused + " targets get"} no ${noun}.`
      : "";
    return `${head} split across ${list.length} targets: ${parts.join(", ")}.${unusedNote} Each ${noun} makes its own attack roll; every hit rolls its damage automatically, critical hits roll extra dice.`;
  }

  // Live allocation refresh: attack spells use the attack wording, everything
  // else keeps the damage split sentence.
  function projectilePreviewHtml(multi, damages, targets, allocation) {
    if (multi?.kind === "attack") return attackSplitPreviewHtml(multi, targets, allocation);
    return splitPreviewHtml(multi, damages, targets, allocation);
  }

  // One row per target for choosing how many projectiles each one receives.
  // `allocation` must already be one integer per target summing to multi.count.
  // Names are escaped; buttons are type="button" so they never submit the dialog.
  function allocationEditorHtml(multi, targets, allocation) {
    const list = targets ?? [];
    const count = multi.count;
    const noun = multi.count === 1 ? titleCase(multi.noun) : titleCase(multi.noun) + "s";
    const rows = list.map((target, index) => {
      const name = target?.name || target?.document?.name || "Unnamed";
      const value = allocation[index] ?? 0;
      return `<div class="wpn-cast-alloc-row">`
        + `<span class="wpn-cast-alloc-name">${esc(name)}</span>`
        + `<button type="button" class="wpn-cast-alloc-step" data-cast-alloc="${index}" data-cast-alloc-step="-1" aria-label="${esc("Fewer " + multi.noun + "s for " + name)}">−</button>`
        + `<input type="number" class="wpn-cast-alloc-num" min="0" max="${count}" step="1" inputmode="numeric" value="${value}" data-cast-alloc="${index}" aria-label="${esc(noun + " for " + name)}" />`
        + `<button type="button" class="wpn-cast-alloc-step" data-cast-alloc="${index}" data-cast-alloc-step="1" aria-label="${esc("More " + multi.noun + "s for " + name)}">+</button>`
        + `</div>`;
    }).join("");
    const sum = allocation.reduce((total, n) => total + n, 0);
    return `<div class="wpn-cast-alloc" data-cast-alloc-editor data-cast-alloc-count="${count}" data-cast-alloc-values="${allocation.join(",")}">`
      + `<div class="wpn-cast-alloc-head">`
      + `<span>${esc(noun)} per target</span>`
      + `<span class="wpn-cast-alloc-total" data-cast-alloc-total>${sum} / ${count}</span>`
      + `<button type="button" class="wpn-cast-alloc-reset" data-cast-alloc-reset>Even split</button>`
      + `</div>`
      + `<div class="wpn-cast-alloc-list">${rows}</div>`
      + `</div>`;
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
    const multi = multiHitInfo(sp, activity, scaling, castLevel);
    const splitDamage = multi?.kind === "damage" ? multi : null;
    const multiAttack = multi?.kind === "attack" && multiAttackSupported(scaled) ? multi : null;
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
      const perHit = multiAttack
        ? ` per ${esc(multiAttack.noun)} · <strong>${multiAttack.count} ${esc(multiAttack.plural)}</strong>`
        : "";
      effectHtml += castLine("fa-sword",
        `${esc((atk.kind ? atk.kind + " " : "") + "spell attack")}${atk.toHit ? " <strong>" + esc(atk.toHit) + "</strong>" : ""}`
        + (damageStr ? ` · <strong>${esc(damageStr)}</strong> damage${perHit}` : (perHit ? ` ·${perHit}` : "")));
      if (multiAttack) {
        const n = (targets ?? []).length;
        // Same editor rules as the damage split: 2+ targets, and a kept
        // allocation only when it still sums to this projectile count.
        const alloc = n >= 2 && multiAttack.count >= 1
          ? (allocationValid(keep?.allocation, multiAttack.count, n)
            ? keep.allocation.slice()
            : evenAllocation(multiAttack.count, n))
          : null;
        effectHtml += `<div class="wpn-cast-up" data-cast-split-preview>${attackSplitPreviewHtml(multiAttack, targets, alloc)}</div>`;
        if (alloc) effectHtml += allocationEditorHtml(multiAttack, targets, alloc);
      } else {
        const castNote = useSlot && castLevel > spellLevel
          ? `The attack roll opens after Cast. The card's Damage button rolls ${esc(damageStr || "damage")} at the level cast (${esc(ordinal(castLevel))}).`
          : "The attack roll opens after Cast; roll damage from the spell card.";
        effectHtml += `<div class="wpn-cast-up">${castNote}</div>`;
      }
    } else if (type === "heal") {
      effectHtml += castLine("fa-heart",
        `Heals <strong>${esc(damageStr || "—")}</strong>${useSlot && castLevel > spellLevel ? " at " + esc(ordinal(castLevel)) + " level" : ""}`);
      effectHtml += `<div class="wpn-cast-up">Healing is rolled automatically at the level cast.</div>`;
    } else if (type === "damage") {
      const projectile = splitDamage
        ? projectileDamageInfo(sp, activity, multi, damages)
        : { divisor: 1, labels: damages };
      const shownStr = projectile.labels.join(" + ");
      const perHit = splitDamage
        ? ` per ${esc(splitDamage.noun)} · <strong>${splitDamage.count} ${esc(splitDamage.plural)}</strong>`
        : "";
      effectHtml += castLine("fa-burst",
        `Deals <strong>${esc(shownStr || "—")}</strong>${perHit}${useSlot && castLevel > spellLevel ? " at " + esc(ordinal(castLevel)) + " level" : ""}`);
      if (splitDamage) {
        const n = (targets ?? []).length;
        // Editor only for 2+ targets. A kept allocation is reused when it still
        // sums to this count (level/activity change); otherwise even split.
        const alloc = n >= 2 && splitDamage.count >= 1
          ? (allocationValid(keep?.allocation, splitDamage.count, n)
            ? keep.allocation.slice()
            : evenAllocation(splitDamage.count, n))
          : null;
        effectHtml += `<div class="wpn-cast-up" data-cast-split-preview>${splitPreviewHtml(splitDamage, projectile.labels, targets, alloc)}</div>`;
        if (alloc) effectHtml += allocationEditorHtml(splitDamage, targets, alloc);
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
    // Multi-projectile spells already show their extra darts or rays above
    // and roll them automatically, so they do not need this warning.
    if (useSlot && castLevel > spellLevel && damageStr && !multi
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

  // Activity, slot and scaled damage for the Cast dialog's current selects.
  function castSelection(root) {
    const state = game.__wpnCastState;
    if (!state || !root?.querySelector) return null;
    const activityId = root.querySelector('select[name="activity"]')?.value || state.acts[0]?.id || "";
    const activity = state.acts.find((a) => a.id === activityId) ?? state.acts[0];
    if (!activity) return null;
    const levelKey = root.querySelector('select[name="level"]')?.value || null;
    const slotOpt = state.slotInfo.options.find((o) => o.key === levelKey)
      ?? state.slotInfo.options.find((o) => o.value > 0)
      ?? state.slotInfo.options[0] ?? null;
    const spellLevel = Number(state.spell.system?.level) || 0;
    const useSlot = !!(slotOpt && activity.requiresSpellSlot);
    const scaling = useSlot ? Math.max(0, slotOpt.level - spellLevel) : 0;
    const castLevel = useSlot ? slotOpt.level : spellLevel;
    const scaled = scaledActivityFor(state.spell, activity, scaling);
    return {
      state, activity, slotOpt,
      multi: multiHitInfo(state.spell, activity, scaling, castLevel),
      damages: damageLabels(scaled),
      targets: state.targets ?? []
    };
  }

  // Integers currently shown in the allocation inputs, or null when the editor
  // is absent or a field is mid-edit / unparsable. Index order matches the
  // dialog's target list.
  function readAllocationInputs(el) {
    if (!el?.querySelectorAll) return null;
    const inputs = el.querySelectorAll("input[data-cast-alloc]");
    if (!inputs.length) return null;
    const values = [];
    for (const input of inputs) {
      const index = Number(input.getAttribute("data-cast-alloc"));
      if (!Number.isInteger(index) || index < 0) return null;
      const raw = String(input.value ?? "").trim();
      if (raw === "" || !Number.isFinite(Number(raw))) return null;
      const value = Math.floor(Number(raw));
      if (value < 0) return null;
      values[index] = value;
    }
    if (values.length !== inputs.length || values.some((v) => !Number.isInteger(v))) return null;
    return values;
  }

  // Last allocation written by the editor (always sums to the editor's count).
  function storedAllocation(editor) {
    if (!editor) return null;
    const count = Number(editor.getAttribute("data-cast-alloc-count"));
    const raw = editor.getAttribute("data-cast-alloc-values");
    if (!raw) return null;
    const values = raw.split(",").map((part) => Number(part));
    return allocationValid(values, count, values.length) ? values : null;
  }

  // Write an allocation back into the existing editor. Updates input values,
  // the allocated/count indicator and the split preview in place — never the
  // whole effect box, so a number input keeps focus and its caret.
  let paintingAllocation = false;
  function paintAllocation(root, allocation, focused) {
    if (paintingAllocation) return;
    const editor = root.querySelector("[data-cast-alloc-editor]");
    if (!editor || !Array.isArray(allocation)) return;
    const count = Number(editor.getAttribute("data-cast-alloc-count"));
    paintingAllocation = true;
    try {
      editor.setAttribute("data-cast-alloc-values", allocation.join(","));
      for (const input of root.querySelectorAll("input[data-cast-alloc]")) {
        const index = Number(input.getAttribute("data-cast-alloc"));
        const value = String(allocation[index] ?? 0);
        if (input === focused && Number(input.value) === allocation[index]) continue;
        if (input.value !== value) input.value = value;
      }
      const total = editor.querySelector("[data-cast-alloc-total]");
      if (total) {
        const sum = allocation.reduce((acc, n) => acc + n, 0);
        total.textContent = sum + " / " + count;
      }
      const preview = root.querySelector("[data-cast-split-preview]");
      const selected = castSelection(root);
      if (preview && selected?.multi) {
        preview.innerHTML = projectilePreviewHtml(selected.multi, selected.damages, selected.targets, allocation);
      }
    } finally {
      paintingAllocation = false;
    }
  }

  function castAllocRoot(el) {
    return el?.closest?.(".wpn-cast") || rootOf(el);
  }

  function onCastAllocClick(button) {
    const root = castAllocRoot(button);
    if (!root) return;
    const editor = root.querySelector("[data-cast-alloc-editor]");
    if (!editor) return;
    const count = Number(editor.getAttribute("data-cast-alloc-count"));
    const n = root.querySelectorAll("input[data-cast-alloc]").length;
    if (!Number.isInteger(count) || count < 1 || n < 2) return;
    if (button.hasAttribute("data-cast-alloc-reset")) {
      paintAllocation(root, evenAllocation(count, n));
      return;
    }
    const index = Number(button.getAttribute("data-cast-alloc"));
    const delta = Number(button.getAttribute("data-cast-alloc-step"));
    if (!Number.isInteger(index) || (delta !== 1 && delta !== -1)) return;
    const stored = storedAllocation(editor) || readAllocationInputs(root) || evenAllocation(count, n);
    paintAllocation(root, stepAllocation(stored, index, delta));
  }

  // `commit` is true for the change event (blur): normalize the field. While
  // typing, leave the focused input alone when its number already matches so
  // the caret is not thrown away.
  function onCastAllocInput(input, commit) {
    const root = castAllocRoot(input);
    if (!root) return;
    const editor = root.querySelector("[data-cast-alloc-editor]");
    const stored = storedAllocation(editor);
    const index = Number(input.getAttribute("data-cast-alloc"));
    if (!stored || !Number.isInteger(index) || index < 0 || index >= stored.length) return;
    const count = Number(editor.getAttribute("data-cast-alloc-count"));
    const raw = String(input.value ?? "").trim();
    const parsed = Number(raw);
    if (raw === "" || !Number.isFinite(parsed)) {
      if (commit) input.value = String(stored[index]);
      return;
    }
    const next = applyAllocationValue(stored, index, parsed, count);
    paintAllocation(root, next, commit ? null : input);
  }

  function refreshCastDialog(input) {
    const root = rootOf(input);
    const selected = castSelection(root);
    if (!selected) return;
    const keep = {
      rollSaves: root.querySelector('input[name="rollSaves"]')?.checked,
      rollDamage: root.querySelector('input[name="rollDamage"]')?.checked,
      // Prefer the inputs (what the player sees). A half-typed field falls
      // back to the last valid allocation, which is then re-checked against
      // the new projectile count inside castPreview.
      allocation: readAllocationInputs(root)
        ?? storedAllocation(root.querySelector("[data-cast-alloc-editor]"))
    };
    const view = castPreview(selected.state.spell, selected.activity, selected.slotOpt, selected.targets, keep);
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
    selected.state.overlay?.update(view.previewAreaActivity);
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
        rollDamage: el.querySelector('input[name="rollDamage"]')?.checked === true,
        // Null when the editor is not shown (0/1 target, or not a multi-hit spell).
        // A half-typed field falls back to the last balanced allocation.
        allocation: readAllocationInputs(el)
          ?? storedAllocation(el.querySelector("[data-cast-alloc-editor]"))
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
    game.__wpnCastAllocClick = onCastAllocClick;
    game.__wpnCastAllocInput = onCastAllocInput;
    try {
      const result = await openCastDialog(content, "Cast " + sp.name);
      // DialogV2 resolves a Cancel button to its action string ("cancel")
      // because null callbacks fall back to the action name.
      return result && typeof result === "object" ? result : null;
    } finally {
      delete game.__wpnCastChanged;
      delete game.__wpnCastAllocClick;
      delete game.__wpnCastAllocInput;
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

  // Attack roll card of a single-target attack spell cast through this macro:
  // apply the spell's configured effects (e.g. Ray of Sickness -> Poisoned) to
  // every target the attack hit. Only the attacking client runs this.
  async function onSpellAttackMessage(message) {
    try {
      if (!message || message.type !== "attack") return;
      const mine = message.isAuthor === true
        || message.author?.id === game.user?.id
        || message.user?.id === game.user?.id;
      if (!mine) return;
      if (message.getFlag?.(FM_ID, "autoEffects") === "done") return;

      let origin = null;
      try { origin = message.system?.origin ?? null; } catch { origin = null; }
      const originId = typeof origin === "string"
        ? origin
        : (origin?.id ?? message.getFlag?.("dnd5e", "originatingMessage") ?? null);
      const usage = originId ? game.messages?.get?.(originId) : null;
      const castFlag = usage?.flags?.[FM_ID]?.spellCast ?? null;
      if (!castFlag || castFlag.autoEffects === false) return;

      let activity = null;
      try { activity = usage.getAssociatedActivity?.({ scaled: true }) ?? null; } catch { activity = null; }
      if (!activity) return;
      const effects = await fmApplicableEffects(activity);
      if (!effects.length) return;

      const descriptors = Array.isArray(message.system?.targets) ? message.system.targets : [];
      if (!descriptors.length) return;
      const roll = message.rolls?.[0] ?? null;
      let evaluated = [];
      try { evaluated = Array.from(message.system?.evaluatedTargets ?? []); } catch { evaluated = []; }
      const total = Number(roll?.total);
      const crit = roll?.isCritical === true;
      const fumble = roll?.isFumble === true;

      const hits = [];
      const seen = new Set();
      for (let i = 0; i < descriptors.length; i++) {
        const desc = descriptors[i];
        const key = desc?.token || desc?.actor;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const ev = evaluated.find((e) => (e.token && e.token === desc.token) || (e.actor && e.actor === desc.actor))
          ?? evaluated[i];
        let isMiss;
        if (ev && typeof ev.isMiss === "boolean") isMiss = ev.isMiss;
        else {
          const ac = desc.ac;
          const hasAC = ac != null && ac !== "" && Number.isFinite(Number(ac));
          isMiss = !hasAC ? true : (!crit && (fumble || !Number.isFinite(total) || total < Number(ac)));
        }
        if (isMiss) continue;
        const actor = await fmActorFromUuid(key);
        if (actor) hits.push({ actor, outcome: "hit" });
      }

      // Mark first, so a second hook call cannot apply the same effects twice.
      try { await message.setFlag(FM_ID, "autoEffects", "done"); } catch { /* keep going */ }
      if (!hits.length) return;

      let caster = null;
      try { caster = usage.getAssociatedActor?.() ?? null; } catch { caster = null; }
      if (!caster && castFlag.casterUuid) caster = fmActorFromUuidSync(castFlag.casterUuid);
      await fmApplyActivityEffects(activity, {
        targets: hits,
        caster,
        sourceName: castFlag.source || activity.item?.name || "",
        messageId: usage.id,
        castLevel: castFlag.castLevel,
        scaling: castFlag.scaling
      });
    } catch (err) {
      console.error("cast-spell | auto-applying spell effects failed:", err);
    }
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
  // `crits` is how many of those hits were critical: their dice are included
  // twice and their modifiers once. A single non-critical hit still uses
  // activity.rollDamage, so Magic Missile's one-dart card is unchanged.
  async function rollLinkedDamageShare(sp, damageActivity, message, descriptor, count, crits = 0, rollMode = "", divisor = 1) {
    const targets = descriptor ? [descriptor] : [];
    let rolls;
    if (count === 1 && !crits && divisor === 1) {
      const messageConfig = { data: { system: { targets, origin: message.id } } };
      if (rollMode) messageConfig.rollMode = rollMode;
      rolls = await damageActivity.rollDamage({}, { configure: false }, messageConfig);
    } else {
      rolls = await rollMultipliedDamage(sp, damageActivity, message, targets, count, crits, rollMode, divisor);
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
  // restricted target list. `crits` of those hits are critical: dice scale by
  // count + crits, flats by count, and isCritical stays false so DamageRoll
  // does not double the dice again. Older data models without the 5.x/6.x
  // damage config API fall back to rolling the base formula repeatedly
  // (critical rolls pass isCritical when the system supports it). `divisor` is
  // the whole-volley divisor from projectileDamageInfo: each part is divided
  // first ("3d4 + 3" / 3 -> "1d4 + 1") so only a single projectile's formula
  // is multiplied by `count`.
  async function rollMultipliedDamage(sp, damageActivity, message, targets, count, crits = 0, rollMode = "", divisor = 1) {
    const DamageRoll = CONFIG.Dice?.DamageRoll;
    const extra = Math.max(0, Math.min(count, Math.floor(Number(crits)) || 0));
    const shareMessage = (config) => {
      const messageConfig = {
        data: { system: { targets, origin: message.id } }
      };
      if (rollMode) messageConfig.rollMode = rollMode;
      return damageActivity.rollDamage(config, { configure: false }, messageConfig);
    };
    const rollBaseRepeatedly = async () => {
      const out = [];
      const rollOnce = async (config) => {
        const rolls = await shareMessage(config);
        const list = Array.isArray(rolls) ? rolls : rolls ? [rolls] : [];
        out.push(...list);
      };
      for (let i = 0; i < count - extra; i++) await rollOnce({});
      for (let i = 0; i < extra; i++) await rollOnce({ isCritical: true });
      return out;
    };
    if (typeof damageActivity.getDamageConfig !== "function" || typeof DamageRoll?.build !== "function") {
      return rollBaseRepeatedly();
    }
    try {
      const rollConfig = damageActivity.getDamageConfig({});
      rollConfig.hookNames = [...(rollConfig.hookNames ?? []), "damage"];
      rollConfig.subject = damageActivity;
      // Crits are already baked into the formula. Leaving isCritical unset
      // when there are none keeps the Magic Missile path identical; setting it
      // false when there are some stops DamageRoll from doubling again, even
      // if a critical hotkey is held (??= will not overwrite false).
      if (extra) rollConfig.isCritical = false;
      for (const rollCfg of rollConfig.rolls ?? []) {
        rollCfg.parts = (rollCfg.parts ?? []).map((part) => {
          const base = divisor > 1 ? (divideDamageFormula(part, divisor) ?? part) : part;
          return multiplyDamagePartForHits(base, count, extra);
        });
        if (extra) {
          rollCfg.options ??= {};
          rollCfg.options.isCritical = false;
          if (rollCfg.data?.roll) rollCfg.data.roll.isCritical = false;
        }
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
        ...(rollMode ? { rollMode } : {}),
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
  // damage card, linked to the usage card as origin. `allocation` is the
  // index-aligned choice from the Cast dialog (same order as game.user.targets,
  // which is the order dnd5e records on the usage card). A missing or invalid
  // allocation (wrong length or sum) falls back to an even split; a zero share
  // gets no card.
  async function rollSplitDamage(sp, activity, message, scaling, multi, allocation) {
    let damageActivity = null;
    try { damageActivity = message.getAssociatedActivity?.({ scaled: true }) ?? null; } catch { /* ignore */ }
    if (!damageActivity) damageActivity = scaledActivityFor(sp, activity, scaling);
    if (!damageLabels(damageActivity).length || typeof damageActivity.rollDamage !== "function") return null;
    const { divisor } = projectileDamageInfo(sp, activity, multi, []);
    const shares = splitAcrossTargets(multi.count, message.system?.targets ?? [], allocation);
    const results = [];
    for (const { target, count } of shares) {
      if (count <= 0) continue;
      try {
        const rolled = await rollLinkedDamageShare(sp, damageActivity, message, target, count, 0, "", divisor);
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
    const result = { saved: [], failed: [], skipped: 0, damage: null, outcomes: [] };
    const ability = save?.abilities?.length === 1 ? save.abilities[0] : null;
    const dc = save?.dc ?? null;

    if (opts.rollSaves && ability && dc != null && targets.length) {
      for (const { tokenDoc, actor } of targets) {
        if (typeof actor.rollSavingThrow !== "function") {
          result.skipped += 1;
          result.outcomes.push({ actor, passed: null });
          continue;
        }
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
          if (!roll) {
            result.skipped += 1;
            result.outcomes.push({ actor, passed: null });
            continue;
          }
          const passed = roll.isSuccess === true
            || (roll.isSuccess === undefined && Number(roll.total) >= Number(dc));
          const name = tokenDoc?.name ?? actor.name;
          if (passed) result.saved.push(name);
          else result.failed.push(name);
          result.outcomes.push({ actor, passed });
        } catch (err) {
          console.error("cast-spell | saving throw failed for " + (actor?.name ?? "target") + ":", err);
          result.skipped += 1;
          result.outcomes.push({ actor, passed: null });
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
    const casterToken = casterTokenDocument();
    const createData = {};
    const mark = { origin: null, attach: null };
    if (casterToken?.uuid) {
      mark.origin = casterToken.uuid;
      createData.flags = { dnd5e: { origin: casterToken.uuid } };
      if (casterToken.id && areaOriginatesFromToken(sp, activity)) {
        mark.attach = casterToken.id;
        createData.attachment = { token: casterToken.id };
      }
    }
    const stopPreview = startAreaPreview(activity);
    try {
      const regions = await api.fromActivity(
        scaled,
        (mark.origin || mark.attach) ? { createData } : undefined
      );
      if (!regions || !regions.length) return { status: "cancelled" };
      if (mark.origin || mark.attach) await markRegionsFromCasterToken(regions, mark);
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

  // The token the spell is cast from: the Combat master window's token while
  // its hint is fresh, otherwise the caster's controlled token, an unlinked
  // actor's synthetic token, or the actor's active token on this scene.
  function casterTokenDocument() {
    if (!actor) return null;
    const hint = game.__combatMasterActor;
    if (hint && (Date.now() - (hint.at ?? 0) < 5000)) {
      let doc = null;
      if (hint.tokenUuid) {
        try { doc = fromUuidSync(hint.tokenUuid); } catch { doc = null; }
      }
      if (!doc && hint.tokenId) {
        const obj = canvas?.tokens?.get?.(hint.tokenId) ?? null;
        doc = obj?.document ?? obj;
      }
      if (doc?.documentName === "Token" && (!doc.actor || doc.actor === actor)) return doc;
    }
    const controlled = canvas?.tokens?.controlled ?? [];
    const own = controlled.find((t) => (t.actor === actor) || (t.document?.actor === actor));
    if (own?.document?.documentName === "Token") return own.document;
    if (actor.token?.documentName === "Token") return actor.token;
    try {
      for (const token of actor.getActiveTokens?.() ?? []) {
        const doc = token?.document ?? token;
        if (doc?.documentName === "Token") return doc;
      }
    } catch { /* ignore */ }
    return null;
  }

  // True when the area starts at the caster's own token rather than at a point
  // chosen within range: Self-range templates (Burning Hands, Thunderwave,
  // Lightning Bolt, Detect Magic, ...) and emanation/radius templates.
  function areaOriginatesFromToken(sp, activity) {
    const template = activity?.target?.template ?? {};
    const kind = String(template.type ?? "").toLowerCase();
    if (kind === "emanation" || kind === "radius") return true;
    let mapped = "";
    try { mapped = String(CONFIG.DND5E?.areaTargetTypes?.[template.type]?.template ?? "").toLowerCase(); }
    catch { mapped = ""; }
    if (mapped === "emanation") return true;
    const actRange = activity?.range;
    const range = actRange?.override === true ? actRange : (sp?.system?.range ?? actRange);
    return String(range?.units ?? "").toLowerCase() === "self";
  }

  // Ensure the Region carries the casting token UUID in flags.dnd5e.origin
  // (dnd5e's own origin flag) and, for areas that originate from the token,
  // is attached to that token. Only writes when a value is missing or differs.
  async function markRegionsFromCasterToken(regions, { origin = null, attach = null } = {}) {
    if (!Array.isArray(regions) || !regions.length) return;
    for (const region of regions) {
      if (!region?.id || typeof region.update !== "function") continue;
      const changes = {};
      if (origin) {
        let current = null;
        try { current = region.getFlag?.("dnd5e", "origin") ?? region.flags?.dnd5e?.origin ?? null; }
        catch { current = null; }
        if (current !== origin) changes["flags.dnd5e.origin"] = origin;
      }
      if (attach) {
        let attached = null;
        try {
          attached = region.attachment?.token?.id ?? region.attachment?.token
            ?? region._source?.attachment?.token ?? null;
        } catch { attached = null; }
        if (attached !== attach) changes["attachment.token"] = attach;
      }
      if (!Object.keys(changes).length) continue;
      try {
        await region.update(changes);
      } catch (err) {
        console.warn("cast-spell | could not mark the spell area's token origin:", err);
      }
    }
  }

  // Whether the chosen activity's area is instantaneous (Fireball, Burning
  // Hands, ...) rather than an area that lasts for a duration (Moonbeam, Web,
  // Entangle, ...). An activity can override the spell's own duration.
  function areaIsInstantaneous(sp, activity) {
    const actDur = activity?.duration;
    const dur = actDur?.override === true ? actDur : (sp?.system?.duration ?? actDur);
    const units = String(dur?.units ?? "").toLowerCase();
    return units === "inst" || units === "instantaneous";
  }

  // CFG.removeAreaAfterCast: "instant" (default) removes the placed template
  // once an instantaneous area spell resolves; "always" removes every placed
  // template; "never" leaves them on the map.
  function shouldRemoveCastArea(sp, activity) {
    const mode = CFG.removeAreaAfterCast ?? "instant";
    if (mode === false || mode === "never") return false;
    if (mode === true || mode === "always") return true;
    return areaIsInstantaneous(sp, activity);
  }

  // Delete the Region documents created for a cast area (TemplatePlacement
  // can create more than one for a multi-shape template). Missing or already
  // deleted Regions are skipped; a permission problem only logs a warning.
  async function removePlacedRegions(regions) {
    if (!Array.isArray(regions) || !regions.length) return;
    const byScene = new Map();
    for (const region of regions) {
      const scene = region?.parent ?? canvas?.scene;
      const id = region?.id;
      if (!scene || !id) continue;
      if (!byScene.has(scene)) byScene.set(scene, []);
      byScene.get(scene).push(id);
    }
    for (const [scene, ids] of byScene) {
      let live = ids;
      try {
        if (typeof scene.regions?.get === "function") live = ids.filter((id) => scene.regions.get(id));
      } catch { /* fall back to the ids we were given */ }
      if (!live.length) continue;
      try {
        await scene.deleteEmbeddedDocuments("Region", live);
      } catch (err) {
        console.warn("cast-spell | could not remove the spell area:", err);
      }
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

  /* ------------------------ multi-projectile attacks ---------------------- */

  // Drop the usage card's Attack and Damage buttons so a multi-projectile
  // cast cannot also fire one system attack or an un-multiplied damage roll.
  // Consume, refund and place-template buttons stay.
  function withoutRollButtons(buttons) {
    return buttons.filter((button) => {
      const action = typeof button?.action === "string" ? button.action : "";
      return action !== "rollAttack" && action !== "rollDamage";
    });
  }

  function stripConfiguredButtons(messageConfig) {
    const data = messageConfig?.data;
    if (!data) return;
    if (Array.isArray(data.system?.buttons)) {
      data.system.buttons = withoutRollButtons(data.system.buttons);
      return;
    }
    if (Array.isArray(data["system.buttons"])) {
      data["system.buttons"] = withoutRollButtons(data["system.buttons"]);
    }
  }

  async function stripUsageAttackButtons(message) {
    const raw = message?.system?.buttons;
    if (!raw) return;
    let buttons;
    try { buttons = Array.isArray(raw) ? raw.slice() : Array.from(raw); }
    catch { return; }
    if (!buttons.some((b) => b?.action === "rollAttack" || b?.action === "rollDamage")) return;
    const next = withoutRollButtons(buttons).map((button) => {
      if (typeof button?.toObject === "function") {
        try { return button.toObject(); } catch { /* keep the instance */ }
      }
      return button;
    });
    try {
      await message.update({ "system.buttons": next });
    } catch (err) {
      console.warn("cast-spell | could not remove the attack buttons:", err);
    }
  }

  // Kept d20 plus every rolled d20, so advantage / disadvantage can show the
  // dropped die. Mirrors the weapon macro's d20Result.
  function spellD20Result(roll) {
    const die = roll?.dice?.[0];
    const dice = (die?.results ?? []).map((r) => ({
      result: Number(r.result) || 0,
      kept: r.active !== false && r.discarded !== true
    }));
    const kept = dice.find((d) => d.kept) ?? dice[0] ?? null;
    return { d20: kept ? kept.result : Number(die?.total) || 0, dice };
  }

  // One projectile against one target (or no target). A natural 20 always
  // crits; a natural 1 always misses. No AC is unresolved: it still counts as
  // a hit for damage, but the card says "No AC" instead of "Hit".
  function spellAttackResult(activity, target, roll) {
    const { d20, dice } = spellD20Result(roll);
    const total = Number(roll?.total);
    const safeTotal = Number.isFinite(total) ? total : 0;
    const threshold = Number(activity?.criticalThreshold);
    const critAt = Number.isFinite(threshold) && threshold > 0 ? threshold : 20;
    const fumble = d20 === 1;
    const crit = !fumble && (d20 === 20 || d20 >= critAt);
    // null AC (total cover, or not recorded) is not 0 — Number(null) is 0.
    const rawAc = target?.ac;
    const hasAC = target != null && rawAc != null && rawAc !== "" && Number.isFinite(Number(rawAc));
    const ac = hasAC ? Number(rawAc) : NaN;
    const hit = crit || (!fumble && (!hasAC || safeTotal >= ac));
    const mode = roll?.hasAdvantage ? "adv" : roll?.hasDisadvantage ? "dis" : "";
    let verdict = "No AC";
    let state = "";
    if (crit) { verdict = "Crit"; state = "crit"; }
    else if (fumble || (hasAC && !hit)) { verdict = "Miss"; state = "miss"; }
    else if (hasAC && hit) { verdict = "Hit"; state = "hit"; }
    return {
      roll, d20, dice, total: safeTotal, bonus: safeTotal - d20, hasAC,
      ac: hasAC ? ac : null, crit, fumble, hit, mode, verdict, state, target: target ?? null
    };
  }

  function attackSummaryText(results) {
    const crits = results.filter((r) => r.crit).length;
    const hits = results.filter((r) => r.hit && r.hasAC && !r.crit).length;
    const unresolved = results.filter((r) => r.hit && !r.hasAC && !r.crit).length;
    const misses = results.filter((r) => !r.hit).length;
    if (!crits && !hits && !unresolved) return "All miss";
    const parts = [];
    if (crits) parts.push(crits + " crit" + (crits === 1 ? "" : "s"));
    if (hits) parts.push(hits + " hit" + (hits === 1 ? "" : "s"));
    if (unresolved) parts.push(unresolved === 1 ? "No AC" : unresolved + " No AC");
    if (misses) parts.push(misses + " miss" + (misses === 1 ? "" : "es"));
    return parts.join(" · ");
  }

  // The system's Attack Roll dialog, once. create:false keeps it from posting
  // its own card; the chosen visibility is on the message config the dialog
  // mutates. null means the player cancelled.
  async function prepareSpellAttackRoll(activity) {
    let messageConfig = null;
    const hookId = Hooks.on("dnd5e.preRollAttack", (config, dialog, message) => {
      messageConfig = message;
    });
    let rolls;
    try {
      rolls = await activity.rollAttack({}, {}, { create: false });
    } finally {
      try { Hooks.off("dnd5e.preRollAttack", hookId); } catch { /* ignore */ }
    }
    if (!rolls?.length) return null;
    return { template: rolls[0], chatMode: messageConfig?.rollMode || "" };
  }

  // The dialog already evaluated the first roll. Later projectiles re-roll a
  // clone with the same formula, advantage mode and situational bonus.
  async function rollProjectile(template, index) {
    if (index === 0) return template;
    let roll = null;
    try { roll = typeof template.clone === "function" ? template.clone() : null; }
    catch { roll = null; }
    if (!roll) {
      const RollClass = template.constructor || Roll;
      const copy = foundry.utils?.deepClone
        ? (v) => foundry.utils.deepClone(v ?? {})
        : (v) => v ?? {};
      roll = new RollClass(template.formula, copy(template.data), copy(template.options));
    }
    await roll.evaluate();
    return roll;
  }

  function spellChatData(base, mode = "") {
    if (typeof ChatMessage.applyMode === "function") {
      return mode ? ChatMessage.applyMode(base, mode) : ChatMessage.applyMode(base);
    }
    if (typeof ChatMessage.applyRollMode !== "function") return base;
    const legacy = {
      public: "publicroll", publicroll: "publicroll",
      gm: "gmroll", gmroll: "gmroll",
      blind: "blindroll", blindroll: "blindroll",
      self: "selfroll", selfroll: "selfroll"
    };
    let chosen = mode;
    if (!chosen) {
      try { chosen = game.settings.get("core", "rollMode") || "publicroll"; }
      catch { chosen = "publicroll"; }
    }
    return ChatMessage.applyRollMode(base, legacy[chosen] ?? "publicroll");
  }

  function signedBonus(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "+0";
    const rounded = Math.round(v * 100) / 100;
    return (rounded >= 0 ? "+" : "-") + Math.abs(rounded);
  }

  // One combined attack card. AC is included only when the caster is a GM:
  // the HTML is what every viewer of the message sees, so a player card must
  // not reveal it.
  function spellAttackCardHtml(sp, multi, results) {
    const colors = { hit: "#1a7f37", miss: "#b42318", crit: "#94660d", accent: "#7a5c2e" };
    const accentOf = (state) => colors[state] || colors.accent;
    const summary = attackSummaryText(results);
    const summaryState = results.some((r) => r.crit) ? "crit"
      : results.some((r) => r.hit && r.hasAC) ? "hit"
        : results.every((r) => !r.hit) ? "miss"
          : "";
    const accent = summaryState ? accentOf(summaryState) : colors.accent;
    const showAC = game.user?.isGM === true;
    const mode = results.find((r) => r.mode)?.mode || "";
    const modeNote = mode === "adv" ? " · Advantage" : mode === "dis" ? " · Disadvantage" : "";
    const countLabel = multi.count + " " + (multi.count === 1 ? multi.noun : multi.plural);
    const chip = "white-space:nowrap;padding:0 5px;border-radius:3px;background:rgba(127,127,127,.16)";

    const dieChip = (result) => {
      const dice = Array.isArray(result.dice) ? result.dice : [];
      if ((result.mode === "adv" || result.mode === "dis") && dice.length > 1) {
        const kept = dice.filter((d) => d.kept).map((d) => d.result).join(", ");
        const dropped = dice.filter((d) => !d.kept).map((d) => d.result).join(", ");
        const label = result.mode === "adv" ? "Adv" : "Dis";
        const tip = (result.mode === "adv" ? "Advantage" : "Disadvantage")
          + ": kept " + kept + ", dropped " + dropped;
        const values = dice.map((d) => {
          const style = d.kept ? "font-weight:700" : "opacity:.5;text-decoration:line-through";
          return `<span style="${style}">${d.result}</span>`;
        }).join(" / ");
        return `<span style="${chip}" title="${esc(tip)}" aria-label="${esc(tip)}">${label} d20 ${values}</span>`;
      }
      return `<span style="${chip}">d20 ${result.d20}</span>`;
    };

    const rows = results.map((result) => {
      const name = esc(result.target?.name || "No target");
      const rowAccent = result.state ? accentOf(result.state) : "rgba(127,127,127,.7)";
      const filled = !!result.state;
      const ac = showAC && result.hasAC
        ? `<span style="white-space:nowrap">vs AC ${result.ac}</span>`
        : "";
      return `<div style="display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:4px;background:rgba(127,127,127,.1);border-left:3px solid ${rowAccent}">`
        + `<span style="flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px">`
        + `<span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${name}">${name}</span>`
        + `<span style="display:flex;flex-wrap:wrap;align-items:baseline;gap:5px;font-size:.8em;opacity:.85">`
        + dieChip(result)
        + `<span style="white-space:nowrap" title="${esc(result.roll?.formula || "")}">${signedBonus(result.bonus)}</span>`
        + ac
        + `</span></span>`
        + `<span style="font-size:1.15em;font-weight:700;line-height:1;color:${rowAccent}">${result.total}</span>`
        + `<span style="flex:0 0 auto;padding:1px 7px;border-radius:999px;font-size:.72em;font-weight:700;letter-spacing:.04em;text-transform:uppercase;background:${filled ? rowAccent : "rgba(127,127,127,.16)"};color:${filled ? "#fff" : "inherit"}">${esc(result.verdict)}</span>`
        + `</div>`;
    }).join("");

    const summaryFilled = summaryState !== "";
    const anyConditionTarget = results.some((r) => r.hit && r.target && (r.target.token || r.target.actor));
    const conditionButton = anyConditionTarget
      ? `<button type="button" class="fm-cond-btn" style="display:flex;align-items:center;justify-content:center;gap:6px;width:100%;height:auto;min-height:0;margin-top:8px;padding:5px 8px;font:inherit;font-weight:600;line-height:1.2;color:inherit;cursor:pointer;border:1px solid rgba(122,92,46,.55);border-radius:4px;background:rgba(243,230,200,.55)"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>Apply Condition</button>`
      : "";
    return `<div style="position:relative;padding:8px 10px 9px;border:1px solid rgba(127,127,127,.35);border-left:4px solid ${accent};border-radius:6px;background:rgba(127,127,127,.12);line-height:1.35;color:inherit">`
      + `<div style="display:flex;align-items:center;gap:8px">`
      + `<img src="${esc(sp.img || "icons/svg/daze.svg")}" alt="" style="width:28px;height:28px;flex:0 0 28px;object-fit:cover;margin:0;border:1px solid rgba(127,127,127,.4);border-radius:4px">`
      + `<div style="flex:1 1 auto;min-width:0;display:flex;flex-direction:column">`
      + `<strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(sp.name)}">${esc(sp.name)}</strong>`
      + `<span style="font-size:.82em;opacity:.72">${esc(countLabel)}${modeNote}</span>`
      + `</div>`
      + `<span style="flex:0 0 auto;padding:1px 8px;border-radius:999px;font-size:.72em;font-weight:700;letter-spacing:.04em;text-transform:uppercase;background:${summaryFilled ? accent : "rgba(127,127,127,.16)"};color:${summaryFilled ? "#fff" : accent}">${esc(summary)}</span>`
      + `</div>`
      + `<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">${rows}</div>`
      + conditionButton
      + `</div>`;
  }

  function multiAttackNotice(sp, scaling, multi, results, shares, damageFailed) {
    const spellLevel = Number(sp.system?.level) || 0;
    const castLevel = spellLevel + Math.max(0, Number(scaling) || 0);
    const levelNote = castLevel > 0 ? " (" + ordinal(castLevel) + " level)" : "";
    const hits = results.filter((r) => r.hit).length;
    const crits = results.filter((r) => r.crit).length;
    const misses = results.length - hits;
    const head = multi.count + " " + (multi.count === 1 ? multi.noun : multi.plural);
    let outcome = hits
      ? hits + " hit" + (hits === 1 ? "" : "s") + (crits ? " (" + crits + " crit" + (crits === 1 ? "" : "s") + ")" : "")
      : "no hits";
    if (misses) outcome += ", " + misses + " miss" + (misses === 1 ? "" : "es");
    let damage = "no damage";
    if (shares.length) {
      damage = shares.map((share) => {
        const who = share.name ? esc(share.name) + " " : "";
        return who + share.total + " (" + esc(share.formula) + ")";
      }).join(" · ");
    } else if (hits && damageFailed) {
      damage = "damage could not be rolled";
    }
    ui.notifications.info(esc(sp.name) + levelNote + ": " + head + " — " + outcome + " — " + damage);
  }

  // Scorching Ray / Eldritch Blast: one configured attack dialog, then one
  // independent d20 per projectile, one summary card, and a native damage
  // card per target that was hit. Cancelling the dialog posts nothing else.
  async function resolveMultiAttackSpell(sp, activity, message, scaling, multi, allocation) {
    let attackActivity = null;
    try { attackActivity = message.getAssociatedActivity?.({ scaled: true }) ?? null; }
    catch { attackActivity = null; }
    if (!attackActivity) attackActivity = scaledActivityFor(sp, activity, scaling);
    if (!attackActivity || typeof attackActivity.rollAttack !== "function") {
      console.error("cast-spell | no scaled attack activity for " + sp.name);
      ui.notifications.error("Could not roll " + esc(sp.name) + " - see the console.");
      return { error: true };
    }

    let descriptors = [];
    try {
      const raw = message.system?.targets;
      if (Array.isArray(raw)) descriptors = raw;
      else if (raw && typeof raw !== "string") descriptors = Array.from(raw);
    } catch { descriptors = []; }
    const rays = [];
    for (const share of splitAcrossTargets(multi.count, descriptors, allocation)) {
      for (let i = 0; i < share.count; i++) rays.push(share.target ?? null);
    }
    if (!rays.length) {
      console.error("cast-spell | " + sp.name + " had no projectiles to roll");
      ui.notifications.error("Could not roll " + esc(sp.name) + " - see the console.");
      return { error: true };
    }

    let prepared;
    try {
      prepared = await prepareSpellAttackRoll(attackActivity);
    } catch (err) {
      console.error("cast-spell | attack dialog failed for " + sp.name + ":", err);
      ui.notifications.error("Could not roll " + esc(sp.name) + " - see the console.");
      return { error: true };
    }
    if (!prepared) return { cancelled: true };

    const results = [];
    try {
      for (let i = 0; i < rays.length; i++) {
        const roll = await rollProjectile(prepared.template, i);
        results.push(spellAttackResult(attackActivity, rays[i], roll));
      }
    } catch (err) {
      console.error("cast-spell | attack roll failed for " + sp.name + ":", err);
      ui.notifications.error("Could not roll " + esc(sp.name) + " - see the console.");
      return { error: true };
    }

    try {
      const speaker = ChatMessage.getSpeaker({ actor: sp.actor });
      const conditionTargets = [];
      {
        const seenTargets = new Set();
        for (const r of results) {
          if (!r.hit || !r.target) continue;
          const key = r.target.token || r.target.actor;
          if (!key || seenTargets.has(key)) continue;
          seenTargets.add(key);
          conditionTargets.push({ uuid: key, name: r.target.name || "Target" });
        }
      }
      await ChatMessage.create(spellChatData({
        speaker,
        content: spellAttackCardHtml(sp, multi, results),
        rolls: results.map((r) => r.roll).filter(Boolean),
        flags: {
          [FM_ID]: {
            conditionTargets,
            conditionSource: sp.name,
            casterDC: fmSpellDC(sp.actor),
            casterName: sp.actor?.name ?? ""
          }
        }
      }, prepared.chatMode));
    } catch (err) {
      console.error("cast-spell | could not post the attack card for " + sp.name + ":", err);
      ui.notifications.error("Could not post the attack card for " + esc(sp.name) + " - see the console.");
    }

    const groups = [];
    if (!rays.length || rays.every((target) => !target)) {
      const landed = results.filter((r) => r.hit);
      if (landed.length) {
        groups.push({
          target: null,
          hits: landed.length,
          crits: landed.filter((r) => r.crit).length
        });
      }
    } else {
      const byKey = new Map();
      rays.forEach((target, index) => {
        if (!target) return;
        const key = target.token || target.actor || ("i" + index);
        let group = byKey.get(key);
        if (!group) {
          group = { target, hits: 0, crits: 0 };
          byKey.set(key, group);
          groups.push(group);
        }
        if (!results[index]?.hit) return;
        group.hits += 1;
        if (results[index].crit) group.crits += 1;
      });
    }

    const shares = [];
    let damageFailed = false;
    for (const group of groups) {
      if (group.hits <= 0) continue;
      try {
        const rolled = await rollLinkedDamageShare(
          sp, attackActivity, message, group.target, group.hits, group.crits, prepared.chatMode
        );
        if (!rolled) { damageFailed = true; continue; }
        shares.push({
          name: group.target?.name ?? null,
          hits: group.hits,
          crits: group.crits,
          ...rolled
        });
      } catch (err) {
        damageFailed = true;
        console.error("cast-spell | damage roll failed for " + (group.target?.name ?? sp.name) + ":", err);
      }
    }
    if (damageFailed) {
      ui.notifications.error("Could not roll damage for " + esc(sp.name) + " - see the console.");
    }
    // Applied effects of the spell go to every target with at least one hit.
    try {
      const hitTargets = [];
      for (const group of groups) {
        if (!group || group.hits <= 0 || !group.target) continue;
        const actor = await fmActorFromUuid(group.target.token || group.target.actor || "");
        if (actor) hitTargets.push({ actor, outcome: "hit" });
      }
      if (hitTargets.length) {
        await fmApplyActivityEffects(attackActivity, {
          targets: hitTargets,
          caster: sp.actor,
          sourceName: sp.name,
          messageId: message.id,
          castLevel: (Number(sp.system?.level) || 0) + Math.max(0, Number(scaling) || 0),
          scaling
        });
      }
    } catch (err) {
      console.error("cast-spell | could not apply " + sp.name + " effects:", err);
    }
    try {
      multiAttackNotice(sp, scaling, multi, results, shares, damageFailed);
    } catch (err) {
      console.error("cast-spell | could not notify for " + sp.name + ":", err);
    }
    const hits = results.filter((r) => r.hit).length;
    return {
      cancelled: false,
      count: multi.count,
      noun: multi.noun,
      plural: multi.plural,
      hits,
      crits: results.filter((r) => r.crit).length,
      misses: results.length - hits,
      shares
    };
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
    // Attack spells that fire several projectiles, and only when this dnd5e
    // can configure an attack roll and link damage back to the usage card.
    // Otherwise the system's single attack dialog is left alone.
    const multiAttack = !!(multi?.kind === "attack" && multiAttackSupported(scaled));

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
    const placedRegions = areaPlaced ? placed.regions : [];
    const caughtDescriptors = areaPlaced ? targetDescriptors(placed.tokens) : null;
    const removeArea = placedRegions.length > 0 && shouldRemoveCastArea(sp, activity);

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
    // without that extra confirmation. Single attack spells keep the system's
    // attack dialog; multi-projectile attacks roll each projectile here.
    const autoFollowUp = activity.type === "damage" || activity.type === "heal";
    if (autoFollowUp || multiAttack) usage.subsequentActions = false;

    if (!direct) {
      // Utility, summon, check, etc.: the system's own usage dialog covers any
      // extra configuration; our chosen slot and scaling are already in usage.
      if (typeof activity.use !== "function") return legacyCast(sp);
      // The system places utility area templates itself, so catch those Region
      // documents here and clean up an instantaneous area after the use.
      const systemRegions = [];
      let templateHook = null;
      let templateHooked = false;
      if (typeof Hooks?.on === "function") {
        templateHook = Hooks.on("dnd5e.postCreateMeasuredTemplate", (usedActivity, regions) => {
          try {
            if (usedActivity && usedActivity !== activity && usedActivity.id !== activity.id) return;
            if (Array.isArray(regions)) systemRegions.push(...regions);
          } catch { /* ignore */ }
        });
        templateHooked = true;
      }
      let utilityResults = null;
      try {
        utilityResults = await activity.use(usage, {}, {});
      } catch (err) {
        console.error(err);
        ui.notifications.error("Could not cast " + sp.name + " - see the console.");
      } finally {
        if (templateHooked) {
          try { Hooks.off("dnd5e.postCreateMeasuredTemplate", templateHook); } catch { /* ignore */ }
        }
        if (systemRegions.length) {
          const token = casterTokenDocument();
          if (token?.uuid) {
            await markRegionsFromCasterToken(systemRegions, {
              origin: token.uuid,
              attach: (token.id && areaOriginatesFromToken(sp, activity)) ? token.id : null
            });
          }
          if (shouldRemoveCastArea(sp, activity)) {
            await removePlacedRegions(systemRegions);
          }
        }
      }
      // Utility / feature-style spells apply their configured effects to the
      // targeted creatures (or the caster for a self-range spell).
      if (utilityResults?.message) {
        try {
          await fmAutoApplyFromMessage(utilityResults.message, {
            caster: sp.actor, sourceName: sp.name, castLevel, scaling
          });
        } catch (err) {
          console.error("cast-spell | could not apply " + sp.name + " effects:", err);
        }
      }
      return;
    }

    let results;
    let stripHook = null;
    let stripHooked = false;
    try {
      try {
        // configure:false skips the system usage dialog: the cast level was
        // chosen in our dialog, and the complete usage config is passed above.
        // The usage card records the creatures caught in the area as targets.
        // Multi-attack casts strip Attack / Damage from that card as it is built
        // so the player cannot also roll one system attack.
        if (typeof Hooks?.on === "function") {
          stripHook = Hooks.on("dnd5e.preCreateUsageMessage", (used, messageConfig) => {
            if (used && activity && used !== activity && used.id && used.id !== activity.id) return;
            // Mark the usage card as made by this macro, so the attack-roll
            // handler knows to apply the spell's effects on a hit.
            try {
              foundry.utils.setProperty(messageConfig, "data.flags." + FM_ID + ".spellCast", {
                casterUuid: sp.actor?.uuid ?? null,
                source: sp.name,
                castLevel,
                scaling,
                autoEffects: true
              });
            } catch (err) { console.debug("cast-spell | could not flag the usage card:", err); }
            if (!multiAttack) return;
            try { stripConfiguredButtons(messageConfig); }
            catch (err) { console.debug("cast-spell | could not strip the usage card buttons:", err); }
          });
          stripHooked = true;
        }
        const messageConfig = caughtDescriptors
          ? { data: { system: { targets: caughtDescriptors } } }
          : {};
        results = await activity.use(usage, { configure: false }, messageConfig);
      } catch (err) {
        console.error(err);
        ui.notifications.error("Could not cast " + sp.name + " - see the console.");
        return;
      } finally {
        if (stripHooked) {
          try { Hooks.off("dnd5e.preCreateUsageMessage", stripHook); } catch { /* ignore */ }
        }
      }

      const message = results?.message;
      if (!message || !message.id) return;
      if (caughtDescriptors) await syncUsageTargets(message, caughtDescriptors);

      if (multiAttack) {
        try {
          await stripUsageAttackButtons(message);
          await resolveMultiAttackSpell(sp, activity, message, scaling, multi, choice?.allocation);
        } catch (err) {
          console.error("cast-spell | multi-attack failed for " + sp.name + ":", err);
          ui.notifications.error("Could not roll " + sp.name + " - see the console.");
        }
      } else if (activity.type === "save") {
        const saveResult = await resolveSaveSpell(sp, activity, message, {
          scaling,
          castLevel,
          area: areaPlaced,
          rollSaves: choice?.rollSaves === true,
          rollDamage: choice?.rollDamage === true
        });
        // Applied effects of the spell: failed saves get every effect, saved
        // targets only the effects marked "always apply" (onSave). Targets
        // whose save was not rolled are left alone (the usage card's effects
        // tray can still apply it by hand).
        try {
          const saveTargets = (saveResult?.outcomes ?? [])
            .filter((o) => o.passed !== null)
            .map((o) => ({ actor: o.actor, outcome: o.passed ? "passed" : "failed" }));
          if (saveTargets.length) {
            await fmApplyActivityEffects(scaledActivityFor(sp, activity, scaling), {
              targets: saveTargets,
              caster: sp.actor,
              sourceName: sp.name,
              messageId: message.id,
              castLevel,
              scaling
            });
          }
        } catch (err) {
          console.error("cast-spell | could not apply " + sp.name + " effects:", err);
        }
      } else if (autoFollowUp) {
        try {
          const levelNote = useSlot && castLevel !== spellLevel ? " (" + ordinal(castLevel) + " level)" : "";
          if (multi?.kind === "damage") {
            // Multi-hit damage spell (Magic Missile): one damage card per target
            // with that target's share of the darts.
            const split = await rollSplitDamage(sp, activity, message, scaling, multi, choice?.allocation);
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
        // Damage / healing activities that also apply a condition (for example
        // a spell that poisons on damage): apply the activity's effects to the
        // recorded targets (or to the caster for a self spell).
        try {
          await fmAutoApplyFromMessage(message, { caster: sp.actor, sourceName: sp.name, castLevel, scaling });
        } catch (err) {
          console.error("cast-spell | could not apply " + sp.name + " effects:", err);
        }
      }
    } finally {
      // The area template has served its purpose once the cast is resolved
      // (saves and damage rolled, card posted). Remove it from the map now.
      if (removeArea) {
        try { await removePlacedRegions(placedRegions); }
        catch (err) { console.warn("cast-spell | could not remove the spell area:", err); }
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
