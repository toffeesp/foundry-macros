/* ============================================================================
   FOUNDRY VTT MACRO — Weapon buttons -> attack roll -> damage button -> apply

   1. Select your token (or have a character assigned to your user), or open
      Combat master, which selects the token and names the actor for you.
   2. A dialog lists the actor's weapons with To Hit / Damage.
      Each row is a button: click a weapon (or focus it and press Enter) to attack.
      With a target, rows are marked by range: green = no disadvantage, amber =
      disadvantage (long range, or a hostile within 5 ft for ranged attacks),
      dimmed red = out of reach / range.
   3. On dnd5e 6.x, clicking a weapon opens the system's own Attack Roll dialog
      (the same modal attack spells use): Advantage / Normal / Disadvantage,
      Situational Bonus, Attack Mode and Roll Mode. The system rolls the d20 +
      to-hit (so dice bonuses such as Bless count), compares to the targeted
      token's AC, and this macro posts its chat card. Older systems fall back to
      a plain d20 + to-hit roll.
   4. On a hit (or crit) the card shows a "Roll Damage" button. Only an owner of
      the attacker can use it, and only once per attack.
   5. Clicking it rolls damage, posts it, and applies it to the target
      (temp HP / resistances handled by the system on dnd5e 3.x and newer).
   6. If the target is a creature the roller does not own — the usual case for
      an NPC — the card keeps the numbers (in its flags) and shows an "Apply"
      button. Only the active GM can use it: the macro marks the message
      wpn-macro.applied first, applies exactly the rolled damage, and rolls the
      mark back if that fails. Nothing is sent to the other clients before that
      click.

   Hit cards also carry an "Apply Condition" button: it opens a condition
   picker (condition, optional per-turn check/save and DC, defaulting to the
   attacker's spell save DC) for the hit targets. The resulting condition is
   stored with its note on the target effect (flags.world.conditionNote) and
   shown in Combat master's Conditions panel and turn reminders. Targets the
   clicker cannot edit are relayed to the GM as a
   whispered Apply card (applied automatically by the module's armed GM hook).

   Chat cards carry inline styles, so they look the same on every client,
   including clients that never ran this macro.

   Dice So Nice: rolls are animated explicitly with game.dice3d.showForRoll(),
   using the same whisper/blind data as the chat message, and the card is posted
   only after the dice land. When every roll was animated, the message is
   flagged dice-so-nice.skip (honoured by Dice So Nice 6.1.0+; older versions
   are handled by a hook on clients that ran this macro) so the module cannot
   animate the same roll twice. If a call fails, the flag is omitted so the
   module's own detection can take over.

   D&D 5e (dnd5e 2.x, 3.x, 4.x / 5.x activities), Foundry v11 - v14.
   Dice So Nice is optional.
   ========================================================================== */

if (game.system?.id !== "dnd5e") {
  ui.notifications.warn("Weapon Attack macro is tuned for D&D 5e; numbers may be wrong in other systems.");
}

const CFG = {
  onlyEquipped: false,         // true = list only equipped weapons
  requireTarget: false,        // true = refuse to roll unless a token is targeted
  multiTarget: true,           // true = attack every targeted token; false = only the first
  autoApplyDamage: true,       // false = post the damage roll but do not apply it
  diceSoNice: true,            // false = suppress the 3D dice animation
  closeOnAttack: true,         // false = keep the weapon picker open for repeat attacks
  showTargetAC: game.user.isGM // true = show the target's AC in the picker and on cards
};

/* ------------------------------ helpers ---------------------------------- */

const esc = (v) => {
  const s = String(v ?? "");
  const f = foundry.utils?.escapeHTML;
  return f
    ? f(s)
    : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
};

// Notification text is rendered as HTML (v13+ additionally cleans it), so
// anything user-named that goes into a notification is escaped first.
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






const errText = (err) => esc(err?.message ?? err);

const signed = (n) => `${n >= 0 ? "+" : "-"}${Math.abs(n)}`;

const titleCase = (s) =>
  String(s ?? "").replace(/\b\w/g, (c) => c.toUpperCase());

// Attack roll modes shown on cards: "" = normal, "adv" = advantage,
// "dis" = disadvantage. The mode comes from the system's Attack Roll dialog.
const rollModeLabel = (mode) => {
  const m = mode === "adv" || mode === "dis" ? mode : "";
  return m === "adv" ? "Advantage" : m === "dis" ? "Disadvantage" : "Normal";
};

const FOUNDRY_GEN = Number(game.release?.generation ?? 11) || 11;
const SYS_VERSION = String(game.system?.version ?? "0");
// true when the installed system is at least `v`
const sysAtLeast = (v) => !foundry.utils.isNewerVersion(v, SYS_VERSION);

// v11 needs {async: true} to avoid the sync-evaluation deprecation; v12+ warns
// if the option is passed at all.
const evaluateRoll = (roll) =>
  FOUNDRY_GEN < 12 ? roll.evaluate({ async: true }) : roll.evaluate();

function uuidSync(uuid) {
  if (!uuid) return null;
  try {
    return fromUuidSync(uuid) ?? null;
  } catch (err) {
    return null;
  }
}

// Unlinked tokens share their id with the world actor, so documents are always
// referenced by UUID: the token's for synthetic actors, the actor's otherwise.
const actorRef = (actor) => (actor?.isToken ? actor.token?.uuid : actor?.uuid) ?? "";

function resolveActor(uuid) {
  const doc = uuidSync(uuid);
  if (!doc) return null;
  if (doc.documentName === "Token") return doc.actor ?? null;
  if (doc.documentName === "Actor") return doc;
  return null;
}

function messageFor(el) {
  const id = el?.closest?.("[data-message-id]")?.dataset?.messageId;
  return id ? game.messages.get(id) ?? null : null;
}

const firstOf = (set) => {
  if (!set) return "";
  if (typeof set === "string") return set;
  for (const v of set) return v;
  return "";
};

function propertyList(item) {
  const p = item.system?.properties;
  if (!p) return [];
  if (typeof p[Symbol.iterator] === "function" && typeof p !== "string") return [...p];
  return Object.keys(p).filter((k) => p[k]);
}

const hasProperty = (item, key) => propertyList(item).includes(key);

// Physical properties (magical, silvered, adamantine) let damage bypass
// resistances on dnd5e 3.x+.
const physicalProperties = (item) =>
  propertyList(item).filter((p) => CONFIG.DND5E?.itemProperties?.[p]?.isPhysical);

// dnd5e 4.x+: weapons attack through an "attack" activity.
function attackActivity(item) {
  const acts = item.system?.activities;
  if (!acts) return null;
  try {
    const byType = acts.getByType?.("attack");
    if (byType?.length) return byType[0];
    const all = typeof acts.values === "function" ? [...acts.values()] : Object.values(acts);
    return all.find((a) => a?.type === "attack") ?? null;
  } catch (err) {
    return null;
  }
}

// Unarmed and natural weapons are always available even when the item is not
// equipped (dnd5e's own Unarmed Strike items ship with equipped: false).
function alwaysAvailableWeapon(item) {
  if (item?.type !== "weapon") return false;
  if (item.system?.type?.value === "natural") return true;
  try {
    const acts = item.system?.activities;
    const all = acts ? (typeof acts.values === "function" ? [...acts.values()] : Object.values(acts)) : [];
    return all.some((a) => a?.attack?.type?.classification === "unarmed");
  } catch (err) {
    return false;
  }
}

// Every character can make an Unarmed Strike (2024 rules, with proficiency).
// Characters with an Unarmed Strike item use it; everyone else gets this
// built-in stand-in: Strength to hit, 1 + Strength bludgeoning damage.
// Monks (Martial Arts) use the better of Strength / Dexterity and a Martial
// Arts die in place of the 1. The bonus-action Martial Arts strike (Flurry of
// Blows) is a second stand-in so it can be picked and spent from the bonus slot.
const UNARMED_ID = "unarmed-strike";
const MARTIAL_ARTS_ID = "unarmed-strike:flurry";

function hasMartialArts(actor) {
  return !!actor?.items?.some?.((i) =>
    (i.type === "feat" && /^martial arts$/i.test(i.name ?? ""))
    || (i.type === "class" && /^monk$/i.test(i.name ?? "")));
}

function martialArtsDie(actor) {
  const cls = actor?.items?.find?.((i) => i.type === "class" && /^monk$/i.test(i.name ?? ""));
  const level = Number(cls?.system?.levels ?? actor?.system?.details?.level) || 1;
  return level >= 17 ? "1d12" : level >= 11 ? "1d10" : level >= 5 ? "1d8" : "1d6";
}

function isUnarmedItem(item) {
  if (item?.type !== "weapon") return false;
  try {
    const acts = item.system?.activities;
    const all = acts ? (typeof acts.values === "function" ? [...acts.values()] : Object.values(acts)) : [];
    return all.some((a) => a?.attack?.type?.classification === "unarmed");
  } catch (err) {
    return false;
  }
}

function builtInUnarmed(actor, id = UNARMED_ID, name = "Unarmed Strike") {
  const monk = hasMartialArts(actor);
  const abilities = actor?.system?.abilities ?? {};
  const ability = monk && (abilities.dex?.mod ?? 0) > (abilities.str?.mod ?? 0) ? "dex" : "str";
  const damage = monk
    ? `${martialArtsDie(actor)} + @abilities.${ability}.mod`
    : "1 + @abilities.str.mod";
  return {
    id,
    name,
    img: "icons/skills/melee/unarmed-punch-fist.webp",
    type: "weapon",
    actor,
    builtIn: true,
    system: {
      ability: monk ? ability : "",
      damage: { parts: [[damage, "bludgeoning"]] },
      range: { reach: 5, units: "ft" }
    },
    labels: {}
  };
}

function unarmedFor(actor) {
  return actor?.items?.find?.((i) => isUnarmedItem(i)) ?? builtInUnarmed(actor);
}

function weaponById(actor, id) {
  if (!actor || !id) return null;
  if (id === UNARMED_ID) return unarmedFor(actor);
  if (id === MARTIAL_ARTS_ID) return builtInUnarmed(actor, MARTIAL_ARTS_ID, "Martial Arts Strike");
  return actor.items?.get?.(id) ?? null;
}

function rollDataFor(item, activity) {
  try {
    return activity?.getRollData?.() ?? item.getRollData?.() ?? item.actor?.getRollData?.() ?? {};
  } catch (err) {
    return item.actor?.getRollData?.() ?? {};
  }
}

function isRanged(item, activity) {
  const t = activity?.attack?.type?.value;
  if (t) return t === "ranged";
  const sys = item.system ?? {};
  if (sys.actionType) return sys.actionType === "rwak";
  const wt = String(sys.type?.value ?? sys.weaponType ?? "");
  return /R$/.test(wt);   // simpleR / martialR
}

const cleanParts = (parts) =>
  (parts ?? []).map((p) => String(p ?? "").trim()).filter((p) => p && p !== "0" && p !== "+0");

/* ------------------------------ to hit ----------------------------------- */

// Last-resort recompute when the system offers no attack formula.
function manualAttackParts(item, activity) {
  const sys = item.system ?? {};
  const actor = item.actor;
  const abilities = actor?.system?.abilities ?? {};
  const ranged = isRanged(item, activity);
  // 4.x: activity.attack.bonus, 3.x: system.attack.bonus, 2.x: system.attackBonus
  const bonus = activity?.attack?.bonus ?? sys.attack?.bonus ?? sys.attackBonus ?? "";
  if (activity?.attack?.flat ?? sys.attack?.flat) return cleanParts([bonus]);

  let ability = activity?.attack?.ability || sys.ability || "";
  if (!abilities[ability]) {
    // Empty ability means "auto": finesse takes the better of STR/DEX, ranged uses DEX.
    const str = abilities.str?.mod ?? 0;
    const dex = abilities.dex?.mod ?? 0;
    ability = ranged ? "dex" : (hasProperty(item, "fin") && dex > str ? "dex" : "str");
  }
  const prof = Number(actor?.system?.attributes?.prof ?? 0) || 0;
  const profMult = sys.proficient == null ? 1 : (Number(sys.proficient) || 0);
  const magic = sys.magicAvailable ? (Number(sys.magicalBonus ?? 0) || 0) : 0;
  return cleanParts([
    abilities[ability]?.mod ?? 0,
    Math.floor(prof * profMult),
    magic,
    bonus,
    actor?.system?.bonuses?.[ranged ? "rwak" : "mwak"]?.attack ?? ""
  ]);
}

