# Foundry VTT macros

| File | What it does |
| --- | --- |
| `weapon-attack-damage.js` | Weapon buttons → attack roll → damage button → apply to target; **Apply Condition** button on hit cards |
| `end-turn.js` | End the current turn and advance the combat tracker |
| `end-combat.js` | GM: end the encounter, reset trackers, clean up the scene |
| `combat-master.js` | Combat window: actions, movement, launch tiles, conditions panel with per-turn notes and turn reminders |
| `target-next-clicked-token.js` | Click tokens to target them: one pick, or a multi-target selection |
| `sf2e-turn-guide.js` | Starfinder 2e: step-by-step turn window (Start → Target → Act → End) |
| `opportunity-attacks.js` | GM: watch movement and prompt opportunity attacks |
| `cast-spell.js` | Spell picker, cast-level dialog, area templates with live caught-token preview, target saves, scaled damage, per-target projectile allocation, applied conditions / effects with per-turn notes |
| `roll-saving-throw.js` | Saving throw for selected tokens with optional DC (pass/fail) |
| `install-combat-macros.js` | GM: create every macro Combat master links to (generated) |
| `create-encounter-macro.js` | GM: place NPCs (world actors or compendium) on the map and build an encounter |
| `scene-setup.js` | GM: set scene visibility and lighting, place PCs, move players to the scene |
| `add-selection-to-combat.js` | GM: add every selected token to the encounter |
| `apply-condition-next-token.js` | GM: pick a condition (with an optional per-turn check/save and DC note), then click a token to apply it |

All are script macros: **Macros** tab → *Create Macro* → Type **Script** → paste
the file → save (optionally drag onto the hotbar).

---

## Foundry module (dist/foundry-macros)

A Foundry VTT add-on module installs every bundled script macro in one step:
the Combat master set, End Turn, End Combat, the NPC Encounter Builder, Scene
Setup, the selection and condition helpers, and the Drowned Seal puzzle macros.

1. Run `node tools/build-module.mjs` to rebuild `dist/foundry-macros`.
2. Copy that folder into Foundry's `Data/modules` directory.
3. Restart Foundry, enable **Foundry Macros**, and log in as the active GM.
4. Confirm the install dialog. Macros go into separate **Player**,
   **Starfinder**, **Puzzle**, and **GM** macro folders.

The module prompts once per bundle version. Existing macros are matched by
name, moved into their folder, and edits are kept unless **Replace macros that
differ** is checked.
Players need the core **Use Script Macros** permission. Run the dialog again
with `game.foundryMacros.open()` in the browser console.

`tools/macros.mjs` is the shared macro catalogue for the module and for
`GM/install-combat-macros.js`. Module sources are in `module-src/`; install
notes are in `dist/foundry-macros/README.md`.

### Publish as a GitHub release

Build the release assets with your repository name. The manifest and download
URLs are written into `module.json`:

```powershell
$env:MODULE_REPO="your-name/foundry-macros"
node tools/build-module.mjs
```

This writes `dist/release/module.json` and `dist/release/foundry-macros.zip`.
The zip has `module.json` at its root, which is what Foundry expects.

Publish the repository and tag the version:

```powershell
git init
git add .
git commit -m "Foundry Macros 1.0.0"
git branch -M main
git remote add origin https://github.com/your-name/foundry-macros.git
git push -u origin main
git tag 1.0.0
git push origin 1.0.0
```

The tag must equal `version` in `module-src/module.json`. The workflow in
`.github/workflows/release.yml` builds the assets and attaches both files to
the GitHub release. Without Actions, create release `1.0.0` by hand and upload
those two files.

Install on any Foundry server from the manifest URL:

```
https://github.com/your-name/foundry-macros/releases/latest/download/module.json
```

---

## Weapon Attack → Damage (weapon-attack-damage.js)

D&D 5e (dnd5e 2.x, 3.x, and 4.x/5.x via attack activities), Foundry v11–v14.
Resistances, immunities and magical/silvered bypass need dnd5e 3.0+; on 2.x the
macro applies a flat total.

## Install
1. In Foundry: **Macros** tab → *Create Macro*.
2. Type: **Script**. Name it e.g. "Weapon Attack".
3. Paste the contents of `weapon-attack-damage.js` into the macro body.
4. Save. (Optional: drag onto the hotbar, or put it in a macro compendium.)

## Use
1. Select your PC's token (or assign a character to your user), or open Combat
   master, which selects the token and names the actor for you.
2. Target one or more enemies (right-click → *Target*, or Combat master's
   **Hostiles** / **Pick multiple** buttons).
3. Launch the macro → a dialog lists the weapons with To Hit / Damage.
4. Click a weapon (or press Enter on a focused row) → the system's own
   **Attack Roll** dialog opens (the same modal attack spells use):
   **Advantage / Normal / Disadvantage**, *Situational Bonus*, attack mode and
   *Roll Mode*. Confirm it → the attack rolls against every targeted token,
   compares each roll to that target's AC, and posts a card (one card even with
   several targets).
5. On a hit, click **Roll Damage** → damage is rolled and applied to the
   target; with several targets, each hit target gets its own damage roll.

## Behaviour
- To-hit is rolled as `1d20 + <system attack formula>`: `activity.getAttackData()`
  on dnd5e 4.x+, `item.getAttackToHit()` on 2.x/3.x, then `labels.toHit`, then a
  recompute. Dice bonuses such as Bless count.
- Damage on 4.x+ comes from `activity.getDamageConfig()`, which includes base
  damage, `@mod`, the magical bonus and actor bonuses. On 2.x/3.x it comes from
  `system.damage.parts`, plus `magicalBonus` (3.1+, only when `magicAvailable`)
  and the actor's `bonuses.mwak/rwak.damage`. Unknown `@` references count as 0,
  and each part is at least 0. Multiple damage types are applied separately.
- Criticals use the system's crit threshold (e.g. Champion 19) and its extra crit
  damage. Plain dice double (`1d8+3` → `2d8+3`); dice with modifiers are rolled
  twice. A nat 20 always hits, a nat 1 always misses.
- **Attack Roll dialog.** On dnd5e 6.x clicking a weapon calls the weapon
  activity's own `rollAttack()` with its chat message creation disabled, which
  opens the system's **Attack Roll** modal (the same one attack spells and the
  sheet use). It has **Advantage / Normal / Disadvantage**, *Situational
  Bonus*, attack mode (one-handed / two-handed / thrown where relevant), and
  *Roll Mode*. The system builds and rolls `D20Roll` (so advantage is
  `2d20adv` / disadvantage `2d20dis`, situational dice and system hooks apply);
  the macro posts its usual card instead of the system's. Cancelling the
  dialog posts nothing. The chosen *Roll Mode* (public, GM, blind, self) is
  applied to the macro's card. Attack-mode flags, ammo use and `d20` hooks are
  handled by the system call. On older dnd5e versions where `rollAttack` or
  `D20Roll.buildConfigure` is unavailable (and for the built-in stand-in
  Unarmed Strike), the macro falls back to its plain `1d20 + to-hit` roll.
