// ==UserScript==
// @name         NovelAI Creative Studio: Motion & Impact FX
// @namespace    http://tampermonkey.net/
// @version      2.1
// @description  Motion Lines, Auto-Color Motion Smear, Impact Spikes, Auto-Contrast Shockwave Spikes & Tremble/Vibration Marks for NovelAI Creative Studio Core 5.2+ — compact panel, remembered settings
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  let initialized = false;

  function initModule(S) {
    if (initialized || !S || typeof S.registerTool !== 'function') return;
    initialized = true;

    if (!S.ui) {
      console.error('[NAI Motion FX] This version needs NovelAI Creative Studio Core 5.2 or newer.');
      S.registerTool({
        id: 'MOTION_FX', label: '⚡ Motion & Impact FX (update Core)', order: 40,
        renderPanel: (f) => { f.textContent = 'Motion & Impact FX 2.1 needs Creative Studio Core 5.2 or newer. Please update the Core script.'; }
      });
      return;
    }

    const {
      css, createButton, makeRow, makeHint, ui, bindPersistentConfig,
      getActionLayer, getBaseImageNode, ensureCanvasSource, bakeCanvasToBase,
      initLayers, requestRenderPanel, requestUpdateHud, getActiveToolId
    } = S;

    // =======================================================================
    // 1. STATE & TOOL CONFIGURATIONS
    // =======================================================================
    let fxMode = 'SPIKES'; // 'MOTION' | 'SMEAR' | 'SPIKES' | 'SHOCKWAVE' | 'TREMBLE'

    const motionCfg = {
      color: '#000000',
      maxWidth: 6,
      taper: 'dual', // 'dual' | 'whip'
      echoes: 2,
      echoSpacing: 10,
      smoothing: 2,
      opacity: 1.0
    };

    const smearCfg = {
      autoSample: true,
      manualColor: '#f5b89a',
      maxWidth: 28,
      outlineWidth: 2,
      taper: 'tail', // 'tail' | 'dual'
      openBase: true,
      tipFade: 0.35, // 0..1
      opacity: 1.0
    };

    const spikeCfg = {
      autoFill: true,
      fillColor: '#f5b89a',
      outlineColor: '#000000',
      baseWidth: 20,
      outlineWidth: 4,
      bend: 0.0,
      cluster: 1,
      opacity: 1.0
    };

    const shockCfg = {
      subStyle: 'zigzag', // 'zigzag' | 'detached'
      colorMode: 'auto', // 'auto' | 'white' | 'black' | 'custom'
      customColor: '#ffffff',
      halo: true,
      spreadDeg: 130,
      count: 9,
      innerGap: 20,
      irregularity: 0.65,
      lineWidth: 4,
      tipFade: 0.35,
      opacity: 1.0
    };

    const trembleCfg = {
      style: 'jagged', // 'jagged' | 'ticks'
      color: '#000000',
      maxWidth: 3,
      echoes: 2,
      echoSpacing: 8,
      shakeAmp: 4,
      wavelength: 18,
      tickCount: 3,
      opacity: 1.0
    };

    const FX_MODES = [
      { id: 'MOTION', icon: '〰️', short: 'Motion', name: 'Motion lines',
        hint: '<b>Drag</b> along the path of movement. Lines are smoothed and tapered automatically.' },
      { id: 'SMEAR', icon: '💨', short: 'Smear', name: 'Motion smear',
        hint: '<b>Start on a limb or object</b> and drag along its motion. The color is sampled from where you start; a darker outline is added.' },
      { id: 'SPIKES', icon: '✴️', short: 'Spikes', name: 'Impact spikes',
        hint: '<b>Press on an outline</b> and drag outward to the tip. Fill color is sampled from inside the shape.' },
      { id: 'SHOCKWAVE', icon: '⚡', short: 'Shock', name: 'Shockwave',
        hint: '<b>Press at the impact point</b> and drag in the blast direction. Distance sets the reach.' },
      { id: 'TREMBLE', icon: '📳', short: 'Tremble', name: 'Tremble marks',
        hint: '<b>Drag alongside</b> a shaking limb or outline to add vibration marks.' }
    ];

    // Remember settings between sessions
    const fxState = { mode: fxMode };
    bindPersistentConfig('nai_studio_fx_mode_v1', fxState);
    if (FX_MODES.some(m => m.id === fxState.mode)) fxMode = fxState.mode;
    bindPersistentConfig('nai_studio_fx_motion_v1', motionCfg);
    bindPersistentConfig('nai_studio_fx_smear_v1', smearCfg);
    bindPersistentConfig('nai_studio_fx_spikes_v1', spikeCfg);
    bindPersistentConfig('nai_studio_fx_shock_v1', shockCfg);
    bindPersistentConfig('nai_studio_fx_tremble_v1', trembleCfg);

    function refreshPanelIfActive() {
      if (getActiveToolId() === 'MOTION_FX') requestRenderPanel();
    }

    let fxItems = [];
    let activeItem = null;
    let isDrawing = false;
    let rawDragPts = [];
    let dragStart = null;
    let dragSeeds = [];
    let sampledColorCache = null;
    let shockAutoColorCache = '#ffffff';
    let fxPreviewShape = null;

    // =======================================================================
    // 2. COLOR & PIXEL SAMPLING HELPERS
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

    function hexToRgba(hex, alpha) {
      const { r, g, b } = hexToRgb(hex);
      return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
    }

    function rgbToHsl(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s = 0;
      const l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
      }
      return { h, s, l };
    }

    function hslToRgb(h, s, l) {
      if (s === 0) {
        const v = l * 255;
        return { r: v, g: v, b: v };
      }
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      return {
        r: hue2rgb(p, q, h + 1 / 3) * 255,
        g: hue2rgb(p, q, h) * 255,
        b: hue2rgb(p, q, h - 1 / 3) * 255
      };
    }

    // Produces a rich comic outline shade that is significantly darker than the fill color
    function computeDarkerShade(hex) {
      const { r, g, b } = hexToRgb(hex);
      const { h, s, l } = rgbToHsl(r, g, b);
      const darkL = Math.max(0.05, Math.min(0.28, l * 0.34));
      const darkS = Math.min(1, s * 1.15);
      const out = hslToRgb(h, darkS, darkL);
      return rgbToHex(out.r, out.g, out.b);
    }

    function samplePatchAt(pt, radius = 6, skipDarkThreshold = 58) {
      try {
        const baseImg = getBaseImageNode();
        const canvas = ensureCanvasSource(baseImg);
        if (!canvas) return null;
        const ctx = canvas.getContext('2d');
        const sx = Math.max(0, Math.floor(pt.x - radius));
        const sy = Math.max(0, Math.floor(pt.y - radius));
        const sw = Math.min(canvas.width - sx, radius * 2 + 1);
        const sh = Math.min(canvas.height - sy, radius * 2 + 1);
        if (sw <= 0 || sh <= 0) return null;

        const data = ctx.getImageData(sx, sy, sw, sh).data;
        const valid = [];
        const all = [];
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 40) continue;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          all.push({ r, g, b });
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum >= skipDarkThreshold) valid.push({ r, g, b });
        }
        const pool = valid.length ? valid : all;
        if (!pool.length) return null;
        let sr = 0, sg = 0, sb = 0;
        for (const c of pool) { sr += c.r; sg += c.g; sb += c.b; }
        return rgbToHex(sr / pool.length, sg / pool.length, sb / pool.length);
      } catch (e) {
        return null;
      }
    }

    function sampleInteriorColor(basePt, dir) {
      try {
        const baseImg = getBaseImageNode();
        const canvas = ensureCanvasSource(baseImg);
        if (!canvas) return spikeCfg.fillColor;
        const ctx = canvas.getContext('2d');

        const probeR = 32;
        const sx = Math.max(0, Math.floor(basePt.x - probeR));
        const sy = Math.max(0, Math.floor(basePt.y - probeR));
        const sw = Math.min(canvas.width - sx, probeR * 2);
        const sh = Math.min(canvas.height - sy, probeR * 2);
        if (sw <= 0 || sh <= 0) return spikeCfg.fillColor;

        const imgData = ctx.getImageData(sx, sy, sw, sh).data;
        const perp = { x: -dir.y, y: dir.x };
        const samples = [];
        let fallback = null;

        for (let d = 4; d <= 26; d += 2) {
          for (const lat of [0, -3, 3]) {
            const px = Math.round(basePt.x - dir.x * d + perp.x * lat) - sx;
            const py = Math.round(basePt.y - dir.y * d + perp.y * lat) - sy;
            if (px < 0 || py < 0 || px >= sw || py >= sh) continue;
            const idx = (py * sw + px) * 4;
            const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2], a = imgData[idx + 3];
            if (a < 40) continue;
            if (!fallback) fallback = { r, g, b };
            if (0.299 * r + 0.587 * g + 0.114 * b >= 65) {
              samples.push({ r, g, b });
              if (samples.length >= 5) break;
            }
          }
          if (samples.length >= 5) break;
        }

        const chosen = samples.length ? samples : (fallback ? [fallback] : []);
        if (!chosen.length) return spikeCfg.fillColor;
        let sr = 0, sg = 0, sb = 0;
        for (const c of chosen) { sr += c.r; sg += c.g; sb += c.b; }
        return rgbToHex(sr / chosen.length, sg / chosen.length, sb / chosen.length);
      } catch (e) {
        return spikeCfg.fillColor;
      }
    }

    function pickAutoContrastColor(pt) {
      const avgHex = samplePatchAt(pt, 20, 0);
      if (!avgHex) return '#ffffff';
      const { r, g, b } = hexToRgb(avgHex);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      return lum > 142 ? '#000000' : '#ffffff';
    }

    // =======================================================================
    // 3. GEOMETRY & RIBBON RENDERING HELPERS
    // =======================================================================
    function smoothChaikin(pts, iterations) {
      if (pts.length < 3 || iterations <= 0) return pts.slice();
      let cur = pts.slice();
      for (let it = 0; it < iterations; it++) {
        const next = [cur[0]];
        for (let i = 0; i < cur.length - 1; i++) {
          const p0 = cur[i], p1 = cur[i + 1];
          if (i > 0) next.push({ x: p0.x * 0.75 + p1.x * 0.25, y: p0.y * 0.75 + p1.y * 0.25 });
          if (i < cur.length - 2) next.push({ x: p0.x * 0.25 + p1.x * 0.75, y: p0.y * 0.25 + p1.y * 0.75 });
        }
        next.push(cur[cur.length - 1]);
        cur = next;
      }
      return cur;
    }

    function resamplePath(pts, stepPx = 4) {
      if (pts.length < 2) return pts.slice();
      const out = [pts[0]];
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        let a = pts[i - 1];
        const b = pts[i];
        let segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 1e-4) continue;
        while (acc + segLen >= stepPx) {
          const t = (stepPx - acc) / segLen;
          const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          out.push(p);
          a = p;
          segLen = Math.hypot(b.x - a.x, b.y - a.y);
          acc = 0;
        }
        acc += segLen;
      }
      const last = pts[pts.length - 1];
      const prev = out[out.length - 1];
      if (Math.hypot(last.x - prev.x, last.y - prev.y) > 0.5) out.push(last);
      return out;
    }

    function offsetPolyline(pts, offsetPx, trimFraction = 0) {
      if (pts.length < 2) return pts.slice();
      const shifted = [];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const pPrev = pts[Math.max(0, i - 1)];
        const pNext = pts[Math.min(n - 1, i + 1)];
        const dx = pNext.x - pPrev.x;
        const dy = pNext.y - pPrev.y;
        const len = Math.hypot(dx, dy) || 1;
        shifted.push({ x: pts[i].x + (-dy / len) * offsetPx, y: pts[i].y + (dx / len) * offsetPx });
      }
      if (trimFraction > 0 && shifted.length > 6) {
        const cut = Math.floor((shifted.length * trimFraction) / 2);
        return shifted.slice(cut, shifted.length - cut);
      }
      return shifted;
    }

    function computeRibbonEdges(pts, widthAtFn) {
      const n = pts.length;
      const left = new Array(n);
      const right = new Array(n);
      for (let i = 0; i < n; i++) {
        const pPrev = pts[Math.max(0, i - 1)];
        const pNext = pts[Math.min(n - 1, i + 1)];
        const dx = pNext.x - pPrev.x;
        const dy = pNext.y - pPrev.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const t = i / (n - 1);
        const hw = Math.max(0, widthAtFn(t)) * 0.5;
        left[i] = { x: pts[i].x + nx * hw, y: pts[i].y + ny * hw };
        right[i] = { x: pts[i].x - nx * hw, y: pts[i].y - ny * hw };
      }
      return { left, right };
    }

    function drawTaperedRibbon(ctx, pts, widthAtFn, fillStyle) {
      if (!pts || pts.length < 2) return;
      const { left, right } = computeRibbonEdges(pts, widthAtFn);
      const n = pts.length;
      ctx.beginPath();
      ctx.moveTo(left[0].x, left[0].y);
      for (let i = 1; i < n; i++) ctx.lineTo(left[i].x, left[i].y);
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }

    function makeFadeGradient(ctx, p0, p1, hexColor, tipFade) {
      if (!tipFade || tipFade <= 0 || Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1.5) {
        return hexColor;
      }
      const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      grad.addColorStop(0, hexToRgba(hexColor, 1));
      grad.addColorStop(0.55, hexToRgba(hexColor, 1 - tipFade * 0.25));
      grad.addColorStop(1, hexToRgba(hexColor, Math.max(0, 1 - tipFade)));
      return grad;
    }

    function sampleQuadBezier(p0, ctrl, p1, steps = 14) {
      const out = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, mt = 1 - t;
        out.push({
          x: mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p1.x,
          y: mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p1.y
        });
      }
      return out;
    }

    // =======================================================================
    // 4. ITEM BUILDERS
    // =======================================================================
    function buildMotionItem(rawPts) {
      const smoothed = resamplePath(smoothChaikin(rawPts, motionCfg.smoothing), 3.5);
      const strokes = [];
      for (let i = 0; i < motionCfg.echoes; i++) {
        const pts = i === 0 ? smoothed : offsetPolyline(smoothed, i * motionCfg.echoSpacing, i * 0.12);
        if (pts.length >= 2) {
          strokes.push({ pts, maxWidth: motionCfg.maxWidth * Math.pow(0.84, i) });
        }
      }
      return {
        kind: 'MOTION',
        color: motionCfg.color,
        taper: motionCfg.taper,
        opacity: motionCfg.opacity,
        strokes
      };
    }

    function buildSmearItem(rawPts, fillColor) {
      let pts = resamplePath(smoothChaikin(rawPts, 2), 3.5);
      if (pts.length < 2) return null;

      // Inset origin slightly when openBase is enabled so smear merges cleanly out of the limb
      if (smearCfg.openBase) {
        const dx = pts[1].x - pts[0].x;
        const dy = pts[1].y - pts[0].y;
        const len = Math.hypot(dx, dy) || 1;
        const inset = Math.max(2.5, smearCfg.outlineWidth * 1.2);
        pts = [{ x: pts[0].x - (dx / len) * inset, y: pts[0].y - (dy / len) * inset }, ...pts];
      }

      return {
        kind: 'SMEAR',
        pts,
        fillColor,
        outlineColor: computeDarkerShade(fillColor),
        maxWidth: smearCfg.maxWidth,
        outlineWidth: smearCfg.outlineWidth,
        taper: smearCfg.taper,
        openBase: smearCfg.openBase,
        tipFade: smearCfg.tipFade,
        opacity: smearCfg.opacity
      };
    }

    function createSingleSpikeGeometry(base, tip, widthScale, bend) {
      const dx = tip.x - base.x, dy = tip.y - base.y;
      const len = Math.hypot(dx, dy);
      if (len < 4) return null;

      const dir = { x: dx / len, y: dy / len };
      const perp = { x: -dir.y, y: dir.x };
      const bw = spikeCfg.baseWidth * widthScale;
      const ow = Math.max(0.5, spikeCfg.outlineWidth * (0.7 + 0.3 * widthScale));

      const inset = Math.max(3, ow * 1.1);
      const baseIn = { x: base.x - dir.x * inset, y: base.y - dir.y * inset };
      const baseL = { x: baseIn.x + perp.x * (bw * 0.5), y: baseIn.y + perp.y * (bw * 0.5) };
      const baseR = { x: baseIn.x - perp.x * (bw * 0.5), y: baseIn.y - perp.y * (bw * 0.5) };

      const bendPx = len * bend;
      const ctrlL = { x: (baseL.x + tip.x) * 0.5 + perp.x * bendPx, y: (baseL.y + tip.y) * 0.5 + perp.y * bendPx };
      const ctrlR = { x: (baseR.x + tip.x) * 0.5 + perp.x * bendPx, y: (baseR.y + tip.y) * 0.5 + perp.y * bendPx };
      return { baseL, baseR, ctrlL, ctrlR, tip, ow };
    }

    function buildSpikeClusterItem(base, tip, sampledFill) {
      const dx = tip.x - base.x, dy = tip.y - base.y;
      const len = Math.hypot(dx, dy);
      if (len < 6) return null;

      const dir = { x: dx / len, y: dy / len };
      const perp = { x: -dir.y, y: dir.x };
      const spikes = [];

      const main = createSingleSpikeGeometry(base, tip, 1.0, spikeCfg.bend);
      if (main) spikes.push(main);

      if (spikeCfg.cluster >= 2) {
        const off1 = spikeCfg.baseWidth * 0.95;
        const b1 = { x: base.x + perp.x * off1, y: base.y + perp.y * off1 };
        const t1 = {
          x: b1.x + (dir.x * 0.92 + perp.x * 0.22) * (len * 0.62),
          y: b1.y + (dir.y * 0.92 + perp.y * 0.22) * (len * 0.62)
        };
        const s1 = createSingleSpikeGeometry(b1, t1, 0.72, spikeCfg.bend * 0.8);
        if (s1) spikes.push(s1);
      }

      if (spikeCfg.cluster >= 3) {
        const off2 = -spikeCfg.baseWidth * 0.95;
        const b2 = { x: base.x + perp.x * off2, y: base.y + perp.y * off2 };
        const t2 = {
          x: b2.x + (dir.x * 0.92 - perp.x * 0.22) * (len * 0.48),
          y: b2.y + (dir.y * 0.92 - perp.y * 0.22) * (len * 0.48)
        };
        const s2 = createSingleSpikeGeometry(b2, t2, 0.58, spikeCfg.bend * 0.8);
        if (s2) spikes.push(s2);
      }

      return {
        kind: 'SPIKES',
        fillColor: sampledFill,
        outlineColor: spikeCfg.outlineColor,
        opacity: spikeCfg.opacity,
        spikes
      };
    }

    function buildShockwaveItem(origin, dragPos, autoColor) {
      const dx = dragPos.x - origin.x;
      const dy = dragPos.y - origin.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) return null;

      const centerAngle = Math.atan2(dy, dx);
      const spreadRad = (shockCfg.spreadDeg * Math.PI) / 180;
      const count = shockCfg.count;
      const rIn = shockCfg.innerGap;
      const maxReach = Math.max(rIn + 18, dist);
      const irr = shockCfg.irregularity;

      const color = shockCfg.colorMode === 'white' ? '#ffffff'
        : shockCfg.colorMode === 'black' ? '#000000'
        : shockCfg.colorMode === 'custom' ? shockCfg.customColor
        : autoColor;

      const legs = []; // { a, b, wA, wB }

      if (shockCfg.subStyle === 'zigzag') {
        const valleys = [];
        const peaks = [];
        const startAng = centerAngle - spreadRad * 0.5;
        const stepAng = spreadRad / count;

        for (let i = 0; i <= count; i++) {
          const jitterA = ((dragSeeds[i * 2] ?? 0.5) - 0.5) * stepAng * 0.28 * irr;
          const vAng = startAng + i * stepAng + jitterA;
          const vr = rIn * (1 + ((dragSeeds[i * 2 + 1] ?? 0.5) - 0.5) * 0.25 * irr);
          valleys.push({ x: origin.x + Math.cos(vAng) * vr, y: origin.y + Math.sin(vAng) * vr });

          if (i < count) {
            const pAng = startAng + (i + 0.5) * stepAng + (((dragSeeds[i * 2 + 20] ?? 0.5) - 0.5) * stepAng * 0.35 * irr);
            // Alternate odd/even rhythm so short teeth sit between long dramatic rays
            const seedLen = dragSeeds[i + 40] ?? 0.5;
            const altBias = (i % 2 === 0) ? 0.55 + seedLen * 0.45 : 0.22 + seedLen * 0.42;
            const lenFactor = (1 - irr) * 0.85 + irr * altBias;
            const pr = rIn + (maxReach - rIn) * lenFactor;
            peaks.push({ x: origin.x + Math.cos(pAng) * pr, y: origin.y + Math.sin(pAng) * pr });
          }
        }

        for (let i = 0; i < count; i++) {
          legs.push({ valley: valleys[i], peak: peaks[i] });
          legs.push({ valley: valleys[i + 1], peak: peaks[i] });
        }
      } else {
        // Detached radiating needles
        const startAng = centerAngle - spreadRad * 0.5;
        const stepAng = count > 1 ? spreadRad / (count - 1) : 0;
        for (let i = 0; i < count; i++) {
          const ang = (count === 1 ? centerAngle : startAng + i * stepAng) + (((dragSeeds[i] ?? 0.5) - 0.5) * stepAng * 0.3 * irr);
          const seedLen = dragSeeds[i + 40] ?? 0.5;
          const altBias = (i % 2 === 0) ? 0.55 + seedLen * 0.45 : 0.28 + seedLen * 0.45;
          const lenFactor = (1 - irr) * 0.88 + irr * altBias;
          const vr = rIn * (1 + ((dragSeeds[i + 20] ?? 0.5) - 0.5) * 0.3 * irr);
          const pr = rIn + (maxReach - rIn) * lenFactor;
          legs.push({
            valley: { x: origin.x + Math.cos(ang) * vr, y: origin.y + Math.sin(ang) * vr },
            peak: { x: origin.x + Math.cos(ang) * pr, y: origin.y + Math.sin(ang) * pr }
          });
        }
      }

      return {
        kind: 'SHOCKWAVE',
        color,
        halo: shockCfg.halo,
        lineWidth: shockCfg.lineWidth,
        tipFade: shockCfg.tipFade,
        opacity: shockCfg.opacity,
        legs
      };
    }

    function buildTrembleItem(rawPts) {
      const base = resamplePath(smoothChaikin(rawPts, 2), 3);
      if (base.length < 3) return null;

      const strokes = [];

      if (trembleCfg.style === 'jagged') {
        const wl = Math.max(6, trembleCfg.wavelength);
        for (let e = 0; e < trembleCfg.echoes; e++) {
          const offsetPts = e === 0 ? base : offsetPolyline(base, e * trembleCfg.echoSpacing, e * 0.1);
          if (offsetPts.length < 3) continue;
          const shaken = [];
          let accDist = 0;
          const phase = e * 1.4;
          const ampScale = Math.pow(0.85, e);

          for (let i = 0; i < offsetPts.length; i++) {
            if (i > 0) accDist += Math.hypot(offsetPts[i].x - offsetPts[i - 1].x, offsetPts[i].y - offsetPts[i - 1].y);
            const pPrev = offsetPts[Math.max(0, i - 1)];
            const pNext = offsetPts[Math.min(offsetPts.length - 1, i + 1)];
            const dx = pNext.x - pPrev.x, dy = pNext.y - pPrev.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = -dy / len, ny = dx / len;
            const t = i / (offsetPts.length - 1);
            const env = Math.sin(Math.PI * t);
            const wave = Math.sin((accDist / wl) * Math.PI * 2 + phase) * trembleCfg.shakeAmp * ampScale * env;
            shaken.push({ x: offsetPts[i].x + nx * wave, y: offsetPts[i].y + ny * wave });
          }
          strokes.push({ pts: shaken, maxWidth: trembleCfg.maxWidth * Math.pow(0.88, e) });
        }
      } else {
        // Smooth broken vibration ticks hugging the contour
        const ticks = Math.max(1, trembleCfg.tickCount);
        for (let e = 0; e < trembleCfg.echoes; e++) {
          const offsetPts = e === 0 ? base : offsetPolyline(base, e * trembleCfg.echoSpacing, e * 0.08);
          if (offsetPts.length < 4) continue;
          const segSize = offsetPts.length / ticks;
          for (let k = 0; k < ticks; k++) {
            const start = Math.floor(k * segSize + (ticks > 1 ? segSize * 0.08 : 0));
            const end = Math.min(offsetPts.length, Math.ceil((k + 1) * segSize - (ticks > 1 ? segSize * 0.08 : 0)));
            const slice = offsetPts.slice(start, end);
            if (slice.length >= 2) {
              strokes.push({ pts: slice, maxWidth: trembleCfg.maxWidth * Math.pow(0.88, e) });
            }
          }
        }
      }

      return {
        kind: 'TREMBLE',
        color: trembleCfg.color,
        opacity: trembleCfg.opacity,
        strokes
      };
    }

    // =======================================================================
    // 5. ITEM RENDERER
    // =======================================================================
    function renderFxItem(ctx, item) {
      if (!item) return;
      ctx.save();
      ctx.globalAlpha = item.opacity ?? 1;

      if (item.kind === 'MOTION') {
        const wFn = item.taper === 'whip'
          ? (t, maxW) => maxW * Math.pow(1 - t, 0.85)
          : (t, maxW) => maxW * Math.pow(Math.sin(Math.PI * t), 0.75);
        for (const s of item.strokes) {
          drawTaperedRibbon(ctx, s.pts, (t) => wFn(t, s.maxWidth), item.color);
        }
      } else if (item.kind === 'SMEAR') {
        const pts = item.pts;
        const wFn = item.taper === 'dual'
          ? (t) => item.maxWidth * Math.pow(Math.sin(Math.PI * t), 0.65)
          : (t) => item.maxWidth * Math.pow(1 - t, 0.72);
        const { left, right } = computeRibbonEdges(pts, wFn);
        const n = pts.length;
        const pStart = pts[0], pEnd = pts[n - 1];

        // 1. Smear fill
        ctx.beginPath();
        ctx.moveTo(left[0].x, left[0].y);
        for (let i = 1; i < n; i++) ctx.lineTo(left[i].x, left[i].y);
        for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
        ctx.closePath();
        ctx.fillStyle = makeFadeGradient(ctx, pStart, pEnd, item.fillColor, item.tipFade);
        ctx.fill();

        // 2. Thin darker outline
        if (item.outlineWidth > 0) {
          const outFill = makeFadeGradient(ctx, pStart, pEnd, item.outlineColor, item.tipFade);
          if (item.openBase) {
            const owFn = (t) => item.outlineWidth * (1 - t * 0.65);
            drawTaperedRibbon(ctx, left, owFn, outFill);
            drawTaperedRibbon(ctx, right, owFn, outFill);
          } else {
            ctx.beginPath();
            ctx.moveTo(left[0].x, left[0].y);
            for (let i = 1; i < n; i++) ctx.lineTo(left[i].x, left[i].y);
            for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
            ctx.closePath();
            ctx.strokeStyle = outFill;
            ctx.lineWidth = item.outlineWidth;
            ctx.lineJoin = 'round';
            ctx.stroke();
          }
        }
      } else if (item.kind === 'SPIKES') {
        for (const sp of item.spikes) {
          ctx.beginPath();
          ctx.moveTo(sp.baseL.x, sp.baseL.y);
          ctx.quadraticCurveTo(sp.ctrlL.x, sp.ctrlL.y, sp.tip.x, sp.tip.y);
          ctx.quadraticCurveTo(sp.ctrlR.x, sp.ctrlR.y, sp.baseR.x, sp.baseR.y);
          ctx.closePath();
          ctx.fillStyle = item.fillColor;
          ctx.fill();

          const legL = sampleQuadBezier(sp.baseL, sp.ctrlL, sp.tip, 14);
          const legR = sampleQuadBezier(sp.baseR, sp.ctrlR, sp.tip, 14);
          drawTaperedRibbon(ctx, legL, (t) => sp.ow * Math.pow(1 - t, 0.85), item.outlineColor);
          drawTaperedRibbon(ctx, legR, (t) => sp.ow * Math.pow(1 - t, 0.85), item.outlineColor);
        }
      } else if (item.kind === 'SHOCKWAVE') {
        const drawLegs = (widthBonus, fillHex, alphaScale) => {
          ctx.save();
          ctx.globalAlpha *= alphaScale;
          for (const leg of item.legs) {
            const pts = resamplePath([leg.valley, leg.peak], 10);
            if (pts.length < 2) continue;
            const style = makeFadeGradient(ctx, leg.valley, leg.peak, fillHex, item.tipFade);
            drawTaperedRibbon(
              ctx,
              pts,
              (t) => (item.lineWidth + widthBonus) * Math.pow(1 - t, 0.88),
              style
            );
          }
          ctx.restore();
        };

        if (item.halo) {
          const { r, g, b } = hexToRgb(item.color);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const haloHex = lum > 128 ? '#000000' : '#ffffff';
          drawLegs(2.2, haloHex, 0.42);
        }
        drawLegs(0, item.color, 1);
      } else if (item.kind === 'TREMBLE') {
        for (const s of item.strokes) {
          drawTaperedRibbon(ctx, s.pts, (t) => s.maxWidth * Math.pow(Math.sin(Math.PI * t), 0.7), item.color);
        }
      }

      ctx.restore();
    }

    // =======================================================================
    // 6. BATCH PREVIEW, UNDO & COMMIT
    // =======================================================================
    function ensurePreviewShape() {
      const actionLayer = getActionLayer();
      if (!actionLayer) return null;
      if (!fxPreviewShape || !fxPreviewShape.getStage()) {
        fxPreviewShape = new window.Konva.Shape({
          listening: false,
          sceneFunc: (context) => {
            const ctx = context._context;
            for (const item of fxItems) renderFxItem(ctx, item);
            if (activeItem) renderFxItem(ctx, activeItem);
          }
        });
        actionLayer.add(fxPreviewShape);
      }
      return fxPreviewShape;
    }

    function redrawPreview() {
      ensurePreviewShape();
      getActionLayer()?.batchDraw();
    }

    function undoLastFx() {
      if (fxItems.length === 0) return;
      fxItems.pop();
      redrawPreview();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    function commitFxBatch() {
      if (fxItems.length === 0) return;
      bakeCanvasToBase((ctx) => {
        for (const item of fxItems) renderFxItem(ctx, item);
      });
      fxItems = [];
      activeItem = null;
      redrawPreview();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    function resetFxTool() {
      isDrawing = false;
      rawDragPts = [];
      dragStart = null;
      dragSeeds = [];
      sampledColorCache = null;
      activeItem = null;
      fxItems = [];
      if (fxPreviewShape) { fxPreviewShape.destroy(); fxPreviewShape = null; }
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    // =======================================================================
    // 7. REGISTER SINGLE "MOTION & IMPACT FX" MENU
    // =======================================================================
    S.registerTool({
      id: 'MOTION_FX',
      label: '⚡ Motion & Impact FX',
      order: 40,
      hasUncommittedWork: () => (fxItems.length > 0 || !!activeItem),
      shouldShowCrosshair: () => true,
      onActivate: () => {
        initLayers();
        ensurePreviewShape();
      },
      onDeactivate: resetFxTool,
      onReset: resetFxTool,
      onCommit: commitFxBatch,
      onKeyDown: (e) => {
        if (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
          if (fxItems.length > 0) {
            e.preventDefault();
            undoLastFx();
            return true;
          }
        }
        return false;
      },
      onShieldDown: (pos) => {
        initLayers();
        ensurePreviewShape();
        isDrawing = true;
        dragStart = pos;
        rawDragPts = [pos];
        activeItem = null;
        sampledColorCache = null;

        if (fxMode === 'SMEAR') {
          sampledColorCache = smearCfg.autoSample
            ? (samplePatchAt(pos, 6, 55) || smearCfg.manualColor)
            : smearCfg.manualColor;
        } else if (fxMode === 'SHOCKWAVE') {
          dragSeeds = Array.from({ length: 80 }, () => Math.random());
          shockAutoColorCache = pickAutoContrastColor(pos);
        }
      },
      onPointerMove: (pos) => {
        if (!isDrawing || !dragStart) return;

        if (fxMode === 'MOTION') {
          const last = rawDragPts[rawDragPts.length - 1];
          if (Math.hypot(pos.x - last.x, pos.y - last.y) >= 3) {
            rawDragPts.push(pos);
            activeItem = buildMotionItem(rawDragPts);
            redrawPreview();
          }
        } else if (fxMode === 'SMEAR') {
          const last = rawDragPts[rawDragPts.length - 1];
          if (Math.hypot(pos.x - last.x, pos.y - last.y) >= 3) {
            rawDragPts.push(pos);
            activeItem = buildSmearItem(rawDragPts, sampledColorCache || smearCfg.manualColor);
            redrawPreview();
          }
        } else if (fxMode === 'SPIKES') {
          const dx = pos.x - dragStart.x, dy = pos.y - dragStart.y;
          const len = Math.hypot(dx, dy);
          if (len >= 6) {
            if (spikeCfg.autoFill && !sampledColorCache) {
              sampledColorCache = sampleInteriorColor(dragStart, { x: dx / len, y: dy / len });
            }
            const fill = spikeCfg.autoFill ? (sampledColorCache || spikeCfg.fillColor) : spikeCfg.fillColor;
            activeItem = buildSpikeClusterItem(dragStart, pos, fill);
            redrawPreview();
          }
        } else if (fxMode === 'SHOCKWAVE') {
          activeItem = buildShockwaveItem(dragStart, pos, shockAutoColorCache);
          redrawPreview();
        } else if (fxMode === 'TREMBLE') {
          const last = rawDragPts[rawDragPts.length - 1];
          if (Math.hypot(pos.x - last.x, pos.y - last.y) >= 3) {
            rawDragPts.push(pos);
            activeItem = buildTrembleItem(rawDragPts);
            redrawPreview();
          }
        }
      },
      onPointerUp: () => {
        if (!isDrawing) return;
        isDrawing = false;
        if (activeItem) {
          fxItems.push(activeItem);
          activeItem = null;
          redrawPreview();
          requestUpdateHud();
          refreshPanelIfActive();
        }
        rawDragPts = [];
        dragStart = null;
      },
      getHudAnchor: () => null,
      renderHud: (hud) => {
        if (fxItems.length === 0) return false;
        const badge = document.createElement('span');
        badge.textContent = `${fxItems.length} FX item${fxItems.length === 1 ? '' : 's'} staged`;
        css(badge, { color: '#00e5ff', fontWeight: 'bold', marginRight: '4px' });
        hud.appendChild(makeRow(
          badge,
          createButton('↩ Undo Last', '#37474f', undoLastFx, 'Undo last stroke/effect (Backspace / Ctrl+Z)'),
          createButton('✓ Commit All', '#2e7d32', commitFxBatch, 'Bake onto canvas (Enter)'),
          createButton('✕ Discard', '#c62828', resetFxTool, 'Discard batch (Esc)')
        ));
        hud.appendChild(makeHint('Keep dragging to add more · <b>Enter</b> commit all · <b>Backspace</b> undo · <b>Esc</b> discard'));
        return true;
      },
      renderPanel: (flyout) => {
        flyout.appendChild(ui.segmented(FX_MODES.map(m => ({ value: m.id, icon: m.icon, label: m.short, title: m.name })), fxMode, (v) => {
          fxMode = v;
          fxState.mode = v;
          requestRenderPanel();
        }, { tiles: true, columns: 5 }));

        const meta = FX_MODES.find(m => m.id === fxMode) || FX_MODES[0];
        flyout.appendChild(ui.caption(`${meta.icon} ${meta.name}`, null, true));
        flyout.appendChild(ui.hint(meta.hint));

        const S_ = (label, min, max, step, val, unit, fn, title) => ui.slider(label, min, max, step, val, unit, fn, { title });
        const inkQuick = ['#000000', '#ffffff', '#ff4081', '#00e5ff'];

        if (fxMode === 'MOTION') {
          flyout.appendChild(ui.color('Ink', motionCfg.color, (c) => { motionCfg.color = c; }, { quick: inkQuick }));
          flyout.appendChild(ui.segmented([
            { value: 'dual', label: '◆ Thin–thick–thin', title: 'Tapers at both ends' },
            { value: 'whip', label: '▶ Thick → thin', title: 'Starts thick, tapers to a point' }
          ], motionCfg.taper, (v) => { motionCfg.taper = v; }));
          flyout.appendChild(S_('Width', 2, 30, 1, motionCfg.maxWidth, 'px', v => { motionCfg.maxWidth = v; }, 'Maximum line width'));
          flyout.appendChild(S_('Echo lines', 1, 4, 1, motionCfg.echoes, '', v => { motionCfg.echoes = v; }, 'Parallel copies of each stroke'));
          flyout.appendChild(S_('Spacing', 4, 30, 1, motionCfg.echoSpacing, 'px', v => { motionCfg.echoSpacing = v; }, 'Distance between echo lines'));
          flyout.appendChild(S_('Opacity', 10, 100, 5, Math.round(motionCfg.opacity * 100), '%', v => { motionCfg.opacity = v / 100; }));
        } else if (fxMode === 'SMEAR') {
          const autoT = ui.toggle('Auto color', smearCfg.autoSample, (v) => { smearCfg.autoSample = v; }, {
            title: 'Sample the color where the drag starts'
          });
          autoT.style.minWidth = '96px';
          const manual = ui.color('', smearCfg.manualColor, (c) => {
            smearCfg.manualColor = c;
            smearCfg.autoSample = false;
            autoT.setOn(false);
          }, { quick: ['#f5b89a', '#ffffff'], title: 'Manual smear color (turns Auto off)' });
          manual.style.justifyContent = 'flex-end';
          flyout.appendChild(ui.line(autoT, ui.grow(manual)));
          flyout.appendChild(ui.segmented([
            { value: 'tail', label: '▶ Tail', title: 'Wide at the start, tapers to the tip' },
            { value: 'dual', label: '◆ Both ends', title: 'Tapers at both ends' }
          ], smearCfg.taper, (v) => { smearCfg.taper = v; }));
          flyout.appendChild(ui.toggle('Open base (blends out of the outline)', smearCfg.openBase, (v) => { smearCfg.openBase = v; }));
          flyout.appendChild(S_('Width', 6, 80, 2, smearCfg.maxWidth, 'px', v => { smearCfg.maxWidth = v; }, 'Smear width'));
          flyout.appendChild(S_('Outline', 0, 8, 0.5, smearCfg.outlineWidth, 'px', v => { smearCfg.outlineWidth = v; }, 'Outline width (0 = none)'));
          flyout.appendChild(S_('Tip fade', 0, 100, 5, Math.round(smearCfg.tipFade * 100), '%', v => { smearCfg.tipFade = v / 100; }));
          flyout.appendChild(S_('Opacity', 10, 100, 5, Math.round(smearCfg.opacity * 100), '%', v => { smearCfg.opacity = v / 100; }));
        } else if (fxMode === 'SPIKES') {
          const autoT = ui.toggle('Auto fill', spikeCfg.autoFill, (v) => { spikeCfg.autoFill = v; }, {
            title: 'Sample the fill color from inside the shape'
          });
          autoT.style.minWidth = '96px';
          const manual = ui.color('', spikeCfg.fillColor, (c) => {
            spikeCfg.fillColor = c;
            spikeCfg.autoFill = false;
            autoT.setOn(false);
          }, { quick: ['#f5b89a', '#ffffff'], title: 'Manual fill color (turns Auto off)' });
          manual.style.justifyContent = 'flex-end';
          flyout.appendChild(ui.line(autoT, ui.grow(manual)));
          flyout.appendChild(ui.color('Outline', spikeCfg.outlineColor, (c) => { spikeCfg.outlineColor = c; }, { quick: ['#000000', '#ffffff'] }));
          flyout.appendChild(S_('Base width', 6, 60, 1, spikeCfg.baseWidth, 'px', v => { spikeCfg.baseWidth = v; }));
          flyout.appendChild(S_('Outline', 1, 14, 0.5, spikeCfg.outlineWidth, 'px', v => { spikeCfg.outlineWidth = v; }, 'Outline width'));
          flyout.appendChild(S_('Bend', -35, 35, 1, Math.round(spikeCfg.bend * 100), '%', v => { spikeCfg.bend = v / 100; }, 'Curve the spike left or right'));
          flyout.appendChild(S_('Cluster', 1, 3, 1, spikeCfg.cluster, '', v => { spikeCfg.cluster = v; }, 'Number of spikes per drag'));
          flyout.appendChild(S_('Opacity', 10, 100, 5, Math.round(spikeCfg.opacity * 100), '%', v => { spikeCfg.opacity = v / 100; }));
        } else if (fxMode === 'SHOCKWAVE') {
          flyout.appendChild(ui.segmented([
            { value: 'zigzag', label: '⚡ Zig-zag fan', title: 'Connected jagged burst' },
            { value: 'detached', label: '✴️ Rays', title: 'Separate radiating needles' }
          ], shockCfg.subStyle, (v) => { shockCfg.subStyle = v; }));

          const modeSeg = ui.segmented([
            { value: 'auto', label: 'Auto', title: 'Black or white, whichever contrasts with the background' },
            { value: 'white', label: 'White' },
            { value: 'black', label: 'Black' },
            { value: 'custom', label: 'Custom', title: 'Use the color picker' }
          ], shockCfg.colorMode, (v) => { shockCfg.colorMode = v; });
          const custom = ui.color('', shockCfg.customColor, (c) => {
            shockCfg.customColor = c;
            shockCfg.colorMode = 'custom';
            modeSeg.setValue('custom');
          }, { quick: [], title: 'Custom color' });
          flyout.appendChild(ui.line(ui.grow(modeSeg), custom));
          flyout.appendChild(ui.toggle('Contrast halo', shockCfg.halo, (v) => { shockCfg.halo = v; }, {
            title: 'Faint opposite-color edge so lines read on any background'
          }));
          flyout.appendChild(S_('Spread', 30, 360, 5, shockCfg.spreadDeg, '°', v => { shockCfg.spreadDeg = v; }, 'Fan angle'));
          flyout.appendChild(S_('Spikes', 4, 24, 1, shockCfg.count, '', v => { shockCfg.count = v; }, 'Spike count'));
          flyout.appendChild(S_('Inner gap', 4, 120, 2, shockCfg.innerGap, 'px', v => { shockCfg.innerGap = v; }, 'Empty space around the impact point'));
          flyout.appendChild(S_('Irregular', 0, 100, 5, Math.round(shockCfg.irregularity * 100), '%', v => { shockCfg.irregularity = v / 100; }, 'Randomness of length and angle'));
          flyout.appendChild(S_('Weight', 1.5, 12, 0.5, shockCfg.lineWidth, 'px', v => { shockCfg.lineWidth = v; }, 'Line weight'));
          flyout.appendChild(S_('Tip fade', 0, 100, 5, Math.round(shockCfg.tipFade * 100), '%', v => { shockCfg.tipFade = v / 100; }));
          flyout.appendChild(S_('Opacity', 10, 100, 5, Math.round(shockCfg.opacity * 100), '%', v => { shockCfg.opacity = v / 100; }));
        } else if (fxMode === 'TREMBLE') {
          flyout.appendChild(ui.segmented([
            { value: 'jagged', label: '〰️ Jagged', title: 'Wavy shaking lines' },
            { value: 'ticks', label: '(( )) Ticks', title: 'Short smooth vibration ticks' }
          ], trembleCfg.style, (v) => { trembleCfg.style = v; requestRenderPanel(); }));
          flyout.appendChild(ui.color('Ink', trembleCfg.color, (c) => { trembleCfg.color = c; }, { quick: inkQuick }));
          flyout.appendChild(S_('Width', 1.5, 12, 0.5, trembleCfg.maxWidth, 'px', v => { trembleCfg.maxWidth = v; }, 'Line width'));
          flyout.appendChild(S_('Echo lines', 1, 3, 1, trembleCfg.echoes, '', v => { trembleCfg.echoes = v; }));
          flyout.appendChild(S_('Spacing', 4, 24, 1, trembleCfg.echoSpacing, 'px', v => { trembleCfg.echoSpacing = v; }, 'Distance between echo lines'));
          if (trembleCfg.style === 'jagged') {
            flyout.appendChild(S_('Shake', 1, 12, 0.5, trembleCfg.shakeAmp, 'px', v => { trembleCfg.shakeAmp = v; }, 'Shake amplitude'));
            flyout.appendChild(S_('Wavelength', 8, 40, 2, trembleCfg.wavelength, 'px', v => { trembleCfg.wavelength = v; }));
          } else {
            flyout.appendChild(S_('Ticks', 1, 6, 1, trembleCfg.tickCount, '', v => { trembleCfg.tickCount = v; }, 'Tick segments per stroke'));
          }
          flyout.appendChild(S_('Opacity', 10, 100, 5, Math.round(trembleCfg.opacity * 100), '%', v => { trembleCfg.opacity = v / 100; }));
        }

        // Staged batch
        const n = fxItems.length;
        const batch = ui.section(n ? `${n} effect${n === 1 ? '' : 's'} staged` : 'Nothing staged yet');
        batch.appendChild(ui.line(
          ui.button('↶ Undo last', undoLastFx, { grow: true, disabled: !n, title: 'Remove the last effect (Backspace / Ctrl+Z)' }),
          ui.button(n ? `✓ Commit ${n}` : '✓ Commit', commitFxBatch, { variant: 'primary', grow: true, disabled: !n, title: 'Bake all staged effects onto the canvas (Enter)' })
        ));
        batch.appendChild(ui.hint('Effects stay editable-as-a-batch until you commit. Settings changes apply to the next stroke.'));
        flyout.appendChild(batch);
      }
    });
  }

  if (window.NAICreativeStudio) {
    initModule(window.NAICreativeStudio);
  } else {
    window.addEventListener('nai-creative-studio-ready', (e) => {
      initModule(e.detail || window.NAICreativeStudio);
    }, { once: true });
  }
})();