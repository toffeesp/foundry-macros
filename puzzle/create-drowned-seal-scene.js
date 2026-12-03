/* ============================================================================
   FOUNDRY VTT MACRO (GM only) — build the Drowned Seal scene

   Creates everything for the rune puzzle in one pass:

     • a battlemap image, drawn as SVG, rasterised to PNG in the browser and
       uploaded to worlds/<your world>/drowned-seal/  (the folder is created if
       missing; assets/drowned-seal/ is tried next, and an inline data URL is
       the last resort if the host refuses every upload)
     • a 12x12 square scene with vision-blocking walls and a working door
     • three lights: two warm braziers and a cold glow at the inlet
     • two journal entries: the player handout, and GM notes with the solution.
       Both start hidden from players; share the handout when the party
       examines the door.
     • two notes on the scene: one shared, one GM only

   The scene is lit globally so the map reads at the table; the walls still
   block movement and vision. The macro only views the scene for you; it does
   not activate it. Put the party's tokens in the chamber before you activate
   it, or the players see only darkness.

   Run it once. Running it again creates "The Drowned Seal (2)" rather than
   overwriting the scene you already have, so it never destroys your edits.

   The map matches puzzle/rune-seal.md and puzzle/rune-seal.js:
     ring order left to right = Wave, Mountain, Star, Sun
     mosaic strip on the west floor, read bottom to top with the current
   ========================================================================== */