- **Advantage / Disadvantage display.** The kept d20 decides the total,
  hit/miss, critical and fumble; the other d20 is dropped. Cards show the mode
  in the subtitle (`· Advantage` / `· Disadvantage`) and all rolled d20s in the
  die chip, with the dropped die struck through and a tooltip saying which was
  kept. With several targets the dialog is shown once; every target gets an
  independent roll using the same configured formula and options (advantage
  mode, situational bonus), and the card lists each target's own d20 and
  mode.
- **Multiple targets.** With several tokens targeted, clicking a weapon makes one
  independent attack roll (`1d20` each) against every target: one card lists each
  target's d20, total, hit/miss/crit and the card's header sums them
  (`3 hits`, `1 crit · 1 hit · 1 miss`, `All miss`). **Roll Damage** then rolls
  damage separately for each hit target (doubling dice only for the targets that
  crit) and posts one damage card listing every target's total and status. A
  single target keeps the original single-target card. With no target the old
  unresolved single roll is kept. Set `CFG.multiTarget = false` to restore the
  old behaviour of using only the first targeted token (the picker then lists
  only that target too).
- Attack and damage chat cards honour the core *roll mode* setting (message
  visibility mode on v14).
- Attacker and target are stored by UUID, so unlinked tokens are handled
  correctly.
- **Roll Damage** works only for an owner of the attacker who can update the
  attack message (its author or a GM), once per attack. On a multi-target card
  it rolls damage for every hit target on that attack. The card is marked
  `wpn-macro.damageRolled`.
- **Apply Condition** (hit cards): opens the condition picker for the hit
  targets. Pick a condition and, optionally, a per-turn note (when it repeats:
  end / start of turn, uses its action, each turn; the saving throw or check;
  a DC — left blank it uses the attacker's spell save DC). The condition is
  applied and the note stored on its effect as
  `flags.world.conditionNote`, so Combat master shows it in the
  Conditions panel and announces it on that creature's turn. With several hit
  targets the condition goes to all of them. Targets the clicker cannot edit
  are sent to the GM as a whispered **Apply** card; the active GM's client
  applies them automatically, otherwise the GM clicks Apply.
- Damage is applied by the clicking client, which must have permission to update
  the target actor.
- **Mixed ownership.** On a multi-target damage card, targets the roller owns are
  applied immediately and the rest stay pending for the GM. If every hit target
  is owned (or the GM rolled), all are applied at once.
- **NPC targets.** When a player rolls damage against a creature they do not own,
  the card keeps the numbers and shows an **Apply** button. Only the active GM can
  apply it. The amounts come from the card's flags and are checked against its
  dice. The `wpn-macro.applied` flag is written before the damage is applied and
  rolled back on failure, so a second click (or a reloaded chat log) cannot apply
  the same hit twice. Applying also rewrites the card to show the new HP.
  On a multi-target card the Apply button covers every pending target
  (`Apply damage to N targets`); each target is claimed in the flags before its
  damage is applied, a target that fails stays pending with the button re-enabled
  for a retry, and the others are kept.
  With the **Foundry Macros** module enabled, the card button handlers are
  armed automatically at startup, so the GM does not need to run this macro
  first. When the macro is installed standalone, the GM client must have run it
  once in the session — that is what installs the card's click listener.

## Dice So Nice
Both the attack and the damage roll are sent to Dice So Nice explicitly with
`game.dice3d.showForRoll(...)`, using the message's own whisper/blind data (so
`gmroll` / `blind` / `self` roll modes behave correctly). The chat card is created
**after** the dice land, so a result is never revealed early.

- The message is flagged `dice-so-nice.skip` only when every roll was animated (or
  when `diceSoNice: false`). Dice So Nice honours that flag from 6.1.0; older
  versions are handled through its message hook on clients that ran the macro.
- If the explicit call fails, the flag is left off and Dice So Nice's normal
  chat-message detection animates the roll as a fallback.
- Multi-type damage (e.g. `1d8 + 2d6`) animates each damage roll in turn and then
  posts a single card with every damage part.

## Weapon dialog
DialogV2 on v12+, classic Dialog on v11. 640px wide and resizable. A single list,
max height 42vh with scrolling. Long names are truncated with a tooltip. Enter on
a focused row attacks. The target's AC is shown only when `showTargetAC` is true.

