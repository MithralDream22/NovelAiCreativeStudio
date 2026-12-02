# NovelAI Creative Studio

A modular set of userscripts that turns the **NovelAI image canvas** (`novelai.net/image`) into a small paint and compositing studio. It adds a stylus-friendly paint engine, selections (including an outline-aware magic wand), a stamp library, an editable object layer, text and shapes, manga-style motion effects, and a tool for restoring parts of an earlier version of your image.

The repository also includes a few **generation page enhancements**. They tidy up the prompt sidebar: one-click character creation from your Prompt Chunks, a better position for the resolution controls, and a compact two-column Vibe Transfer layout.

Everything runs locally in your browser. No servers, no accounts, no tracking.

> **Not affiliated with NovelAI / Anlatan.** These scripts modify the NovelAI web page in your own browser. A NovelAI site update can break them at any time — see [Troubleshooting](#troubleshooting).

---

## Contents

- [Scripts at a glance](#scripts-at-a-glance)
- [Installation](#installation)
- [Core](#core--framework-cut--paste-stamps--guides)
- [Brushworks](#brushworks--stylus-paint-engine)
- [Layers](#layers--editable-object-layer)
- [Text & Shapes](#text--shapes)
- [Recomposite](#recomposite--snapshot--mask-restore)
- [Motion & Impact FX](#motion--impact-fx)
- [Generation page enhancements](#generation-page-enhancements)
  - [Character Chunks](#character-chunks)
  - [Relocate Resolution Controls](#relocate-resolution-controls)
  - [Vibe Transfer two-column grid](#vibe-transfer-two-column-grid)
- [Where your data is stored](#where-your-data-is-stored)
- [Troubleshooting](#troubleshooting)
- [For developers: writing your own module](#for-developers-writing-your-own-module)

---

## Scripts at a glance

### Canvas tools (Creative Studio)

| Script | Version | What it does | Needs |
|---|---|---|---|
| **Core** | 5.4 | Tool menu, Cut / Copy / Paste (rectangle, polygon, magic wand), Stamp Library, guides, wheel-to-zoom, middle-click paste blocker, shared plugin API | — |
| **Brushworks** | 1.2 | Pressure-sensitive paint engine: pens, soft brush, smudge, eraser, flood fill, eyedropper, undo/redo | Core |
| **Layers** | 1.0 | A separate object layer: keep cut / copied / pasted objects editable and commit them into the image when you choose | Core 5.4+ |
| **Text & Shapes** | 1.1 | Multi-line text with outline and perspective warp; rectangles, ellipses, lines, arrows | Core 5.2+ |
| **Recomposite** | 2.1 | Snapshot the canvas, keep working, then paint a mask to bring parts of the snapshot back | Core 5.2+ |
| **Motion & Impact FX** | 2.1 | Motion lines, smears, impact spikes, shockwaves and tremble marks | Core 5.2+ |

**Core is required** for the canvas tools. Every other canvas script is optional — install only the ones you want.

### Generation page scripts

| Script | Version | What it does | Needs |
|---|---|---|---|
| **Character Chunks** | 1.1 | Floating list of your Prompt Chunks: add a chunk as a new character in one click, insert it at the cursor, or drag it into any prompt field | Works alone; integrates with Core if installed |
| **Relocate Resolution Controls** | 1.1 | Moves the resolution panel directly below the main prompt | — |
| **Vibe Transfer two-column grid** | 1.2.1 | Shows Vibe Transfer cards in two columns and replaces the Information / Strength sliders with compact ± buttons | — |

These work on the normal generation page and are independent of each other. Mix and match as you like.

---

## Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. For the canvas tools, install **Core** first, then any modules you want. The generation page enhancements can be installed on their own. Open each `.user.js` file in this repository and click **Raw** — your userscript manager will offer to install it.
3. Open [novelai.net/image](https://novelai.net/image) and open an image in the canvas editor. A **🛠️ Suite** button appears at the top left and the **🎨 Brushworks** dock at the top right (if installed).

| File | Script |
|---|---|
| `NovelAI_Creative_Studio-Core-5.4.user.js` | Core |
| `NovelAI_Creative_Studio-Brushworks-1.2.user.js` | Brushworks |
| `NovelAI_Creative_Studio-Layers-1.0.user.js` | Layers |
| `NovelAI_Creative_Studio-Text_Shapes-1.1.user.js` | Text & Shapes |
| `NovelAI_Creative_Studio-Recomposite-2.1.user.js` | Recomposite |
| `NovelAI_Creative_Studio-Motion_Impact_FX-2.1.user.js` | Motion & Impact FX |
| `NovelAI_Creative_Studio-_Character_Chunks-1.1.user.js` | Character Chunks |
| `NovelAI_-_Relocate_Resolution_Controls-1.1.user.js` | Relocate Resolution Controls |
| `NovelAI___Vibe_Transfer_two-column_grid-1.2.1.user.js` | Vibe Transfer two-column grid |

**Updating:** always update **Core** together with the modules. If a module needs a newer Core than you have, it shows an "update Core" message in its panel instead of breaking.

**Replacing the older "Color Presets, Pen Tweaks, Paste Blocker, Auto-Zoom & UI Relocations" script:**
- Its wheel-to-zoom and paste blocker now live in Core.
- Brushworks replaces the colour presets, and your 8 saved preset colours still appear there.
- **Relocate Resolution Controls** replaces its resolution move. It now places the resolution panel below the main prompt instead of above *Character Prompts*.

Uninstall the old script so the two don't fight over the resolution panel.

---

## Core — Framework, Cut & Paste, Stamps & Guides

Core provides the **🛠️ Suite** menu (drag it by its `⋮⋮` grip). Pick a tool from the menu. Its settings appear in the panel below, and a context toolbar appears on the canvas next to what you are editing. **🖌️ Back to Brush** or **Esc** returns to normal painting.

While a Suite tool is active you can still pan with the **middle mouse button** or **Space + drag**.

### Cut, Paste & Stamps

Choose a **selection shape**:

| Shape | How to use |
|---|---|
| **▭ Rect** | Drag a box. Drag its edges and handles to adjust. |
| **⬠ Polygon** | Click points around the area. Close it by clicking the first point, double-clicking or pressing **Enter**. **Right-click / Backspace** removes the last point. |
| **🪄 Wand** | Click an outline — see [Magic Wand](#magic-wand) below. |

With a selection active you can:

- **✂️ Cut** / **📋 Copy** — lifts the pixels into a floating object you can move, scale, rotate, flip and fade.
- **Cut → Layer** / **Copy → Layer** — sends it straight to the editable object layer (needs [Layers](#layers--editable-object-layer)).
- **💾 Save Stamp** — stores it in the Stamp Library.
- **⇆ Invert** / **🖌️ Refine** — turns a rectangle or polygon into a refinable selection.

A **floating object** shows transform buttons (flip, ±90°, ratio lock) plus:

- **📌 Stamp Copy** — bakes a copy and keeps the object floating, so you can repeat it.
- **▤ Move to Layer** — keeps it editable on the object layer.
- **✓ Commit** (**Enter**) / **✕ Discard** (**Esc**). Discarding a cut puts the pixels back.

| Shortcut | Action |
|---|---|
| Enter | Cut (selection) / commit (floating object) |
| Esc | Cancel / discard |
| Arrow keys | Nudge 1 px (Shift: 10 px) |
| Shift (while scaling) | Temporarily toggle aspect-ratio lock |

### Magic Wand

Made for artwork with **outlined characters and objects**.

- **Click an outline** — selects the outline *and everything inside it*, whatever its colours. Clicks a few pixels off the line snap onto it.
- **Press and drag sideways** right after clicking — tunes the tolerance live.
- **Sliders re-tune your last click instantly:**
  - **Tolerance** — how different a colour may be and still count as part of the clicked line or area.
  - **Gap close** — bridges small breaks in the outline so the inside still fills.
  - **Grow** — expands (or shrinks) the result, e.g. to include the soft edge of the line.
  - **Feather** — softens the selection's edge.
- **Shift+click** adds and **Alt+click** subtracts. *Inside an outlined area* this adds or removes that whole enclosed area, whatever its colours. Use it when a character runs off the image edge, or to remove the gap between an arm and the body.
- **Paint / Erase brush** — paint the selection in or out by hand (`[` `]` change brush size).
- **⇆ Invert** (Ctrl+Shift+I) — e.g. click a plain background, then invert to get the subject.
- **↶ Undo** (Backspace / Ctrl+Z) steps back through selection changes.

Every mode is also a button on the canvas toolbar, so the wand works fully with a pen and no keyboard.

### Stamp Library

Reusable image snippets, stored in your browser's database. Capacity is large — hundreds of stamps.

- **Click a stamp** to place it as a floating object.
- **Folders** — create them with **＋ Folder** and **drag stamps onto a folder chip** to file them. New stamps are saved into the folder you have open.
- **★ Favourites**, **search**, and sorting by newest or name.
- **⋯** (or right-click) on a stamp to rename, move, favourite or delete it.
- **⤓ Export** saves the current folder (or everything) as a `.json` backup. **⤒ Import** loads such a file, or plain PNG/JPEG/WebP images as new stamps. Use this to back stamps up or share them — installing the script does **not** share anyone's stamps.

### Guides

Found in the Suite menu under **Guides**:

- **#️⃣ Rule of thirds** grid.
- **📏 Ruler** — drag to measure distance and angle.
- **📐 Perspective** — *Tri-Axis* and *Dual-Mirrored* guides with draggable vanishing points and angle handles. **Lock** them to keep the lines visible while you paint normally.

Guides are visual only and never become part of the image.

### Page tweaks

- **Wheel = zoom.** The plain mouse wheel zooms like Ctrl+wheel. It still scrolls normally over text fields, lists and the Creative Studio panels.
- **Middle-click paste blocker.** Panning with the middle mouse button no longer pastes your clipboard image into NovelAI by accident.

---

## Brushworks — Stylus Paint Engine

A paint engine that replaces NovelAI's basic pen while you are on the canvas. It is built for **pen tablets** (pressure, pen eraser end) but also works with a mouse.

### Tools

| Tool | Key | Notes |
|---|---|---|
| 🖋️ Taper Pen | 1 | Default. Strokes taper in at the start; pressure controls size. |
| ✒️ Hard Ink | 2 | Crisp round ink. |
| 💨 Soft Air | 3 | Large soft airbrush; pressure controls opacity. |
| 👆 Smudge | 4 | Pushes and blends existing paint. |
| 🧽 Eraser | 5 / E | **To transparent** or **paint background colour**. |
| 🪣 Fill | 6 / G | Tolerance, edge grow (hides halos along line art), connected area or all matching pixels. |
| 💧 Picker | 7 / I | Click to pick a colour. **Hold Alt** for a quick pick with any tool. |
| 🎭 NovelAI | — | Pauses Brushworks so NovelAI's own tools (e.g. the inpaint mask) work. Click 🎨 to resume. |

### Brush settings

- **Size** — slider with fine control at small sizes, an exact number field and quick sizes. A **live preview** shows size, hardness, opacity and colour.
- **Opacity**, plus under *More options*: **hardness**, **stabilizer** (smoother lines), **blend mode** (Multiply, Screen, Overlay…) and **pen pressure → size / opacity**.

### Colours

Foreground/background swatches, a hex field and an inline colour picker, plus **Recent** colours. If you used the older Color Presets script, its 8 saved colours appear as **Color presets** too.

### Dock

- Drag the dock by its grip. Use **—** (or double-click the grip) to shrink it to a **slim vertical toolbar** with just tools, colour, size and undo.
- **Draw with: Pen only / Pen + mouse.** In pen-only mode the mouse doesn't paint, and a hint offers to allow it.
- Press **?** in the dock for the full shortcut list.

### Shortcuts & gestures

| Input | Action |
|---|---|
| B | Last used brush |
| 1–7 | Select tool |
| `[` / `]` | Brush size down / up |
| X | Swap foreground / background colours |
| D | Reset colours to black / white |
| Alt (hold) | Quick eyedropper |
| Shift + click | Straight line from the last point |
| Space + drag | Pan |
| Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) | Undo / redo (25 steps) |
| 1 finger / 2 fingers (touch) | Pan / pinch-zoom |
| Pen eraser end | Erases while used |

---

## Layers — Editable Object Layer

NovelAI's canvas has only one real layer. This script adds a **separate object layer** above the image. Objects you put on it stay fully editable and are only merged into the image **when you decide**.

**Getting objects onto the layer**
- **Cut → Layer** / **Copy → Layer** on any selection in *Cut, Paste & Stamps*.
- **▤ Move to Layer** on any floating object, including pasted stamps.

**Editing (▤ Layers tool)**
- **Click an object** to select it. You can click and drag in one go.
- Move, scale, rotate, flip and change opacity with the toolbar or panel.
- **Reorder** with ▲ ▼ (Page Up / Page Down), **duplicate**, **hide** or **delete**.
- The **object list** shows every object, top first. Double-click a name to rename it.
- **Show layer** hides all objects temporarily, e.g. to paint underneath with Brushworks. Brush strokes always go *under* the objects.

**Committing**
- **⬇ Commit into image** (**Enter**) bakes the selected object. **⬇ Commit all** bakes every visible object, bottom to top.
- **↶ Undo** (Ctrl+Z) reverts commits and deletions (15 steps). Undoing a commit restores that area as it was at that moment.

> ⚠️ **Commit before generating, inpainting or saving.** Uncommitted objects are not part of the image NovelAI uses.
> Objects live in memory only. **Reloading the page discards them** — the browser asks before you leave while any are left.

---

## Text & Shapes

### 🔤 Text Tool

- **Click the canvas** to place text — the text box is focused and ready to type. Or use **Place text in view center**.
- Multi-line text. Fonts: **Caveat** (handwriting), **Merriweather** (serif) and **Barlow** (clean sans), loaded from Google Fonts.
- **Bold / italic**, left / center / right alignment, size, fill colour, **outline** (colour and width) and opacity.
- **📐 Perspective** — warp the text by dragging its 4 corner pins.
- **📌 Stamp Copy** bakes a copy and keeps the text editable.
- **Ctrl+Enter** commits from the text box (**Enter** elsewhere), **Esc** discards.

### ⬛ Shapes

- **▭ Rectangle** (with rounded corners), **◯ Ellipse**, **╱ Line**, **➔ Arrow**.
- **Drag on the canvas** to draw. **Shift** gives a square / circle / 15° angles.
- Outline and fill can each be on or off, each with its own colour, plus outline width, corner radius and opacity. Changes apply live to the shape you just drew.
- **Enter** commits, **Esc** discards.

Text and shape settings are remembered between sessions.

---

## Recomposite — Snapshot & Mask Restore

Take a **snapshot** of the whole canvas, keep editing (or generating / inpainting), then **paint a mask to bring back only the parts you liked** from the snapshot.

1. **Snapshot** — 📷 *Snapshot current canvas*, or 📂 *Load image* to use a file. 💾 *Download* saves the snapshot as PNG.
2. **Paint what to restore:**
   - **Paint / Erase mask** (**X** toggles), with **Size** (`[` `]`), **Softness** and **Strength**.
   - Quick actions: **Undo**, **Invert**, **All**, **Clear**.
   - Canvas preview: **Result** (live blended result), **Tint** (magenta mask highlight), **👁 Peek** (overlay the whole snapshot to compare).
3. **Apply** — ✓ *Apply mask to canvas* (**Enter**). **↶ Undo apply** reverts the last apply.

The snapshot stays available for further restores until you clear it or reload the page. **Backspace** undoes the last mask stroke.

---

## Motion & Impact FX

Comic-style effects, drawn by dragging on the canvas. Effects are **staged as a batch**: keep drawing, then **✓ Commit** (**Enter**) bakes them all. **↶ Undo last** (Backspace / Ctrl+Z) removes the latest effect, and **Esc** discards the batch.

| Mode | How to draw | Main settings |
|---|---|---|
| 〰️ **Motion lines** | Drag along the path of movement. | Ink colour, taper (thin–thick–thin or thick→thin), width, echo lines, spacing |
| 💨 **Smear** | Start on a limb or object and drag along its motion. Its colour is sampled automatically and a darker outline is added. | Auto colour / manual colour, taper, open base, width, outline, tip fade |
| ✴️ **Spikes** | Press on an outline and drag outward to the tip. The fill colour is sampled from inside the shape. | Auto fill, outline colour, base width, bend, cluster of 1–3 |
| ⚡ **Shockwave** | Press at the impact point and drag in the blast direction. | Zig-zag fan or rays; auto-contrast / white / black / custom colour; contrast halo; spread, count, inner gap, irregularity, weight |
| 📳 **Tremble** | Drag alongside a shaking limb or outline. | Jagged shake or smooth ticks, ink colour, width, echoes, shake amplitude / wavelength |

Settings for every mode are remembered between sessions.

---

## Generation page enhancements

These scripts improve NovelAI's normal generation sidebar rather than the canvas. Each one stands on its own.

### Character Chunks

A floating **👥 Chunks** panel that lists your NovelAI **Prompt Chunks** and turns them into characters with one click. It's handy if you keep one chunk per character.

**First-time setup**
- Open NovelAI's own **Prompt Chunks** menu once. The panel copies your chunks from it and keeps the copy, so the list works while NovelAI's menu is closed.
- It re-syncs automatically whenever that menu is open. Open it again after editing your chunks.

**What each row does**

| Action | Result |
|---|---|
| **👤+** | Adds the chunk as a **new character**: creates a character of type *Other*, sets the character's name to the chunk name and fills in the prompt. |
| **⤵** | Inserts the chunk text at the cursor in the last prompt field you clicked. |
| **Drag a row** | Drop it into any prompt field to insert the text there. |

**The first 👤+** may ask you to click NovelAI's **＋** button (the one that opens *Female / Male / Other*) once. That button has no label, so the script learns it from your click and remembers it. It re-learns automatically if NovelAI's layout changes.

**Finding chunks**
- **Search** by name or prompt text.
- Filter by **category** with the chips, which use your NovelAI chunk categories and colours.
- Hover a row to see its full prompt.

**The panel**
- Drag it by its `⋮⋮` grip and collapse it with the **👥 Chunks** button. Its position and open state are remembered.
- It hides itself while the canvas editor is open, to make room for the Creative Studio tools.
- NovelAI's own chunk menu keeps working exactly as before.

**Works without Core:** if Creative Studio Core isn't installed, it starts on its own after a few seconds. With Core installed, wheel-to-zoom leaves the panel alone and clicking its buttons won't steal focus from your prompt field.

### Relocate Resolution Controls

Moves NovelAI's **resolution panel** (image size and aspect ratio) to sit **directly below the main prompt**, so the controls you change most often are next to each other. It keeps the panel there as NovelAI re-renders the sidebar. Nothing to configure.

### Vibe Transfer two-column grid

A more compact **Vibe Transfer** section, so several vibes fit on screen at once:

- **Two columns** of vibe cards instead of one long list. In each card the name sits on top, then the thumbnail, then the controls.
- The **Information Extracted** and **Reference Strength** sliders become compact **Info** / **Str** rows with **− / +** buttons:
  - ±0.05 per click, ±0.01 with **Shift+click**.
  - Each value stays within NovelAI's allowed range.
  - You can still type an exact value into the number box.
- **Card buttons:**
  - The delete button is small on the left.
  - The on/off toggle is larger on the right, and turns **yellow** while the vibe is active.
  - The per-vibe **download** button is hidden.
- It only adds styling and the ± buttons, never moving or rebuilding NovelAI's own elements, so deleting, toggling and renaming vibes keep working normally.

**Customising:** the `CONFIG` block at the top of the script lets you change:
- the number of columns and the spacing between cards
- thumbnail height and whether cards are stacked
- the active-toggle colour
- whether the download button is hidden
- the ± step sizes

---

## Where your data is stored

Everything stays **in your own browser**, tied to `novelai.net`. Nothing is uploaded, and **sharing the scripts does not share your data**. Clearing site data for novelai.net deletes it.

| Data | Storage | Survives reload? |
|---|---|---|
| Stamps | IndexedDB, database `nai-creative-studio` (falls back to localStorage if IndexedDB is blocked) | Yes — back up with **⤓ Export** |
| Stamp folders, sort order | localStorage `nai_studio_stamp_ui_v1` | Yes |
| Brushworks brushes, colours, dock | localStorage `nai_brushworks_state_v2`, `nai_brushworks_dock_pos_v2` | Yes |
| Tool settings (wand, text, shapes, FX, recomposite brush) | localStorage `nai_studio_*` keys | Yes |
| Suite menu position / open state | localStorage `nai_studio_suite_pos_v1`, `nai_studio_suite_open_v1` | Yes |
| Character Chunks: copy of your chunks, panel position, learned ＋ button | localStorage `nai_cs_chunks_cache_v1`, `nai_cs_chunks_ui_v1`, `nai_cs_chunks_charbtn_v1` | Yes |
| Layer objects | Memory | **No** — commit before reloading |
| Recomposite snapshot | Memory | **No** — use 💾 *Download* to keep it |
| Brushworks undo history | Memory | No |

Relocate Resolution Controls and the Vibe Transfer grid store nothing.

---

## Troubleshooting

- **Nothing shows up.** The tools only appear while the canvas editor is open on `novelai.net/image`. Check that Core is installed and enabled in your userscript manager.
- **A module says "update Core".** Install the newest Core from this repository.
- **The mouse doesn't paint.** Brushworks is in *Pen only* mode. Switch the dock's **Draw with** setting to *Pen + mouse*.
- **I need NovelAI's own brush (e.g. the inpaint mask).** Click **🎭 NovelAI** in the Brushworks dock, then **🎨 Resume Brushworks** when done.
- **Keyboard shortcuts stopped working.** Click on the canvas (or press Esc) to take focus out of a text field.
- **Character Chunks shows no chunks.** Open NovelAI's **Prompt Chunks** menu once so the list can sync.
- **👤+ doesn't add a character.** Follow the one-time setup message and click NovelAI's ＋ button (the one that opens *Female / Male / Other*). If NovelAI has hit its character limit, the panel says so.
- **The Vibe Transfer grid or resolution move stopped working.** NovelAI probably renamed a label or section. The scripts log the reason to the browser console (F12), prefixed `[VT Grid]` or `[NAI Character Chunks]`. The label texts they look for can be adjusted at the top of each script.
- **Something broke after a NovelAI update.** The canvas tools rely on NovelAI's internal canvas (Konva), and the generation page enhancements rely on NovelAI's sidebar labels and layout. Please open an issue with your browser, script versions and any errors from the browser console (F12).

---

## For developers: writing your own module

Core exposes `window.NAICreativeStudio` and fires a `nai-creative-studio-ready` event once loaded. Modules register tools that get the Suite menu entry, the settings panel, the on-canvas toolbar and input handling for free:

```js
(function () {
  function init(S) {
    S.registerTool({
      id: 'MY_TOOL',
      label: '✨ My Tool',
      order: 60,
      onShieldDown: (pos, evt) => { /* pointer down on canvas (image coordinates) */ },
      onPointerMove: (pos, evt) => { /* ... */ },
      onPointerUp:   (pos, evt) => { /* ... */ },
      onCommit: () => { /* Enter */ },
      onReset:  () => { /* Esc */ },
      renderPanel: (flyout) => {
        flyout.appendChild(S.ui.slider('Strength', 0, 100, 1, 50, '%', v => { /* ... */ }));
      },
      renderHud: (hud) => false // return true after adding buttons to show the canvas toolbar
    });
  }
  if (window.NAICreativeStudio) init(window.NAICreativeStudio);
  else window.addEventListener('nai-creative-studio-ready', e => init(e.detail), { once: true });
})();
```

Useful API members:

- **Canvas:** `getStage()`, `getBaseImageNode()`, `bakeCanvasToBase(drawFn)`, `getActionLayer()`, `attachTransformer(node)`, `getSelectionMask()`.
- **UI kit:** `ui.slider`, `ui.toggle`, `ui.segmented`, `ui.color`, `ui.section`, `ui.button`, `ui.hint`.
- **Persistence:** `bindPersistentConfig(key, obj)` remembers settings.
- **Hand-off and stamps:** `registerObjectSink({...})` receives cut/copied objects, as Layers does. `addStampFromCanvas(canvas)` saves a stamp.

See the existing modules for complete examples.