// Returns the bonus terms (without the d20) plus the roll data they need.
function attackParts(item) {
  const activity = attackActivity(item);
  const data = rollDataFor(item, activity);

  try {
    const r = activity?.getAttackData?.();          // dnd5e 4.x+
    if (Array.isArray(r?.parts)) return { parts: cleanParts(r.parts), data: r.data ?? data };
  } catch (err) {
    console.warn("wpn-macro | activity.getAttackData failed:", err);
  }

  if (!activity) {
    try {
      const r = item.getAttackToHit?.();            // dnd5e 2.x / 3.x
      if (Array.isArray(r?.parts)) return { parts: cleanParts(r.parts), data: r.rollData ?? data };
    } catch (err) {
      console.warn("wpn-macro | item.getAttackToHit failed:", err);
    }
  }

  // System label, e.g. "+ 5 + 1d4"
  const label = activity?.labels?.toHit ?? item.labels?.toHit;
  if (typeof label === "string" && label.trim()) {
    const f = label.trim().replace(/\u2212/g, "-").replace(/^\+\s*/, "");
    if (f && Roll.validate(`1d20 + ${f}`)) return { parts: [f], data };
  }

  return { parts: manualAttackParts(item, activity), data };
}

function toHitText(item) {
  const activity = attackActivity(item);
  const label = activity?.labels?.toHit ?? item.labels?.toHit;
  if (typeof label === "string" && label.trim()) return label.trim();
  const { parts, data } = attackParts(item);
  const f = Roll.replaceFormulaData(parts.join(" + "), data, { missing: "0", warn: false }).trim();
  if (!f) return "+0";
  try {
    if (/^[\d\s+\-*/().]+$/.test(f)) return signed(Math.round(Roll.safeEval(f)));
  } catch (err) { /* fall through to the raw formula */ }
  return `+ ${f}`;
}

function critThreshold(item) {
  const activity = attackActivity(item);
  const values = [20];
  // System getters (activity on 4.x+, item data on 3.x) already fold in item
  // and actor thresholds; the raw fields cover 2.x.
  const candidates = [
    activity?.criticalThreshold,
    item.system?.criticalThreshold,
    activity?.attack?.critical?.threshold,
    item.system?.critical?.threshold,
    item.actor?.flags?.dnd5e?.weaponCriticalThreshold
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (c != null && Number.isFinite(n) && n > 0) values.push(n);
  }
  return Math.min(...values);
}

/* ------------------------------ damage ----------------------------------- */

function damageTypeKey(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const types = CONFIG.DND5E?.damageTypes ?? {};
  if (s in types) return s;
  const lower = s.toLowerCase();
  if (lower in types) return lower;
  // Labels are localized ("Slashing", "Tranchant"); map them back to the key.
  for (const [key, entry] of Object.entries(types)) {
    const label = typeof entry === "string" ? entry : entry?.label;
    if (label && game.i18n.localize(label).toLowerCase() === lower) return key;
  }
  return lower;
}

function damageTypeLabel(key) {
  const entry = CONFIG.DND5E?.damageTypes?.[key];
  const label = typeof entry === "string" ? entry : entry?.label;
  return label ? game.i18n.localize(label) : titleCase(key);
}

function resolveFormula(formula, data) {
  const f = String(formula ?? "").trim();
  if (!f) return "";
  const resolved = Roll.replaceFormulaData(f, data, { missing: "0", warn: false }).trim();
  return resolved && Roll.validate(resolved) ? resolved : "";
}

// dnd5e 4.x+: let the activity build its own damage rolls. getDamageConfig()
// adds the base weapon damage (with @mod and the magical bonus) and the actor's
// global damage bonus to the first part.
function activityDamage(item, activity) {
  if (typeof activity?.getDamageConfig !== "function") return null;
  let config;
  try {
    config = activity.getDamageConfig({});
  } catch (err) {
    console.warn("wpn-macro | activity.getDamageConfig failed:", err);
    return null;
  }
  const parts = [];
  for (const roll of config?.rolls ?? []) {
    const resolved = resolveFormula(cleanParts(roll?.parts).join(" + "), roll?.data ?? {});
    if (!resolved) continue;
    const opts = roll.options ?? {};
    parts.push({
      formula: resolved,
      type: damageTypeKey(opts.type ?? firstOf(opts.types)),
      properties: Array.isArray(opts.properties) ? opts.properties.map(String) : physicalProperties(item)
    });
  }
  const critRaw = config?.critical?.bonusDamage ?? activity.damage?.critical?.bonus ?? "";
  return { parts, critBonus: resolveFormula(critRaw, rollDataFor(item, activity)) };
}

// Returns { parts: [{formula, type, properties}], critBonus } with @data resolved.
function damageParts(item) {
  const sys = item.system ?? {};
  const activity = attackActivity(item);

  const viaActivity = activity ? activityDamage(item, activity) : null;
  if (viaActivity?.parts.length) return viaActivity;

  const rollData = rollDataFor(item, activity);
  const ranged = isRanged(item, activity);
  const properties = physicalProperties(item);

  // dnd5e 2.x / 3.x: [[formula, type], ...]
  const raw = [];
  if (Array.isArray(sys.damage?.parts)) {
    for (const p of sys.damage.parts) {
      if (Array.isArray(p) && String(p[0] ?? "").trim()) raw.push({ formula: p[0], type: p[1] });
    }
  }

  // Same extras the system adds to the first part (dnd5e 3.1+ magicalBonus).
  const magic = sys.magicAvailable ? (Number(sys.magicalBonus ?? 0) || 0) : 0;
  const actorBonus = item.actor?.system?.bonuses?.[ranged ? "rwak" : "mwak"]?.damage ?? "";

  const out = [];
  raw.forEach((p, i) => {
    const extra = i === 0 ? [magic, actorBonus] : [];
    const resolved = resolveFormula(cleanParts([p.formula, ...extra]).join(" + "), rollData);
    if (resolved) out.push({ formula: resolved, type: damageTypeKey(p.type), properties });
  });

  if (!out.length) {
    const label = item.labels?.damage;
    const resolved = typeof label === "string" ? resolveFormula(label, rollData) : "";
    const typeRaw = String(item.labels?.damageTypes ?? item.labels?.damageType ?? "").split(",")[0];
    if (resolved) out.push({ formula: resolved, type: damageTypeKey(typeRaw), properties });
  }

  return { parts: out, critBonus: resolveFormula(sys.critical?.damage ?? "", rollData) };
}

function damageText(item, parts) {
  const list = parts ?? damageParts(item).parts;
  if (list.length) return list.map((p) => p.formula).join(" + ");
  const label = item.labels?.damage;
  return typeof label === "string" && label.trim() ? label.trim() : "—";
}

// "1d8 + 3" -> "2d8 + 3" (criticals double dice, not flat modifiers).
// Dice with modifiers ("2d6kh1") are rolled twice instead of having their count
// doubled, which would change what the modifier keeps or drops.
const doubleDice = (formula) =>
  formula.replace(
    /(^|[^\w.@])(\d*)d(\d+)((?:[a-z]+[<>=]*\d*)*)/gi,
    (_, pre, count, faces, mods) => {
      const n = count === "" ? 1 : Number(count);
      if (mods) return `${pre}(${n}d${faces}${mods} + ${n}d${faces}${mods})`;
      return `${pre}${n * 2}d${faces}`;
    }
  );

/* ------------------------------ chat ------------------------------------- */

const LEGACY_ROLL_MODES = {
  public: "publicroll", publicroll: "publicroll",
  gm: "gmroll", gmroll: "gmroll",
  blind: "blindroll", blindroll: "blindroll",
  self: "selfroll", selfroll: "selfroll"
};

// mode: a message visibility mode from the system's Roll Mode selector
// ("public", "gm", "blind", "self"). Empty uses the user's current setting.
function chatData(base, mode = "") {
  // v14 replaced roll modes with message visibility modes: applyMode applies
  // the chosen mode (or the user's current one) itself. v11-v13 use legacy modes.
  if (typeof ChatMessage.applyMode === "function") {
    return mode ? ChatMessage.applyMode(base, mode) : ChatMessage.applyMode(base);
  }
  if (typeof ChatMessage.applyRollMode !== "function") return base;
  let chosen = mode;
  if (!chosen) {
    try {
      chosen = game.settings.get("core", "rollMode") || "publicroll";
    } catch {
      /* setting renamed or missing: post publicly */
    }
  }
  return ChatMessage.applyRollMode(base, LEGACY_ROLL_MODES[chosen] ?? "publicroll");
}

// v11 only treats messages as rolls (roll-mode privacy, Dice So Nice detection)
// when they carry the ROLL type; v12+ infers it from `rolls`.
function messageData(base, mode = "") {
  const data = chatData(base, mode);
  const ROLL = CONST.CHAT_MESSAGE_TYPES?.ROLL;
  if (FOUNDRY_GEN < 12 && data.rolls?.length && ROLL !== undefined) data.type = ROLL;
  return data;
}

const weaponIcon = (item) => item?.img || "icons/svg/sword.svg";

function speakerFor(actor) {
  return ChatMessage.getSpeaker({ actor, token: actor?.token ?? undefined });
}

// Health as a bar with no numbers, so chat never reveals a creature's hit
// points. The fill snaps to 10% steps (any damage short of 0 keeps a sliver),
// so the exact value cannot be read off the bar's width either.
function hpBar(actor) {
  const hp = actor?.system?.attributes?.hp;
  const value = Number(hp?.value);
  const max = Number(hp?.effectiveMax ?? hp?.max);
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return "";

  const ratio = Math.max(0, Math.min(1, value / max));
  const pct = ratio <= 0 ? 0 : Math.max(10, Math.ceil(ratio * 10) * 10);
  const color = pct <= 0 ? "#6b6b6b" : pct <= 25 ? COLORS.miss : pct <= 50 ? COLORS.crit : COLORS.hit;
  const state = pct <= 0 ? "Down" : pct <= 25 ? "Badly hurt" : pct <= 50 ? "Bloodied" : "Healthy";

  return `
      <div class="wpn-hpbar" style="${ST.hpTrack}" role="img" aria-label="Health: ${state}" title="Health: ${state}">
        <span style="${ST.hpFill(pct, color)}"></span>
      </div>`;
}

const LEGACY_CARD = "This card was made by an older version of the weapon macro. Re-roll the attack from the macro.";

/* ------------------------- inline card styling --------------------------- */
// Every element carries its own style attribute so the card renders the same
// on clients that never ran this macro. Only hover/active/disabled effects,
// which cannot be written inline, live in a head stylesheet (cardHoverStyle).

const COLORS = { accent: "#7a5c2e", hit: "#1a7f37", miss: "#b42318", crit: "#94660d" };
const css = (o) => Object.entries(o).map(([k, v]) => `${k}: ${v}`).join("; ");
const accentFor = (state) => ({ "wpn-hit": COLORS.hit, "wpn-miss": COLORS.miss, "wpn-crit": COLORS.crit })[state] ?? COLORS.accent;