Damage cards and notifications never show the target's hit points. After damage
is applied, the card shows a health bar with no numbers (same colours and 10%
steps as Combat master's target panel).

With a target, the picker shows the distance and marks each weapon:

- **Green — In reach / In range**: melee reach, or normal range for ranged and
  thrown weapons. No range disadvantage.
- **Amber — Disadvantage**: long range, or a ranged/thrown attack while a hostile,
  non-incapacitated creature is within 5 ft (the target, or any visible token
  of the opposite disposition). The range tag is a reminder only; choose
  **Disadvantage** in the system *Attack Roll* dialog to actually roll with
  disadvantage.
- **Dimmed red — Out of range**: beyond reach and long range. Still clickable.

With several targets the header shows `Targets (N)` and one chip per target
(name, AC when shown, distance), and each weapon gets one summary tag: the normal
verdict when every target agrees, otherwise counts such as
`In range ×2 · Out of range ×1`, with the worst state colouring the row. Hover
the tag to see each target's verdict and the weapon's reach / range. The hint
under the list says the weapon will roll one attack against each target.

Distance is measured between the closest squares of the two tokens, with height
difference counted like a diagonal. Weapon and scene units (ft, m, mi) are
converted. Hover the tag to see the weapon's reach and range. No marks appear
when the attacker has no token on the scene. The marks are a guide only: the
attack roll itself is not changed.

## Configuration
Edit `CFG` at the top of the macro:

| Key | Default | Meaning |
| --- | --- | --- |
| `onlyEquipped` | `false` | list only equipped weapons (natural / unarmed weapons such as Unarmed Strike always count as equipped and are never shown as Stowed) |
| `requireTarget` | `false` | refuse to roll without a target |
| `multiTarget` | `true` | attack every targeted token; `false` = use only the first targeted token (old behaviour) |
| `autoApplyDamage` | `true` | `false` = roll and post damage without applying it |
| `diceSoNice` | `true` | `false` = suppress the 3D dice animation |
| `closeOnAttack` | `true` | `false` = keep the weapon picker open for repeat attacks |
| `showTargetAC` | `game.user.isGM` | show the target's AC in the picker and on cards |

## Notes
- The macro posts its own cards, so Midi-QOL / DAE automation does not intercept it.
- Chat cards use inline styles, so they look the same on every client.
- Card buttons use one delegated `document` click listener that looks up the
  current handler on `game` at click time, so re-running the macro after an edit
  immediately uses the new code. The **Foundry Macros** module arms the handlers
  at startup (it runs the bundled Weapon Attack script in arm-only mode without
  opening the picker), so the buttons work after a reload without launching the
  macro. When installed standalone, run the macro once after a page reload to
  re-arm the listener.
- Cards made by versions before 2026-11-15 refuse and ask you to re-roll the
  attack.
- The Combat master hint is `{ tokenUuid, actorUuid, at }` and is valid for 5
  seconds, so a hotbar run uses your own selection.
- Dice So Nice is optional; without it the cards simply appear immediately.

---

## End Turn → Next Turn (end-turn.js)

Ends the active combatant's turn and moves the tracker on to the next combatant,
starting a new round after the last one. System-agnostic; tuned for dnd5e,
Foundry v11–v14.

### Use
1. Make sure an encounter is running (a GM running the macro starts it if it
   hasn't been started yet; players cannot start an encounter).
2. Run the macro. The current combatant's turn ends and the next one becomes
   active.
3. Optional: bind it to a key or hotbar slot for a one-click "done".

### Behaviour
- Uses `Combat#nextTurn()`, so the normal turn-change hooks fire. Modules that
  react to turn end/start (Times Up, Convenient Effects, DAE, Midi-QOL, …) keep
  working — this is deliberately **not** a raw `combat.update({ turn })`.
- Wraps into a new round (and fires the round hook) when the last combatant's
  turn ends.
- Defeated combatants are skipped, using the tracker's own rules for the
  installed Foundry version.
- If the encounter hasn't started and a GM runs the macro, it is started and the
  first combatant is announced instead of advancing.
- Refuses to run when the user is neither a GM nor the owner of the combatant
  whose turn is current.
- Names respect visibility. Hidden combatants show as *Unknown creature* to
  players and in public chat cards. For other combatants the token's *Display
  Name* setting decides: public chat cards show a name only when it is *Always* or
  *Hover*. A player sees *Always* and *Hover* names, and *Owner*, *Owner Hover* or
  *Control* names of tokens they own. A GM sees every name except in public cards.
  Combatants owned by a player are always named.
- If a module or hook cancels the turn change, the macro warns that the turn did
  not advance and announces nothing.
- Running the macro twice quickly advances only once.

### Configuration
Edit `CFG` at the top of the macro:

| Key | Default | Meaning |
| --- | --- | --- |
| `startIfNotStarted` | `true` | start the encounter instead of refusing (GM only) |
| `announce` | `"notification"` | `"notification"`, `"chat"` or `"none"` |
| `whisperGM` | `false` | chat mode only: whisper the card to the GMs |

### Who can end a turn
Core's rule, which this macro follows:

- A GM may advance any turn.
- A player may advance while their own creature has the turn — the same rule the
  core Combat Tracker's **End Turn** button uses.
- Starting the encounter is a GM action.

Do not test *OWNER* on the Combat document: it has no ownership field, so that
test is always false for players. Test the current combatant instead
(`combatant.players`, or `combatant.testUserPermission(user, "OWNER")`, which
follows the combatant's actor).

`game.combat` is "the currently viewed Combat encounter". It can be empty, or an
unstarted encounter while another one runs on the scene. The macros use
`game.combat` when it has started; otherwise they use the started encounter on
the current scene. Encounters on other scenes are never used. A GM who ends a
turn or starts the encounter also marks it active.

---

## End Combat (end-combat.js)

GM only. Foundry v11–v14.

- One confirm dialog (DialogV2 on v12+, classic Dialog on v11), which shows how
  many defeated NPC tokens will be deleted.
- `deleteCombat` (default `true`) deletes the encounter; every client resets on
  the delete. With `false` the encounter is kept: round goes to 0,
  `Combat#resetAll()` clears initiative and resets the turn, and the
  `flags.world.combatMasterReset` flag tells clients to reset.
- Cleanup acts on the encounter's own scene. Targets are released only when that
  scene is on the canvas.
- Defeated tokens are removed only for this encounter's NPC combatants with HP
  max above 0, at 0 HP or marked defeated, and not owned by a player.
  **This cannot be undone.**
- `Combat#endCombat()` is not used, because it asks again and always deletes the
  encounter.
- Works without Combat master loaded; its state is reset only if present.

---

## NPC Encounter Builder (GM/create-encounter-macro.js)

GM only. Written for Foundry v10–v13 and dnd5e; not yet tested on v14. Uses the
classic Dialog, which v13 still supports but may log a deprecation warning for.

Run the macro to open the **NPC Encounter Builder**. It has three buttons.

### Place on Map
1. The dialog lists every world actor without a player owner. Use the filter box
   to search by name.
2. Set a quantity next to each NPC you want.
3. Click **Place on Map**, then click the canvas. Right-click cancels.

- Tokens are dropped in a square block, snapped to the grid, starting at the
  clicked square. Spacing follows each token's size, so mixing sizes in one
  drop can make tokens overlap.
- Several copies of an unlinked actor are numbered ("Goblin 1", "Goblin 2").
  Linked actors keep their name.
- **Place tokens hidden** creates the tokens hidden from players.
- **Add placed NPCs to encounter** (on by default) adds the new tokens to the
  encounter chosen in the **Encounter** dropdown (see below).

### Choosing the encounter
Both dialogs have an **Encounter** dropdown and a **Roll initiative** checkbox.

- The dropdown lists **New encounter**, then every encounter on this scene
  (plus unlinked encounters on v12+). Each entry shows its first three
  combatants, its round or "not started", and whether it is active, for example
  `Encounter 2: Goblin 1, Goblin 2, Wolf +1 (round 3, active)`.
- The chosen encounter is made active, so the tracker shows it.
- If the chosen encounter was deleted while the dialog was open, a new one is
  created instead.
- **Roll initiative** is off by default. Leave it off to roll from the combat
  tracker yourself.

### Add from Compendium
Opens a second dialog that lists the NPCs in an Actor compendium.

1. Pick the compendium. `dnd5e.monsters24` (2024 SRD) opens first, then
   `dnd5e.monsters` (2014 SRD), then the first Actor compendium found. Any Actor
   compendium in the world can be chosen.
2. Filter by name. Each row shows the monster's CR (1/8, 1/4, 1/2 for fractions).
3. Set quantities, then click **Place on Map** and click the canvas.

- Only entries of type `npc` are listed (entries without a type are kept).
- A token needs a world actor, so each chosen monster is imported into a
  **Compendium NPCs** actor folder. The folder is created when needed.
- A monster already imported from that compendium entry is reused, not imported
  again. The match uses `_stats.compendiumSource` (v12+) or the `core.sourceId`
  flag (v10–v11).
- **Place tokens hidden** and **Add placed NPCs to encounter** work as above.

### Encounter from Selected
Adds the tokens selected on the canvas to an encounter.

- Tokens whose actor has a player owner are skipped (`NPCS_ONLY`).
- The tokens go into the encounter chosen in the **Encounter** dropdown.
- Tokens already in that encounter are skipped.
- Hidden tokens become hidden combatants.
- Initiative is rolled only when **Roll initiative** is checked. The combat
  tracker opens.

### Configuration
Edit the constants in the macro:

| Constant | Default | Meaning |
| --- | --- | --- |
| `NPCS_ONLY` | `true` | skip actors and tokens with a player owner |
| `START_NEW_ENCOUNTER` | `true` | dropdown default: `true` = **New encounter**, `false` = the scene's active encounter |
| `ROLL_NPC_INITIATIVE` | `false` | default for the **Roll initiative** checkbox |
| `START_COMBAT` | `false` | start round 1 straight away |
| `DEFAULT_PACKS` | `["dnd5e.monsters24", "dnd5e.monsters"]` | compendium opened first (first one found) |
| `IMPORT_FOLDER` | `"Compendium NPCs"` | actor folder for imported compendium NPCs |

### Notes
- The Foundry module installs it as **NPC Encounter Builder** (GM only). It is
  not linked from Combat master, so `install-combat-macros.js` does not include
  it.
- `NPCS_ONLY` also controls the actor list: with `true`, any world actor without
  a player owner is listed, not only `npc` actors.

---

## Scene Setup (GM/scene-setup.js)

GM only. Written for Foundry v10–v13 and dnd5e; not yet tested on v14. Uses the
classic Dialog.

View the scene you want to prepare (it does not need to be active), then run
the macro. It always works on the scene you are viewing.

### Settings
The dialog opens with the scene's current values.

| Field | Scene setting |
| --- | --- |
| Navigation name | `navName`; empty uses the scene name |
| Show in navigation bar | `navigation` |
| Player permission | default ownership: None, Limited or Observer |
| Token vision | `tokenVision` |
| Fog exploration | `fog.exploration` (v12+), `fogExploration` (v10–v11) |
| Reset fog of war | clears explored fog for everyone when the settings are saved |
| Global illumination | `environment.globalLight.enabled` (v12+), `globalLight` (v10–v11) |
| Darkness | `environment.darknessLevel` (v12+), `darkness` (v10–v11), 0–1 |

### Player characters
The dialog lists every actor of type `character` that a player owns, with the
owning players' names.

- PCs without a token on the scene are checked; PCs already on the map are
  unchecked and marked **on map**.
- Checked PCs are placed with a click on the canvas, in a snapped block like
  the encounter builder. Right-click cancels. Tokens are placed visible.

### Buttons
- **Apply Settings**: save the settings only.
- **Apply & Place PCs**: save the settings, then place the checked PCs.
- **Apply & Move Players**: save the settings, place the checked PCs (if any),
  then activate the scene after a confirm. Activating moves every connected
  player's view to the scene. Cancelling the PC placement also stops the move.

### Configuration
| Constant | Default | Meaning |
| --- | --- | --- |
| `PC_TYPES` | `["character"]` | actor types listed as PCs |
| `CONFIRM_MOVE` | `true` | ask before activating the scene |

---

## Combat master (combat-master.js)

Foundry v11–v14. ApplicationV2 window on v12+ (no deprecation warnings on v13+),
classic Dialog on v11. On v12+ close it with the header ✕.

- The header shows the creature's hit points next to its portrait (current /
  max, temp HP and a bar) with −1 / +1 buttons; damage spends temp HP first.
  Only the GM and the creature's owners see it. A **Sheet** button opens the
  character sheet.
- Tracks action, bonus action, reaction and movement for the current combatant.
- Movement is counted on every client. v13+ follows the real measured path
  (through the `moveToken` hook), including Ctrl+Z undo. v11/v12 measure a
  straight line from a per-client position cache.
- The movement budget uses the creature's fastest speed. A **Dash** toggle
  doubles it. The ± buttons step by one grid square in the scene's units.
- **Available options**: each Action / Bonus / Reaction box shows how many
  options are left ("Ready · 7 options"). The **Available** panel below has one
  tab per slot. It opens on the first slot that is still free, and a click pins
  the tab until the turn changes. Each tab lists only what can be used right now:
  - weapon attacks: equipped weapons, plus natural / unarmed weapons such as
    Unarmed Strike even when the system leaves them unequipped;
  - features with uses left (or no use limit).
  A fourth **Use** tab lists objects to use (consumables in stock, equipped
  gear, tools), one row per object, tagged with its cost (Action, Bonus, ...).
  Spells are not listed: use the **Cast** tile (under Movement).
  It also lists standard actions as chips: Dash, Disengage, Dodge, Help, Hide,
  Ready, Search (`CFG.standardActions`; Use an Object is left out because the
  Use tab lists the objects). **Cunning Action** adds
  bonus Dash / Disengage / Hide, and a melee weapon adds the **Opportunity
  Attack** reaction (natural / unarmed weapons such as Unarmed Strike count
  even when the system leaves them unequipped). Items are grouped by the
  activation type of each activity, so one item can appear in two tabs.
  - Clicking a weapon option rolls that weapon through the weapon macro (the
    same card as the **Attack** tile) and marks its activation slot.
  - Click an item to use it through the system, the same as from the sheet.
    In combat its slot is marked automatically.
  - **Opportunity Attack** opens the weapon picker; that attack marks the
    Reaction, not the Action.
  - A standard action chip marks its slot (Dash also doubles movement). With
    `CFG.announceStandard` on (default), it posts "Brakka takes the Dodge
    action." to chat.
  - If the slot is already used, the tab says so and dims the list, but
    everything stays clickable for GM rulings.
- **Automatic slots** (`CFG.autoMarkSlots`, default on): during a started
  encounter the Action / Bonus / Reaction slot is marked as soon as something
  is used. It works from the sheet, the Cast tile, the Features panel, and the
  weapon macro. The slot follows the activation type (Shield = Reaction, Healing
  Word = Bonus, a weapon attack = Action). Opportunity attacks rolled from the
  opportunity-attacks card count as the Reaction. It reads chat messages, so the
  GM's and the player's windows agree. Attack and damage roll messages do not
  mark anything, so one use marks one slot. Outside combat nothing is marked,
  because nothing would reset it. Dash is still a manual toggle (it may be an
  action or a Cunning Action bonus action). Click a slot to correct it.
- **Target panel**: lists your current targets (targets belong to the user, so
  this is what Attack and Cast will use). Each row shows the distance from the
  window's token (closest squares), the disposition colour, a health bar, and AC
  for the GM and the target's owners only. The health bar has no numbers, for
  anyone: green, amber at half or less, red at a quarter or less, grey at 0. Its
  fill moves in 10% steps, so hit points cannot be worked out from its width.
  Click a target to pan to it; ✕ untargets it,
  **Clear** untargets all. **Hostiles** targets every visible, standing token
  hostile to the window's token (a monster window targets the party; a neutral
  or tokenless window targets hostile-disposition tokens) and replaces the
  current targets. Hidden or unnamed tokens show as *Unknown creature* to
  players. It updates when targets change or tokens move. **Post** adds the
  targets to the chat summary without HP or AC.
- **Features**: limited-use features (Second Wind, Action Surge, Rage, Channel
  Divinity, Ki / Focus points, …) with uses left, activation and recovery
  period. **Use** runs the system's own item workflow, exactly like the sheet:
  uses are spent, healing and chat cards happen, and the matching Action /
  Bonus / Reaction slot is marked used (`CFG.autoMarkSlots`). A cancelled
  dialog leaves the slot free. If that slot is already used, the button turns
  amber but still works. Click a pip (or −/+ for features with more than 6
  uses) to fix the count by hand. Only owners and the GM can use or change them.
  `CFG.featureFilter: "active"` also lists unlimited action / bonus / reaction
  features. `CFG.featureTypes` picks the item types (default `["feat"]`).
- The **Cast** tile is greyed out and disabled ("No spells") when the shown
  actor has no spell items. It re-enables as soon as a spell is added.
- **Spell slots**: in the same panel, one row per slot level the actor has
  (1st–9th) plus Pact Magic with its slot level. Pips show slots left (−/+ above
  6). Click to spend or restore a slot; casting through Cast or the sheet
  updates it live. Owners and the GM only.
- **Death saves**: a character at 0 HP (or with leftover marks) gets a death-save
  panel above the action slots. **Roll death save** calls the system's
  `rollDeathSave`, so nat 1, nat 20 and stabilising follow the 5e rules. Click a
  success or failure mark to set it by hand; **Clear** resets both. Only owners
  and the GM can change them. `CFG.deathSaveTypes` picks the actor types
  (default `["character"]`). The chat summary shows the marks too.
- **Conditions panel**: active conditions and other applied effects on the
  window's creature, each with its icon and name. Conditions stored by the
  condition helpers also show their per-turn note (for example
  `End of turn · WIS save · DC 14` or `Action · STR (Athletics) check · DC 14`)
  and their source (the spell or feature that applied them). The panel appears
  only when the creature has a condition or a noted effect, and updates when
  effects change.
- **Turn reminders** (`CFG.conditionReminders`, default `true`): when the turn
  changes, Combat master announces the ending creature's end-of-turn notes
  (`Ghoul ends its turn: Paralyzed — End of turn · WIS save · DC 14`) and the
  new creature's start-of-turn and action / each-turn notes. Only the GM and
  the creature's owner are told about its conditions, and only while the
  Combat master window is open on that client.
- **Features** used from the window apply their configured effects (for example
  a monster feature that frightens) to the targets recorded on the usage card,
  with the per-turn note, like Cast Spell does. Attack and save features whose
  outcome is rolled later on the system card keep the system's own effects tray.
- Names: players see *Unknown creature* for hidden combatants, Secret-disposition
  tokens, and tokens whose Display Name isn't *Hover* or *Always*. Owners and the
  GM see real names, except in chat posts, where the GM is masked too.
- The chat summary follows the roll mode (v11–v13) or the message visibility mode
  (v14).
- Tiles launch the companion macros (Attack, Cast, Save, …) and pass the actor
  through a 5-second hint. The status line says "Started X." because Foundry does
  not wait for a script macro to finish. Macros you cannot run are skipped, and
  the built-in Save is used instead.
- **Skill** and **Ability** tiles are built in (no companion macro). Each opens a
  picker for the actor the window shows, with its modifiers ("Athletics (Str)
  +5", "Strength +3"), and remembers the last choice. Then it runs the system's
  own check, so the advantage / bonus dialog and module hooks apply. They use
  `rollSkill({ skill })` / `rollAbilityCheck({ ability })` on dnd5e 4.1+, and
  `rollSkill(key)` / `rollAbilityTest(key)` on older versions. Owners and the
  GM only.
- The Target panel header has **Hostiles**, **Clear** (when several targets),
  **Pick target** and **Pick multiple**. They show even when no actor is
  selected. **Pick target** replaces your targets with the next token you
  click. **Pick multiple** opens the target macro in multi-target mode: click
  tokens to add or remove them, then right-click, press Enter or Esc (or click
  empty canvas) to finish; your token selection and the view stay put while you
  pick. Starting a pick while a target picker is already armed switches modes
  cleanly. If the target macro is missing, the pick buttons are red and dashed,
  and clicking one opens the macro check.
- There is no Opportunity tile. The GM switches the watcher on and off by running
  `opportunity-attacks` from the macro directory or the hotbar. Its names stay
  reserved (`CFG.reservedMacroNames`), so the Attack tile never runs it by mistake.
- State is per client and not synced. It resets on a turn start, when the
  encounter is deleted, or on the end-combat reset flag.

### Installing the linked macros (GM/install-combat-macros.js)

Tiles whose macro cannot be found show **Macro not found**. To fix them all at
once, a GM pastes `GM/install-combat-macros.js` into a Script macro and runs it.

- It lists each linked macro as *Missing*, *Installed (up to date)* or
  *Installed (differs from bundle)*.
- Missing macros are created in the **Player** or **GM** macro folder, using
  the exact name Combat master looks for. Existing ones are moved there too,
  and an emptied old **Combat master** or **Foundry Macros** folder is removed.
- With **Let players run the player macros** on, player macros get default
  ownership *Observer*. `opportunity-attacks` is installed too, GM only; it has
  no tile, so drag it to the GM's hotbar.
- **Replace macros that differ** is off by default, because it overwrites edits.
- Players also need the core **Use Script Macros** permission. The installer
  warns when it is missing, but does not change it.

The installer is generated. After editing any bundled macro, rebuild it:

```
node tools/build-installer.mjs
```

---

## Target picker (target-next-clicked-token.js)

Player macro; Combat master's **Pick target** / **Pick multiple** buttons run
the same script.

- Run the macro (or **Pick target**) and click a token: it replaces your targets
  and the picker closes. The view snaps back to the token you had selected when
  you armed the macro.
- **Shift-click** a token to start a multi-target selection: the token is added
  (or kept) and the picker stays armed. In multi-target mode every click toggles
  that token in your targets, so you can click several tokens in a row without
  holding Shift. Right-click, Enter, Esc or clicking empty canvas finishes and
  keeps the targets picked so far.
- **Pick multiple** in Combat master arms multi-target mode directly. While
  armed, your previous token selection is restored after each click and the
  view is not moved, so Combat master keeps showing the same creature.
- Clicking empty canvas, pressing Esc or right-click cancels a single-target
  pick without changing your targets. Changing scene, or running the macro
  again while armed, cancels the picker.
- Uses `TokenLayer#setTargets(ids, { mode })` on v13+ and
  `Token#setTarget` on v11–v12.

---

## Turn guide, Starfinder 2e (sf2e-turn-guide.js)

Foundry v13–v14, Starfinder 2e (`sf2e`); also runs on Pathfinder 2e. One
self-contained macro with no companion macros. It is not part of the
install-combat-macros installer; in the module it is filed under
**Starfinder**.

The four steps sit in a row at the top. **Back** / **Next** walk through them in
order, and a click on a step jumps to it.

1. **Start**: portrait, HP, temp HP, AC, shield, conditions, and the actions
   this turn (3, minus slowed / stunned, plus quickened). Dying creatures get a
   **Roll Recovery check** button.
2. **Target**: visible enemies sorted by distance, plus your current targets.
   Click the box to target or untarget. **Nearest** targets the closest enemy
   only.
3. **Act**: action pips (click one to correct it) and a reaction toggle.
   - **Strikes**: the system's own attack variants, MAP included. The variant
     that matches the attacks made this turn is highlighted. After an attack,
     **Damage** / **Critical** show on that weapon. ▸ opens auxiliary actions
     (Reload, Draw, grip changes).
   - **Basic actions**: Stride, Step, Take Cover, Raise a Shield (with a
     shield), Interact, Seek, Demoralize (needs a target), Stand or Drop Prone,
     Escape (when held). Each runs `game.pf2e.actions` when the action exists,
     else posts a chat line, then spends its cost.
   - **Cast a spell** opens the sheet, then asks for the cost. **Other** takes
     any cost, free or reaction, with an optional name.
4. **End**: turn log, **Post summary**, **End turn** (`Combat#nextTurn`),
   **New turn**.

- State is per client, keyed by combatant. Actions and the reaction reset when
  that creature's turn starts.
- A cancelled attack dialog spends nothing. A cancelled basic action still
  spends; click a pip to give it back.
- Damage is applied from the system's damage chat card.

---

## Opportunity attacks (opportunity-attacks.js)

GM only. The active GM runs it once per session (and again after a reload so the
chat buttons work). Re-running applies edits without a reload. The active GM
must be viewing the scene.

- v13+ checks the whole path square by square, so leaving reach mid-move
  triggers even if the token ends back inside. Teleports and undo are ignored.
  v11/v12 check start → end only.
- Reach comes from reach weapons only; creature size does not add reach. Reach is
  converted on metre scenes (×0.3); unknown units are treated as feet.
- Skips dead or incapacitated attackers, attackers whose reaction is marked used,
  and disengaged movers (status or effect based; dnd5e itself does not track
  these).
- Prompt cards are whispered to the GMs and show reach in ft (plus metres when
  converted).

## Cast spell (cast-spell.js)

dnd5e 2.x–6.x. The cast dialog and target resolution use the dnd5e activity
system (4.x+, including the 2024 PHB spells).

- Uses the Combat master hint if it is under 5 seconds old, else the single
  selected token, else your assigned character. Several selected tokens stop the
  macro with a warning.
- The picker lists spells by level with school, casting time, range,
  concentration/ritual, unprepared/no-slot tags and, from the spell's activity:
  - saving throw ability and spell DC (for example `DEX save · DC 13`),
  - spell attack kind and bonus (`Ranged attack +5`),
  - damage or healing at the spell's own level (`8d6 Fire`,
    `2d8 + 3 Hit Points`),
  - upcast increase (`↑ +1d6/slot`),
  - area of effect (`20-foot Sphere`, `15-foot Cone`,
    `100-foot-long, 5-foot-wide Line`).
- Clicking a spell (or Enter in the search box for the first match) opens the
  **Cast** dialog:
  - **Activity**, only when the spell has several (Sleep, Banishing Smite, …).
  - **Cast at level**: every slot level with slots, plus Pact Magic when its
    level is high enough, with slot counts. Defaults to the lowest level that
    still has a slot. The preview updates live: area of effect, saving throw
    ability and DC, damage/healing **scaled to the chosen slot** (Fireball 8d6
    at 3rd, 10d6 at 5th; Blight 9d8 at 5th; Cure Wounds 4d8 + 3 at 2nd),
    half/none on a successful save, and the targets. For a spell that fires
    several projectiles (Magic Missile) the preview also shows how many darts
    the chosen level creates and how they are split across the targets (`4
    darts · Nabila Soroka ×2 (2d4 + 2 Force), Ghoul ×1 (1d4 + 1 Force)`). If a
    leveled spell's formula does not change when upcast and its extra attacks
    are not split automatically (Scorching Ray rays), the dialog says so
    instead of silently rolling the base formula.
  - **Targets** currently targeted by the user. For an area spell the dialog
    says that the template placed after Cast sets the targets instead.
  - **Map area preview.** While the dialog is open for an area spell, a
    read-only overlay of the spell's area is shown on the map (Foundry's Region
    placement preview, clipped against walls). Move the pointer over the map to
    move it: creatures it would catch are outlined in gold and listed next to
    the pointer (`Would catch: …`). Nothing is placed or spent while choosing
    options: clicking the map does not confirm the overlay, and the hint hides
    while the pointer is over the dialog. Changing **Activity** or **Cast at
    level** updates the overlay for the new area, or removes it when that
    activity has no area. Cancelling or closing the dialog removes the overlay
    without creating a Region. Map edge panning is paused while the preview is
    shown. Spells without an area, or maps where this client cannot place
    templates (no scene, older dnd5e without `TemplatePlacement`, or no Create
    Region permission), show no overlay.
  - **Roll saving throws** and **Roll damage** checkboxes for save spells. For
    an area spell the save option reads `Roll … saving throws for each creature
    caught in the area` and is enabled even when nothing is targeted.
  - Cast spends the selected slot and runs the system's activity workflow for
    consumption, concentration, templates and effects. Utility, summon, check
    and other non-damaging activities open the system's own usage dialog.
