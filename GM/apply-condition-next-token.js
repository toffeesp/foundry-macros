// Foundry VTT macro (Script type) - apply a condition to the next token you click.
//
// Run the macro, pick a condition from the dropdown, then click any token.
// The condition is added with Actor#toggleStatusEffect(id, { active: true }) on
// v12+ (Token#toggleEffect on v11), so an already-present condition is not
// duplicated.
//
//   • Shift-click removes the condition instead of adding it
//   • Click empty canvas / press Esc / change scene / re-run the macro -> cancel
//   • Tokens without an actor, or whose actor you do not own, are refused
//   • Your token selection is restored after the click
//   • dnd5e Exhaustion is a level (system.attributes.exhaustion), not a toggle:
//     click sets the level picked in the dialog (or +1), Shift-click lowers it by 1
//   • Optional per-turn note: when the condition needs a check or save each
//     turn, pick when (end / start of turn, action, each turn), the save or
//     check and an optional DC. The note is stored on the applied effect as
//     flags.world.conditionNote and shown by Combat master next to
//     the condition (and announced when that creature's turn starts / ends).
//   • Uses DialogV2 on v12+ and the classic Dialog on v11; re-running the macro
//     while the dialog is open closes it
(async () => {
  var KEY = "__nextTokenCondition";

  // Re-running the macro while it is open or armed cancels it.
  if (game[KEY] && game[KEY].cancel) { game[KEY].cancel(); return; }

  if (!canvas || !canvas.ready || !canvas.tokens) {
    return ui.notifications.warn("Open a scene first.");
  }

  if (!canvas.tokens.placeables.length) return ui.notifications.warn("This scene has no tokens.");

  const esc = (v) => { const s = String(v ?? ""); const f = foundry.utils?.escapeHTML; return f ? f(s) : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); };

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






  // dnd5e stores exhaustion as a level; other systems treat it like any status.
  var EXHAUSTION = "exhaustion";
  var isDnd5e = game.system && game.system.id === "dnd5e";
  var exhaustionCfg = isDnd5e && CONFIG.DND5E && CONFIG.DND5E.conditionTypes
    ? CONFIG.DND5E.conditionTypes.exhaustion : null;
  var maxExhaustion = (exhaustionCfg && exhaustionCfg.levels) || 6;

  var effects = (CONFIG.statusEffects || [])
    .filter(function (s) { return s && s.id && s.hud !== false; })
    .map(function (s) {
      return { id: s.id, name: game.i18n.localize(s.name || s.label || s.id) };
    });
  if (isDnd5e && !effects.some(function (e) { return e.id === EXHAUSTION; })) {
    effects.push({
      id: EXHAUSTION,
      name: game.i18n.localize((exhaustionCfg && (exhaustionCfg.name || exhaustionCfg.label)) || "Exhaustion")
    });
  }
  effects.sort(function (a, b) { return a.name.localeCompare(b.name); });

  if (!effects.length) return ui.notifications.warn("No status effects are configured.");

  var options = effects.map(function (e) {
    return '<option value="' + esc(e.id) + '">' + esc(e.name) + "</option>";
  }).join("");

  var content =
    '<div class="form-group"><label>Condition</label>' +
    '<div class="form-fields"><select name="condition">' + options + "</select></div></div>";

  if (isDnd5e) {
    var levels = '<option value="inc">+1 level</option>';
    for (var lv = 0; lv <= maxExhaustion; lv++) {
      levels += '<option value="' + lv + '">Set to ' + lv + "</option>";
    }
    content +=
      '<div class="form-group"><label>Exhaustion level</label>' +
      '<div class="form-fields"><select name="exhaustion">' + levels + "</select></div>" +
      '<p class="hint">Only used when Exhaustion is picked. Shift-click lowers it by 1.</p></div>';
  }

  // Optional per-turn note shown by Combat master with the condition (for
  // example "End of turn · WIS save · DC 14"). Stored on the applied effect
  // as flags.world.conditionNote.
  var whenOptions = [
    ["none", "No note (condition only)"],
    ["end", "End of its turn"],
    ["start", "Start of its turn"],
    ["action", "Uses its action"],
    ["turn", "Each turn"]
  ].map(function (o) { return '<option value="' + o[0] + '">' + o[1] + "</option>"; }).join("");
  var saveOptions = Object.keys(FM_ABILITY_NAMES).map(function (k) {
    return '<option value="save:' + k + '">' + FM_ABILITY_NAMES[k] + " save</option>";
  }).join("");
  var abilityOptions = Object.keys(FM_ABILITY_NAMES).map(function (k) {
    return '<option value="check:' + k + '">' + FM_ABILITY_NAMES[k] + " check</option>";
  }).join("");
  var skillOptions = Object.keys(FM_SKILL_NAMES).map(function (k) {
    return '<option value="check:' + k + '">' + FM_SKILL_NAMES[k] + " check</option>";
  }).join("");
  content +=
    '<div class="form-group"><label>Per-turn note</label>' +
    '<div class="form-fields"><select name="when">' + whenOptions + "</select></div>" +
    '<p class="hint">Shown in Combat master next to the condition. Ignored for Exhaustion.</p></div>' +
    '<div class="form-group"><label>Check / save</label>' +
    '<div class="form-fields"><select name="roll"><option value="none">None</option>' +
    '<optgroup label="Saving throws">' + saveOptions + "</optgroup>" +
    '<optgroup label="Ability checks">' + abilityOptions + "</optgroup>" +
    '<optgroup label="Skill checks">' + skillOptions + "</optgroup>" +
    "</select></div></div>" +
    '<div class="form-group"><label>DC</label>' +
    '<div class="form-fields"><input type="number" name="dc" min="1" step="1" placeholder="No DC"></div></div>';

  // Claim the slot before the dialog opens, so a re-run while it is open
  // closes the dialog instead of arming a second, uncancellable picker.
  var pendingCancelled = false;
  var picker = null;
  var pending = {
    cancel: function () {
      pendingCancelled = true;
      release();
      if (picker) {
        try { picker.close(); } catch (err) { console.warn("Could not close the condition dialog:", err); }
      }
      ui.notifications.info("Condition picker cancelled.");
    }
  };
  game[KEY] = pending;

  function release() {
    if (game[KEY] === pending) delete game[KEY];
  }

  var result;
  try {
    picker = pickCondition(content);
    result = await picker.promise;
  } catch (err) {
    release();
    throw err;
  }
  if (pendingCancelled) return;
  if (!result || result === "cancel" || !result.condition) { release(); return; }

  var chosen = result.condition;
  var exhaustionMode = result.exhaustion || "inc";
  var effect = effects.find(function (e) { return e.id === chosen; });
  if (!effect) { release(); return ui.notifications.warn("Unknown condition: " + chosen); }
  var note = fmNoteFromPicker(result, { source: "Condition" });

  // The scene may have changed while the dialog was open.
  if (!canvas || !canvas.ready || !canvas.tokens) {
    release();
    return ui.notifications.warn("Open a scene first.");
  }
  var tokens = canvas.tokens.placeables;
  if (!tokens.length) { release(); return ui.notifications.warn("This scene has no tokens."); }

  // Tokens only receive clicks while the Token layer is active.
  if (!canvas.tokens.active) canvas.tokens.activate();

  // ---------------------------------------------------------------------
  // Arm a one-shot "click a token" picker.
  // ---------------------------------------------------------------------
  var bound = [];
  var done = false;
  var view = canvas.app && canvas.app.view ? canvas.app.view : null;
  var oldCursor = view ? view.style.cursor : "";
  var prevControlled = canvas.tokens.controlled.slice();
  var TokenClass = CONFIG.Token && CONFIG.Token.objectClass;

  function cleanup() {
    for (var i = 0; i < bound.length; i++) {
      var l = bound[i];
      if (l[0].off) l[0].off(l[1], l[2]);
      else if (l[0].removeListener) l[0].removeListener(l[1], l[2]);
    }
    bound = [];
    window.removeEventListener("keydown", onKey, true);
    Hooks.off("canvasTearDown", onScene);
    Hooks.off("canvasReady", onScene);
    if (view) view.style.cursor = oldCursor;
    delete game[KEY];
  }

  function stop(message) {
    if (done) return false;
    done = true;
    cleanup();
    if (message) ui.notifications.info(message);
    return true;
  }

  function isTyping(event) {
    var el = event.target;
    return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ""));
  }

  function onKey(event) {
    if (event.key !== "Escape" || isTyping(event)) return;
    event.preventDefault();
    event.stopPropagation();
    stop("Condition picker cancelled.");
  }

  function onScene() { stop(null); }

  // Walk up from the clicked PIXI object to a Token placeable. Looks at the
  // live token list, so tokens created after arming are found too.
  function findToken(event) {
    var live = canvas.tokens ? canvas.tokens.placeables : [];
    var obj = event.target;
    while (obj) {
      if ((TokenClass && obj instanceof TokenClass) || live.indexOf(obj) !== -1) return obj;
      obj = obj.parent;
    }
    return null;
  }

  // Clicking a token also selects it; put the previous selection back after
  // Foundry's own pointerup handler has run.
  function restoreSelection() {
    function restore() {
      try {
        if (!canvas.tokens) return;
        var current = canvas.tokens.controlled;
        var same = current.length === prevControlled.length &&
          prevControlled.every(function (t) { return current.indexOf(t) !== -1; });
        if (same) return;
        canvas.tokens.releaseAll();
        prevControlled.forEach(function (t) {
          if (!t.destroyed && typeof t.control === "function") t.control({ releaseOthers: false });
        });
      } catch (err) {
        console.warn("Could not restore the token selection:", err);
      }
    }

    var timer = null;
    function onUp() {
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      if (timer !== null) clearTimeout(timer);
      timer = null;
      setTimeout(restore, 0);
    }
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    // Fallback in case the pointerup never reaches the window.
    timer = setTimeout(onUp, 1000);
  }

  async function onClick(event) {
    if (event.button > 0) return;

    var token = findToken(event);
    if (!token) { stop("Condition picker cancelled."); return; }
    if (!stop(null)) return;

    restoreSelection();

    if (!token.actor) {
      return ui.notifications.warn(token.name + " has no actor - no condition applied.");
    }
    if (!token.actor.isOwner) {
      return ui.notifications.warn("You do not own " + token.name + " - no condition applied.");
    }

    var remove = event.shiftKey === true;

    if (isDnd5e && effect.id === EXHAUSTION) {
      var current = foundry.utils.getProperty(token.actor, "system.attributes.exhaustion");
      if (typeof current !== "number") {
        return ui.notifications.warn(token.name + " does not track exhaustion - nothing changed.");
      }
      var next;
      if (remove) next = current - 1;
      else if (exhaustionMode === "inc") next = current + 1;
      else next = Number(exhaustionMode);
      next = Math.max(0, Math.min(maxExhaustion, next));
      if (next === current) {
        return ui.notifications.info(token.name + " is already at exhaustion " + current + ".");
      }
      try {
        await token.actor.update({ "system.attributes.exhaustion": next });
        ui.notifications.info(token.name + ": exhaustion " + current + " -> " + next + ".");
      } catch (err) {
        console.error(err);
        ui.notifications.error("Could not change exhaustion - see the console.");
      }
      return;
    }

    try {
      if (remove) {
        if (typeof token.actor.toggleStatusEffect === "function") {
          await token.actor.toggleStatusEffect(effect.id, { active: false });
        } else {
          // v11: no Actor#toggleStatusEffect, use the token's status toggle.
          var status = CONFIG.statusEffects.find(function (s) { return s && s.id === effect.id; });
          await token.toggleEffect(status, { active: false });
        }
      } else {
        // Adds the condition and stores the per-turn note on its effect.
        await fmApplyStatusNow(token.actor, effect.id, note, { source: "Condition" });
      }
      ui.notifications.info(
        (remove ? 'Removed "' : 'Applied "') + effect.name + '" ' +
        (remove ? "from " : "to ") + token.name + (note && !remove ? " — " + fmNoteLabel(note) : "") + "."
      );
    } catch (err) {
      console.error(err);
      ui.notifications.error("Could not apply the condition - see the console.");
    }
  }

  for (var i = 0; i < tokens.length; i++) {
    tokens[i].on("pointerdown", onClick);
    bound.push([tokens[i], "pointerdown", onClick]);
  }
  if (canvas.stage) {
    canvas.stage.on("pointerdown", onClick);
    bound.push([canvas.stage, "pointerdown", onClick]);
  }

  window.addEventListener("keydown", onKey, true);
  Hooks.on("canvasTearDown", onScene);
  Hooks.on("canvasReady", onScene);
  if (view) view.style.cursor = "crosshair";

  game[KEY] = { cancel: function () { stop("Condition picker cancelled."); } };
  var shiftHint = isDnd5e && effect.id === EXHAUSTION ? "Shift-click to lower" : "Shift-click to remove";
  ui.notifications.info('"' + effect.name + '" armed - click a token (' + shiftHint + ", Esc to cancel).");

  // ---------------------------------------------------------------------
  // Dropdown dialog (DialogV2 on v12+, classic Dialog on v11).
  // Returns { promise, close }. The promise resolves to
  // { condition, exhaustion }, "cancel" for the Cancel button, or null if the
  // dialog is closed. close() lets a re-run of the macro dismiss the dialog.
  // ---------------------------------------------------------------------
  function pickCondition(html) {
    var api = foundry.applications && foundry.applications.api;
    var DV2 = api && api.DialogV2;
    var dialog = null;
    var promise;

    if (DV2) {
      promise = new Promise(function (resolve) {
        dialog = new DV2({
          window: { title: "Condition for next token" },
          content: html,
          buttons: [
            {
              action: "ok",
              label: "Arm",
              default: true,
              callback: (ev, button) => {
                var els = button.form.elements;
                return {
                  condition: els.condition.value,
                  exhaustion: els.exhaustion ? els.exhaustion.value : null,
                  when: els.when ? els.when.value : "none",
                  roll: els.roll ? els.roll.value : "none",
                  dc: els.dc ? els.dc.value : ""
                };
              }
            },
            { action: "cancel", label: "Cancel" }
          ],
          submit: function (value) { resolve(value); }
        });
        // Fires after submit too; the promise is already settled by then.
        dialog.addEventListener("close", function () { resolve(null); }, { once: true });
        dialog.render({ force: true });
      });
    } else {
      promise = new Promise(function (resolve) {
        dialog = new Dialog({
          title: "Condition for next token",
          content: html,
          buttons: {
            ok: {
              label: "Arm",
              callback: function (root) {
                var sel = root.find('select[name="condition"]');
                var lvl = root.find('select[name="exhaustion"]');
                var whenSel = root.find('select[name="when"]');
                var rollSel = root.find('select[name="roll"]');
                var dcInput = root.find('input[name="dc"]');
                resolve(sel && sel.length ? {
                  condition: sel.val(),
                  exhaustion: lvl && lvl.length ? lvl.val() : null,
                  when: whenSel && whenSel.length ? whenSel.val() : "none",
                  roll: rollSel && rollSel.length ? rollSel.val() : "none",
                  dc: dcInput && dcInput.length ? dcInput.val() : ""
                } : null);
              }
            },
            cancel: { label: "Cancel", callback: function () { resolve(null); } }
          },
          default: "ok",
          close: function () { resolve(null); }
        });
        dialog.render(true);
      });
    }

    return {
      promise: promise,
      close: function () {
        if (!dialog) return;
        Promise.resolve(dialog.close()).catch(function (err) {
          console.warn("Could not close the condition dialog:", err);
        });
      }
    };
  }
})();