const ST = {
  card: (accent) => css({
    position: "relative", padding: "8px 10px 9px 10px",
    border: "1px solid rgba(0, 0, 0, .14)", "border-left": `4px solid ${accent}`,
    "border-radius": "6px", background: "rgba(255, 255, 255, .28)", "line-height": "1.35"
  }),
  head: css({ display: "flex", "align-items": "center", gap: "8px" }),
  icon: css({
    width: "30px", height: "30px", flex: "0 0 30px", "object-fit": "cover", margin: "0",
    border: "1px solid rgba(0, 0, 0, .18)", "border-radius": "4px", background: "rgba(0, 0, 0, .05)"
  }),
  title: css({ display: "flex", "flex-direction": "column", flex: "1 1 auto", "min-width": "0" }),
  name: css({ "font-size": "1.02em", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }),
  sub: css({ "font-size": ".82em", "line-height": "1.2", opacity: ".72" }),
  pill: (accent, filled) => css({
    flex: "0 0 auto", padding: "1px 8px", "border-radius": "999px",
    "font-size": ".72em", "font-weight": "700", "letter-spacing": ".05em", "text-transform": "uppercase",
    background: filled ? accent : "rgba(0, 0, 0, .07)", color: filled ? "#fff" : accent
  }),
  attack: css({ display: "flex", "align-items": "baseline", gap: "10px", "margin-top": "6px" }),
  total: (accent) => css({ "font-size": "1.75em", "font-weight": "700", "line-height": "1", color: accent }),
  breakdown: css({
    display: "flex", "flex-wrap": "wrap", "align-items": "baseline", gap: "6px",
    "font-size": ".85em", opacity: ".8", "font-variant-numeric": "tabular-nums"
  }),
  nowrap: css({ "white-space": "nowrap" }),
  die: css({ "white-space": "nowrap", padding: "0 5px", "border-radius": "3px", background: "rgba(0, 0, 0, .07)" }),
  dieKept: css({ "font-weight": "700" }),
  dieDropped: css({ opacity: ".5", "text-decoration": "line-through" }),
  damageTotal: (accent) => css({
    "margin-top": "6px", "font-size": "1.75em", "font-weight": "700", "line-height": "1",
    color: accent, "font-variant-numeric": "tabular-nums"
  }),
  parts: css({ display: "flex", "flex-wrap": "wrap", gap: "4px", "margin-top": "5px" }),
  part: css({
    padding: "1px 6px", "border-radius": "3px", background: "rgba(0, 0, 0, .06)",
    "font-size": ".82em", "font-variant-numeric": "tabular-nums"
  }),
  partType: css({ opacity: ".65" }),
  partFormula: css({ opacity: ".5", "font-size": ".9em" }),
  status: (kind) => css({
    display: "flex", "align-items": "flex-start", gap: "5px", "margin-top": "7px", "font-size": ".88em",
    ...(kind === "ok" ? { color: COLORS.hit, opacity: "1" }
      : kind === "bad" ? { color: COLORS.miss, opacity: "1" }
        : { opacity: ".72" })
  }),
  statusIcon: css({ "margin-top": ".18em" }),
  hpTrack: css({
    display: "block", height: "7px", margin: "5px 0 0 0", overflow: "hidden",
    "border-radius": "999px", background: "rgba(0, 0, 0, .14)"
  }),
  hpFill: (pct, color) => css({
    display: "block", height: "100%", width: `${pct}%`,
    "border-radius": "999px", background: color
  }),
  button: css({
    display: "flex", "align-items": "center", "justify-content": "center", gap: "6px",
    width: "100%", height: "auto", "min-height": "0", "margin-top": "8px", padding: "6px 8px",
    font: "inherit", "font-weight": "600", "line-height": "1.2", color: "inherit", cursor: "pointer",
    border: "1px solid rgba(122, 92, 46, .55)", "border-radius": "4px", background: "rgba(243, 230, 200, .55)"
  }),
  rows: css({ display: "flex", "flex-direction": "column", gap: "4px", "margin-top": "7px" }),
  attackRow: (accent) => css({
    display: "flex", "align-items": "center", gap: "8px", padding: "5px 7px",
    "border-radius": "4px", background: "rgba(0, 0, 0, .04)", "border-left": `3px solid ${accent}`
  }),
  attackRowMain: css({ flex: "1 1 auto", "min-width": "0", display: "flex", "flex-direction": "column", gap: "1px" }),
  attackRowName: css({
    "font-weight": "700", "font-size": ".94em", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap"
  }),
  attackRowDetail: css({
    display: "flex", "flex-wrap": "wrap", "align-items": "baseline", gap: "5px",
    "font-size": ".8em", opacity: ".8", "font-variant-numeric": "tabular-nums"
  }),
  rowTotal: (accent) => css({
    "font-size": "1.3em", "font-weight": "700", "line-height": "1", color: accent, "font-variant-numeric": "tabular-nums"
  }),
  dmgBlock: (accent) => css({
    "margin-top": "6px", padding: "6px 8px", "border-radius": "5px",
    background: "rgba(0, 0, 0, .035)", "border-left": `3px solid ${accent}`
  }),
  dmgBlockHead: css({ display: "flex", "align-items": "baseline", "justify-content": "space-between", gap: "8px" }),
  dmgBlockName: css({
    "font-weight": "700", "font-size": ".94em", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap"
  }),
  dmgBlockCrit: css({
    "font-size": ".72em", "font-weight": "700", color: COLORS.crit, "margin-left": "5px",
    "text-transform": "uppercase", "letter-spacing": ".04em"
  })
};

// kind: "ok" | "bad" | "muted"; extraClass marks blocks the macro edits later.
const statusBlock = (kind, icon, html, extraClass = "") => `
      <div class="wpn-status wpn-status-${kind}${extraClass ? ` ${extraClass}` : ""}" style="${ST.status(kind)}">
        <i class="fa-solid ${icon}" style="${ST.statusIcon}" aria-hidden="true"></i>
        <span>${html}</span>
      </div>`;

const cardHead = (weapon, subtitleHtml, pillHtml = "") => `
      <div class="wpn-card-head" style="${ST.head}">
        <img class="wpn-card-icon" style="${ST.icon}" src="${esc(weaponIcon(weapon))}" alt="" />
        <div class="wpn-card-title" style="${ST.title}">
          <strong style="${ST.name}" title="${esc(weapon.name)}">${esc(weapon.name)}</strong>
          <span class="wpn-sub" style="${ST.sub}">${subtitleHtml}</span>
        </div>
        ${pillHtml}
      </div>`;

const cardHoverStyle = `
  .wpn-card button.wpn-dmg-btn:hover { background: rgba(233, 216, 172, .85) !important; }
  .wpn-card button.wpn-dmg-btn:active { transform: translateY(1px); }
  .wpn-card button.wpn-dmg-btn:disabled { opacity: .65; cursor: default !important; transform: none; }
`;

// Edit stored card HTML through an inert <template> instead of regexes, so the
// edit survives attribute reordering by the server's HTML cleaning.
function editContent(content, fn) {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(content ?? "");
  fn(tpl.content);
  return tpl.innerHTML;
}

function htmlFragment(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  return tpl.content;
}

function ensureStyle(id, cssText) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  if (el.textContent !== cssText) el.textContent = cssText;
}

// --- Dice So Nice ---------------------------------------------------------
// Rolls are animated explicitly with showForRoll() and the message is posted
// after the dice land, so results never appear before the animation. Because we
// animate ourselves, the message is flagged to stop Dice So Nice from playing
// the same roll a second time through its chat-message detection.
// The `dice-so-nice.skip` message flag exists since Dice So Nice 6.1.0.

function dsnReady() {
  const d3d = CFG.diceSoNice ? game.dice3d : null;
  return typeof d3d?.showForRoll === "function" ? d3d : null;
}

function flagsFor(extra, animated) {
  // If we already played the dice ourselves, or the animation is switched off,
  // stop Dice So Nice's own message detection from animating the roll again.
  // If any call failed (animated === false), leave the flag off so the module
  // still gets a chance to pick the rolls up from the message.
  const dsnPresent = typeof game.dice3d?.showForRoll === "function";
  const suppress = dsnPresent && (animated || !CFG.diceSoNice);
  return suppress ? { ...extra, "dice-so-nice": { skip: true } } : extra;
}

// Dice So Nice before 6.1.0 ignores the skip flag. On this client, cancel its
// message animation for our flagged messages through its interception hook
// (diceSoNiceMessagePreProcess from 6.0.0, diceSoNiceMessageProcessed before).
function installDsnSkipFallback() {
  const mod = game.modules?.get?.("dice-so-nice");
  if (!mod?.active || game.__wpnDsnSkipHook) return;
  const version = String(mod.version ?? "0");
  if (!foundry.utils.isNewerVersion("6.1.0", version)) return;
  game.__wpnDsnSkipHook = true;
  const hook = foundry.utils.isNewerVersion("6.0.0", version)
    ? "diceSoNiceMessageProcessed"
    : "diceSoNiceMessagePreProcess";
  Hooks.on(hook, (messageId, interception) => {
    const flags = game.messages.get(messageId)?.flags;
    if (interception && flags?.["wpn-macro"] && flags?.["dice-so-nice"]?.skip) {
      interception.willTrigger3DRoll = false;
    }
  });
}

async function animateRoll(roll, mode, speaker) {
  const d3d = dsnReady();
  if (!d3d || !roll?.dice?.length) return false;
  try {
    // (roll, user, synchronize, whisper, blind, messageId, speaker)
    // messageId is null: the chat card is created after the dice have landed.
    const shown = await d3d.showForRoll(
      roll,
      game.user,
      true,
      mode?.whisper ?? [],
      mode?.blind ?? false,
      null,
      speaker
    );
    return shown !== false;
  } catch (err) {
    console.warn("wpn-macro | Dice So Nice animation failed:", err);
    return false;
  }
}

// True only when every roll that has dice was animated (and at least one was).
async function animateAll(rolls, mode, speaker) {
  let shownAny = false;
  let failed = false;
  for (const roll of rolls) {
    if (!roll?.dice?.length) continue;
    if (await animateRoll(roll, mode, speaker)) shownAny = true;
    else failed = true;
  }
  return shownAny && !failed;
}

/* --------------------------- attack roll --------------------------------- */

// Every token the user has targeted on the current scene, in targeting order.
function targetInfos() {
  const scene = canvas?.scene;
  const tokens = [...(game.user.targets ?? [])].filter(
    (t) => t?.document && (!scene || t.document.parent === scene)
  );
  return tokens.map((token) => {
    const actor = token.actor ?? null;
    const ac = Number(actor?.system?.attributes?.ac?.value ?? NaN);
    return { token, actor, ac, hasAC: Number.isFinite(ac), uuid: token?.document?.uuid ?? "" };
  });
}

function targetInfo() {
  return targetInfos()[0] ?? { token: null, actor: null, ac: NaN, hasAC: false, uuid: "" };
}

// The targets an attack uses. CFG.multiTarget false keeps the old behaviour of
// using only the first targeted token.
function activeTargets() {
  const targets = targetInfos();
  return CFG.multiTarget ? targets : targets.slice(0, 1);
}

/* ------------------------------ range ------------------------------------ */
// The picker marks each weapon against the current target:
//   ok      reach (melee) or normal range (ranged / thrown), no disadvantage
//   disadv  long range, or a ranged attack with a hostile creature within 5 ft
//   out     beyond reach and long range
// Everything is compared in feet; scene and weapon units are converted.

const UNIT_FEET = {
  ft: 1, feet: 1, foot: 1,
  m: 10 / 3, meter: 10 / 3, meters: 10 / 3, metre: 10 / 3, metres: 10 / 3,
  mi: 5280, mile: 5280, miles: 5280,
  km: 10000 / 3
};

function feetPer(units) {
  const key = String(units ?? "").trim().toLowerCase().replace(/\.$/, "");
  return UNIT_FEET[key] ?? null;
}

const sceneUnits = () => canvas?.scene?.grid?.units || canvas?.scene?.gridUnits || "ft";

// Statuses that stop a creature from imposing disadvantage on ranged attacks.
const INCAPACITATED = ["incapacitated", "unconscious", "paralyzed", "petrified", "stunned", "dead", "defeated"];

function isIncapacitated(actor) {
  const statuses = actor?.statuses;
  if (statuses && INCAPACITATED.some((s) => statuses.has?.(s))) return true;
  const hp = Number(actor?.system?.attributes?.hp?.value);
  return Number.isFinite(hp) && hp <= 0;
}

// Returns { melee, normal, long } in feet; null fields do not apply. null when
// the weapon's range cannot be read.
function weaponRange(item) {
  const activity = attackActivity(item);
  const sys = item.system ?? {};
  // dnd5e 4.x+: an activity may override the item's range.
  const r = activity?.range?.override ? activity.range : (sys.range ?? {});
  const factor = feetPer(r.units || sys.range?.units || "ft");
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const toFeet = (v) => (v != null && factor ? v * factor : null);

  const value = toFeet(num(r.value));
  const long = toFeet(num(r.long));

  if (isRanged(item, activity)) {
    if (!value) return null;
    return { melee: null, normal: value, long: Math.max(value, long ?? value) };
  }

  // Melee: 4.x stores reach in range.reach; 2.x/3.x keep it in range.value
  // unless the weapon is thrown, where range.value is the throw range.
  const thrown = hasProperty(item, "thr");
  const defaultReach = hasProperty(item, "rch") ? 10 : 5;
  let reach = toFeet(num(r.reach));
  if (!reach) reach = !thrown && value ? Math.max(value, defaultReach) : defaultReach;

  return {
    melee: reach,
    normal: thrown && value ? value : null,
    long: thrown && value ? Math.max(value, long ?? value) : null
  };
}