- **Area spells** (Fireball, Burning Hands, Lightning Bolt, Moonbeam,
  Thunderwave, Mass Cure Wounds, …; dnd5e 6.x on Foundry v13+ with Regions):
  - Clicking Cast starts the system's template placement
    (`TemplatePlacement.fromActivity`) **before** the slot is spent. The ghost
    area follows the cursor; the tokens it currently catches are outlined in
    gold and listed next to the cursor (`Caught: Ghoul, Skeleton ×3`), updated
    as the area moves.
  - Right-click or Esc cancels placement: nothing is spent and no card is
    posted (`… was not cast — no area was placed.`).
  - The caught list respects walls: dnd5e's template region is restricted
    against walls, and the preview is clipped the same way. It also respects
    token visibility: hidden tokens and tokens the caster cannot see are never
    outlined or targeted, and the caster's own token is excluded.
  - Once the template is placed, every visible creature caught in it becomes
    the target instead of the tokens targeted beforehand: the caught tokens are
    recorded as the usage card's targets, each rolls its saving throw against
    the spell DC, and the damage (or healing) card lists the same targets so
    the GM's damage tray applies full / half / no damage per creature from its
    own save result. With nobody caught the saves are skipped, the
    notification says `no creatures in the area`, and damage is still rolled.
  - Every placed area records the casting token in `flags.dnd5e.origin`. Area
    spells that originate from the caster's token — Self-range templates such
    as Burning Hands, Thunderwave, Lightning Bolt and Detect Magic, and
    emanation/radius templates — are also attached to that token
    (`attachment.token`), so they are marked as originating from the character
    and move with it while they last.
  - Once the cast has resolved (saves and damage rolled, card posted), the
    placed area is removed from the map for instantaneous spells (Fireball,
    Burning Hands, Lightning Bolt, Thunderwave, Mass Cure Wounds, …). Area
    spells that last for a duration (Moonbeam, Web, Entangle, …) keep their
    template on the map as part of the ongoing effect. Utility spells whose
    area the system's own usage dialog places (for example Elementalism) are
    marked and cleaned up the same way.
  - If the area cannot be placed (no scene open, no `REGION_CREATE`
    permission, or an older dnd5e without `TemplatePlacement`), the dialog says
    so and the cast falls back to the tokens targeted beforehand. Utility
    spells with an area (Detect Magic) show the area in the preview and place
    it from the system's own usage dialog as before.
