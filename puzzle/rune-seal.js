/* ============================================================================
   FOUNDRY VTT MACRO — The Drowned Seal (rune puzzle)

   A four-ring rune lock the players can actually turn. Each ring holds six
   runes. The party sets one rune per ring, then presses the seal.

   Setup
     • Create a Script macro named "Rune Seal" and paste this file in.
     • Give players at least Observer permission on the macro so they can run
       it. Anyone who can run a script macro can read its text, so the answer
       is stored as a hash: reading the code does not print the solution.
     • The GM runs the macro once before the players do. That creates the
       journal entry named in CFG.stateJournal, which holds the shared puzzle
       state. Players need Owner on it (the macro sets that) so they can write.
     • To change the answer, run the macro once as GM, then run this in the
       console and paste the four values into CFG.seal (left to right):

           game.__runeSealBuild(["sun", "moon", "wave", "star"])

       Rune ids are the id values in CFG.runes.

   Behaviour
     • Wrong setting: the seal reports how many rings held the right rune at
       the last press, so the table can deduce instead of guessing 1,296
       combinations. Turning a ring afterwards hides the count until the next
       press.
     • Every press is whispered to the GM ("Attempt n: count/4"), so the GM can
       run the cold pulses and the flood.
     • Correct setting: the rings lock, a chat card announces the door, and the
       GM hands out the reward.
     • GM gets a Reset button; players do not.

   State lives in flags.world.runeSeal on the state journal and is shared by
   every client. Each turn writes only its own ring (dials are stored as an
   object keyed by ring index) and each press writes only its own keys, so
   players turning different rings at once do not overwrite each other. Saves
   from older versions, which stored the dials as an array, are converted on
   first run. A player can still edit the state from the console; that is
   acceptable for a table puzzle. Foundry v11 - v14.
   ========================================================================== */