// The token this actor attacks from: Combat master's token, a selected token,
// or the actor's own token on this scene.
function attackerToken(actor) {
  const hint = game.__combatMasterActor;
  if (hint && Date.now() - (hint.at ?? 0) < 5000) {
    const token = uuidSync(hint.tokenUuid)?.object ?? null;
    if (token?.actor === actor) return token;
  }
  const controlled = canvas?.tokens?.controlled?.find((t) => t.actor === actor);
  if (controlled) return controlled;
  if (actor?.isToken) return actor.token?.object ?? null;
  return actor?.getActiveTokens?.()?.[0] ?? null;
}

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

// Foundry v12+ uses grid.measurePath(); v11 uses grid.measureDistance().
function measureBetween(from, to) {
  const grid = canvas?.grid;
  if (typeof grid?.measurePath === "function") {
    return Number(grid.measurePath([from, to])?.distance);
  }
  if (typeof grid?.measureDistance === "function") {
    return Number(grid.measureDistance(from, to, { gridSpaces: true }));
  }
  const size = canvas.dimensions?.size || 1;
  const unit = canvas.dimensions?.distance || 5;
  return (Math.hypot(to.x - from.x, to.y - from.y) / size) * unit;
}

// Distance in scene units between the closest squares of two tokens. Height
// difference counts like a diagonal (5e's default 5-5-5 rule).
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

// A ranged attack has disadvantage while a hostile creature that is not
// incapacitated is within 5 ft. Only tokens this user can see are counted, so
// the picker never reveals hidden creatures.
function hostileWithin(from, target, limit) {
  const D = CONST.TOKEN_DISPOSITIONS ?? { FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1 };
  const mine = from.document?.disposition;
  const opposed = (t) => {
    const d = t.document?.disposition;
    if (mine === D.FRIENDLY) return d === D.HOSTILE;
    if (mine === D.HOSTILE) return d === D.FRIENDLY;
    return false;
  };

  for (const t of canvas.tokens?.placeables ?? []) {
    if (t === from || !t.actor) continue;
    if (t !== target && (!opposed(t) || !t.visible)) continue;
    if (isIncapacitated(t.actor)) continue;
    if (tokenDistance(from, t) <= limit + 0.01) return true;
  }
  return false;
}

// null when there is no target, no attacker token, or they are on different
// scenes; the picker then shows no range marks.
function rangeContext(actor, targetToken) {
  if (!canvas?.ready || !targetToken) return null;
  const from = attackerToken(actor);
  if (!from || from === targetToken) return null;
  if (from.document?.parent !== targetToken.document?.parent) return null;

  const units = sceneUnits();
  const sceneFeet = feetPer(units);
  if (!sceneFeet) return null;

  const distance = tokenDistance(from, targetToken);
  if (!Number.isFinite(distance)) return null;

  return {
    distance,
    units,
    sceneFeet,
    feet: distance * sceneFeet,
    hostileAdjacent: hostileWithin(from, targetToken, 5 / sceneFeet)
  };
}

function rangeVerdict(range, ctx) {
  if (!range || !ctx) return null;
  const within = (limit) => limit != null && ctx.feet <= limit + 0.01;

  if (within(range.melee)) return { state: "ok", text: "In reach" };
  if (range.normal != null) {
    if (within(range.normal)) {
      return ctx.hostileAdjacent
        ? { state: "disadv", text: "Disadvantage · hostile within 5 ft" }
        : { state: "ok", text: "In range" };
    }
    if (within(range.long)) return { state: "disadv", text: "Disadvantage · long range" };
  }
  return { state: "out", text: "Out of range" };
}

function rangeText(range, ctx) {
  if (!range || !ctx) return "";
  const fmt = (ft) => `${Math.round((ft / ctx.sceneFeet) * 10) / 10}`;
  const parts = [];
  if (range.melee != null) parts.push(`reach ${fmt(range.melee)}`);
  if (range.normal != null) parts.push(`range ${fmt(range.normal)}/${fmt(range.long)}`);
  return `${parts.join(", ")} ${ctx.units}`;
}

// One range tag per weapon even with several targets: the single verdict when
// every target agrees, otherwise counts per verdict ("In range ×2 · Out of
// range ×1") and the worst state colours the row. The tooltip lists each target.
function summarizeRangeVerdicts(range, entries) {
  const list = entries.filter((e) => e.verdict);
  if (!list.length) return null;
  const order = ["ok", "disadv", "out"];
  const groups = new Map();
  for (const e of list) {
    const state = e.verdict.state;
    const g = groups.get(state) ?? { state, text: e.verdict.text, count: 0 };
    g.count++;
    groups.set(state, g);
  }
  const worst = ["out", "disadv", "ok"].find((s) => groups.has(s)) ?? list[0].verdict.state;
  const text = groups.size === 1
    ? list[0].verdict.text
    : order.filter((s) => groups.has(s))
      .map((s) => {
        const g = groups.get(s);
        return `${g.text.split(" · ")[0]} ×${g.count}`;
      })
      .join(" · ");
  const tip = list.map((e) => {
    const info = rangeText(range, e.ctx);
    return `${e.token?.name ?? "Target"}: ${e.verdict.text}${info ? ` (${info})` : ""}`;
  }).join("; ");
  return { state: worst, text, tip };
}

// Kept d20 result plus every rolled d20 with its kept/dropped state, so
// advantage / disadvantage cards can show both dice and use the kept one for
// crits, fumbles and the total.
function d20Result(roll) {
  const die = roll.dice?.[0];
  const dice = (die?.results ?? []).map((r) => ({
    result: Number(r.result) || 0,
    kept: r.active !== false && r.discarded !== true
  }));
  const kept = dice.find((d) => d.kept) ?? dice[0] ?? null;
  return { d20: kept ? kept.result : Number(die?.total) || 0, dice };
}

function attackDiceHtml(result) {
  const mode = result.mode === "adv" || result.mode === "dis" ? result.mode : "";
  const dice = Array.isArray(result.dice) ? result.dice : [];
  if (mode && dice.length > 1) {
    const kept = dice.filter((d) => d.kept).map((d) => d.result).join(", ");
    const dropped = dice.filter((d) => !d.kept).map((d) => d.result).join(", ");
    const label = mode === "adv" ? "Adv" : "Dis";
    const tip = `${rollModeLabel(mode)}: kept ${kept}, dropped ${dropped}`;
    const values = dice
      .map((d) => `<span style="${d.kept ? ST.dieKept : ST.dieDropped}">${d.result}</span>`)
      .join(" / ");
    return `<span class="wpn-die wpn-die-mode" style="${ST.die}" title="${esc(tip)}" aria-label="${esc(tip)}">${label} d20 ${values}</span>`;
  }
  return `<span class="wpn-die" style="${ST.die}">d20 ${result.d20}</span>`;
}

async function buildAttackRoll(weapon) {
  const { parts, data } = attackParts(weapon);
  try {
    return await evaluateRoll(new Roll(["1d20", ...parts].join(" + "), data));
  } catch (err) {
    console.warn("wpn-macro | system attack formula failed, recomputing:", err);
    const manual = manualAttackParts(weapon, attackActivity(weapon));
    return evaluateRoll(new Roll(["1d20", ...manual].join(" + "), data));
  }
}

// dnd5e 6.x: let the system configure the attack roll with its own Attack Roll
// dialog (advantage/normal/disadvantage, situational bonus, attack mode, roll
// mode), exactly like attack spells do. `false` means the system cannot show
// the dialog (older dnd5e or a built-in stand-in weapon) so the caller falls
// back to a plain d20 roll. `null` means the user cancelled.
async function prepareAttackRoll(weapon) {
  const activity = attackActivity(weapon);
  if (typeof activity?.rollAttack !== "function") return false;
  if (typeof CONFIG.Dice?.D20Roll?.buildConfigure !== "function") return false;

  // The dialog writes its selected Roll Mode into the message config passed to
  // the preRollAttack hook. Capture it so the card uses the same visibility.
  let messageConfig = null;
  const hookId = Hooks.on("dnd5e.preRollAttack", (config, dialog, message) => {
    messageConfig = message;
  });
  let rolls;
  try {
    rolls = await activity.rollAttack({}, {}, { create: false });
  } finally {
    Hooks.off("dnd5e.preRollAttack", hookId);
  }
  if (!rolls?.length) return null; // cancelled or prevented by a hook
  return { template: rolls[0], chatMode: messageConfig?.rollMode || "" };
}

// One independent roll per target from the configured template. The system
// already evaluated the first roll inside rollAttack(); later targets re-roll a
// clone with the same formula and options (advantage mode, situational bonus).
async function rollForTarget(prepared, index) {
  if (!prepared) return null;
  if (index === 0) return prepared.template;
  const roll = prepared.template.clone();
  await roll.evaluate();
  return roll;
}

function rollModeOf(roll) {
  if (roll?.hasAdvantage) return "adv";
  if (roll?.hasDisadvantage) return "dis";
  return "";
}

// One attack roll against one target (or no target: unresolved). `roll` is the
// system-configured roll when the Attack Roll dialog was used.
async function resolveAttack(weapon, target, roll = null) {
  roll ??= await buildAttackRoll(weapon);
  const mode = rollModeOf(roll);
  const { d20, dice } = d20Result(roll);
  const total = roll.total;
  const bonus = total - d20;
  const threshold = critThreshold(weapon);
  const ac = target?.ac ?? NaN;
  const hasAC = !!target?.hasAC;

  const crit = d20 >= threshold;
  const fumble = d20 === 1;
  const hit = crit || (!fumble && (!hasAC || total >= ac));

  const verdict = crit
    ? "Critical Hit"
    : fumble
      ? "Miss · nat 1"
      : hasAC
        ? (hit ? "Hit" : "Miss")
        : "No target AC";
  // No AC means "unresolved": keep the card neutral instead of claiming a hit,
  // but a natural 20 / natural 1 is decided regardless of the target.
  const state = crit ? "wpn-crit" : fumble ? "wpn-miss" : !hasAC ? "" : hit ? "wpn-hit" : "wpn-miss";
  return { roll, mode, dice, d20, total, bonus, hasAC, ac, crit, fumble, hit, verdict, state };
}

// opts.slot: the action-economy slot this attack spends when it is not the
// weapon's own ("reaction" for an opportunity attack). Stamped on the card as
// flags.world.cmSlot for Combat master.
async function rollAttack(actor, weapon, opts = {}, target = targetInfo(), prepared = null) {
  const targetToken = target?.token ?? null;
  if (CFG.requireTarget && !targetToken) {
    return ui.notifications.warn("Target a token before attacking.");
  }

  const roll = await rollForTarget(prepared, 0);
  const result = await resolveAttack(weapon, target, roll);
  const { d20, total, bonus, hasAC, ac, crit, hit, verdict, state } = result;
  const mode = result.mode;
  const chatMode = prepared?.chatMode ?? "";
  const accent = accentFor(state);
  const targetUuid = target?.uuid ?? "";

  const targetName = targetToken ? esc(targetToken.name) : "";
  const modeSuffix = mode ? ` &middot; ${rollModeLabel(mode)}` : "";
  const subtitle = targetName
    ? `${esc(actor.name)} &rarr; ${targetName}${modeSuffix}`
    : `${esc(actor.name)}${modeSuffix}`;

  const content = `
    <div class="wpn-card ${state}" style="${ST.card(accent)}">
      ${cardHead(weapon, subtitle, `<span class="wpn-pill" style="${ST.pill(accent, !!state)}">${verdict}</span>`)}
      <div class="wpn-attack" style="${ST.attack}">
        <div class="wpn-total" style="${ST.total(accent)}">${total}</div>
        <div class="wpn-breakdown" style="${ST.breakdown}">
          ${attackDiceHtml(result)}
          <span style="${ST.nowrap}" title="${esc(result.roll.formula)}">${signed(bonus)}</span>
          ${hasAC && CFG.showTargetAC ? `<span class="wpn-sub" style="${ST.sub}; ${ST.nowrap}">vs AC ${ac}</span>` : ""}
        </div>
      </div>
      ${hit ? `
      <button type="button" class="wpn-dmg-btn" style="${ST.button}">
        <i class="fa-solid fa-dice-d20" aria-hidden="true"></i>
        <span class="wpn-btn-label">Roll Damage${crit ? " (critical)" : ""}</span>
      </button>` : ""}
      ${hit && target?.uuid ? `
      <button type="button" class="fm-cond-btn" style="${ST.button}">
        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <span class="wpn-btn-label">Apply Condition</span>
      </button>` : ""}
    </div>`;

  const speaker = speakerFor(actor);
  const rollObj = result.roll;
  const animated = await animateAll([rollObj], chatData({}, chatMode), speaker);
  await ChatMessage.create(messageData({
    speaker,
    content,
    rolls: [rollObj],
    flags: flagsFor({
      "wpn-macro": {
        kind: "attack",
        actorRef: actorRef(actor),
        itemId: weapon.id,
        targetUuid,
        crit,
        hit,
        ...(mode ? { rollMode: mode } : {})
      },
      ...(hit && target?.uuid ? {
        [FM_ID]: {
          conditionTargets: [{ uuid: target.uuid, name: targetToken?.name ?? target.actor?.name ?? "" }],
          conditionSource: weapon.name,
          casterDC: fmSpellDC(actor),
          casterName: actor.name ?? ""
        }
      } : {}),
      ...(opts.slot ? { world: { cmSlot: String(opts.slot) } } : {})
    }, animated)
  }, chatMode));
}