- **Save spells.** After the cast card is created:
  - each target recorded on the card rolls its saving throw against the caster's
    spell DC (the system roll card shows the ability, total, DC and success or
    failure);
  - the damage is rolled with the spell scaled to the slot used (`10d6` for a
    5th-level Fireball) and linked to the cast card;
  - dnd5e's damage tray on the GM's client multiplies by save outcome: full on
    a failed save, half for `half` on a successful save, none for `none`. The GM
    clicks Apply as usual. A notification summarises the DC, who passed/failed
    and the damage total.
  - For a non-area spell with no targets selected (or an area spell with
    nobody in the area) the saves are skipped and damage is still rolled; the
    card's own save button can be used afterwards.
- **Conditions / applied effects.** After a spell resolves, the effects
  configured on its activity (dnd5e's *Applied Effects*, for example Hold
  Person → Paralyzed, Ray of Sickness → Poisoned, Entangle → Restrained) are
  applied to the right targets:
  - attack spells (single-target system flow and multi-projectile spells) apply
    them to every target that was hit;
  - save spells apply them to the targets that failed their save; an effect
    marked *Always Apply* (`onSave`) is also applied to targets that succeeded;
    targets whose save was not rolled are left alone (the usage card's own
    effects tray can still apply them);
  - damage / healing / utility spells apply them to the recorded targets, or to
    the caster for a self-range spell (works with no targets selected).

  Each applied effect gets a per-turn note when its text asks for a save or
  check tied to the creature's turn: `[[/save ability=wis]]` at the end of each
  of its turns → `End of turn · WIS save · DC 14`; `[[/check ability=str
  skill=ath]]` as an action against your spell save DC → `Action · STR
  (Athletics) check · DC 14`. The DC comes from the effect's `dc=` value when
  given (for example `dc=20`), otherwise from the caster's spell save DC. The
  note is stored on the applied effect as `flags.world.conditionNote`, so
  Combat master lists it and reminds on the creature's
  turn. Effects without such text (Poisoned until the end of your next turn)
  are still applied, just without a note. Re-applying an effect from the same
  source refreshes the existing effect instead of stacking a duplicate.
  Targets the caster cannot edit (a player's spell on a monster) are relayed
  to the GM as a whispered **Apply** card; the active GM's client applies them
  automatically when the Foundry Macros module is enabled, otherwise the GM
  clicks Apply. Multi-projectile attack cards also get an **Apply Condition**
  button (the same picker as weapon cards) for extra conditions and notes.
- **Multi-projectile damage spells** (Magic Missile, including older/imported
  copies; 3 darts at 1st level, one more per slot level above):
  - The darts are split across the targeted creatures; by default as evenly as
    possible with the first targets taking any remainder (3 darts on 2 targets
    = 2 + 1; 4 darts on 3 targets = 2 + 1 + 1). A single target takes every
    dart, and with no target selected all darts are rolled together as one
    un-targeted roll (`3d4 + 3`). With fewer darts than targets the last
    targets get none; the Cast dialog says so.
  - With two or more targets the Cast dialog shows a **Darts per target**
    editor: `−` / `+` buttons and a number field per target, plus **Even
    split** to return to the default. The total always equals the dart count
    (moving one projectile takes it from another target; typing a number
    rebalances the rest), and the split preview updates as you edit. Changing
    the slot level revalidates the choice against the new dart count, falling
    back to the even split if it no longer fits.
  - Each target with darts gets its own damage card (`1d4 + 1` for one dart,
    `2d4 + 2` for two, …), linked to the cast card and recording only that
    target, so dnd5e's damage tray applies each share once to the right
    creature instead of the same roll to every target. Targets with 0 darts
    get no card. A notification lists the split and totals, and the GM clicks
    Apply on each card as usual.
  - Some imported/older Magic Missile items store the whole volley in one
    formula (`3d4 + 3` for three darts instead of `1d4 + 1` per dart). When the
    base-level formula divides evenly by the base dart count the Cast dialog
    shows the per-dart formula (`1d4 + 1 Force per dart`) and each roll divides
    it first, so a two-dart share still rolls `2d4 + 2`, never `6d4 + 6`.
  - The Cast dialog preview updates with the slot level, target count and
    allocation and shows the exact split before Cast (for example `Nabila
    Soroka ×3 (3d4 + 3 Force), Ghoul ×0, Skeleton ×1 (1d4 + 1 Force)`).
- **Attack spells** open the system attack roll dialog at the chosen slot; the
  card's Damage button rolls the damage at the same cast level (Guiding Bolt
  4th = 7d6). **Damage and healing activities** (Magic Missile, Cure Wounds)
  roll at the chosen slot immediately after the cast card, without the extra
  roll dialog.
