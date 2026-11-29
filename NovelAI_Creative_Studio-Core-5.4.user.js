// ==UserScript==
// @name         NovelAI Creative Studio: Core (Framework, Cut/Paste, Stamps & Guides)
// @namespace    http://tampermonkey.net/
// @version      5.4
// @description  Modular Creative Studio Core: plugin API + shared panel UI kit (window.NAICreativeStudio), Cut/Copy/Paste (Rect, Polygon & outline-aware Magic Wand with refine brush), Stamp Library (IndexedDB, folders, favourites, import/export), Guides & Lockable Perspective Tools, Wheel-to-Zoom & Middle-Click Paste Blocker
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const PANEL_ATTR = 'data-nai-suite';
  const LOG = '[NAI Creative Studio Core]';

  // =========================================================================
  // 0. SAFE STORAGE & DOM HELPERS
  // =========================================================================
  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function lsSet(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (e) {
      console.warn(LOG, 'localStorage write failed:', e);
      return false;
    }
  }

  function inOwnUi(el) {
    return !!(el && el.closest && el.closest('[' + PANEL_ATTR + ']'));
  }

  function css(el, styles) {
    Object.assign(el.style, styles);
    return el;
  }

  // Shared look & feel for every button the suite creates (hover / press / focus
  // feedback and larger touch targets in the on-canvas HUD).
  const uiStyle = document.createElement('style');
  uiStyle.id = 'nai-suite-ui-style';
  uiStyle.textContent = `
    .nai-cs-btn { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.1;
      display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      touch-action: manipulation; transition: filter .12s, border-color .12s, background-color .12s; }
    .nai-cs-btn:hover { filter: brightness(1.2); }
    .nai-cs-btn:active { filter: brightness(.88); }
    .nai-cs-btn:focus-visible { outline: 2px solid #00e5ff; outline-offset: 1px; }
    #nai-suite-action-hud { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    #nai-suite-action-hud .nai-cs-btn { min-height: 32px; padding: 0 11px; font-size: 12px; border-radius: 6px; }
    #nai-suite-action-hud .nai-cs-hint { font-size: 10.5px; color: #9fa8da; text-align: center; }
    #nai-suite-action-hud .nai-cs-hint b { color: #e0e0e6; }
    #nai-suite-flyout .nai-cs-btn, #nai-persp-modal-card .nai-cs-btn { min-height: 28px; }
    #nai-suite-flyout input[type=range], #nai-suite-flyout input[type=checkbox] { accent-color: #00e5ff; }
    #nai-suite-flyout { scrollbar-width: thin; scrollbar-color: #3d4260 transparent; }
    #nai-suite-sidebar [id^="nai-menu-tool-"] { justify-content: flex-start; min-height: 32px; }
  `;

  function ensureUiStyle() {
    if (!uiStyle.isConnected) (document.head || document.documentElement).appendChild(uiStyle);
    if (!kitStyle.isConnected) (document.head || document.documentElement).appendChild(kitStyle);
  }

  // Clicking a suite control must not move keyboard focus onto it, otherwise
  // Enter / Esc / arrow-key nudges stop reaching the tool shortcuts.
  function keepCanvasFocus(el) {
    el.addEventListener('mousedown', (e) => e.preventDefault());
    return el;
  }

  // Swallow keystrokes only while the user is typing in one of our fields.
  function stopKeysWhileTyping(container) {
    container.addEventListener('keydown', (e) => {
      const t = e.target;
      if (isTextEntry(t)) e.stopPropagation();
    });
  }

  function makeHint(html) {
    const d = document.createElement('div');
    d.className = 'nai-cs-hint';
    d.innerHTML = html;
    return d;
  }

  // =========================================================================
  // 0b. SHARED PANEL UI KIT (exposed to modules as NAICreativeStudio.ui)
  // =========================================================================
  const kitStyle = document.createElement('style');
  kitStyle.id = 'nai-suite-kit-style';
  kitStyle.textContent = `
    .nai-cs-kbtn { min-height: 28px; padding: 0 8px; font-size: 11px; font-weight: 600; color: #dfe2ee;
      background: #232739; border: 1px solid #393e5a; border-radius: 6px; cursor: pointer; white-space: nowrap;
      box-sizing: border-box; }
    .nai-cs-kbtn.on { background: #0f4a48; border-color: #00e5ff; color: #fff; }
    .nai-cs-kbtn.primary { background: #2e7d32; border-color: #66bb6a; color: #fff; }
    .nai-cs-kbtn.danger { background: #7f1f1f; border-color: #e57373; color: #fff; }
    .nai-cs-kbtn.warn { background: #6d4600; border-color: #ffb74d; color: #fff; }
    .nai-cs-kbtn.ghost { background: transparent; border-color: transparent; color: #9aa1c4; }
    .nai-cs-kbtn.icon { padding: 0; width: 28px; min-width: 28px; }
    .nai-cs-kbtn.big { min-height: 32px; font-size: 12px; }
    .nai-cs-kbtn:disabled { opacity: .38; cursor: default; pointer-events: none; }
    .nai-cs-seg { display: flex; gap: 2px; padding: 2px; background: #1b1e2c; border: 1px solid #2f3450; border-radius: 7px; }
    .nai-cs-seg .nai-cs-kbtn { flex: 1; min-width: 0; min-height: 26px; padding: 0 4px; background: transparent; border-color: transparent; color: #9aa1c4; }
    .nai-cs-seg .nai-cs-kbtn.on { background: #0f4a48; border-color: #00b8cc; color: #fff; }
    .nai-cs-line { display: flex; align-items: center; gap: 4px; }
    .nai-cs-sec { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; margin-top: 2px; border-top: 1px solid #2a2e45; }
    .nai-cs-cap { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 18px;
      font-size: 9.5px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #8a91b4; }
    .nai-cs-cap.accent { color: #00e5ff; font-size: 11px; letter-spacing: .2px; text-transform: none; }
    .nai-cs-slider { display: grid; grid-template-columns: 78px 1fr 42px; align-items: center; gap: 6px;
      font-size: 11px; font-weight: 600; color: #c8ccdf; }
    .nai-cs-slider > span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nai-cs-slider input[type=range] { width: 100%; height: 20px; margin: 0; accent-color: #00e5ff; cursor: pointer; touch-action: pan-y; }
    .nai-cs-slider .v { text-align: right; color: #00e5ff; font-size: 10.5px; font-variant-numeric: tabular-nums; }
    .nai-cs-color { display: flex; align-items: center; gap: 4px; }
    .nai-cs-color .lbl { flex: 1; min-width: 0; font-size: 11px; font-weight: 600; color: #c8ccdf; }
    .nai-cs-chip { width: 20px; height: 20px; padding: 0; border-radius: 4px; border: 1px solid #4e526b; cursor: pointer; box-sizing: border-box; }
    .nai-cs-chip.on { outline: 2px solid #00e5ff; outline-offset: 1px; }
    .nai-cs-color input[type=color] { width: 32px; height: 24px; padding: 0; border: 1px solid #4e526b; border-radius: 5px; background: #282b3b; cursor: pointer; }
    .nai-cs-hint { font-size: 10.5px; color: #9aa1c4; line-height: 1.4; }
    .nai-cs-hint b { color: #e0e0e6; }
    .nai-cs-kbd { display: inline-block; padding: 0 4px; font: 600 9.5px/1.5 ui-monospace, Menlo, Consolas, monospace; color: #cfd3e6;
      background: #232739; border: 1px solid #393e5a; border-bottom-width: 2px; border-radius: 4px; }
    .nai-cs-tiles { display: grid; gap: 3px; }
    .nai-cs-tiles .nai-cs-kbtn { flex-direction: column; gap: 2px; height: 42px; padding: 3px 2px; min-width: 0; }
    .nai-cs-tiles .nai-cs-kbtn .ico { font-size: 16px; line-height: 1; }
    .nai-cs-tiles .nai-cs-kbtn .lbl { font-size: 9.5px; color: #aab0cc; }
    .nai-cs-tiles .nai-cs-kbtn.on .lbl { color: #fff; }
    #nai-suite-flyout textarea, #nai-suite-flyout input[type=text], #nai-suite-flyout input[type=search], #nai-suite-flyout select {
      box-sizing: border-box; padding: 5px 7px; font-family: inherit; font-size: 12px; color: #fff; background: #1b1e2c;
      border: 1px solid #393e5a; border-radius: 6px; }
    #nai-suite-flyout textarea:focus, #nai-suite-flyout input[type=text]:focus, #nai-suite-flyout input[type=search]:focus,
    #nai-suite-flyout select:focus { outline: none; border-color: #00e5ff; }
  `;

  const CONFIG_EVENT = 'nai-cs-config-changed';
  function notifyConfigChanged() {
    window.dispatchEvent(new Event(CONFIG_EVENT));
  }

  // Loads saved values into `target` (only known keys of matching type) and keeps
  // it saved whenever a kit control changes or the page is left.
  function bindPersistentConfig(key, target) {
    try {
      const saved = JSON.parse(lsGet(key) || 'null');
      if (saved && typeof saved === 'object') {
        Object.keys(target).forEach((k) => {
          if (k in saved && typeof saved[k] === typeof target[k]) target[k] = saved[k];
        });
      }
    } catch (e) { /* ignore */ }
    let timer = null;
    const saveNow = () => { clearTimeout(timer); lsSet(key, JSON.stringify(target)); };
    const save = () => { clearTimeout(timer); timer = setTimeout(saveNow, 400); };
    window.addEventListener(CONFIG_EVENT, save);
    window.addEventListener('pagehide', saveNow);
    return save;
  }

  function isTextEntry(el) {
    if (!el || !el.tagName) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
    if (el.tagName !== 'INPUT') return false;
    return !['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'file'].includes(el.type);
  }

  function kitEl(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function setContent(node, content) {
    if (content === undefined || content === null) return;
    if (typeof content === 'string') node.textContent = content;
    else node.append(...[].concat(content));
  }

  const ui = {
    el: kitEl,

    button(content, onClick, opts = {}) {
      const b = kitEl('button', 'nai-cs-btn nai-cs-kbtn' + (opts.variant ? ' ' + opts.variant : '') + (opts.on ? ' on' : ''));
      b.type = 'button';
      setContent(b, content);
      if (opts.title) { b.title = opts.title; b.setAttribute('aria-label', opts.title); }
      if (opts.on !== undefined) b.setAttribute('aria-pressed', String(!!opts.on));
      if (opts.disabled) b.disabled = true;
      if (opts.grow) { b.style.flex = '1'; b.style.minWidth = '0'; }
      keepCanvasFocus(b);
      b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); };
      return b;
    },

    // options: [{ value, label, title }] ; returns element with .setValue(v)
    segmented(options, current, onPick, opts = {}) {
      const seg = kitEl('div', opts.tiles ? 'nai-cs-tiles' : 'nai-cs-seg');
      if (opts.tiles) seg.style.gridTemplateColumns = `repeat(${opts.columns || options.length}, 1fr)`;
      let value = current;
      const btns = options.map((o) => {
        const content = opts.tiles
          ? [kitEl('span', 'ico', o.icon || ''), kitEl('span', 'lbl', o.label)]
          : o.label;
        const b = ui.button(content, () => {
          if (o.value === value) return;
          seg.setValue(o.value);
          onPick(o.value);
          notifyConfigChanged();
        }, { on: o.value === current, title: o.title });
        seg.appendChild(b);
        return [o.value, b];
      });
      seg.setValue = (v) => {
        value = v;
        btns.forEach(([val, b]) => { b.classList.toggle('on', val === v); b.setAttribute('aria-pressed', String(val === v)); });
      };
      seg.buttons = btns.map(([, b]) => b);
      return seg;
    },

    // Self-updating on/off button; returns element with .setOn(v)
    toggle(label, on, onChange, opts = {}) {
      let state = !!on;
      const b = ui.button('', () => {
        b.setOn(!state);
        onChange(state);
        notifyConfigChanged();
      }, { on: state, title: opts.title, grow: opts.grow });
      b.setOn = (v) => {
        state = !!v;
        b.classList.toggle('on', state);
        b.setAttribute('aria-pressed', String(state));
        b.textContent = (state ? '✓ ' : '') + label;
      };
      b.setOn(state);
      return b;
    },

    slider(label, min, max, step, value, unit, onInput, opts = {}) {
      const wrap = kitEl('div', 'nai-cs-slider');
      if (opts.title) wrap.title = opts.title;
      const fmt = opts.format || ((v) => `${v}${unit || ''}`);
      const v = kitEl('span', 'v', fmt(value));
      const inp = kitEl('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(value);
      inp.setAttribute('aria-label', label);
      inp.oninput = () => {
        const n = parseFloat(inp.value);
        v.textContent = fmt(n);
        onInput(n);
      };
      inp.onchange = () => notifyConfigChanged();
      inp.addEventListener('pointerup', () => setTimeout(() => inp.blur(), 0));
      wrap.append(kitEl('span', null, label), inp, v);
      wrap.setValue = (n) => { inp.value = String(n); v.textContent = fmt(n); };
      return wrap;
    },

    // Color field: optional label, quick swatches and a native picker.
    color(label, value, onChange, opts = {}) {
      const row = kitEl('div', 'nai-cs-color');
      if (label) row.appendChild(kitEl('span', 'lbl', label));
      let current = String(value || '#000000').toLowerCase();
      const input = kitEl('input');
      input.type = 'color';
      input.value = current;
      input.title = opts.title || label || 'Pick color';
      const quick = opts.quick || ['#000000', '#ffffff'];
      const chips = quick.map((c) => {
        const chip = kitEl('button', 'nai-cs-chip' + (c === current ? ' on' : ''));
        chip.type = 'button';
        chip.title = c;
        chip.style.backgroundColor = c;
        keepCanvasFocus(chip);
        chip.onclick = (e) => { e.preventDefault(); set(c, false); notifyConfigChanged(); };
        row.appendChild(chip);
        return [c, chip];
      });
      function set(c, fromPicker) {
        current = c.toLowerCase();
        if (!fromPicker) input.value = current;
        chips.forEach(([cc, chip]) => chip.classList.toggle('on', cc === current));
        onChange(current);
      }
      input.oninput = () => set(input.value, true);
      input.onchange = () => { notifyConfigChanged(); input.blur(); };
      row.appendChild(input);
      row.setValue = (c) => {
        current = String(c).toLowerCase();
        input.value = current;
        chips.forEach(([cc, chip]) => chip.classList.toggle('on', cc === current));
      };
      return row;
    },

    caption(text, right, accent) {
      const c = kitEl('div', 'nai-cs-cap' + (accent ? ' accent' : ''));
      c.appendChild(kitEl('span', null, text));
      if (right) c.appendChild(right);
      return c;
    },

    section(title, right) {
      const s = kitEl('div', 'nai-cs-sec');
      if (title) s.appendChild(ui.caption(title, right));
      return s;
    },

    line(...els) {
      const l = kitEl('div', 'nai-cs-line');
      els.filter(Boolean).forEach((e) => l.appendChild(e));
      return l;
    },

    grow(el) {
      el.style.flex = '1';
      el.style.minWidth = '0';
      return el;
    },

    hint(html) {
      return makeHint(html);
    },

    kbd(text) {
      return kitEl('span', 'nai-cs-kbd', text);
    },

    notifyChanged: notifyConfigChanged
  };

  function createButton(text, bg, onClick, title) {
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.type = 'button';
    btn.className = 'nai-cs-btn';
    if (title) btn.title = title;
    css(btn, {
      padding: '4px 9px',
      minHeight: '26px',
      fontSize: '11px',
      fontWeight: 'bold',
      color: '#ffffff',
      backgroundColor: bg || '#282b3b',
      border: '1px solid rgba(255,255,255,0.2)',
      borderRadius: '4px',
      cursor: 'pointer',
      whiteSpace: 'nowrap'
    });
    keepCanvasFocus(btn);
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); };
    return btn;
  }

  function createColorPicker(initialVal, title, onInput) {
    const input = document.createElement('input');
    input.type = 'color';
    input.value = initialVal || '#ffffff';
    input.title = title || 'Color Picker';
    css(input, {
      width: '32px',
      height: '26px',
      padding: '0',
      border: '1px solid #4e526b',
      borderRadius: '4px',
      background: '#282b3b',
      cursor: 'pointer',
      boxSizing: 'border-box'
    });
    input.oninput = onInput;
    return input;
  }

  function makeRow(...els) {
    const row = document.createElement('div');
    css(row, {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '5px'
    });
    els.forEach(el => row.appendChild(el));
    return row;
  }

  // =========================================================================
  // 0c. PAGE BEHAVIOUR: WHEEL = ZOOM, MIDDLE-CLICK PASTE BLOCKER
  //     (merged from "NovelAI Color Presets, Pen Tweaks, Paste Blocker, Auto-Zoom" 4.1)
  // =========================================================================

  // Plain mouse-wheel zooms like Ctrl+wheel does in NovelAI, except over
  // text fields, buttons, scrollable lists/panels and our own UI.
  const syntheticWheelEvents = new WeakSet();

  function shouldAutoZoom(target) {
    if (!target || !target.closest) return false;
    if (inOwnUi(target) || target.closest('[data-nai-tweaks]')) return false;

    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'OPTION') {
      return false;
    }

    if (tag === 'CANVAS' || target.closest('canvas')) return true;

    const canvas = document.querySelector('canvas');
    if (canvas && canvas.parentElement && canvas.parentElement.contains(target)) return true;

    let el = target;
    while (el && el !== document.body) {
      const style = window.getComputedStyle(el);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
        return false;
      }
      el = el.parentElement;
    }
    return true;
  }

  window.addEventListener('wheel', (e) => {
    if (syntheticWheelEvents.has(e) || e.ctrlKey) return;
    if (!shouldAutoZoom(e.target)) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const zoomEvent = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      deltaZ: e.deltaZ,
      deltaMode: e.deltaMode,
      ctrlKey: true,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey
    });
    syntheticWheelEvents.add(zoomEvent);
    e.target.dispatchEvent(zoomEvent);
  }, { capture: true, passive: false });

  // Middle-click (used for panning) must not paste clipboard images into NovelAI.
  // The auxclick default is already suppressed in section 2.
  let isMiddleMouseDown = false;
  let lastMiddleClickTime = 0;

  window.addEventListener('mousedown', (e) => {
    if (e.button === 1) {
      isMiddleMouseDown = true;
      lastMiddleClickTime = Date.now();
    }
  }, { capture: true });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 1) {
      isMiddleMouseDown = false;
      lastMiddleClickTime = Date.now();
    }
  }, { capture: true });

  window.addEventListener('paste', (e) => {
    if (isMiddleMouseDown || (Date.now() - lastMiddleClickTime) < 400) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, { capture: true });

  // =========================================================================
  // 1. CORE KONVA HELPERS & COORDINATE ENGINE
  // =========================================================================
  function getStage() {
    return window.Konva?.stages?.[0] || null;
  }

  function isCanvasActive() {
    const stage = getStage();
    if (!stage) return false;
    const container = stage.container();
    return !!(container && container.isConnected && container.offsetParent !== null &&
              container.getBoundingClientRect().width > 0);
  }

  function getArtworkLayer() {
    const stage = getStage();
    if (!stage) return null;
    const layers = stage.getLayers();
    const native = layers.filter(l => {
      const n = l.name?.() || '';
      return !n.startsWith('nai-');
    });
    return native[1] || native[0] || null;
  }

  function getBaseImageNode() {
    const artLayer = getArtworkLayer();
    if (!artLayer) return null;
    const images = artLayer.find('Image');
    for (const img of images) {
      if (img.visible() && img.image()) return img;
    }
    return images[0] || null;
  }

  function getCanvasDimensions() {
    const baseImg = getBaseImageNode();
    if (baseImg) {
      const imgObj = baseImg.image();
      const w = baseImg.width() || imgObj?.width;
      const h = baseImg.height() || imgObj?.height;
      if (w && h) return { width: w, height: h, aspect: w / h };
    }
    const stage = getStage();
    if (stage) {
      const layer0 = stage.getLayers()[0];
      const rect = layer0?.find('Rect')?.[0];
      if (rect && rect.width() && rect.height()) {
        return { width: rect.width(), height: rect.height(), aspect: rect.width() / rect.height() };
      }
    }
    return { width: 1024, height: 1024, aspect: 1.0 };
  }

  function getViewportCenter() {
    const stage = getStage();
    if (!stage) return { x: 512, y: 512 };
    const content = stage.getContent?.() || stage.container();
    const rect = content ? content.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
    const scale = stage.scaleX() || 1;
    const pos = stage.position() || { x: 0, y: 0 };
    return {
      x: (-pos.x + rect.width / 2) / scale,
      y: (-pos.y + rect.height / 2) / scale
    };
  }

  function getCanvasPointerPos(e) {
    const stage = getStage();
    if (!stage) return null;
    const content = stage.getContent?.() || stage.container();
    if (!content) return null;
    const rect = content.getBoundingClientRect();
    const stagePos = stage.position();
    const stageScale = stage.scaleX() || 1;
    return {
      x: (e.clientX - rect.left - stagePos.x) / stageScale,
      y: (e.clientY - rect.top - stagePos.y) / stageScale
    };
  }

  function ensureCanvasSource(baseImgNode) {
    if (!baseImgNode) return null;
    const currentImg = baseImgNode.image();
    if (!currentImg) return null;
    if (currentImg instanceof HTMLCanvasElement) return currentImg;

    const { width: w, height: h } = getCanvasDimensions();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(currentImg, 0, 0, w, h);
    baseImgNode.image(canvas);
    return canvas;
  }

  function bakeCanvasToBase(drawFn) {
    const artLayer = getArtworkLayer();
    const baseImgNode = getBaseImageNode();
    if (!artLayer || !baseImgNode) return false;
    const baseCanvas = ensureCanvasSource(baseImgNode);
    if (!baseCanvas) return false;

    const ctx = baseCanvas.getContext('2d');
    drawFn(ctx, baseCanvas);
    artLayer.batchDraw();
    return true;
  }

  function setContentCursor(cursorVal) {
    const stage = getStage();
    const content = stage?.getContent?.();
    if (content) content.style.cursor = cursorVal || '';
  }

  // =========================================================================
  // 2. TOOL REGISTRY, LAYERS, INPUT SHIELD & VISIBLE CURSOR ENGINE
  // =========================================================================
  const registeredTools = new Map(); // id -> toolDef
  const toolMenuButtons = new Map(); // id -> button

  let currentActiveTool = 'NONE'; // 'NONE' | 'RULER_DRAW' | registered tool id
  let perspectiveEditMode = false;
  let isMiddlePanning = false;
  let isSpacePanning = false;
  let isShiftHeld = false;
  let floatingRatioLocked = true;

  let guidesLayer = null;
  let actionLayer = null;
  let shieldRect = null;
  let activeTransformer = null;
  let hookedKonvaContent = null;

  function getActiveToolDef() {
    return currentActiveTool !== 'NONE' ? (registeredTools.get(currentActiveTool) || null) : null;
  }

  function isCanvasInputBlocked() {
    return currentActiveTool !== 'NONE' || perspectiveEditMode;
  }

  function getDesiredKeepRatio() {
    const def = getActiveToolDef();
    if (def && typeof def.getKeepRatioOverride === 'function') {
      const override = def.getKeepRatioOverride();
      if (typeof override === 'boolean') return override;
    }
    return isShiftHeld ? !floatingRatioLocked : floatingRatioLocked;
  }

  // Cursor visibility CSS: restores visible cursor over Konva canvas while custom tools
  // pause NovelAI's normal brush cursor (which uses cursor: none).
  const cursorStyle = document.createElement('style');
  cursorStyle.id = 'nai-suite-cursor-override';
  cursorStyle.textContent = `
    body.nai-suite-tools-active .nai-suite-stage-wrap {
      cursor: default !important;
    }
    body.nai-suite-tools-active .konvajs-content:not([style*="resize"]):not([style*="grab"]):not([style*="move"]):not([style*="pointer"]):not([style*="crosshair"]),
    body.nai-suite-tools-active .konvajs-content:not([style*="resize"]):not([style*="grab"]):not([style*="move"]):not([style*="pointer"]):not([style*="crosshair"]) canvas {
      cursor: default !important;
    }
    body.nai-suite-tools-active [style*="cursor: none"],
    body.nai-suite-tools-active [style*="cursor:none"] {
      cursor: default !important;
    }
    body.nai-suite-crosshair .konvajs-content:not([style*="resize"]):not([style*="grab"]):not([style*="move"]):not([style*="pointer"]),
    body.nai-suite-crosshair .konvajs-content:not([style*="resize"]):not([style*="grab"]):not([style*="move"]):not([style*="pointer"]) canvas {
      cursor: crosshair !important;
    }
  `;

  function updateCursorClasses() {
    if (!cursorStyle.isConnected) document.head.appendChild(cursorStyle);
    const blocked = isCanvasInputBlocked();
    document.body.classList.toggle('nai-suite-tools-active', blocked);

    let showCrosshair = (currentActiveTool === 'RULER_DRAW');
    const def = getActiveToolDef();
    if (def && typeof def.shouldShowCrosshair === 'function') {
      showCrosshair = !!def.shouldShowCrosshair();
    }
    document.body.classList.toggle('nai-suite-crosshair', blocked && showCrosshair);
  }

  function syncCanvasIsolation() {
    const blocked = isCanvasInputBlocked();
    const artLayer = getArtworkLayer();
    if (artLayer) {
      artLayer.listening(!blocked);
    }
    if (actionLayer) {
      actionLayer.listening(blocked);
    }
    if (shieldRect) {
      const shieldOn = blocked && !isMiddlePanning && !isSpacePanning;
      shieldRect.visible(shieldOn);
      shieldRect.listening(shieldOn);
    }
    updateCursorClasses();
  }

  function styleTransformerAnchors(tr) {
    if (!tr) return;
    const edgeNames = ['top-center', 'bottom-center', 'middle-left', 'middle-right'];
    const anchors = tr.find('._anchor');
    anchors.forEach((anchor) => {
      anchor.hitStrokeWidth(22);
      const name = anchor.name() || '';
      const isEdge = edgeNames.some((e) => name.includes(e));
      if (isEdge) {
        anchor.fill('#00e5ff');
        anchor.stroke('#171926');
        anchor.strokeWidth(1.5);
        if (name.includes('top-center') || name.includes('bottom-center')) {
          anchor.width(24);
          anchor.height(9);
          anchor.offsetX(12);
          anchor.offsetY(4.5);
        } else {
          anchor.width(9);
          anchor.height(24);
          anchor.offsetX(4.5);
          anchor.offsetY(12);
        }
      } else if (name.includes('rotater')) {
        anchor.hitStrokeWidth(22);
        anchor.fill('#ffeb3b');
        anchor.stroke('#171926');
        anchor.strokeWidth(1.5);
      } else {
        anchor.fill('#ffffff');
        anchor.stroke('#00e5ff');
        anchor.strokeWidth(2);
      }
    });
  }

  function hookContentBubbleStopper(stage) {
    const container = stage.container();
    if (container && !container.classList.contains('nai-suite-stage-wrap')) {
      container.classList.add('nai-suite-stage-wrap');
    }

    const content = stage.getContent?.() || container?.querySelector('.konvajs-content');
    if (!content || hookedKonvaContent === content) return;
    hookedKonvaContent = content;

    const bubbleBlocker = (e) => {
      if (!isCanvasInputBlocked()) return;
      if (e.button === 1 || (e.buttons & 4) || isMiddlePanning || isSpacePanning) return;
      if (e.target !== content && !(e.target instanceof HTMLCanvasElement)) return;
      // Stop press/click from reaching NovelAI's React wrapper while allowing
      // move/up events to reach window for Konva.DD (Transformer & handle drags).
      e.stopPropagation();
    };

    ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick'].forEach((evtName) => {
      content.addEventListener(evtName, bubbleBlocker, { capture: false });
    });

    content.addEventListener('contextmenu', (e) => {
      const def = getActiveToolDef();
      if (def && typeof def.onContextMenu === 'function' && def.onContextMenu(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, { capture: false });
  }

  function initLayers() {
    const stage = getStage();
    if (!stage) return false;

    hookContentBubbleStopper(stage);

    if (!guidesLayer || !guidesLayer.getStage()) {
      guidesLayer = new window.Konva.Layer({ name: 'nai-guides-layer', listening: false });
      stage.add(guidesLayer);
    }

    if (!actionLayer || !actionLayer.getStage()) {
      actionLayer = new window.Konva.Layer({ name: 'nai-action-layer', listening: false });
      stage.add(actionLayer);

      shieldRect = new window.Konva.Rect({
        name: 'nai-input-shield',
        x: -100000,
        y: -100000,
        width: 200000,
        height: 200000,
        fill: 'rgba(0,0,0,0)',
        listening: false,
        visible: false
      });
      actionLayer.add(shieldRect);

      actionLayer.on('mousedown pointerdown touchstart mousemove pointermove touchmove mouseup pointerup touchend click dblclick', (evt) => {
        if (evt.evt?.button === 1 || isMiddlePanning || isSpacePanning) return;
        evt.cancelBubble = true;
      });

      shieldRect.on('mousedown touchstart', (evt) => {
        if (evt.evt?.button === 2) {
          const def = getActiveToolDef();
          if (def && typeof def.onShieldRightClick === 'function') {
            const p = getCanvasPointerPos(evt.evt);
            if (p) def.onShieldRightClick(p, evt.evt);
          }
          return;
        }
        if (evt.evt?.button !== undefined && evt.evt.button !== 0) return;
        if (isMiddlePanning || isSpacePanning) return;

        const pos = getCanvasPointerPos(evt.evt);
        if (!pos) return;

        if (currentActiveTool === 'RULER_DRAW') {
          rulerPoints = { p1: pos, p2: pos };
          rulerDrawing = true;
          updateRulerShape();
          return;
        }

        const def = getActiveToolDef();
        if (def && typeof def.onShieldDown === 'function') {
          def.onShieldDown(pos, evt.evt);
        }
      });

      shieldRect.on('dblclick', (evt) => {
        const def = getActiveToolDef();
        if (def && typeof def.onShieldDblClick === 'function') {
          const pos = getCanvasPointerPos(evt.evt);
          if (pos) def.onShieldDblClick(pos, evt.evt);
        }
      });

      const edgeAnchorNames = ['top-center', 'bottom-center', 'middle-left', 'middle-right'];
      activeTransformer = new window.Konva.Transformer({
        rotateEnabled: true,
        keepRatio: true,
        shiftBehavior: 'none',
        flipEnabled: true,
        shouldOverdrawWholeArea: true,
        borderStroke: '#00e5ff',
        borderStrokeWidth: 2,
        anchorStroke: '#00e5ff',
        anchorFill: '#ffffff',
        anchorSize: 12,
        anchorCornerRadius: 3,
        padding: 8,
        rotateAnchorOffset: 32,
        ignoreStroke: true,
        anchorStyleFunc: (anchor) => {
          anchor.hitStrokeWidth(22);
          const name = anchor.name() || '';
          const isEdge = edgeNamesMatch(edgeAnchorNames, name);
          if (isEdge) {
            anchor.fill('#00e5ff');
            anchor.stroke('#171926');
            anchor.strokeWidth(1.5);
            if (name.includes('top-center') || name.includes('bottom-center')) {
              anchor.width(24);
              anchor.height(9);
              anchor.offsetX(12);
              anchor.offsetY(4.5);
            } else {
              anchor.width(9);
              anchor.height(24);
              anchor.offsetX(4.5);
              anchor.offsetY(12);
            }
          } else if (name.includes('rotater')) {
            anchor.fill('#ffeb3b');
            anchor.stroke('#171926');
            anchor.strokeWidth(1.5);
          }
        }
      });

      activeTransformer.on('mouseover touchstart', (evt) => {
        const name = evt.target?.name?.() || '';
        const isEdge = edgeNamesMatch(edgeAnchorNames, name);
        activeTransformer.keepRatio(isEdge ? false : getDesiredKeepRatio());
      });

      activeTransformer.on('transform transformend dragmove', () => {
        syncTransformFlyoutInputs();
        updateActionHudPosition();
      });

      activeTransformer.on('transformend', () => {
        activeTransformer.keepRatio(getDesiredKeepRatio());
      });

      actionLayer.add(activeTransformer);
    }

    guidesLayer.moveToTop();
    actionLayer.moveToTop();
    if (shieldRect) shieldRect.moveToBottom();
    if (activeTransformer) activeTransformer.moveToTop();

    syncCanvasIsolation();
    return true;
  }

  function edgeNamesMatch(list, name) {
    return list.some((e) => name.includes(e));
  }

  function attachTransformer(node) {
    if (!activeTransformer) return;
    if (shieldRect) shieldRect.moveToBottom();
    if (!node) {
      activeTransformer.nodes([]);
    } else {
      activeTransformer.keepRatio(getDesiredKeepRatio());
      activeTransformer.nodes([node]);
      activeTransformer.moveToTop();
      styleTransformerAnchors(activeTransformer);
    }
    actionLayer?.batchDraw();
  }

  // Global drag tracking for shield-initiated draws (rect select, ruler, plugin drags)
  window.addEventListener('auxclick', (e) => {
    if (e.button === 1) e.preventDefault();
  }, { capture: true });

  window.addEventListener('pointerdown', (e) => {
    if (e.button === 1) {
      isMiddlePanning = true;
      syncCanvasIsolation();
    }
  }, { capture: true });

  window.addEventListener('pointermove', (e) => {
    if (isMiddlePanning || (e.buttons & 4) || isSpacePanning) return;

    if (currentActiveTool === 'RULER_DRAW' && rulerDrawing && rulerPoints) {
      const pos = getCanvasPointerPos(e);
      if (pos) {
        rulerPoints.p2 = pos;
        updateRulerShape();
      }
      return;
    }

    const def = getActiveToolDef();
    if (def && typeof def.onPointerMove === 'function') {
      const pos = getCanvasPointerPos(e);
      if (pos) def.onPointerMove(pos, e);
    }
  }, { capture: true });

  window.addEventListener('pointerup', (e) => {
    if (e.button === 1) {
      isMiddlePanning = false;
      syncCanvasIsolation();
      return;
    }

    if (currentActiveTool === 'RULER_DRAW' && rulerDrawing && e.button === 0) {
      rulerDrawing = false;
      updateRulerShape();
      updateGuideButtons();
      return;
    }

    const def = getActiveToolDef();
    if (def && typeof def.onPointerUp === 'function' && e.button === 0) {
      const pos = getCanvasPointerPos(e);
      def.onPointerUp(pos, e);
    }
  }, { capture: true });

  // =========================================================================
  // 3. SHARED TRANSFORM HELPERS & FLYOUT CONTROLS (FOR CORE + MODULES)
  // =========================================================================
  function getActiveTransformableNode() {
    const def = getActiveToolDef();
    return def && typeof def.getTransformableNode === 'function' ? def.getTransformableNode() : null;
  }

  function redrawNodeLayers(node) {
    actionLayer?.batchDraw();
    const l = node?.getLayer?.();
    if (l && l !== actionLayer) l.batchDraw();
  }

  function flipNodeH(node) {
    if (!node) return;
    node.scaleX(-node.scaleX());
    node.rotation(-node.rotation());
    redrawNodeLayers(node);
    syncTransformFlyoutInputs();
  }

  function flipNodeV(node) {
    if (!node) return;
    node.scaleY(-node.scaleY());
    node.rotation(-node.rotation());
    redrawNodeLayers(node);
    syncTransformFlyoutInputs();
  }

  function rotateNodeBy(node, degDelta) {
    if (!node) return;
    let next = (node.rotation() + degDelta) % 360;
    if (next > 180) next -= 360;
    if (next <= -180) next += 360;
    node.rotation(Math.round(next * 10) / 10);
    redrawNodeLayers(node);
    syncTransformFlyoutInputs();
    updateActionHudPosition();
  }

  function setNodeRotation(node, deg) {
    if (!node) return;
    node.rotation(deg);
    redrawNodeLayers(node);
    updateActionHudPosition();
  }

  function resetNodeTransform(node, onResetOpacity) {
    if (!node) return;
    node.scale({ x: 1, y: 1 });
    node.rotation(0);
    node.opacity(1);
    if (typeof onResetOpacity === 'function') onResetOpacity(1);
    redrawNodeLayers(node);
    syncTransformFlyoutInputs();
    updateActionHudPosition();
  }

  function nudgeActiveNode(dx, dy) {
    const def = getActiveToolDef();
    let target = getActiveTransformableNode();
    if (!target && def && typeof def.getNudgeFallbackNode === 'function') {
      target = def.getNudgeFallbackNode();
    }
    if (!target) return false;
    target.x(target.x() + dx);
    target.y(target.y() + dy);
    redrawNodeLayers(target);
    updateActionHudPosition();
    return true;
  }

  let activeAngleInput = null;
  let activeSizeInfo = null;
  let activeOpacitySlider = null;
  let activeOpacityVal = null;

  function syncTransformFlyoutInputs() {
    const node = getActiveTransformableNode();
    if (!node) return;
    if (activeAngleInput && document.activeElement !== activeAngleInput) {
      activeAngleInput.value = String(Math.round(node.rotation() * 10) / 10);
    }
    if (activeSizeInfo) {
      const w = Math.round(Math.abs(node.width() * node.scaleX()));
      const h = Math.round(Math.abs(node.height() * node.scaleY()));
      const flipTag = (node.scaleX() < 0 ? ' ↔' : '') + (node.scaleY() < 0 ? ' ↕' : '');
      activeSizeInfo.textContent = `${w}×${h}px${flipTag}`;
    }
    if (activeOpacitySlider && activeOpacityVal) {
      const pct = Math.round(node.opacity() * 100);
      activeOpacitySlider.value = String(pct);
      activeOpacityVal.textContent = `${pct}%`;
    }
  }

  function clearTransformFlyoutRefs() {
    activeAngleInput = null;
    activeSizeInfo = null;
    activeOpacitySlider = null;
    activeOpacityVal = null;
  }

  function buildTransformControlsBox(opts = {}) {
    const node = opts.node || getActiveTransformableNode();
    if (!node) return null;
    const includeOpacity = opts.includeOpacity !== false;

    const tfBox = document.createElement('div');
    css(tfBox, {
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      padding: '7px',
      backgroundColor: 'rgba(0, 229, 255, 0.08)',
      border: '1px solid #00e5ff',
      borderRadius: '4px'
    });

    const tfHeader = document.createElement('div');
    css(tfHeader, { display: 'flex', justifyContent: 'space-between', alignItems: 'center' });
    const tfLabel = document.createElement('span');
    tfLabel.textContent = 'Transform Controls';
    css(tfLabel, { fontWeight: 'bold', color: '#00e5ff' });
    activeSizeInfo = document.createElement('span');
    css(activeSizeInfo, { fontSize: '10px', color: '#cfd8dc' });
    tfHeader.appendChild(tfLabel);
    tfHeader.appendChild(activeSizeInfo);
    tfBox.appendChild(tfHeader);

    const flipRow = document.createElement('div');
    css(flipRow, { display: 'flex', gap: '4px' });
    const bFH = createButton('⇄ Flip H', '#3949ab', () => flipNodeH(node));
    const bFV = createButton('⇅ Flip V', '#3949ab', () => flipNodeV(node));
    const bRst = createButton('⟲ Reset', '#37474f', () => resetNodeTransform(node, opts.onOpacityChange));
    bFH.style.flex = '1'; bFV.style.flex = '1';
    flipRow.appendChild(bFH);
    flipRow.appendChild(bFV);
    flipRow.appendChild(bRst);
    tfBox.appendChild(flipRow);

    const rotRow = document.createElement('div');
    css(rotRow, { display: 'flex', alignItems: 'center', gap: '3px' });
    const fitRotBtn = (b) => css(b, { flex: '1', minWidth: '0', padding: '4px 0' });
    rotRow.appendChild(fitRotBtn(createButton('-90°', '#4527a0', () => rotateNodeBy(node, -90))));
    rotRow.appendChild(fitRotBtn(createButton('-15°', '#4527a0', () => rotateNodeBy(node, -15))));

    activeAngleInput = document.createElement('input');
    activeAngleInput.type = 'number';
    activeAngleInput.step = '1';
    activeAngleInput.title = 'Rotation angle (degrees)';
    css(activeAngleInput, {
      width: '44px',
      flexShrink: '0',
      height: '26px',
      boxSizing: 'border-box',
      padding: '2px 4px',
      background: '#282b3b',
      color: '#fff',
      border: '1px solid #4e526b',
      borderRadius: '3px',
      fontSize: '11px',
      textAlign: 'center'
    });
    activeAngleInput.oninput = (e) => {
      const v = parseFloat(e.target.value);
      if (!isNaN(v)) setNodeRotation(node, v);
    };
    activeAngleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') activeAngleInput.blur();
    });
    rotRow.appendChild(activeAngleInput);

    rotRow.appendChild(fitRotBtn(createButton('+15°', '#4527a0', () => rotateNodeBy(node, 15))));
    rotRow.appendChild(fitRotBtn(createButton('+90°', '#4527a0', () => rotateNodeBy(node, 90))));
    tfBox.appendChild(rotRow);

    const ratioRow = document.createElement('label');
    css(ratioRow, { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '11px' });
    const ratioChk = document.createElement('input');
    ratioChk.type = 'checkbox';
    ratioChk.checked = floatingRatioLocked;
    ratioChk.onchange = (e) => {
      ratioChk.blur();
      floatingRatioLocked = e.target.checked;
      if (activeTransformer) activeTransformer.keepRatio(getDesiredKeepRatio());
      updateActionHUD();
    };
    const ratioTxt = document.createElement('span');
    ratioTxt.textContent = 'Lock corner aspect ratio (edges always stretch)';
    ratioRow.appendChild(ratioChk);
    ratioRow.appendChild(ratioTxt);
    tfBox.appendChild(ratioRow);

    if (includeOpacity) {
      const opHeader = document.createElement('div');
      css(opHeader, { display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' });
      const opLbl = document.createElement('span');
      opLbl.textContent = 'Opacity:';
      activeOpacityVal = document.createElement('span');
      css(activeOpacityVal, { color: '#00e5ff' });
      opHeader.appendChild(opLbl);
      opHeader.appendChild(activeOpacityVal);
      tfBox.appendChild(opHeader);

      activeOpacitySlider = document.createElement('input');
      activeOpacitySlider.type = 'range';
      activeOpacitySlider.min = '0';
      activeOpacitySlider.max = '100';
      activeOpacitySlider.step = '5';
      css(activeOpacitySlider, { width: '100%', cursor: 'pointer' });
      activeOpacitySlider.oninput = (e) => {
        const pct = parseInt(e.target.value, 10);
        const op = pct / 100;
        node.opacity(op);
        if (typeof opts.onOpacityChange === 'function') opts.onOpacityChange(op);
        redrawNodeLayers(node);
        if (activeOpacityVal) activeOpacityVal.textContent = `${pct}%`;
      };
      const sliderRef = activeOpacitySlider;
      sliderRef.addEventListener('pointerup', () => setTimeout(() => sliderRef.blur(), 0));
      tfBox.appendChild(activeOpacitySlider);
    }

    const nudgeHint = document.createElement('div');
    nudgeHint.textContent = 'Tip: Arrow keys nudge 1px (Shift+Arrow = 10px)';
    css(nudgeHint, { fontSize: '10px', color: '#9fa8da' });
    tfBox.appendChild(nudgeHint);

    syncTransformFlyoutInputs();
    return tfBox;
  }

  function createSharedTransformHudRow(node) {
    return makeRow(
      createButton('⇄ Flip H', '#3949ab', () => flipNodeH(node), 'Mirror horizontally'),
      createButton('⇅ Flip V', '#3949ab', () => flipNodeV(node), 'Mirror vertically'),
      createButton('↺ -90°', '#4527a0', () => rotateNodeBy(node, -90)),
      createButton('↻ +90°', '#4527a0', () => rotateNodeBy(node, 90)),
      createButton(floatingRatioLocked ? '🔒 Ratio' : '🔓 Free', floatingRatioLocked ? '#283593' : '#00695c', () => {
        floatingRatioLocked = !floatingRatioLocked;
        if (activeTransformer) activeTransformer.keepRatio(getDesiredKeepRatio());
        renderToolPanels();
        updateActionHUD();
      }, 'Toggle corner aspect ratio lock (edges always stretch; Shift temporarily inverts)')
    );
  }

  // =========================================================================
  // 4. GUIDES & LOCKABLE PERSPECTIVE TOOLS (COLOR PRESETS + STUDIO FALLBACK)
  // =========================================================================
  const guideStates = {
    thirds: false,
    perspectiveType: 'off', // 'off' | 'triAxis' | 'dualMirrored'
    perspectivePopoverOpen: false
  };

  let thirdsShape = null;

  function updateThirdsGuide() {
    if (!guidesLayer) return;
    if (thirdsShape) { thirdsShape.destroy(); thirdsShape = null; }
    if (!guideStates.thirds) { guidesLayer.batchDraw(); return; }

    thirdsShape = new window.Konva.Shape({
      sceneFunc: (context) => {
        const { width: w, height: h } = getCanvasDimensions();
        const ctx = context._context;
        ctx.save();
        const drawThirds = (strokeColor, lineWidth) => {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = lineWidth;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
          ctx.moveTo((2 * w) / 3, 0); ctx.lineTo((2 * w) / 3, h);
          ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
          ctx.moveTo(0, (2 * h) / 3); ctx.lineTo(w, (2 * h) / 3);
          ctx.stroke();
        };
        drawThirds('rgba(0, 0, 0, 0.75)', 2.5);
        drawThirds('rgba(255, 235, 59, 0.85)', 1.2);
        ctx.restore();
      },
      listening: false
    });
    guidesLayer.add(thirdsShape);
    guidesLayer.batchDraw();
  }

  // --- Perspective 1: Tri-Axis ---
  let triOrigin = null;
  let triAngleRel = 125;
  let triDirection = 'RIGHT';
  let triOriginHandle = null;
  let triAngleHandle = null;
  let triAxisShape = null;

  function bindHandleCursor(handle) {
    handle.on('mouseenter', () => setContentCursor('grab'));
    handle.on('mousedown touchstart', () => setContentCursor('grabbing'));
    handle.on('mouseup touchend', () => setContentCursor('grab'));
    handle.on('mouseleave', () => setContentCursor(''));
  }

  function updateTriAxisGuide() {
    if (!guidesLayer || !actionLayer) return;
    if (triAxisShape) { triAxisShape.destroy(); triAxisShape = null; }
    if (triOriginHandle) { triOriginHandle.destroy(); triOriginHandle = null; }
    if (triAngleHandle) { triAngleHandle.destroy(); triAngleHandle = null; }

    if (guideStates.perspectiveType !== 'triAxis') {
      guidesLayer.batchDraw();
      actionLayer.batchDraw();
      return;
    }

    const { width: w, height: h } = getCanvasDimensions();
    if (!triOrigin) triOrigin = { x: Math.round(w * 0.4), y: Math.round(h * 0.6) };

    const angleHandleDist = 140;
    const getTriCurRad = () => {
      const isRight = (triDirection === 'RIGHT');
      const screenAngleDeg = isRight ? triAngleRel : (180 - triAngleRel);
      return (screenAngleDeg * Math.PI) / 180;
    };

    if (perspectiveEditMode) {
      triOriginHandle = new window.Konva.Circle({
        x: triOrigin.x,
        y: triOrigin.y,
        radius: 9,
        fill: '#00e5ff',
        stroke: '#ffffff',
        strokeWidth: 2,
        hitStrokeWidth: 22,
        draggable: true
      });
      bindHandleCursor(triOriginHandle);
      triOriginHandle.on('dragmove', () => {
        triOrigin.x = Math.round(triOriginHandle.x());
        triOrigin.y = Math.round(triOriginHandle.y());
        if (triAngleHandle) {
          const r = getTriCurRad();
          triAngleHandle.position({
            x: triOrigin.x + Math.cos(r) * angleHandleDist,
            y: triOrigin.y + Math.sin(r) * angleHandleDist
          });
        }
        guidesLayer.batchDraw();
      });
      actionLayer.add(triOriginHandle);

      const initRad = getTriCurRad();
      triAngleHandle = new window.Konva.Circle({
        x: triOrigin.x + Math.cos(initRad) * angleHandleDist,
        y: triOrigin.y + Math.sin(initRad) * angleHandleDist,
        radius: 8,
        fill: '#ff4081',
        stroke: '#ffffff',
        strokeWidth: 2,
        hitStrokeWidth: 22,
        draggable: true
      });
      bindHandleCursor(triAngleHandle);
      triAngleHandle.on('dragmove', () => {
        const dx = triAngleHandle.x() - triOrigin.x;
        const dy = triAngleHandle.y() - triOrigin.y;
        let screenAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
        while (screenAngle < 0) screenAngle += 360;

        const isRight = (triDirection === 'RIGHT');
        triAngleRel = isRight ? screenAngle : (180 - screenAngle);
        while (triAngleRel < 0) triAngleRel += 360;

        const curRad = getTriCurRad();
        triAngleHandle.position({
          x: triOrigin.x + Math.cos(curRad) * angleHandleDist,
          y: triOrigin.y + Math.sin(curRad) * angleHandleDist
        });
        guidesLayer.batchDraw();
      });
      actionLayer.add(triAngleHandle);
    }

    triAxisShape = new window.Konva.Shape({
      sceneFunc: (context) => {
        const dims = getCanvasDimensions();
        const cw = dims.width, ch = dims.height;
        const ctx = context._context;
        ctx.save();
        const x0 = triOrigin.x;
        const y0 = triOrigin.y;
        const rayLen = Math.max(cw, ch) * 4;
        const isRight = (triDirection === 'RIGHT');
        const rad = getTriCurRad();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, 0); ctx.stroke();
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1.8; ctx.stroke();

        const endX2 = isRight ? cw : 0;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(endX2, y0); ctx.stroke();
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + Math.cos(rad) * rayLen, y0 + Math.sin(rad) * rayLen); ctx.stroke();
        ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 1.8; ctx.stroke();

        const badgeDist = 80;
        const bx = x0 + Math.cos(rad) * badgeDist;
        const by = y0 + Math.sin(rad) * badgeDist;
        const angleText = `${Math.abs(Math.round(triAngleRel * 10) / 10)}°`;

        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = 'rgba(16, 18, 28, 0.95)';
        const tm = ctx.measureText(angleText);
        ctx.fillRect(bx - tm.width / 2 - 4, by - 10, tm.width + 8, 18);
        ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 1;
        ctx.strokeRect(bx - tm.width / 2 - 4, by - 10, tm.width + 8, 18);
        ctx.fillStyle = '#ff4081'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(angleText, bx, by - 1);
        ctx.restore();
      },
      listening: false
    });
    guidesLayer.add(triAxisShape);
    guidesLayer.batchDraw();
    actionLayer.batchDraw();
  }

  // --- Perspective 2: Dual-Mirrored ---
  let dualHorizonY = null;
  let dualX1 = null;
  let dualX2 = null;
  let dualAngleRel = 125;
  let dualP1Handle = null;
  let dualP2Handle = null;
  let dualAngleHandleL = null;
  let dualAngleHandleR = null;
  let dualPerspectiveShape = null;

  function updateDualMirroredGuide() {
    if (!guidesLayer || !actionLayer) return;
    if (dualPerspectiveShape) { dualPerspectiveShape.destroy(); dualPerspectiveShape = null; }
    if (dualP1Handle) { dualP1Handle.destroy(); dualP1Handle = null; }
    if (dualP2Handle) { dualP2Handle.destroy(); dualP2Handle = null; }
    if (dualAngleHandleL) { dualAngleHandleL.destroy(); dualAngleHandleL = null; }
    if (dualAngleHandleR) { dualAngleHandleR.destroy(); dualAngleHandleR = null; }

    if (guideStates.perspectiveType !== 'dualMirrored') {
      guidesLayer.batchDraw();
      actionLayer.batchDraw();
      return;
    }

    const { width: w, height: h } = getCanvasDimensions();
    if (dualHorizonY === null) dualHorizonY = Math.round(h * 0.5);
    if (dualX1 === null) dualX1 = Math.round(w * 0.3);
    if (dualX2 === null) dualX2 = Math.round(w * 0.7);

    const angleHandleDist = 130;
    const syncDualHandles = () => {
      const curRadR = ((180 - dualAngleRel) * Math.PI) / 180;
      const curRadL = (dualAngleRel * Math.PI) / 180;
      if (dualAngleHandleR) {
        dualAngleHandleR.position({
          x: dualX2 + Math.cos(curRadR) * angleHandleDist,
          y: dualHorizonY + Math.sin(curRadR) * angleHandleDist
        });
      }
      if (dualAngleHandleL) {
        dualAngleHandleL.position({
          x: dualX1 + Math.cos(curRadL) * angleHandleDist,
          y: dualHorizonY + Math.sin(curRadL) * angleHandleDist
        });
      }
    };

    if (perspectiveEditMode) {
      dualP1Handle = new window.Konva.Circle({
        x: dualX1, y: dualHorizonY, radius: 9,
        fill: '#00e5ff', stroke: '#ffffff', strokeWidth: 2,
        hitStrokeWidth: 22, draggable: true
      });
      bindHandleCursor(dualP1Handle);
      dualP1Handle.on('dragmove', () => {
        dualX1 = Math.round(dualP1Handle.x());
        dualHorizonY = Math.round(dualP1Handle.y());
        if (dualP2Handle) dualP2Handle.y(dualHorizonY);
        syncDualHandles();
        guidesLayer.batchDraw();
      });
      actionLayer.add(dualP1Handle);

      dualP2Handle = new window.Konva.Circle({
        x: dualX2, y: dualHorizonY, radius: 9,
        fill: '#00e5ff', stroke: '#ffffff', strokeWidth: 2,
        hitStrokeWidth: 22, draggable: true
      });
      bindHandleCursor(dualP2Handle);
      dualP2Handle.on('dragmove', () => {
        dualX2 = Math.round(dualP2Handle.x());
        dualHorizonY = Math.round(dualP2Handle.y());
        if (dualP1Handle) dualP1Handle.y(dualHorizonY);
        syncDualHandles();
        guidesLayer.batchDraw();
      });
      actionLayer.add(dualP2Handle);

      const initRadL = (dualAngleRel * Math.PI) / 180;
      dualAngleHandleL = new window.Konva.Circle({
        x: dualX1 + Math.cos(initRadL) * angleHandleDist,
        y: dualHorizonY + Math.sin(initRadL) * angleHandleDist,
        radius: 8, fill: '#ff4081', stroke: '#ffffff', strokeWidth: 2,
        hitStrokeWidth: 22, draggable: true
      });
      bindHandleCursor(dualAngleHandleL);
      dualAngleHandleL.on('dragmove', () => {
        const dx = dualAngleHandleL.x() - dualX1;
        const dy = dualAngleHandleL.y() - dualHorizonY;
        let angleL = (Math.atan2(dy, dx) * 180) / Math.PI;
        while (angleL < 0) angleL += 360;
        dualAngleRel = angleL;
        syncDualHandles();
        guidesLayer.batchDraw();
      });
      actionLayer.add(dualAngleHandleL);

      const initRadR = ((180 - dualAngleRel) * Math.PI) / 180;
      dualAngleHandleR = new window.Konva.Circle({
        x: dualX2 + Math.cos(initRadR) * angleHandleDist,
        y: dualHorizonY + Math.sin(initRadR) * angleHandleDist,
        radius: 8, fill: '#ff4081', stroke: '#ffffff', strokeWidth: 2,
        hitStrokeWidth: 22, draggable: true
      });
      bindHandleCursor(dualAngleHandleR);
      dualAngleHandleR.on('dragmove', () => {
        const dx = dualAngleHandleR.x() - dualX2;
        const dy = dualAngleHandleR.y() - dualHorizonY;
        let angleR = (Math.atan2(dy, dx) * 180) / Math.PI;
        while (angleR < 0) angleR += 360;
        dualAngleRel = (180 - angleR + 360) % 360;
        syncDualHandles();
        guidesLayer.batchDraw();
      });
      actionLayer.add(dualAngleHandleR);
    }

    dualPerspectiveShape = new window.Konva.Shape({
      sceneFunc: (context) => {
        const dims = getCanvasDimensions();
        const ctx = context._context;
        ctx.save();
        const rayLen = Math.max(dims.width, dims.height) * 4;
        const radR = ((180 - dualAngleRel) * Math.PI) / 180;
        const radL = (dualAngleRel * Math.PI) / 180;

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(dualX1, dualHorizonY); ctx.lineTo(dualX2, dualHorizonY); ctx.stroke();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(dualX1, dualHorizonY); ctx.lineTo(dualX1, 0); ctx.stroke();
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(dualX2, dualHorizonY); ctx.lineTo(dualX2, 0); ctx.stroke();
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(dualX1, dualHorizonY); ctx.lineTo(dualX1 + Math.cos(radL) * rayLen, dualHorizonY + Math.sin(radL) * rayLen); ctx.stroke();
        ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(dualX2, dualHorizonY); ctx.lineTo(dualX2 + Math.cos(radR) * rayLen, dualHorizonY + Math.sin(radR) * rayLen); ctx.stroke();
        ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 1.8; ctx.stroke();

        const badgeDist = 80;
        const drawBadge = (bx, by, text) => {
          ctx.font = 'bold 11px sans-serif';
          ctx.fillStyle = 'rgba(16, 18, 28, 0.95)';
          const tm = ctx.measureText(text);
          ctx.fillRect(bx - tm.width / 2 - 4, by - 10, tm.width + 8, 18);
          ctx.strokeStyle = '#ff4081'; ctx.lineWidth = 1;
          ctx.strokeRect(bx - tm.width / 2 - 4, by - 10, tm.width + 8, 18);
          ctx.fillStyle = '#ff4081'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(text, bx, by - 1);
        };

        const angleText = `${Math.abs(Math.round(dualAngleRel * 10) / 10)}°`;
        drawBadge(dualX2 + Math.cos(radR) * badgeDist, dualHorizonY + Math.sin(radR) * badgeDist, angleText);
        drawBadge(dualX1 + Math.cos(radL) * badgeDist, dualHorizonY + Math.sin(radL) * badgeDist, angleText);
        ctx.restore();
      },
      listening: false
    });
    guidesLayer.add(dualPerspectiveShape);
    guidesLayer.batchDraw();
    actionLayer.batchDraw();
  }

  // --- Ruler Measurement ---
  let rulerPoints = null;
  let rulerDrawing = false;
  let rulerPersistentShape = null;

  function updateRulerShape() {
    if (!guidesLayer) return;
    if (rulerPersistentShape) { rulerPersistentShape.destroy(); rulerPersistentShape = null; }
    if (!rulerPoints || !rulerPoints.p1 || !rulerPoints.p2) {
      guidesLayer.batchDraw();
      updateGuideButtons();
      return;
    }

    rulerPersistentShape = new window.Konva.Shape({
      sceneFunc: (context) => {
        const ctx = context._context;
        const { p1, p2 } = rulerPoints;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

        ctx.save();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; ctx.lineWidth = 3.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1.8; ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(p1.x, p1.y, 4, 0, Math.PI * 2); ctx.arc(p2.x, p2.y, 4, 0, Math.PI * 2); ctx.fill();

        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const label = `${Math.round(dist)} px (${Math.round(angle)}°)`;

        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = 'rgba(16, 18, 28, 0.95)';
        const tm = ctx.measureText(label);
        ctx.fillRect(midX - tm.width / 2 - 5, midY - 15, tm.width + 10, 20);
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 1; ctx.setLineDash([]);
        ctx.strokeRect(midX - tm.width / 2 - 5, midY - 15, tm.width + 10, 20);
        ctx.fillStyle = '#00e5ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, midX, midY - 5);
        ctx.restore();
      },
      listening: false
    });
    guidesLayer.add(rulerPersistentShape);
    guidesLayer.batchDraw();
    updateGuideButtons();
  }

  function clearRuler() {
    rulerPoints = null;
    rulerDrawing = false;
    updateRulerShape();
  }

  function setPerspectiveEditMode(unlocked) {
    perspectiveEditMode = !!unlocked && guideStates.perspectiveType !== 'off';
    initLayers();
    updateTriAxisGuide();
    updateDualMirroredGuide();
    syncCanvasIsolation();
    renderPerspectivePopover();
    updateGuideButtons();
    updateSuiteStatusBadge();
  }

  function openPerspectivePopover() {
    if (currentActiveTool !== 'NONE') {
      if (!switchTool('NONE')) return;
    }
    guideStates.perspectivePopoverOpen = true;
    perspectiveEditMode = (guideStates.perspectiveType !== 'off');
    initLayers();
    updateTriAxisGuide();
    updateDualMirroredGuide();
    syncCanvasIsolation();
    renderPerspectivePopover();
    updateGuideButtons();
    updateSuiteStatusBadge();
  }

  function closeAndLockPerspectivePopover() {
    guideStates.perspectivePopoverOpen = false;
    perspectiveEditMode = false;
    updateTriAxisGuide();
    updateDualMirroredGuide();
    syncCanvasIsolation();
    renderPerspectivePopover();
    updateGuideButtons();
    updateSuiteStatusBadge();
  }

  // Guides Controls Bar (mounts inside Color Presets panel if present, else Creative Studio menu)
  const guidesBar = document.createElement('div');
  guidesBar.id = 'nai-studio-guides-bar';
  guidesBar.setAttribute(PANEL_ATTR, 'guides');
  css(guidesBar, {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px',
    paddingTop: '6px',
    borderTop: '1px solid #3a3e55'
  });

  const guidesLabel = document.createElement('span');
  guidesLabel.textContent = 'Guides:';
  css(guidesLabel, { fontWeight: 'bold', fontSize: '11px', color: '#e0e0e6' });

  function createGuideBtn(title, iconText, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = title;
    btn.textContent = iconText;
    btn.className = 'nai-cs-btn';
    keepCanvasFocus(btn);
    css(btn, {
      padding: '0 8px',
      height: '26px',
      minWidth: '28px',
      fontSize: '11px',
      fontWeight: 'bold',
      color: '#e0e0e6',
      backgroundColor: '#282b3b',
      border: '1px solid #4e526b',
      borderRadius: '3px',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      whiteSpace: 'nowrap'
    });
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
    return btn;
  }

  const tbThirdsBtn = createGuideBtn('Toggle Rule of Thirds Grid (Visual Only)', '#️⃣', () => {
    initLayers();
    guideStates.thirds = !guideStates.thirds;
    updateThirdsGuide();
    updateGuideButtons();
  });

  const tbRulerBtn = createGuideBtn('Measure Distance (Click & Drag; Click again or Esc to return to brush)', '📏', () => {
    if (currentActiveTool === 'RULER_DRAW') {
      switchTool('NONE');
    } else {
      switchTool('RULER_DRAW');
    }
  });

  const tbRulerClearBtn = createGuideBtn('Clear Ruler Measurement', '×', clearRuler);
  css(tbRulerClearBtn, { display: 'none', padding: '0 6px', color: '#ff8a80' });

  const tbPerspBtn = createGuideBtn('Perspective Guides (Open to Unlock & Edit Handles)', '📐', () => {
    if (guideStates.perspectivePopoverOpen) {
      closeAndLockPerspectivePopover();
    } else {
      openPerspectivePopover();
    }
  });

  guidesBar.appendChild(guidesLabel);
  guidesBar.appendChild(tbThirdsBtn);
  guidesBar.appendChild(tbRulerBtn);
  guidesBar.appendChild(tbRulerClearBtn);
  guidesBar.appendChild(tbPerspBtn);

  function updateGuideButtons() {
    tbThirdsBtn.style.backgroundColor = guideStates.thirds ? '#3e4880' : '#282b3b';
    tbThirdsBtn.style.color = guideStates.thirds ? '#00e5ff' : '#e0e0e6';

    const rulerActive = (currentActiveTool === 'RULER_DRAW');
    tbRulerBtn.style.backgroundColor = rulerActive ? '#00e5ff' : (rulerPoints ? '#3e4880' : '#282b3b');
    tbRulerBtn.style.color = rulerActive ? '#000' : (rulerPoints ? '#00e5ff' : '#e0e0e6');
    tbRulerClearBtn.style.display = rulerPoints ? 'inline-flex' : 'none';

    if (perspectiveEditMode) {
      tbPerspBtn.style.backgroundColor = '#ffb74d';
      tbPerspBtn.style.color = '#171926';
      tbPerspBtn.textContent = '📐 🔓';
    } else if (guideStates.perspectiveType !== 'off') {
      tbPerspBtn.style.backgroundColor = '#3e4880';
      tbPerspBtn.style.color = '#00e5ff';
      tbPerspBtn.textContent = '📐 🔒';
    } else {
      tbPerspBtn.style.backgroundColor = guideStates.perspectivePopoverOpen ? '#3e4880' : '#282b3b';
      tbPerspBtn.style.color = guideStates.perspectivePopoverOpen ? '#00e5ff' : '#e0e0e6';
      tbPerspBtn.textContent = '📐';
    }
  }

  function mountGuidesControls() {
    const colorPanel = document.getElementById('nai-tweaks-panel');
    if (colorPanel) {
      // Mount inside Color Presets' body (child index 1, below Sets row, avoiding header drag handler)
      const colorBody = colorPanel.children[1] || colorPanel;
      if (guidesBar.parentElement !== colorBody) {
        colorBody.appendChild(guidesBar);
      }
    } else if (guidesBar.parentElement !== unfoldMenu) {
      // Fall back to Creative Studio menu when Color Presets script is not running
      unfoldMenu.insertBefore(guidesBar, configFlyout);
    }
  }

  // Perspective Popover Modal
  const perspPopover = document.createElement('div');
  perspPopover.id = 'nai-persp-modal-card';
  perspPopover.setAttribute(PANEL_ATTR, 'persp-popover');
  css(perspPopover, {
    position: 'fixed',
    zIndex: '100000',
    display: 'none',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px 14px',
    backgroundColor: '#171926',
    border: '1px solid #2e334d',
    borderRadius: '6px',
    boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
    minWidth: '245px',
    fontSize: '12px',
    color: '#e2e4ec',
    fontFamily: 'sans-serif'
  });
  stopKeysWhileTyping(perspPopover);
  document.body.appendChild(perspPopover);

  function updatePopoverPosition() {
    if (!perspPopover || perspPopover.style.display === 'none') return;
    const btnRect = tbPerspBtn.getBoundingClientRect();
    if (!btnRect.width && !btnRect.height) return;
    let top = btnRect.bottom + 6;
    let left = btnRect.left;
    const popH = perspPopover.offsetHeight || 240;
    const popW = perspPopover.offsetWidth || 245;

    if (top + popH > window.innerHeight - 10) top = btnRect.top - popH - 6;
    if (left + popW > window.innerWidth - 10) left = window.innerWidth - popW - 10;

    perspPopover.style.top = `${Math.max(10, Math.round(top))}px`;
    perspPopover.style.left = `${Math.max(10, Math.round(left))}px`;
  }

  function createModalBtn(text, bg, onClick) {
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.type = 'button';
    btn.className = 'nai-cs-btn';
    keepCanvasFocus(btn);
    css(btn, {
      padding: '4px 9px',
      fontSize: '11px',
      fontWeight: 'bold',
      color: '#d0d4e4',
      backgroundColor: bg || '#25293d',
      border: '1px solid #3c4262',
      borderRadius: '4px',
      cursor: 'pointer',
      whiteSpace: 'nowrap'
    });
    btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
    return btn;
  }

  function renderPerspectivePopover() {
    perspPopover.innerHTML = '';
    if (!guideStates.perspectivePopoverOpen) {
      perspPopover.style.display = 'none';
      return;
    }
    perspPopover.style.display = 'flex';

    const header = document.createElement('div');
    css(header, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderBottom: '1px solid #2a2e45',
      paddingBottom: '6px'
    });
    const hTitle = document.createElement('span');
    hTitle.textContent = 'Perspective Guides';
    css(hTitle, { fontSize: '13px', fontWeight: 'bold', color: '#00e5ff' });

    const lockToggle = createModalBtn(
      perspectiveEditMode ? '🔓 Unlocked (Editing)' : '🔒 Locked (Draw Mode)',
      perspectiveEditMode ? '#8a5a00' : '#1b5e20',
      () => {
        if (guideStates.perspectiveType === 'off') return;
        setPerspectiveEditMode(!perspectiveEditMode);
      }
    );
    lockToggle.style.color = '#ffffff';
    if (guideStates.perspectiveType === 'off') {
      lockToggle.style.opacity = '0.5';
      lockToggle.style.cursor = 'not-allowed';
    }
    header.appendChild(hTitle);
    header.appendChild(lockToggle);
    perspPopover.appendChild(header);

    const statusNote = document.createElement('div');
    statusNote.textContent = perspectiveEditMode
      ? 'Drag cyan/pink circles to adjust. Canvas drawing is paused until locked.'
      : 'Handles locked — guide lines stay visible while you draw normally.';
    css(statusNote, { fontSize: '10px', color: perspectiveEditMode ? '#ffcc80' : '#a5d6a7', lineHeight: '1.35' });
    perspPopover.appendChild(statusNote);

    const modeRow = document.createElement('div');
    css(modeRow, { display: 'flex', gap: '4px' });

    const createModeBtn = (label, modeKey) => {
      const active = (guideStates.perspectiveType === modeKey);
      const btn = createModalBtn(label, active ? '#3e4880' : '#25293d', () => {
        guideStates.perspectiveType = modeKey;
        setPerspectiveEditMode(modeKey !== 'off');
      });
      if (active) btn.style.color = '#00e5ff';
      btn.style.flex = '1';
      return btn;
    };

    modeRow.appendChild(createModeBtn('Off', 'off'));
    modeRow.appendChild(createModeBtn('Tri-Axis', 'triAxis'));
    modeRow.appendChild(createModeBtn('Dual-Mirror', 'dualMirrored'));
    perspPopover.appendChild(modeRow);

    if (guideStates.perspectiveType === 'triAxis') {
      const flipBtn = createModalBtn(`↔️ Flip Axis (${triDirection})`, '#25293d', () => {
        triDirection = (triDirection === 'RIGHT') ? 'LEFT' : 'RIGHT';
        updateTriAxisGuide();
        renderPerspectivePopover();
      });
      perspPopover.appendChild(flipBtn);

      const stepRow = document.createElement('div');
      css(stepRow, { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '3px' });
      [
        ['-5°', () => { triAngleRel = (triAngleRel - 5 + 360) % 360; updateTriAxisGuide(); }],
        ['-1°', () => { triAngleRel = (triAngleRel - 1 + 360) % 360; updateTriAxisGuide(); }],
        ['125°', () => { triAngleRel = 125; updateTriAxisGuide(); }],
        ['+1°', () => { triAngleRel = (triAngleRel + 1) % 360; updateTriAxisGuide(); }],
        ['+5°', () => { triAngleRel = (triAngleRel + 5) % 360; updateTriAxisGuide(); }]
      ].forEach(([lbl, fn]) => {
        const b = createModalBtn(lbl, '#25293d', fn);
        b.style.flex = '1';
        stepRow.appendChild(b);
      });
      perspPopover.appendChild(stepRow);
    } else if (guideStates.perspectiveType === 'dualMirrored') {
      const stepRow = document.createElement('div');
      css(stepRow, { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '3px' });
      [
        ['-5°', () => { dualAngleRel = (dualAngleRel - 5 + 360) % 360; updateDualMirroredGuide(); }],
        ['-1°', () => { dualAngleRel = (dualAngleRel - 1 + 360) % 360; updateDualMirroredGuide(); }],
        ['125°', () => { dualAngleRel = 125; updateDualMirroredGuide(); }],
        ['+1°', () => { dualAngleRel = (dualAngleRel + 1) % 360; updateDualMirroredGuide(); }],
        ['+5°', () => { dualAngleRel = (dualAngleRel + 5) % 360; updateDualMirroredGuide(); }]
      ].forEach(([lbl, fn]) => {
        const b = createModalBtn(lbl, '#25293d', fn);
        b.style.flex = '1';
        stepRow.appendChild(b);
      });
      perspPopover.appendChild(stepRow);
    }

    const footer = document.createElement('div');
    css(footer, {
      display: 'flex',
      justifyContent: 'flex-end',
      borderTop: '1px solid #2a2e45',
      paddingTop: '6px',
      marginTop: '2px'
    });
    const closeBtn = createModalBtn('🔒 Lock & Draw', '#2e7d32', closeAndLockPerspectivePopover);
    closeBtn.style.color = '#ffffff';
    footer.appendChild(closeBtn);
    perspPopover.appendChild(footer);

    updatePopoverPosition();
  }

  // =========================================================================
  // 5. STICKY ACTION HUD & SUITE SIDEBAR UI
  // =========================================================================
  let actionHud = null;
  function createActionHUD() {
    if (actionHud) return actionHud;
    actionHud = document.createElement('div');
    actionHud.id = 'nai-suite-action-hud';
    actionHud.setAttribute(PANEL_ATTR, 'hud');
    css(actionHud, {
      position: 'fixed',
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '6px',
      padding: '7px 9px',
      backgroundColor: 'rgba(16, 18, 28, 0.96)',
      border: '1px solid #00e5ff',
      borderRadius: '8px',
      boxShadow: '0 4px 18px rgba(0,0,0,0.65)',
      zIndex: '100000',
      fontSize: '11px',
      color: '#fff',
      maxWidth: 'calc(100vw - 16px)',
      boxSizing: 'border-box'
    });
    document.body.appendChild(actionHud);
    return actionHud;
  }

  function updateActionHUD() {
    const hud = createActionHUD();
    hud.innerHTML = '';

    const def = getActiveToolDef();
    if (!def || typeof def.renderHud !== 'function') {
      hud.style.display = 'none';
      return;
    }

    const show = def.renderHud(hud);
    if (!show) {
      hud.style.display = 'none';
      return;
    }
    hud.style.display = 'flex';
    updateActionHudPosition();
  }

  function updateActionHudPosition() {
    const hud = createActionHUD();
    if (!hud || hud.style.display === 'none') return;
    const stage = getStage();
    if (!stage) return;

    const content = stage.getContent?.() || stage.container();
    if (!content) return;
    const contentRect = content.getBoundingClientRect();

    let targetX = contentRect.left + contentRect.width / 2;
    let targetY = contentRect.bottom - 52;

    const def = getActiveToolDef();
    const anchor = def && typeof def.getHudAnchor === 'function' ? def.getHudAnchor() : null;

    if (anchor && typeof anchor.getClientRect === 'function' && anchor.getLayer()) {
      const box = anchor.getClientRect();
      targetX = contentRect.left + box.x + box.width / 2;
      targetY = contentRect.top + box.y + box.height + 14;
    } else if (anchor && typeof anchor.x === 'number' && typeof anchor.y === 'number') {
      const scale = stage.scaleX() || 1;
      const stagePos = stage.position();
      targetX = contentRect.left + stagePos.x + anchor.x * scale;
      targetY = contentRect.top + stagePos.y + anchor.y * scale + 14;
    }

    const hudW = hud.offsetWidth || 280;
    const hudH = hud.offsetHeight || 50;
    const clampedX = Math.max(hudW / 2 + 8, Math.min(window.innerWidth - hudW / 2 - 8, targetX));
    let clampedY = targetY;
    if (clampedY + hudH + 8 > window.innerHeight) {
      clampedY = Math.max(10, window.innerHeight - hudH - 12);
    }
    clampedY = Math.max(10, clampedY);

    hud.style.left = `${Math.round(clampedX)}px`;
    hud.style.top = `${Math.round(clampedY)}px`;
    hud.style.transform = 'translateX(-50%)';
  }

  // Suite Sidebar
  const SUITE_POS_KEY = 'nai_studio_suite_pos_v1';
  const SUITE_OPEN_KEY = 'nai_studio_suite_open_v1';
  let isSuiteOpen = lsGet(SUITE_OPEN_KEY) === '1';

  const suiteContainer = document.createElement('div');
  suiteContainer.id = 'nai-suite-sidebar';
  suiteContainer.setAttribute(PANEL_ATTR, 'sidebar');
  css(suiteContainer, {
    position: 'fixed',
    left: '16px',
    top: '90px',
    zIndex: '99999',
    display: 'none',
    flexDirection: 'column',
    gap: '4px',
    fontFamily: 'sans-serif',
    maxWidth: 'calc(100vw - 16px)'
  });
  stopKeysWhileTyping(suiteContainer);

  const suiteHeader = document.createElement('div');
  css(suiteHeader, { display: 'flex', alignItems: 'center', gap: '4px', userSelect: 'none' });

  const dragGrip = document.createElement('span');
  dragGrip.textContent = '⋮⋮';
  dragGrip.title = 'Drag to move Creative Studio bar';
  css(dragGrip, {
    padding: '7px 5px',
    fontSize: '12px',
    fontWeight: 'bold',
    color: '#8e95b5',
    backgroundColor: '#1e202e',
    border: '1px solid #3c4058',
    borderRadius: '5px',
    cursor: 'move',
    touchAction: 'none'
  });

  const mainToggleBtn = document.createElement('button');
  mainToggleBtn.textContent = isSuiteOpen ? '🛠️ Suite ▴' : '🛠️ Suite ▾';
  mainToggleBtn.type = 'button';
  mainToggleBtn.className = 'nai-cs-btn';
  mainToggleBtn.title = 'Show / hide Creative Studio tools';
  keepCanvasFocus(mainToggleBtn);
  css(mainToggleBtn, {
    padding: '7px 11px',
    fontSize: '12px',
    fontWeight: 'bold',
    color: '#ffffff',
    backgroundColor: '#1e202e',
    border: '1px solid #00e5ff',
    borderRadius: '5px',
    cursor: 'pointer',
    boxShadow: '0 4px 14px rgba(0,0,0,0.5)'
  });
  mainToggleBtn.onclick = () => {
    isSuiteOpen = !isSuiteOpen;
    lsSet(SUITE_OPEN_KEY, isSuiteOpen ? '1' : '0');
    mainToggleBtn.textContent = isSuiteOpen ? '🛠️ Suite ▴' : '🛠️ Suite ▾';
    unfoldMenu.style.display = isSuiteOpen ? 'flex' : 'none';
    applySuitePos();
  };

  const exitToolQuickBtn = document.createElement('button');
  exitToolQuickBtn.type = 'button';
  exitToolQuickBtn.className = 'nai-cs-btn';
  keepCanvasFocus(exitToolQuickBtn);
  exitToolQuickBtn.title = 'Exit active tool and return to NovelAI brush (Esc)';
  css(exitToolQuickBtn, {
    display: 'none',
    padding: '7px 8px',
    fontSize: '11px',
    fontWeight: 'bold',
    color: '#171926',
    backgroundColor: '#ffb74d',
    border: '1px solid #ffe0b2',
    borderRadius: '5px',
    cursor: 'pointer'
  });
  exitToolQuickBtn.onclick = () => {
    if (perspectiveEditMode) {
      closeAndLockPerspectivePopover();
    } else {
      switchTool('NONE');
    }
  };

  suiteHeader.appendChild(dragGrip);
  suiteHeader.appendChild(mainToggleBtn);
  suiteHeader.appendChild(exitToolQuickBtn);
  suiteContainer.appendChild(suiteHeader);

  function updateSuiteStatusBadge() {
    if (perspectiveEditMode) {
      exitToolQuickBtn.style.display = 'inline-block';
      exitToolQuickBtn.textContent = '🔓 Lock Handles';
      exitToolQuickBtn.style.backgroundColor = '#ffb74d';
    } else if (currentActiveTool !== 'NONE') {
      exitToolQuickBtn.style.display = 'inline-block';
      exitToolQuickBtn.textContent = '🖌️ Back to Brush';
      exitToolQuickBtn.style.backgroundColor = '#00e5ff';
    } else {
      exitToolQuickBtn.style.display = 'none';
    }
  }

  let suitePos = null;
  try { suitePos = JSON.parse(lsGet(SUITE_POS_KEY) || 'null'); } catch (e) { suitePos = null; }
  if (!suitePos || typeof suitePos.left !== 'number' || typeof suitePos.top !== 'number') {
    suitePos = { left: 16, top: 90 };
  }

  function applySuitePos() {
    const w = suiteContainer.offsetWidth || 140;
    const h = suiteContainer.offsetHeight || 40;
    const left = Math.max(4, Math.min(Math.max(4, window.innerWidth - w - 4), suitePos.left));
    const top = Math.max(4, Math.min(Math.max(4, window.innerHeight - h - 4), suitePos.top));
    suiteContainer.style.left = left + 'px';
    suiteContainer.style.top = top + 'px';
  }

  (function enableSuiteDrag() {
    let dragging = false, offX = 0, offY = 0;
    dragGrip.addEventListener('pointerdown', (e) => {
      dragging = true;
      const r = suiteContainer.getBoundingClientRect();
      offX = e.clientX - r.left;
      offY = e.clientY - r.top;
      try { dragGrip.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    dragGrip.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      suitePos = { left: e.clientX - offX, top: e.clientY - offY };
      applySuitePos();
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      try { dragGrip.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      const r = suiteContainer.getBoundingClientRect();
      suitePos = { left: Math.round(r.left), top: Math.round(r.top) };
      lsSet(SUITE_POS_KEY, JSON.stringify(suitePos));
    };
    dragGrip.addEventListener('pointerup', end);
    dragGrip.addEventListener('pointercancel', end);
  })();

  window.addEventListener('resize', () => {
    if (suiteContainer.style.display !== 'none') applySuitePos();
    if (guideStates.perspectivePopoverOpen) updatePopoverPosition();
    updateActionHudPosition();
  });

  const unfoldMenu = document.createElement('div');
  css(unfoldMenu, {
    display: isSuiteOpen ? 'flex' : 'none',
    flexDirection: 'column',
    gap: '4px',
    padding: '6px',
    backgroundColor: 'rgba(20, 22, 34, 0.96)',
    border: '1px solid #3c4058',
    borderRadius: '5px',
    boxShadow: '0 6px 18px rgba(0,0,0,0.65)'
  });

  const toolButtonsRow = document.createElement('div');
  css(toolButtonsRow, { display: 'flex', flexDirection: 'column', gap: '4px' });
  unfoldMenu.appendChild(toolButtonsRow);

  const configFlyout = document.createElement('div');
  configFlyout.id = 'nai-suite-flyout';
  css(configFlyout, {
    display: 'none',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px 10px',
    backgroundColor: 'rgba(16, 18, 28, 0.98)',
    border: '1px solid #00e5ff',
    borderRadius: '5px',
    width: '256px',
    maxHeight: '72vh',
    overflowY: 'auto',
    fontSize: '11px',
    color: '#e0e0e6',
    boxSizing: 'border-box'
  });

  unfoldMenu.appendChild(configFlyout);
  suiteContainer.appendChild(unfoldMenu);

  function rebuildToolMenuButtons() {
    toolButtonsRow.innerHTML = '';
    toolButtonsRow.clear?.();
    toolMenuButtons.clear();

    const sorted = Array.from(registeredTools.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    sorted.forEach((def) => {
      const btn = document.createElement('button');
      btn.id = `nai-menu-tool-${def.id.toLowerCase()}`;
      btn.textContent = def.label;
      btn.type = 'button';
      btn.className = 'nai-cs-btn';
      if (def.description) btn.title = def.description;
      keepCanvasFocus(btn);
      css(btn, {
        padding: '6px 10px',
        fontSize: '11px',
        fontWeight: 'bold',
        color: '#e0e0e6',
        backgroundColor: '#282b3b',
        border: '1px solid #4e526b',
        borderRadius: '4px',
        cursor: 'pointer',
        textAlign: 'left'
      });
      btn.onclick = () => switchTool(def.id);
      toolButtonsRow.appendChild(btn);
      toolMenuButtons.set(def.id, btn);
    });
    updateMenuButtons();
  }

  function updateMenuButtons() {
    toolMenuButtons.forEach((btn, id) => {
      const active = (currentActiveTool === id);
      btn.style.backgroundColor = active ? '#00e5ff' : '#282b3b';
      btn.style.color = active ? '#000' : '#e0e0e6';
      btn.setAttribute('aria-pressed', String(active));
    });
    mainToggleBtn.style.borderWidth = (currentActiveTool !== 'NONE') ? '2px' : '1px';
  }

  let lastPanelToolId = null;
  function renderToolPanels() {
    // Keep the scroll position when the same tool re-renders its panel (e.g. after a toggle)
    const keepScroll = (lastPanelToolId === currentActiveTool) ? configFlyout.scrollTop : 0;
    lastPanelToolId = currentActiveTool;
    configFlyout.innerHTML = '';
    clearTransformFlyoutRefs();

    const def = getActiveToolDef();
    if (!def || typeof def.renderPanel !== 'function') {
      configFlyout.style.display = 'none';
      return;
    }

    configFlyout.style.display = 'flex';
    def.renderPanel(configFlyout);
    configFlyout.scrollTop = keepScroll;
  }

  function switchTool(toolName, force = false) {
    const nextTool = (currentActiveTool === toolName) ? 'NONE' : toolName;
    const prevDef = getActiveToolDef();

    if (!force && prevDef && nextTool !== currentActiveTool &&
        typeof prevDef.hasUncommittedWork === 'function' && prevDef.hasUncommittedWork()) {
      if (!window.confirm('Discard your current uncommitted selection / object?')) {
        return false;
      }
    }

    if (nextTool !== 'NONE' && (perspectiveEditMode || guideStates.perspectivePopoverOpen)) {
      guideStates.perspectivePopoverOpen = false;
      perspectiveEditMode = false;
      updateTriAxisGuide();
      updateDualMirroredGuide();
      renderPerspectivePopover();
    }

    if (prevDef && typeof prevDef.onDeactivate === 'function') {
      prevDef.onDeactivate();
    }
    rulerDrawing = false;

    currentActiveTool = nextTool;
    initLayers();

    const nextDef = getActiveToolDef();
    if (nextDef && typeof nextDef.onActivate === 'function') {
      nextDef.onActivate();
    }

    syncCanvasIsolation();
    renderToolPanels();
    updateActionHUD();
    updateMenuButtons();
    updateGuideButtons();
    updateSuiteStatusBadge();
    getStage()?.batchDraw();
    return true;
  }

  function registerTool(toolDef) {
    if (!toolDef || !toolDef.id) throw new Error('Tool definition requires an id.');
    registeredTools.set(toolDef.id, toolDef);
    rebuildToolMenuButtons();
    if (currentActiveTool === toolDef.id) {
      renderToolPanels();
      updateActionHUD();
    }
  }

  // =========================================================================
  // 6. BUILT-IN MODULE: CUT, COPY, PASTE, POLYGON SELECTION & STAMP MANAGER
  // =========================================================================

  let cutSelectionMode = 'RECT'; // 'RECT' | 'POLYGON'
  let cutToolMode = 'IDLE'; // 'IDLE' | 'SELECTING' | 'ADJUSTING_BOX' | 'DRAWING_POLY' | 'ADJUSTING_POLY' | 'FLOATING_TRANSFORM'
  let cutSelectionRect = null;
  let cutStartPos = null;
  let cutFloatingNode = null;
  let cutBackup = null;

  let polyPoints = [];
  let polyHoverPos = null;
  let polyPreviewShape = null;
  let polyHandles = [];

  // ---- Stamp Library: IndexedDB storage (large capacity), folders & favourites ----
  // Stamps used to live in localStorage (~5 MB total). They now go to IndexedDB,
  // which holds hundreds of stamps; old stamps are migrated automatically.
  const STAMPS_KEY = 'nai_studio_stamps_v1';     // legacy localStorage store (migrated, then removed)
  const STAMP_UI_KEY = 'nai_studio_stamp_ui_v1';
  const STAMP_DB = 'nai-creative-studio';
  const STAMP_STORE = 'stamps';
  const F_ALL = '__all', F_FAV = '__fav', F_UNFILED = '__unfiled';

  let stampCache = [];       // records: { id, name, folder, favorite, width, height, createdAt, thumb, blob? | dataUrl? }
  let stampsReady = false;
  let stampBackend = 'idb';  // 'idb' | 'ls'
  const stampUi = { folder: F_ALL, sort: 'new', folders: [], query: '', selectedId: null };
  try {
    const savedUi = JSON.parse(lsGet(STAMP_UI_KEY) || '{}');
    if (typeof savedUi.folder === 'string') stampUi.folder = savedUi.folder;
    if (savedUi.sort === 'new' || savedUi.sort === 'name') stampUi.sort = savedUi.sort;
    if (Array.isArray(savedUi.folders)) stampUi.folders = savedUi.folders.filter(f => typeof f === 'string' && f);
  } catch (e) { /* ignore */ }

  function saveStampUi() {
    lsSet(STAMP_UI_KEY, JSON.stringify({ folder: stampUi.folder, sort: stampUi.sort, folders: stampUi.folders }));
  }

  let stampDbPromise = null;
  function openStampDb() {
    if (stampDbPromise) return stampDbPromise;
    stampDbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(STAMP_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STAMP_STORE)) db.createObjectStore(STAMP_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return stampDbPromise;
  }

  function idbRequest(mode, fn) {
    return openStampDb().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(STAMP_STORE, mode);
      const req = fn(tx.objectStore(STAMP_STORE));
      let result;
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    }));
  }

  function dataUrlToBlob(dataUrl) {
    const [head, body] = String(dataUrl).split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
    const bin = atob(body || '');
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  function loadImageFromDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image failed to load'));
      img.src = dataUrl;
    });
  }

  // Returns something drawable (ImageBitmap or HTMLImageElement) for a stamp record.
  function decodeStampImage(rec) {
    if (rec.blob && typeof createImageBitmap === 'function') return createImageBitmap(rec.blob);
    if (rec.blob) return blobToDataUrl(rec.blob).then(loadImageFromDataUrl);
    return loadImageFromDataUrl(rec.dataUrl);
  }

  function makeStampThumb(src, w, h) {
    const max = 96;
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  function newStampId() {
    return 'st_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  }

  function readLegacyStamps() {
    try {
      const arr = JSON.parse(lsGet(STAMPS_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(s => s && s.id && s.dataUrl) : [];
    } catch (e) {
      return [];
    }
  }

  function writeLsStamps() {
    return lsSet(STAMPS_KEY, JSON.stringify(stampCache.map(({ blob, ...rest }) => rest)));
  }

  function persistStampRec(rec) {
    if (stampBackend === 'idb') return idbRequest('readwrite', store => store.put(rec));
    return writeLsStamps() ? Promise.resolve() : Promise.reject(new Error('Browser storage is full'));
  }

  function deleteStampRec(id) {
    if (stampBackend === 'idb') return idbRequest('readwrite', store => store.delete(id));
    return writeLsStamps() ? Promise.resolve() : Promise.reject(new Error('Browser storage write failed'));
  }

  async function initStampLibrary() {
    try {
      stampCache = (await idbRequest('readonly', store => store.getAll())) || [];
      stampBackend = 'idb';
      const legacy = readLegacyStamps();
      if (legacy.length) {
        let allOk = true;
        for (const s of legacy) {
          if (stampCache.some(x => x.id === s.id)) continue;
          try {
            const rec = {
              id: s.id, name: s.name || 'Stamp', folder: s.folder || '', favorite: !!s.favorite,
              width: s.width, height: s.height, createdAt: s.createdAt || Date.now(),
              thumb: s.dataUrl, blob: dataUrlToBlob(s.dataUrl)
            };
            await idbRequest('readwrite', store => store.put(rec));
            stampCache.push(rec);
          } catch (err) {
            allOk = false;
            console.warn(LOG, 'Stamp migration failed for', s.name, err);
          }
        }
        if (allOk) { try { localStorage.removeItem(STAMPS_KEY); } catch (e) { /* ignore */ } }
      }
      try { navigator.storage?.persist?.(); } catch (e) { /* ignore */ }
    } catch (err) {
      console.warn(LOG, 'IndexedDB unavailable, stamps fall back to localStorage:', err);
      stampBackend = 'ls';
      stampCache = readLegacyStamps().map(s => ({
        folder: '', favorite: false, ...s, thumb: s.thumb || s.dataUrl
      }));
    }
    stampsReady = true;
    if (currentActiveTool === 'CUT_PASTE') renderToolPanels();
  }

  function refreshStampPanel() {
    if (currentActiveTool === 'CUT_PASTE') renderToolPanels();
  }

  function stampFolderNames() {
    const set = new Set(stampUi.folders);
    stampCache.forEach(s => { if (s.folder) set.add(s.folder); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }

  function isRealFolder(f) {
    return !!f && f !== F_ALL && f !== F_FAV && f !== F_UNFILED;
  }

  function addStampRecord(rec) {
    stampCache.unshift(rec);
    return persistStampRec(rec).then(() => {
      refreshStampPanel();
      return true;
    }).catch((err) => {
      stampCache = stampCache.filter(s => s !== rec);
      alert('Could not save stamp: ' + (err?.message || err) +
        (stampBackend === 'ls' ? '\nBrowser storage may be full — try deleting older stamps.' : ''));
      refreshStampPanel();
      return false;
    });
  }

  function addStampFromCanvas(canvas, suggestedName) {
    if (!canvas) return false;
    const defaultName = suggestedName || `Stamp ${stampCache.length + 1}`;
    const rawName = window.prompt('Name for this stamp:', defaultName);
    if (rawName === null) return false;
    const name = rawName.trim() || defaultName;

    let thumb;
    try {
      thumb = makeStampThumb(canvas, canvas.width, canvas.height);
    } catch (e) {
      alert('Failed to read canvas image for stamp.');
      return false;
    }
    const rec = {
      id: newStampId(),
      name,
      folder: isRealFolder(stampUi.folder) ? stampUi.folder : '',
      favorite: stampUi.folder === F_FAV,
      width: canvas.width,
      height: canvas.height,
      createdAt: Date.now(),
      thumb
    };

    if (stampBackend === 'idb') {
      canvas.toBlob((blob) => {
        if (!blob) { alert('Failed to read canvas image for stamp.'); return; }
        rec.blob = blob;
        addStampRecord(rec);
      }, 'image/png');
    } else {
      try { rec.dataUrl = canvas.toDataURL('image/png'); } catch (e) { alert('Failed to read canvas image for stamp.'); return false; }
      addStampRecord(rec);
    }
    return true;
  }

  function updateStamp(id, patch) {
    const rec = stampCache.find(s => s.id === id);
    if (!rec) return;
    Object.assign(rec, patch);
    persistStampRec(rec).catch(err => alert('Could not update stamp: ' + (err?.message || err)));
    refreshStampPanel();
  }

  function renameStamp(id, nextName) {
    const trimmed = String(nextName || '').trim();
    if (trimmed) updateStamp(id, { name: trimmed });
  }

  function deleteStamp(id) {
    const item = stampCache.find(s => s.id === id);
    if (!item) return;
    if (!window.confirm(`Delete stamp "${item.name}"?`)) return;
    stampCache = stampCache.filter(s => s.id !== id);
    if (stampUi.selectedId === id) stampUi.selectedId = null;
    deleteStampRec(id).catch(err => console.warn(LOG, 'Stamp delete failed:', err));
    refreshStampPanel();
  }

  function createStampFolder(thenMoveId) {
    const raw = window.prompt('New folder name:', '');
    if (raw === null) return null;
    const name = raw.trim().slice(0, 40);
    if (!name || name.startsWith('__')) return null;
    if (!stampUi.folders.includes(name)) stampUi.folders.push(name);
    if (thenMoveId) {
      updateStamp(thenMoveId, { folder: name });
    } else {
      stampUi.folder = name;
    }
    saveStampUi();
    refreshStampPanel();
    return name;
  }

  function renameStampFolder(oldName) {
    const raw = window.prompt('Rename folder:', oldName);
    if (raw === null) return;
    const name = raw.trim().slice(0, 40);
    if (!name || name === oldName || name.startsWith('__')) return;
    stampUi.folders = stampUi.folders.map(f => (f === oldName ? name : f));
    if (!stampUi.folders.includes(name)) stampUi.folders.push(name);
    stampCache.filter(s => s.folder === oldName).forEach((s) => {
      s.folder = name;
      persistStampRec(s).catch(() => { /* reported on next write */ });
    });
    if (stampUi.folder === oldName) stampUi.folder = name;
    saveStampUi();
    refreshStampPanel();
  }

  function deleteStampFolder(name) {
    const n = stampCache.filter(s => s.folder === name).length;
    if (!window.confirm(`Delete folder "${name}"?` + (n ? `\nIts ${n} stamp(s) will move to Unfiled (not deleted).` : ''))) return;
    stampUi.folders = stampUi.folders.filter(f => f !== name);
    stampCache.filter(s => s.folder === name).forEach((s) => {
      s.folder = '';
      persistStampRec(s).catch(() => { /* ignore */ });
    });
    stampUi.folder = F_ALL;
    saveStampUi();
    refreshStampPanel();
  }

  function placeStampById(id) {
    const item = stampCache.find(s => s.id === id);
    if (!item) return;

    const prevDef = getActiveToolDef();
    if (prevDef && typeof prevDef.hasUncommittedWork === 'function' && prevDef.hasUncommittedWork()) {
      if (!window.confirm('Discard current uncommitted object and place this stamp?')) {
        return;
      }
    }

    decodeStampImage(item).then((img) => {
      const c = document.createElement('canvas');
      c.width = item.width || img.width;
      c.height = item.height || img.height;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      if (typeof img.close === 'function') img.close();

      if (currentActiveTool !== 'CUT_PASTE') {
        switchTool('CUT_PASTE', true);
      } else {
        resetCutTool();
      }
      if (!initLayers()) return;

      const center = getViewportCenter();
      spawnFloatingCutNode(c, center.x, center.y);
    }).catch((err) => {
      alert('Could not load this stamp image.');
      console.warn(LOG, err);
    });
  }

  function exportStamps() {
    const list = filteredStamps(true);
    if (!list.length) { alert('No stamps to export in this view.'); return; }
    Promise.all(list.map(async s => ({
      name: s.name, folder: s.folder || '', favorite: !!s.favorite,
      width: s.width, height: s.height, createdAt: s.createdAt,
      dataUrl: s.blob ? await blobToDataUrl(s.blob) : s.dataUrl
    }))).then((items) => {
      const blob = new Blob([JSON.stringify({ format: 'nai-studio-stamps', version: 1, stamps: items })], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const label = isRealFolder(stampUi.folder) ? stampUi.folder.replace(/[^\w-]+/g, '_') : 'all';
      a.href = url;
      a.download = `nai-stamps-${label}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }).catch(err => alert('Export failed: ' + (err?.message || err)));
  }

  async function importStampFiles(files) {
    let added = 0;
    const targetFolder = isRealFolder(stampUi.folder) ? stampUi.folder : '';

    const addFromImageSource = async (src, w, h, meta) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(src, 0, 0, w, h);
      const rec = {
        id: newStampId(), name: meta.name, folder: meta.folder, favorite: !!meta.favorite,
        width: w, height: h, createdAt: meta.createdAt || Date.now(),
        thumb: makeStampThumb(c, w, h)
      };
      if (stampBackend === 'idb') rec.blob = await new Promise(r => c.toBlob(r, 'image/png'));
      else rec.dataUrl = c.toDataURL('image/png');
      stampCache.unshift(rec);
      await persistStampRec(rec);
      if (meta.folder && !stampUi.folders.includes(meta.folder)) stampUi.folders.push(meta.folder);
      added++;
    };

    try {
      for (const file of files) {
        if (/json$/i.test(file.type) || /\.json$/i.test(file.name)) {
          const data = JSON.parse(await file.text());
          const items = Array.isArray(data) ? data : (data && Array.isArray(data.stamps) ? data.stamps : []);
          for (const it of items) {
            if (!it || !it.dataUrl) continue;
            const img = await loadImageFromDataUrl(it.dataUrl);
            await addFromImageSource(img, it.width || img.width, it.height || img.height, {
              name: it.name || 'Stamp', folder: typeof it.folder === 'string' ? it.folder : targetFolder,
              favorite: it.favorite, createdAt: it.createdAt
            });
          }
        } else if (/^image\//.test(file.type)) {
          const bmp = await createImageBitmap(file);
          await addFromImageSource(bmp, bmp.width, bmp.height, {
            name: file.name.replace(/\.[^.]+$/, '') || 'Stamp', folder: targetFolder
          });
          if (bmp.close) bmp.close();
        }
      }
    } catch (err) {
      alert(`Import stopped after ${added} stamp(s): ` + (err?.message || err));
    }
    saveStampUi();
    refreshStampPanel();
  }

  function promptImportStamps() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    inp.accept = '.json,application/json,image/png,image/jpeg,image/webp';
    inp.onchange = () => { if (inp.files?.length) importStampFiles(Array.from(inp.files)); };
    inp.click();
  }

  function filteredStamps(ignoreQuery) {
    const f = stampUi.folder;
    const q = ignoreQuery ? '' : stampUi.query.trim().toLowerCase();
    let list = stampCache.filter((s) => {
      if (f === F_FAV && !s.favorite) return false;
      if (f === F_UNFILED && s.folder) return false;
      if (isRealFolder(f) && s.folder !== f) return false;
      if (q && !String(s.name).toLowerCase().includes(q)) return false;
      return true;
    });
    if (stampUi.sort === 'name') {
      list = list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' }));
    } else {
      list = list.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    return list;
  }

  const stampStyle = document.createElement('style');
  stampStyle.id = 'nai-suite-stamp-style';
  stampStyle.textContent = `
    .nai-st-chips { display: flex; flex-wrap: wrap; gap: 3px; }
    .nai-st-chip { max-width: 100%; padding: 3px 8px; font-size: 10.5px; font-weight: 600; color: #c8ccdf; background: #1f2233;
      border: 1px solid #3c4058; border-radius: 999px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nai-st-chip .n { opacity: .55; margin-left: 4px; font-weight: 500; }
    .nai-st-chip.on { background: #4a148c; border-color: #ce93d8; color: #fff; }
    .nai-st-chip.drop { border-color: #00e5ff; background: #0f4a48; color: #fff; }
    .nai-st-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; max-height: 250px; overflow-y: auto;
      padding: 1px 2px 1px 1px; scrollbar-width: thin; scrollbar-color: #3d4260 transparent; }
    .nai-st-tile { position: relative; display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 3px;
      background: #232638; border: 1px solid #3c4058; border-radius: 6px; cursor: pointer; }
    .nai-st-tile:hover { border-color: #ce93d8; }
    .nai-st-tile.sel { border-color: #ce93d8; box-shadow: 0 0 0 1px #ce93d8; }
    .nai-st-tile img, .nai-st-detail img { display: block; width: 100%; aspect-ratio: 1; object-fit: contain; border-radius: 4px;
      background-color: #1b1d2b; background-size: 8px 8px; background-position: 0 0, 0 4px, 4px -4px, -4px 0;
      background-image: linear-gradient(45deg,#2e3247 25%,transparent 25%), linear-gradient(-45deg,#2e3247 25%,transparent 25%),
        linear-gradient(45deg,transparent 75%,#2e3247 75%), linear-gradient(-45deg,transparent 75%,#2e3247 75%); }
    .nai-st-tile .nm { font-size: 9.5px; color: #cfd3e6; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nai-st-tile .fav { position: absolute; top: 3px; left: 5px; font-size: 11px; color: #ffd54f; text-shadow: 0 0 3px #000; pointer-events: none; }
    .nai-st-tile .more { position: absolute; top: 3px; right: 3px; width: 20px; height: 20px; padding: 0; font-size: 12px; line-height: 1;
      color: #fff; background: rgba(16,18,28,.85); border: 1px solid #4e526b; border-radius: 5px; cursor: pointer; opacity: .7; }
    .nai-st-tile:hover .more, .nai-st-tile.sel .more { opacity: 1; }
    .nai-st-detail { display: flex; flex-direction: column; gap: 6px; padding: 7px; background: rgba(206,147,216,.08);
      border: 1px solid #ce93d8; border-radius: 6px; }
    .nai-st-detail img { width: 64px; flex-shrink: 0; }
    .nai-st-detail select, .nai-st-detail input[type=text] { width: 100%; }
    .nai-st-empty { grid-column: 1 / -1; padding: 10px 4px; font-size: 10.5px; color: #8e95b5; font-style: italic; text-align: center; line-height: 1.4; }
  `;

  function buildStampLibrary() {
    if (!stampStyle.isConnected) document.head.appendChild(stampStyle);
    const wrap = ui.section(null);
    css(wrap, { gap: '6px' });

    const total = stampCache.length;
    const head = ui.caption(`Stamp Library (${total})`, ui.line(
      ui.button('⤒', promptImportStamps, { variant: 'icon ghost', title: 'Import stamps (.json backup or PNG/JPEG/WebP images)' }),
      ui.button('⤓', exportStamps, { variant: 'icon ghost', title: 'Export the stamps in this view as a .json backup' }),
      ui.button(stampUi.sort === 'name' ? 'A–Z' : 'New', () => {
        stampUi.sort = stampUi.sort === 'name' ? 'new' : 'name';
        saveStampUi();
        refreshStampPanel();
      }, { variant: 'ghost', title: 'Sort: newest first / by name' })
    ));
    head.style.color = '#ce93d8';
    wrap.appendChild(head);

    if (!stampsReady) {
      wrap.appendChild(ui.hint('Loading stamps…'));
      return wrap;
    }

    // Folder chips (drop a stamp tile on a chip to move it there)
    const folders = stampFolderNames();
    if (isRealFolder(stampUi.folder) && !folders.includes(stampUi.folder)) stampUi.folder = F_ALL;
    const counts = { [F_ALL]: total, [F_FAV]: 0, [F_UNFILED]: 0 };
    stampCache.forEach((s) => {
      if (s.favorite) counts[F_FAV]++;
      if (!s.folder) counts[F_UNFILED]++;
      else counts[s.folder] = (counts[s.folder] || 0) + 1;
    });

    const chips = ui.el('div', 'nai-st-chips');
    const mkChip = (key, label, title) => {
      const c = ui.el('button', 'nai-cs-btn nai-st-chip' + (stampUi.folder === key ? ' on' : ''));
      c.type = 'button';
      c.title = title || label;
      c.append(label, ui.el('span', 'n', String(counts[key] || 0)));
      keepCanvasFocus(c);
      c.onclick = (e) => {
        e.preventDefault();
        stampUi.folder = key;
        stampUi.selectedId = null;
        saveStampUi();
        refreshStampPanel();
      };
      if (key !== F_ALL) {
        c.addEventListener('dragover', (e) => { e.preventDefault(); c.classList.add('drop'); });
        c.addEventListener('dragleave', () => c.classList.remove('drop'));
        c.addEventListener('drop', (e) => {
          e.preventDefault();
          c.classList.remove('drop');
          const id = e.dataTransfer.getData('text/nai-stamp');
          if (!id) return;
          if (key === F_FAV) updateStamp(id, { favorite: true });
          else updateStamp(id, { folder: key === F_UNFILED ? '' : key });
        });
      }
      chips.appendChild(c);
    };
    mkChip(F_ALL, 'All');
    mkChip(F_FAV, '★', 'Favourites');
    if (folders.length) mkChip(F_UNFILED, 'Unfiled', 'Stamps not in a folder');
    folders.forEach(f => mkChip(f, '📁 ' + f, f));
    const addChip = ui.el('button', 'nai-cs-btn nai-st-chip', '＋ Folder');
    addChip.type = 'button';
    addChip.title = 'Create a new folder';
    keepCanvasFocus(addChip);
    addChip.onclick = (e) => { e.preventDefault(); createStampFolder(); };
    chips.appendChild(addChip);
    wrap.appendChild(chips);

    if (isRealFolder(stampUi.folder)) {
      const f = stampUi.folder;
      wrap.appendChild(ui.line(
        ui.grow(ui.hint(`New stamps are saved into <b>${f.replace(/[<>&]/g, '')}</b>.`)),
        ui.button('✏️', () => renameStampFolder(f), { variant: 'icon', title: 'Rename folder' }),
        ui.button('🗑️', () => deleteStampFolder(f), { variant: 'icon', title: 'Delete folder (stamps move to Unfiled)' })
      ));
    }

    if (total > 8) {
      const search = ui.el('input');
      search.type = 'search';
      search.placeholder = 'Search stamps…';
      search.value = stampUi.query;
      search.addEventListener('input', () => { stampUi.query = search.value; fillGrid(); });
      search.addEventListener('keydown', (e) => { if (e.key === 'Enter') search.blur(); });
      wrap.appendChild(search);
    }

    const grid = ui.el('div', 'nai-st-grid');
    wrap.appendChild(grid);
    const detailHost = ui.el('div');
    wrap.appendChild(detailHost);

    function fillGrid() {
      grid.innerHTML = '';
      const list = filteredStamps(false);
      if (!list.length) {
        const empty = ui.el('div', 'nai-st-empty');
        empty.textContent = total === 0
          ? 'No stamps yet. Make a selection and click “💾 Save Stamp”, or import images with ⤒.'
          : (stampUi.query ? 'No stamps match your search.' : 'This folder is empty. Drag stamps onto a folder chip to file them.');
        grid.appendChild(empty);
      }
      list.forEach((st) => {
        const tile = ui.el('div', 'nai-st-tile' + (stampUi.selectedId === st.id ? ' sel' : ''));
        tile.title = `${st.name} — ${st.width}×${st.height}\nClick to place · drag onto a folder to move`;
        tile.draggable = true;
        tile.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/nai-stamp', st.id);
          e.dataTransfer.effectAllowed = 'move';
        });
        const img = ui.el('img');
        img.src = st.thumb || st.dataUrl || '';
        img.alt = st.name;
        img.draggable = false;
        tile.append(img, ui.el('div', 'nm', st.name));
        if (st.favorite) tile.appendChild(ui.el('span', 'fav', '★'));
        const more = ui.el('button', 'more', '⋯');
        more.type = 'button';
        more.title = 'Rename, move, favourite or delete';
        keepCanvasFocus(more);
        more.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          stampUi.selectedId = (stampUi.selectedId === st.id) ? null : st.id;
          fillGrid();
        };
        tile.appendChild(more);
        tile.addEventListener('click', () => placeStampById(st.id));
        tile.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          stampUi.selectedId = st.id;
          fillGrid();
        });
        grid.appendChild(tile);
      });
      renderDetail();
    }

    function renderDetail() {
      detailHost.innerHTML = '';
      const st = stampCache.find(s => s.id === stampUi.selectedId);
      if (!st) return;
      const box = ui.el('div', 'nai-st-detail');

      const img = ui.el('img');
      img.src = st.thumb || st.dataUrl || '';
      const right = ui.el('div');
      css(right, { display: 'flex', flexDirection: 'column', gap: '4px', flex: '1', minWidth: '0' });
      const nameIn = ui.el('input');
      nameIn.type = 'text';
      nameIn.value = st.name;
      nameIn.maxLength = 60;
      nameIn.setAttribute('aria-label', 'Stamp name');
      nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameIn.blur(); });
      nameIn.addEventListener('change', () => renameStamp(st.id, nameIn.value));

      const sel = ui.el('select');
      sel.setAttribute('aria-label', 'Folder');
      [['', 'Unfiled'], ...folders.map(f => [f, '📁 ' + f]), ['__new', '＋ New folder…']].forEach(([v, l]) => {
        const o = ui.el('option', null, l);
        o.value = v;
        if ((st.folder || '') === v) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', () => {
        sel.blur();
        if (sel.value === '__new') createStampFolder(st.id);
        else updateStamp(st.id, { folder: sel.value });
      });
      const dims = ui.hint(`${st.width}×${st.height}px · ${new Date(st.createdAt || Date.now()).toLocaleDateString()}`);
      right.append(nameIn, sel, dims);
      box.appendChild(ui.line(img, right));

      box.appendChild(ui.line(
        ui.button('📌 Place', () => placeStampById(st.id), { variant: 'primary', grow: true }),
        ui.button(st.favorite ? '★' : '☆', () => updateStamp(st.id, { favorite: !st.favorite }), {
          variant: 'icon', on: !!st.favorite, title: st.favorite ? 'Remove from favourites' : 'Add to favourites'
        }),
        ui.button('🗑️', () => deleteStamp(st.id), { variant: 'icon danger', title: 'Delete stamp' }),
        ui.button('✕', () => { stampUi.selectedId = null; fillGrid(); }, { variant: 'icon ghost', title: 'Close' })
      ));
      detailHost.appendChild(box);
    }

    fillGrid();

    let bytes = 0;
    stampCache.forEach((s) => { bytes += s.blob ? s.blob.size : (s.dataUrl ? s.dataUrl.length * 0.75 : 0); });
    wrap.appendChild(ui.hint(
      `Click a stamp to place it · <b>⋯</b> or right-click to manage · ${(bytes / 1048576).toFixed(1)} MB in ` +
      (stampBackend === 'idb' ? 'browser database' : 'localStorage (limited)')
    ));
    return wrap;
  }

  // ---- Rectangle Selection ----
  function handleCutPointerDown(pos) {
    if (cutToolMode === 'FLOATING_TRANSFORM') return;

    cutStartPos = pos;
    cutToolMode = 'SELECTING';
    if (cutSelectionRect) { cutSelectionRect.destroy(); cutSelectionRect = null; }
    attachTransformer(null);

    cutSelectionRect = new window.Konva.Rect({
      x: pos.x,
      y: pos.y,
      width: 0,
      height: 0,
      stroke: '#00e5ff',
      strokeWidth: 1.8,
      dash: [6, 4],
      draggable: true
    });
    cutSelectionRect.on('dragmove', () => updateActionHudPosition());
    actionLayer.add(cutSelectionRect);
    actionLayer.batchDraw();
    syncCanvasIsolation();
  }

  function handleCutPointerMove(pos) {
    if (cutToolMode !== 'SELECTING' || !cutStartPos || !cutSelectionRect) return;
    const x = Math.min(cutStartPos.x, pos.x);
    const y = Math.min(cutStartPos.y, pos.y);
    const width = Math.abs(pos.x - cutStartPos.x);
    const height = Math.abs(pos.y - cutStartPos.y);
    cutSelectionRect.position({ x, y });
    cutSelectionRect.size({ width, height });
    actionLayer.batchDraw();
  }

  function handleCutPointerUp() {
    if (cutToolMode !== 'SELECTING') return;
    if (cutSelectionRect && cutSelectionRect.width() > 5 && cutSelectionRect.height() > 5) {
      cutToolMode = 'ADJUSTING_BOX';
      attachTransformer(cutSelectionRect);
      syncCanvasIsolation();
      updateActionHUD();
    } else {
      resetCutTool();
    }
  }

  // ---- Polygon Selection ----
  function clearPolyVisuals() {
    if (polyPreviewShape) { polyPreviewShape.destroy(); polyPreviewShape = null; }
    polyHandles.forEach(h => h.destroy());
    polyHandles = [];
  }

  function isNearFirstPolyPoint(pos) {
    if (polyPoints.length < 3) return false;
    const stage = getStage();
    const scale = stage?.scaleX() || 1;
    const threshold = 14 / scale;
    const p0 = polyPoints[0];
    return Math.hypot(pos.x - p0.x, pos.y - p0.y) <= threshold;
  }

  function handlePolyShieldDown(pos) {
    if (cutToolMode === 'FLOATING_TRANSFORM' || cutToolMode === 'ADJUSTING_POLY') return;

    if (cutToolMode === 'IDLE') {
      polyPoints = [pos];
      polyHoverPos = pos;
      cutToolMode = 'DRAWING_POLY';
      updatePolyPreview();
      syncCanvasIsolation();
      updateActionHUD();
      return;
    }

    if (cutToolMode === 'DRAWING_POLY') {
      if (isNearFirstPolyPoint(pos)) {
        closePolygonSelection();
        return;
      }
      const last = polyPoints[polyPoints.length - 1];
      if (Math.hypot(pos.x - last.x, pos.y - last.y) > 2) {
        polyPoints.push(pos);
      }
      polyHoverPos = pos;
      updatePolyPreview();
      updateActionHUD();
    }
  }

  function undoLastPolyPoint() {
    if (cutToolMode !== 'DRAWING_POLY') return;
    if (polyPoints.length <= 1) {
      resetCutTool();
      return;
    }
    polyPoints.pop();
    updatePolyPreview();
    updateActionHUD();
  }

  function updatePolyPreview() {
    if (!actionLayer) return;
    if (polyPreviewShape) { polyPreviewShape.destroy(); polyPreviewShape = null; }
    if (polyPoints.length === 0) { actionLayer.batchDraw(); return; }

    const isClosed = (cutToolMode === 'ADJUSTING_POLY');
    const stage = getStage();
    const invScale = 1 / (stage?.scaleX() || 1);

    polyPreviewShape = new window.Konva.Shape({
      sceneFunc: (context) => {
        const ctx = context._context;
        ctx.save();

        const tracePath = (includeHover) => {
          ctx.beginPath();
          ctx.moveTo(polyPoints[0].x, polyPoints[0].y);
          for (let i = 1; i < polyPoints.length; i++) {
            ctx.lineTo(polyPoints[i].x, polyPoints[i].y);
          }
          if (includeHover && polyHoverPos && !isClosed) {
            ctx.lineTo(polyHoverPos.x, polyHoverPos.y);
          }
          if (isClosed) ctx.closePath();
        };

        if (isClosed && polyPoints.length >= 3) {
          tracePath(false);
          ctx.fillStyle = 'rgba(0, 229, 255, 0.12)';
          ctx.fill();
        }

        tracePath(!isClosed);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.lineWidth = 3.2 * invScale;
        ctx.setLineDash([6 * invScale, 4 * invScale]);
        ctx.stroke();

        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 1.6 * invScale;
        ctx.stroke();

        if (!isClosed && polyPoints.length >= 2 && polyHoverPos) {
          ctx.beginPath();
          ctx.moveTo(polyHoverPos.x, polyHoverPos.y);
          ctx.lineTo(polyPoints[0].x, polyPoints[0].y);
          ctx.strokeStyle = 'rgba(0, 229, 255, 0.45)';
          ctx.lineWidth = 1.4 * invScale;
          ctx.setLineDash([4 * invScale, 4 * invScale]);
          ctx.stroke();
        }

        if (!isClosed) {
          const snapHover = polyHoverPos && isNearFirstPolyPoint(polyHoverPos);
          polyPoints.forEach((pt, idx) => {
            ctx.beginPath();
            const r = (idx === 0 && snapHover ? 9 : 4.5) * invScale;
            ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
            ctx.fillStyle = (idx === 0 && snapHover) ? '#3ddc84' : '#ffffff';
            ctx.fill();
            ctx.lineWidth = 1.8 * invScale;
            ctx.strokeStyle = (idx === 0) ? '#00e5ff' : '#171926';
            ctx.setLineDash([]);
            ctx.stroke();
          });
        }

        ctx.restore();
      },
      listening: false
    });

    actionLayer.add(polyPreviewShape);
    if (shieldRect) shieldRect.moveToBottom();
    actionLayer.batchDraw();
  }

  function closePolygonSelection() {
    if (polyPoints.length < 3) return;
    cutToolMode = 'ADJUSTING_POLY';
    polyHoverPos = null;
    updatePolyPreview();

    const stage = getStage();
    const invScale = 1 / (stage?.scaleX() || 1);

    polyHandles.forEach(h => h.destroy());
    polyHandles = polyPoints.map((pt, idx) => {
      const h = new window.Konva.Circle({
        x: pt.x,
        y: pt.y,
        radius: Math.max(5, 7 * invScale),
        fill: '#ffffff',
        stroke: '#00e5ff',
        strokeWidth: Math.max(1.5, 2 * invScale),
        hitStrokeWidth: 22,
        draggable: true
      });
      bindHandleCursor(h);
      h.on('dragmove', () => {
        polyPoints[idx] = { x: h.x(), y: h.y() };
        updatePolyPreview();
        updateActionHudPosition();
      });
      actionLayer.add(h);
      return h;
    });

    actionLayer.batchDraw();
    syncCanvasIsolation();
    updateActionHUD();
  }


  // ---- Magic Wand & mask selection (outline-aware, refinable) ----
  // Selections made with the wand (or converted from Rect/Polygon for refining)
  // are stored as a replayable list of operations, so the tolerance / gap /
  // grow sliders can re-tune the latest click live without starting over.
  const wandCfg = {
    clickMode: 'new',     // 'new' | 'add' | 'sub' | 'paint' | 'erase'
    tolerance: 22,        // 0..100
    gapClose: 2,          // px, closes small breaks in outlines
    grow: 1,              // px, + grows / - shrinks the wand result
    feather: 0,           // px soft edge on the final mask
    fillEnclosed: true,   // outline click also selects everything inside it
    snapToLine: true,     // clicks near a dark line snap onto it
    brushSize: 28         // px refine brush
  };
  bindPersistentConfig('nai_studio_wand_cfg_v1', wandCfg);

  let maskOps = [];
  let maskAlpha = null;        // Uint8Array w*h, 0..255
  let maskW = 0, maskH = 0;
  let maskCanvas = null;       // white + alpha (feathered) for clipping
  let maskOverlayCanvas = null;
  let maskOverlayShape = null;
  let maskBounds = null;       // { x, y, w, h } (includes feather)
  let maskBarrier = null;      // closed outline of the latest wand click
  let maskSrc = null;          // { data, w, h } snapshot of base pixels
  let wandPress = null;        // { startX, baseTol, op } tolerance drag
  let brushStroke = null;      // { canvas, ctx, last, mode, minX, minY, maxX, maxY }
  let maskHover = null;
  let maskReplayQueued = false;

  function ensureMaskSource() {
    if (maskSrc) return maskSrc;
    const baseCanvas = ensureCanvasSource(getBaseImageNode());
    if (!baseCanvas) return null;
    const w = baseCanvas.width, h = baseCanvas.height;
    let data;
    try {
      data = baseCanvas.getContext('2d').getImageData(0, 0, w, h).data;
    } catch (e) {
      alert('Magic wand: the canvas pixels could not be read.');
      return null;
    }
    maskSrc = { data, w, h };
    maskW = w;
    maskH = h;
    return maskSrc;
  }

  // Generic scanline flood fill. seeds = [x0, y0, x1, y1, ...]
  function floodFrom(w, h, seeds, passable) {
    const out = new Uint8Array(w * h);
    const stack = seeds.slice();
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      const row = y * w;
      if (out[row + x] || !passable(row + x)) continue;
      let lx = x, rx = x;
      while (lx > 0 && !out[row + lx - 1] && passable(row + lx - 1)) lx--;
      while (rx < w - 1 && !out[row + rx + 1] && passable(row + rx + 1)) rx++;
      for (let cx = lx; cx <= rx; cx++) out[row + cx] = 1;
      for (let k = 0; k < 2; k++) {
        const ny = k ? y + 1 : y - 1;
        if (ny < 0 || ny >= h) continue;
        const nrow = ny * w;
        let inSpan = false;
        for (let cx = lx; cx <= rx; cx++) {
          const ok = !out[nrow + cx] && passable(nrow + cx);
          if (ok && !inSpan) { stack.push(cx, ny); inSpan = true; } else if (!ok) inSpan = false;
        }
      }
    }
    return out;
  }

  // Binary square dilation via running window sums (out-of-bounds ignored).
  function maskDilate(m, w, h, r) {
    if (r <= 0) return m;
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let cnt = 0;
      for (let x = 0; x < Math.min(r, w); x++) cnt += m[row + x];
      for (let x = 0; x < w; x++) {
        if (x + r < w) cnt += m[row + x + r];
        if (x - r - 1 >= 0) cnt -= m[row + x - r - 1];
        tmp[row + x] = cnt > 0 ? 1 : 0;
      }
    }
    for (let x = 0; x < w; x++) {
      let cnt = 0;
      for (let y = 0; y < Math.min(r, h); y++) cnt += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + r < h) cnt += tmp[(y + r) * w + x];
        if (y - r - 1 >= 0) cnt -= tmp[(y - r - 1) * w + x];
        out[y * w + x] = cnt > 0 ? 1 : 0;
      }
    }
    return out;
  }

  function maskInvert01(m) {
    const out = new Uint8Array(m.length);
    for (let i = 0; i < m.length; i++) out[i] = m[i] ? 0 : 1;
    return out;
  }

  function maskErode(m, w, h, r) {
    if (r <= 0) return m;
    return maskInvert01(maskDilate(maskInvert01(m), w, h, r));
  }

  function enclosedFill(barrier, w, h) {
    const seeds = [];
    for (let x = 0; x < w; x++) { seeds.push(x, 0); if (h > 1) seeds.push(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { seeds.push(0, y); if (w > 1) seeds.push(w - 1, y); }
    const outside = floodFrom(w, h, seeds, p => !barrier[p]);
    const out = new Uint8Array(w * h);
    for (let p = 0; p < out.length; p++) out[p] = (barrier[p] || !outside[p]) ? 1 : 0;
    return out;
  }

  function pixelLum(src, p) {
    const i = p * 4;
    const a = src.data[i + 3] / 255;
    // transparent pixels count as bright so they never look like lines
    return (0.299 * src.data[i] + 0.587 * src.data[i + 1] + 0.114 * src.data[i + 2]) * a + 255 * (1 - a);
  }

  function snapSeedToLine(src, x, y) {
    const scale = getStage()?.scaleX() || 1;
    const r = Math.max(2, Math.min(12, Math.round(7 / scale)));
    const seedLum = pixelLum(src, y * src.w + x);
    let best = null, bestLum = seedLum - 50;
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= src.h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= src.w || dx * dx + dy * dy > r * r) continue;
        const l = pixelLum(src, yy * src.w + xx);
        if (l < bestLum) { bestLum = l; best = { x: xx, y: yy }; }
      }
    }
    return best || { x, y };
  }

  function colorMatchFn(src, sx, sy, tolPct) {
    const tol = Math.round(tolPct * 2.55);
    const d = src.data;
    const i0 = (sy * src.w + sx) * 4;
    const r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], a0 = d[i0 + 3];
    return (p) => {
      const i = p * 4;
      return Math.abs(d[i] - r0) <= tol && Math.abs(d[i + 1] - g0) <= tol &&
        Math.abs(d[i + 2] - b0) <= tol && Math.abs(d[i + 3] - a0) <= tol;
    };
  }

  function computeWandOp(op) {
    const src = ensureMaskSource();
    const { w, h } = src;
    const region = floodFrom(w, h, [op.x, op.y], colorMatchFn(src, op.x, op.y, op.tol));
    const close = (m) => (op.gap > 0 ? maskErode(maskDilate(m, w, h, op.gap), w, h, op.gap) : m);
    let result = region;
    if (op.fill) result = enclosedFill(close(region), w, h);
    if (op.grow > 0) result = maskDilate(result, w, h, op.grow);
    else if (op.grow < 0) result = maskErode(result, w, h, -op.grow);

    // Barrier for later Shift/Alt "fill this area" clicks: every line of the
    // clicked colour anywhere in the image (not just the connected one), gaps closed.
    const match = colorMatchFn(src, op.x, op.y, op.tol);
    const lines = new Uint8Array(w * h);
    for (let p = 0; p < lines.length; p++) if (match(p)) lines[p] = 1;
    return { result, barrier: close(lines) };
  }

  function combineInto(m, values01OrAlpha, mode, isAlpha, x0 = 0, y0 = 0, rw = maskW, rh = maskH) {
    for (let y = 0; y < rh; y++) {
      const my = y + y0;
      if (my < 0 || my >= maskH) continue;
      for (let x = 0; x < rw; x++) {
        const mx = x + x0;
        if (mx < 0 || mx >= maskW) continue;
        const rv = values01OrAlpha[y * rw + x];
        const v = isAlpha ? rv : (rv ? 255 : 0);
        const p = my * maskW + mx;
        if (mode === 'replace') m[p] = v;
        else if (mode === 'add') { if (v > m[p]) m[p] = v; }
        else if (v) m[p] = (m[p] * (255 - v) / 255) | 0;
      }
    }
  }

  function applyMaskOp(m, op) {
    if (op.type === 'wand') {
      const { result, barrier } = computeWandOp(op);
      maskBarrier = barrier;
      combineInto(m, result, op.mode, false);
    } else if (op.type === 'region') {
      if (!maskBarrier) return;
      const bar = maskBarrier;
      let comp = floodFrom(maskW, maskH, [op.x, op.y], p => !bar[p]);
      if (op.grow > 0) comp = maskDilate(comp, maskW, maskH, op.grow);
      combineInto(m, comp, op.mode, false);
    } else if (op.type === 'raster') {
      combineInto(m, op.alpha, op.mode, true);
    } else if (op.type === 'invert') {
      for (let i = 0; i < m.length; i++) m[i] = 255 - m[i];
    } else if (op.type === 'brush') {
      combineInto(m, op.alpha, op.mode, true, op.x, op.y, op.w, op.h);
    }
  }

  function replayMask() {
    const src = ensureMaskSource();
    if (!src) return;
    const m = new Uint8Array(src.w * src.h);
    maskBarrier = null;
    // Start from the last operation that replaces everything before it
    let start = 0;
    for (let i = maskOps.length - 1; i >= 0; i--) {
      if (maskOps[i].mode === 'replace') { start = i; break; }
    }
    for (let i = start; i < maskOps.length; i++) applyMaskOp(m, maskOps[i]);
    maskAlpha = m;
    finishMask();
  }

  function queueMaskReplay() {
    if (maskReplayQueued) return;
    maskReplayQueued = true;
    requestAnimationFrame(() => {
      maskReplayQueued = false;
      if (maskOps.length) replayMask();
    });
  }

  function appendMaskOp(op) {
    const src = ensureMaskSource();
    if (!src) return;
    if (!maskAlpha || maskAlpha.length !== src.w * src.h) maskAlpha = new Uint8Array(src.w * src.h);
    maskOps.push(op);
    applyMaskOp(maskAlpha, op);
    finishMask();
  }

  function finishMask() {
    const w = maskW, h = maskH;
    const m = maskAlpha;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let rowHas = false;
      for (let x = 0; x < w; x++) {
        if (m[row + x]) {
          rowHas = true;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      if (rowHas) { if (y < minY) minY = y; maxY = y; }
    }

    cutSelectionMode = 'WAND';
    cutToolMode = 'ADJUSTING_MASK';

    if (maxX < 0) {
      maskBounds = null;
      maskCanvas = null;
      maskOverlayCanvas = null;
    } else {
      const f = Math.max(0, Math.round(wandCfg.feather));
      const bx = Math.max(0, minX - f * 2), by = Math.max(0, minY - f * 2);
      const bw = Math.min(w, maxX + 1 + f * 2) - bx, bh = Math.min(h, maxY + 1 + f * 2) - by;
      maskBounds = { x: bx, y: by, w: bw, h: bh };

      const raw = document.createElement('canvas');
      raw.width = w;
      raw.height = h;
      const img = new ImageData(bw, bh);
      const ov = new ImageData(bw, bh);
      const d = img.data, o = ov.data;
      for (let y = 0; y < bh; y++) {
        const my = y + by;
        for (let x = 0; x < bw; x++) {
          const mx = x + bx;
          const a = m[my * w + mx];
          const i = (y * bw + x) * 4;
          d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = a;
          if (!a) continue;
          const inside = a >= 128;
          const edge = inside && (
            mx === 0 || my === 0 || mx === w - 1 || my === h - 1 ||
            m[my * w + mx - 1] < 128 || m[my * w + mx + 1] < 128 ||
            m[(my - 1) * w + mx] < 128 || m[(my + 1) * w + mx] < 128
          );
          if (edge) {
            const on = ((mx + my) >> 2) & 1;
            o[i] = on ? 0 : 255; o[i + 1] = on ? 0 : 255; o[i + 2] = on ? 0 : 255; o[i + 3] = 255;
          } else {
            o[i] = 0; o[i + 1] = 229; o[i + 2] = 255; o[i + 3] = inside ? 60 : Math.round(a * 0.45);
          }
        }
      }
      raw.getContext('2d').putImageData(img, bx, by);
      if (f > 0) {
        const soft = document.createElement('canvas');
        soft.width = w;
        soft.height = h;
        const sctx = soft.getContext('2d');
        sctx.filter = `blur(${f}px)`;
        sctx.drawImage(raw, 0, 0);
        maskCanvas = soft;
      } else {
        maskCanvas = raw;
      }
      maskOverlayCanvas = document.createElement('canvas');
      maskOverlayCanvas.width = bw;
      maskOverlayCanvas.height = bh;
      maskOverlayCanvas.getContext('2d').putImageData(ov, 0, 0);
    }

    ensureMaskOverlayShape();
    actionLayer?.batchDraw();
    syncCanvasIsolation();
    updateActionHUD();
  }

  function ensureMaskOverlayShape() {
    if (!actionLayer) return;
    if (maskOverlayShape && maskOverlayShape.getStage()) return;
    maskOverlayShape = new window.Konva.Shape({
      listening: false,
      sceneFunc: (context) => {
        const ctx = context._context;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if (maskOverlayCanvas && maskBounds) ctx.drawImage(maskOverlayCanvas, maskBounds.x, maskBounds.y);
        if (brushStroke) {
          ctx.globalAlpha = 0.55;
          ctx.drawImage(brushStroke.canvas, 0, 0);
          ctx.globalAlpha = 1;
        }
        const isBrush = wandCfg.clickMode === 'paint' || wandCfg.clickMode === 'erase';
        if (isBrush && maskHover && currentActiveTool === 'CUT_PASTE') {
          const inv = 1 / (getStage()?.scaleX() || 1);
          ctx.beginPath();
          ctx.arc(maskHover.x, maskHover.y, wandCfg.brushSize / 2, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(0,0,0,.85)';
          ctx.lineWidth = 2.6 * inv;
          ctx.stroke();
          ctx.strokeStyle = wandCfg.clickMode === 'erase' ? '#ff8a80' : '#3ddc84';
          ctx.lineWidth = 1.3 * inv;
          ctx.stroke();
        }
        ctx.restore();
      }
    });
    actionLayer.add(maskOverlayShape);
    if (shieldRect) shieldRect.moveToBottom();
  }

  function clearMaskSelection() {
    maskOps = [];
    maskAlpha = null;
    maskCanvas = null;
    maskOverlayCanvas = null;
    maskBounds = null;
    maskBarrier = null;
    maskSrc = null;
    wandPress = null;
    brushStroke = null;
    if (maskOverlayShape) { maskOverlayShape.destroy(); maskOverlayShape = null; }
  }

  function lastWandOp() {
    for (let i = maskOps.length - 1; i >= 0; i--) if (maskOps[i].type === 'wand') return maskOps[i];
    return null;
  }

  // Slider changes re-tune the latest wand click (and region clicks after it)
  function retuneLastWand(patch) {
    const op = lastWandOp();
    if (!op) return;
    Object.assign(op, patch);
    if ('grow' in patch) {
      const idx = maskOps.indexOf(op);
      for (let i = idx + 1; i < maskOps.length; i++) if (maskOps[i].type === 'region') maskOps[i].grow = patch.grow;
    }
    queueMaskReplay();
  }

  function effectiveClickMode(evt) {
    const base = wandCfg.clickMode;
    if (base === 'paint' || base === 'erase') return base;
    if (evt?.shiftKey) return 'add';
    if (evt?.altKey) return 'sub';
    return base;
  }

  function handleWandShieldDown(pos, evt) {
    if (cutToolMode === 'FLOATING_TRANSFORM') return;
    if (cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY') convertShapeSelectionToMask();
    const src = ensureMaskSource();
    if (!src) return;
    const x = Math.max(0, Math.min(src.w - 1, Math.round(pos.x)));
    const y = Math.max(0, Math.min(src.h - 1, Math.round(pos.y)));
    const mode = effectiveClickMode(evt);

    if (mode === 'paint' || mode === 'erase') {
      beginMaskBrush(pos, mode === 'paint' ? 'add' : 'sub');
      return;
    }

    const opMode = mode === 'new' ? 'replace' : mode;
    const p = y * src.w + x;
    // Add/subtract inside an outlined shape fills that enclosed area (any colour)
    if (opMode !== 'replace' && maskBarrier && !maskBarrier[p]) {
      const last = lastWandOp();
      const looksLikeLine = last && colorMatchFn(src, last.x, last.y, last.tol)(p);
      if (!looksLikeLine) {
        appendMaskOp({ type: 'region', mode: opMode, x, y, grow: Math.max(0, wandCfg.grow) });
        return;
      }
    }

    const seed = wandCfg.snapToLine ? snapSeedToLine(src, x, y) : { x, y };
    const op = {
      type: 'wand', mode: opMode, x: seed.x, y: seed.y,
      tol: wandCfg.tolerance, gap: wandCfg.gapClose, grow: wandCfg.grow, fill: wandCfg.fillEnclosed
    };
    appendMaskOp(op);
    const cx = evt?.clientX ?? evt?.touches?.[0]?.clientX;
    wandPress = { startX: typeof cx === 'number' ? cx : null, baseTol: op.tol, op, moved: false };
  }

  function handleWandPointerMove(pos, evt) {
    maskHover = pos;
    if (wandPress) {
      if (typeof evt?.clientX !== 'number') return;
      if (wandPress.startX === null) wandPress.startX = evt.clientX;
      const dx = evt.clientX - wandPress.startX;
      if (!wandPress.moved && Math.abs(dx) < 5) return;
      wandPress.moved = true;
      const t = Math.max(0, Math.min(100, Math.round(wandPress.baseTol + dx * 0.25)));
      if (t !== wandPress.op.tol) {
        wandPress.op.tol = t;
        wandCfg.tolerance = t;
        queueMaskReplay();
      }
      return;
    }
    if (brushStroke) {
      continueMaskBrush(pos);
      return;
    }
    if (wandCfg.clickMode === 'paint' || wandCfg.clickMode === 'erase') actionLayer?.batchDraw();
  }

  function handleWandPointerUp() {
    if (wandPress) {
      const moved = wandPress.moved;
      wandPress = null;
      if (moved) notifyConfigChanged();
      renderToolPanels();
    }
    if (brushStroke) endMaskBrush();
  }

  function brushDab(x, y) {
    const s = brushStroke;
    const r = Math.max(1, wandCfg.brushSize / 2);
    s.ctx.beginPath();
    s.ctx.arc(x, y, r, 0, Math.PI * 2);
    s.ctx.fill();
    s.minX = Math.min(s.minX, x - r); s.minY = Math.min(s.minY, y - r);
    s.maxX = Math.max(s.maxX, x + r); s.maxY = Math.max(s.maxY, y + r);
  }

  function beginMaskBrush(pos, mode) {
    const src = ensureMaskSource();
    if (!src) return;
    if (!maskAlpha) maskAlpha = new Uint8Array(src.w * src.h);
    const c = document.createElement('canvas');
    c.width = src.w;
    c.height = src.h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = mode === 'add' ? '#3ddc84' : '#ff5252';
    brushStroke = { canvas: c, ctx, last: pos, mode, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    ensureMaskOverlayShape();
    brushDab(pos.x, pos.y);
    actionLayer?.batchDraw();
  }

  function continueMaskBrush(pos) {
    const s = brushStroke;
    const step = Math.max(1, wandCfg.brushSize * 0.2);
    const dx = pos.x - s.last.x, dy = pos.y - s.last.y;
    const dist = Math.hypot(dx, dy);
    if (dist < step) return;
    const n = Math.floor(dist / step);
    for (let i = 1; i <= n; i++) brushDab(s.last.x + dx * (i / n), s.last.y + dy * (i / n));
    s.last = pos;
    actionLayer?.batchDraw();
  }

  function endMaskBrush() {
    const s = brushStroke;
    brushStroke = null;
    const x = Math.max(0, Math.floor(s.minX)), y = Math.max(0, Math.floor(s.minY));
    const w = Math.min(maskW, Math.ceil(s.maxX)) - x, h = Math.min(maskH, Math.ceil(s.maxY)) - y;
    if (w <= 0 || h <= 0) { actionLayer?.batchDraw(); return; }
    const d = s.ctx.getImageData(x, y, w, h).data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = d[i * 4 + 3];
    appendMaskOp({ type: 'brush', mode: s.mode, x, y, w, h, alpha });
  }

  function convertShapeSelectionToMask() {
    const src = ensureMaskSource();
    if (!src) return false;
    const c = document.createElement('canvas');
    c.width = src.w;
    c.height = src.h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    if (cutToolMode === 'ADJUSTING_BOX' && cutSelectionRect) {
      const pos = cutSelectionRect.position();
      const sx = cutSelectionRect.scaleX() || 1, sy = cutSelectionRect.scaleY() || 1;
      const rw = cutSelectionRect.width() * Math.abs(sx), rh = cutSelectionRect.height() * Math.abs(sy);
      ctx.fillRect(Math.round(sx < 0 ? pos.x - rw : pos.x), Math.round(sy < 0 ? pos.y - rh : pos.y), Math.round(rw), Math.round(rh));
    } else if (cutToolMode === 'ADJUSTING_POLY' && polyPoints.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(polyPoints[0].x, polyPoints[0].y);
      for (let i = 1; i < polyPoints.length; i++) ctx.lineTo(polyPoints[i].x, polyPoints[i].y);
      ctx.closePath();
      ctx.fill();
    } else {
      return false;
    }
    const d = ctx.getImageData(0, 0, src.w, src.h).data;
    const alpha = new Uint8Array(src.w * src.h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = d[i * 4 + 3];

    if (cutSelectionRect) { cutSelectionRect.destroy(); cutSelectionRect = null; }
    clearPolyVisuals();
    polyPoints = [];
    attachTransformer(null);
    maskOps = [];
    maskAlpha = null;
    appendMaskOp({ type: 'raster', mode: 'replace', alpha });
    renderToolPanels();
    return true;
  }

  function invertSelection() {
    if (cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY') {
      if (!convertShapeSelectionToMask()) return;
    }
    if (cutToolMode !== 'ADJUSTING_MASK') {
      // Nothing selected yet: invert of nothing = everything
      const src = ensureMaskSource();
      if (!src) return;
      maskOps = [];
      maskAlpha = null;
      appendMaskOp({ type: 'raster', mode: 'replace', alpha: new Uint8Array(src.w * src.h) });
    }
    appendMaskOp({ type: 'invert', mode: 'invert' });
    renderToolPanels();
  }

  function startRefineBrush() {
    if (cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY') convertShapeSelectionToMask();
    wandCfg.clickMode = 'paint';
    notifyConfigChanged();
    renderToolPanels();
    updateActionHUD();
  }

  function undoMaskOp() {
    if (!maskOps.length) return;
    maskOps.pop();
    if (!maskOps.length) {
      clearMaskSelection();
      cutToolMode = 'IDLE';
      actionLayer?.batchDraw();
      syncCanvasIsolation();
      updateActionHUD();
      renderToolPanels();
      return;
    }
    replayMask();
    renderToolPanels();
  }

  function setWandClickMode(mode) {
    wandCfg.clickMode = mode;
    notifyConfigChanged();
    actionLayer?.batchDraw();
    renderToolPanels();
    updateActionHUD();
  }

  function buildWandPanel() {
    const sec = ui.section('Magic wand');
    sec.appendChild(ui.hint(
      '<b>Click an outline</b> to select the whole object inside it. ' +
      'While pressing, <b>drag sideways</b> to tune tolerance. ' +
      '<b>Shift</b>+click adds, <b>Alt</b>+click subtracts — inside an outline that fills/removes the whole enclosed area.'
    ));
    sec.appendChild(ui.segmented([
      { value: 'new', icon: '🪄', label: 'New', title: 'Wand click replaces the selection' },
      { value: 'add', icon: '＋', label: 'Add', title: 'Wand click adds (Shift+click)' },
      { value: 'sub', icon: '－', label: 'Subtract', title: 'Wand click subtracts (Alt+click)' },
      { value: 'paint', icon: '🖌️', label: 'Paint', title: 'Brush: paint into the selection' },
      { value: 'erase', icon: '🧽', label: 'Erase', title: 'Brush: erase from the selection' }
    ], wandCfg.clickMode, setWandClickMode, { tiles: true, columns: 5 }));

    sec.appendChild(ui.slider('Tolerance', 0, 100, 1, wandCfg.tolerance, '', (v) => {
      wandCfg.tolerance = v; retuneLastWand({ tol: v });
    }, { title: 'How different a colour may be and still count as the clicked line/area' }));
    sec.appendChild(ui.slider('Gap close', 0, 8, 1, wandCfg.gapClose, 'px', (v) => {
      wandCfg.gapClose = v; retuneLastWand({ gap: v });
    }, { title: 'Bridges small breaks in the outline so the inside still gets filled' }));
    sec.appendChild(ui.slider('Grow', -4, 8, 1, wandCfg.grow, 'px', (v) => {
      wandCfg.grow = v; retuneLastWand({ grow: v });
    }, { title: 'Expand (or shrink) the wand result to include soft outline edges' }));
    sec.appendChild(ui.slider('Feather', 0, 12, 1, wandCfg.feather, 'px', (v) => {
      wandCfg.feather = v;
      if (maskAlpha) finishMask();
    }, { title: 'Soft edge on the final selection' }));
    sec.appendChild(ui.slider('Brush', 2, 200, 1, wandCfg.brushSize, 'px', (v) => {
      wandCfg.brushSize = v;
      actionLayer?.batchDraw();
    }, { title: 'Refine brush size ([ and ] keys)' }));

    sec.appendChild(ui.line(
      ui.toggle('Fill inside', wandCfg.fillEnclosed, (v) => { wandCfg.fillEnclosed = v; retuneLastWand({ fill: v }); }, {
        grow: true, title: 'Clicking an outline also selects everything it encloses'
      }),
      ui.toggle('Snap to line', wandCfg.snapToLine, (v) => { wandCfg.snapToLine = v; }, {
        grow: true, title: 'Clicks close to a dark line snap onto it'
      })
    ));
    sec.appendChild(ui.line(
      ui.button('⇆ Invert', invertSelection, { grow: true, title: 'Invert selection (Ctrl+Shift+I)' }),
      ui.button('↶ Undo', undoMaskOp, { grow: true, disabled: !maskOps.length, title: 'Undo last selection step (Backspace / Ctrl+Z)' }),
      ui.button('✕', resetCutTool, { variant: 'icon', disabled: cutToolMode !== 'ADJUSTING_MASK', title: 'Clear selection (Esc)' })
    ));
    return sec;
  }

  function maskHudRows(hud) {
    const empty = !maskBounds;
    const cut = createButton('✂️ Cut', '#2e7d32', () => extractCutSelection(true), 'Cut (Enter)');
    const copy = createButton('📋 Copy', '#1565c0', () => extractCutSelection(false));
    const stamp = createButton('💾 Save Stamp', '#7b1fa2', saveCurrentAsStamp);
    const row1 = makeRow(cut, copy, ...sinkSelectionButtons(), stamp, createButton('✕ Cancel', '#c62828', resetCutTool, 'Clear selection (Esc)'));
    if (empty) [cut, copy, stamp, ...row1.querySelectorAll('[data-sink]')].forEach((b) => { b.disabled = true; b.style.opacity = '0.4'; });
    hud.appendChild(row1);

    const modeBtn = (mode, label, title) => createButton(label, wandCfg.clickMode === mode ? '#00838f' : '#2a2e42', () => setWandClickMode(mode), title);
    hud.appendChild(makeRow(
      modeBtn('new', '🪄 New', 'Wand click replaces the selection'),
      modeBtn('add', '🪄＋', 'Wand click adds (Shift+click)'),
      modeBtn('sub', '🪄－', 'Wand click subtracts (Alt+click)'),
      modeBtn('paint', '🖌️＋', 'Paint into the selection'),
      modeBtn('erase', '🧽－', 'Erase from the selection'),
      createButton('⇆ Invert', '#3949ab', invertSelection, 'Invert selection (Ctrl+Shift+I)'),
      createButton('↶', '#37474f', undoMaskOp, 'Undo last selection step (Backspace)')
    ));
    const isBrush = wandCfg.clickMode === 'paint' || wandCfg.clickMode === 'erase';
    hud.appendChild(makeHint(isBrush
      ? `Brush ${Math.round(wandCfg.brushSize)}px · <b>[ ]</b> size · <b>Enter</b> = Cut · <b>Esc</b> = Cancel`
      : `Tolerance <b>${lastWandOp() ? lastWandOp().tol : wandCfg.tolerance}</b> — drag sideways while clicking to tune · <b>Shift</b> add · <b>Alt</b> subtract · <b>Enter</b> = Cut`));
  }

  function getMaskAnchor() {
    if (!maskBounds) return null;
    return { x: maskBounds.x + maskBounds.w / 2, y: maskBounds.y + maskBounds.h };
  }

  // ---- Object sinks: modules (e.g. Layers) that can receive cut/copied/pasted objects ----
  let objectSinks = [];

  function registerObjectSink(sink) {
    if (!sink || !sink.id || typeof sink.accept !== 'function') throw new Error('Object sink needs an id and accept()');
    objectSinks = objectSinks.filter(s => s.id !== sink.id).concat(sink);
    if (currentActiveTool === 'CUT_PASTE') updateActionHUD();
  }

  function sendFloatingToSink(sink) {
    const n = cutFloatingNode;
    if (!n) return;
    const payload = {
      image: n.image(),
      attrs: {
        x: n.x(), y: n.y(), width: n.width(), height: n.height(),
        offsetX: n.offsetX(), offsetY: n.offsetY(),
        scaleX: n.scaleX(), scaleY: n.scaleY(), rotation: n.rotation(), opacity: n.opacity()
      },
      origin: cutBackup ? (cutBackup.wasCut ? 'cut' : 'copy') : 'paste'
    };
    let ok = false;
    try { ok = sink.accept(payload) !== false; } catch (e) { console.error(LOG, 'Object sink failed:', e); }
    if (!ok) return;
    cutBackup = null; // a cut stays cut: the object now lives on the sink's layer
    n.destroy();
    cutFloatingNode = null;
    resetCutTool();
  }

  function selectionToSink(sink, isCut) {
    extractCutSelection(isCut);
    if (cutFloatingNode) sendFloatingToSink(sink);
  }

  function sinkSelectionButtons() {
    const out = [];
    objectSinks.forEach((s) => {
      const label = s.label || 'Layer';
      const c = createButton(`✂️ Cut → ${label}`, s.color || '#00838f', () => selectionToSink(s, true), `Cut the selection onto ${s.name || label}`);
      const k = createButton(`📋 Copy → ${label}`, s.color || '#00838f', () => selectionToSink(s, false), `Copy the selection onto ${s.name || label}`);
      c.dataset.sink = '1';
      k.dataset.sink = '1';
      out.push(c, k);
    });
    return out;
  }

  function sinkFloatingButtons() {
    return objectSinks.map((s) => createButton(`▤ Move to ${s.label || 'Layer'}`, s.color || '#00838f', () => sendFloatingToSink(s),
      `Keep this object editable on ${s.name || 'the layer'} instead of baking it`));
  }

  function getCropFromSelection() {
    const artLayer = getArtworkLayer();
    const baseImgNode = getBaseImageNode();
    if (!artLayer || !baseImgNode) return null;
    const baseCanvas = ensureCanvasSource(baseImgNode);
    if (!baseCanvas) return null;

    if (cutToolMode === 'ADJUSTING_BOX' && cutSelectionRect) {
      const pos = cutSelectionRect.position();
      const scaleX = cutSelectionRect.scaleX() || 1;
      const scaleY = cutSelectionRect.scaleY() || 1;
      const rawW = cutSelectionRect.width();
      const rawH = cutSelectionRect.height();

      let cropW = Math.round(rawW * Math.abs(scaleX));
      let cropH = Math.round(rawH * Math.abs(scaleY));
      let cropX = Math.round(scaleX < 0 ? pos.x - cropW : pos.x);
      let cropY = Math.round(scaleY < 0 ? pos.y - cropH : pos.y);
      if (cropW <= 0 || cropH <= 0) return null;

      cropX = Math.max(0, Math.min(baseCanvas.width - 1, cropX));
      cropY = Math.max(0, Math.min(baseCanvas.height - 1, cropY));
      cropW = Math.min(cropW, baseCanvas.width - cropX);
      cropH = Math.min(cropH, baseCanvas.height - cropY);
      if (cropW <= 0 || cropH <= 0) return null;

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cropW;
      cropCanvas.height = cropH;
      cropCanvas.getContext('2d').drawImage(baseCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const backupCanvas = document.createElement('canvas');
      backupCanvas.width = cropW;
      backupCanvas.height = cropH;
      backupCanvas.getContext('2d').drawImage(cropCanvas, 0, 0);

      return { isPoly: false, cropCanvas, backupCanvas, cropX, cropY, cropW, cropH, baseCanvas, artLayer };
    }

    if (cutToolMode === 'ADJUSTING_POLY' && polyPoints.length >= 3) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of polyPoints) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const cropX = Math.max(0, Math.floor(minX));
      const cropY = Math.max(0, Math.floor(minY));
      const endX = Math.min(baseCanvas.width, Math.ceil(maxX));
      const endY = Math.min(baseCanvas.height, Math.ceil(maxY));
      const cropW = endX - cropX;
      const cropH = endY - cropY;
      if (cropW <= 0 || cropH <= 0) return null;

      const backupCanvas = document.createElement('canvas');
      backupCanvas.width = cropW;
      backupCanvas.height = cropH;
      backupCanvas.getContext('2d').drawImage(baseCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cropW;
      cropCanvas.height = cropH;
      const cctx = cropCanvas.getContext('2d');
      cctx.save();
      cctx.beginPath();
      cctx.moveTo(polyPoints[0].x - cropX, polyPoints[0].y - cropY);
      for (let i = 1; i < polyPoints.length; i++) {
        cctx.lineTo(polyPoints[i].x - cropX, polyPoints[i].y - cropY);
      }
      cctx.closePath();
      cctx.clip();
      cctx.drawImage(baseCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
      cctx.restore();

      return {
        isPoly: true,
        polySnapshot: polyPoints.map(p => ({ x: p.x, y: p.y })),
        cropCanvas,
        backupCanvas,
        cropX,
        cropY,
        cropW,
        cropH,
        baseCanvas,
        artLayer
      };
    }

    if (cutToolMode === 'ADJUSTING_MASK' && maskCanvas && maskBounds) {
      const { x: cropX, y: cropY, w: cropW, h: cropH } = maskBounds;
      const backupCanvas = document.createElement('canvas');
      backupCanvas.width = cropW;
      backupCanvas.height = cropH;
      backupCanvas.getContext('2d').drawImage(baseCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cropW;
      cropCanvas.height = cropH;
      const cctx = cropCanvas.getContext('2d');
      cctx.drawImage(baseCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
      cctx.globalCompositeOperation = 'destination-in';
      cctx.drawImage(maskCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      return { isMask: true, maskSnapshot: maskCanvas, cropCanvas, backupCanvas, cropX, cropY, cropW, cropH, baseCanvas, artLayer };
    }

    return null;
  }

  function spawnFloatingCutNode(cropCanvas, centerX, centerY) {
    const w = cropCanvas.width;
    const h = cropCanvas.height;

    cutFloatingNode = new window.Konva.Image({
      image: cropCanvas,
      x: centerX,
      y: centerY,
      width: w,
      height: h,
      offsetX: w / 2,
      offsetY: h / 2,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 1,
      draggable: true
    });

    cutFloatingNode.on('dragmove', () => updateActionHudPosition());

    actionLayer.add(cutFloatingNode);
    cutToolMode = 'FLOATING_TRANSFORM';
    attachTransformer(cutFloatingNode);
    syncCanvasIsolation();
    renderToolPanels();
    updateActionHUD();
  }

  function extractCutSelection(isCut = false) {
    const cropResult = getCropFromSelection();
    if (!cropResult) return;
    const { isPoly, isMask, maskSnapshot, polySnapshot, cropCanvas, backupCanvas, cropX, cropY, cropW, cropH, baseCanvas, artLayer } = cropResult;

    cutBackup = { wasCut: isCut, x: cropX, y: cropY, image: backupCanvas };

    if (isCut) {
      const baseCtx = baseCanvas.getContext('2d');
      if (isMask && maskSnapshot) {
        baseCtx.save();
        baseCtx.globalCompositeOperation = 'destination-out';
        baseCtx.drawImage(maskSnapshot, cropX, cropY, cropW, cropH, cropX, cropY, cropW, cropH);
        baseCtx.restore();
      } else if (isPoly && polySnapshot) {
        baseCtx.save();
        baseCtx.beginPath();
        baseCtx.moveTo(polySnapshot[0].x, polySnapshot[0].y);
        for (let i = 1; i < polySnapshot.length; i++) {
          baseCtx.lineTo(polySnapshot[i].x, polySnapshot[i].y);
        }
        baseCtx.closePath();
        baseCtx.clip();
        baseCtx.clearRect(cropX, cropY, cropW, cropH);
        baseCtx.restore();
      } else {
        baseCtx.clearRect(cropX, cropY, cropW, cropH);
      }
      artLayer.batchDraw();
    }

    if (cutSelectionRect) { cutSelectionRect.destroy(); cutSelectionRect = null; }
    clearPolyVisuals();
    polyPoints = [];
    clearMaskSelection();

    spawnFloatingCutNode(cropCanvas, cropX + cropW / 2, cropY + cropH / 2);
  }

  function getFloatingNodeAsTightCanvas() {
    if (!cutFloatingNode) return null;
    const src = cutFloatingNode.image();
    const rot = cutFloatingNode.rotation();
    const sx = cutFloatingNode.scaleX();
    const sy = cutFloatingNode.scaleY();
    if (Math.abs(rot) < 1e-4 && sx === 1 && sy === 1) {
      return src;
    }

    const box = cutFloatingNode.getClientRect({ relativeTo: actionLayer });
    const w = Math.max(1, Math.ceil(box.width));
    const h = Math.max(1, Math.ceil(box.height));
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    const m = cutFloatingNode.getTransform().getMatrix();
    ctx.save();
    ctx.translate(-box.x, -box.y);
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(src, 0, 0, cutFloatingNode.width(), cutFloatingNode.height());
    ctx.restore();
    return out;
  }

  function saveCurrentAsStamp() {
    if (cutToolMode === 'FLOATING_TRANSFORM' && cutFloatingNode) {
      addStampFromCanvas(getFloatingNodeAsTightCanvas());
      return;
    }
    const cropResult = getCropFromSelection();
    if (cropResult) {
      addStampFromCanvas(cropResult.cropCanvas);
    }
  }

  function bakeFloatingNodeToBaseCanvas() {
    if (!cutFloatingNode) return false;
    return bakeCanvasToBase((ctx) => {
      const m = cutFloatingNode.getTransform().getMatrix();
      ctx.save();
      ctx.globalAlpha = cutFloatingNode.opacity();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.drawImage(cutFloatingNode.image(), 0, 0, cutFloatingNode.width(), cutFloatingNode.height());
      ctx.restore();
    });
  }

  function stampCopyFloatingNode() {
    if (bakeFloatingNodeToBaseCanvas()) {
      cutBackup = null;
      cutFloatingNode.x(cutFloatingNode.x() + 12);
      cutFloatingNode.y(cutFloatingNode.y() + 12);
      actionLayer?.batchDraw();
      updateActionHudPosition();
    }
  }

  function commitCutSelection() {
    if (!cutFloatingNode) return resetCutTool();
    bakeFloatingNodeToBaseCanvas();
    cutBackup = null;
    resetCutTool();
  }

  function resetCutTool() {
    if (cutBackup && cutBackup.wasCut) {
      const baseImgNode = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImgNode);
      if (baseCanvas) {
        const bctx = baseCanvas.getContext('2d');
        bctx.clearRect(cutBackup.x, cutBackup.y, cutBackup.image.width, cutBackup.image.height);
        bctx.drawImage(cutBackup.image, cutBackup.x, cutBackup.y);
        getBaseImageNode()?.getLayer()?.batchDraw();
      }
    }
    cutBackup = null;

    if (cutSelectionRect) { cutSelectionRect.destroy(); cutSelectionRect = null; }
    if (cutFloatingNode) { cutFloatingNode.destroy(); cutFloatingNode = null; }
    clearPolyVisuals();
    polyPoints = [];
    polyHoverPos = null;
    clearMaskSelection();
    attachTransformer(null);

    cutToolMode = 'IDLE';
    cutStartPos = null;
    syncCanvasIsolation();
    if (currentActiveTool === 'CUT_PASTE') renderToolPanels();
    updateActionHUD();
  }

  // Register Cut/Paste/Stamps as a Core tool using the exact same plugin interface
  registerTool({
    id: 'CUT_PASTE',
    label: '✂️ Cut, Paste & Stamps',
    description: 'Select part of the image to cut, copy, transform or save as a reusable stamp',
    order: 10,
    hasUncommittedWork: () => !!(cutFloatingNode || cutSelectionRect || cutToolMode === 'ADJUSTING_POLY' || cutToolMode === 'DRAWING_POLY' || cutToolMode === 'ADJUSTING_MASK'),
    getKeepRatioOverride: () => (cutToolMode === 'ADJUSTING_BOX' ? false : null),
    shouldShowCrosshair: () => (cutToolMode === 'IDLE' || cutToolMode === 'DRAWING_POLY' || cutToolMode === 'SELECTING' || cutToolMode === 'ADJUSTING_MASK'),
    getTransformableNode: () => (cutToolMode === 'FLOATING_TRANSFORM' ? cutFloatingNode : null),
    getNudgeFallbackNode: () => cutSelectionRect,
    onDeactivate: () => resetCutTool(),
    onReset: () => resetCutTool(),
    onContextMenu: () => (cutToolMode === 'DRAWING_POLY'),
    onShieldRightClick: () => {
      if (cutToolMode === 'DRAWING_POLY') undoLastPolyPoint();
    },
    onShieldDown: (pos, evt) => {
      if (cutSelectionMode === 'WAND' || cutToolMode === 'ADJUSTING_MASK') handleWandShieldDown(pos, evt);
      else if (cutSelectionMode === 'POLYGON') handlePolyShieldDown(pos);
      else handleCutPointerDown(pos);
    },
    onShieldDblClick: () => {
      if (cutSelectionMode === 'POLYGON' && cutToolMode === 'DRAWING_POLY') {
        closePolygonSelection();
      }
    },
    onPointerMove: (pos, evt) => {
      if (cutSelectionMode === 'WAND' || cutToolMode === 'ADJUSTING_MASK') {
        handleWandPointerMove(pos, evt);
      } else if (cutToolMode === 'SELECTING') {
        handleCutPointerMove(pos);
      } else if (cutToolMode === 'DRAWING_POLY') {
        polyHoverPos = pos;
        updatePolyPreview();
      }
    },
    onPointerUp: () => {
      if (cutToolMode === 'SELECTING') handleCutPointerUp();
      else if (wandPress || brushStroke) handleWandPointerUp();
    },
    onCommit: () => {
      if (cutToolMode === 'DRAWING_POLY' && polyPoints.length >= 3) closePolygonSelection();
      else if (cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY') extractCutSelection(true);
      else if (cutToolMode === 'ADJUSTING_MASK' && maskBounds) extractCutSelection(true);
      else if (cutToolMode === 'FLOATING_TRANSFORM') commitCutSelection();
    },
    onKeyDown: (e) => {
      if (e.key === 'Backspace' && cutToolMode === 'DRAWING_POLY') {
        e.preventDefault();
        undoLastPolyPoint();
        return true;
      }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'i' &&
          (cutToolMode === 'ADJUSTING_MASK' || cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY' || cutSelectionMode === 'WAND')) {
        e.preventDefault();
        invertSelection();
        return true;
      }
      if (cutToolMode === 'ADJUSTING_MASK') {
        if (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'z')) {
          e.preventDefault();
          undoMaskOp();
          return true;
        }
      }
      if (cutSelectionMode === 'WAND' && (e.key === '[' || e.key === ']')) {
        const step = Math.max(1, Math.round(wandCfg.brushSize * 0.15));
        wandCfg.brushSize = Math.max(2, Math.min(200, wandCfg.brushSize + (e.key === ']' ? step : -step)));
        notifyConfigChanged();
        actionLayer?.batchDraw();
        updateActionHUD();
        renderToolPanels();
        return true;
      }
      return false;
    },
    getHudAnchor: () => {
      if (cutFloatingNode) return cutFloatingNode;
      if (cutSelectionRect) return cutSelectionRect;
      if (cutToolMode === 'ADJUSTING_MASK') return getMaskAnchor();
      if (polyPoints.length > 0 && (cutToolMode === 'DRAWING_POLY' || cutToolMode === 'ADJUSTING_POLY')) {
        let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of polyPoints) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
        return { x: (minX + maxX) / 2, y: maxY };
      }
      return null;
    },
    renderHud: (hud) => {
      if (cutToolMode === 'DRAWING_POLY') {
        const row = makeRow();
        const hint = document.createElement('span');
        hint.textContent = `Polygon: ${polyPoints.length} pt${polyPoints.length === 1 ? '' : 's'}`;
        css(hint, { color: '#00e5ff', fontWeight: 'bold', marginRight: '4px' });
        row.appendChild(hint);
        if (polyPoints.length >= 3) {
          row.appendChild(createButton('✓ Close Polygon', '#2e7d32', closePolygonSelection, 'Close polygon (or click start point / Enter / Double-click)'));
        }
        row.appendChild(createButton('↩ Undo Pt', '#37474f', undoLastPolyPoint, 'Remove last point (Backspace / Right-Click)'));
        row.appendChild(createButton('✕ Cancel', '#c62828', resetCutTool));
        hud.appendChild(row);
        hud.appendChild(makeHint('Click to add points · <b>Enter</b> or click the first point to close · <b>Right-click</b> undoes'));
        return true;
      }
      if (cutToolMode === 'ADJUSTING_BOX' || cutToolMode === 'ADJUSTING_POLY') {
        hud.appendChild(makeRow(
          createButton('✂️ Cut', '#2e7d32', () => extractCutSelection(true)),
          createButton('📋 Copy', '#1565c0', () => extractCutSelection(false)),
          createButton('💾 Save Stamp', '#7b1fa2', saveCurrentAsStamp),
          createButton('✕ Cancel', '#c62828', resetCutTool)
        ));
        hud.appendChild(makeRow(
          ...sinkSelectionButtons(),
          createButton('⇆ Invert', '#3949ab', invertSelection, 'Invert selection (Ctrl+Shift+I)'),
          createButton('🖌️ Refine', '#37474f', startRefineBrush, 'Turn into a refinable selection and paint to add / erase')
        ));
        hud.appendChild(makeHint(cutToolMode === 'ADJUSTING_BOX'
          ? 'Drag box or handles to adjust · <b>Enter</b> = Cut · <b>Esc</b> = Cancel'
          : 'Drag the points to adjust · <b>Enter</b> = Cut · <b>Esc</b> = Cancel'));
        return true;
      }
      if (cutToolMode === 'ADJUSTING_MASK') {
        maskHudRows(hud);
        return true;
      }
      if (cutToolMode === 'FLOATING_TRANSFORM' && cutFloatingNode) {
        hud.appendChild(createSharedTransformHudRow(cutFloatingNode));
        hud.appendChild(makeRow(
          createButton('📌 Stamp Copy', '#00695c', stampCopyFloatingNode, 'Bake a copy to canvas and keep floating object'),
          createButton('💾 Save Stamp', '#7b1fa2', saveCurrentAsStamp),
          ...sinkFloatingButtons(),
          createButton('✓ Commit', '#2e7d32', commitCutSelection, 'Bake onto canvas (Enter)'),
          createButton('✕ Discard', '#c62828', resetCutTool, 'Discard (Esc)')
        ));
        hud.appendChild(makeHint('Drag to move · <b>Arrows</b> nudge · <b>Shift</b> flips ratio lock · <b>Enter</b> commit · <b>Esc</b> discard'));
        return true;
      }
      return false;
    },
    renderPanel: (flyout) => {
      const modeTitle = document.createElement('div');
      modeTitle.textContent = 'Selection Shape:';
      css(modeTitle, { fontWeight: 'bold', color: '#00e5ff' });
      flyout.appendChild(modeTitle);

      const modeRow = document.createElement('div');
      css(modeRow, { display: 'flex', gap: '4px' });

      const shapeBtn = (mode, label) => {
        const b = createButton(label, cutSelectionMode === mode ? '#00695c' : '#282b3b', () => {
          if (cutSelectionMode === mode) return;
          if (cutToolMode !== 'IDLE' && cutToolMode !== 'FLOATING_TRANSFORM') resetCutTool();
          cutSelectionMode = mode;
          renderToolPanels();
        });
        b.style.flex = '1';
        b.style.padding = '4px 2px';
        return b;
      };
      modeRow.appendChild(shapeBtn('RECT', '▭ Rect'));
      modeRow.appendChild(shapeBtn('POLYGON', '⬠ Polygon'));
      modeRow.appendChild(shapeBtn('WAND', '🪄 Wand'));
      flyout.appendChild(modeRow);

      if (cutSelectionMode !== 'WAND') {
        const hint = document.createElement('div');
        hint.textContent = cutSelectionMode === 'RECT'
          ? 'Drag on canvas to box-select. Drag edges to stretch.'
          : 'Click vertices on canvas. Click start point, dbl-click, or Enter to close. Right-click/Backspace undoes.';
        css(hint, { fontSize: '10px', color: '#aeb4d0', lineHeight: '1.35' });
        flyout.appendChild(hint);
      } else if (cutToolMode !== 'FLOATING_TRANSFORM') {
        flyout.appendChild(buildWandPanel());
      }

      if (cutToolMode === 'FLOATING_TRANSFORM' && cutFloatingNode) {
        const tfBox = buildTransformControlsBox({ node: cutFloatingNode, includeOpacity: true });
        if (tfBox) flyout.appendChild(tfBox);
      }

      flyout.appendChild(buildStampLibrary());
    }
  });

  // =========================================================================
  // 7. KEYBOARD SHORTCUTS
  // =========================================================================
  window.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;
    const isTyping = isTextEntry(activeEl);

    if (e.key === 'Shift') {
      isShiftHeld = true;
      if (activeTransformer) {
        activeTransformer.keepRatio(getDesiredKeepRatio());
        actionLayer?.batchDraw();
      }
    }

    if (e.code === 'Space' && !isTyping && isCanvasInputBlocked()) {
      isSpacePanning = true;
      syncCanvasIsolation();
    }

    if (isTyping) {
      if (e.key === 'Escape') activeEl.blur();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && isCanvasInputBlocked()) {
      const step = e.shiftKey ? 10 : 1;
      let dx = 0, dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      if (e.key === 'ArrowRight') dx = step;
      if (e.key === 'ArrowUp') dy = -step;
      if (e.key === 'ArrowDown') dy = step;
      if (nudgeActiveNode(dx, dy)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    const def = getActiveToolDef();
    if (def && typeof def.onKeyDown === 'function' && def.onKeyDown(e)) {
      return;
    }

    if (e.key === 'Enter') {
      if (def && typeof def.onCommit === 'function') {
        def.onCommit();
      }
    } else if (e.key === 'Escape') {
      if (perspectiveEditMode || guideStates.perspectivePopoverOpen) {
        closeAndLockPerspectivePopover();
      } else if (currentActiveTool === 'RULER_DRAW') {
        switchTool('NONE');
      } else if (def) {
        if (typeof def.hasUncommittedWork === 'function' && def.hasUncommittedWork() &&
            typeof def.onReset === 'function') {
          def.onReset();
        } else {
          switchTool('NONE');
        }
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') {
      isShiftHeld = false;
      if (activeTransformer) {
        activeTransformer.keepRatio(getDesiredKeepRatio());
        actionLayer?.batchDraw();
      }
    }
    if (e.code === 'Space' && isSpacePanning) {
      isSpacePanning = false;
      syncCanvasIsolation();
    }
  });

  // =========================================================================
  // 8. PUBLIC CORE API (window.NAICreativeStudio)
  // =========================================================================
  const StudioAPI = {
    version: '5.4-core',
    PANEL_ATTR,

    // Registration
    registerTool,
    getActiveToolId: () => currentActiveTool,
    switchTool,

    // UI & Storage helpers
    lsGet,
    lsSet,
    css,
    inOwnUi,
    createButton,
    createColorPicker,
    makeRow,
    makeHint,
    keepCanvasFocus,
    ui,
    bindPersistentConfig,
    isTextEntry,
    requestRenderPanel: renderToolPanels,
    requestUpdateHud: updateActionHUD,
    requestUpdateHudPosition: updateActionHudPosition,
    syncIsolation: syncCanvasIsolation,

    // Konva & Canvas helpers
    getStage,
    isCanvasActive,
    getArtworkLayer,
    getBaseImageNode,
    getCanvasDimensions,
    getViewportCenter,
    getCanvasPointerPos,
    ensureCanvasSource,
    bakeCanvasToBase,
    getGuidesLayer: () => guidesLayer,
    getActionLayer: () => actionLayer,
    getTransformer: () => activeTransformer,
    initLayers,
    attachTransformer,
    bindHandleCursor,
    setContentCursor,

    // State queries
    isShiftHeld: () => isShiftHeld,
    isSpacePanning: () => isSpacePanning,
    isMiddlePanning: () => isMiddlePanning,
    isFloatingRatioLocked: () => floatingRatioLocked,
    setFloatingRatioLocked: (val) => {
      floatingRatioLocked = !!val;
      if (activeTransformer) activeTransformer.keepRatio(getDesiredKeepRatio());
    },
    getDesiredKeepRatio,

    // Transform & Stamp helpers
    flipNodeH,
    flipNodeV,
    rotateNodeBy,
    setNodeRotation,
    resetNodeTransform,
    buildTransformControlsBox,
    createSharedTransformHudRow,
    syncTransformFlyoutInputs,
    addStampFromCanvas,

    // Selection & object hand-off
    registerObjectSink,
    getSelectionMask: () => (cutToolMode === 'ADJUSTING_MASK' && maskCanvas && maskBounds)
      ? { canvas: maskCanvas, bounds: { ...maskBounds } } : null
  };

  window.NAICreativeStudio = StudioAPI;
  initStampLibrary();

  // =========================================================================
  // 9. THROTTLED SPA WATCHER (MutationObserver + 1s safety tick)
  // =========================================================================
  function tick() {
    const canvasOpen = isCanvasActive();

    if (canvasOpen) {
      ensureUiStyle();
      initLayers();
      if (!suiteContainer.isConnected) document.body.appendChild(suiteContainer);
      if (suiteContainer.style.display !== 'flex') {
        suiteContainer.style.display = 'flex';
        applySuitePos();
      }
      mountGuidesControls();
      updateGuideButtons();
      updateSuiteStatusBadge();
      if (guideStates.perspectivePopoverOpen) updatePopoverPosition();
      updateActionHudPosition();
    } else {
      if (suiteContainer.isConnected) suiteContainer.style.display = 'none';
      if (currentActiveTool !== 'NONE') switchTool('NONE', true);
      if (perspectiveEditMode || guideStates.perspectivePopoverOpen) closeAndLockPerspectivePopover();
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      try {
        tick();
      } catch (err) {
        console.error(LOG, err);
      }
    }, 150);
  }

  const observer = new MutationObserver((mutations) => {
    const allOwn = mutations.every(m => m.target && m.target.nodeType === 1 && inOwnUi(m.target));
    if (!allOwn) schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(schedule, 1000);
  schedule();

  window.dispatchEvent(new CustomEvent('nai-creative-studio-ready', { detail: StudioAPI }));
})();