/* --------------------------- multi-target attack -------------------------- */

function multiAttackRowHtml(result, target) {
  const accent = accentFor(result.state);
  const name = esc(target?.token?.name ?? "Target");
  const acText = result.hasAC && CFG.showTargetAC ? `<span>vs AC ${result.ac}</span>` : "";
  const pillText = result.crit
    ? "Crit"
    : result.fumble
      ? "Miss · nat 1"
      : result.hasAC
        ? (result.hit ? "Hit" : "Miss")
        : "No AC";
  return `
      <div class="wpn-mt-row${result.crit ? " wpn-crit" : result.hit ? " wpn-hit" : " wpn-miss"}" style="${ST.attackRow(accent)}">
        <span class="wpn-mt-rowmain" style="${ST.attackRowMain}">
          <span class="wpn-mt-rowname" style="${ST.attackRowName}" title="${name}">${name}</span>
          <span class="wpn-mt-rowdetail" style="${ST.attackRowDetail}">
            ${attackDiceHtml(result)}
            <span style="${ST.nowrap}" title="${esc(result.roll.formula)}">${signed(result.bonus)}</span>
            ${acText}
          </span>
        </span>
        <span class="wpn-mt-rowtotal" style="${ST.rowTotal(accent)}">${result.total}</span>
        <span class="wpn-pill" style="${ST.pill(accent, result.state !== "")}">${pillText}</span>
      </div>`;
}

// Several targets: roll one independent attack against each, one card. Every
// hit target gets its own damage roll when Roll Damage is clicked.
async function rollMultiAttack(actor, weapon, targets, opts = {}, prepared = null) {
  if (CFG.requireTarget && !targets.length) {
    return ui.notifications.warn("Target a token before attacking.");
  }

  const results = [];
  for (const [index, target] of targets.entries()) {
    const roll = await rollForTarget(prepared, index);
    results.push(await resolveAttack(weapon, target, roll));
  }
  const mode = results[0]?.mode ?? "";
  const chatMode = prepared?.chatMode ?? "";
  const hits = results.filter((r) => r.hit);
  const crits = results.filter((r) => r.crit);
  const misses = results.filter((r) => r.state === "wpn-miss");
  const summaryState = crits.length
    ? "wpn-crit"
    : results.some((r) => r.state === "wpn-hit")
      ? "wpn-hit"
      : hits.length
        ? ""
        : "wpn-miss";
  const accent = accentFor(summaryState);

  let summary = crits.length
    ? `${crits.length} crit${crits.length === 1 ? "" : "s"}`
    : hits.length
      ? `${hits.length} hit${hits.length === 1 ? "" : "s"}`
      : "All miss";
  const plainHits = hits.length - crits.length;
  if (crits.length && plainHits > 0) summary += ` · ${plainHits} hit${plainHits === 1 ? "" : "s"}`;
  if (misses.length && (crits.length || hits.length)) {
    summary += ` · ${misses.length} miss${misses.length === 1 ? "" : "es"}`;
  }

  const damageLabel = hits.length === 1
    ? `Roll Damage${hits[0].crit ? " (critical)" : ""}`
    : `Roll Damage for ${hits.length} targets`;

  const content = `
    <div class="wpn-card wpn-multi" style="${ST.card(accent)}">
      ${cardHead(
        weapon,
        `${esc(actor.name)} &rarr; ${results.length} targets${mode ? ` &middot; ${rollModeLabel(mode)}` : ""}`,
        `<span class="wpn-pill" style="${ST.pill(accent, summaryState !== "")}">${summary}</span>`
      )}
      <div class="wpn-rows" style="${ST.rows}">
        ${results.map((r, i) => multiAttackRowHtml(r, targets[i])).join("")}
      </div>
      ${hits.length ? `
      <button type="button" class="wpn-dmg-btn" style="${ST.button}" data-multi="1">
        <i class="fa-solid fa-dice-d20" aria-hidden="true"></i>
        <span class="wpn-btn-label">${damageLabel}</span>
      </button>` : ""}
      ${hits.length ? `
      <button type="button" class="fm-cond-btn" style="${ST.button}">
        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <span class="wpn-btn-label">Apply Condition${hits.length > 1 ? ` to ${hits.length} targets` : ""}</span>
      </button>` : ""}
    </div>`;

  const speaker = speakerFor(actor);
  const rolls = results.map((r) => r.roll);
  const animated = await animateAll(rolls, chatData({}, chatMode), speaker);
  const conditionTargets = results
    .map((r, i) => ({ r, t: targets[i] }))
    .filter(({ r, t }) => r.hit && t?.uuid)
    .map(({ t }) => ({ uuid: t.uuid, name: t.token?.name ?? t.actor?.name ?? "" }));
  await ChatMessage.create(messageData({
    speaker,
    content,
    rolls,
    flags: flagsFor({
      "wpn-macro": {
        kind: "attack",
        actorRef: actorRef(actor),
        itemId: weapon.id,
        multi: true,
        ...(mode ? { rollMode: mode } : {}),
        targets: results.map((r, i) => ({
          targetUuid: targets[i]?.uuid ?? "",
          hit: r.hit,
          crit: r.crit
        }))
      },
      ...(conditionTargets.length ? {
        [FM_ID]: {
          conditionTargets,
          conditionSource: weapon.name,
          casterDC: fmSpellDC(actor),
          casterName: actor.name ?? ""
        }
      } : {}),
      ...(opts.slot ? { world: { cmSlot: String(opts.slot) } } : {})
    }, animated)
  }, chatMode));
}

async function rollAttacks(actor, weapon, targets, opts = {}) {
  // Show the system's Attack Roll dialog once per attack, then use its
  // configured roll for every target (or the plain fallback roll).
  const prepared = await prepareAttackRoll(weapon);
  if (prepared === null) return; // cancelled
  const configured = prepared || null;
  if (targets.length > 1) return rollMultiAttack(actor, weapon, targets, opts, configured);
  return rollAttack(actor, weapon, opts, targets[0] ?? null, configured);
}

/* -------------------------- damage + apply ------------------------------- */

// Applies damage with the system's own API when it exists. Returns a result
// object instead of throwing, so the card can say what happened.
async function applyDamageTo(targetActor, damages, total) {
  try {
    if (typeof targetActor.applyDamage === "function") {
      if (sysAtLeast("3.0.0")) {
        // dnd5e 3.0+: DamageDescription[] so resistances / immunities apply
        await targetActor.applyDamage(damages.map((d) => ({
          value: d.value,
          type: d.type,
          properties: new Set(d.properties ?? [])
        })));
      } else {
        await targetActor.applyDamage(total);       // dnd5e 1.x / 2.x: flat number
      }
    } else {
      const hp = Number(targetActor.system?.attributes?.hp?.value ?? 0);
      await targetActor.update({
        "system.attributes.hp.value": Math.max(0, hp - total)
      });
    }
    return { applied: true, error: null };
  } catch (err) {
    console.warn("wpn-macro | applyDamage failed:", err);
    return { applied: false, error: err };
  }
}

// A player cannot update a creature they do not own. Core has no way to grant
// that temporarily, so the card carries a button for a GM instead of failing.
function canApplyTo(actor) {
  if (!actor) return false;
  return game.user.isGM || actor.isOwner === true;
}

function sanitizeDamages(list) {
  if (!Array.isArray(list)) return [];
  return list.map((d) => ({
    value: Math.max(0, Math.floor(Number(d?.value) || 0)),
    type: String(d?.type ?? ""),
    formula: String(d?.formula ?? ""),
    properties: Array.isArray(d?.properties) ? d.properties.map(String) : []
  }));
}

// Swap the "needs a GM" status line for `blockHtml` and drop the Apply button.
const rewriteApplyBlock = (content, blockHtml) =>
  editContent(content, (root) => {
    root.querySelector(".wpn-status-needs-gm")?.replaceWith(htmlFragment(blockHtml));
    root.querySelector(".wpn-apply-btn")?.remove();
  });

// Multi-target cards carry one status area per hit target.
const setMultiStatusHtml = (content, index, html) =>
  editContent(content, (root) => {
    const el = root.querySelector(`.wpn-mt-status[data-target-index="${index}"]`);
    if (el) el.innerHTML = html;
  });

const removeApplyButton = (content) =>
  editContent(content, (root) => {
    root.querySelector(".wpn-apply-btn")?.remove();
  });

const isPendingTarget = (t) => !t?.applied && !t?.skipped;

const damagePartsHtml = (damages) => `
  <div class="wpn-parts" style="${ST.parts}">
    ${damages.map((d) => `
      <span class="wpn-part" style="${ST.part}" title="${esc(d.formula)}">${d.value}${
        d.type ? ` <span class="wpn-part-type" style="${ST.partType}">${esc(damageTypeLabel(d.type))}</span>` : ""
      } <span class="wpn-part-formula" style="${ST.partFormula}">${esc(d.formula)}</span></span>`).join("")}
  </div>`;

function multiTargetStatus({ actor, total, applied, needsGM, missing }) {
  if (missing || !actor) {
    return statusBlock("bad", "fa-triangle-exclamation", "That target no longer exists.");
  }
  if (!CFG.autoApplyDamage) {
    return statusBlock("muted", "fa-circle-info", "Automatic application is disabled.");
  }
  if (needsGM) {
    return statusBlock(
      "muted",
      "fa-user-shield",
      `<strong>${esc(actor.name)}</strong> is not yours to change. A GM can apply this damage.`,
      "wpn-status-needs-gm"
    );
  }
  if (applied) {
    return statusBlock(
      "ok",
      "fa-circle-check",
      `Applied <strong>${total}</strong> to <strong>${esc(actor.name)}</strong>.`
    ) + hpBar(actor);
  }
  return statusBlock(
    "bad",
    "fa-triangle-exclamation",
    `Could not apply damage to <strong>${esc(actor.name)}</strong> (permission?).`
  );
}