- **Multi-projectile attack spells** (Scorching Ray rays, Eldritch Blast
  beams):
  - The projectile count comes from the labelled formula in the 2024 spell
    description (`[[@item.level + 1]]{Total Rays}`,
    `[[…]]{Total Beams}`) when present, otherwise from a built-in fallback:
    Scorching Ray fires 3 rays at 2nd level and one more per slot level above;
    Eldritch Blast fires 1 beam up to character level 4, 2 at levels 5–10,
    3 at 11–16 and 4 at 17+.
  - The Cast dialog shows the count (`2d6 Fire damage per ray · 3 rays`),
    the split across targets, and for two or more targets the same per-target
    allocation editor (**Rays per target** / **Beams per target**; even split
    by default, total always equal to the projectile count). With no targets
    the attack rolls are made untargeted; with one target every projectile
    goes at it. The upcast note that says extra rays must be rolled by hand
    is no longer shown for these spells.
  - After Cast the system's **Attack Roll** dialog opens once (advantage /
    normal / disadvantage, situational bonus, roll mode). Every projectile
    then makes an independent d20 roll with the same configured formula, in
    target order. One combined attack card lists each projectile's target,
    d20s (the dropped advantage/disadvantage die is struck through), bonus,
    total and Hit / Crit / Miss result, with a summary such as `1 crit · 1
    hit · 1 miss` and `· Advantage` / `· Disadvantage` when relevant. Critical
    hits are natural 20s or the activity's critical threshold; natural 1s
    always miss. Target AC is compared when the target records one (the
    `vs AC …` note is only added when the caster is a GM); an unknown AC is
    shown as `No AC` and does not stop the hit's damage roll.
  - Every target with at least one hit gets one native dnd5e damage card
    automatically, linked to the cast card and recording only that target so
    the GM's damage tray applies it as usual. Damage is rolled at the cast
    level and scaled for the hits: each normal hit adds the damage once and
    each critical hit adds its dice again (Scorching Ray 2d6: 1 normal hit =
    `2d6`, 1 critical = `4d6`, 1 normal + 1 critical = `6d6`). Targets with no
    hits get no damage card; if every projectile misses no damage is rolled.
    With no targets selected the hits are rolled as one untargeted damage
    card. A notification summarises the rays, hits, criticals and damage.
  - Cancelling the Attack Roll dialog leaves the cast card (and the spent
    slot) and posts no attack or damage cards. The cast card for these spells
    has no Attack or Damage buttons, so a stray single attack or un-multiplied
    damage roll cannot be fired from it.
  - On dnd5e versions without the attack-roll / linked-damage APIs these
    spells keep the system's single attack flow.
