// ==UserScript==
// @name         NovelAI Creative Studio: Brushworks (Stylus Paint Engine)
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  Stylus paint engine with an ergonomic, touch-friendly dock (full + slim modes, brush preview, shortcut help): Taper Pen default, transparent Eraser with live preview, 1-finger pan / 2-finger pinch-zoom, inline color picker, flood fill, smudge, and hotkey override
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  let initialized = false;

  function initModule(S) {
    if (initialized || !S) return;
    initialized = true;

    const {
      PANEL_ATTR, lsGet, lsSet, css, inOwnUi,
      getStage, isCanvasActive, getArtworkLayer, getBaseImageNode,
      getCanvasPointerPos, ensureCanvasSource,
      getGuidesLayer, getActionLayer, getActiveToolId
    } = S;

    const STORAGE_KEY = 'nai_brushworks_state_v2';
    const DOCK_POS_KEY = 'nai_brushworks_dock_pos_v2';
    const COLOR_SLOT_PREFIX = 'nai_color_slot_';

    // =======================================================================
    // 1. PERSISTENT STATE & BRUSH PRESETS (TAPER DEFAULT, NO FLAT BRUSH)
    // =======================================================================
    const DEFAULT_PRESETS = {
      taper: {
        id: 'taper', name: 'Taper Pen', icon: '🖋️', kind: 'brush', tip: 'taper',
        size: 10, hardness: 0.9, opacity: 1.0, stabilizer: 4, blend: 'source-over',
        pressureSize: true, pressureOpacity: false
      },
      ink: {
        id: 'ink', name: 'Hard Ink', icon: '✒️', kind: 'brush', tip: 'round',
        size: 8, hardness: 0.92, opacity: 1.0, stabilizer: 3, blend: 'source-over',
        pressureSize: true, pressureOpacity: false
      },
      soft: {
        id: 'soft', name: 'Soft Air', icon: '💨', kind: 'brush', tip: 'round',
        size: 56, hardness: 0.1, opacity: 0.65, stabilizer: 1, blend: 'source-over',
        pressureSize: false, pressureOpacity: true
      },
      smudge: {
        id: 'smudge', name: 'Smudge', icon: '👆', kind: 'smudge', tip: 'round',
        size: 36, hardness: 0.35, opacity: 0.72, stabilizer: 1, blend: 'source-over',
        pressureSize: true, pressureOpacity: false
      },
      eraser: {
        id: 'eraser', name: 'Eraser', icon: '🧽', kind: 'eraser', tip: 'round',
        size: 28, hardness: 0.85, opacity: 1.0, stabilizer: 1, blend: 'source-over',
        pressureSize: true, pressureOpacity: false, eraseMode: 'alpha'
      },
      fill: {
        id: 'fill', name: 'Fill', icon: '🪣', kind: 'fill',
        tolerance: 26, grow: 1, contiguous: true, opacity: 1.0
      },
      picker: {
        id: 'picker', name: 'Eyedropper', icon: '💧', kind: 'picker'
      }
    };

    const PRESET_ORDER = ['taper', 'ink', 'soft', 'smudge', 'eraser', 'fill', 'picker'];

    const state = {
      activePresetId: 'taper',
      lastBrushId: 'taper',
      fgColor: '#000000',
      bgColor: '#ffffff',
      recentColors: ['#000000', '#ffffff', '#ff4081', '#00e5ff', '#ffeb3b', '#3ddc84'],
      stylusOnly: true,
      dockMode: 'full', // 'full' | 'mini'
      pickerOpen: false,
      settingsOpen: true,
      presets: JSON.parse(JSON.stringify(DEFAULT_PRESETS))
    };

    function loadState() {
      try {
        const saved = JSON.parse(lsGet(STORAGE_KEY) || 'null');
        if (!saved || typeof saved !== 'object') return;
        if (saved.activePresetId && DEFAULT_PRESETS[saved.activePresetId]) state.activePresetId = saved.activePresetId;
        if (saved.lastBrushId && DEFAULT_PRESETS[saved.lastBrushId]) state.lastBrushId = saved.lastBrushId;
        if (typeof saved.fgColor === 'string') state.fgColor = saved.fgColor;
        if (typeof saved.bgColor === 'string') state.bgColor = saved.bgColor;
        if (Array.isArray(saved.recentColors)) state.recentColors = saved.recentColors.slice(0, 8);
        if (typeof saved.stylusOnly === 'boolean') state.stylusOnly = saved.stylusOnly;
        if (saved.dockMode === 'full' || saved.dockMode === 'mini') state.dockMode = saved.dockMode;
        else if (saved.dockCollapsed === true) state.dockMode = 'mini';
        if (typeof saved.pickerOpen === 'boolean') state.pickerOpen = saved.pickerOpen;
        if (typeof saved.settingsOpen === 'boolean') state.settingsOpen = saved.settingsOpen;
        if (saved.presets && typeof saved.presets === 'object') {
          for (const id of PRESET_ORDER) {
            if (saved.presets[id]) {
              state.presets[id] = Object.assign({}, DEFAULT_PRESETS[id], saved.presets[id]);
            }
          }
        }
      } catch (e) { /* ignore */ }
    }

    function saveState() {
      lsSet(STORAGE_KEY, JSON.stringify({
        activePresetId: state.activePresetId,
        lastBrushId: state.lastBrushId,
        fgColor: state.fgColor,
        bgColor: state.bgColor,
        recentColors: state.recentColors,
        stylusOnly: state.stylusOnly,
        dockMode: state.dockMode,
        pickerOpen: state.pickerOpen,
        settingsOpen: state.settingsOpen,
        presets: state.presets
      }));
    }

    loadState();

    function getPreset() {
      return state.presets[state.activePresetId] || state.presets.taper;
    }

    // =======================================================================
    // 2. MODE & INPUT ARBITRATION (YIELD TO OTHER PLUGINS + NATIVE BYPASS)
    // =======================================================================
    let nativeBypassMode = false;
    let isAltHeld = false;
    let isShiftHeld = false;
    let isSpaceHeld = false;

    function isOtherPluginActive() {
      if (getActiveToolId() !== 'NONE') return true;
      const actionLayer = getActionLayer();
      return !!(actionLayer && actionLayer.listening());
    }

    function isBrushworksActive() {
      return isCanvasActive() && !nativeBypassMode && !isOtherPluginActive();
    }

    // =======================================================================
    // 3. COLOR MATH & INLINE HSV PICKER HELPERS
    // =======================================================================
    function hexToRgb(hex) {
      let s = String(hex || '#000000').replace('#', '').trim();
      if (s.length === 3) s = s.split('').map(c => c + c).join('');
      if (!/^[0-9a-fA-F]{6}$/.test(s)) return { r: 0, g: 0, b: 0 };
      return {
        r: parseInt(s.slice(0, 2), 16),
        g: parseInt(s.slice(2, 4), 16),
        b: parseInt(s.slice(4, 6), 16)
      };
    }

    function rgbToHex(r, g, b) {
      return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    }

    function rgbToHsv(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      let h = 0;
      const s = max === 0 ? 0 : d / max;
      const v = max;
      if (d !== 0) {
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
      }
      return { h, s, v };
    }

    function hsvToRgb(h, s, v) {
      const i = Math.floor(h * 6);
      const f = h * 6 - i;
      const p = v * (1 - s);
      const q = v * (1 - f * s);
      const t = v * (1 - (1 - f) * s);
      let r, g, b;
      switch (i % 6) {
        case 0: r = v; g = t; b = p; break;
        case 1: r = q; g = v; b = p; break;
        case 2: r = p; g = v; b = t; break;
        case 3: r = p; g = q; b = v; break;
        case 4: r = t; g = p; b = v; break;
        case 5: r = v; g = p; b = q; break;
      }
      return { r: r * 255, g: g * 255, b: b * 255 };
    }

    let pickerHsv = (() => {
      const { r, g, b } = hexToRgb(state.fgColor);
      return rgbToHsv(r, g, b);
    })();

    function setForegroundColor(hex, fromPicker = false) {
      const norm = rgbToHex(...Object.values(hexToRgb(hex)));
      state.fgColor = norm;
      if (!fromPicker) {
        const { r, g, b } = hexToRgb(norm);
        pickerHsv = rgbToHsv(r, g, b);
      }
      state.recentColors = [norm, ...state.recentColors.filter(c => c !== norm)].slice(0, 8);
      saveState();
      refreshDockUI();
      redrawCursorLayer();
    }

    function swapFgBg() {
      const tmp = state.fgColor;
      state.fgColor = state.bgColor;
      state.bgColor = tmp;
      const { r, g, b } = hexToRgb(state.fgColor);
      pickerHsv = rgbToHsv(r, g, b);
      saveState();
      refreshDockUI();
      redrawCursorLayer();
    }

    function readPresetSlots() {
      const out = [];
      for (let i = 0; i < 8; i++) {
        const raw = lsGet(COLOR_SLOT_PREFIX + i);
        if (raw && /^[0-9a-fA-F]{6}$/.test(raw.trim())) out.push('#' + raw.trim().toLowerCase());
      }
      return out;
    }

    // =======================================================================
    // 4. 25-STEP DIRTY-RECT UNDO / REDO ENGINE
    // =======================================================================
    const MAX_HISTORY = 25;
    let undoStack = [];
    let redoStack = [];

    function captureRect(canvas, x, y, w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
      return c;
    }

    function pushDirtyUndo(x, y, w, h, beforeCanvas, afterCanvas) {
      if (w <= 0 || h <= 0) return;
      undoStack.push({ x, y, w, h, before: beforeCanvas, after: afterCanvas });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack = [];
      refreshDockUI();
    }

    function performUndo() {
      if (undoStack.length === 0) return;
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;

      const entry = undoStack.pop();
      const ctx = baseCanvas.getContext('2d');
      ctx.clearRect(entry.x, entry.y, entry.w, entry.h);
      ctx.drawImage(entry.before, entry.x, entry.y);
      redoStack.push(entry);
      getArtworkLayer()?.batchDraw();
      refreshDockUI();
    }

    function performRedo() {
      if (redoStack.length === 0) return;
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;

      const entry = redoStack.pop();
      const ctx = baseCanvas.getContext('2d');
      ctx.clearRect(entry.x, entry.y, entry.w, entry.h);
      ctx.drawImage(entry.after, entry.x, entry.y);
      undoStack.push(entry);
      getArtworkLayer()?.batchDraw();
      refreshDockUI();
    }

    // =======================================================================
    // 5. KONVA BRUSH PREVIEW & CURSOR LAYERS
    // =======================================================================
    let brushLayer = null;
    let cursorLayer = null;
    let activeStrokeCanvas = null;
    let activeStrokeShape = null;
    let cursorShape = null;
    let hoverPos = null;
    let hoverColorSample = null;

    const cursorCss = document.createElement('style');
    cursorCss.id = 'nai-brushworks-cursor-css';
    cursorCss.textContent = `
      body.nai-bw-active .nai-bw-stage-wrap {
        cursor: crosshair !important;
      }
      body.nai-bw-active .konvajs-content,
      body.nai-bw-active .konvajs-content canvas {
        cursor: crosshair !important;
      }
    `;

    function isActiveAlphaErase(preset) {
      return (preset.kind === 'eraser' || isErasingByBarrel) && preset.eraseMode !== 'bg';
    }

    function ensureBrushLayers() {
      const stage = getStage();
      if (!stage) return false;

      if (!brushLayer || !brushLayer.getStage()) {
        brushLayer = new window.Konva.Layer({ name: 'nai-bw-stroke-layer', listening: false });
        stage.add(brushLayer);

        activeStrokeShape = new window.Konva.Shape({
          listening: false,
          sceneFunc: (context) => {
            if (!isStrokeActive || !activeStrokeCanvas) return;
            const p = getPreset();
            // Smudge & alpha-erase render live onto baseCanvas for true WYSIWYG transparency
            if (p.kind === 'smudge' || isActiveAlphaErase(p)) return;
            const ctx = context._context;
            ctx.save();
            ctx.globalAlpha = p.opacity ?? 1;
            if (p.kind === 'brush') {
              ctx.globalCompositeOperation = p.blend || 'source-over';
            }
            ctx.drawImage(activeStrokeCanvas, 0, 0);
            ctx.restore();
          }
        });
        brushLayer.add(activeStrokeShape);
      }

      if (!cursorLayer || !cursorLayer.getStage()) {
        cursorLayer = new window.Konva.Layer({ name: 'nai-bw-cursor-layer', listening: false });
        stage.add(cursorLayer);

        cursorShape = new window.Konva.Shape({
          listening: false,
          sceneFunc: (context) => {
            if (!hoverPos || !isBrushworksActive()) return;
            const ctx = context._context;
            const invScale = 1 / (stage.scaleX() || 1);
            const p = getPreset();

            if (isAltHeld || p.kind === 'picker') {
              const col = hoverColorSample || state.fgColor;
              const lr = 16 * invScale;
              ctx.save();
              ctx.beginPath();
              ctx.arc(hoverPos.x, hoverPos.y, lr, 0, Math.PI * 2);
              ctx.strokeStyle = 'rgba(0,0,0,0.85)';
              ctx.lineWidth = 4 * invScale;
              ctx.stroke();
              ctx.strokeStyle = col;
              ctx.lineWidth = 2.6 * invScale;
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(hoverPos.x, hoverPos.y, lr - 2 * invScale, 0, Math.PI * 2);
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1 * invScale;
              ctx.stroke();
              ctx.restore();
              return;
            }

            if (p.kind === 'fill') return;

            const r = (p.size || 10) * 0.5;
            ctx.save();
            ctx.beginPath();
            ctx.arc(hoverPos.x, hoverPos.y, r, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
            ctx.lineWidth = 2.2 * invScale;
            ctx.stroke();
            ctx.strokeStyle = p.kind === 'eraser' ? '#ff8a80' : '#00e5ff';
            ctx.lineWidth = 1.1 * invScale;
            ctx.stroke();
            ctx.restore();
          }
        });
        cursorLayer.add(cursorShape);
      }

      const guides = getGuidesLayer?.();
      const action = getActionLayer?.();
      if (guides && guides.getStage() === stage) guides.moveToTop();
      if (action && action.getStage() === stage) action.moveToTop();

      return true;
    }

    function redrawCursorLayer() {
      if (cursorLayer && cursorLayer.getStage()) cursorLayer.batchDraw();
    }

    // =======================================================================
    // 6. PAINTING ENGINE: STABILIZER, TAPER, PRESSURE, ALPHA ERASER, SMUDGE, FILL
    // =======================================================================
    let isStrokeActive = false;
    let activePointerId = null;
    let lastDrawnPt = null;
    let smoothPt = null;
    let strokeSpeedDist = 0;
    let dirtyBounds = null;
    let smudgeCarryCanvas = null;
    let liveBeforeCanvas = null;
    let isErasingByBarrel = false;

    function expandDirtyBounds(x, y, radius) {
      const pad = Math.ceil(radius + 4);
      const minX = Math.floor(x - pad);
      const minY = Math.floor(y - pad);
      const maxX = Math.ceil(x + pad);
      const maxY = Math.ceil(y + pad);
      if (!dirtyBounds) {
        dirtyBounds = { minX, minY, maxX, maxY };
      } else {
        if (minX < dirtyBounds.minX) dirtyBounds.minX = minX;
        if (minY < dirtyBounds.minY) dirtyBounds.minY = minY;
        if (maxX > dirtyBounds.maxX) dirtyBounds.maxX = maxX;
        if (maxY > dirtyBounds.maxY) dirtyBounds.maxY = maxY;
      }
    }

    function getStrokeColor(preset) {
      if (preset.kind === 'eraser' || isErasingByBarrel) {
        return (preset.eraseMode === 'bg') ? state.bgColor : '#ffffff';
      }
      return state.fgColor;
    }

    function stampBrushDab(ctx, x, y, preset, pressure) {
      const pVal = Math.pow(Math.max(0.02, Math.min(1, pressure)), 0.85);
      let size = preset.size;
      if (preset.pressureSize) {
        size = Math.max(1, size * (0.1 + 0.9 * pVal));
      }
      if (preset.tip === 'taper') {
        const ramp = Math.min(1, strokeSpeedDist / Math.max(8, size * 1.5));
        size = Math.max(1, size * (0.25 + 0.75 * ramp));
      }

      const alpha = preset.pressureOpacity ? Math.max(0.05, 0.12 + 0.88 * pVal) : 1.0;
      const r = size * 0.5;
      const color = getStrokeColor(preset);

      expandDirtyBounds(x, y, r);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);

      const hardness = preset.hardness ?? 0.9;
      if (hardness >= 0.95 || r <= 1.5) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        const innerR = Math.max(0, r * hardness);
        const grad = ctx.createRadialGradient(0, 0, innerR, 0, 0, r);
        const { r: cr, g: cg, b: cb } = hexToRgb(color);
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},1)`);
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.restore();
    }

    function applyLiveAlphaErase(baseCanvas, preset) {
      if (!liveBeforeCanvas || !dirtyBounds || !activeStrokeCanvas) return;
      const minX = Math.max(0, dirtyBounds.minX);
      const minY = Math.max(0, dirtyBounds.minY);
      const maxX = Math.min(baseCanvas.width, dirtyBounds.maxX);
      const maxY = Math.min(baseCanvas.height, dirtyBounds.maxY);
      const dw = maxX - minX, dh = maxY - minY;
      if (dw <= 0 || dh <= 0) return;

      const bctx = baseCanvas.getContext('2d');
      bctx.save();
      bctx.clearRect(minX, minY, dw, dh);
      bctx.globalCompositeOperation = 'source-over';
      bctx.globalAlpha = 1;
      bctx.drawImage(liveBeforeCanvas, minX, minY, dw, dh, minX, minY, dw, dh);

      bctx.globalCompositeOperation = 'destination-out';
      bctx.globalAlpha = preset.opacity ?? 1;
      bctx.drawImage(activeStrokeCanvas, minX, minY, dw, dh, minX, minY, dw, dh);
      bctx.restore();
      getArtworkLayer()?.batchDraw();
    }

    function stampSmudgeDab(baseCtx, baseCanvas, x, y, preset, pressure) {
      const pVal = Math.pow(Math.max(0.05, Math.min(1, pressure)), 0.85);
      const size = Math.min(96, Math.max(4, Math.round(preset.pressureSize ? preset.size * (0.25 + 0.75 * pVal) : preset.size)));
      const r = Math.floor(size * 0.5);
      const d = r * 2;
      if (d < 2) return;

      const sx = Math.round(x - r);
      const sy = Math.round(y - r);
      expandDirtyBounds(x, y, r);

      if (!smudgeCarryCanvas || smudgeCarryCanvas.width !== d) {
        smudgeCarryCanvas = document.createElement('canvas');
        smudgeCarryCanvas.width = d;
        smudgeCarryCanvas.height = d;
        smudgeCarryCanvas.getContext('2d').drawImage(baseCanvas, sx, sy, d, d, 0, 0, d, d);
        return;
      }

      const dabMask = document.createElement('canvas');
      dabMask.width = d;
      dabMask.height = d;
      const mctx = dabMask.getContext('2d');
      mctx.drawImage(smudgeCarryCanvas, 0, 0);
      mctx.globalCompositeOperation = 'destination-in';
      const grad = mctx.createRadialGradient(r, r, r * (preset.hardness * 0.6), r, r, r);
      grad.addColorStop(0, `rgba(255,255,255,${preset.opacity})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      mctx.fillStyle = grad;
      mctx.fillRect(0, 0, d, d);

      baseCtx.save();
      baseCtx.drawImage(dabMask, sx, sy);
      baseCtx.restore();

      const cctx = smudgeCarryCanvas.getContext('2d');
      cctx.save();
      cctx.globalAlpha = 1 - Math.min(0.92, preset.opacity * 0.88);
      cctx.drawImage(baseCanvas, sx, sy, d, d, 0, 0, d, d);
      cctx.restore();
    }

    function sampleCanvasPixelHex(pt) {
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return null;
      const x = Math.max(0, Math.min(baseCanvas.width - 1, Math.round(pt.x)));
      const y = Math.max(0, Math.min(baseCanvas.height - 1, Math.round(pt.y)));
      try {
        const d = baseCanvas.getContext('2d').getImageData(x, y, 1, 1).data;
        if (d[3] < 5) return null;
        return rgbToHex(d[0], d[1], d[2]);
      } catch (e) {
        return null;
      }
    }

    function runFloodFill(pt, preset) {
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;

      const w = baseCanvas.width, h = baseCanvas.height;
      const sx = Math.max(0, Math.min(w - 1, Math.round(pt.x)));
      const sy = Math.max(0, Math.min(h - 1, Math.round(pt.y)));

      const ctx = baseCanvas.getContext('2d');
      const img = ctx.getImageData(0, 0, w, h);
      const data = img.data;
      const idx0 = (sy * w + sx) * 4;
      const tr = data[idx0], tg = data[idx0 + 1], tb = data[idx0 + 2], ta = data[idx0 + 3];
      const tol = preset.tolerance ?? 26;
      const tolSq = tol * tol * 3;

      const match = (i) => {
        const dr = data[i] - tr, dg = data[i + 1] - tg, db = data[i + 2] - tb, da = data[i + 3] - ta;
        return (dr * dr + dg * dg + db * db + da * da) <= tolSq;
      };

      const mask = new Uint8Array(w * h);
      let minX = sx, maxX = sx, minY = sy, maxY = sy;

      if (preset.contiguous !== false) {
        const stack = [sx, sy];
        while (stack.length > 0) {
          const y = stack.pop();
          const x = stack.pop();
          let lx = x;
          while (lx >= 0 && !mask[y * w + lx] && match((y * w + lx) * 4)) lx--;
          lx++;
          let rx = x;
          while (rx < w && !mask[y * w + rx] && match((y * w + rx) * 4)) rx++;
          rx--;

          if (lx < minX) minX = lx;
          if (rx > maxX) maxX = rx;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;

          let spanUp = false, spanDown = false;
          for (let cx = lx; cx <= rx; cx++) {
            mask[y * w + cx] = 1;
            if (y > 0) {
              const up = !mask[(y - 1) * w + cx] && match(((y - 1) * w + cx) * 4);
              if (!spanUp && up) { stack.push(cx, y - 1); spanUp = true; }
              else if (spanUp && !up) spanUp = false;
            }
            if (y < h - 1) {
              const dn = !mask[(y + 1) * w + cx] && match(((y + 1) * w + cx) * 4);
              if (!spanDown && dn) { stack.push(cx, y + 1); spanDown = true; }
              else if (spanDown && !dn) spanDown = false;
            }
          }
        }
      } else {
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const p = y * w + x;
            if (match(p * 4)) {
              mask[p] = 1;
              if (x < minX) minX = x; if (x > maxX) maxX = x;
              if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
          }
        }
      }

      const grow = Math.max(0, Math.min(3, preset.grow || 0));
      let finalMask = mask;
      for (let g = 0; g < grow; g++) {
        const next = new Uint8Array(finalMask);
        for (let y = Math.max(1, minY - 1); y <= Math.min(h - 2, maxY + 1); y++) {
          for (let x = Math.max(1, minX - 1); x <= Math.min(w - 2, maxX + 1); x++) {
            const p = y * w + x;
            if (!finalMask[p] && (finalMask[p - 1] || finalMask[p + 1] || finalMask[p - w] || finalMask[p + w])) {
              next[p] = 1;
            }
          }
        }
        finalMask = next;
      }

      minX = Math.max(0, minX - grow);
      minY = Math.max(0, minY - grow);
      maxX = Math.min(w - 1, maxX + grow);
      maxY = Math.min(h - 1, maxY + grow);
      const dw = maxX - minX + 1, dh = maxY - minY + 1;
      if (dw <= 0 || dh <= 0) return;

      const before = captureRect(baseCanvas, minX, minY, dw, dh);

      const { r: fr, g: fg, b: fb } = hexToRgb(state.fgColor);
      const fillAlpha = Math.round((preset.opacity ?? 1) * 255);
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          if (finalMask[y * w + x]) {
            const i = (y * w + x) * 4;
            if (fillAlpha >= 254) {
              data[i] = fr; data[i + 1] = fg; data[i + 2] = fb; data[i + 3] = 255;
            } else {
              const a = fillAlpha / 255;
              data[i] = Math.round(data[i] * (1 - a) + fr * a);
              data[i + 1] = Math.round(data[i + 1] * (1 - a) + fg * a);
              data[i + 2] = Math.round(data[i + 2] * (1 - a) + fb * a);
              data[i + 3] = Math.max(data[i + 3], fillAlpha);
            }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
      const after = captureRect(baseCanvas, minX, minY, dw, dh);
      pushDirtyUndo(minX, minY, dw, dh, before, after);
      getArtworkLayer()?.batchDraw();
    }

    function beginStroke(pos, pressure, pointerId, isBarrelEraser) {
      const preset = getPreset();

      if (isAltHeld || preset.kind === 'picker') {
        const picked = sampleCanvasPixelHex(pos);
        if (picked) setForegroundColor(picked);
        return;
      }

      if (preset.kind === 'fill') {
        runFloodFill(pos, preset);
        return;
      }

      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;
      ensureBrushLayers();

      isStrokeActive = true;
      activePointerId = pointerId;
      isErasingByBarrel = isBarrelEraser;
      dirtyBounds = null;
      strokeSpeedDist = 0;

      const startFromLast = isShiftHeld && lastDrawnPt && preset.kind !== 'smudge';
      smoothPt = startFromLast ? { ...lastDrawnPt } : { ...pos };

      const alphaErase = isActiveAlphaErase(preset);

      if (preset.kind === 'smudge') {
        smudgeCarryCanvas = null;
        liveBeforeCanvas = captureRect(baseCanvas, 0, 0, baseCanvas.width, baseCanvas.height);
        stampSmudgeDab(baseCanvas.getContext('2d'), baseCanvas, pos.x, pos.y, preset, pressure);
        getArtworkLayer()?.batchDraw();
      } else {
        if (!activeStrokeCanvas || activeStrokeCanvas.width !== baseCanvas.width || activeStrokeCanvas.height !== baseCanvas.height) {
          activeStrokeCanvas = document.createElement('canvas');
          activeStrokeCanvas.width = baseCanvas.width;
          activeStrokeCanvas.height = baseCanvas.height;
        } else {
          activeStrokeCanvas.getContext('2d').clearRect(0, 0, activeStrokeCanvas.width, activeStrokeCanvas.height);
        }

        if (alphaErase) {
          liveBeforeCanvas = captureRect(baseCanvas, 0, 0, baseCanvas.width, baseCanvas.height);
        } else {
          liveBeforeCanvas = null;
        }

        const sctx = activeStrokeCanvas.getContext('2d');
        if (startFromLast) {
          const dx = pos.x - lastDrawnPt.x, dy = pos.y - lastDrawnPt.y;
          const dist = Math.hypot(dx, dy);
          const step = Math.max(1.5, preset.size * 0.16);
          const steps = Math.max(1, Math.ceil(dist / step));
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            strokeSpeedDist += step;
            stampBrushDab(sctx, lastDrawnPt.x + dx * t, lastDrawnPt.y + dy * t, preset, pressure);
          }
          smoothPt = { ...pos };
        } else {
          stampBrushDab(sctx, pos.x, pos.y, preset, pressure);
        }

        if (alphaErase) applyLiveAlphaErase(baseCanvas, preset);
        else brushLayer?.batchDraw();
      }
      lastDrawnPt = { ...pos };
    }

    function continueStroke(pos, pressure) {
      if (!isStrokeActive) return;
      const preset = getPreset();
      const stab = preset.stabilizer || 0;
      const alpha = stab > 0 ? 1 / (1 + stab * 0.65) : 1;

      const nextX = smoothPt.x + (pos.x - smoothPt.x) * alpha;
      const nextY = smoothPt.y + (pos.y - smoothPt.y) * alpha;

      const dx = nextX - smoothPt.x;
      const dy = nextY - smoothPt.y;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(1.4, preset.size * 0.16);
      if (dist < step * 0.45) return;

      const steps = Math.max(1, Math.floor(dist / step));
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;

      if (preset.kind === 'smudge') {
        const bctx = baseCanvas.getContext('2d');
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          stampSmudgeDab(bctx, baseCanvas, smoothPt.x + dx * t, smoothPt.y + dy * t, preset, pressure);
        }
        getArtworkLayer()?.batchDraw();
      } else {
        const sctx = activeStrokeCanvas.getContext('2d');
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          strokeSpeedDist += step;
          stampBrushDab(sctx, smoothPt.x + dx * t, smoothPt.y + dy * t, preset, pressure);
        }
        if (isActiveAlphaErase(preset)) applyLiveAlphaErase(baseCanvas, preset);
        else brushLayer?.batchDraw();
      }

      smoothPt = { x: nextX, y: nextY };
      lastDrawnPt = { x: nextX, y: nextY };
    }

    function endStroke() {
      if (!isStrokeActive) return;
      isStrokeActive = false;
      activePointerId = null;

      const preset = getPreset();
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);

      if (baseCanvas && dirtyBounds) {
        const minX = Math.max(0, dirtyBounds.minX);
        const minY = Math.max(0, dirtyBounds.minY);
        const maxX = Math.min(baseCanvas.width, dirtyBounds.maxX);
        const maxY = Math.min(baseCanvas.height, dirtyBounds.maxY);
        const dw = maxX - minX, dh = maxY - minY;

        if (dw > 0 && dh > 0) {
          if (preset.kind === 'smudge' || isActiveAlphaErase(preset)) {
            if (liveBeforeCanvas) {
              const before = captureRect(liveBeforeCanvas, minX, minY, dw, dh);
              const after = captureRect(baseCanvas, minX, minY, dw, dh);
              pushDirtyUndo(minX, minY, dw, dh, before, after);
            }
          } else if (activeStrokeCanvas) {
            const before = captureRect(baseCanvas, minX, minY, dw, dh);
            const bctx = baseCanvas.getContext('2d');
            bctx.save();
            bctx.globalAlpha = preset.opacity ?? 1;
            bctx.globalCompositeOperation = (preset.kind === 'eraser' || isErasingByBarrel) ? 'source-over' : (preset.blend || 'source-over');
            bctx.drawImage(activeStrokeCanvas, minX, minY, dw, dh, minX, minY, dw, dh);
            bctx.restore();
            const after = captureRect(baseCanvas, minX, minY, dw, dh);
            pushDirtyUndo(minX, minY, dw, dh, before, after);
            getArtworkLayer()?.batchDraw();
          }
        }
      }

      smudgeCarryCanvas = null;
      liveBeforeCanvas = null;
      dirtyBounds = null;
      isErasingByBarrel = false;
      if (activeStrokeCanvas) {
        activeStrokeCanvas.getContext('2d').clearRect(0, 0, activeStrokeCanvas.width, activeStrokeCanvas.height);
      }
      brushLayer?.batchDraw();
    }

    // =======================================================================
    // 7. INPUT CAPTURE: STYLUS DRAWING + 1-FINGER PAN + 2-FINGER PINCH-ZOOM
    // =======================================================================
    const activeTouches = new Map();
    let prevPinchDist = null;
    let prevPinchCenter = null;
    let lastPenTime = 0;
    let isSpacePanDragging = false;
    let lastSpaceClient = null;
    let hookedContent = null;
    let stylusRejectNoticeTime = 0;

    function applyStagePan(dx, dy) {
      const stage = getStage();
      if (!stage) return;
      stage.position({ x: stage.x() + dx, y: stage.y() + dy });
      stage.batchDraw();
    }

    function applyStagePinch(prevC, newC, prevD, newD, contentRect) {
      const stage = getStage();
      if (!stage || prevD < 5 || newD < 5) return;

      const oldScale = stage.scaleX() || 1;
      const factor = newD / prevD;
      const newScale = Math.max(0.08, Math.min(20, oldScale * factor));

      const ptrX = prevC.x - contentRect.left;
      const ptrY = prevC.y - contentRect.top;
      const worldX = (ptrX - stage.x()) / oldScale;
      const worldY = (ptrY - stage.y()) / oldScale;

      stage.scale({ x: newScale, y: newScale });
      stage.position({
        x: (newC.x - contentRect.left) - worldX * newScale,
        y: (newC.y - contentRect.top) - worldY * newScale
      });
      stage.batchDraw();
    }

    function hookBrushworksContent(stage) {
      const container = stage.container();
      if (container && !container.classList.contains('nai-bw-stage-wrap')) {
        container.classList.add('nai-bw-stage-wrap');
      }
      const content = stage.getContent?.() || container?.querySelector('.konvajs-content');
      if (!content || hookedContent === content) return;
      hookedContent = content;

      content.style.touchAction = 'none';

      const legacyBlocker = (e) => {
        if (!isBrushworksActive()) return;
        if (e.target !== content && !(e.target instanceof HTMLCanvasElement)) return;
        if (e.button === 1 || (e.buttons & 4)) return;
        e.stopImmediatePropagation();
        if (e.cancelable && (e.type.startsWith('touch') || e.type === 'mousedown' || e.type === 'click')) {
          e.preventDefault();
        }
      };

      ['mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'click', 'dblclick'].forEach((t) => {
        content.addEventListener(t, legacyBlocker, { capture: true });
      });

      content.addEventListener('pointerdown', (e) => {
        if (!isBrushworksActive()) return;
        if (e.target !== content && !(e.target instanceof HTMLCanvasElement)) return;
        if (e.button === 1 || (e.buttons & 4)) return;

        e.preventDefault();
        e.stopImmediatePropagation();

        if (e.pointerType === 'touch') {
          if (Date.now() - lastPenTime < 350) return;
          activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (activeTouches.size >= 2) {
            const pts = Array.from(activeTouches.values());
            prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            prevPinchCenter = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          } else {
            prevPinchDist = null;
            prevPinchCenter = null;
          }
          return;
        }

        if (isSpaceHeld && e.button === 0) {
          isSpacePanDragging = true;
          lastSpaceClient = { x: e.clientX, y: e.clientY };
          return;
        }

        if (e.pointerType === 'pen') lastPenTime = Date.now();
        if (state.stylusOnly && e.pointerType !== 'pen') {
          if (Date.now() - stylusRejectNoticeTime > 2500) {
            stylusRejectNoticeTime = Date.now();
            showToast('Pen-only mode: mouse clicks don\'t draw.', 'Allow mouse', () => {
              state.stylusOnly = false;
              saveState();
              refreshDockUI();
            }, e.clientX, e.clientY);
          }
          return;
        }

        if (e.button !== 0 && e.button !== 5) return;
        const pos = getCanvasPointerPos(e);
        if (!pos) return;
        hoverPos = pos;
        const isBarrelErase = (e.button === 5 || (e.buttons & 32) !== 0);
        beginStroke(pos, e.pressure || 0.5, e.pointerId, isBarrelErase);
      }, { capture: true });

      content.addEventListener('pointermove', (e) => {
        if (!isBrushworksActive()) return;
        if (e.target !== content && !(e.target instanceof HTMLCanvasElement)) return;
        if (e.buttons & 4) return;

        e.stopImmediatePropagation();

        if (e.pointerType === 'touch') {
          if (!activeTouches.has(e.pointerId)) return;
          activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
          return;
        }

        if (e.pointerType === 'pen') lastPenTime = Date.now();

        const pos = getCanvasPointerPos(e);
        if (pos) {
          hoverPos = pos;
          if (isAltHeld || getPreset().kind === 'picker') {
            hoverColorSample = sampleCanvasPixelHex(pos);
          }
          redrawCursorLayer();
        }
      }, { capture: true });

      content.addEventListener('pointerleave', () => {
        if (!isStrokeActive) {
          hoverPos = null;
          redrawCursorLayer();
        }
      });
    }

    window.addEventListener('pointermove', (e) => {
      if (!isBrushworksActive()) return;

      if (e.pointerType === 'touch' && activeTouches.has(e.pointerId)) {
        const prev = activeTouches.get(e.pointerId);
        const cur = { x: e.clientX, y: e.clientY };
        activeTouches.set(e.pointerId, cur);

        if (activeTouches.size === 1) {
          applyStagePan(cur.x - prev.x, cur.y - prev.y);
        } else if (activeTouches.size >= 2) {
          const pts = Array.from(activeTouches.values());
          const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const newCenter = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          const contentRect = hookedContent?.getBoundingClientRect();
          if (prevPinchDist && prevPinchCenter && contentRect) {
            applyStagePinch(prevPinchCenter, newCenter, prevPinchDist, newDist, contentRect);
          }
          prevPinchDist = newDist;
          prevPinchCenter = newCenter;
        }
        return;
      }

      if (isSpacePanDragging && lastSpaceClient) {
        applyStagePan(e.clientX - lastSpaceClient.x, e.clientY - lastSpaceClient.y);
        lastSpaceClient = { x: e.clientX, y: e.clientY };
        return;
      }

      if (isStrokeActive && e.pointerId === activePointerId) {
        if (e.pointerType === 'pen') lastPenTime = Date.now();
        const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
        const list = events && events.length ? events : [e];
        for (const ev of list) {
          const pos = getCanvasPointerPos(ev);
          if (pos) {
            hoverPos = pos;
            continueStroke(pos, ev.pressure || e.pressure || 0.5);
          }
        }
        redrawCursorLayer();
      }
    }, { capture: true });

    const finishPointer = (e) => {
      if (e.pointerType === 'touch' && activeTouches.has(e.pointerId)) {
        activeTouches.delete(e.pointerId);
        if (activeTouches.size < 2) {
          prevPinchDist = null;
          prevPinchCenter = null;
        }
      }
      if (isSpacePanDragging) {
        isSpacePanDragging = false;
        lastSpaceClient = null;
      }
      if (isStrokeActive && e.pointerId === activePointerId) {
        endStroke();
      }
    };
    window.addEventListener('pointerup', finishPointer, { capture: true });
    window.addEventListener('pointercancel', finishPointer, { capture: true });

    // =======================================================================
    // 8. CAPTURE-PHASE HOTKEY OVERRIDE
    // =======================================================================
    function selectPreset(id) {
      if (!state.presets[id]) return;
      state.activePresetId = id;
      if (state.presets[id].kind === 'brush') state.lastBrushId = id;
      saveState();
      refreshDockUI();
      redrawCursorLayer();
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Alt') isAltHeld = true;
      if (e.key === 'Shift') isShiftHeld = true;
      if (e.code === 'Space') isSpaceHeld = true;

      if (!isBrushworksActive()) return;

      const activeEl = document.activeElement;
      const isTyping = !!(activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName));
      if (isTyping) return;

      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      if (e.altKey && e.shiftKey && k === 'p') return;

      if (mod && k === 'z') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.shiftKey) performRedo();
        else performUndo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        e.stopImmediatePropagation();
        performRedo();
        return;
      }

      if (mod) return;

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }

      let handled = true;
      if (k === 'b') selectPreset(state.lastBrushId || 'taper');
      else if (k === 'e') selectPreset('eraser');
      else if (k === 'g') selectPreset('fill');
      else if (k === 'i') selectPreset('picker');
      else if (k === 'x') swapFgBg();
      else if (k === 'd') resetColors();
      else if (e.key === '[') stepSize(-1);
      else if (e.key === ']') stepSize(1);
      else if (e.key >= '1' && e.key <= '7') {
        const idx = parseInt(e.key, 10) - 1;
        if (PRESET_ORDER[idx]) selectPreset(PRESET_ORDER[idx]);
      } else {
        handled = false;
      }

      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      } else if (e.key === 'Alt') {
        redrawCursorLayer();
      }
    }, { capture: true });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Alt') {
        isAltHeld = false;
        redrawCursorLayer();
        // Holding Alt is the quick eyedropper; don't let releasing it focus the browser menu.
        if (isBrushworksActive()) e.preventDefault();
      }
      if (e.key === 'Shift') isShiftHeld = false;
      if (e.code === 'Space') { isSpaceHeld = false; isSpacePanDragging = false; }
    }, { capture: true });

    // =======================================================================
    // 9. PAINT DOCK UI — FULL & MINI MODES, INLINE COLOR PICKER, TOASTS
    // =======================================================================
    const TOOL_META = {
      taper:  { short: 'Taper',  key: '1', keys: '1' },
      ink:    { short: 'Ink',    key: '2', keys: '2' },
      soft:   { short: 'Soft',   key: '3', keys: '3' },
      smudge: { short: 'Smudge', key: '4', keys: '4' },
      eraser: { short: 'Eraser', key: 'E', keys: '5 or E' },
      fill:   { short: 'Fill',   key: 'G', keys: '6 or G' },
      picker: { short: 'Picker', key: 'I', keys: '7 or I · hold Alt for a quick pick' }
    };
    const SIZE_QUICK = [3, 8, 16, 32, 64];
    const SHORTCUTS = [
      ['B', 'Last used brush'],
      ['1–7', 'Select tool'],
      ['E · G · I', 'Eraser · Fill · Eyedropper'],
      ['[  ]', 'Brush size down / up'],
      ['X', 'Swap colors'],
      ['D', 'Reset to black / white'],
      ['Alt', 'Hold for quick eyedropper'],
      ['Shift', 'Hold + tap: straight line'],
      ['Space', 'Hold + drag: pan'],
      ['Ctrl+Z', 'Undo (Ctrl+Y redo)'],
      ['Touch', '1 finger pan · 2 finger zoom'],
      ['Pen eraser', 'Erases while used']
    ];

    const dockCss = document.createElement('style');
    dockCss.id = 'nai-brushworks-dock-css';
    dockCss.textContent = `
#nai-brushworks-dock{position:fixed;left:16px;top:70px;z-index:99998;display:none;flex-direction:column;gap:8px;width:228px;max-width:calc(100vw - 12px);max-height:calc(100vh - 16px);padding:8px;overflow-y:auto;overflow-x:hidden;background:rgba(17,19,30,.97);border:1px solid #363b58;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.55);color:#e3e5ee;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:12px;line-height:1.3;box-sizing:border-box;user-select:none;-webkit-user-select:none;scrollbar-width:thin;scrollbar-color:#3d4260 transparent}
#nai-brushworks-dock *,#nai-bw-toast *{box-sizing:border-box}
#nai-brushworks-dock.bw-mini{width:auto;padding:5px;gap:5px}
#nai-brushworks-dock .bw-hdr{display:flex;align-items:center;gap:4px;min-height:26px;cursor:grab;touch-action:none}
#nai-brushworks-dock .bw-hdr:active{cursor:grabbing}
#nai-brushworks-dock.bw-mini .bw-hdr{justify-content:center;min-height:14px}
#nai-brushworks-dock .bw-grip{color:#5f6690;font-size:13px;line-height:1;padding:0 2px}
#nai-brushworks-dock .bw-title{flex:1;min-width:0;font-weight:700;color:#00e5ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nai-brushworks-dock .bw-title.native{color:#ffb74d}
.bw-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-height:28px;min-width:28px;padding:0 8px;margin:0;font-family:inherit;font-size:11px;font-weight:600;line-height:1;color:#dfe2ee;background:#232739;border:1px solid #393e5a;border-radius:6px;cursor:pointer;white-space:nowrap;touch-action:manipulation;transition:background-color .12s,border-color .12s,color .12s}
.bw-btn:hover{background:#2d3249;border-color:#535a82}
.bw-btn:active{background:#1c1f2e}
.bw-btn:focus-visible{outline:2px solid #00e5ff;outline-offset:1px}
.bw-btn.on{background:#0f4a48;border-color:#00e5ff;color:#fff}
.bw-btn.primary{background:#00838f;border-color:#26c6da;color:#fff}
.bw-btn.primary:hover{background:#0097a7}
.bw-btn:disabled{opacity:.38;cursor:default;pointer-events:none}
.bw-btn.icon{padding:0;width:28px}
.bw-btn.ghost{background:transparent;border-color:transparent;color:#9aa1c4}
.bw-btn.ghost:hover{background:#252a3d;color:#fff}
.bw-btn.ghost.on{background:#252a3d;color:#00e5ff}
#nai-brushworks-dock .bw-tools{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
#nai-brushworks-dock .bw-tool{position:relative;flex-direction:column;gap:3px;height:44px;min-width:0;padding:5px 2px 3px}
#nai-brushworks-dock .bw-tool .ico{font-size:17px;line-height:1}
#nai-brushworks-dock .bw-tool .lbl{font-size:9.5px;font-weight:600;color:#aab0cc}
#nai-brushworks-dock .bw-tool.on .lbl{color:#fff}
#nai-brushworks-dock .bw-tool .key{position:absolute;top:2px;right:3px;font-size:8px;font-weight:700;color:#6c7398}
#nai-brushworks-dock .bw-tool.on .key{color:#80deea}
#nai-brushworks-dock.bw-mini .bw-tool{width:36px;height:34px;padding:0}
#nai-brushworks-dock.bw-mini .bw-tool .ico{font-size:16px}
#nai-brushworks-dock .bw-sec{display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid #262a40}
#nai-brushworks-dock .bw-row{display:flex;align-items:center;gap:4px}
#nai-brushworks-dock .bw-grow{flex:1;min-width:0}
#nai-brushworks-dock .bw-cap{font-size:9.5px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#7f86ab}
#nai-brushworks-dock .bw-cap.tool{font-size:11px;letter-spacing:0;text-transform:none;color:#e3e5ee}
#nai-brushworks-dock .bw-hint{font-size:10.5px;color:#9aa1c4;line-height:1.4}
#nai-brushworks-dock .bw-kbd{display:inline-block;min-width:16px;padding:1px 4px;font:600 9.5px/1.3 ui-monospace,Menlo,Consolas,monospace;color:#cfd3e6;background:#232739;border:1px solid #393e5a;border-bottom-width:2px;border-radius:4px;text-align:center;white-space:nowrap}
#nai-brushworks-dock .bw-field{display:flex;flex-direction:column;gap:3px}
#nai-brushworks-dock .bw-field-hdr{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:20px;font-size:11px;font-weight:600;color:#c8ccdf}
#nai-brushworks-dock .bw-val{color:#00e5ff;font-variant-numeric:tabular-nums}
#nai-brushworks-dock .bw-slider{display:grid;grid-template-columns:62px 1fr 36px;align-items:center;gap:6px;font-size:11px;font-weight:600;color:#c8ccdf}
#nai-brushworks-dock .bw-slider .bw-val{text-align:right;font-size:10.5px}
#nai-brushworks-dock .bw-bw{position:relative;width:14px;height:14px}
#nai-brushworks-dock .bw-bw::before,#nai-brushworks-dock .bw-bw::after{content:"";position:absolute;width:9px;height:9px;border-radius:2px}
#nai-brushworks-dock .bw-bw::before{right:0;bottom:0;background:#fff;border:1px solid #8e95b5}
#nai-brushworks-dock .bw-bw::after{left:0;top:0;background:#000;border:1px solid #fff}
#nai-brushworks-dock .bw-mini-col .bw-btn{font-size:14px}
#nai-brushworks-dock input[type=range]{width:100%;height:22px;margin:0;accent-color:#00e5ff;cursor:pointer;touch-action:pan-y}
#nai-brushworks-dock .bw-num{width:46px;height:22px;padding:0 4px;font:600 11px ui-monospace,Menlo,Consolas,monospace;color:#fff;background:#1b1e2c;border:1px solid #393e5a;border-radius:5px;text-align:right;user-select:text;-webkit-user-select:text}
#nai-brushworks-dock .bw-hex{flex:1;min-width:0;height:28px;padding:0 6px;font:600 11px ui-monospace,Menlo,Consolas,monospace;color:#fff;background:#1b1e2c;border:1px solid #393e5a;border-radius:6px;user-select:text;-webkit-user-select:text}
#nai-brushworks-dock .bw-num:focus,#nai-brushworks-dock .bw-hex:focus,#nai-brushworks-dock select:focus{outline:none;border-color:#00e5ff}
#nai-brushworks-dock select{flex:1;min-width:0;height:26px;padding:0 4px;font-family:inherit;font-size:11px;color:#fff;background:#1b1e2c;border:1px solid #393e5a;border-radius:5px;cursor:pointer}
#nai-brushworks-dock .bw-chips{display:flex;gap:3px}
#nai-brushworks-dock .bw-chips .bw-btn{flex:1;min-height:22px;min-width:0;padding:0;font-size:10px}
#nai-brushworks-dock .bw-seg{display:flex;gap:2px;padding:2px;background:#1b1e2c;border:1px solid #2f3450;border-radius:7px}
#nai-brushworks-dock .bw-seg .bw-btn{flex:1;min-width:0;min-height:26px;padding:0 4px;background:transparent;border-color:transparent;color:#9aa1c4}
#nai-brushworks-dock .bw-seg .bw-btn:hover{color:#fff}
#nai-brushworks-dock .bw-seg .bw-btn.on{background:#0f4a48;border-color:#00b8cc;color:#fff}
#nai-brushworks-dock .bw-preview{flex-shrink:0;width:44px;height:44px;border-radius:6px;border:1px solid #393e5a}
#nai-brushworks-dock .bw-swatches{position:relative;flex-shrink:0;width:42px;height:36px}
#nai-brushworks-dock .bw-sw{position:absolute;padding:0;border-radius:6px;cursor:pointer}
#nai-brushworks-dock .bw-sw.fg{left:0;top:0;width:28px;height:28px;border:2px solid #fff;box-shadow:0 0 0 1px #000;z-index:1}
#nai-brushworks-dock .bw-sw.bg{right:0;bottom:0;width:22px;height:22px;border:1px solid #8e95b5}
#nai-brushworks-dock.bw-mini .bw-swatches{width:36px;height:32px}
#nai-brushworks-dock.bw-mini .bw-sw.fg{width:24px;height:24px}
#nai-brushworks-dock.bw-mini .bw-sw.bg{width:18px;height:18px}
#nai-brushworks-dock .bw-palette{display:grid;grid-template-columns:repeat(8,1fr);gap:4px}
#nai-brushworks-dock .bw-dot{width:100%;aspect-ratio:1;padding:0;border:1px solid #393e5a;border-radius:4px;cursor:pointer}
#nai-brushworks-dock .bw-dot:hover{border-color:#fff}
#nai-brushworks-dock .bw-dot.on{outline:2px solid #00e5ff;outline-offset:1px}
#nai-brushworks-dock .bw-picker{display:flex;gap:6px}
#nai-brushworks-dock .bw-picker canvas{height:112px;border-radius:6px;border:1px solid #393e5a;touch-action:none}
#nai-brushworks-dock .bw-mini-col{display:flex;flex-direction:column;align-items:center;gap:4px}
#nai-brushworks-dock .bw-mini-col .bw-btn{width:36px}
#nai-brushworks-dock .bw-sep{align-self:stretch;height:1px;background:#262a40;margin:1px 0}
#nai-brushworks-dock .bw-mini-size{font:700 11px ui-monospace,Menlo,Consolas,monospace;color:#00e5ff;text-align:center}
#nai-brushworks-dock .bw-keys{display:grid;grid-template-columns:auto 1fr;gap:5px 8px;align-items:center;font-size:10.5px;color:#c8ccdf}
#nai-bw-toast{position:fixed;z-index:100001;display:none;align-items:center;gap:10px;max-width:min(360px,calc(100vw - 16px));padding:8px 8px 8px 12px;background:rgba(17,19,30,.97);border:1px solid #ffb74d;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.6);color:#ffe0b2;font:12px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
`;

    const dock = document.createElement('div');
    dock.id = 'nai-brushworks-dock';
    dock.setAttribute(PANEL_ATTR, 'brushworks');
    dock.setAttribute('role', 'toolbar');
    dock.setAttribute('aria-label', 'Brushworks paint tools');
    // Only keep keystrokes inside the dock while typing in a field; everything else
    // (Enter/Esc/arrows) must still reach the hotkey handlers.
    dock.addEventListener('keydown', (e) => {
      const t = e.target;
      if (!t || !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if (e.key === 'Escape' || (e.key === 'Enter' && t.tagName === 'INPUT')) t.blur();
      e.stopPropagation();
    });

    let helpOpen = false;
    let previewRedraw = null;

    // Saved position, or null = use default (top-right, clear of the Creative Studio bar)
    let dockPos = null;
    try { dockPos = JSON.parse(lsGet(DOCK_POS_KEY) || 'null'); } catch (e) { dockPos = null; }
    if (!dockPos || typeof dockPos.left !== 'number' || typeof dockPos.top !== 'number') dockPos = null;

    function applyDockPos() {
      const w = dock.offsetWidth || 228;
      const h = dock.offsetHeight || 200;
      const pos = dockPos || { left: window.innerWidth - w - 16, top: 70 };
      const left = Math.max(4, Math.min(Math.max(4, window.innerWidth - w - 4), pos.left));
      const top = Math.max(4, Math.min(Math.max(4, window.innerHeight - h - 4), pos.top));
      dock.style.left = left + 'px';
      dock.style.top = top + 'px';
    }

    function attachDockDrag(handle) {
      let dragging = false, offX = 0, offY = 0;
      handle.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        dragging = true;
        const r = dock.getBoundingClientRect();
        offX = e.clientX - r.left;
        offY = e.clientY - r.top;
        try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      });
      handle.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        dockPos = { left: e.clientX - offX, top: e.clientY - offY };
        applyDockPos();
      });
      const end = (e) => {
        if (!dragging) return;
        dragging = false;
        try { handle.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        const r = dock.getBoundingClientRect();
        dockPos = { left: Math.round(r.left), top: Math.round(r.top) };
        lsSet(DOCK_POS_KEY, JSON.stringify(dockPos));
      };
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    }

    // ---- Small DOM builders ----
    function el(tag, cls, text) {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined && text !== null) n.textContent = text;
      return n;
    }

    function kbd(text) { return el('span', 'bw-kbd', text); }

    function keepCanvasFocus(node) {
      // Clicking a dock control must not steal keyboard focus, otherwise
      // Space / Enter would re-trigger the button and hotkeys would stop working.
      node.addEventListener('mousedown', (e) => e.preventDefault());
    }

    function releaseFocusAfterDrag(input) {
      input.addEventListener('pointerup', () => setTimeout(() => input.blur(), 0));
    }

    function mkBtn(content, onClick, opts = {}) {
      const b = el('button', 'bw-btn' + (opts.cls ? ' ' + opts.cls : '') + (opts.on ? ' on' : ''));
      b.type = 'button';
      if (typeof content === 'string') b.textContent = content;
      else if (content) b.append(...[].concat(content));
      if (opts.title) {
        b.title = opts.title;
        b.setAttribute('aria-label', opts.title);
      }
      if (opts.on !== undefined) b.setAttribute('aria-pressed', String(!!opts.on));
      if (opts.disabled) b.disabled = true;
      keepCanvasFocus(b);
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); };
      return b;
    }

    function mkSlider(label, min, max, step, val, unit, onInput, title) {
      const wrap = el('label', 'bw-slider');
      if (title) wrap.title = title;
      const vSpan = el('span', 'bw-val', `${val}${unit}`);
      const inp = el('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.setAttribute('aria-label', label);
      inp.oninput = () => {
        const v = parseFloat(inp.value);
        vSpan.textContent = `${v}${unit}`;
        onInput(v);
      };
      releaseFocusAfterDrag(inp);
      wrap.append(el('span', null, label), inp, vSpan);
      return wrap;
    }

    function mkToggle(label, on, onChange, title) {
      return mkBtn((on ? '✓ ' : '') + label, () => { onChange(!on); refreshDockUI(); }, { on, title, cls: 'bw-grow' });
    }

    function mkSegmented(options, current, onPick) {
      const seg = el('div', 'bw-seg');
      options.forEach((o) => {
        seg.appendChild(mkBtn(o.label, () => { if (o.value !== current) onPick(o.value); }, {
          on: o.value === current, title: o.title
        }));
      });
      return seg;
    }

    // ---- Actions used by the dock ----
    function resetColors() {
      state.fgColor = '#000000';
      state.bgColor = '#ffffff';
      pickerHsv = rgbToHsv(0, 0, 0);
      saveState();
      refreshDockUI();
      redrawCursorLayer();
    }

    function togglePicker() {
      state.pickerOpen = !state.pickerOpen;
      saveState();
      refreshDockUI();
    }

    function setNativeBypass(on) {
      nativeBypassMode = !!on;
      if (nativeBypassMode && isStrokeActive) endStroke();
      syncBodyCursorClass();
      refreshDockUI();
      redrawCursorLayer();
    }

    function setDockMode(mode) {
      // Keep the dock glued to the right edge when it was docked there, so
      // shrinking/expanding doesn't make it jump away from the edge.
      const before = dock.getBoundingClientRect();
      const rightGap = window.innerWidth - before.right;
      const rightAnchored = dock.isConnected && before.width > 0 && rightGap < before.left;
      state.dockMode = mode;
      saveState();
      refreshDockUI();
      if (rightAnchored) {
        dockPos = { left: Math.round(window.innerWidth - rightGap - dock.offsetWidth), top: Math.round(before.top) };
        lsSet(DOCK_POS_KEY, JSON.stringify(dockPos));
        applyDockPos();
      }
    }

    // ---- Toast (used e.g. when mouse input is rejected in pen-only mode) ----
    const toast = document.createElement('div');
    toast.id = 'nai-bw-toast';
    toast.setAttribute(PANEL_ATTR, 'brushworks-toast');
    toast.setAttribute('role', 'status');
    toast.addEventListener('pointerdown', (e) => e.stopPropagation());
    let toastTimer = null;

    function hideToast() {
      clearTimeout(toastTimer);
      toast.style.display = 'none';
    }

    function showToast(text, actionLabel, action, clientX, clientY) {
      toast.innerHTML = '';
      toast.appendChild(el('span', null, text));
      if (actionLabel && typeof action === 'function') {
        toast.appendChild(mkBtn(actionLabel, () => { action(); hideToast(); }, { cls: 'primary' }));
      }
      toast.appendChild(mkBtn('✕', hideToast, { cls: 'icon ghost', title: 'Dismiss' }));
      if (!toast.isConnected) document.body.appendChild(toast);
      toast.style.display = 'flex';
      const w = toast.offsetWidth, h = toast.offsetHeight;
      const x = (typeof clientX === 'number' ? clientX : window.innerWidth / 2) - w / 2;
      const y = (typeof clientY === 'number' ? clientY + 18 : window.innerHeight - h - 40);
      toast.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, x))) + 'px';
      toast.style.top = Math.round(Math.max(8, Math.min(window.innerHeight - h - 8, y))) + 'px';
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, 4000);
    }

    // ---- Brush preview ----
    function drawDabPreview(cv, p) {
      const W = 44;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = W * dpr; }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let y = 0; y < W; y += 5.5) {
        for (let x = 0; x < W; x += 5.5) {
          ctx.fillStyle = (Math.round(x / 5.5) + Math.round(y / 5.5)) % 2 ? '#2a2e42' : '#1e2131';
          ctx.fillRect(x, y, 5.5, 5.5);
        }
      }
      const c = W / 2;
      const r = Math.max(0.6, Math.min(W / 2 - 3, (p.size || 10) / 2));
      if (p.kind === 'eraser' && p.eraseMode !== 'bg') {
        ctx.save();
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = '#ff8a80';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        return;
      }
      const color = p.kind === 'smudge' ? '#b0b6d4' : (p.kind === 'eraser' ? state.bgColor : state.fgColor);
      const { r: cr, g: cg, b: cb } = hexToRgb(color);
      const hard = p.hardness ?? 0.9;
      ctx.save();
      ctx.globalAlpha = p.opacity ?? 1;
      if (hard >= 0.95) {
        ctx.fillStyle = color;
      } else {
        const grad = ctx.createRadialGradient(c, c, r * hard, c, c, r);
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},1)`);
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
        ctx.fillStyle = grad;
      }
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // ---- Size control with a non-linear slider (fine control at small sizes) ----
    function sizeMaxFor(p) { return p.kind === 'smudge' ? 96 : 200; }
    function sizeToSlider(size, max) { return Math.round(Math.sqrt(Math.max(0, (size - 1) / (max - 1))) * 1000); }
    function sliderToSize(v, max) { const t = v / 1000; return Math.max(1, Math.round(1 + (max - 1) * t * t)); }

    function stepSize(dir) {
      const p = getPreset();
      if (p.size === undefined) return;
      const step = Math.max(1, Math.round(p.size * 0.15));
      p.size = Math.max(1, Math.min(sizeMaxFor(p), p.size + dir * step));
      saveState();
      refreshDockUI();
      redrawCursorLayer();
    }

    function buildSizeField(p, onChanged) {
      const max = sizeMaxFor(p);
      const wrap = el('div', 'bw-field bw-grow');
      const hdr = el('div', 'bw-field-hdr');
      const lab = el('span');
      lab.append('Size ', kbd('['), ' ', kbd(']'));
      const num = el('input', 'bw-num');
      num.type = 'number';
      num.min = '1';
      num.max = String(max);
      num.value = String(p.size);
      num.setAttribute('aria-label', 'Brush size in pixels');
      hdr.append(lab, num);

      const range = el('input');
      range.type = 'range';
      range.min = '0';
      range.max = '1000';
      range.step = '1';
      range.value = String(sizeToSlider(p.size, max));
      range.setAttribute('aria-label', 'Brush size');
      releaseFocusAfterDrag(range);

      const chips = el('div', 'bw-chips');
      const chipBtns = SIZE_QUICK.filter(s => s <= max).map((sz) => {
        const b = mkBtn(String(sz), () => apply(sz, true), { title: `${sz}px` });
        chips.appendChild(b);
        return [sz, b];
      });
      const syncChips = () => chipBtns.forEach(([sz, b]) => b.classList.toggle('on', p.size === sz));

      function apply(sz, moveSlider) {
        p.size = Math.max(1, Math.min(max, Math.round(sz)));
        num.value = String(p.size);
        if (moveSlider) range.value = String(sizeToSlider(p.size, max));
        syncChips();
        saveState();
        redrawCursorLayer();
        onChanged();
      }

      range.oninput = () => apply(sliderToSize(parseFloat(range.value), max), false);
      num.onchange = () => {
        const n = parseFloat(num.value);
        if (isNaN(n)) num.value = String(p.size);
        else apply(n, true);
      };

      syncChips();
      wrap.append(hdr, range, chips);
      return wrap;
    }

    // ---- Colour UI ----
    function buildSwatchStack(onFgClick) {
      const stack = el('div', 'bw-swatches');
      const bg = el('button', 'bw-sw bg');
      bg.type = 'button';
      bg.title = 'Background color — click to swap (X)';
      bg.style.backgroundColor = state.bgColor;
      keepCanvasFocus(bg);
      bg.onclick = (e) => { e.preventDefault(); swapFgBg(); };

      const fg = el('button', 'bw-sw fg');
      fg.id = 'nai-bw-fg-swatch';
      fg.type = 'button';
      fg.title = 'Foreground color — click to open the color picker';
      fg.style.backgroundColor = state.fgColor;
      keepCanvasFocus(fg);
      fg.onclick = (e) => { e.preventDefault(); onFgClick(); };

      stack.append(bg, fg);
      return stack;
    }

    function buildPalette(colors) {
      const grid = el('div', 'bw-palette');
      colors.forEach((c) => {
        const d = el('button', 'bw-dot' + (c === state.fgColor ? ' on' : ''));
        d.type = 'button';
        d.title = c;
        d.style.backgroundColor = c;
        keepCanvasFocus(d);
        d.onclick = (e) => { e.preventDefault(); setForegroundColor(c); };
        grid.appendChild(d);
      });
      return grid;
    }

    function buildInlineColorPicker() {
      const wrap = el('div', 'bw-picker');

      const svCanvas = document.createElement('canvas');
      svCanvas.width = 176;
      svCanvas.height = 112;
      svCanvas.style.flex = '1';
      svCanvas.style.minWidth = '0';
      svCanvas.style.cursor = 'crosshair';

      const hueCanvas = document.createElement('canvas');
      hueCanvas.width = 22;
      hueCanvas.height = 112;
      hueCanvas.style.width = '22px';
      hueCanvas.style.cursor = 'ns-resize';

      const drawHue = () => {
        const ctx = hueCanvas.getContext('2d');
        if (!ctx) return;
        const g = ctx.createLinearGradient(0, 0, 0, hueCanvas.height);
        for (let i = 0; i <= 6; i++) {
          const { r, g: gg, b } = hsvToRgb(i / 6, 1, 1);
          g.addColorStop(i / 6, `rgb(${Math.round(r)},${Math.round(gg)},${Math.round(b)})`);
        }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, hueCanvas.width, hueCanvas.height);
        const y = pickerHsv.h * hueCanvas.height;
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 3;
        ctx.strokeRect(1, Math.max(1, y - 3), hueCanvas.width - 2, 6);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(1, Math.max(1, y - 3), hueCanvas.width - 2, 6);
      };

      const drawSv = () => {
        const ctx = svCanvas.getContext('2d');
        if (!ctx) return;
        const w = svCanvas.width, h = svCanvas.height;
        const { r, g, b } = hsvToRgb(pickerHsv.h, 1, 1);
        ctx.fillStyle = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
        ctx.fillRect(0, 0, w, h);
        const wGrad = ctx.createLinearGradient(0, 0, w, 0);
        wGrad.addColorStop(0, '#ffffff');
        wGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = wGrad;
        ctx.fillRect(0, 0, w, h);
        const bGrad = ctx.createLinearGradient(0, 0, 0, h);
        bGrad.addColorStop(0, 'rgba(0,0,0,0)');
        bGrad.addColorStop(1, '#000000');
        ctx.fillStyle = bGrad;
        ctx.fillRect(0, 0, w, h);

        const cx = pickerHsv.s * w;
        const cy = (1 - pickerHsv.v) * h;
        ctx.beginPath();
        ctx.arc(cx, cy, 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      };

      const syncPreview = () => {
        const swatch = dock.querySelector('#nai-bw-fg-swatch');
        const hexIn = dock.querySelector('#nai-bw-hex-input');
        if (swatch) swatch.style.backgroundColor = state.fgColor;
        if (hexIn) hexIn.value = state.fgColor;
        if (previewRedraw) previewRedraw();
      };

      const updateSvFromEvent = (e) => {
        const rect = svCanvas.getBoundingClientRect();
        pickerHsv.s = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        pickerHsv.v = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
        const { r, g, b } = hsvToRgb(pickerHsv.h, pickerHsv.s, pickerHsv.v);
        drawSv();
        state.fgColor = rgbToHex(r, g, b);
        syncPreview();
      };

      const updateHueFromEvent = (e) => {
        const rect = hueCanvas.getBoundingClientRect();
        pickerHsv.h = Math.max(0, Math.min(0.999, (e.clientY - rect.top) / rect.height));
        const { r, g, b } = hsvToRgb(pickerHsv.h, pickerHsv.s, pickerHsv.v);
        drawHue();
        drawSv();
        state.fgColor = rgbToHex(r, g, b);
        syncPreview();
      };

      let dragMode = null;
      const endPickerDrag = () => {
        if (!dragMode) return;
        dragMode = null;
        setForegroundColor(state.fgColor, true);
      };

      svCanvas.addEventListener('pointerdown', (e) => {
        dragMode = 'sv';
        try { svCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        updateSvFromEvent(e);
      });
      svCanvas.addEventListener('pointermove', (e) => { if (dragMode === 'sv') updateSvFromEvent(e); });
      svCanvas.addEventListener('pointerup', endPickerDrag);
      svCanvas.addEventListener('pointercancel', endPickerDrag);

      hueCanvas.addEventListener('pointerdown', (e) => {
        dragMode = 'hue';
        try { hueCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        updateHueFromEvent(e);
      });
      hueCanvas.addEventListener('pointermove', (e) => { if (dragMode === 'hue') updateHueFromEvent(e); });
      hueCanvas.addEventListener('pointerup', endPickerDrag);
      hueCanvas.addEventListener('pointercancel', endPickerDrag);

      drawHue();
      drawSv();
      wrap.append(svCanvas, hueCanvas);
      return wrap;
    }

    function buildColorSection() {
      const sec = el('div', 'bw-sec');
      const row = el('div', 'bw-row');

      const hexIn = el('input', 'bw-hex');
      hexIn.id = 'nai-bw-hex-input';
      hexIn.type = 'text';
      hexIn.value = state.fgColor;
      hexIn.maxLength = 7;
      hexIn.spellcheck = false;
      hexIn.setAttribute('aria-label', 'Foreground color hex code');
      hexIn.onchange = () => {
        const v = hexIn.value.trim();
        if (/^#?[0-9a-fA-F]{6}$/.test(v)) setForegroundColor(v);
        else hexIn.value = state.fgColor;
      };

      row.append(
        buildSwatchStack(togglePicker),
        hexIn,
        mkBtn('⇄', swapFgBg, { cls: 'icon', title: 'Swap colors (X)' }),
        mkBtn(el('span', 'bw-bw'), resetColors, { cls: 'icon', title: 'Reset to black / white (D)' }),
        mkBtn(state.pickerOpen ? '▴' : '▾', togglePicker, {
          cls: 'icon', on: state.pickerOpen, title: state.pickerOpen ? 'Hide color picker' : 'Show color picker'
        })
      );
      sec.appendChild(row);

      if (state.pickerOpen) sec.appendChild(buildInlineColorPicker());

      const slots = readPresetSlots();
      if (slots.length) {
        sec.appendChild(el('div', 'bw-cap', 'Color presets'));
        sec.appendChild(buildPalette(slots));
      }
      sec.appendChild(el('div', 'bw-cap', 'Recent'));
      sec.appendChild(buildPalette(state.recentColors.slice(0, 8)));
      return sec;
    }

    // ---- Tool settings ----
    function buildSettingsSection() {
      const p = getPreset();
      const sec = el('div', 'bw-sec');
      sec.appendChild(el('div', 'bw-cap tool', `${p.icon} ${p.name}`));

      if (p.kind === 'picker') {
        sec.appendChild(el('div', 'bw-hint', 'Tap the canvas to pick a color. With any other tool, hold Alt for a quick pick.'));
        return sec;
      }

      if (p.kind === 'fill') {
        sec.appendChild(mkSlider('Tolerance', 0, 100, 2, p.tolerance, '', v => { p.tolerance = v; saveState(); }, 'How different a color may be and still get filled'));
        sec.appendChild(mkSlider('Edge grow', 0, 3, 1, p.grow, 'px', v => { p.grow = v; saveState(); }, 'Expands the fill slightly to hide halos along line art'));
        sec.appendChild(mkSlider('Opacity', 10, 100, 5, Math.round(p.opacity * 100), '%', v => { p.opacity = v / 100; saveState(); }));
        sec.appendChild(mkSegmented([
          { value: true, label: 'Connected area', title: 'Fill only the touching region of similar color' },
          { value: false, label: 'All matching', title: 'Fill every pixel of similar color on the canvas' }
        ], p.contiguous !== false, (v) => { p.contiguous = v; saveState(); refreshDockUI(); }));
        return sec;
      }

      const preview = el('canvas', 'bw-preview');
      preview.title = 'Brush preview';
      previewRedraw = () => drawDabPreview(preview, p);

      const sizeRow = el('div', 'bw-row');
      sizeRow.style.alignItems = 'flex-start';
      sizeRow.style.gap = '8px';
      sizeRow.append(preview, buildSizeField(p, previewRedraw));
      sec.appendChild(sizeRow);

      sec.appendChild(mkSlider(p.kind === 'smudge' ? 'Strength' : 'Opacity', 5, 100, 5, Math.round(p.opacity * 100), '%', (v) => {
        p.opacity = v / 100;
        saveState();
        previewRedraw();
      }));

      if (p.kind === 'eraser') {
        sec.appendChild(mkSegmented([
          { value: 'alpha', label: '🏁 To transparent', title: 'Erase to canvas transparency' },
          { value: 'bg', label: '⬜ Paint BG color', title: 'Paint with the background color instead' }
        ], p.eraseMode === 'bg' ? 'bg' : 'alpha', (v) => { p.eraseMode = v; saveState(); refreshDockUI(); }));
      }

      const more = mkBtn(`${state.settingsOpen ? '▾' : '▸'}  More options`, () => {
        state.settingsOpen = !state.settingsOpen;
        saveState();
        refreshDockUI();
      }, { cls: 'ghost', on: state.settingsOpen });
      more.style.justifyContent = 'flex-start';
      sec.appendChild(more);

      if (state.settingsOpen) {
        sec.appendChild(mkSlider('Hardness', 0, 100, 5, Math.round((p.hardness ?? 0.9) * 100), '%', (v) => {
          p.hardness = v / 100;
          saveState();
          previewRedraw();
        }));

        if (p.kind === 'brush' || p.kind === 'eraser') {
          sec.appendChild(mkSlider('Stabilizer', 0, 10, 1, p.stabilizer || 0, '', (v) => { p.stabilizer = v; saveState(); }));
        }

        if (p.kind === 'brush') {
          const blendRow = el('div', 'bw-row');
          const blLbl = el('span', null, 'Blend');
          css(blLbl, { fontSize: '11px', fontWeight: '600', color: '#c8ccdf', width: '42px' });
          const blSel = document.createElement('select');
          blSel.setAttribute('aria-label', 'Blend mode');
          [
            ['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'],
            ['soft-light', 'Soft Light'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color', 'Color']
          ].forEach(([val, lbl]) => {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = lbl;
            if (p.blend === val) o.selected = true;
            blSel.appendChild(o);
          });
          blSel.onchange = () => { p.blend = blSel.value; saveState(); blSel.blur(); };
          blendRow.append(blLbl, blSel);
          sec.appendChild(blendRow);
        }

        sec.appendChild(el('div', 'bw-cap', 'Pen pressure controls'));
        const presRow = el('div', 'bw-row');
        presRow.appendChild(mkToggle('Size', p.pressureSize, (v) => { p.pressureSize = v; saveState(); }, 'Harder pressure = bigger dab'));
        if (p.kind !== 'smudge') {
          presRow.appendChild(mkToggle('Opacity', p.pressureOpacity, (v) => { p.pressureOpacity = v; saveState(); }, 'Harder pressure = more opaque'));
        }
        sec.appendChild(presRow);
      }

      previewRedraw();
      return sec;
    }

    function buildHelp() {
      const sec = el('div', 'bw-sec');
      sec.appendChild(el('div', 'bw-cap', 'Shortcuts & gestures'));
      const grid = el('div', 'bw-keys');
      SHORTCUTS.forEach(([k, d]) => {
        const kk = el('span');
        kk.appendChild(kbd(k));
        grid.append(kk, el('span', null, d));
      });
      sec.appendChild(grid);
      return sec;
    }

    // ---- Layouts ----
    function buildHeader(mini) {
      const hdr = el('div', 'bw-hdr');
      hdr.title = mini ? 'Drag to move · double-click to expand' : 'Drag to move · double-click to shrink';
      hdr.appendChild(el('span', 'bw-grip', '⠿'));
      if (!mini) {
        hdr.appendChild(el('span', 'bw-title' + (nativeBypassMode ? ' native' : ''),
          nativeBypassMode ? '🎭 NovelAI tools' : '🎨 Brushworks'));
        if (!nativeBypassMode) {
          hdr.appendChild(mkBtn('?', () => { helpOpen = !helpOpen; refreshDockUI(); }, {
            cls: 'icon ghost', on: helpOpen, title: 'Shortcuts & gestures'
          }));
        }
        hdr.appendChild(mkBtn('—', () => setDockMode('mini'), { cls: 'icon ghost', title: 'Shrink to slim toolbar' }));
      }
      attachDockDrag(hdr);
      hdr.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        setDockMode(mini ? 'full' : 'mini');
      });
      return hdr;
    }

    function buildNativeBody(mini) {
      if (mini) {
        const col = el('div', 'bw-mini-col');
        col.appendChild(mkBtn('⤢', () => setDockMode('full'), { title: 'Expand dock' }));
        col.appendChild(mkBtn('🎨', () => setNativeBypass(false), { cls: 'primary', title: 'Resume Brushworks' }));
        dock.appendChild(col);
        return;
      }
      dock.appendChild(el('div', 'bw-hint', 'Brushworks is paused so NovelAI\'s own canvas tools (inpaint mask, etc.) work normally.'));
      dock.appendChild(mkBtn('🎨  Resume Brushworks', () => setNativeBypass(false), { cls: 'primary' }));
    }

    function buildFullBody() {
      if (helpOpen) dock.appendChild(buildHelp());

      const tools = el('div', 'bw-tools');
      PRESET_ORDER.forEach((id) => {
        const pr = state.presets[id];
        const meta = TOOL_META[id] || { short: pr.name, key: '', keys: '' };
        tools.appendChild(mkBtn(
          [el('span', 'ico', pr.icon), el('span', 'lbl', meta.short), el('span', 'key', meta.key)],
          () => selectPreset(id),
          { cls: 'bw-tool', on: state.activePresetId === id, title: `${pr.name} — ${meta.keys}` }
        ));
      });
      tools.appendChild(mkBtn(
        [el('span', 'ico', '🎭'), el('span', 'lbl', 'NovelAI')],
        () => setNativeBypass(true),
        { cls: 'bw-tool', title: 'Pause Brushworks and use NovelAI\'s own canvas tools (e.g. inpaint mask)' }
      ));
      dock.appendChild(tools);

      const hist = el('div', 'bw-row');
      const undoBtn = mkBtn(`↶ Undo${undoStack.length ? '  ' + undoStack.length : ''}`, performUndo, {
        cls: 'bw-grow', title: 'Undo (Ctrl+Z)', disabled: !undoStack.length
      });
      const redoBtn = mkBtn(`↷ Redo${redoStack.length ? '  ' + redoStack.length : ''}`, performRedo, {
        cls: 'bw-grow', title: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', disabled: !redoStack.length
      });
      hist.append(undoBtn, redoBtn);
      dock.appendChild(hist);

      dock.appendChild(buildColorSection());
      dock.appendChild(buildSettingsSection());

      const foot = el('div', 'bw-sec');
      foot.appendChild(el('div', 'bw-cap', 'Draw with'));
      foot.appendChild(mkSegmented([
        { value: true, label: '✒️ Pen only', title: 'Only a stylus draws; mouse clicks are ignored on the canvas' },
        { value: false, label: '🖱️ Pen + mouse', title: 'Both stylus and mouse draw' }
      ], state.stylusOnly, (v) => { state.stylusOnly = v; saveState(); refreshDockUI(); }));
      dock.appendChild(foot);
    }

    function buildMiniBody() {
      const col = el('div', 'bw-mini-col');
      col.appendChild(mkBtn('⤢', () => setDockMode('full'), { title: 'Expand full dock (double-click the grip)' }));
      col.appendChild(el('div', 'bw-sep'));

      PRESET_ORDER.forEach((id) => {
        const pr = state.presets[id];
        const meta = TOOL_META[id] || { keys: '' };
        col.appendChild(mkBtn(el('span', 'ico', pr.icon), () => selectPreset(id), {
          cls: 'bw-tool', on: state.activePresetId === id, title: `${pr.name} — ${meta.keys}`
        }));
      });
      col.appendChild(el('div', 'bw-sep'));

      col.appendChild(buildSwatchStack(() => {
        state.pickerOpen = true;
        setDockMode('full');
      }));

      const p = getPreset();
      if (p.size !== undefined) {
        col.appendChild(el('div', 'bw-sep'));
        col.appendChild(mkBtn('+', () => stepSize(1), { title: 'Bigger brush (])' }));
        const sz = el('div', 'bw-mini-size', String(p.size));
        sz.title = 'Brush size (px)';
        col.appendChild(sz);
        col.appendChild(mkBtn('−', () => stepSize(-1), { title: 'Smaller brush ([)' }));
      }

      col.appendChild(el('div', 'bw-sep'));
      col.appendChild(mkBtn('↶', performUndo, { title: `Undo (Ctrl+Z) — ${undoStack.length} step(s)`, disabled: !undoStack.length }));
      col.appendChild(mkBtn('↷', performRedo, { title: `Redo (Ctrl+Y) — ${redoStack.length} step(s)`, disabled: !redoStack.length }));
      col.appendChild(mkBtn('🎭', () => setNativeBypass(true), { title: 'Pause Brushworks and use NovelAI\'s own tools' }));
      dock.appendChild(col);
    }

    function refreshDockUI() {
      const mini = state.dockMode === 'mini';
      const scroll = dock.scrollTop;
      previewRedraw = null;
      dock.innerHTML = '';
      dock.classList.toggle('bw-mini', mini);
      dock.appendChild(buildHeader(mini));
      if (nativeBypassMode) buildNativeBody(mini);
      else if (mini) buildMiniBody();
      else buildFullBody();
      dock.scrollTop = scroll;
      if (dock.isConnected && dock.style.display !== 'none') applyDockPos();
    }

    // =======================================================================
    // 10. LIFECYCLE WATCHER
    // =======================================================================
    function syncBodyCursorClass() {
      if (!cursorCss.isConnected) document.head.appendChild(cursorCss);
      if (!dockCss.isConnected) document.head.appendChild(dockCss);
      document.body.classList.toggle('nai-bw-active', isBrushworksActive());
    }

    function tick() {
      const stage = getStage();
      const canvasOpen = isCanvasActive();

      if (canvasOpen && stage) {
        hookBrushworksContent(stage);
        ensureBrushLayers();
        syncBodyCursorClass();

        const showDock = !isOtherPluginActive();
        if (showDock) {
          if (!dock.isConnected) document.body.appendChild(dock);
          if (dock.style.display !== 'flex') {
            dock.style.display = 'flex';
            refreshDockUI();
          }
        } else if (dock.style.display !== 'none') {
          dock.style.display = 'none';
          if (isStrokeActive) endStroke();
          hideToast();
          hoverPos = null;
          redrawCursorLayer();
        }
      } else {
        document.body.classList.remove('nai-bw-active');
        if (dock.isConnected) dock.style.display = 'none';
        hideToast();
        if (isStrokeActive) endStroke();
      }
    }

    window.addEventListener('resize', () => {
      if (dock.style.display !== 'none') applyDockPos();
    });

    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        try { tick(); } catch (err) { console.error('[Brushworks]', err); }
      }, 120);
    }

    const obs = new MutationObserver((muts) => {
      const allOwn = muts.every(m => m.target && m.target.nodeType === 1 && inOwnUi(m.target));
      if (!allOwn) schedule();
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(schedule, 600);
    schedule();
  }

  if (window.NAICreativeStudio) {
    initModule(window.NAICreativeStudio);
  } else {
    window.addEventListener('nai-creative-studio-ready', (e) => {
      initModule(e.detail || window.NAICreativeStudio);
    }, { once: true });
  }
})();