(async () => {
  if (!game?.user) return;

  const CFG = {
    title: "The Drowned Seal",
    width: 460,

    // Journal entry that stores the shared state. Created by the GM's first run.
    stateJournal: "Rune Seal — State",

    // Rune set. This order is only the cycling order on the rings.
    runes: [
      { id: "wave", glyph: "\u224B", name: "Wave" },
      { id: "mountain", glyph: "\u25B2", name: "Mountain" },
      { id: "star", glyph: "\u2736", name: "Star" },
      { id: "sun", glyph: "\u2600", name: "Sun" },
      { id: "moon", glyph: "\u263E", name: "Moon" },
      { id: "flame", glyph: "\u2739", name: "Flame" }
    ],

    salt: "drownedseal",

    // Answer, one hash per ring, left to right: wave, mountain, star, sun.
    seal: ["0x1b45137c", "0x5680f69a", "0xdd8b2a79", "0x24494449"],

    showCorrectCount: true,
    // Level 5+ tables: the first wrong press gives no count at all.
    silentFirstPress: false,
    postToChat: true,
    whisperGM: true,

    flavor:
      "Four stone rings lie flat in a raised dais before a rusted iron door. Each "
      + "ring turns with a grind, one rune on each sitting proud of the stone."
  };

  const FLAG_SCOPE = "world";
  const FLAG_KEY = "runeSeal";
  const DIALOG_KEY = "__runeSealDialog";
  const STYLE_ID = "wpn-rune-seal-styles";

  const esc = (v) => {
    const s = String(v ?? "");
    const f = foundry.utils?.escapeHTML;
    return f
      ? f(s)
      : s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  };

  /* -------------------------------- state --------------------------------- */

  function blankState() {
    return {
      dials: Array.from({ length: CFG.seal.length }, () => 0),
      attempts: 0,
      solved: false,
      lastCount: null,
      moved: false
    };
  }

  // Stored dials are an object keyed by ring index ({ "0": 2, "1": 5, ... }) so
  // that one ring can be written on its own without touching the others.
  // Older saves stored an array; both shapes are read, and the array is
  // converted once by migrateState().
  function dialsToObject(dials) {
    return Object.fromEntries(dials.map((n, i) => [String(i), n]));
  }

  function readDials(raw) {
    const size = CFG.seal.length;
    const source = raw?.dials;
    if (!source || typeof source !== "object") return null;

    const dials = Array.from({ length: size }, (_, i) => {
      const n = Array.isArray(source) ? source[i] : source[String(i)];
      return Number.isInteger(n) ? n : 0;
    });

    if (Array.isArray(source) && source.length !== size) return null;
    return dials;
  }

  function storedState(st) {
    return { ...st, dials: dialsToObject(st.dials) };
  }

  function readState(journal) {
    const raw = journal?.getFlag?.(FLAG_SCOPE, FLAG_KEY);
    const dials = readDials(raw);
    if (!dials) return blankState();

    return {
      dials,
      attempts: Number(raw.attempts) || 0,
      solved: Boolean(raw.solved),
      lastCount: Number.isInteger(raw.lastCount) ? raw.lastCount : null,
      moved: Boolean(raw.moved)
    };
  }

  async function getJournal() {
    let journal = game.journal?.getName?.(CFG.stateJournal) ?? null;
    if (journal || !game.user.isGM) return journal;

    journal = await JournalEntry.create({
      name: CFG.stateJournal,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
      flags: { [FLAG_SCOPE]: { [FLAG_KEY]: storedState(blankState()) } }
    });
    return journal ?? null;
  }

  const journal = await getJournal();

  if (!journal) {
    return ui.notifications.warn(
      `The seal is not ready. Ask the GM to run the Rune Seal macro once.`
    );
  }
  if (!journal.isOwner) {
    return ui.notifications.warn(
      `Ask the GM to give players Owner permission on the journal "${CFG.stateJournal}".`
    );
  }

  let current = readState(journal);

  function state() {
    return current;
  }

  const FLAG_PATH = `flags.${FLAG_SCOPE}.${FLAG_KEY}`;

  // Write only the given keys, as dot paths under the flag, so two players
  // turning different rings never overwrite each other.
  async function writeKeys(changes) {
    const update = {};
    for (const [key, value] of Object.entries(changes)) {
      update[`${FLAG_PATH}.${key}`] = value;
    }

    try {
      await journal.update(update);
    } catch (err) {
      console.warn("rune-seal | could not save the seal state:", err);
      ui.notifications.warn("The seal state could not be saved.");
    }
  }

  // Replace the whole stored state (reset, first save, and migration of an
  // old array save). A whole-key write replaces an array with the object.
  async function writeAll(st) {
    try {
      await journal.update({ [FLAG_PATH]: storedState(st) });
    } catch (err) {
      console.warn("rune-seal | could not save the seal state:", err);
      ui.notifications.warn("The seal state could not be saved.");
    }
  }

  async function migrateState() {
    const raw = journal.getFlag(FLAG_SCOPE, FLAG_KEY);
    if (!raw || Array.isArray(raw.dials) || !readDials(raw)) {
      await writeAll(current);
    }
  }

  await migrateState();

  function runeAt(index) {
    return CFG.runes[index] ?? CFG.runes[0];
  }

  // FNV-1a over the salted rune id. Short, stable, and not reversible by eye.
  function runeHash(id) {
    const text = `${CFG.salt}:${id}`;
    let h = 2166136261;

    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }

    return "0x" + h.toString(16).padStart(8, "0");
  }

  function ringCorrect(dials, position) {
    return runeHash(runeAt(dials[position]).id) === CFG.seal[position];
  }

  function correctCount(dials = state().dials) {
    let n = 0;
    for (let i = 0; i < CFG.seal.length; i += 1) {
      if (ringCorrect(dials, i)) n += 1;
    }
    return n;
  }

  // GM helper: turn a list of rune ids into a CFG.seal array.
  if (game.user.isGM) {
    game.__runeSealBuild = (ids) => (Array.isArray(ids) ? ids.map(runeHash) : []);
  }

  /* -------------------------------- styles -------------------------------- */

  const style = `
    .wpn-rs { display: flex; flex-direction: column; gap: 10px; line-height: 1.3; }
    .wpn-rs-flavor {
      margin: 0; font-size: .88em; font-style: italic; opacity: .78;
      border-left: 3px solid rgba(0, 0, 0, .18); padding-left: 8px;
    }

    .wpn-rs-rings {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px;
    }
    .wpn-rs-ring {
      display: flex; flex-direction: column; align-items: center; gap: 2px;
      padding: 5px 3px; box-sizing: border-box;
      border: 1px solid rgba(0, 0, 0, .16); border-radius: 6px;
      background: rgba(0, 0, 0, .035);
    }
    .wpn-rs-step {
      width: 100%; height: auto; min-height: 20px; padding: 1px 0; margin: 0;
      font-size: .8em; line-height: 1; color: inherit; cursor: pointer;
      background: transparent; border: 1px solid transparent; border-radius: 3px;
    }
    .wpn-rs-step:hover { background: rgba(0, 0, 0, .07); border-color: rgba(0, 0, 0, .14); }
    .wpn-rs-step:focus-visible,
    .wpn-rs-face:focus-visible { outline: 2px solid #7a5c2e; outline-offset: -2px; }

    .wpn-rs-face {
      width: 100%; height: auto; min-height: 0; padding: 3px 0; margin: 0;
      display: flex; flex-direction: column; align-items: center; gap: 2px;
      font-family: inherit; color: inherit; cursor: pointer;
      background: transparent; border: 1px solid transparent; border-radius: 4px;
    }
    .wpn-rs-face:hover { background: rgba(0, 0, 0, .06); border-color: rgba(0, 0, 0, .14); }
    .wpn-rs-mark {
      font-size: 2em; line-height: 1.1;
      font-family: "Segoe UI Symbol", "Noto Sans Symbols 2", "DejaVu Sans", serif;
    }
    .wpn-rs-name {
      font-size: .68em; text-transform: uppercase; letter-spacing: .06em; opacity: .72;
      max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }

    .wpn-rs-feedback {
      margin: 0; min-height: 1.3em; padding: 6px 8px; border-radius: 5px;
      font-size: .88em; background: rgba(0, 0, 0, .045);
    }
    .wpn-rs-feedback.is-bad { color: #b42318; background: rgba(180, 35, 24, .09); }
    .wpn-rs-feedback.is-close { color: #94660d; background: rgba(148, 102, 13, .12); }
    .wpn-rs-feedback.is-solved { color: #1a7f37; background: rgba(26, 127, 55, .13); font-weight: 700; }

    .wpn-rs-actions { display: flex; gap: 6px; }
    .wpn-rs-actions button { flex: 1; margin: 0; }

    .wpn-rs-attempts {
      margin: 0; font-size: .76em; opacity: .6; text-align: right;
    }

    .wpn-rs.is-solved .wpn-rs-ring { opacity: .65; }
    .wpn-rs.is-solved .wpn-rs-step,
    .wpn-rs.is-solved .wpn-rs-face { cursor: default; }

    .wpn-rs-card h3 {
      margin: 0 0 4px; font-size: 1.05em; border-bottom: 1px solid rgba(0, 0, 0, .2);
      padding-bottom: 3px;
    }
    .wpn-rs-card p { margin: 0; font-size: .92em; }
  `;

  function installStyle(css) {
    let tag = document.getElementById(STYLE_ID);
    if (!tag) {
      tag = document.createElement("style");
      tag.id = STYLE_ID;
      document.head.appendChild(tag);
    }
    if (tag.textContent !== css) tag.textContent = css;
  }

  /* -------------------------------- markup -------------------------------- */

  function feedbackText() {
    const st = state();
    const size = CFG.seal.length;

    if (st.solved) {
      return { text: `The ${size} rings lock with a deep, final clunk.`, cls: "is-solved" };
    }
    if (!st.attempts) {
      return { text: "Set one rune on every ring, then press the seal.", cls: "" };
    }
    // Only the count from the last press is ever shown; turning a ring hides it.
    if (st.moved || st.lastCount === null) {
      return { text: "The rings have moved — press the seal to test them.", cls: "" };
    }
    if (CFG.silentFirstPress && st.attempts === 1) {
      return { text: "The seal gives no sign.", cls: "is-bad" };
    }
    if (!CFG.showCorrectCount) {
      return { text: "The seal grinds and refuses you.", cls: "is-bad" };
    }
    return { text: `${st.lastCount} of the ${size} rings hold the right rune.`, cls: "is-bad" };
  }

  function ringsMarkup() {
    const st = state();

    return st.dials.map((index, i) => {
      const rune = runeAt(index);
      return `
        <div class="wpn-rs-ring" data-ring="${i}">
          <button type="button" class="wpn-rs-step" data-ring="${i}" data-step="-1"
                  title="Turn ring ${i + 1} back" aria-label="Turn ring ${i + 1} back">\u25C0</button>
          <button type="button" class="wpn-rs-face" data-ring="${i}" data-step="1"
                  title="Turn ring ${i + 1} forward">
            <span class="wpn-rs-mark">${esc(rune.glyph)}</span>
            <span class="wpn-rs-name">${esc(rune.name)}</span>
          </button>
          <button type="button" class="wpn-rs-step" data-ring="${i}" data-step="1"
                  title="Turn ring ${i + 1} forward" aria-label="Turn ring ${i + 1} forward">\u25B6</button>
        </div>`;
    }).join("");
  }

  function markup() {
    const fb = feedbackText();
    const st = state();

    // Press and Reset live in the content, not the dialog footer, so that
    // using them never closes the window.
    const resetButton = game.user.isGM
      ? `<button type="button" class="wpn-rs-reset" data-cmd="reset">Reset</button>`
      : "";

    return `
      <div class="wpn-rs${st.solved ? " is-solved" : ""}">
        <p class="wpn-rs-flavor">${esc(CFG.flavor)}</p>
        <div class="wpn-rs-rings">${ringsMarkup()}</div>
        <p class="wpn-rs-feedback ${fb.cls}">${esc(fb.text)}</p>
        <div class="wpn-rs-actions">
          <button type="button" class="wpn-rs-press" data-cmd="press"${st.solved ? " disabled" : ""}>Press the seal</button>
          ${resetButton}
        </div>
        <p class="wpn-rs-attempts">${st.solved ? "The seal is open." : `Attempts: ${st.attempts}`}</p>
      </div>`;
  }

  /* ------------------------------ interaction ------------------------------ */

  // Works with a DOM element (v12+) and with the jQuery wrapper (v11).
  function find(root, selector) {
    if (!root) return null;
    if (typeof root.querySelector === "function") return root.querySelector(selector);
    return root.find?.(selector)?.[0] ?? null;
  }

  function toElement(root) {
    if (!root) return null;
    if (typeof root.querySelector === "function") return root;
    return root[0] ?? null;
  }

  // Turn one ring from the freshest stored state and write only that ring.
  async function turn(root, ring, step) {
    current = readState(journal);
    const st = state();
    if (st.solved) return;

    const size = CFG.runes.length;
    st.dials[ring] = ((st.dials[ring] + step) % size + size) % size;
    st.moved = true;

    refresh(root);
    await writeKeys({ [`dials.${ring}`]: st.dials[ring], moved: true });
  }

  function refresh(root) {
    const st = state();

    st.dials.forEach((index, i) => {
      const ringEl = find(root, `.wpn-rs-ring[data-ring="${i}"]`);
      if (!ringEl) return;

      const rune = runeAt(index);
      const mark = ringEl.querySelector(".wpn-rs-mark");
      const name = ringEl.querySelector(".wpn-rs-name");
      if (mark) mark.textContent = rune.glyph;
      if (name) name.textContent = rune.name;
    });

    const fb = feedbackText();
    const fbEl = find(root, ".wpn-rs-feedback");
    if (fbEl) {
      fbEl.textContent = fb.text;
      fbEl.className = `wpn-rs-feedback ${fb.cls}`.trim();
    }

    const attemptsEl = find(root, ".wpn-rs-attempts");
    if (attemptsEl) {
      attemptsEl.textContent = st.solved ? "The seal is open." : `Attempts: ${st.attempts}`;
    }

    const pressEl = find(root, ".wpn-rs-press");
    if (pressEl) pressEl.disabled = st.solved;

    find(root, ".wpn-rs")?.classList.toggle("is-solved", st.solved);
  }

  async function announceSolved() {
    if (!CFG.postToChat) return;

    const content = `
      <div class="wpn-rs wpn-rs-card">
        <h3>The Drowned Seal opens</h3>
        <p>The rings lock. Rust shears off the iron door and it swings inward
        on a breath of cold, dry air.</p>
      </div>`;

    try {
      await ChatMessage.create({
        content,
        speaker: ChatMessage.getSpeaker({ alias: CFG.title })
      });
    } catch (err) {
      console.warn("rune-seal | could not post the success card:", err);
    }
  }

  async function whisperGM(count) {
    if (!CFG.whisperGM) return;

    const gms = (game.users?.contents ?? []).filter((u) => u.isGM).map((u) => u.id);
    if (!gms.length) return;

    const st = state();
    const content = `<p><strong>${esc(CFG.title)}</strong> — ${esc(game.user.name)}: `
      + `Attempt ${st.attempts}: ${count}/${CFG.seal.length}${st.solved ? " (solved)" : ""}</p>`;

    try {
      await ChatMessage.create({
        content,
        whisper: gms,
        speaker: ChatMessage.getSpeaker({ alias: CFG.title })
      });
    } catch (err) {
      console.warn("rune-seal | could not whisper the GM:", err);
    }
  }

  async function press(root) {
    // Read the document just before writing, so the attempt count and the
    // rings tested are the shared ones, not this window's copy.
    current = readState(journal);
    const st = state();
    if (st.solved) {
      refresh(root);
      return;
    }

    const count = correctCount(st.dials);
    st.attempts += 1;
    st.lastCount = count;
    st.moved = false;
    st.solved = count === CFG.seal.length;

    refresh(root);
    await writeKeys({
      attempts: st.attempts,
      lastCount: st.lastCount,
      moved: false,
      solved: st.solved
    });
    await whisperGM(count);

    if (st.solved) {
      await announceSolved();
      ui.notifications.info("The Drowned Seal opens.");
    }
  }

  async function reset(root) {
    if (!game.user.isGM) return;
    current = blankState();
    refresh(root);
    await writeAll(current);
  }

  function bind(root) {
    const container = find(root, ".wpn-rs");
    if (!container || container.dataset.bound === "1") return;
    container.dataset.bound = "1";

    container.addEventListener("click", (event) => {
      const cmd = event.target?.closest?.("[data-cmd]")?.dataset.cmd;

      if (cmd === "reset") {
        event.preventDefault();
        reset(root);
        return;
      }
      if (state().solved) return;

      if (cmd === "press") {
        event.preventDefault();
        press(root);
        return;
      }

      const btn = event.target?.closest?.("[data-ring]");
      if (!btn) return;

      const ring = Number(btn.dataset.ring);
      const step = Number(btn.dataset.step);
      if (!Number.isInteger(ring) || !Number.isInteger(step) || !step) return;

      turn(root, ring, step);
    });
  }

  /* --------------------------------- dialog -------------------------------- */

  async function openPuzzle() {
    installStyle(style);

    const previous = game[DIALOG_KEY];
    if (previous && typeof previous.close === "function") {
      try {
        await previous.close();
      } catch (err) {
        console.debug("rune-seal | could not close the old window:", err);
      }
    }

    let rootEl = null;
    let hookId = null;
    let closeHook = null;
    let dialog = null;

    // Other clients write the shared state; redraw when they do. Updates
    // arrive expanded, so dot-path writes still show up under flags.world.
    hookId = Hooks.on("updateJournalEntry", (doc, changes) => {
      if (doc.id !== journal.id || !rootEl) return;
      const flags = changes?.flags?.[FLAG_SCOPE];
      if (!flags || !(FLAG_KEY in flags)) return;
      current = readState(doc);
      refresh(rootEl);
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (hookId !== null) Hooks.off("updateJournalEntry", hookId);
      if (closeHook !== null) Hooks.off("closeDialogV2", closeHook);
      if (game[DIALOG_KEY] === dialog) game[DIALOG_KEY] = null;
    };

    const DialogV2 = foundry.applications?.api?.DialogV2;

    if (DialogV2) {
      dialog = new DialogV2({
        window: { title: CFG.title },
        classes: ["wpn-rune-seal"],
        position: { width: CFG.width },
        content: markup(),
        buttons: [{ action: "close", label: "Close", default: true }]
      });

      dialog.addEventListener?.("close", cleanup, { once: true });
      closeHook = Hooks.on("closeDialogV2", (app) => {
        if (app === dialog) cleanup();
      });

      game[DIALOG_KEY] = dialog;
      await dialog.render({ force: true });
      rootEl = dialog.element;
      bind(rootEl);
      return;
    }

    if (typeof Dialog !== "function") {
      cleanup();
      ui.notifications.error("Rune Seal needs a Dialog API; none is available here.");
      return;
    }

    dialog = new Dialog({
      title: CFG.title,
      content: markup(),
      buttons: { close: { label: "Close" } },
      default: "close",
      render: (root) => {
        rootEl = toElement(root);
        bind(rootEl);
      },
      close: cleanup
    }, {
      classes: ["dialog", "wpn-rune-seal"],
      width: CFG.width
    });

    game[DIALOG_KEY] = dialog;
    dialog.render(true);
  }

  await openPuzzle();
})();