- Asks before casting an unprepared spell or when the chosen level has no slot
  left; casting anyway keeps the chosen level for scaling and does not spend a
  slot.
- Spells without activities (dnd5e 2.x/3.x items) fall back to `item.use()`.
- No scene is needed for non-area spells; area spells place their template on
  the current scene and fall back to the selected targets when there is no map.
- `CFG.autoRollSaves` and `CFG.autoRollDamage` (both default `true`) turn off the
  automatic target saves / damage for save spells.
- `CFG.removeAreaAfterCast` (default `"instant"`) controls the placed area
  template: `"instant"` removes it after an instantaneous area spell resolves,
  `"always"` removes every cast area (including duration spells such as
  Moonbeam), and `"never"` leaves templates on the map.

## Saving throws (roll-saving-throw.js)

- Select the tokens first (player or GM), run the macro, pick the ability and
  optionally enter a DC (for example a spell's save DC). A DC becomes the roll's
  target, so each roll card shows the DC and success/failure, and the
  notification counts passed and failed saves. Leave the DC blank for a plain
  roll.
- The dialog lists the actors the roll will cover.
- Uses `rollSavingThrow` on dnd5e 4.1+ and `rollAbilitySave` on 4.0 and earlier.
- Each unlinked token rolls separately; a linked actor rolls once.
- `CFG.fastForward` (default `false`) skips each actor's roll dialog;
  `CFG.defaultDC` pre-fills the DC field (default blank).
- Offers a Concentration save when the system supports it (DC 10 unless a DC
  is entered).
- Cancelled rolls are counted separately.

## Conditions & per-turn notes (shared by the macros)

The Cast Spell, weapon attack, Combat master and Apply Condition macros share
one condition engine (the same block is pasted into each, so every macro still
works on its own):

- **Where conditions come from.** Cast Spell applies the spell activity's own
  configured effects automatically (attack hits, failed saves, utility /
  damage / healing targets or the caster for a self-range spell). Extra or
  manual conditions use the picker: the **Apply Condition** button on weapon
  hit cards and multi-projectile spell attack cards, or the **Apply Condition
  to Next Token** macro (`GM/apply-condition-next-token.js`, GM only).
- **Per-turn note.** A note says when a condition asks for a check or save
  each turn, and against what DC, for example
  `End of turn · WIS save · DC 14`, `Start of turn · WIS save · DC 14`,
  `Action · STR (Athletics) check · DC 14` or `Each turn · WIS save · DC 14`.
  - Auto-inferred from the applied effect's text: dnd5e `[[/save …]]` and
    `[[/check …]]` enrichers plus timing phrases ("at the end of each of its
    turns", "at the start of each of its turns", "takes an action to make a …
    check", "on each of its turns"). The DC is the enricher's numeric `dc=`
    when present, otherwise the caster's spell save DC (`dc=@attributes.spell
    .dc` or "your spell save DC"). Works with the 2024 PHB spell effects
    (Hold Person, Blindness/Deafness, Entangle, Web-like restraint effects,
    Bestow Curse, Confusion, Fear, Tasha's Hideous Laughter, …).
  - In a picker, choose when, the save / check and the DC (blank uses the
    caster's spell save DC when there is one). "No note" applies the condition
    without one.
  - Stored on the applied ActiveEffect as `flags.world.conditionNote`:
    `{ when: "end"|"start"|"action"|"turn"|"special", roll: "save"|"check"|"",
    ability: "wis", skill: "", dc: 14, source: "Hold Person" }`. The source
    name is kept in `flags.world.sourceName`.
- **Applying to creatures you do not own.** A player's cast on a monster
  cannot update the monster's effects. The client posts a whispered card for
  the GMs listing each target, condition and note. With the Foundry Macros
  module enabled, the GM client handles the card automatically as soon as it
  appears (the module arms the shared hooks at startup); otherwise the GM
  clicks **Apply** on the card. The Apply button is also there for a retry if
  something failed.
- **Combat master** shows the conditions on the window's creature with their
  notes and reminds the GM / owner when a creature's turn starts or ends. See
  the Combat master section.
- **Apply Condition to Next Token** (`GM/apply-condition-next-token.js`): GM
  only. Pick the condition, optionally a per-turn note (when, check/save, DC),
  then click a token; Shift-click removes the condition. Exhaustion is handled
  as a level (`system.attributes.exhaustion`, set or +1, Shift-click lowers by
  1) and ignores the note fields. Re-running the macro while the dialog is
  open or the click picker is armed cancels it.
