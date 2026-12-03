/* ============================================================================
   FOUNDRY VTT MACRO (GM only) — diagnose the Drowned Seal scene

   Run this when the scene opens with a blank or black background. It reports
   where this Foundry build keeps the scene image, what the scene is actually
   pointing at, whether that file exists, whether the browser can decode it, and
   whether the decoded image contains any pixels that differ from its own
   corner. It then checks the scene against what create-drowned-seal-scene.js
   builds and marks each item PASS or FAIL. Read-only: it never edits the scene.

   Output goes to the browser console (F12) and to a dialog you can screenshot.
   ========================================================================== */

(async () => {
  if (!game?.user?.isGM) {
    return ui.notifications.warn("Only a GM can run this check.");
  }

  const EXPECT = {
    width: 1200,
    height: 1200,
    gridSize: 100,
    walls: 35,
    doors: 1,
    lights: 3,
    notes: 2
  };

  const lines = [];
  const log = (label, value) => {
    lines.push({ label, value: String(value) });
  };

  let failures = 0;
  const expect = (label, ok, detail) => {
    if (!ok) failures += 1;
    log(`${ok ? "PASS" : "FAIL"} ${label}`, detail);
  };

  /* ------------------------------- the scene ------------------------------- */

  const scenes = (game.scenes?.contents ?? []).filter((s) =>
    s.name.startsWith("The Drowned Seal")
  );

  if (!scenes.length) {
    ui.notifications.warn("No scene named \"The Drowned Seal\" exists in this world.");
    return;
  }

  // The most recently created copy is the one to check.
  scenes.sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0));
  const scene = scenes[0];

  // Shared with create-drowned-seal-scene.js: keep the two rules identical.
  function sceneImageField(fields) {
    if (fields.levels && !fields.background) return "level.background.src";
    if (fields.background) return "background.src";
    return "img";
  }

  const fields = scene.schema?.fields ?? {};
  const hasEnvironment = Object.hasOwn(fields, "environment");
  const imageField = sceneImageField(fields);
  const hasLevels = imageField === "level.background.src";

  log("Foundry generation", game.release?.generation ?? "unknown");
  log("Scene", scene.name);
  log("Scene id", scene.id);
  log("Scene image field", imageField);
  log("Scene size", `${scene.width} x ${scene.height}`);

  /* -------------------------------- the level ------------------------------ */

  const levels = scene.levels?.contents ?? [];

  // On v14 scene.initialLevel is a getter that returns the Level itself; the
  // stored id is in the source data.
  const initialId = scene._source?.initialLevel
    ?? (typeof scene.initialLevel === "object" ? scene.initialLevel?.id : scene.initialLevel)
    ?? null;

  if (hasLevels) {
    log("Levels", levels.length || "NONE — a v14 scene needs one");

    for (const level of levels) {
      const mark = level.id === initialId ? " (initial)" : "";
      log(
        `Level ${level.id.slice(0, 6)}`,
        `${level.name}${mark} | elevation ${level.elevation?.bottom} to ${level.elevation?.top}`
        + ` | image: ${level.background?.src || "EMPTY"}`
      );
    }
  }

  const level = levels.find((l) => l.id === initialId) ?? levels[0];

  // Read only the field this build stores. On v14 scene.background is a
  // deprecated getter, and on v10+ scene.img is one too.
  let src = "";
  if (imageField === "level.background.src") src = level?.background?.src || "";
  else if (imageField === "background.src") src = scene.background?.src || "";
  else src = scene.img || "";

  /* ------------------------------ image source ----------------------------- */

  const isData = src.startsWith("data:");
  const isAbsolute = !isData && (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//"));

  if (!src) {
    log("Background", "EMPTY — nothing is set for this scene");
  } else if (isData) {
    log("Background", `inline data URL, ${Math.round(src.length / 1024)} KB`);
    log("Data URL type", src.slice(0, src.indexOf(";") + 1) || "unknown");
  } else {
    log("Background", src);
  }

  /* ------------------------------ file on disk ----------------------------- */

  if (src && !isData) {
    const FP = foundry.applications?.apps?.FilePicker?.implementation
      ?? foundry.applications?.apps?.FilePicker
      ?? globalThis.FilePicker;

    const dir = src.slice(0, src.lastIndexOf("/"));
    const file = src.slice(src.lastIndexOf("/") + 1);

    if (isAbsolute) {
      log("Folder", `${dir} (external URL, not browsed)`);
    } else if (typeof FP?.browse !== "function") {
      log("Folder", `${dir} (no FilePicker here, not browsed)`);
    } else {
      try {
        const listing = await FP.browse("data", dir);
        const files = listing?.files ?? [];

        log("Folder", dir);
        log("Folder exists", "yes");
        log("File listed", files.some((f) => f.endsWith(file)) ? "yes" : "NO");
        log(
          "Files in folder",
          files.map((f) => f.slice(f.lastIndexOf("/") + 1)).join(", ") || "none"
        );
      } catch (err) {
        log("Folder", dir);
        log("Folder exists", `NO — ${err?.message ?? err}`);
      }
    }

    // Respect the server's route prefix for relative paths.
    const url = isAbsolute
      ? src
      : (typeof foundry.utils?.getRoute === "function"
        ? foundry.utils.getRoute(src)
        : `/${src.replace(/^\/+/, "")}`);

    try {
      const res = await fetch(url, { method: "HEAD" });
      log("HTTP status", res.status);
      log("HTTP type", res.headers.get("content-type") ?? "none");
    } catch (err) {
      log("HTTP status", `request failed — ${err?.message ?? err}`);
    }
  }

  /* --------------------------- can the browser load it --------------------- */

  function loadImage(source, cors) {
    return new Promise((resolve) => {
      const image = new Image();
      let timer = null;
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      if (cors) image.crossOrigin = "anonymous";

      image.onload = () => finish({
        ok: image.naturalWidth > 0,
        width: image.naturalWidth,
        height: image.naturalHeight,
        image
      });
      image.onerror = () => finish({ ok: false, width: 0, height: 0, image: null });

      timer = setTimeout(() => finish({ ok: false, width: 0, height: 0, image: null }), 15000);
      image.src = source;
    });
  }

  let loaded = null;

  if (src) {
    // An external host may not send CORS headers; then load it plainly, which
    // still proves it decodes, though its pixels cannot be sampled.
    loaded = await loadImage(src, isAbsolute);
    if (!loaded.ok && isAbsolute) loaded = await loadImage(src, false);

    log("Browser decoded it", loaded.ok ? "yes" : "NO");
    log("Natural size", `${loaded.width} x ${loaded.height}`);

    if (loaded.ok && (loaded.width !== scene.width || loaded.height !== scene.height)) {
      log("Size matches scene", "NO — background will be scaled");
    }
  }

  /* --------------------------------- pixels -------------------------------- */

  if (loaded?.ok) {
    try {
      const size = 64;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;

      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(loaded.image, 0, 0, size, size);

      const data = ctx.getImageData(0, 0, size, size).data;
      const corner = [data[0], data[1], data[2], data[3]];

      const colors = new Set();
      let different = 0;

      for (let i = 0; i < data.length; i += 4) {
        colors.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);

        const delta = Math.abs(data[i] - corner[0])
          + Math.abs(data[i + 1] - corner[1])
          + Math.abs(data[i + 2] - corner[2]);

        if (delta > 12) different += 1;
      }

      const total = size * size;
      log("Distinct colours", colors.size);
      log(
        "Pixels differing from corner",
        `${different} of ${total} (${Math.round((different / total) * 100)}%)`
      );

      if (different === 0) {
        log("Verdict", "the image is a flat block — it decoded but has no map in it");
      }
    } catch (err) {
      log("Pixels", `cannot sample — ${err?.message ?? err}`);
    }
  }

  /* ------------------------------ scene setup ------------------------------ */

  let globalLightOn;

  if (hasEnvironment) {
    log("Darkness level", scene.environment?.darknessLevel ?? "undefined");
    globalLightOn = Boolean(scene.environment?.globalLight?.enabled);
  } else {
    log("Darkness", scene.darkness ?? "undefined");
    globalLightOn = Boolean(scene.globalLight);
  }

  log("Token vision", scene.tokenVision ? "on" : "off");
  log("Tokens on scene", scene.tokens?.size ?? scene.tokens?.length ?? 0);
  log("Is the active scene", game.scenes?.current?.id === scene.id ? "yes" : "no");

  /* ------------------------- matches what create built --------------------- */

  const list = (collection) => collection?.contents ?? Array.from(collection ?? []);

  const walls = list(scene.walls);
  const doors = walls.filter((w) => w.door > 0);
  const lights = list(scene.lights);
  const notes = list(scene.notes);
  // v12+ scene.grid is a grid object; the source data is the stable place.
  const gridSize = scene._source?.grid?.size ?? scene.grid?.size;

  expect("Background set", Boolean(src), src ? "yes" : "EMPTY");
  expect("Background decodes", Boolean(loaded?.ok), loaded?.ok ? "yes" : "NO");
  expect(
    "Scene size",
    scene.width === EXPECT.width && scene.height === EXPECT.height,
    `${scene.width} x ${scene.height} (want ${EXPECT.width} x ${EXPECT.height})`
  );
  expect("Grid size", gridSize === EXPECT.gridSize, `${gridSize} (want ${EXPECT.gridSize})`);
  expect("Global light", globalLightOn, globalLightOn ? "on" : "OFF — players see darkness");
  expect("Walls", walls.length === EXPECT.walls, `${walls.length} (want ${EXPECT.walls})`);
  expect("Doors", doors.length === EXPECT.doors, `${doors.length} (want ${EXPECT.doors})`);
  expect("Lights", lights.length === EXPECT.lights, `${lights.length} (want ${EXPECT.lights})`);

  const litLights = lights.filter((l) => Number(l.config?.dim) > 0);
  expect(
    "Lights have a radius",
    lights.length > 0 && litLights.length === lights.length,
    `${litLights.length} of ${lights.length} with config.dim > 0`
  );

  expect("Notes", notes.length === EXPECT.notes, `${notes.length} (want ${EXPECT.notes})`);

  const entries = notes.map((n) => game.journal?.get(n.entryId) ?? null);
  const missing = entries.filter((e) => !e).length;
  expect(
    "Notes link to journals",
    notes.length > 0 && missing === 0,
    missing ? `${missing} note(s) point at a missing journal` : "all linked"
  );

  const NONE = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
  const gmEntry = entries.find((e) => e?.name?.endsWith("— GM notes"));
  expect(
    "GM notes hidden",
    Boolean(gmEntry) && (gmEntry.ownership?.default ?? NONE) === NONE,
    gmEntry
      ? `default ownership ${gmEntry.ownership?.default ?? "unset"} (want ${NONE})`
      : "no GM notes journal linked"
  );

  log("Result", failures ? `${failures} check(s) FAILED` : "all checks passed");

  /* -------------------------------- output --------------------------------- */

  console.group("drowned-seal-check");
  for (const row of lines) console.info(`${row.label}: ${row.value}`);
  console.groupEnd();

  const escape = (value) => String(value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  const html = `
    <div style="max-height:60vh;overflow:auto">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        ${lines.map((row) => `
          <tr>
            <th style="text-align:left;padding:3px 8px 3px 0;white-space:nowrap;
                       vertical-align:top;border-bottom:1px solid #0003">${escape(row.label)}</th>
            <td style="padding:3px 0;border-bottom:1px solid #0003;
                       word-break:break-word">${escape(row.value)}</td>
          </tr>`).join("")}
      </table>
    </div>`;

  const DialogV2 = foundry.applications?.api?.DialogV2;

  if (DialogV2) {
    try {
      await DialogV2.wait({
        window: { title: "Drowned Seal — scene check" },
        content: html,
        buttons: [{ action: "close", label: "Close", default: true }],
        rejectClose: false
      });
    } catch (err) {
      // Closing the window can reject on some builds; nothing to do.
      console.debug("drowned-seal-check | dialog closed:", err);
    }
  } else {
    new Dialog({
      title: "Drowned Seal — scene check",
      content: html,
      buttons: { close: { label: "Close" } }
    }).render(true);
  }
})();
