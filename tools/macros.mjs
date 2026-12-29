// Shared macro catalogue for the macro installer and the Foundry module.
//
// `name` is the first name a launcher (Combat master) looks for, so a freshly
// created macro always resolves. `aliases` are the other names it accepts: a
// macro already using one of them counts as installed.
//
// `folder` is the Macro folder the macro is filed under in Foundry's macro
// directory. The module and the installer create these folders as needed and
// move bundled macros that are still in an older folder.
//
// `players: true` means the macro is meant for players; the installer can give
// players Observer ownership on it. `installer: true` includes it in the
// generated GM macro `GM/install-combat-macros.js`.

export const MACROS = [
  {
    key: "combat",
    name: "combat-master",
    aliases: ["Combat master", "Combat Master"],
    file: "player/combat-master.js",
    folder: "Player",
    img: "icons/svg/combat.svg",
    players: true,
    installer: true
  },
  {
    key: "attack",
    name: "weapon-attack-damage",
    aliases: ["Weapon Attack & Damage", "Attack"],
    file: "player/weapon-attack-damage.js",
    folder: "Player",
    img: "icons/svg/sword.svg",
    players: true,
    installer: true
  },
  {
    key: "cast",
    name: "cast-spell",
    aliases: ["Cast a spell", "Cast Spell"],
    file: "player/cast-spell.js",
    folder: "Player",
    img: "icons/svg/book.svg",
    players: true,
    installer: true
  },
  {
    key: "sf2e-turn-guide",
    name: "sf2e-turn-guide",
    aliases: ["SF2e Turn Guide", "Turn Guide (SF2e)"],
    file: "player/sf2e-turn-guide.js",
    folder: "Starfinder",
    img: "icons/svg/combat.svg",
    players: true,
    installer: false
  },
  {
    key: "save",
    name: "roll-saving-throw",
    aliases: [
      "Roll Saving Throw", "Saving Throw", "saving-throw", "roll-saving-throws",
      "Saving Throws", "Roll Save", "Save"
    ],
    file: "player/roll-saving-throw.js",
    folder: "Player",
    img: "icons/svg/shield.svg",
    players: true,
    installer: true
  },
  {
    key: "target",
    name: "target-next-clicked-token",
    aliases: ["Target Next Clicked Token", "target-next-clicked-token-lite"],
    file: "player/target-next-clicked-token.js",
    folder: "Player",
    img: "icons/svg/eye.svg",
    players: true,
    installer: true
  },
  {
    key: "opportunity",
    name: "opportunity-attacks",
    aliases: ["Opportunity Attacks"],
    file: "GM/opportunity-attacks.js",
    folder: "GM",
    img: "icons/svg/lightning.svg",
    players: false,
    installer: true
  },
  {
    key: "turn",
    name: "End Turn",
    aliases: ["end-turn", "Next Turn"],
    file: "player/end-turn.js",
    folder: "Player",
    img: "icons/svg/clock.svg",
    players: true,
    installer: false
  },
  {
    key: "end-combat",
    name: "End Combat",
    aliases: ["end-combat"],
    file: "GM/end-combat.js",
    folder: "GM",
    img: "icons/svg/skull.svg",
    players: false,
    installer: false
  },
  {
    key: "add-selection",
    name: "Add Selection to Combat",
    aliases: ["add-selection-to-combat", "Add Selected Tokens to Combat"],
    file: "GM/add-selection-to-combat.js",
    folder: "GM",
    img: "icons/svg/combat.svg",
    players: false,
    installer: false
  },
  {
    key: "encounter-builder",
    name: "NPC Encounter Builder",
    aliases: ["create-encounter-macro", "Create Encounter"],
    file: "GM/create-encounter-macro.js",
    folder: "GM",
    img: "icons/svg/mystery-man-black.svg",
    players: false,
    installer: false
  },
  {
    key: "scene-setup",
    name: "Scene Setup",
    aliases: ["scene-setup", "Scene Settings"],
    file: "GM/scene-setup.js",
    folder: "GM",
    img: "icons/svg/village.svg",
    players: false,
    installer: false
  },
  {
    key: "condition",
    name: "Apply Condition to Next Token",
    aliases: ["apply-condition-next-token", "Apply Condition"],
    file: "GM/apply-condition-next-token.js",
    folder: "GM",
    img: "icons/svg/aura.svg",
    players: false,
    installer: false
  },
  {
    key: "rune-seal",
    name: "Rune Seal",
    aliases: ["rune-seal"],
    file: "puzzle/rune-seal.js",
    folder: "Puzzle",
    img: "icons/svg/scroll.svg",
    players: true,
    installer: false
  },
  {
    key: "create-seal-scene",
    name: "Create Drowned Seal Scene",
    aliases: ["create-drowned-seal-scene"],
    file: "puzzle/create-drowned-seal-scene.js",
    folder: "Puzzle",
    img: "icons/svg/d20.svg",
    players: false,
    installer: false
  },
  {
    key: "check-seal-scene",
    name: "Check Drowned Seal Scene",
    aliases: ["check-drowned-seal-scene"],
    file: "puzzle/check-drowned-seal-scene.js",
    folder: "Puzzle",
    img: "icons/svg/eye.svg",
    players: false,
    installer: false
  }
];