(async () => {
  if (!game?.user?.isGM) {
    return ui.notifications.warn("Only a GM can build the scene.");
  }

  const CFG = {
    baseName: "The Drowned Seal",
    width: 1200,
    height: 1200,
    gridSize: 100,
    gridDistance: 5,
    gridUnits: "ft",
    darkness: 0.2,
    globalLight: true,
    mapFolder: "drowned-seal",
    mapFilePng: "drowned-seal-map.png",
    mapFileSvg: "drowned-seal-map.svg"
  };

  /* ------------------------------ geometry -------------------------------- */

  const CENTER = { x: 600, y: 640 };
  const WALL_R = 333;
  const DOOR_START = 260;   // degrees, left edge of the door gap
  const DOOR_END = 280;     // degrees, right edge

  const rad = (deg) => (deg * Math.PI) / 180;

  function polar(cx, cy, r, deg) {
    return { x: cx + r * Math.cos(rad(deg)), y: cy + r * Math.sin(rad(deg)) };
  }

  const round = (n) => Math.round(n * 100) / 100;

  function doorWalls() {
    const left = polar(CENTER.x, CENTER.y, WALL_R, DOOR_START);
    const right = polar(CENTER.x, CENTER.y, WALL_R, DOOR_END);

    return {
      c: [round(left.x), round(left.y), round(right.x), round(right.y)],
      door: 1,
      ds: 0,
      move: 20,
      sight: 20,
      light: 20,
      sound: 20
    };
  }

  function ringWalls() {
    const segments = 36;
    const step = 360 / segments;
    const walls = [];

    for (let i = 0; i < segments; i += 1) {
      const a1 = i * step;
      const a2 = a1 + step;

      // Leave the door gap open; the door leaf is its own wall.
      if (a2 > DOOR_START && a1 < DOOR_END) continue;

      const p1 = polar(CENTER.x, CENTER.y, WALL_R, a1);
      const p2 = polar(CENTER.x, CENTER.y, WALL_R, a2);

      walls.push({
        c: [round(p1.x), round(p1.y), round(p2.x), round(p2.y)],
        move: 20,
        sight: 20,
        light: 20,
        sound: 20
      });
    }

    walls.push(doorWalls());
    return walls;
  }

  /* -------------------------------- map art ------------------------------- */

  function pictogram(kind, cx, cy, s) {
    const line = 'fill="none" stroke="#cdbb92" stroke-opacity="0.62" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"';

    switch (kind) {
      case "wave":
        return `
          <g ${line}>
            <path d="M ${cx - s} ${cy - 8} q ${s * 0.45} -9 ${s * 0.9} 0 t ${s * 0.9} 0"/>
            <path d="M ${cx - s} ${cy + 2} q ${s * 0.45} -9 ${s * 0.9} 0 t ${s * 0.9} 0"/>
            <path d="M ${cx - s} ${cy + 12} q ${s * 0.45} -9 ${s * 0.9} 0 t ${s * 0.9} 0"/>
          </g>`;

      case "mountain":
        return `
          <g ${line}>
            <path d="M ${cx - s} ${cy + s * 0.7} L ${cx - s * 0.15} ${cy - s * 0.8} L ${cx + s * 0.7} ${cy + s * 0.7}"/>
            <path d="M ${cx - s * 0.15} ${cy - s * 0.8} L ${cx + s * 0.1} ${cy - s * 0.2} L ${cx + s * 0.45} ${cy + s * 0.7}"/>
          </g>`;

      case "star":
        return `
          <g ${line}>
            <path d="M ${cx} ${cy - s} L ${cx + s * 0.26} ${cy - s * 0.26} L ${cx + s} ${cy}
                     L ${cx + s * 0.26} ${cy + s * 0.26} L ${cx} ${cy + s}
                     L ${cx - s * 0.26} ${cy + s * 0.26} L ${cx - s} ${cy}
                     L ${cx - s * 0.26} ${cy - s * 0.26} Z"/>
          </g>`;

      case "sun":
        return `
          <g ${line}>
            <circle cx="${cx}" cy="${cy}" r="${s * 0.42}"/>
            <path d="M ${cx} ${cy - s} v ${s * 0.3} M ${cx} ${cy + s * 0.7} v ${s * 0.3}
                     M ${cx - s} ${cy} h ${s * 0.3} M ${cx + s * 0.7} ${cy} h ${s * 0.3}
                     M ${cx - s * 0.72} ${cy - s * 0.72} l ${s * 0.22} ${s * 0.22}
                     M ${cx + s * 0.5} ${cy + s * 0.5} l ${s * 0.22} ${s * 0.22}
                     M ${cx - s * 0.72} ${cy + s * 0.72} l ${s * 0.22} -${s * 0.22}
                     M ${cx + s * 0.5} ${cy - s * 0.5} l ${s * 0.22} -${s * 0.22}"/>
          </g>`;

      default:
        return "";
    }
  }

  function mosaicPanel(kind, x, y, size) {
    const half = size / 2;
    return `
      <g class="mosaic">
        <rect x="${x - half}" y="${y - half}" width="${size}" height="${size}" rx="4"
              fill="#3a3730" stroke="#5c5546" stroke-width="3"/>
        <rect x="${x - half + 6}" y="${y - half + 6}" width="${size - 12}" height="${size - 12}" rx="2"
              fill="#33302a" stroke="#4a443a" stroke-width="1.5"/>
        ${pictogram(kind, x, y, size * 0.3)}
      </g>`;
  }

  function dial(cx, cy, r) {
    let notches = "";
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * 360;
      const p1 = polar(cx, cy, r - 9, a);
      const p2 = polar(cx, cy, r - 4, a);
      notches += `<path d="M ${round(p1.x)} ${round(p1.y)} L ${round(p2.x)} ${round(p2.y)}"/>`;
    }

    const pointer = polar(cx, cy, r + 7, -90);

    return `
      <g>
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="#2f2b24" stroke="#6a6152" stroke-width="3"/>
        <circle cx="${cx}" cy="${cy}" r="${r - 5}" fill="#3a352c" stroke="#544c3e" stroke-width="2"/>
        <g stroke="#8d8168" stroke-width="4" stroke-linecap="round" opacity="0.7">${notches}</g>
        <circle cx="${cx}" cy="${cy}" r="${round(r * 0.34)}" fill="#332f28" stroke="#5f5748" stroke-width="2"/>
        <circle cx="${cx}" cy="${cy}" r="3" fill="#8a7c5c"/>
        <path d="M ${cx} ${round(pointer.y)} l 6 8 l -12 0 z" fill="#a08c5c" opacity="0.8"/>
      </g>`;
  }

  function mapSvg() {
    const arcFrom = polar(CENTER.x, CENTER.y, WALL_R, DOOR_END);
    const arcTo = polar(CENTER.x, CENTER.y, WALL_R, DOOR_START);

    const mosaicX = 410;
    const panels = [
      { kind: "wave", y: 840 },
      { kind: "mountain", y: 740 },
      { kind: "star", y: 640 },
      { kind: "sun", y: 540 }
    ];

    const dials = [510, 570, 630, 690].map((x) => dial(x, 382, 29)).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CFG.width}" height="${CFG.height}" viewBox="0 0 ${CFG.width} ${CFG.height}">
  <defs>
    <radialGradient id="water" cx="50%" cy="42%" r="62%">
      <stop offset="0%" stop-color="#3f7280"/>
      <stop offset="55%" stop-color="#274b55"/>
      <stop offset="100%" stop-color="#16303a"/>
    </radialGradient>
    <radialGradient id="vignette" cx="50%" cy="50%" r="72%">
      <stop offset="52%" stop-color="#000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.6"/>
    </radialGradient>
    <pattern id="flags" width="120" height="120" patternUnits="userSpaceOnUse">
      <rect width="120" height="120" fill="#2b2823"/>
      <path d="M0 60h120M60 0v120" stroke="#232019" stroke-width="4"/>
      <path d="M0 0h120v120H0z" fill="none" stroke="#332f28" stroke-width="2"/>
    </pattern>
    <pattern id="stone" width="44" height="44" patternUnits="userSpaceOnUse">
      <rect width="44" height="44" fill="#4a453d"/>
      <circle cx="11" cy="13" r="1.7" fill="#3a352e"/>
      <circle cx="30" cy="9" r="1.2" fill="#3a352e"/>
      <circle cx="22" cy="32" r="1.9" fill="#3a352e"/>
      <circle cx="38" cy="26" r="1.1" fill="#3a352e"/>
    </pattern>
    <radialGradient id="poolEdge" cx="50%" cy="50%" r="50%">
      <stop offset="86%" stop-color="#0c1b21" stop-opacity="0"/>
      <stop offset="100%" stop-color="#0c1b21" stop-opacity="0.75"/>
    </radialGradient>
    <clipPath id="pool">
      <circle cx="${CENTER.x}" cy="${CENTER.y}" r="316"/>
    </clipPath>
  </defs>

  <rect width="${CFG.width}" height="${CFG.height}" fill="#15130f"/>
  <circle cx="${CENTER.x}" cy="${CENTER.y}" r="${WALL_R + 42}" fill="#1d1a15"/>

  <circle cx="${CENTER.x}" cy="${CENTER.y}" r="${WALL_R}" fill="url(#flags)"/>

  <circle cx="${CENTER.x}" cy="${CENTER.y}" r="316" fill="url(#water)"/>

  <g clip-path="url(#pool)">
    <rect x="284" y="324" width="632" height="632" fill="url(#flags)" opacity="0.13"/>

    <g fill="#33443f" stroke="#2a3a36" stroke-width="2" opacity="0.55">
      <rect x="452" y="690" width="96" height="64" rx="6" transform="rotate(-8 500 722)"/>
      <rect x="690" y="520" width="80" height="56" rx="6" transform="rotate(12 730 548)"/>
      <rect x="612" y="806" width="86" height="52" rx="6" transform="rotate(-4 655 832)"/>
    </g>

    <g opacity="0.75">
      <circle cx="520" cy="760" r="36" fill="#2f3a37" stroke="#48534e" stroke-width="3"/>
      <circle cx="520" cy="760" r="21" fill="#37423e" stroke="#4e5952" stroke-width="2"/>
      <circle cx="760" cy="600" r="30" fill="#2f3a37" stroke="#48534e" stroke-width="3"/>
      <circle cx="760" cy="600" r="17" fill="#37423e" stroke="#4e5952" stroke-width="2"/>
      <circle cx="700" cy="850" r="33" fill="#2f3a37" stroke="#48534e" stroke-width="3"/>
      <circle cx="700" cy="850" r="19" fill="#37423e" stroke="#4e5952" stroke-width="2"/>
    </g>

    <circle cx="${CENTER.x}" cy="${CENTER.y}" r="316" fill="url(#poolEdge)"/>
  </g>

  <g fill="none" stroke="#8fc3cd" stroke-opacity="0.16" stroke-width="2">
    <circle cx="${CENTER.x}" cy="${CENTER.y}" r="252"/>
    <circle cx="${CENTER.x}" cy="${CENTER.y}" r="182"/>
    <circle cx="${CENTER.x}" cy="${CENTER.y}" r="112"/>
  </g>

  <g fill="none" stroke="#9ecfd8" stroke-opacity="0.18" stroke-width="3" stroke-linecap="round">
    <path d="M 470 940 q 40 -18 80 0 t 80 0"/>
    <path d="M 430 880 q 34 -14 68 0 t 68 0"/>
    <path d="M 700 900 q 30 -12 60 0 t 60 0"/>
  </g>

  <g fill="#9ecfd8" fill-opacity="0.16">
    <path d="M 600 900 l -13 22 l 9 0 l 0 16 l 8 0 l 0 -16 l 9 0 z"/>
    <path d="M 486 800 l -10 17 l 7 0 l 0 12 l 6 0 l 0 -12 l 7 0 z"/>
    <path d="M 714 830 l -10 17 l 7 0 l 0 12 l 6 0 l 0 -12 l 7 0 z"/>
  </g>

  <g fill="#0f0d0a" opacity="0.45">
    <ellipse cx="360" cy="820" rx="46" ry="26"/>
    <ellipse cx="760" cy="740" rx="54" ry="30"/>
    <ellipse cx="520" cy="560" rx="38" ry="22"/>
  </g>

  ${panels.map((p) => mosaicPanel(p.kind, mosaicX, p.y, 90)).join("")}

  <rect x="466" y="326" width="268" height="108" rx="12"
        fill="#2b2721" stroke="#1b1814" stroke-width="4"/>
  <rect x="470" y="330" width="260" height="100" rx="10"
        fill="#494339" stroke="#6a6152" stroke-width="3"/>
  <rect x="482" y="340" width="236" height="80" rx="8"
        fill="#3f3a31" stroke="#57503f" stroke-width="2"/>
  <path d="M 482 344 h 236" stroke="#6a6152" stroke-width="2" stroke-opacity="0.6"/>
  ${dials}

  <g>
    <rect x="676" y="336" width="42" height="22" rx="2"
          fill="#6b5a2e" stroke="#3a3018" stroke-width="2"/>
    <path d="M 682 341 h 30 M 682 346 h 23 M 682 351 h 27" stroke="#8d7740" stroke-width="1.5" opacity="0.8"/>
  </g>

  <path d="M ${round(arcFrom.x)} ${round(arcFrom.y)}
           A ${WALL_R} ${WALL_R} 0 1 1 ${round(arcTo.x)} ${round(arcTo.y)}"
        fill="none" stroke="url(#stone)" stroke-width="36" stroke-linecap="butt"/>
  <path d="M ${round(arcFrom.x)} ${round(arcFrom.y)}
           A ${WALL_R} ${WALL_R} 0 1 1 ${round(arcTo.x)} ${round(arcTo.y)}"
        fill="none" stroke="#15130f" stroke-width="10" stroke-opacity="0.55"/>

  <g>
    <rect x="542" y="294" width="116" height="34" rx="3"
          fill="#3c3b42" stroke="#22212a" stroke-width="4"/>
    <path d="M 548 304 h 104 M 548 316 h 104" stroke="#5a4a3a" stroke-width="3"/>
    <circle cx="600" cy="310" r="4.5" fill="#7a5c2e"/>
    <rect x="560" y="326" width="80" height="8" fill="#0c0b09" opacity="0.7"/>
  </g>

  <g>
    <rect x="548" y="944" width="104" height="30" rx="4"
          fill="#0d0c0b" stroke="#3a352d" stroke-width="4"/>
    <g stroke="#6a6152" stroke-width="3">
      <path d="M 566 948 v 22 M 584 948 v 22 M 602 948 v 22 M 620 948 v 22 M 638 948 v 22"/>
    </g>
  </g>

  <g fill="#2f2b25" stroke="#1b1916" stroke-width="2">
    <path d="M 318 470 l 34 -10 l 16 22 l -30 14 z"/>
    <path d="M 846 560 l 30 8 l -6 24 l -28 -6 z"/>
    <path d="M 350 760 l 24 -6 l 10 18 l -26 8 z"/>
    <path d="M 800 860 l 28 4 l -4 22 l -26 -2 z"/>
  </g>

  <rect width="${CFG.width}" height="${CFG.height}" fill="url(#vignette)"/>
</svg>`;
  }

  /* ------------------------------- upload --------------------------------- */

  function dataUrl(svg) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  // Foundry's texture loader is not reliable with SVG scene backgrounds: some
  // builds draw nothing at all. Rasterise the SVG to a PNG in the browser
  // before uploading. The blob is returned, plus a function that encodes a
  // data URL only if the uploads fail, so the scene still gets an image when
  // file uploads are blocked.
  async function rasterize(svg) {
    const image = new Image();

    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("this browser could not decode the SVG"));
      image.src = dataUrl(svg);
    });

    const canvas = document.createElement("canvas");
    canvas.width = CFG.width;
    canvas.height = CFG.height;

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas context");

    ctx.drawImage(image, 0, 0, CFG.width, CFG.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the canvas could not encode a PNG");

    return { blob, toSrc: () => canvas.toDataURL("image/png") };
  }

  // Foundry's upload endpoint refuses a target directory that does not exist
  // yet ("Target directory does not exist"), so create it first. The same call
  // fails harmlessly when a previous run already made it.
  async function ensureDirectory(FP, dir) {
    if (typeof FP.createDirectory !== "function") return;

    try {
      await FP.createDirectory("data", dir);
    } catch (err) {
      const message = String(err?.message ?? err);
      if (!/exist/i.test(message)) {
        console.debug("drowned-seal-scene | createDirectory:", message);
      }
    }
  }

  // A path that the browser can actually decode. Nothing else is trusted: a
  // file can upload cleanly and still not render, and that is exactly the
  // failure this check prevents.
  function canLoad(src) {
    return new Promise((resolve) => {
      const image = new Image();
      let settled = false;

      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };

      // A dead host can leave the request hanging forever.
      const timer = setTimeout(() => done(false), 15000);

      image.onload = () => done(image.naturalWidth > 0 && image.naturalHeight > 0);
      image.onerror = () => done(false);
      image.src = src;
    });
  }

  // Pick the first background that really loads. Uploads come first, the
  // embedded PNG data URL is the guaranteed last resort. Returns the source
  // and a short note on what happened, for the console line.
  async function resolveBackground(svg, raster) {
    const name = raster ? CFG.mapFilePng : CFG.mapFileSvg;
    const type = raster ? "image/png" : "image/svg+xml";
    const bytes = raster ? raster.blob : svg;

    const tried = [];

    // v13+ namespace first: the global FilePicker logs a deprecation warning there.
    const FP = foundry.applications?.apps?.FilePicker?.implementation
      ?? foundry.applications?.apps?.FilePicker
      ?? globalThis.FilePicker;

    if (!FP?.upload) {
      console.warn("drowned-seal-scene | no FilePicker here, using the inline map.");
    } else {
      const world = game.world?.id ?? "world";
      const dirs = [
        `worlds/${world}/${CFG.mapFolder}`,
        `assets/${CFG.mapFolder}`
      ];

      for (const dir of dirs) {
        await ensureDirectory(FP, dir);

        let uploaded = null;

        try {
          const file = new File([bytes], name, { type });
          const result = await FP.upload("data", dir, file, {}, { notify: false });

          // Some builds report a refused upload by returning nothing instead
          // of throwing. Only a returned path counts as written.
          if (!result?.path) throw new Error(result?.message ?? "the upload was refused");
          uploaded = result.path;
        } catch (err) {
          console.warn(`drowned-seal-scene | upload to ${dir} failed:`, err);

          // The image may already be there from an earlier run.
          try {
            const listing = await FP.browse("data", dir);
            const files = listing?.files ?? [];
            const existing = [CFG.mapFilePng, CFG.mapFileSvg]
              .find((candidate) => files.some((f) => f.endsWith(candidate)));

            if (existing) uploaded = `${dir}/${existing}`;
          } catch (inner) {
            console.debug(`drowned-seal-scene | cannot browse ${dir}:`, inner);
          }
        }

        if (!uploaded) continue;

        if (await canLoad(uploaded)) {
          tried.push(`${uploaded} (ok)`);
          return { src: uploaded, tried };
        }

        tried.push(`${uploaded} (does not load)`);
        console.warn(
          `drowned-seal-scene | ${uploaded} was written but does not load,`
          + " trying the embedded copy."
        );
      }
    }

    const inline = raster ? raster.toSrc() : dataUrl(svg);

    if (await canLoad(inline)) {
      tried.push("inline data URL (ok)");
      ui.notifications.warn(
        `No upload worked, so the map is embedded in the scene (about ${Math.round(inline.length / 1024)} KB).`
        + " Every client downloads it with the scene; upload a file and swap it in when you can."
      );
      return { src: inline, tried };
    }

    tried.push("inline data URL (does not load)");
    ui.notifications.warn(
      "Could not prepare the map image; the scene is created without a background."
    );
    return { src: "", tried };
  }

  /* ------------------------------- journals -------------------------------- */

  // No heading in the HTML: the page shows its own title once.
  const PLAYER_HTML = `
    <p>Four stone rings lie flat in a raised dais before an iron door, each three
    feet across, each bearing the same six marks: a wave, a mountain, a star, a
    sun, a moon, a flame. The rings turn with a grind of wet stone.</p>
    <p>On the west floor, four mosaic panels climb from the inlet in the south wall
    toward the door. Years of moving water have worn them to grey. The water moves
    the same way.</p>
    <p>Above the door, rust has eaten four shallow niches into the stone. They are
    stacked one above the other, and something is carved in each.</p>`;

  const GM_HTML = `
    <p><strong>Answer:</strong> ring 1 Wave, ring 2 Mountain, ring 3 Star, ring 4 Sun.</p>
    <p><strong>Why:</strong> the mosaic is meant to be read with the current, from the
    inlet to the door, and it climbs from the lowest thing to the highest: water,
    stone, sky, sun. Read the other way (sun, star, mountain, wave) and the seal
    refuses.</p>
    <p><strong>Clues:</strong></p>
    <ul>
      <li>Mosaic, Investigation DC 12: the tesserae are worn smooth on the upstream
      face. The wear points at the inlet.</li>
      <li>Brass plaque under the silt, Investigation DC 10: "Read as the water reads.
      Low to high, then the door."</li>
      <li>Niches above the door, Perception DC 10, then Arcana or Religion DC 13:
      water, stone, star, sun, carved in that order from the floor up.</li>
    </ul>
    <p><strong>Failure:</strong> after the first wrong press, each further wrong press
    is DC 12 Constitution or 1d4 cold, capped at three pulses. After four failures the drain reverses and the
    water rises a foot per round; the chamber is ten feet deep.</p>
    <p><strong>Optional:</strong> two animated armours (CR 1) animate on the third
    wrong press and attack whoever pressed the seal.</p>
    <p><strong>Room:</strong> 30 ft round cistern, knee deep, inlet in the south wall,
    drain under the door. Run the puzzle with the <em>Rune Seal</em> macro; it
    whispers you the count after every press.</p>`;

  // Pages inherit the entry's ownership, so sharing the entry later also
  // shares its page.
  async function createJournal(name, html, defaultOwnership) {
    return JournalEntry.create({
      name,
      ownership: { default: defaultOwnership },
      pages: [{
        name,
        type: "text",
        title: { show: true, level: 1 },
        text: { content: html },
        ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT }
      }]
    });
  }

  /* --------------------------------- scene --------------------------------- */

  function uniqueName(base) {
    const taken = new Set((game.scenes?.contents ?? []).map((s) => s.name));
    if (!taken.has(base)) return base;

    for (let i = 2; i < 100; i += 1) {
      const candidate = `${base} (${i})`;
      if (!taken.has(candidate)) return candidate;
    }
    return `${base} (${Date.now()})`;
  }

  // Where a scene keeps its image and lighting depends on the build:
  //   v9 and earlier    scene.img
  //   v10 - v13         scene.background.src, scene.backgroundColor
  //   v14               scene.levels[i].background.src / .color; the Scene
  //                     schema has `levels` and `initialLevel` and no longer
  //                     has `background` or `backgroundColor` (those are only
  //                     deprecated getters)
  //   v11               scene.darkness, scene.globalLight
  //   v12 and later     scene.environment.darknessLevel / .globalLight.enabled
  // Checked against the API docs for BaseScene v11, v12, v13 and v14. The
  // choice is made from the scene schema, not the version number. Writing the
  // wrong one creates a scene that is blank and unlit.
  //
  // Shared with check-drowned-seal-scene.js: keep the two rules identical.
  function sceneImageField(fields) {
    if (fields.levels && !fields.background) return "level.background.src";
    if (fields.background) return "background.src";
    return "img";
  }

  const generation = Number(game.release?.generation ?? 0);
  const sceneFields = Scene.schema?.fields ?? {};

  const imageFieldName = sceneImageField(sceneFields);
  const usesLevels = imageFieldName === "level.background.src";
  const usesBackgroundField = imageFieldName === "background.src";

  // Notes: v11 - v14 keep the note icon in `texture.src`; `icon` is the
  // older key, kept only as a fallback.
  const noteFields = (CONFIG.Note?.documentClass ?? globalThis.NoteDocument)?.schema?.fields ?? {};
  const noteIcon = (path) => (noteFields.texture ? { texture: { src: path } } : { icon: path });

  // v12 replaced scene.darkness and scene.globalLight with environment fields.
  const lightingPayload = sceneFields.environment
    ? {
      environment: {
        darknessLevel: CFG.darkness,
        cycle: false,
        globalLight: { enabled: CFG.globalLight }
      }
    }
    : { darkness: CFG.darkness, globalLight: CFG.globalLight };

  async function applyBackground(scene, src) {
    if (!src) return "none";

    try {
      if (usesLevels) {
        // On v14 scene.initialLevel is a getter that returns the Level itself;
        // the stored id is in the source data.
        const levels = scene.levels?.contents ?? [];
        const initialId = scene._source?.initialLevel ?? null;
        const initial = scene.initialLevel;
        const existing = (initial && typeof initial === "object" ? initial : null)
          ?? levels.find((level) => level.id === initialId)
          ?? levels[0];

        if (existing) {
          await existing.update({
            "background.src": src,
            "background.color": "#121110"
          });
          return existing.id;
        }

        const [created] = await scene.createEmbeddedDocuments("Level", [{
          name: "Chamber",
          elevation: { bottom: 0, top: 20 },
          background: { src, color: "#121110" }
        }]);

        if (created?.id && !scene._source?.initialLevel) {
          await scene.update({ initialLevel: created.id });
        }

        return created?.id ?? "created level";
      }

      const field = usesBackgroundField ? "background.src" : "img";
      await scene.update({ [field]: src });
      return field;
    } catch (err) {
      console.warn(`drowned-seal-scene | could not set ${imageFieldName}:`, err);
      return "failed";
    }
  }

  const svg = mapSvg();

  let raster = null;
  try {
    raster = await rasterize(svg);
  } catch (err) {
    console.warn(
      "drowned-seal-scene | could not rasterise the map, uploading the SVG instead:",
      err
    );
  }

  const background = await resolveBackground(svg, raster);
  const src = background.src;
  const name = uniqueName(CFG.baseName);

  // Send only the image keys this build knows at create time. On v14 the
  // image and the colour go onto the level in applyBackground().
  const imagePayload = usesLevels
    ? {}
    : {
      backgroundColor: "#121110",
      ...(usesBackgroundField ? { background: { src } } : { img: src })
    };

  // The handout starts hidden too; the GM shares it when the party examines
  // the door.
  const playerJournal = await createJournal(
    `${name} — handout`,
    PLAYER_HTML,
    CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE
  );

  const gmJournal = await createJournal(
    `${name} — GM notes`,
    GM_HTML,
    CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE
  );

  // Light radius, colour and alpha live under `config` since v10.
  const light = (x, y, dim, bright, color, alpha) => ({
    x, y, rotation: 0, walls: true, vision: false,
    config: { dim, bright, angle: 360, color, alpha }
  });

  let scene = null;
  let createError = null;

  try {
    scene = await Scene.create({
      name,
      width: CFG.width,
      height: CFG.height,
      padding: 0.15,
      ...imagePayload,
      grid: {
        type: 1,
        size: CFG.gridSize,
        distance: CFG.gridDistance,
        units: CFG.gridUnits
      },
      tokenVision: true,
      ...lightingPayload,
      initial: { x: CENTER.x, y: CENTER.y, scale: 0.9 },
      flags: { world: { drownedSeal: { version: 2, rings: [510, 570, 630, 690] } } },
      walls: ringWalls(),
      lights: [
        light(430, 470, 220, 110, "#d8a94a", 0.32),
        light(770, 470, 220, 110, "#d8a94a", 0.32),
        light(600, 900, 240, 90, "#7fb8c4", 0.22)
      ],
      notes: [
        {
          entryId: playerJournal.id,
          x: 700, y: 300, ...noteIcon("icons/svg/book.svg"), iconSize: 32,
          global: true, text: "The Drowned Seal"
        },
        {
          entryId: gmJournal.id,
          x: 500, y: 470, ...noteIcon("icons/svg/eye.svg"), iconSize: 32,
          global: false, text: "Seal solution (GM only)"
        }
      ]
    });
  } catch (err) {
    createError = err;
  }

  // Do not leave orphan journals behind when the scene was not made.
  if (!scene) {
    await Promise.allSettled([playerJournal?.delete?.(), gmJournal?.delete?.()]);
    console.error("drowned-seal-scene | Scene.create failed:", createError);
    ui.notifications.error("Could not create the scene; see the console (F12).");
    return;
  }

  await applyBackground(scene, src);

  // View it for the GM only. Activating would pull every player onto the
  // scene before their tokens are placed.
  try {
    await scene.view();
  } catch (err) {
    console.warn("drowned-seal-scene | the scene was created but cannot be viewed here:", err);
  }

  // When the macro is run while this scene is already being viewed, view()
  // has nothing to switch to, so the new level image would not be drawn.
  try {
    if (generation >= 14 && canvas?.scene?.id === scene.id) {
      await canvas.draw();
      canvas.perception?.refresh?.();
    }
  } catch (err) {
    console.debug("drowned-seal-scene | redraw skipped:", err);
  }

  const count = (collection) => collection?.size ?? collection?.length ?? 0;
  const wallCount = count(scene.walls);
  const doorCount = (scene.walls?.contents ?? []).filter((w) => w.door > 0).length;
  const lightCount = count(scene.lights);
  const noteCount = count(scene.notes);
  const expectedWalls = ringWalls().length;
  const shown = src
    ? (src.startsWith("data:") ? "inline data URL" : src)
    : "none";

  console.info(
    "drowned-seal-scene | created:", scene.name,
    `| generation ${generation || "unknown"}`
    + ` | walls ${wallCount}/${expectedWalls} (doors ${doorCount}/1)`
    + ` | lights ${lightCount}/3 | notes ${noteCount}/2`
    + ` | image field: ${imageFieldName}`
    + ` | background: ${shown}`
    + ` | tried: ${background.tried.join(" -> ")}`
  );

  ui.notifications.info(
    `Scene "${scene.name}" is ready. Player handout and GM notes are in the journal;`
    + " share the handout when the party examines the door."
  );
})();