// GM-side of a multi-target damage card: apply every pending target in one
// click. Each target is claimed in the flags before its damage is applied, so
// a reload or second click can never apply the same target twice.
async function applyMultiDamageCard(btn, message, data) {
  const labelEl = btn.querySelector(".wpn-btn-label") ?? btn;
  const originalText = labelEl.textContent;
  const reset = () => {
    btn.disabled = false;
    labelEl.textContent = originalText;
  };

  const targets = data.targets.map((t) => ({ ...t }));
  const pendingIdx = targets.map((t, i) => (isPendingTarget(t) ? i : -1)).filter((i) => i >= 0);
  if (!pendingIdx.length) {
    ui.notifications.warn("That damage was already applied.");
    btn.disabled = true;
    return;
  }

  // The card was written by a player; only trust numbers backed by its dice.
  const allDamages = targets.flatMap((t) => sanitizeDamages(t.damages));
  const rollTotals = (message.rolls ?? []).map((r) => Math.max(0, Math.floor(Number(r?.total) || 0)));
  const matches = allDamages.length > 0
    && allDamages.length === rollTotals.length
    && allDamages.every((d, i) => d.value === rollTotals[i]);
  if (!matches) {
    ui.notifications.error("The damage on this card does not match its dice; not applied.");
    return;
  }

  const author = message.author ?? message.user ?? null;
  const attacker = resolveActor(data.actorRef);
  if (attacker && author && !attacker.testUserPermission?.(author, "OWNER")) {
    ui.notifications.error("The author of this card does not own the attacker; not applied.");
    return;
  }

  const claimed = targets;
  const now = Date.now();
  const plans = pendingIdx.map((i) => {
    const damages = sanitizeDamages(claimed[i].damages);
    const total = damages.reduce((sum, d) => sum + d.value, 0);
    claimed[i].applied = { at: now, by: game.user.id, total };
    return { i, damages, total, actor: resolveActor(claimed[i].targetUuid) };
  });

  btn.disabled = true;
  labelEl.textContent = "Applying…";

  // Claim the targets first so a second click (or reload) cannot apply again.
  const original = String(message.content ?? "");
  let claimedContent = original;
  for (const plan of plans) {
    claimedContent = setMultiStatusHtml(
      claimedContent,
      plan.i,
      statusBlock("muted", "fa-hourglass-half", "Applying&hellip;")
    );
  }
  try {
    await message.update({ content: claimedContent, "flags.wpn-macro.targets": claimed });
  } catch (err) {
    console.warn("wpn-macro | could not mark the damage card:", err);
    ui.notifications.error(`Damage not applied: ${errText(err)}`);
    reset();
    return;
  }

  const outcomes = [];
  for (const plan of plans) {
    if (!plan.actor) {
      outcomes.push({ plan, ok: false, missing: true, error: null });
      continue;
    }
    const result = await applyDamageTo(plan.actor, plan.damages, plan.total);
    outcomes.push({ plan, ok: result.applied, missing: false, error: result.error });
  }

  let content = claimedContent;
  let appliedCount = 0;
  const finishedAt = Date.now();
  for (const out of outcomes) {
    const { plan } = out;
    if (out.ok) {
      appliedCount++;
      content = setMultiStatusHtml(
        content,
        plan.i,
        statusBlock(
          "ok",
          "fa-circle-check",
          `Applied <strong>${plan.total}</strong> to <strong>${esc(plan.actor.name)}</strong>.`
        ) + hpBar(plan.actor)
      );
    } else if (out.missing) {
      delete claimed[plan.i].applied;
      claimed[plan.i].skipped = { at: finishedAt, by: game.user.id, reason: "missing" };
      content = setMultiStatusHtml(
        content,
        plan.i,
        statusBlock("bad", "fa-triangle-exclamation", "That target no longer exists.")
      );
      ui.notifications.error("A target no longer exists; its damage was not applied.");
    } else {
      delete claimed[plan.i].applied;
      content = setMultiStatusHtml(
        content,
        plan.i,
        statusBlock(
          "bad",
          "fa-triangle-exclamation",
          `Could not apply damage to <strong>${esc(plan.actor.name)}</strong> (permission?).`
        )
      );
      ui.notifications.error(`Damage not applied to ${esc(plan.actor.name)}: ${errText(out.error)}`);
    }
  }

  const remaining = claimed.filter((t) => isPendingTarget(t)).length;
  if (remaining === 0) {
    content = removeApplyButton(content);
  } else {
    content = editContent(content, (root) => {
      const lbl = root.querySelector(".wpn-apply-btn .wpn-btn-label");
      if (lbl) lbl.textContent = `Apply damage to ${remaining} target${remaining === 1 ? "" : "s"}`;
    });
  }

  try {
    await message.update({ content, "flags.wpn-macro.targets": claimed });
  } catch (err) {
    console.warn("wpn-macro | could not update the damage card:", err);
    reset();
    return;
  }

  if (appliedCount) {
    ui.notifications.info(`Applied damage to ${appliedCount} target${appliedCount === 1 ? "" : "s"}.`);
  }
}

// GM-side of the handoff: apply the numbers already rolled by the player.
async function handleApplyButton(btn) {
  const labelEl = btn.querySelector(".wpn-btn-label") ?? btn;
  const originalText = labelEl.textContent;
  const reset = () => {
    btn.disabled = false;
    labelEl.textContent = originalText;
  };

  if (!game.user.isGM) {
    ui.notifications.warn("Only a GM can apply this damage.");
    return;
  }
  const activeGM = game.users?.activeGM ?? null;
  if (activeGM && activeGM.id !== game.user.id) {
    ui.notifications.warn(`Only the active GM (${esc(activeGM.name)}) can apply this damage.`);
    return;
  }

  const message = messageFor(btn);
  const data = message?.flags?.["wpn-macro"];
  if (!message || data?.kind !== "damage") {
    ui.notifications.error(LEGACY_CARD);
    return;
  }
  if (Array.isArray(data.targets)) return applyMultiDamageCard(btn, message, data);

  // Applying twice would double the damage, and chat cards survive reloads.
  if (data.applied) {
    ui.notifications.warn("That damage was already applied.");
    btn.disabled = true;
    return;
  }

  // The card was written by a player; only trust numbers backed by its dice.
  const damages = sanitizeDamages(data.damages);
  const rollTotals = (message.rolls ?? []).map((r) => Math.max(0, Math.floor(Number(r?.total) || 0)));
  const matches = damages.length > 0
    && damages.length === rollTotals.length
    && damages.every((d, i) => d.value === rollTotals[i]);
  if (!matches) {
    ui.notifications.error("The damage on this card does not match its dice; not applied.");
    return;
  }
  const total = damages.reduce((sum, d) => sum + d.value, 0);

  const author = message.author ?? message.user ?? null;
  const attacker = resolveActor(data.actorRef);
  if (attacker && author && !attacker.testUserPermission?.(author, "OWNER")) {
    ui.notifications.error("The author of this card does not own the attacker; not applied.");
    return;
  }

  const targetActor = resolveActor(data.targetUuid);
  if (!targetActor) {
    ui.notifications.error("That target no longer exists.");
    return;
  }

  btn.disabled = true;
  labelEl.textContent = "Applying…";

  // Claim the message first so a second click (or reload) cannot apply again.
  const original = String(message.content ?? "");
  try {
    await message.update({
      content: rewriteApplyBlock(original, statusBlock("muted", "fa-hourglass-half", "Applying&hellip;")),
      "flags.wpn-macro.applied": { at: Date.now(), by: game.user.id, total }
    });
  } catch (err) {
    console.warn("wpn-macro | could not mark the message:", err);
    ui.notifications.error(`Damage not applied: ${errText(err)}`);
    reset();
    return;
  }

  const result = await applyDamageTo(targetActor, damages, total);
  if (!result.applied) {
    try {
      await message.update({ content: original, "flags.wpn-macro.-=applied": null });
    } catch (err) {
      console.error("wpn-macro | could not roll back the applied flag:", err);
    }
    ui.notifications.error(`Damage not applied: ${errText(result.error)}`);
    reset();
    return;
  }

  const appliedBlock = statusBlock(
    "ok",
    "fa-circle-check",
    `Applied <strong>${total}</strong> to <strong>${esc(targetActor.name)}</strong>.`
  ) + hpBar(targetActor);
  try {
    await message.update({ content: rewriteApplyBlock(original, appliedBlock) });
  } catch (err) {
    console.warn("wpn-macro | could not update the card text:", err);
  }

  ui.notifications.info(`Applied ${total} to ${esc(targetActor.name)}.`);
}

// Replace the attack card's Roll Damage button with a note once damage is rolled.
const markDamageRolled = (content) =>
  editContent(content, (root) => {
    root.querySelector("button.wpn-dmg-btn:not(.wpn-apply-btn)")
      ?.replaceWith(htmlFragment(statusBlock("muted", "fa-dice-d20", "Damage rolled.")));
  });

async function handleDamageButton(btn) {
  const labelEl = btn.querySelector(".wpn-btn-label") ?? btn;
  const originalText = labelEl.textContent;
  const reset = () => {
    btn.disabled = false;
    labelEl.textContent = originalText;
  };

  const message = messageFor(btn);
  const data = message?.flags?.["wpn-macro"];
  if (!message || data?.kind !== "attack") {
    ui.notifications.error(LEGACY_CARD);
    return;
  }
  if (data.damageRolled) {
    ui.notifications.warn("Damage for this attack was already rolled.");
    btn.disabled = true;
    return;
  }
  if (Array.isArray(data.targets)) return handleMultiDamageButton(btn, message, data);

  const actor = resolveActor(data.actorRef);
  const weapon = weaponById(actor, data.itemId);
  if (!actor || !weapon) {
    ui.notifications.error("That actor or weapon no longer exists.");
    return;
  }
  if (!actor.isOwner) {
    ui.notifications.warn(`Only an owner of ${esc(actor.name)} can roll this damage.`);
    return;
  }
  if (message.canUserModify && !message.canUserModify(game.user, "update")) {
    ui.notifications.warn("Only the player who rolled the attack, or a GM, can roll its damage.");
    return;
  }

  const crit = data.crit === true;
  const { parts, critBonus } = damageParts(weapon);
  if (!parts.length) {
    ui.notifications.error(`${esc(weapon.name)} has no damage formula.`);
    return;
  }

  btn.disabled = true;
  labelEl.textContent = "Rolling…";

  // Claim the attack first: a reload or a second client cannot roll it again.
  const original = String(message.content ?? "");
  try {
    await message.update({
      content: markDamageRolled(original),
      "flags.wpn-macro.damageRolled": { at: Date.now(), by: game.user.id }
    });
  } catch (err) {
    console.warn("wpn-macro | could not mark the attack card:", err);
    ui.notifications.error(`Damage not rolled: ${errText(err)}`);
    reset();
    return;
  }
  const unclaim = async () => {
    try {
      await message.update({ content: original, "flags.wpn-macro.-=damageRolled": null });
    } catch (err) {
      console.error("wpn-macro | could not roll back damageRolled:", err);
    }
  };

  try {
    const damages = [];
    const rolls = [];
    for (const [i, part] of parts.entries()) {
      let formula = crit ? doubleDice(part.formula) : part.formula;
      if (crit && i === 0 && critBonus) formula = `${formula} + ${critBonus}`;
      let roll;
      try {
        roll = await evaluateRoll(new Roll(formula));
      } catch (err) {
        console.warn("wpn-macro | bad damage formula:", formula, err);
        continue;
      }
      // Damage never goes below 0 (a negative part would heal in applyDamage).
      damages.push({
        value: Math.max(0, Math.floor(roll.total)),
        type: part.type,
        formula: roll.formula,
        properties: part.properties ?? []
      });
      rolls.push(roll);
    }

    if (!damages.length) {
      ui.notifications.error(`${esc(weapon.name)} could not be rolled.`);
      await unclaim();
      return;
    }

    const totalDamage = damages.reduce((sum, d) => sum + d.value, 0);

    const speaker = speakerFor(actor);
    const mode = chatData({});
    const animated = await animateAll(rolls, mode, speaker);   // 3D dice first, then the result card

    const targetActor = resolveActor(data.targetUuid);

    let applied = false;
    let failure = null;
    let needsGM = false;

    if (targetActor && CFG.autoApplyDamage) {
      if (!canApplyTo(targetActor)) {
        // Roll stands; a GM finishes the job from the card.
        needsGM = true;
      } else {
        const result = await applyDamageTo(targetActor, damages, totalDamage);
        applied = result.applied;
        failure = result.error;
      }
    }

    let status;
    if (!targetActor) {
      status = statusBlock("muted", "fa-circle-info", "No target &mdash; damage rolled but not applied.");
    } else if (!CFG.autoApplyDamage) {
      status = statusBlock("muted", "fa-circle-info", "Automatic application is disabled.");
    } else if (needsGM) {
      status = statusBlock(
        "muted",
        "fa-user-shield",
        `<strong>${esc(targetActor.name)}</strong> is not yours to change.`
          + " A GM can apply this damage with the button below.",
        "wpn-status-needs-gm"
      );
    } else if (applied) {
      status = statusBlock(
        "ok",
        "fa-circle-check",
        `Applied <strong>${totalDamage}</strong> to <strong>${esc(targetActor.name)}</strong>.`
      ) + hpBar(targetActor);
    } else {
      status = statusBlock(
        "bad",
        "fa-triangle-exclamation",
        `Could not apply damage to <strong>${esc(targetActor.name)}</strong> (permission?).`
      );
    }

    const wpnFlags = {
      kind: "damage",
      actorRef: actorRef(actor),
      itemId: weapon.id,
      targetUuid: data.targetUuid ?? "",
      attackMessage: message.id,
      crit,
      damages,
      total: totalDamage,
      ...(applied ? { applied: { at: Date.now(), by: game.user.id, total: totalDamage } } : {})
    };

    const accent = crit ? COLORS.crit : COLORS.accent;
    await ChatMessage.create(messageData({
      speaker,
      content: `
        <div class="wpn-card" style="${ST.card(accent)}">
          ${cardHead(weapon, `Damage${crit ? " &middot; critical" : ""} &middot; ${esc(actor.name)}`)}
          <div class="wpn-damage-total" style="${ST.damageTotal(accent)}">${totalDamage}</div>
          <div class="wpn-parts" style="${ST.parts}">
            ${damages.map((d) => `
              <span class="wpn-part" style="${ST.part}" title="${esc(d.formula)}">${d.value}${
                d.type ? ` <span class="wpn-part-type" style="${ST.partType}">${esc(damageTypeLabel(d.type))}</span>` : ""
              } <span class="wpn-part-formula" style="${ST.partFormula}">${esc(d.formula)}</span></span>`).join("")}
          </div>
          ${status}
          ${needsGM ? `
          <button type="button" class="wpn-dmg-btn wpn-apply-btn" style="${ST.button}"
            data-apply="1"
            title="Only the active GM can apply this damage">
            <i class="fa-solid fa-user-shield" aria-hidden="true"></i>
            <span class="wpn-btn-label">Apply ${totalDamage} to ${esc(targetActor.name)}</span>
          </button>` : ""}
        </div>`,
      rolls,
      flags: flagsFor({ "wpn-macro": wpnFlags }, animated)
    }));

    if (failure) ui.notifications.error(`Damage not applied: ${errText(failure)}`);
  } catch (err) {
    await unclaim();
    throw err;
  }
}

