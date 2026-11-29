// ==UserScript==
// @name         NovelAI Creative Studio: Layers (Editable Object Layer)
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  A separate object layer above the NovelAI image: cut / copy / paste objects onto it, keep moving, scaling, rotating, re-ordering and fading them, and commit them down into the image only when you choose. Needs Creative Studio Core 5.4+
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  let initialized = false;
  const LOG = '[NAI Layers]';

  function initModule(S) {
    if (initialized || !S || typeof S.registerTool !== 'function') return;
    initialized = true;

    if (!S.ui || typeof S.registerObjectSink !== 'function') {
      console.error(LOG, 'This script needs NovelAI Creative Studio Core 5.4 or newer.');
      S.registerTool({
        id: 'LAYERS', label: '▤ Layers (update Core)', order: 15,
        renderPanel: (f) => { f.textContent = 'Layers needs Creative Studio Core 5.4 or newer. Please update the Core script.'; }
      });
      return;
    }

    const {
      css, ui, createButton, makeRow, makeHint,
      getStage, getArtworkLayer, getActionLayer, getBaseImageNode, ensureCanvasSource, bakeCanvasToBase,
      initLayers, attachTransformer, buildTransformControlsBox, createSharedTransformHudRow,
      requestRenderPanel, requestUpdateHud, requestUpdateHudPosition, syncIsolation, getActiveToolId,
      isCanvasActive
    } = S;

    const TOOL_ID = 'LAYERS';
    const LAYER_NAME = 'nai-objects-layer';
    const MAX_HISTORY = 15;

    let objLayer = null;
    let objects = [];            // bottom → top: { id, name, image, attrs, visible, thumb, node, alpha }
    let selectedId = null;
    let dragState = null;
    let history = [];            // [{ label, items: [{ obj, index }], region: { x, y, canvas } | null }]
    let layerVisible = true;
    let seq = 1;

    // =====================================================================
    // 1. KONVA LAYER MANAGEMENT
    // =====================================================================
    function snapAttrs(o) {
      const n = o.node;
      if (!n) return;
      o.attrs = {
        x: n.x(), y: n.y(), width: n.width(), height: n.height(),
        offsetX: n.offsetX(), offsetY: n.offsetY(),
        scaleX: n.scaleX(), scaleY: n.scaleY(), rotation: n.rotation(), opacity: n.opacity()
      };
    }

    function makeNode(o) {
      const n = new window.Konva.Image({ image: o.image, ...o.attrs, draggable: false, listening: false });
      n.visible(o.visible);
      n.on('transform dragmove', () => {
        n.getLayer()?.batchDraw();
        requestUpdateHudPosition();
      });
      n.on('transformend dragend', () => snapAttrs(o));
      return n;
    }

    // Our layer sits directly above the image (and above Brushworks' live stroke
    // preview, so painting shows up *under* the objects), below guides & tools.
    function placeLayer(stage) {
      const layers = stage.getLayers();
      const art = getArtworkLayer();
      let idx = art ? layers.indexOf(art) : 0;
      const bw = layers.find(l => (l.name?.() || '') === 'nai-bw-stroke-layer');
      if (bw) idx = Math.max(idx, layers.indexOf(bw));
      const cur = layers.indexOf(objLayer);
      if (cur === idx + 1) return;
      objLayer.zIndex(cur < idx ? idx : idx + 1);
    }

    function ensureLayer() {
      const stage = getStage();
      if (!stage) return null;
      if (!objLayer || objLayer.getStage() !== stage) {
        // New / recreated NovelAI canvas: rebuild every object on it
        objects.forEach((o) => { snapAttrs(o); o.node = null; });
        selectedId = null;
        objLayer = new window.Konva.Layer({ name: LAYER_NAME, listening: false });
        stage.add(objLayer);
        objects.forEach((o) => { o.node = makeNode(o); objLayer.add(o.node); });
      }
      placeLayer(stage);
      objLayer.visible(layerVisible);
      objLayer.batchDraw();
      return objLayer;
    }

    function redrawAll() {
      objLayer?.batchDraw();
      getActionLayer()?.batchDraw();
    }

    function getSelected() {
      return objects.find(o => o.id === selectedId) || null;
    }

    function makeThumb(img) {
      const max = 40;
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      try { return c.toDataURL('image/png'); } catch (e) { return ''; }
    }

    function alphaAt(o, x, y) {
      if (!o.alpha) {
        try {
          const c = document.createElement('canvas');
          c.width = o.image.width;
          c.height = o.image.height;
          const ctx = c.getContext('2d');
          ctx.drawImage(o.image, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          o.alpha = new Uint8Array(c.width * c.height);
          for (let i = 0; i < o.alpha.length; i++) o.alpha[i] = d[i * 4 + 3];
        } catch (e) {
          return 255;
        }
      }
      const ix = Math.floor(x), iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= o.image.width || iy >= o.image.height) return 0;
      return o.alpha[iy * o.image.width + ix];
    }

    // Topmost visible object with an opaque-ish pixel under pos (+ a small grab margin)
    function hitTest(pos) {
      const scale = getStage()?.scaleX() || 1;
      const margin = 4 / scale;
      for (let i = objects.length - 1; i >= 0; i--) {
        const o = objects[i];
        if (!o.visible || !o.node) continue;
        const inv = o.node.getTransform().copy().invert();
        const lp = inv.point(pos);
        const w = o.node.width(), h = o.node.height();
        if (lp.x < -margin || lp.y < -margin || lp.x >= w + margin || lp.y >= h + margin) continue;
        const sx = o.image.width / w, sy = o.image.height / h;
        let hit = false;
        for (let dy = -1; dy <= 1 && !hit; dy++) {
          for (let dx = -1; dx <= 1 && !hit; dx++) {
            if (alphaAt(o, (lp.x + dx * margin) * sx, (lp.y + dy * margin) * sy) > 12) hit = true;
          }
        }
        if (hit) return o;
      }
      return null;
    }

    // =====================================================================
    // 2. OBJECT OPERATIONS
    // =====================================================================
    function updateMenuLabel() {
      const label = objects.length ? `▤ Layers (${objects.length})` : '▤ Layers';
      toolDef.label = label;
      const btn = document.getElementById('nai-menu-tool-' + TOOL_ID.toLowerCase());
      if (btn) btn.textContent = label;
    }

    function changed(panel = true) {
      updateMenuLabel();
      redrawAll();
      if (getActiveToolId() === TOOL_ID) {
        if (panel) requestRenderPanel();
        requestUpdateHud();
      }
    }

    function addObject(payload, opts = {}) {
      if (!ensureLayer()) return false;
      const o = {
        id: 'ob_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        name: opts.name || `${payload.origin === 'copy' ? 'Copy' : payload.origin === 'paste' ? 'Pasted' : 'Object'} ${seq++}`,
        image: payload.image,
        attrs: { ...payload.attrs },
        visible: true,
        thumb: makeThumb(payload.image),
        node: null,
        alpha: null
      };
      o.node = makeNode(o);
      objLayer.add(o.node);
      const index = typeof opts.index === 'number' ? Math.max(0, Math.min(objects.length, opts.index)) : objects.length;
      objects.splice(index, 0, o);
      syncZOrder();
      changed();
      return o;
    }

    function syncZOrder() {
      objects.forEach((o, i) => {
        if (o.node && o.node.getLayer() === objLayer) o.node.zIndex(Math.min(i, objLayer.getChildren().length - 1));
      });
    }

    function selectObject(o) {
      if (o && o.id === selectedId) return;
      deselect(false);
      if (!o || !o.node) { changed(); return; }
      const action = getActionLayer();
      if (!action) return;
      selectedId = o.id;
      // While selected, the object rides on the tool layer (like a floating paste)
      // so it can be dragged and transformed directly.
      o.node.moveTo(action);
      o.node.listening(true);
      o.node.draggable(true);
      attachTransformer(o.node);
      syncIsolation();
      changed();
    }

    function deselect(refresh = true) {
      const o = getSelected();
      selectedId = null;
      dragState = null;
      if (o && o.node) {
        attachTransformer(null);
        snapAttrs(o);
        o.node.draggable(false);
        o.node.listening(false);
        if (objLayer && objLayer.getStage()) o.node.moveTo(objLayer);
        syncZOrder();
      }
      if (refresh) changed();
    }

    function removeObjects(list) {
      list.forEach((o) => {
        if (o.id === selectedId) deselect(false);
        if (o.node) { o.node.destroy(); o.node = null; }
      });
      objects = objects.filter(o => !list.includes(o));
    }

    function pushHistory(entry) {
      history.push(entry);
      if (history.length > MAX_HISTORY) history.shift();
    }

    function objectBox(o) {
      return o.node.getClientRect({ relativeTo: o.node.getLayer(), skipShadow: true });
    }

    function commitObjects(list, label) {
      list = list.filter(o => o.node && o.visible);
      if (!list.length) return;
      const baseCanvas = ensureCanvasSource(getBaseImageNode());
      if (!baseCanvas) return;
      if (list.some(o => o.id === selectedId)) deselect(false);

      // Snapshot the affected area so the commit can be undone
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      list.forEach((o) => {
        const b = objectBox(o);
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
      });
      const rx = Math.max(0, Math.floor(x0)), ry = Math.max(0, Math.floor(y0));
      const rw = Math.min(baseCanvas.width, Math.ceil(x1)) - rx, rh = Math.min(baseCanvas.height, Math.ceil(y1)) - ry;
      let region = null;
      if (rw > 0 && rh > 0) {
        const snap = document.createElement('canvas');
        snap.width = rw;
        snap.height = rh;
        snap.getContext('2d').drawImage(baseCanvas, rx, ry, rw, rh, 0, 0, rw, rh);
        region = { x: rx, y: ry, canvas: snap };
      }

      const ordered = objects.filter(o => list.includes(o)); // bottom → top
      bakeCanvasToBase((ctx) => {
        ordered.forEach((o) => {
          const n = o.node;
          const m = n.getTransform().getMatrix();
          ctx.save();
          ctx.globalAlpha = n.opacity();
          ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
          ctx.drawImage(o.image, 0, 0, n.width(), n.height());
          ctx.restore();
        });
      });

      const items = ordered.map((o) => { snapAttrs(o); return { obj: o, index: objects.indexOf(o) }; });
      pushHistory({ label, items, region });
      removeObjects(ordered);
      changed();
    }

    function deleteObjects(list, label) {
      if (!list.length) return;
      const items = objects.filter(o => list.includes(o)).map((o) => { snapAttrs(o); return { obj: o, index: objects.indexOf(o) }; });
      pushHistory({ label, items, region: null });
      removeObjects(list);
      changed();
    }

    function undoHistory() {
      const entry = history.pop();
      if (!entry) return;
      if (entry.region) {
        bakeCanvasToBase((ctx) => {
          ctx.clearRect(entry.region.x, entry.region.y, entry.region.canvas.width, entry.region.canvas.height);
          ctx.drawImage(entry.region.canvas, entry.region.x, entry.region.y);
        });
      }
      if (!ensureLayer()) return;
      entry.items.slice().sort((a, b) => a.index - b.index).forEach(({ obj, index }) => {
        obj.node = makeNode(obj);
        objLayer.add(obj.node);
        objects.splice(Math.min(index, objects.length), 0, obj);
      });
      syncZOrder();
      changed();
    }

    function duplicateSelected() {
      const o = getSelected();
      if (!o) return;
      snapAttrs(o);
      const copy = addObject({
        image: o.image,
        attrs: { ...o.attrs, x: o.attrs.x + 16, y: o.attrs.y + 16 },
        origin: 'copy'
      }, { name: o.name + ' copy', index: objects.indexOf(o) + 1 });
      if (copy) selectObject(copy);
    }

    function moveInStack(o, dir) {
      const i = objects.indexOf(o);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= objects.length) return;
      objects.splice(i, 1);
      objects.splice(j, 0, o);
      syncZOrder();
      changed();
    }

    function setVisible(o, v) {
      o.visible = !!v;
      if (o.node) o.node.visible(o.visible);
      if (!o.visible && o.id === selectedId) deselect(false);
      changed();
    }

    function renameObject(o) {
      const next = window.prompt('Object name:', o.name);
      if (next === null) return;
      const t = next.trim();
      if (t) { o.name = t.slice(0, 40); changed(); }
    }

    // =====================================================================
    // 3. RECEIVE OBJECTS FROM CORE (Cut / Copy / Paste "→ Layer")
    // =====================================================================
    S.registerObjectSink({
      id: TOOL_ID,
      label: 'Layer',
      name: 'the object layer',
      color: '#00838f',
      accept: (payload) => !!addObject(payload)
    });

    // =====================================================================
    // 4. TOOL: SELECT / MOVE / TRANSFORM / COMMIT
    // =====================================================================
    const toolDef = {
      id: TOOL_ID,
      label: '▤ Layers',
      description: 'Editable objects above the image — move, transform, re-order, then commit them into the image',
      order: 15,
      hasUncommittedWork: () => false, // objects stay on the layer when switching tools
      shouldShowCrosshair: () => false,
      onActivate: () => {
        initLayers();
        ensureLayer();
      },
      onDeactivate: () => deselect(false),
      onReset: () => deselect(),
      onCommit: () => {
        const o = getSelected();
        if (o) commitObjects([o], `Commit "${o.name}"`);
      },
      onKeyDown: (e) => {
        const o = getSelected();
        if (e.key === 'Escape' && o) { deselect(); return true; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && o) {
          e.preventDefault();
          deleteObjects([o], `Delete "${o.name}"`);
          return true;
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && history.length) {
          e.preventDefault();
          undoHistory();
          return true;
        }
        if (o && (e.key === 'PageUp' || e.key === 'PageDown')) {
          e.preventDefault();
          moveInStack(o, e.key === 'PageUp' ? 1 : -1);
          return true;
        }
        return false;
      },
      onShieldDown: (pos) => {
        ensureLayer();
        const hit = hitTest(pos);
        if (!hit) { if (selectedId) deselect(); return; }
        selectObject(hit);
        // Allow grabbing and moving in the same press
        dragState = { o: hit, start: pos, ox: hit.node.x(), oy: hit.node.y() };
      },
      onPointerMove: (pos) => {
        if (!dragState || !dragState.o.node) return;
        dragState.o.node.position({ x: dragState.ox + pos.x - dragState.start.x, y: dragState.oy + pos.y - dragState.start.y });
        getActionLayer()?.batchDraw();
        requestUpdateHudPosition();
      },
      onPointerUp: () => {
        if (dragState) { snapAttrs(dragState.o); dragState = null; }
      },
      getTransformableNode: () => getSelected()?.node || null,
      getHudAnchor: () => getSelected()?.node || null,
      renderHud: (hud) => {
        const o = getSelected();
        if (o) {
          hud.appendChild(createSharedTransformHudRow(o.node));
          hud.appendChild(makeRow(
            createButton('⬇ Commit into image', '#2e7d32', () => commitObjects([o], `Commit "${o.name}"`), 'Bake this object into the image (Enter)'),
            createButton('⧉ Duplicate', '#3949ab', duplicateSelected),
            createButton('▲', '#37474f', () => moveInStack(o, 1), 'Bring forward (Page Up)'),
            createButton('▼', '#37474f', () => moveInStack(o, -1), 'Send backward (Page Down)'),
            createButton('🗑', '#8e2424', () => deleteObjects([o], `Delete "${o.name}"`), 'Delete object (Del)'),
            createButton('✕', '#282b3b', () => deselect(), 'Deselect (Esc)')
          ));
          hud.appendChild(makeHint('Drag to move · <b>Arrows</b> nudge · <b>Enter</b> commit · <b>Del</b> delete · <b>Esc</b> deselect'));
          return true;
        }
        if (objects.length) {
          hud.appendChild(makeRow(
            createButton(`⬇ Commit all ${objects.length}`, '#2e7d32', () => commitObjects(objects.slice(), 'Commit all'), 'Bake every visible object into the image'),
            history.length ? createButton('↶ Undo', '#8a5a00', undoHistory, history[history.length - 1].label + ' (Ctrl+Z)') : document.createElement('span')
          ));
          hud.appendChild(makeHint('<b>Click an object</b> on the canvas to select, move or transform it'));
          return true;
        }
        return false;
      },
      renderPanel: (flyout) => {
        const sel = getSelected();

        flyout.appendChild(ui.hint(objects.length
          ? '<b>Click an object</b> on the canvas (or in the list) to edit it. Objects are <b>not part of the image</b> until committed — commit before generating or saving.'
          : 'This layer is empty. In <b>✂️ Cut, Paste & Stamps</b>, use <b>Cut → Layer</b>, <b>Copy → Layer</b> or <b>▤ Move to Layer</b> to put objects here. They stay editable until you commit them.'));

        flyout.appendChild(ui.line(
          ui.toggle('Show layer', layerVisible, (v) => {
            layerVisible = v;
            if (!v && selectedId) deselect(false);
            ensureLayer();
            changed();
          }, { grow: true, title: 'Hide all objects temporarily (e.g. to paint underneath)' }),
          ui.button(history.length ? `↶ Undo (${history.length})` : '↶ Undo', undoHistory, {
            grow: true, disabled: !history.length,
            title: history.length ? `Undo: ${history[history.length - 1].label} (Ctrl+Z)` : 'Nothing to undo'
          })
        ));

        if (objects.length) {
          const listSec = ui.section(`Objects (${objects.length}) — top first`);
          const list = document.createElement('div');
          css(list, { display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '240px', overflowY: 'auto', paddingRight: '2px' });
          objects.slice().reverse().forEach((o) => {
            const isSel = o.id === selectedId;
            const row = document.createElement('div');
            css(row, {
              display: 'flex', alignItems: 'center', gap: '6px', padding: '4px',
              background: isSel ? 'rgba(0,229,255,0.10)' : '#1f2233',
              border: '1px solid ' + (isSel ? '#00e5ff' : '#3c4058'),
              borderRadius: '6px', cursor: 'pointer', opacity: o.visible ? '1' : '0.5'
            });
            row.title = 'Click to select · double-click to rename';
            row.onclick = () => { if (o.visible && layerVisible) selectObject(o); };
            row.ondblclick = () => renameObject(o);

            const img = document.createElement('img');
            img.src = o.thumb;
            img.draggable = false;
            css(img, {
              width: '36px', height: '36px', objectFit: 'contain', flexShrink: '0', borderRadius: '4px',
              backgroundColor: '#1b1d2b', backgroundSize: '8px 8px', backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0',
              backgroundImage: 'linear-gradient(45deg,#2e3247 25%,transparent 25%),linear-gradient(-45deg,#2e3247 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#2e3247 75%),linear-gradient(-45deg,transparent 75%,#2e3247 75%)'
            });
            const name = document.createElement('div');
            name.textContent = o.name;
            css(name, { flex: '1', minWidth: '0', fontSize: '11px', fontWeight: '600', color: '#e0e0e6', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' });

            const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
            const btns = document.createElement('div');
            css(btns, { display: 'flex', gap: '1px', flexShrink: '0' });
            const mk = (label, fn, title, variant) => {
              const b = ui.button(label, () => {}, { variant: 'icon ' + (variant || 'ghost'), title });
              b.onclick = stop(fn);
              css(b, { width: '22px', minWidth: '22px', minHeight: '26px' });
              return b;
            };
            btns.append(
              mk(o.visible ? '👁' : '◌', () => setVisible(o, !o.visible), o.visible ? 'Hide' : 'Show'),
              mk('▲', () => moveInStack(o, 1), 'Bring forward'),
              mk('▼', () => moveInStack(o, -1), 'Send backward'),
              mk('⬇', () => commitObjects([o], `Commit "${o.name}"`), 'Commit into image'),
              mk('🗑', () => deleteObjects([o], `Delete "${o.name}"`), 'Delete')
            );
            row.append(img, name, btns);
            list.appendChild(row);
          });
          listSec.appendChild(list);
          listSec.appendChild(ui.line(
            ui.button(`⬇ Commit all ${objects.length}`, () => commitObjects(objects.slice(), 'Commit all'), {
              variant: 'primary', grow: true, title: 'Bake every visible object into the image (bottom to top)'
            }),
            ui.button('🗑 All', () => {
              if (window.confirm(`Delete all ${objects.length} objects from the layer? (Undo is available)`)) {
                deleteObjects(objects.slice(), 'Delete all');
              }
            }, { variant: 'danger', title: 'Remove every object (can be undone)' })
          ));
          flyout.appendChild(listSec);
        }

        if (sel) {
          const tf = buildTransformControlsBox({ node: sel.node, includeOpacity: true });
          if (tf) flyout.appendChild(tf);
        }
      }
    };
    S.registerTool(toolDef);

    // =====================================================================
    // 5. LIFECYCLE
    // =====================================================================
    window.addEventListener('beforeunload', (e) => {
      if (!objects.length) return;
      e.preventDefault();
      e.returnValue = '';
    });

    setInterval(() => {
      try {
        if (isCanvasActive() && objects.length) ensureLayer();
        objects.forEach((o) => { if (o.node && o.node.getStage()) snapAttrs(o); });
      } catch (err) {
        console.error(LOG, err);
      }
    }, 1000);
  }

  if (window.NAICreativeStudio) {
    initModule(window.NAICreativeStudio);
  } else {
    window.addEventListener('nai-creative-studio-ready', (e) => {
      initModule(e.detail || window.NAICreativeStudio);
    }, { once: true });
  }
})();