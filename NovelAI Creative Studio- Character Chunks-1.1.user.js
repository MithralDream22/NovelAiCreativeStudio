// ==UserScript==
// @name         NovelAI Creative Studio: Character Chunks
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Floating menu listing your Prompt Chunks. One click adds a chunk as a new character (prompt + name), ⤵ inserts it at the cursor, and rows can be dragged into any prompt field. Uses NovelAI Creative Studio Core.
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * HOW IT WORKS
 * - Your chunks are copied from NovelAI's own Prompt Chunks menu whenever that menu is
 *   open, and kept in localStorage so this list works while the menu is closed.
 *   Open NovelAI's Prompt Chunks menu once after installing, and again after editing chunks.
 * - "👤+" clicks NovelAI's ＋ button → "Other", then fills in the new character's
 *   name field and prompt, the same way you would by hand. The ＋ button has no label,
 *   so the script learns it the first time you (or the one-time setup) open that menu.
 * - "⤵" inserts the chunk at the cursor in the last prompt field you clicked.
 * - Drag a row into any prompt field to drop the text there. NovelAI's own chunk menu
 *   (click to insert, drag to reorder) is not touched.
 *
 * Nothing here depends on NovelAI's generated class names. It finds things by their
 * tooltips ("Edit Chunk", "Edit Category"), button texts ("Other", "Add Character") and
 * the "Character N" placeholder. If NovelAI renames any of those, edit CONFIG below.
 * Problems are logged to the console (F12) with the prefix [NAI Character Chunks].
 */