// Roll Damage for a multi-target attack: one independent damage roll per hit
// target (criticals doubled for the targets that crit), then one card listing
// every target. Targets the roller owns are applied at once; the others wait
// for the active GM's Apply button, exactly like a single-target damage card.
async function handleMultiDamageButton(btn, message, data) {
  const labelEl = btn.querySelector(".wpn-btn-label") ?? btn;
  const originalText = labelEl.textContent;
  const reset = () => {
    btn.disabled = false;
    labelEl.textContent = originalText;
  };

  const actor = resolveActor(data.actorRef);
  const weapon = weaponById(actor, data.itemId);
  if (!actor || !weapon) {
    ui.notifications.error("That actor or weapon no longer exists.");
    return;
  }
  if (!actor.isOwner) {
    ui.notifications.warn(`Only an owner of ${esc(actor.name)} can roll this damage.`);
    return;
  }
  if (message.canUserModify && !message.canUserModify(game.user, "update")) {
    ui.notifications.warn("Only the player who rolled the attack, or a GM, can roll its damage.");
    return;
  }

  const hitTargets = data.targets.filter((t) => t?.hit);
  if (!hitTargets.length) {
    ui.notifications.warn("This attack hit no targets.");
    btn.disabled = true;
    return;
  }

  const { parts, critBonus } = damageParts(weapon);
  if (!parts.length) {
    ui.notifications.error(`${esc(weapon.name)} has no damage formula.`);
    return;
  }

  btn.disabled = true;
  labelEl.textContent = "Rolling…";

  // Claim the attack first: a reload or a second client cannot roll it again.
  const original = String(message.content ?? "");
  try {
    await message.update({
      content: markDamageRolled(original),
      "flags.wpn-macro.damageRolled": { at: Date.now(), by: game.user.id }
    });
  } catch (err) {
    console.warn("wpn-macro | could not mark the attack card:", err);
    ui.notifications.error(`Damage not rolled: ${errText(err)}`);
    reset();
    return;
  }
  const unclaim = async () => {
    try {
      await message.update({ content: original, "flags.wpn-macro.-=damageRolled": null });
    } catch (err) {
      console.error("wpn-macro | could not roll back damageRolled:", err);
    }
  };

  try {
    const rolled = [];
    const rolls = [];
    for (const target of hitTargets) {
      const crit = target.crit === true;
      const damages = [];
      for (const [i, part] of parts.entries()) {
        let formula = crit ? doubleDice(part.formula) : part.formula;
        if (crit && i === 0 && critBonus) formula = `${formula} + ${critBonus}`;
        let roll;
        try {
          roll = await evaluateRoll(new Roll(formula));
        } catch (err) {
          console.warn("wpn-macro | bad damage formula:", formula, err);
          continue;
        }
        // Damage never goes below 0 (a negative part would heal in applyDamage).
        damages.push({
          value: Math.max(0, Math.floor(roll.total)),
          type: part.type,
          formula: roll.formula,
          properties: part.properties ?? []
        });
        rolls.push(roll);
      }
      if (!damages.length) {
        ui.notifications.error(`${esc(weapon.name)} could not be rolled.`);
        await unclaim();
        return;
      }
      rolled.push({
        targetUuid: target.targetUuid ?? "",
        crit,
        damages,
        total: damages.reduce((sum, d) => sum + d.value, 0)
      });
    }

    const speaker = speakerFor(actor);
    const mode = chatData({});
    const animated = await animateAll(rolls, mode, speaker);   // 3D dice first, then the result card

    const wpnTargets = [];
    const blocks = [];
    let needsGMCount = 0;
    let failure = null;

    for (const [index, t] of rolled.entries()) {
      const targetActor = resolveActor(t.targetUuid);

      let applied = false;
      let needsGM = false;
      if (targetActor && CFG.autoApplyDamage) {
        if (!canApplyTo(targetActor)) {
          // Roll stands; a GM finishes the job from the card.
          needsGM = true;
          needsGMCount++;
        } else {
          const result = await applyDamageTo(targetActor, t.damages, t.total);
          applied = result.applied;
          if (!result.applied) failure = result.error;
        }
      }

      wpnTargets.push({
        targetUuid: t.targetUuid,
        crit: t.crit,
        damages: t.damages,
        total: t.total,
        ...(applied ? { applied: { at: Date.now(), by: game.user.id, total: t.total } } : {})
      });

      const status = multiTargetStatus({
        actor: targetActor,
        total: t.total,
        applied,
        needsGM,
        missing: !targetActor
      });
      const accent = t.crit ? COLORS.crit : COLORS.accent;
      blocks.push(`
        <div class="wpn-mt-dmg" style="${ST.dmgBlock(accent)}">
          <div class="wpn-mt-dmg-head" style="${ST.dmgBlockHead}">
            <span class="wpn-mt-dmg-name" style="${ST.dmgBlockName}">${esc(targetActor?.name ?? "Target")}${
              t.crit ? `<span class="wpn-mt-crit" style="${ST.dmgBlockCrit}">critical</span>` : ""
            }</span>
            <span class="wpn-mt-dmg-total" style="${ST.rowTotal(accent)}">${t.total}</span>
          </div>
          ${damagePartsHtml(t.damages)}
          <div class="wpn-mt-status" data-target-index="${index}">${status}</div>
        </div>`);
    }

    const anyCrit = rolled.some((t) => t.crit);
    const accent = anyCrit ? COLORS.crit : COLORS.accent;
    const n = rolled.length;

    const wpnFlags = {
      kind: "damage",
      actorRef: actorRef(actor),
      itemId: weapon.id,
      attackMessage: message.id,
      multi: true,
      targets: wpnTargets
    };

    await ChatMessage.create(messageData({
      speaker,
      content: `
        <div class="wpn-card wpn-multi" style="${ST.card(accent)}">
          ${cardHead(weapon, `Damage &middot; ${esc(actor.name)} &rarr; ${n} target${n === 1 ? "" : "s"}`)}
          ${blocks.join("")}
          ${needsGMCount ? `
          <button type="button" class="wpn-dmg-btn wpn-apply-btn" style="${ST.button}"
            data-apply="1" data-multi="1"
            title="Only the active GM can apply this damage">
            <i class="fa-solid fa-user-shield" aria-hidden="true"></i>
            <span class="wpn-btn-label">Apply damage to ${needsGMCount} target${needsGMCount === 1 ? "" : "s"}</span>
          </button>` : ""}
        </div>`,
      rolls,
      flags: flagsFor({ "wpn-macro": wpnFlags }, animated)
    }));

    if (failure) ui.notifications.error(`Damage not applied: ${errText(failure)}`);
  } catch (err) {
    await unclaim();
    throw err;
  }
}

/* --------------------------- weapon picker ------------------------------- */

function closeDialogFor(el) {
  const apps = [
    ...Object.values(ui.windows ?? {}),                          // V1 applications
    ...(foundry.applications?.instances?.values?.() ?? [])       // ApplicationV2 (v12+)
  ];
  const app = apps.find((w) => {
    const root = w.element instanceof HTMLElement ? w.element : w.element?.[0] ?? null;
    return root?.contains?.(el);
  });
  app?.close?.();
}

async function handleWeaponRow(btn) {
  if (btn.dataset.busy === "1") return;
  const actor = resolveActor(btn.dataset.actorRef);
  const weapon = weaponById(actor, btn.dataset.weaponId);
  if (!actor || !weapon) {
    return ui.notifications.error("That actor or weapon no longer exists.");
  }
  const targets = activeTargets();
  if (CFG.requireTarget && !targets.length) {
    return ui.notifications.warn("Target a token before attacking.");
  }

  btn.dataset.busy = "1";
  try {
    if (CFG.closeOnAttack) closeDialogFor(btn);
    await rollAttacks(actor, weapon, targets, { slot: btn.dataset.cmSlot || "" });
  } finally {
    delete btn.dataset.busy;
  }
}

// Handlers never reject: errors are logged and shown, so a listener installed
// by an older copy of this macro does not produce unhandled rejections either.
const safely = (fn) => (...args) =>
  Promise.resolve()
    .then(() => fn(...args))
    .catch((err) => {
      console.error("wpn-macro |", err);
      ui.notifications.error(`Weapon macro: ${errText(err)}`);
    });

// Delegated listeners: registered once per page load, but they look the handlers
// up on `game` at click time. Re-running the macro after editing it therefore
// swaps in the new handlers instead of leaving old closures bound to the UI.
// The key is versioned so a session that ran an older copy of this macro still
// picks up the newer listeners without needing a reload.
const LISTENER_KEY = "__wpnClickListenerV2";
if (!game[LISTENER_KEY]) {
  game[LISTENER_KEY] = true;
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const run = (handler, el) => {
      Promise.resolve(handler?.(el)).catch((err) => console.error("wpn-macro |", err));
    };

    const dmgBtn = target.closest("button.wpn-dmg-btn");
    if (dmgBtn && !dmgBtn.disabled) {
      event.preventDefault();
      event.stopPropagation();
      if (dmgBtn.dataset.apply === "1") run(game.__wpnApplyHandler, dmgBtn);
      else run(game.__wpnDamageHandler, dmgBtn);
      return;
    }

    const row = target.closest("button.wpn-row[data-weapon-id]");
    if (row) {
      event.preventDefault();
      event.stopPropagation();
      run(game.__wpnAttackHandler, row);
    }
  });
}
game.__wpnDamageHandler = safely(handleDamageButton);
game.__wpnApplyHandler = safely(handleApplyButton);
game.__wpnAttackHandler = safely(handleWeaponRow);

ensureStyle("wpn-macro-card-style", cardHoverStyle);
installDsnSkipFallback();

// The Foundry Macros module loads this script in arm-only mode at startup
// (game.__wpnArmOnly) so the card buttons (including the GM Apply button) work
// without running this macro first in the session. Stop before the picker.
if (game.__wpnArmOnly) return;

/* ------------------------------- main ------------------------------------ */

// Combat master publishes the actor it is showing (valid for 5 seconds) and
// selects its token, so a macro launched from that window attacks with the same
// creature the window names. Without the hint this behaves exactly like the
// standalone macro.
function combatMasterHint() {
  const hint = game.__combatMasterActor;
  return hint && Date.now() - (hint.at ?? 0) < 5000 ? hint : null;
}

function combatMasterActor(hint) {
  if (!hint) return null;
  const doc = uuidSync(hint.tokenUuid)?.actor ?? uuidSync(hint.actorUuid);
  return doc?.documentName === "Actor" ? doc : null;
}

const cmHint = combatMasterHint();
const actor = combatMasterActor(cmHint)
  ?? canvas?.tokens?.controlled?.[0]?.actor
  ?? game.user.character
  ?? null;
if (!actor) {
  return ui.notifications.warn("Select a token (or assign yourself a character) first.");
}

// Combat master's Available panel can ask for one weapon ({ itemId }) and the
// slot the attack spends ({ slot }). Both are one-shot: cleared here so a
// hotbar run inside the same 5 seconds does not repeat them.
const presetSlot = cmHint?.slot ? String(cmHint.slot) : "";
const presetWeapon = cmHint?.itemId ? weaponById(actor, cmHint.itemId) : null;
if (cmHint) {
  delete cmHint.itemId;
  delete cmHint.slot;
}
if (presetWeapon?.type === "weapon") {
  await rollAttacks(actor, presetWeapon, activeTargets(), { slot: presetSlot });
  return;
}

