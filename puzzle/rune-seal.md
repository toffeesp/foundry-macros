# The Drowned Seal

A rune-lock puzzle for a dungeon crawl, built for a party of levels 1–4. It plays in
15–30 minutes, needs one room, and cannot hard-block the party.

- **Interactive version:** `rune-seal.js` (Foundry VTT script macro)
- **The lock:** four stone rings, six runes each
- **The answer:** Wave, Mountain, Star, Sun, left to right
- **The lesson:** read the mosaic with the water, not against it

---

## The room

A round cistern chamber, 30 feet across, flooded to the knee with cold, still water.
On the far wall, an iron door is rusted into its frame. Four stone rings, three feet
across, lie flat in a raised dais before the door, like the numbers of a dial. Each
ring carries the same six runes, cut deep and worn smooth in places. A mosaic floor
runs from the inlet in the south wall toward the door.

The water enters through a cracked grate in the south wall. It leaves through a
drain under the door. The mosaic tiles are worn thin and pale on their upstream face.

### Read aloud

> The door is iron and older than the hall around it. Before it, four stone rings lie
> flat in a low dais, like the numbers of a dial, and each ring bears the same six
> marks: a wave, a mountain, a star, a sun, a moon, and a flame. The floor beneath
> your boots is a mosaic, but the water has taken most of the colour out of it.
> Somewhere behind the wall, water is moving.

---

## The six runes

| Glyph | Rune | Reads as |
|-------|------|----------|
| ≋ | Wave | river, rain, the inlet, the drain |
| ▲ | Mountain | stone, the peak, the frame itself |
| ✶ | Star | night sky, distance, guidance |
| ☀ | Sun | day, heat, the surface world |
| ☾ | Moon | tides, cold light, the tide that fills the cistern |
| ✹ | Flame | fire, the forge, the old lamp brackets |

Only four matter. Moon and Flame are decoys, and they are the two most tempting
choices for a party that expects a night-and-day or fire-and-water riddle.

---

## The clues

Give the party at least two ways in. One is enough to solve, and the macro gives a
safety net anyway.

### 1. The mosaic (the main clue)

Four mosaic panels lie in a line on the west floor, climbing from the south inlet
toward the door: at the bottom, a river pouring into a cave mouth; then a peak above
cloud; then a field of stars; then a sun over a doorway.

Read them the way you read a page, top to bottom, and you get **Sun, Star, Mountain,
Wave** — the wrong order. Read them with the current, from the inlet up to the door,
and you get **Wave, Mountain, Star, Sun** — the answer.

**Investigation DC 12:** the tesserae are worn smooth on one face of every panel.
The wear faces south, back toward the inlet. The mosaic was meant to be read
upstream to downstream, with the water.

### 2. The plaque (the fallback clue)

A brass plaque beside the door, green with verdigris, reads:

> *Read as the water reads. Low to high, then the door.*

**Investigation DC 10** to find it under the silt. Any character who searches the
door frame finds it without a check if they say they are looking at the frame.

"Low to high" is also a second justification for the order: water at the bottom,
stone above it, sky above that, sun at the top. A vertical ladder, laid flat.

### 3. The carvings (the confirmation clue)

Above the door, four shallow niches are carved one above the other: a channel for
water, a block of dressed stone, a star, a rayed disc. The same four signs, in the
same order, stacked.

**Perception DC 10** to notice them through the rust streaks. **Arcana DC 13** or
**Religion DC 13** to confirm these are a sequence, not decoration.

---

## The answer

> **Ring 1: Wave. Ring 2: Mountain. Ring 3: Star. Ring 4: Sun.**

Set left to right, as the rings face the door.

The logic, in one sentence: the inscription climbs from the lowest thing in the
world to the highest, and the mosaic must be read downhill, with the water.

---

## Failure and feedback

