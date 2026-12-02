// ==UserScript==
// @name         NovelAI – Vibe Transfer two-column grid
// @namespace    https://novelai.net/
// @version      1.2.1
// @description  Lays out Vibe Transfer cards in two columns and replaces the Info/Strength sliders with compact ± buttons.
// @match        https://novelai.net/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * HOW THIS STAYS ROBUST
 * NovelAI's class names (sc-c3519b0b-11, cfZuKj, ...) change with every build, so this
 * script never uses them. It finds things by what's visible: the label texts
 * "Information Extracted" / "Reference Strength", the number inputs next to them, the
 * name text box and the thumbnail image. It marks those elements with its own
 * data-vtg-* attributes, and all the styling targets those attributes.
 *
 * It never moves, clones or rewrites NovelAI's own elements, so the delete and on/off
 * buttons keep working. Its only additions are the small ± buttons. It re-checks the page
 * whenever it changes, so vibes you add or remove are handled automatically.
 *
 * If an update breaks something, check the browser console (F12) for lines starting
 * with [VT Grid]. Usually the fix is a label text in FIELDS below.
 */

(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /*  Settings                                                           */
  /* ------------------------------------------------------------------ */
  const CONFIG = {
    columns: 2,        // vibes per row
    gap: 6,            // px between cards
    stackCard: true,   // put the thumbnail above the controls inside each card
    imageHeight: 110,  // px, thumbnail height when stacked
    activeColor: '#f5f3c2',  // on/off toggle background while the vibe is active (NovelAI's yellow)
    hideDownload: true,      // hide the per-vibe download button next to the name
    step: 0.05,        // change per click
    fineStep: 0.01,    // change per Shift+click
  };

  // Label text NovelAI shows -> short label, allowed range.
  // These texts are the script's main way of finding the vibe cards.
  const FIELDS = [
    { match: 'Information Extracted', short: 'Info', min: 0.01, max: 1 },
    { match: 'Reference Strength',    short: 'Str',  min: -1,   max: 1 },
  ];

  const TAG = '[VT Grid]';

  /* ------------------------------------------------------------------ */
  /*  Styles (only target our own data attributes)                       */
  /* ------------------------------------------------------------------ */
  const css = `
    [data-vtg-list] {
      display: grid !important;
      grid-template-columns: repeat(${CONFIG.columns}, minmax(0, 1fr)) !important;
      gap: ${CONFIG.gap}px !important;
      align-items: start !important;
    }
    [data-vtg-card] { min-width: 0 !important; margin: 0 !important; }

    ${CONFIG.stackCard ? `
    [data-vtg-body] { display: flex !important; flex-direction: column !important; gap: 2px !important; }
    /* Let the name row and the Info/Str rows join the card's own column so the name can go
       above the thumbnail. (Only the order changes; NovelAI's elements stay where they are.) */
    [data-vtg-controls] { display: contents !important; }
    [data-vtg-namerow] { order: -1 !important; margin: 0 !important; padding: 0 2px !important; }
    [data-vtg-media] { order: 0 !important; }
    [data-vtg-rows] { order: 1 !important; padding: 0 2px !important; }
    /* NovelAI dims inactive vibes on the controls box, which no longer draws a box itself */
    [data-vtg-body]:has([data-vtg-img][style*="opacity: 0."]) > [data-vtg-controls] > * { opacity: .5 !important; }
    [data-vtg-media] {
      width: 100% !important; max-width: none !important;
      height: auto !important; min-height: 0 !important;
      flex: 0 0 auto !important;
    }
    [data-vtg-img] {
      height: ${CONFIG.imageHeight}px !important; min-height: 0 !important;
      flex: 0 0 auto !important; width: 100% !important;
    }
    [data-vtg-controls] { width: 100% !important; min-width: 0 !important; box-sizing: border-box !important; }
    ` : ''}

    /* Delete and on/off buttons: delete small on the left, toggle bigger on the right */
    [data-vtg-overlay] {
      display: flex !important; justify-content: space-between !important; align-items: center !important;
      position: static !important; inset: auto !important; transform: none !important;
      width: 100% !important; max-width: none !important; box-sizing: border-box !important;
      gap: 0 !important; margin: 0 !important; padding: 2px 4px 0 !important;
    }
    /* The toggle sits in a wrapper that may stretch across the strip: push the button to its right end */
    [data-vtg-toggle-wrap] {
      margin-left: auto !important; display: flex !important; justify-content: flex-end !important;
      align-items: center !important;
    }
    button[data-vtg-toggle] { margin-left: auto !important; }
    button[data-vtg-del] {
      width: 22px !important; height: 22px !important; min-width: 0 !important; min-height: 0 !important;
      padding: 0 !important; margin: 0 !important; flex: 0 0 auto !important;
      display: inline-flex !important; align-items: center !important; justify-content: center !important;
      background: transparent !important; border: 0 !important; border-radius: 4px !important;
    }
    button[data-vtg-del]:hover { background: rgba(255, 90, 90, .22) !important; }
    button[data-vtg-toggle] {
      width: 46px !important; height: 26px !important; min-width: 0 !important; min-height: 0 !important;
      padding: 0 !important; margin: 0 !important;
      display: inline-flex !important; align-items: center !important; justify-content: center !important;
      border-radius: 6px !important; background: rgba(255,255,255,.07) !important;
    }
    /* Active = NovelAI shows the thumbnail at full opacity */
    [data-vtg-media]:has([data-vtg-img]:not([style*="opacity: 0."])) button[data-vtg-toggle] {
      background: ${CONFIG.activeColor} !important;
    }
    [data-vtg-media]:has([data-vtg-img]:not([style*="opacity: 0."])) button[data-vtg-toggle] > * {
      filter: brightness(0.15) !important;
    }
    ${CONFIG.hideDownload ? 'button[data-vtg-download] { display: none !important; }' : ''}

    /* Compact Info / Str rows */
    [data-vtg-rows] { display: flex !important; flex-direction: column !important; gap: 3px !important; margin: 0 !important; }
    [data-vtg-row] {
      display: flex !important; flex-direction: row !important;
      align-items: center !important; justify-content: space-between !important;
      gap: 4px !important; min-width: 0 !important;
      margin: 0 !important; padding: 0 !important; min-height: 0 !important; height: auto !important;
    }
    [data-vtg-row] > * { margin-top: 0 !important; margin-bottom: 0 !important; }
    [data-vtg-label] { font-size: 0 !important; white-space: nowrap !important; }
    [data-vtg-label]::after { content: attr(data-vtg-label); font-size: 12px; }

    [data-vtg-inputs] {
      display: flex !important; align-items: center !important;
      gap: 1px !important; flex: 0 0 auto !important; width: auto !important;
      margin: 0 !important; padding: 0 !important;
    }
    input[data-vtg-range] { display: none !important; }
    input[data-vtg-num] {
      width: 3em !important; height: 22px !important; min-width: 0 !important; min-height: 0 !important;
      flex: 0 0 auto !important; box-sizing: border-box !important;
      text-align: center !important; padding: 0 2px !important; font-size: 12px !important;
      -moz-appearance: textfield !important;
    }
    input[data-vtg-num]::-webkit-inner-spin-button,
    input[data-vtg-num]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }

    .vtg-btn {
      all: unset; box-sizing: border-box;
      width: 18px; height: 22px; flex: 0 0 auto;
      display: inline-flex; align-items: center; justify-content: center;
      border-radius: 4px; cursor: pointer; user-select: none;
      background: rgba(255,255,255,.08); color: inherit;
      font: 600 14px/1 sans-serif;
    }
    .vtg-btn:hover  { background: rgba(255,255,255,.18); }
    .vtg-btn:active { background: rgba(255,255,255,.28); }
  `;

  function injectStyle() {
    if (document.getElementById('vtg-style')) return;
    const s = document.createElement('style');
    s.id = 'vtg-style';
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  /* ------------------------------------------------------------------ */
  /*  Helpers                                                            */
  /* ------------------------------------------------------------------ */
  const warned = new Set();
  function warnOnce(msg) {
    if (warned.has(msg)) return;
    warned.add(msg);
    console.warn(TAG, msg);
  }

  // All innermost elements whose text is exactly `text`.
  function findLabels(text) {
    const xp = `//body//*[not(*)][normalize-space(.)=${JSON.stringify(text)}]`;
    const snap = document.evaluate(xp, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const out = [];
    for (let i = 0; i < snap.snapshotLength; i++) out.push(snap.snapshotItem(i));
    return out;
  }

  const round2 = (v) => Math.round(v * 100) / 100;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // React-controlled inputs ignore a plain `input.value = x`.
  // Using the native setter and then firing events makes React see the change.
  const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function commitValue(input, value) {
    input.focus({ preventScroll: true });
    nativeValueSetter.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
  }

  /* ------------------------------------------------------------------ */
  /*  Layout: the list -> grid, each card -> stacked                     */
  /* ------------------------------------------------------------------ */

  // Walk up from a label until we reach an element whose parent holds two or more
  // children that each contain a vibe. That parent is the list; the element is the card.
  function findCardAndList(label, allLabels) {
    let el = label;
    while (el.parentElement && el.parentElement !== document.body) {
      const p = el.parentElement;
      let withVibe = 0;
      for (const child of p.children) {
        if (allLabels.some((l) => child.contains(l)) && ++withVibe >= 2) return { card: el, list: p };
      }
      el = p;
    }
    return null; // only one vibe on the page: nothing to arrange in columns
  }

  // Inside one card: controls = the part holding the name text box; media = its sibling
  // holding the thumbnail; body = their shared parent.
  function markCardInner(label, allLabels) {
    let controls = label.parentElement;
    while (controls && !controls.querySelector('input[type="text"]')) controls = controls.parentElement;
    if (!controls) return warnOnce('Could not find the vibe name box; card stacking skipped.');
    if (allLabels.filter((l) => controls.contains(l)).length > 1) {
      return warnOnce('Card structure looks different than expected; card layout skipped.');
    }
    const body = controls.parentElement;
    const media = [...body.children].find(
      (c) => c !== controls && c.querySelector('[style*="background-image"], img')
    );
    if (!media) return warnOnce('Could not find the vibe thumbnail; card stacking skipped.');

    body.setAttribute('data-vtg-body', '');
    media.setAttribute('data-vtg-media', '');
    controls.setAttribute('data-vtg-controls', '');

    const img = media.querySelector('[style*="background-image"], img');
    if (img) img.setAttribute('data-vtg-img', '');

    // The thumbnail area holds two buttons: delete (first) and on/off (second).
    const btns = [...media.querySelectorAll('button')];
    if (btns.length === 2) {
      const [del, toggle] = btns;
      del.setAttribute('data-vtg-del', '');
      toggle.setAttribute('data-vtg-toggle', '');
      let bar = del.parentElement;
      while (bar && bar.parentElement !== media) bar = bar.parentElement;
      if (bar && bar !== img && bar.contains(toggle)) {
        bar.setAttribute('data-vtg-overlay', '');
        let wrap = toggle;
        while (wrap.parentElement && wrap.parentElement !== bar) wrap = wrap.parentElement;
        if (wrap !== toggle) wrap.setAttribute('data-vtg-toggle-wrap', '');
      }
    } else {
      warnOnce(`Expected delete + on/off buttons on each vibe, found ${btns.length}; button styling skipped.`);
    }

    // Button(s) next to the name box = download.
    const nameBox = controls.querySelector('input[type="text"]');
    nameBox.parentElement.querySelectorAll(':scope > button').forEach((b) => b.setAttribute('data-vtg-download', ''));

    // The part of the controls holding the name box, so it can be shown above the thumbnail.
    let nameRow = nameBox;
    while (nameRow.parentElement && nameRow.parentElement !== controls) nameRow = nameRow.parentElement;
    if (nameRow.parentElement === controls) nameRow.setAttribute('data-vtg-namerow', '');
  }

  /* ------------------------------------------------------------------ */
  /*  Sliders -> ± buttons                                               */
  /* ------------------------------------------------------------------ */
  function makeButton(kind, field) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `vtg-btn vtg-${kind}`;
    b.textContent = kind === 'minus' ? '−' : '+';
    b.title = `${kind === 'minus' ? '−' : '+'}${CONFIG.step} (Shift: ${CONFIG.fineStep})`;
    const dir = kind === 'minus' ? -1 : 1;

    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus where it is
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Look the input up at click time in case NovelAI re-rendered it.
      const input = b.parentElement && b.parentElement.querySelector('input[type="number"]');
      if (!input) return warnOnce('± button clicked but its number box is gone.');
      const current = parseFloat(input.value);
      const delta = dir * (e.shiftKey ? CONFIG.fineStep : CONFIG.step);
      const next = clamp(round2((isNaN(current) ? 0 : current) + delta), field.min, field.max);
      commitValue(input, next);
    });
    return b;
  }

  function enhanceRow(label, field) {
    let row = label.parentElement;
    while (row && !row.querySelector('input[type="number"]')) row = row.parentElement;
    if (!row) return warnOnce(`No number box found next to "${field.match}".`);
    const nums = row.querySelectorAll('input[type="number"]');
    if (nums.length !== 1) return warnOnce(`Expected one number box next to "${field.match}", found ${nums.length}.`);
    const num = nums[0];
    const group = num.parentElement;

    row.setAttribute('data-vtg-row', '');
    if (row.parentElement) row.parentElement.setAttribute('data-vtg-rows', '');
    label.setAttribute('data-vtg-label', field.short);
    group.setAttribute('data-vtg-inputs', '');
    num.setAttribute('data-vtg-num', '');
    row.querySelectorAll('input[type="range"]').forEach((r) => r.setAttribute('data-vtg-range', ''));

    // Add the ± buttons once; only touch them again if they ended up out of place.
    const minus = group.querySelector(':scope > .vtg-minus') || makeButton('minus', field);
    const plus  = group.querySelector(':scope > .vtg-plus')  || makeButton('plus', field);
    if (num.previousElementSibling !== minus) num.before(minus);
    if (num.nextElementSibling !== plus) num.after(plus);
  }

  /* ------------------------------------------------------------------ */
  /*  Main pass                                                          */
  /* ------------------------------------------------------------------ */
  function run() {
    injectStyle();
    const anchors = findLabels(FIELDS[0].match);
    if (!anchors.length) return; // vibe panel not open

    for (const label of anchors) {
      const found = findCardAndList(label, anchors);
      if (found) {
        found.list.setAttribute('data-vtg-list', '');
        found.card.setAttribute('data-vtg-card', '');
      }
      markCardInner(label, anchors);
    }

    for (const field of FIELDS) {
      const labels = findLabels(field.match);
      if (!labels.length) warnOnce(`Label "${field.match}" not found. Did NovelAI rename it?`);
      labels.forEach((l) => enhanceRow(l, field));
    }
  }

  // Re-run (debounced) whenever the page changes: vibes added or removed, panels opened.
  let timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { run(); } catch (err) { console.error(TAG, err); }
    }, 120);
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
})();