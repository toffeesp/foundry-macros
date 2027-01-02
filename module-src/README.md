# Foundry Macros module

A Foundry VTT add-on module that installs every script macro in this bundle
into the world. Compatible with Foundry v11–v14.

## Install

### From a manifest URL

In Foundry Setup: **Add-on Modules → Install Module → Manifest URL**. Paste the
repository's release manifest URL:

```
https://github.com/OWNER/REPO/releases/latest/download/module.json
```

### From a folder

1. Copy the `foundry-macros` folder (the one containing `module.json`) into
   your Foundry `Data/modules` folder.
2. Restart Foundry and enable **Foundry Macros** in *Manage Modules*.
3. Log in as the active GM. A dialog lists the macros as *Missing*,
   *Installed*, or *Installed (differs from bundle)*.
4. Leave **Let players run the player macros** checked, then click **Install**.

Macros are filed into separate macro folders: **Player**, **Starfinder**,
**Puzzle**, and **GM**. Existing macros are found by name, so a macro you
renamed to one of the accepted names counts as installed. An update moves
existing bundled macros into their folder and removes an emptied old
**Foundry Macros** or **Combat master** folder.

After installing, drag the macros you want onto the hotbar. Combat master's
*Attack*, *Cast*, *Save*, and *Target* buttons launch the installed macros
automatically (the Target panel has *Pick target* and *Pick multiple*).

## Updating

Replace the module folder with the new build and restart Foundry. The next GM
login prompts to update. **Replace macros that differ from the bundle** is off
by default, because it overwrites your edits.

## Macro card buttons

Weapon Attack cards use delegated Roll Damage / GM Apply / Apply Condition
buttons from `player/weapon-attack-damage.js`. The module arms those handlers at
startup by loading the bundled attack script in arm-only mode, so the buttons
work without running the macro first in the session.

The same arm-only run installs the shared condition hooks on every client: the
condition picker for card **Apply Condition** buttons and the GM-side handler
that automatically applies whispered *pending conditions* cards (conditions a
player's spell or card applied to a creature the player does not own).

## Permissions

- Player macros get default ownership *Observer* when the option is checked.
- Players also need the core **Use Script Macros** permission
  (*Game Settings → Configure Permissions*). The dialog warns when it is
  missing.
- `opportunity-attacks`, `end-combat`, the condition macro, the selection macro,
  the NPC Encounter Builder, Scene Setup, and the Drowned Seal scene macros
  stay GM only.

## Re-running the installer

The prompt is skipped once the installed bundle hash matches the module. A GM
can open the dialog again from the browser console (F12):

```js
game.foundryMacros.open();
```

Or install without the dialog:

```js
game.foundryMacros.install({ players: true, replace: false });
```

## Build

Build the installable folder from the repository root:

```
node tools/build-module.mjs
```