const isReady = (i) => i.system?.equipped === true || alwaysAvailableWeapon(i) || i.builtIn === true;
const weapons = actor.items
  .filter((i) => i.type === "weapon")
  .filter((i) => (CFG.onlyEquipped ? isReady(i) : true))
  .concat(actor.items.some((i) => isUnarmedItem(i)) ? [] : [builtInUnarmed(actor)])
  .concat(hasMartialArts(actor) ? [builtInUnarmed(actor, MARTIAL_ARTS_ID, "Martial Arts Strike")] : [])
  .sort((a, b) => {
    // Equipped weapons first, then alphabetical.
    const equipped = Number(isReady(b)) - Number(isReady(a));
    return equipped || a.name.localeCompare(b.name);
  });

if (!weapons.length) {
  return ui.notifications.warn(`${esc(actor.name)} has no weapons.`);
}

const targets = activeTargets();
const targetEntries = targets.map((t) => ({ ...t, ctx: rangeContext(actor, t.token) }));
const singleCtx = targetEntries[0]?.ctx ?? null;

const distanceBadgeFor = (ctx) => ctx
  ? ` <span class="wpn-ac" title="Distance between the closest squares">${
      Math.round(ctx.distance * 10) / 10} ${esc(ctx.units)}</span>`
  : "";

const targetChip = (t, ctx) => `
        <span class="wpn-target-chip" title="${esc(t.token.name)}">${esc(t.token.name)}${
          t.hasAC && CFG.showTargetAC ? ` <span class="wpn-ac">AC ${t.ac}</span>` : ""
        }${distanceBadgeFor(ctx)}</span>`;

const targetRow = targets.length === 0
  ? `<span class="wpn-target wpn-target-none"><i class="fa-solid fa-crosshairs" aria-hidden="true"></i>
       No target selected &mdash; hit/miss cannot be determined</span>`
  : targets.length === 1
    ? `<span class="wpn-target"><i class="fa-solid fa-crosshairs" aria-hidden="true"></i>
       ${esc(targets[0].token.name)}${targets[0].hasAC && CFG.showTargetAC ? ` <span class="wpn-ac">AC ${targets[0].ac}</span>` : ""}${distanceBadgeFor(singleCtx)}</span>`
    : `<span class="wpn-target wpn-target-many"><i class="fa-solid fa-crosshairs" aria-hidden="true"></i>
       <span class="wpn-target-count">Targets (${targets.length})</span>${
         targets.map((t, i) => targetChip(t, targetEntries[i].ctx)).join("")
       }</span>`;

const attackerRef = actorRef(actor);

const rows = weapons.map((w) => {
  const { parts } = damageParts(w);
  const type = parts[0]?.type ?? "";
  const stowed = w.system?.equipped === false && !alwaysAvailableWeapon(w);
  const range = weaponRange(w);
  const summary = summarizeRangeVerdicts(
    range,
    targetEntries.map((e) => ({ token: e.token, ctx: e.ctx, verdict: rangeVerdict(range, e.ctx) }))
  );
  const rangeTag = summary
    ? `<span class="wpn-tag wpn-tag-${summary.state}" title="${esc(summary.tip)}">${esc(summary.text)}</span>`
    : "";
  return `
    <button type="button" class="wpn-row${stowed ? " wpn-stowed" : ""}${summary ? ` wpn-range-${summary.state}` : ""}"
            data-actor-ref="${esc(attackerRef)}" data-weapon-id="${esc(w.id)}"
            data-cm-slot="${esc(presetSlot)}">
      <img class="wpn-icon" src="${esc(weaponIcon(w))}" alt="" />
      <span class="wpn-row-main">
        <span class="wpn-row-name" title="${esc(w.name)}">${esc(w.name)}</span>
        <span class="wpn-row-tags">
          ${rangeTag}
          ${type ? `<span class="wpn-tag">${esc(damageTypeLabel(type))}</span>` : ""}
          ${stowed ? `<span class="wpn-tag wpn-tag-muted">Stowed</span>` : ""}
        </span>
      </span>
      <span class="wpn-stat">
        <span class="wpn-stat-label">To Hit</span>
        <span class="wpn-stat-value">${esc(toHitText(w))}</span>
      </span>
      <span class="wpn-stat">
        <span class="wpn-stat-label">Damage</span>
        <span class="wpn-stat-value">${esc(damageText(w, parts))}</span>
      </span>
      <i class="fa-solid fa-dice-d20 wpn-go" aria-hidden="true"></i>
    </button>`;
}).join("");

const dialogStyle = `
  .wpn-weapon-dialog .dialog-content { padding: 8px 10px 4px; }
  .wpn-weapon-dialog .dialog-buttons { flex: 0 0 auto; padding-top: 4px; }

  .wpn-dialog { display: flex; flex-direction: column; gap: 8px; }

  .wpn-dialog-head {
    display: flex; align-items: center; gap: 10px;
    padding-bottom: 8px; border-bottom: 1px solid rgba(0, 0, 0, .12);
  }
  .wpn-portrait {
    width: 40px; height: 40px; flex: 0 0 40px; object-fit: cover;
    border: 1px solid rgba(0, 0, 0, .2); border-radius: 5px;
    background: rgba(0, 0, 0, .05);
  }
  .wpn-actor { font-size: 1.05em; font-weight: 700; line-height: 1.2; }
  .wpn-target-row {
    display: flex; align-items: center; flex-wrap: wrap; gap: 5px;
    margin-top: 2px; font-size: .85em;
  }
  .wpn-target { display: inline-flex; align-items: center; gap: 5px; opacity: .8; }
  .wpn-target i { opacity: .7; }
  .wpn-target-none { color: #b42318; opacity: 1; }
  .wpn-target-many {
    display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
    max-height: 72px; overflow-y: auto; opacity: 1;
  }
  .wpn-target-many > i { opacity: .7; }
  .wpn-target-count { font-weight: 700; margin-right: 1px; }
  .wpn-target-chip {
    display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
    padding: 1px 6px; border-radius: 3px; background: rgba(0, 0, 0, .06);
  }
  .wpn-ac {
    padding: 0 5px; border-radius: 3px; background: rgba(0, 0, 0, .07);
    font-weight: 600; font-variant-numeric: tabular-nums;
  }

  .wpn-list {
    display: flex; flex-direction: column; gap: 2px;
    max-height: 42vh; overflow-y: auto; margin: 0 -4px; padding: 0 4px;
  }
  .wpn-row {
    display: grid; grid-template-columns: 32px minmax(0, 1fr) auto auto 16px;
    align-items: center; gap: 8px; width: 100%;
    /* Foundry core gives every <button> height: var(--button-size); rows need
       to grow with their two lines of content or icons overlap the text. */
    height: auto; min-height: 0; line-height: 1.2;
    padding: 5px 6px;
    font-family: inherit; font-size: inherit; text-align: left;
    color: inherit; background: transparent; cursor: pointer;
    border: 1px solid transparent; border-radius: 4px;
    transition: background .1s ease, border-color .1s ease;
  }
  .wpn-row:hover { background: rgba(0, 0, 0, .055); border-color: rgba(0, 0, 0, .12); }
  .wpn-row:active { background: rgba(0, 0, 0, .09); }
  .wpn-row:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }

  .wpn-icon {
    width: 32px; height: 32px; object-fit: cover; border-radius: 4px;
    border: 1px solid rgba(0, 0, 0, .15); background: rgba(0, 0, 0, .05);
  }
  .wpn-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .wpn-row-name {
    font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .wpn-row-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .wpn-tag {
    padding: 0 5px; border-radius: 999px;
    font-size: .72em; background: rgba(0, 0, 0, .07); opacity: .8;
  }
  .wpn-tag-muted { font-style: italic; }
  .wpn-stowed .wpn-row-name { opacity: .72; }

  .wpn-tag-ok { background: rgba(26, 127, 55, .16); color: #1a7f37; font-weight: 600; opacity: 1; }
  .wpn-tag-disadv { background: rgba(148, 102, 13, .16); color: #94660d; font-weight: 600; opacity: 1; }
  .wpn-tag-out { background: rgba(180, 35, 24, .12); color: #b42318; font-weight: 600; opacity: 1; }
  .wpn-row.wpn-range-ok {
    background: rgba(26, 127, 55, .07); border-color: rgba(26, 127, 55, .4);
    box-shadow: inset 3px 0 0 #1a7f37;
  }
  .wpn-row.wpn-range-ok:hover { background: rgba(26, 127, 55, .13); border-color: rgba(26, 127, 55, .55); }
  .wpn-row.wpn-range-disadv { box-shadow: inset 3px 0 0 #94660d; }
  .wpn-row.wpn-range-out { opacity: .55; }
  .wpn-row.wpn-range-out:hover, .wpn-row.wpn-range-out:focus-visible { opacity: .85; }

  .wpn-stat { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.15; }
  .wpn-stat-label {
    font-size: .68em; text-transform: uppercase; letter-spacing: .05em; opacity: .55;
  }
  .wpn-stat-value { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }

  .wpn-go { opacity: .35; transition: opacity .1s ease; }
  .wpn-row:hover .wpn-go { opacity: .9; }

  .wpn-hint {
    display: flex; align-items: center; gap: 5px;
    margin: 0; font-size: .8em; opacity: .65;
  }
`;

ensureStyle("wpn-macro-dialog-style", dialogStyle);

const dialogTitle = `Attack with ${actor.name}`;
const dialogContent = `
    <div class="wpn-dialog">
      <header class="wpn-dialog-head">
        <img class="wpn-portrait" src="${esc(actor.img ?? "icons/svg/mystery-man.svg")}" alt="" />
        <div>
          <div class="wpn-actor">${esc(actor.name)}</div>
          <div class="wpn-target-row">${targetRow}</div>
        </div>
      </header>
      <div class="wpn-list">${rows}</div>
      <p class="wpn-hint">
        <i class="fa-solid fa-hand-pointer" aria-hidden="true"></i>
        ${targets.length > 1
          ? `Pick a weapon to roll one attack against each of the ${targets.length} targets.`
          : "Pick a weapon to roll the attack."}
      </p>
    </div>`;

// Enter on a focused row attacks. Handling it on the row (and stopping it there)
// keeps the dialog's own Enter handling from submitting or closing the window.
function bindRows(root) {
  root?.querySelectorAll?.("button.wpn-row").forEach((row, i) => {
    // Re-assert the row data in case the dialog content was sanitized.
    row.dataset.actorRef ||= attackerRef;
    row.dataset.weaponId ||= weapons[i]?.id ?? "";
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      game.__wpnAttackHandler?.(row);
    });
  });
}

const DialogV2 = foundry.applications?.api?.DialogV2;
if (DialogV2) {
  // v13+ cleans string content with cleanHTML; an attribute-less <div> is used
  // as-is. v12 only accepts a string (and does not clean it).
  let content = dialogContent;
  if (FOUNDRY_GEN >= 13) {
    content = document.createElement("div");
    content.innerHTML = dialogContent;
  }
  const dialog = new DialogV2({
    window: { title: esc(dialogTitle), resizable: true },
    position: { width: 640 },
    classes: ["wpn-weapon-dialog"],
    content,
    buttons: [{ action: "close", label: "Close", default: true }],
    rejectClose: false
  });
  Promise.resolve(dialog.render({ force: true }))
    .then(() => {
      const root = dialog.element;
      // Show the title as plain text regardless of how the frame renders it.
      const heading = dialog.window?.title ?? root?.querySelector?.(".window-title");
      if (heading) heading.textContent = dialogTitle;
      bindRows(root);
    })
    .catch((err) => console.error("wpn-macro | weapon dialog failed:", err));
} else {
  new Dialog({
    // The V1 window header escapes the title itself.
    title: dialogTitle,
    content: dialogContent,
    buttons: {
      close: { label: "Close" }
    },
    // V1 Dialog turns Enter inside the window into a dialog-button submit, which
    // swallows the row's native click; handle Enter on the rows before it does.
    render: (html) => bindRows(html instanceof HTMLElement ? html : html?.[0]),
    close: () => {}
  }, {
    classes: ["dialog", "wpn-weapon-dialog"],
    width: 640,
    resizable: true
  }).render(true);
}