(function () {
  'use strict';

  const LOG = '[NAI Character Chunks]';

  /* ------------------------------------------------------------------ */
  /*  Settings / hooks into NovelAI's UI                                 */
  /* ------------------------------------------------------------------ */
  const CONFIG = {
    characterTypeButton: 'Other',                           // option clicked to create the character
    addCharacterButton: [/^\+?\s*add\s+character$/i, /^\+?\s*character$/i], // fallback only; the ＋ button is learned
    namePlaceholder: /^character\s*\d+$/i,                  // placeholder of character name boxes
    editChunkTitle: 'Edit Chunk',
    editCategoryTitle: 'Edit Category',
    chunkTitleSuffix: /\s*Click to insert, drag to reorder\s*$/,
    hideWhileCanvasOpen: true,                              // hide while the inpaint/canvas editor is open
    waitMs: 3000,                                           // how long to wait for NovelAI to react
  };

  const CACHE_KEY = 'nai_cs_chunks_cache_v1';
  const UI_KEY = 'nai_cs_chunks_ui_v1';

  /* ------------------------------------------------------------------ */
  /*  Wait for Creative Studio Core (load order isn't guaranteed)        */
  /* ------------------------------------------------------------------ */
  function fallbackCore() {
    const PANEL_ATTR = 'data-nai-suite';
    return {
      PANEL_ATTR,
      lsGet: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
      lsSet: (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
      inOwnUi: (el) => !!(el && el.closest && el.closest('[' + PANEL_ATTR + ']')),
      keepCanvasFocus: (el) => { el.addEventListener('mousedown', (e) => e.preventDefault()); return el; },
      isCanvasActive: () => false,
    };
  }

  let started = false;
  function boot(core) {
    if (started) return;
    started = true;
    try { start(core); } catch (err) { console.error(LOG, err); }
  }
  if (window.NAICreativeStudio) {
    boot(window.NAICreativeStudio);
  } else {
    window.addEventListener('nai-creative-studio-ready', (e) => boot(e.detail || window.NAICreativeStudio));
    const poll = setInterval(() => { if (window.NAICreativeStudio) { clearInterval(poll); boot(window.NAICreativeStudio); } }, 250);
    setTimeout(() => {
      clearInterval(poll);
      if (!started) {
        console.warn(LOG, 'Creative Studio Core not found, running on its own.');
        boot(fallbackCore());
      }
    }, 8000);
  }

  /* ------------------------------------------------------------------ */
  function start(S) {
    const PANEL_ATTR = S.PANEL_ATTR || 'data-nai-suite';
    const inOwnUi = S.inOwnUi;
    const keepFocus = S.keepCanvasFocus;

    /* ---------------- generic DOM helpers ---------------- */
    const isVisible = (el) => !!(el && el.isConnected && el.getClientRects().length);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    async function waitFor(fn, timeout) {
      const end = Date.now() + timeout;
      for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() > end) return null;
        await sleep(50);
      }
    }

    const valueSetters = {
      INPUT: Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set,
      TEXTAREA: Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set,
    };
    // React-controlled fields need the native setter + an input event to notice a change.
    function setFieldValue(el, value) {
      valueSetters[el.tagName].call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Inserts text the way typing/pasting would, so NovelAI's editor records it properly.
    function insertText(ed, text, replaceAll) {
      ed.focus({ preventScroll: true });
      if (ed.tagName === 'TEXTAREA' || ed.tagName === 'INPUT') {
        if (replaceAll) ed.select();
        const before = ed.value;
        let ok = false;
        try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
        if (!ok || ed.value === before) {
          const s = ed.selectionStart ?? ed.value.length, e2 = ed.selectionEnd ?? s;
          setFieldValue(ed, replaceAll ? text : ed.value.slice(0, s) + text + ed.value.slice(e2));
        }
        return;
      }
      // contenteditable editor (e.g. ProseMirror)
      if (replaceAll) {
        const r = document.createRange();
        r.selectNodeContents(ed);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      const before = ed.textContent;
      let ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      if (!ok || ed.textContent === before) {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
    }

    function el(tag, cls, text) {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }
    function btn(label, title, onClick, cls) {
      const b = el('button', 'nai-cs-btn ncc-btn' + (cls ? ' ' + cls : ''), label);
      b.type = 'button';
      b.title = title;
      keepFocus(b); // clicking must not steal focus from the prompt field
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); });
      return b;
    }

    /* ---------------- persistent state ---------------- */
    const load = (key, def) => { try { return Object.assign(def, JSON.parse(S.lsGet(key) || '{}')); } catch (e) { return def; } };
    let cache = load(CACHE_KEY, { chunks: [], categories: [], syncedAt: 0 });
    const uiState = load(UI_KEY, { open: true, left: 16, top: 150, category: '__all', query: '' });
    const saveUi = () => S.lsSet(UI_KEY, JSON.stringify(uiState));

    /* ---------------- reading NovelAI's Prompt Chunks menu ---------------- */
    const own = (list) => list.filter((n) => !inOwnUi(n));

    function readCategoryHeader(header) {
      const texts = [...header.children]
        .filter((c) => c.tagName === 'SPAN')
        .map((c) => c.textContent.trim())
        .filter(Boolean);
      const countTxt = texts.find((t) => /^\d+$/.test(t));
      return {
        name: texts.find((t) => !/^\d+$/.test(t)) || header.textContent.replace('✎', '').trim(),
        count: countTxt ? parseInt(countTxt, 10) : null,
        color: header.getAttribute('color') || '',
      };
    }

    function readChunkName(chunkEl) {
      const span = [...chunkEl.children].find((c) => c.tagName === 'SPAN');
      return (span ? span.textContent : chunkEl.textContent.replace('✎', '')).trim();
    }

    // Tooltips may be shortened for very long prompts, so try the full text from React first.
    function fullPromptFromReact(chunkEl, name, titleText) {
      if (!titleText) return null;
      try {
        const key = Object.keys(chunkEl).find((k) => k.startsWith('__reactFiber$'));
        let f = key ? chunkEl[key] : null;
        const head = titleText.slice(0, 24);
        for (let i = 0; f && i < 10; i++, f = f.return) {
          const props = f.memoizedProps;
          if (!props || typeof props !== 'object') continue;
          for (const v of Object.values(props)) {
            if (!v || typeof v !== 'object' || Array.isArray(v) || v.$$typeof) continue;
            const strs = Object.values(v).filter((x) => typeof x === 'string');
            if (!strs.includes(name)) continue;
            const best = strs
              .filter((s) => s !== name && s.startsWith(head) && s.length >= titleText.length)
              .sort((a, b) => b.length - a.length)[0];
            if (best) return best;
          }
        }
      } catch (e) { /* fall back to the tooltip */ }
      return null;
    }

    function scrapeChunkMenu() {
      const editBtns = own([...document.querySelectorAll(`button[title="${CONFIG.editChunkTitle}"]`)]);
      const catBtns = own([...document.querySelectorAll(`button[title="${CONFIG.editCategoryTitle}"]`)]);
      if (!editBtns.length && !catBtns.length) return null; // menu not open

      const categories = catBtns.map((b) => ({ btn: b, ...readCategoryHeader(b.parentElement) }));

      const categoryOf = (chunkEl) => {
        for (let a = chunkEl.parentElement; a && a !== document.body; a = a.parentElement) {
          const inside = categories.filter((c) => a.contains(c.btn));
          if (inside.length === 1) return inside[0].name;
          if (inside.length > 1) return '';
        }
        return '';
      };

      const rendered = editBtns.map((b) => {
        const chunkEl = b.parentElement;
        const name = readChunkName(chunkEl);
        const title = (chunkEl.getAttribute('title') || '').replace(CONFIG.chunkTitleSuffix, '');
        return {
          name,
          prompt: fullPromptFromReact(chunkEl, name, title) || title,
          color: chunkEl.getAttribute('color') || '',
          category: categoryOf(chunkEl),
        };
      });

      // A collapsed category doesn't render its chunks. Keep the saved ones for it.
      const chunks = [];
      const catNames = new Set(['', ...categories.map((c) => c.name)]);
      for (const name of catNames) {
        const here = rendered.filter((c) => c.category === name);
        const header = categories.find((c) => c.name === name);
        const expected = header ? header.count : null;
        if (expected !== null && here.length < expected) {
          chunks.push(...cache.chunks.filter((c) => c.category === name));
        } else {
          chunks.push(...here);
        }
      }
      return {
        chunks,
        categories: categories.map(({ name, color }) => ({ name, color })),
      };
    }

    function syncFromMenu() {
      const data = scrapeChunkMenu();
      if (!data) return;
      const changed = JSON.stringify(data.chunks) !== JSON.stringify(cache.chunks) ||
        JSON.stringify(data.categories) !== JSON.stringify(cache.categories);
      cache = { ...data, syncedAt: Date.now() };
      S.lsSet(CACHE_KEY, JSON.stringify(cache));
      if (changed) renderList();
      renderFooter();
    }

    /* ---------------- talking to NovelAI's character section ---------------- */
    const buttonsByText = (test) =>
      own([...document.querySelectorAll('button')]).filter((b) => isVisible(b) && test(b.textContent.trim()));

    const findTypeButton = () => buttonsByText((t) => t === CONFIG.characterTypeButton)[0] || null;
    const nameInputs = () =>
      own([...document.querySelectorAll('input')]).filter((i) => CONFIG.namePlaceholder.test(i.placeholder || ''));

    // The prompt editor that belongs to the same character box as `nameInput`.
    function findPromptEditor(nameInput) {
      for (let a = nameInput.parentElement, i = 0; a && i < 10; a = a.parentElement, i++) {
        if (nameInputs().filter((n) => a.contains(n)).length > 1) return null; // left the box
        const ed = a.querySelector('textarea, [contenteditable="true"]');
        if (ed) return ed;
      }
      return null;
    }

    /* ---------------- the "+" button that opens Female / Male / Other ----------------
     * It has no text or tooltip, so the script learns it. Whenever a button click makes
     * the "Other" option appear, that button is remembered by its icon, nearby label and
     * position. This happens whether the click was yours or prompted by the 👤+ setup. */
    const MENU_BTN_KEY = 'nai_cs_chunks_charbtn_v1';
    let menuBtnPrint = null;
    try { menuBtnPrint = JSON.parse(S.lsGet(MENU_BTN_KEY) || 'null'); } catch (e) { menuBtnPrint = null; }

    const strHash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
    function normalizeImage(v) {
      if (/url\(["']?data:/.test(v)) return 'data:' + strHash(v);
      const m = v.match(/url\(["']?([^"')]+)/);
      if (!m) return v;
      const file = m[1].split(/[?#]/)[0].split('/').pop();
      return file.replace(/[.\-_](?=[0-9a-f]*\d)[0-9a-f]{6,}(?=\.)/g, ''); // drop build hashes
    }
    function iconSig(b) {
      for (const n of [b, ...b.querySelectorAll('*')]) {
        const cs = getComputedStyle(n);
        for (const v of [cs.maskImage, cs.webkitMaskImage, cs.backgroundImage]) {
          if (v && v !== 'none') return normalizeImage(v);
        }
      }
      const svg = b.querySelector('svg');
      return svg ? 'svg:' + strHash(svg.innerHTML) : '';
    }
    function contextText(b) {
      for (let a = b.parentElement, i = 0; a && i < 4; a = a.parentElement, i++) {
        const t = (a.innerText || '').trim().replace(/\s+/g, ' ');
        if (t) return t.length <= 40 ? t : '';
      }
      return '';
    }
    const visibleButtons = () => own([...document.querySelectorAll('button')]).filter(isVisible);

    function fingerprint(b) {
      const icon = iconSig(b);
      return {
        icon,
        text: b.textContent.trim(),
        title: b.title || b.getAttribute('aria-label') || '',
        context: contextText(b),
        cls: b.className,
        index: icon ? visibleButtons().filter((x) => iconSig(x) === icon).indexOf(b) : -1,
      };
    }
    function learnMenuButton(b) {
      menuBtnPrint = fingerprint(b);
      S.lsSet(MENU_BTN_KEY, JSON.stringify(menuBtnPrint));
    }
    function forgetMenuButton() {
      menuBtnPrint = null;
      try { localStorage.removeItem(MENU_BTN_KEY); } catch (e) { /* ignore */ }
    }

    function findMenuButton() {
      const fp = menuBtnPrint;
      if (fp) {
        const all = visibleButtons();
        const sameIcon = fp.icon ? all.filter((b) => iconSig(b) === fp.icon) : [];
        let best = null, bestScore = 0;
        for (const b of all) {
          let s = 0;
          if (fp.icon && sameIcon.includes(b)) s += 3;
          if (fp.text && b.textContent.trim() === fp.text) s += 3;
          if (fp.title && (b.title || b.getAttribute('aria-label')) === fp.title) s += 3;
          if (fp.context && contextText(b) === fp.context) s += 2;
          if (fp.cls && b.className === fp.cls) s += 2;
          if (fp.index >= 0 && sameIcon.indexOf(b) === fp.index) s += 1;
          if (s > bestScore) { best = b; bestScore = s; }
        }
        if (bestScore >= 3) return best;
      }
      // Fallback for versions that have a labelled "Add Character" button.
      return buttonsByText((t) => CONFIG.addCharacterButton.some((rx) => rx.test(t)))[0] || null;
    }

    // Passive learning: did this click make the "Other" option appear?
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest && e.target.closest('button');
      if (!b || inOwnUi(b) || findTypeButton()) return;
      const t0 = Date.now();
      const check = () => {
        if (findTypeButton()) { if (b.isConnected) learnMenuButton(b); return; }
        if (Date.now() - t0 < 1000) setTimeout(check, 100);
      };
      setTimeout(check, 50);
    }, true);

    let busy = false;
    async function addAsCharacter(chunk) {
      if (busy) return;
      busy = true;
      setStatus(`Adding “${chunk.name}”…`);
      try {
        const before = new Set(nameInputs());
        let typeBtn = findTypeButton();
        if (!typeBtn) {
          const menuBtn = findMenuButton();
          if (menuBtn) {
            if (menuBtn.disabled) throw new Error('NovelAI won’t add another character (limit reached?).');
            menuBtn.click();
            typeBtn = await waitFor(findTypeButton, 1500);
            if (!typeBtn) {
              forgetMenuButton(); // layout changed: learn it again below
              document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            }
          }
        }
        if (!typeBtn) {
          // One-time setup: let the user show us the button.
          setStatus(`One-time setup: click NovelAI’s ＋ button that opens Female / Male / ${CONFIG.characterTypeButton}. ` +
            `I’ll remember it and finish adding “${chunk.name}”.`, 'info', true);
          typeBtn = await waitFor(findTypeButton, 30000);
          if (!typeBtn) throw new Error('Setup timed out. Click 👤+ to try again.');
          await sleep(150); // let the passive learner store the button
          setStatus(`Adding “${chunk.name}”…`);
        }
        typeBtn.click();

        const nameInput = await waitFor(() => {
          const now = nameInputs();
          const fresh = now.filter((i) => !before.has(i));
          if (fresh.length === 1) return fresh[0];
          return now.length > before.size ? now[now.length - 1] : null;
        }, CONFIG.waitMs);
        if (!nameInput) throw new Error('No new character box appeared.');

        const editor = await waitFor(() => findPromptEditor(nameInput), 1500);
        if (!editor) throw new Error('New character added, but its prompt field wasn’t found. Name and prompt not filled in.');

        nameInput.focus({ preventScroll: true });
        setFieldValue(nameInput, chunk.name);
        await sleep(30);
        insertText(editor, chunk.prompt, true);
        nameInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        setStatus(`✓ Added “${chunk.name}” as a new character.`, 'ok');
      } catch (err) {
        console.warn(LOG, err);
        setStatus(err.message || String(err), 'err');
      } finally {
        busy = false;
      }
    }

    // Remember the last prompt field the user was in, for "insert at cursor".
    let lastEditor = null;
    document.addEventListener('focusin', (e) => {
      const t = e.target;
      if (!t || inOwnUi(t)) return;
      if (t.tagName === 'TEXTAREA') lastEditor = t;
      else if (t.closest) {
        const ce = t.closest('[contenteditable="true"]');
        if (ce) lastEditor = ce;
      }
    }, true);

    function insertAtCursor(chunk) {
      if (!lastEditor || !lastEditor.isConnected) {
        setStatus('Click into a prompt field first, then press ⤵.', 'err');
        return;
      }
      insertText(lastEditor, chunk.prompt, false);
      setStatus(`✓ Inserted “${chunk.name}”.`, 'ok');
    }

    /* ---------------- styles ---------------- */
    const style = el('style');
    style.id = 'nai-chunks-panel-style';
    style.textContent = `
      #nai-chunks-panel { position: fixed; z-index: 99998; display: none; flex-direction: column; gap: 4px;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-size: 11px; color: #e0e0e6;
        max-width: calc(100vw - 16px); }
      #nai-chunks-panel .ncc-head { display: flex; align-items: center; gap: 4px; user-select: none; }
      #nai-chunks-panel .ncc-grip { padding: 7px 5px; font-size: 12px; font-weight: bold; color: #8e95b5;
        background: #1e202e; border: 1px solid #3c4058; border-radius: 5px; cursor: move; touch-action: none; }
      #nai-chunks-panel .ncc-toggle { padding: 7px 11px; font-size: 12px; font-weight: bold; color: #fff;
        background: #1e202e; border: 1px solid #00e5ff; border-radius: 5px; cursor: pointer;
        box-shadow: 0 4px 14px rgba(0,0,0,.5); }
      #nai-chunks-panel .ncc-body { display: flex; flex-direction: column; gap: 6px; width: 270px; max-height: 70vh;
        padding: 8px; box-sizing: border-box; background: rgba(20,22,34,.96); border: 1px solid #3c4058;
        border-radius: 5px; box-shadow: 0 6px 18px rgba(0,0,0,.65); }
      #nai-chunks-panel .ncc-search { width: 100%; box-sizing: border-box; padding: 5px 7px; font: inherit; font-size: 12px;
        color: #fff; background: #1b1e2c; border: 1px solid #393e5a; border-radius: 6px; }
      #nai-chunks-panel .ncc-search:focus { outline: none; border-color: #00e5ff; }
      #nai-chunks-panel .ncc-chips { display: flex; flex-wrap: wrap; gap: 3px; }
      #nai-chunks-panel .ncc-chip { max-width: 100%; padding: 3px 8px; font-size: 10.5px; font-weight: 600; color: #c8ccdf;
        background: #1f2233; border: 1px solid #3c4058; border-radius: 999px; cursor: pointer;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #nai-chunks-panel .ncc-chip.on { background: #0f4a48; border-color: #00e5ff; color: #fff; }
      #nai-chunks-panel .ncc-chip .n { opacity: .55; margin-left: 4px; font-weight: 500; }
      #nai-chunks-panel .ncc-list { display: flex; flex-direction: column; gap: 3px; flex: 1; min-height: 0; overflow-y: auto;
        scrollbar-width: thin; scrollbar-color: #3d4260 transparent; }
      #nai-chunks-panel .ncc-group { padding: 5px 2px 1px; font-size: 9.5px; font-weight: 700; letter-spacing: .5px;
        text-transform: uppercase; color: #8a91b4; }
      #nai-chunks-panel .ncc-row { display: flex; align-items: center; gap: 6px; padding: 3px 3px 3px 7px;
        background: #232638; border: 1px solid #3c4058; border-radius: 6px; cursor: grab; }
      #nai-chunks-panel .ncc-row:hover { border-color: #00e5ff; }
      #nai-chunks-panel .ncc-dot { flex: 0 0 auto; width: 9px; height: 9px; border-radius: 50%; border: 1px solid rgba(255,255,255,.3); }
      #nai-chunks-panel .ncc-name { flex: 1; min-width: 0; font-size: 11.5px; font-weight: 600;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #nai-chunks-panel .ncc-btn { flex: 0 0 auto; min-width: 26px; height: 24px; padding: 0 6px; font-size: 11px; font-weight: 600;
        color: #dfe2ee; background: #2a2e42; border: 1px solid #393e5a; border-radius: 5px; cursor: pointer; }
      #nai-chunks-panel .ncc-btn.main { background: #1d4e4a; border-color: #00b8cc; color: #fff; }
      #nai-chunks-panel .ncc-btn:disabled { opacity: .4; cursor: default; }
      #nai-chunks-panel .ncc-status { min-height: 14px; font-size: 10.5px; line-height: 1.35; color: #9aa1c4; }
      #nai-chunks-panel .ncc-status.ok { color: #a5d6a7; }
      #nai-chunks-panel .ncc-status.err { color: #ff8a80; }
      #nai-chunks-panel .ncc-status.info { color: #ffcc80; font-weight: 600; }
      #nai-chunks-panel .ncc-hint, #nai-chunks-panel .ncc-empty { font-size: 10px; line-height: 1.4; color: #8e95b5; }
      #nai-chunks-panel .ncc-empty { padding: 10px 4px; text-align: center; font-style: italic; }
      #nai-chunks-panel .ncc-hint b { color: #e0e0e6; }
    `;

    /* ---------------- panel ---------------- */
    const panel = el('div');
    panel.id = 'nai-chunks-panel';
    panel.setAttribute(PANEL_ATTR, 'chunks'); // Core treats it as its own UI (no wheel-zoom etc.)

    const head = el('div', 'ncc-head');
    const grip = el('span', 'ncc-grip', '⋮⋮');
    grip.title = 'Drag to move';
    const toggle = el('button', 'nai-cs-btn ncc-toggle');
    toggle.type = 'button';
    toggle.title = 'Show / hide your prompt chunks';
    keepFocus(toggle);
    head.append(grip, toggle);

    const body = el('div', 'ncc-body');
    const search = el('input', 'ncc-search');
    search.type = 'search';
    search.placeholder = 'Search chunks…';
    search.value = uiState.query;
    const chips = el('div', 'ncc-chips');
    const list = el('div', 'ncc-list');
    const status = el('div', 'ncc-status');
    const footer = el('div', 'ncc-hint');
    body.append(search, chips, list, status, footer);
    panel.append(head, body);

    // Keep NovelAI / Core shortcuts away from our search box.
    panel.addEventListener('keydown', (e) => {
      if (e.target === search) {
        e.stopPropagation();
        if (e.key === 'Escape') search.blur();
      }
    });
    search.addEventListener('input', () => { uiState.query = search.value; saveUi(); renderList(); });

    function applyOpen() {
      toggle.textContent = uiState.open ? '👥 Chunks ▴' : '👥 Chunks ▾';
      body.style.display = uiState.open ? 'flex' : 'none';
    }
    toggle.addEventListener('click', () => {
      uiState.open = !uiState.open;
      saveUi();
      applyOpen();
      applyPos();
    });

    function applyPos() {
      const w = panel.offsetWidth || 140, h = panel.offsetHeight || 40;
      const left = Math.max(4, Math.min(Math.max(4, window.innerWidth - w - 4), uiState.left));
      const top = Math.max(4, Math.min(Math.max(4, window.innerHeight - h - 4), uiState.top));
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
    }
    (function enableDrag() {
      let dragging = false, offX = 0, offY = 0;
      grip.addEventListener('pointerdown', (e) => {
        dragging = true;
        const r = panel.getBoundingClientRect();
        offX = e.clientX - r.left;
        offY = e.clientY - r.top;
        try { grip.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      });
      grip.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        uiState.left = e.clientX - offX;
        uiState.top = e.clientY - offY;
        applyPos();
      });
      const end = () => {
        if (!dragging) return;
        dragging = false;
        const r = panel.getBoundingClientRect();
        uiState.left = Math.round(r.left);
        uiState.top = Math.round(r.top);
        saveUi();
      };
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    })();
    window.addEventListener('resize', () => { if (panel.style.display !== 'none') applyPos(); });

    let statusTimer = null;
    function setStatus(text, kind, sticky) {
      status.textContent = text;
      status.className = 'ncc-status' + (kind ? ' ' + kind : '');
      clearTimeout(statusTimer);
      if (kind && !sticky) statusTimer = setTimeout(() => { status.textContent = ''; status.className = 'ncc-status'; }, 6000);
    }

    function renderFooter() {
      if (!cache.syncedAt) {
        footer.innerHTML = 'Open NovelAI’s <b>Prompt Chunks</b> menu once to load your chunks.';
        return;
      }
      const t = new Date(cache.syncedAt);
      footer.innerHTML = `<b>👤+</b> new character · <b>⤵</b> insert at cursor · drag a row into a prompt field<br>` +
        `Synced ${t.toLocaleDateString()} ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` +
        `It re-syncs whenever the Prompt Chunks menu is open.`;
    }

    function renderChips() {
      chips.innerHTML = '';
      const names = cache.categories.map((c) => c.name);
      if (cache.chunks.some((c) => !c.category)) names.push('');
      if (uiState.category !== '__all' && !names.includes(uiState.category)) uiState.category = '__all';
      const mk = (key, label) => {
        const n = key === '__all' ? cache.chunks.length : cache.chunks.filter((c) => c.category === key).length;
        const c = el('button', 'ncc-chip' + (uiState.category === key ? ' on' : ''));
        c.type = 'button';
        c.title = label;
        c.append(label, el('span', 'n', String(n)));
        keepFocus(c);
        c.addEventListener('click', (e) => {
          e.preventDefault();
          uiState.category = key;
          saveUi();
          renderList();
        });
        chips.appendChild(c);
      };
      mk('__all', 'All');
      names.forEach((name) => mk(name, name || 'Uncategorized'));
    }

    function makeRow(chunk) {
      const row = el('div', 'ncc-row');
      row.title = `${chunk.prompt}\n\nDrag into a prompt field to insert`;
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', chunk.prompt);
        e.dataTransfer.effectAllowed = 'copy';
      });
      const dot = el('span', 'ncc-dot');
      dot.style.background = chunk.color || '#6B7280';
      const name = el('span', 'ncc-name', chunk.name);
      const add = btn('👤+', 'Add as a new character (prompt + name)', () => addAsCharacter(chunk), 'main');
      const ins = btn('⤵', 'Insert at the cursor in the last prompt field you clicked', () => insertAtCursor(chunk));
      row.append(dot, name, add, ins);
      return row;
    }

    function renderList() {
      renderChips();
      list.innerHTML = '';
      const q = uiState.query.trim().toLowerCase();
      const shown = cache.chunks.filter((c) =>
        (uiState.category === '__all' || c.category === uiState.category) &&
        (!q || c.name.toLowerCase().includes(q) || c.prompt.toLowerCase().includes(q)));

      if (!cache.chunks.length) {
        list.appendChild(el('div', 'ncc-empty', 'No chunks loaded yet. Open NovelAI’s Prompt Chunks menu once. This list copies it and stays in sync while it’s open.'));
        return;
      }
      if (!shown.length) {
        list.appendChild(el('div', 'ncc-empty', 'Nothing matches.'));
        return;
      }
      let lastCat = null;
      for (const c of shown) {
        if (uiState.category === '__all' && c.category !== lastCat) {
          lastCat = c.category;
          list.appendChild(el('div', 'ncc-group', c.category || 'Uncategorized'));
        }
        list.appendChild(makeRow(c));
      }
    }

    /* ---------------- show / hide + sync loop ---------------- */
    function tick() {
      if (!style.isConnected) (document.head || document.documentElement).appendChild(style);
      if (!panel.isConnected) document.body.appendChild(panel);

      syncFromMenu();

      const onImagePage = location.pathname.startsWith('/image');
      const canvasOpen = CONFIG.hideWhileCanvasOpen && typeof S.isCanvasActive === 'function' && S.isCanvasActive();
      const show = onImagePage && !canvasOpen;
      if (show && panel.style.display !== 'flex') {
        panel.style.display = 'flex';
        applyPos();
      } else if (!show && panel.style.display !== 'none') {
        panel.style.display = 'none';
      }
    }

    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        try { tick(); } catch (err) { console.error(LOG, err); }
      }, 250);
    }
    new MutationObserver((muts) => {
      if (!muts.every((m) => m.target && m.target.nodeType === 1 && inOwnUi(m.target))) schedule();
    }).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(schedule, 1500);

    applyOpen();
    renderList();
    renderFooter();
    schedule();
  }
})();