The macro reports **how many rings held the right rune** at the last wrong press.
That turns 1,296 combinations into a five-minute deduction. Never remove this unless
the table wants a pure logic grind. Turning a ring hides the count again ("the rings
have moved — press the seal to test them"), so every test costs a press.

Every press is whispered to the GM as `Attempt n: count/4`, so the GM can count
pulses and start the flood without tracking presses by hand.

**Cold pulse.** Each wrong press after the first sends a pulse of cold through the
water: **DC 12 Constitution save, 1d4 cold damage on a failure.** Cap it at three
pulses. After that the seal stops hurting them and starts flooding the room.

**Flooding (fail forward).** After the fourth wrong press, the drain under the door
reverses and the water rises one foot per round. The chamber is ten feet deep, so
the party has ten rounds to leave, swim, or solve it. If they retreat and return an
hour later, the cistern has drained again and the rings are where they left them (the
macro keeps the rings and the attempt count in shared state, so they survive a reload).

No wrong answer kills anyone. The puzzle costs time, a few hit points, and pride.

---

## Optional complication

If the table wants a fight with its puzzle, two suits of **animated armour** (CR 1
each) stand in alcoves either side of the door. They animate after the third wrong
press. Use one for a party of levels 1–2, both for levels 3–4.

They do not attack the party while the rings are being turned. They attack whoever
pressed the seal. That makes the last correct press a real decision.

---

## The reward

Behind the door, on a dry ledge above the waterline:

- Two **potions of healing** in wax-sealed clay flasks
- 90 gp in corroded coins, half of them unreadable
- A **brass key** stamped with a heron, still bright (plot hook)
- A scroll tube holding a partial map of the level below

---

## Scaling the clues

| Party level | Change |
|-------------|--------|
| 1–2 | Keep the plaque and the carvings. Drop the mosaic entirely; the answer is given by two sources. |
| 3–4 | Run as written. The reversed mosaic reading costs them one wrong press. |
| 5+ | Remove the plaque. Leave only the mosaic and the carvings, and let the correct-count feedback start at "the seal gives no sign" for the first press: set `CFG.silentFirstPress = true`. |

---

## Running the macro

1. Create a **Script** macro named `Rune Seal` in Foundry.
2. Paste all of `rune-seal.js` into it and save.
3. Set the macro's ownership so players have at least **Observer**.
4. **Run it once as GM.** That creates the journal entry `Rune Seal — State`
   (`CFG.stateJournal`) with no pages, owned by all players, which holds the shared
   puzzle state. A player who runs the macro before that is told to ask the GM.
5. Put it on the hotbar and let a player run it when the party reaches the door.
6. The players turn the rings and press the seal. Every open window updates when
   anyone turns a ring. The GM gets an extra **Reset** button, which clears the
   shared state for everyone.

The state lives in `flags.world.runeSeal` on that journal. Players need Owner on it
so their turns can be saved, which also means a player could edit it from the
console. That is acceptable for a table puzzle.

Each ring turn saves only that ring, and each press saves only its own fields from
the freshest copy of the journal, so players turning different rings at the same
time do not undo each other. Two players turning the *same* ring at the same instant
can still lose one of the two clicks. A journal saved by an older version of the
macro (rings stored as a list) is converted automatically the first time the macro
runs.

The answer is stored as a hash, so a player who opens the macro text does not see
the solution in plain sight. With six runes per ring the hash is easy to brute force;
do not rely on it for a determined cheater; rely on the fact that they would rather
solve it.

### Changing the answer

The GM can build a new seal in the console, after running the macro once as GM
(the helper exists only on a GM client):

```js
game.__runeSealBuild(["sun", "moon", "wave", "star"])
// => ["0x...", "0x...", "0x...", "0x..."]
```

Paste the four values into `CFG.seal` in the macro, left to right. Rune ids are the
`id` values in `CFG.runes`.

---

## Running the scene

`create-drowned-seal-scene.js` is a GM-only script macro. Run it once and it builds
the whole encounter:

- the battlemap: drawn as SVG, rasterised to a PNG in the browser, then uploaded to
  `worlds/<your world>/drowned-seal/` (the macro creates that folder itself; if the
  world folder is read-only it tries `assets/drowned-seal/`)
- a 12 × 12 scene with walls that block movement and sight, plus a working door
- two braziers and a cold glow at the inlet
- a player handout journal and a GM notes journal, linked as notes on the scene. Both
  start hidden from players; share the handout when the party examines the door.

The macro views the new scene for you but does not activate it. Put the party's tokens
in the chamber, then activate the scene. The map is lit globally so it reads at the
table.

The macro writes the image and the lighting where your Foundry build keeps them,
chosen from the scene schema rather than the version number:

- image: `scene.levels[i].background.src` and `.color` on v14 (the v14 Scene schema
  has `levels` and `initialLevel` and no `background` or `backgroundColor` field),
  `background.src` and `backgroundColor` on v10–v13, `img` only on older builds
- lighting: `scene.environment.darknessLevel` and `environment.globalLight` on v12
  and later, `darkness` and `globalLight` on v11

It also checks that the chosen image decodes before it is used.

If your hosting provider blocks file uploads, the macro falls back to an inline
background and tells you so. The scene still works, but the image (about a megabyte)
is stored inside the scene and sent to every client; upload a file and swap it in
when you can.

If the scene opens with no map, run `check-drowned-seal-scene.js` as GM. It reports the
image a scene is pointing at, whether that file exists, whether the browser can decode
it, and whether the decoded image has any visible pixels. It then checks the scene
against what the create macro builds (35 walls with 1 door, 3 lit lights, 2 linked
notes, hidden GM notes, a 100 px grid, 1200 × 1200, global light) and marks each item
PASS or FAIL. The create macro also prints the console line
`drowned-seal-scene | created: ... | background: ...`, which names the exact source in
use and the wall, light and note counts. A scene built by an older version of this
macro has a broken background; delete it and run the macro again.

`drowned-seal-map.svg` in this folder is a reference copy of the map the create macro
draws: the same SVG, plus a comment saying it was generated. The macro never reads
this file. It builds the SVG in code and uploads a PNG of it (or the SVG under the
same `drowned-seal-map.svg` name, if the browser cannot rasterise it). If an upload is
refused, the macro reuses a `drowned-seal-map.png` or `drowned-seal-map.svg` already
in the upload folder, so copying this file there by hand is a working fallback.
To change the map, edit the macro and regenerate this copy; do not edit the SVG.

Running the macro again creates `The Drowned Seal (2)`, so it never overwrites a scene
you have already edited.

---

## Player handout

Paste this into a journal entry and share it when the party examines the door.

> **The Drowned Seal**
>
> Four stone rings, each three feet across, lie flat in a low dais before an iron
> door. Every ring carries the same six marks: a wave, a mountain, a star, a sun, a
> moon, a flame. The rings turn with a grind of wet stone.
>
> Beneath your feet the floor is a mosaic, faded to grey by years of standing water.
> Four panels climb from the inlet in the south wall toward the door. The water moves
> the same way.
>
> Above the door, rust has eaten four shallow niches into the stone. They are stacked
> one above the other, and something is carved in each.
