// ==UserScript==
// @name         NovelAI Creative Studio: Recomposite (Full Secondary Canvas + Mask Restore)
// @namespace    http://tampermonkey.net/
// @version      2.1
// @description  Snapshot the full canvas (or load a PNG), paint feathered masks to selectively restore areas onto the live canvas, with live blended preview & peek — step-by-step panel, remembered brush settings (needs Core 5.2+)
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
      console.error('[NAI Recomposite] This version needs NovelAI Creative Studio Core 5.2 or newer.');
      S.registerTool({
        id: 'RECOMPOSITE', label: '🧩 Recomposite (update Core)', order: 50,
        renderPanel: (f) => { f.textContent = 'Recomposite 2.1 needs Creative Studio Core 5.2 or newer. Please update the Core script.'; }
      });
      return;
    }

    const {
      css, createButton, makeRow, makeHint, ui, bindPersistentConfig,
      getStage, getActionLayer, getBaseImageNode, getCanvasDimensions,
      ensureCanvasSource, bakeCanvasToBase, initLayers,
      requestRenderPanel, requestUpdateHud, switchTool, getActiveToolId
    } = S;

    // =======================================================================
    // 1. STATE: SECONDARY BUFFER, MASK BUFFER & BRUSH SETTINGS
    // =======================================================================
    let secondaryCanvas = null;
    let hasSecondary = false;

    let maskCanvas = null;       // alpha-channel mask (white pixels with variable alpha)
    let activeStrokeCanvas = null;
    let preStrokeSnapshot = null;
    let maskUndoStack = [];      // array of HTMLCanvasElement snapshots (max 10)
    let hasMaskPixels = false;

    let maskedPreviewCanvas = null; // cached (secondary ∩ mask)
    let maskTintCanvas = null;      // cached colored mask overlay

    let lastApplyUndo = null;    // { canvas } snapshot of baseCanvas before last Apply

    const brushCfg = {
      mode: 'paint',   // 'paint' | 'erase'
      size: 48,        // px
      softness: 0.45,  // 0..1
      strength: 1.0    // 0.1..1
    };

    const viewCfg = {
      liveResult: true,
      showTint: true,
      peekSecondary: false,
      peekOpacity: 0.55
    };
    bindPersistentConfig('nai_studio_recomp_brush_v1', brushCfg);
    bindPersistentConfig('nai_studio_recomp_view_v1', viewCfg);
    viewCfg.peekSecondary = false;

    function refreshPanelIfActive() {
      if (getActiveToolId() === 'RECOMPOSITE') requestRenderPanel();
    }

    let isPainting = false;
    let lastStampPt = null;
    let hoverPos = null;

    let previewShape = null;
    let miniPreviewCanvas = null;

    // =======================================================================
    // 2. BUFFER MANAGEMENT & COMPOSITING
    // =======================================================================
    function ensureMaskCanvases() {
      const { width: w, height: h } = getCanvasDimensions();
      if (!maskCanvas) {
        maskCanvas = document.createElement('canvas');
        maskCanvas.width = w;
        maskCanvas.height = h;
      } else if (maskCanvas.width !== w || maskCanvas.height !== h) {
        const prev = maskCanvas;
        maskCanvas = document.createElement('canvas');
        maskCanvas.width = w;
        maskCanvas.height = h;
        if (hasMaskPixels) {
          maskCanvas.getContext('2d').drawImage(prev, 0, 0, w, h);
        }
      }

      if (!activeStrokeCanvas || activeStrokeCanvas.width !== w || activeStrokeCanvas.height !== h) {
        activeStrokeCanvas = document.createElement('canvas');
        activeStrokeCanvas.width = w;
        activeStrokeCanvas.height = h;
      }
      if (!maskedPreviewCanvas || maskedPreviewCanvas.width !== w || maskedPreviewCanvas.height !== h) {
        maskedPreviewCanvas = document.createElement('canvas');
        maskedPreviewCanvas.width = w;
        maskedPreviewCanvas.height = h;
      }
      if (!maskTintCanvas || maskTintCanvas.width !== w || maskTintCanvas.height !== h) {
        maskTintCanvas = document.createElement('canvas');
        maskTintCanvas.width = w;
        maskTintCanvas.height = h;
      }
    }

    function checkMaskHasPixels() {
      if (!maskCanvas) return false;
      const ctx = maskCanvas.getContext('2d');
      const data = ctx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
      for (let i = 3; i < data.length; i += 64) {
        if (data[i] > 2) return true;
      }
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 2) return true;
      }
      return false;
    }

    function rebuildMaskedCaches() {
      ensureMaskCanvases();
      const w = maskCanvas.width;
      const h = maskCanvas.height;

      // 1. Rebuild maskedPreviewCanvas = secondaryCanvas masked by maskCanvas
      const pctx = maskedPreviewCanvas.getContext('2d');
      pctx.clearRect(0, 0, w, h);
      if (hasSecondary && secondaryCanvas && hasMaskPixels) {
        pctx.save();
        pctx.globalCompositeOperation = 'source-over';
        pctx.drawImage(secondaryCanvas, 0, 0, w, h);
        pctx.globalCompositeOperation = 'destination-in';
        pctx.drawImage(maskCanvas, 0, 0, w, h);
        pctx.restore();
      }

      // 2. Rebuild maskTintCanvas = translucent magenta tint matching maskCanvas alpha
      const tctx = maskTintCanvas.getContext('2d');
      tctx.clearRect(0, 0, w, h);
      if (hasMaskPixels) {
        tctx.save();
        tctx.globalCompositeOperation = 'source-over';
        tctx.drawImage(maskCanvas, 0, 0, w, h);
        tctx.globalCompositeOperation = 'source-in';
        tctx.fillStyle = 'rgba(255, 64, 129, 0.42)';
        tctx.fillRect(0, 0, w, h);
        tctx.restore();
      }
    }

    function pushMaskUndoSnapshot(snapshotCanvas) {
      if (!snapshotCanvas) return;
      maskUndoStack.push(snapshotCanvas);
      if (maskUndoStack.length > 10) maskUndoStack.shift();
    }

    function cloneMaskCanvas() {
      ensureMaskCanvases();
      const c = document.createElement('canvas');
      c.width = maskCanvas.width;
      c.height = maskCanvas.height;
      c.getContext('2d').drawImage(maskCanvas, 0, 0);
      return c;
    }

    function undoMaskStroke() {
      if (maskUndoStack.length === 0) return;
      const prev = maskUndoStack.pop();
      ensureMaskCanvases();
      const mctx = maskCanvas.getContext('2d');
      mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      mctx.drawImage(prev, 0, 0, maskCanvas.width, maskCanvas.height);
      hasMaskPixels = checkMaskHasPixels();
      rebuildMaskedCaches();
      drawMiniPreview();
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    function clearMask(saveUndo = true) {
      ensureMaskCanvases();
      if (saveUndo && hasMaskPixels) pushMaskUndoSnapshot(cloneMaskCanvas());
      maskCanvas.getContext('2d').clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      hasMaskPixels = false;
      rebuildMaskedCaches();
      drawMiniPreview();
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    function fillMaskAll() {
      ensureMaskCanvases();
      pushMaskUndoSnapshot(cloneMaskCanvas());
      const mctx = maskCanvas.getContext('2d');
      mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      mctx.fillStyle = `rgba(255, 255, 255, ${brushCfg.strength})`;
      mctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
      hasMaskPixels = true;
      rebuildMaskedCaches();
      drawMiniPreview();
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    function invertMask() {
      ensureMaskCanvases();
      pushMaskUndoSnapshot(cloneMaskCanvas());
      const w = maskCanvas.width, h = maskCanvas.height;
      const mctx = maskCanvas.getContext('2d');
      const img = mctx.getImageData(0, 0, w, h);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
        d[i + 3] = 255 - d[i + 3];
      }
      mctx.putImageData(img, 0, 0);
      hasMaskPixels = checkMaskHasPixels();
      rebuildMaskedCaches();
      drawMiniPreview();
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    // =======================================================================
    // 3. SECONDARY CANVAS CAPTURE, APPLY, UNDO APPLY & FILE I/O
    // =======================================================================
    function captureFullCanvasToSecondary() {
      const baseImg = getBaseImageNode();
      const baseCanvas = ensureCanvasSource(baseImg);
      if (!baseCanvas) return;

      if (!secondaryCanvas) secondaryCanvas = document.createElement('canvas');
      secondaryCanvas.width = baseCanvas.width;
      secondaryCanvas.height = baseCanvas.height;

      const sctx = secondaryCanvas.getContext('2d');
      sctx.clearRect(0, 0, secondaryCanvas.width, secondaryCanvas.height);
      sctx.drawImage(baseCanvas, 0, 0);
      hasSecondary = true;

      rebuildMaskedCaches();
      refreshAllUI();
    }

    function clearSecondaryBuffer() {
      if (secondaryCanvas) {
        secondaryCanvas.getContext('2d').clearRect(0, 0, secondaryCanvas.width, secondaryCanvas.height);
      }
      hasSecondary = false;
      rebuildMaskedCaches();
      refreshAllUI();
    }

    function applyMaskToOriginal() {
      if (!hasSecondary || !secondaryCanvas || !hasMaskPixels) return;
      rebuildMaskedCaches();

      bakeCanvasToBase((ctx, baseCanvas) => {
        const undoC = document.createElement('canvas');
        undoC.width = baseCanvas.width;
        undoC.height = baseCanvas.height;
        undoC.getContext('2d').drawImage(baseCanvas, 0, 0);
        lastApplyUndo = undoC;

        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(maskedPreviewCanvas, 0, 0, baseCanvas.width, baseCanvas.height);
        ctx.restore();
      });

      // Clear mask after applying (keep secondaryCanvas intact for further recompositing)
      maskUndoStack = [];
      clearMask(false);
      refreshAllUI();
    }

    function undoLastApply() {
      if (!lastApplyUndo) return;
      const snap = lastApplyUndo;
      lastApplyUndo = null;
      bakeCanvasToBase((ctx, baseCanvas) => {
        ctx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
        ctx.drawImage(snap, 0, 0, baseCanvas.width, baseCanvas.height);
      });
      refreshAllUI();
    }

    function downloadSecondaryCanvas() {
      if (!hasSecondary || !secondaryCanvas) return;
      secondaryCanvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        a.href = url;
        a.download = `nai-recomposite-${ts}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, 'image/png');
    }

    function promptLoadSecondaryFile() {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/png,image/jpeg,image/webp';
      inp.onchange = () => {
        const file = inp.files?.[0];
        if (!file) return;
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          secondaryCanvas = document.createElement('canvas');
          secondaryCanvas.width = img.naturalWidth || img.width;
          secondaryCanvas.height = img.naturalHeight || img.height;
          secondaryCanvas.getContext('2d').drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          hasSecondary = true;
          rebuildMaskedCaches();
          refreshAllUI();
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          alert('Could not load selected image file.');
        };
        img.src = url;
      };
      inp.click();
    }

    // =======================================================================
    // 4. MASK BRUSH ENGINE
    // =======================================================================
    function stampDab(ctx, x, y, radius, softness) {
      if (softness <= 0.01) {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        return;
      }
      const innerR = Math.max(0, radius * (1 - softness));
      const grad = ctx.createRadialGradient(x, y, innerR, x, y, radius);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    function compositeActiveStrokeOntoMask() {
      if (!preStrokeSnapshot) return;
      const w = maskCanvas.width, h = maskCanvas.height;
      const mctx = maskCanvas.getContext('2d');
      mctx.save();
      mctx.clearRect(0, 0, w, h);
      mctx.globalCompositeOperation = 'source-over';
      mctx.globalAlpha = 1;
      mctx.drawImage(preStrokeSnapshot, 0, 0);

      mctx.globalCompositeOperation = (brushCfg.mode === 'erase') ? 'destination-out' : 'source-over';
      mctx.globalAlpha = brushCfg.strength;
      mctx.drawImage(activeStrokeCanvas, 0, 0);
      mctx.restore();

      hasMaskPixels = true; // checked accurately on pointerup
      rebuildMaskedCaches();
      getActionLayer()?.batchDraw();
    }

    function beginMaskStroke(pos) {
      ensureMaskCanvases();
      preStrokeSnapshot = cloneMaskCanvas();
      activeStrokeCanvas.getContext('2d').clearRect(0, 0, activeStrokeCanvas.width, activeStrokeCanvas.height);
      isPainting = true;
      lastStampPt = pos;

      const sctx = activeStrokeCanvas.getContext('2d');
      stampDab(sctx, pos.x, pos.y, brushCfg.size * 0.5, brushCfg.softness);
      compositeActiveStrokeOntoMask();
    }

    function continueMaskStroke(pos) {
      if (!isPainting || !lastStampPt) return;
      const radius = brushCfg.size * 0.5;
      const step = Math.max(2, radius * 0.2);
      const dx = pos.x - lastStampPt.x;
      const dy = pos.y - lastStampPt.y;
      const dist = Math.hypot(dx, dy);
      if (dist < step * 0.5) return;

      const sctx = activeStrokeCanvas.getContext('2d');
      const steps = Math.max(1, Math.floor(dist / step));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        stampDab(sctx, lastStampPt.x + dx * t, lastStampPt.y + dy * t, radius, brushCfg.softness);
      }
      lastStampPt = pos;
      compositeActiveStrokeOntoMask();
    }

    function endMaskStroke() {
      if (!isPainting) return;
      isPainting = false;
      lastStampPt = null;
      if (preStrokeSnapshot) {
        pushMaskUndoSnapshot(preStrokeSnapshot);
        preStrokeSnapshot = null;
      }
      hasMaskPixels = checkMaskHasPixels();
      rebuildMaskedCaches();
      drawMiniPreview();
      getActionLayer()?.batchDraw();
      requestUpdateHud();
      refreshPanelIfActive();
    }

    // =======================================================================
    // 5. DUAL PREVIEW: PANEL THUMBNAIL + ON-CANVAS OVERLAY + BRUSH RING
    // =======================================================================
    function drawMiniPreview() {
      if (!miniPreviewCanvas) return;
      const dims = hasSecondary && secondaryCanvas
        ? { width: secondaryCanvas.width, height: secondaryCanvas.height }
        : getCanvasDimensions();

      const maxW = 228;
      const maxH = 160;
      const scale = Math.min(maxW / dims.width, maxH / dims.height);
      const pw = Math.max(80, Math.round(dims.width * scale));
      const ph = Math.max(80, Math.round(dims.height * scale));

      miniPreviewCanvas.width = pw;
      miniPreviewCanvas.height = ph;
      const ctx = miniPreviewCanvas.getContext('2d');

      const cell = 8;
      for (let y = 0; y < ph; y += cell) {
        for (let x = 0; x < pw; x += cell) {
          ctx.fillStyle = ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0) ? '#25283a' : '#1b1e2d';
          ctx.fillRect(x, y, cell, cell);
        }
      }

      if (hasSecondary && secondaryCanvas) {
        ctx.drawImage(secondaryCanvas, 0, 0, pw, ph);
      } else {
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = '#8e95b5';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No Secondary Canvas Saved', pw / 2, ph / 2);
      }

      if (hasMaskPixels && maskTintCanvas) {
        ctx.drawImage(maskTintCanvas, 0, 0, pw, ph);
      }
    }

    function ensureCanvasPreviewShape() {
      const actionLayer = getActionLayer();
      if (!actionLayer) return;
      if (!previewShape || !previewShape.getStage()) {
        previewShape = new window.Konva.Shape({
          listening: false,
          sceneFunc: (context) => {
            const ctx = context._context;
            const { width: w, height: h } = getCanvasDimensions();

            // 1. Optional full secondary peek overlay
            if (viewCfg.peekSecondary && hasSecondary && secondaryCanvas) {
              ctx.save();
              ctx.globalAlpha = viewCfg.peekOpacity;
              ctx.drawImage(secondaryCanvas, 0, 0, w, h);
              ctx.restore();
            }
            // 2. Live blended masked result
            else if (viewCfg.liveResult && hasSecondary && hasMaskPixels && maskedPreviewCanvas) {
              ctx.drawImage(maskedPreviewCanvas, 0, 0, w, h);
            }

            // 3. Translucent mask tint overlay
            if (viewCfg.showTint && hasMaskPixels && maskTintCanvas) {
              ctx.drawImage(maskTintCanvas, 0, 0, w, h);
            }

            // 4. Live brush radius ring under cursor
            if (hoverPos && hasSecondary) {
              const stage = getStage();
              const invScale = 1 / (stage?.scaleX() || 1);
              const r = brushCfg.size * 0.5;
              const isErase = (brushCfg.mode === 'erase');

              ctx.save();
              ctx.beginPath();
              ctx.arc(hoverPos.x, hoverPos.y, r, 0, Math.PI * 2);
              ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
              ctx.lineWidth = 2.6 * invScale;
              ctx.stroke();

              ctx.strokeStyle = isErase ? '#ff8a80' : '#00e5ff';
              ctx.lineWidth = 1.3 * invScale;
              if (isErase) ctx.setLineDash([4 * invScale, 3 * invScale]);
              ctx.stroke();

              if (brushCfg.softness > 0.05) {
                ctx.beginPath();
                ctx.arc(hoverPos.x, hoverPos.y, Math.max(1, r * (1 - brushCfg.softness)), 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
                ctx.lineWidth = 1 * invScale;
                ctx.setLineDash([2 * invScale, 3 * invScale]);
                ctx.stroke();
              }
              ctx.restore();
            }
          }
        });
        actionLayer.add(previewShape);
      }
    }

    function destroyCanvasPreviewShape() {
      if (previewShape) {
        previewShape.destroy();
        previewShape = null;
      }
      getActionLayer()?.batchDraw();
    }

    function refreshAllUI() {
      drawMiniPreview();
      if (getActiveToolId() === 'RECOMPOSITE') {
        ensureCanvasPreviewShape();
        getActionLayer()?.batchDraw();
        requestRenderPanel();
        requestUpdateHud();
      }
    }

    // =======================================================================
    // 6. REGISTER "RECOMPOSITE" MODULE TOOL
    // =======================================================================
    S.registerTool({
      id: 'RECOMPOSITE',
      label: '🧩 Recomposite',
      order: 50,
      hasUncommittedWork: () => hasMaskPixels,
      shouldShowCrosshair: () => hasSecondary,
      onActivate: () => {
        initLayers();
        ensureMaskCanvases();
        rebuildMaskedCaches();
        ensureCanvasPreviewShape();
        getActionLayer()?.batchDraw();
      },
      onDeactivate: () => {
        isPainting = false;
        hoverPos = null;
        destroyCanvasPreviewShape();
      },
      onReset: () => {
        if (hasMaskPixels) clearMask(true);
      },
      onCommit: () => {
        if (hasMaskPixels && hasSecondary) applyMaskToOriginal();
      },
      onShieldDown: (pos) => {
        if (!hasSecondary) return;
        initLayers();
        ensureCanvasPreviewShape();
        hoverPos = pos;
        beginMaskStroke(pos);
      },
      onPointerMove: (pos) => {
        hoverPos = pos;
        if (isPainting) {
          continueMaskStroke(pos);
        } else if (hasSecondary) {
          ensureCanvasPreviewShape();
          getActionLayer()?.batchDraw();
        }
      },
      onPointerUp: () => {
        endMaskStroke();
      },
      onKeyDown: (e) => {
        if (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
          if (maskUndoStack.length > 0) {
            e.preventDefault();
            undoMaskStroke();
            return true;
          }
        }
        if (e.key === '[') {
          brushCfg.size = Math.max(4, brushCfg.size - 6);
          getActionLayer()?.batchDraw();
          if (getActiveToolId() === 'RECOMPOSITE') requestRenderPanel();
          return true;
        }
        if (e.key === ']') {
          brushCfg.size = Math.min(160, brushCfg.size + 6);
          getActionLayer()?.batchDraw();
          if (getActiveToolId() === 'RECOMPOSITE') requestRenderPanel();
          return true;
        }
        if (e.key.toLowerCase() === 'x') {
          brushCfg.mode = (brushCfg.mode === 'paint') ? 'erase' : 'paint';
          getActionLayer()?.batchDraw();
          requestRenderPanel();
          requestUpdateHud();
          return true;
        }
        return false;
      },
      renderHud: (hud) => {
        if (!hasMaskPixels && !lastApplyUndo && !viewCfg.peekSecondary) return false;
        const row = makeRow();

        if (hasMaskPixels) {
          if (maskUndoStack.length > 0) {
            row.appendChild(createButton('↩ Undo Mask', '#37474f', undoMaskStroke, 'Undo last mask stroke (Backspace / Ctrl+Z)'));
          }
          row.appendChild(createButton('✓ Apply Mask', '#2e7d32', applyMaskToOriginal, 'Restore secondary canvas inside mask (Enter)'));
          row.appendChild(createButton('✕ Clear Mask', '#c62828', () => clearMask(true)));
        }

        if (viewCfg.peekSecondary) {
          row.appendChild(createButton('🙈 Stop Peek', '#3949ab', () => {
            viewCfg.peekSecondary = false;
            refreshAllUI();
          }));
        }

        if (lastApplyUndo) {
          row.appendChild(createButton('↩ Undo Apply', '#8a5a00', undoLastApply, 'Revert last Apply Mask operation'));
        }

        row.appendChild(createButton('🖌️ Back to Brush', '#00695c', () => switchTool('NONE')));
        hud.appendChild(row);
        if (hasMaskPixels) {
          hud.appendChild(makeHint(`${brushCfg.mode === 'erase' ? '🧽 Erasing' : '🖌️ Painting'} mask · <b>X</b> switch · <b>Enter</b> apply · <b>Backspace</b> undo stroke`));
        }
        return true;
      },
      renderPanel: (flyout) => {
        const redraw = () => getActionLayer()?.batchDraw();

        // ---- Step 1: snapshot ----
        const dimsTxt = (hasSecondary && secondaryCanvas) ? `${secondaryCanvas.width}×${secondaryCanvas.height}` : 'empty';
        const dimsEl = ui.el('span', null, dimsTxt);
        css(dimsEl, { color: '#9fa8da', textTransform: 'none', letterSpacing: '0', fontWeight: '600' });
        flyout.appendChild(ui.caption('① Snapshot', dimsEl, true));

        const prevWrap = document.createElement('div');
        css(prevWrap, {
          display: 'flex', justifyContent: 'center', alignItems: 'center',
          padding: '4px', backgroundColor: '#11131f',
          border: '1px solid #3c4058', borderRadius: '6px'
        });
        miniPreviewCanvas = document.createElement('canvas');
        css(miniPreviewCanvas, { display: 'block', borderRadius: '3px', maxWidth: '100%' });
        prevWrap.appendChild(miniPreviewCanvas);
        flyout.appendChild(prevWrap);
        drawMiniPreview();

        flyout.appendChild(ui.button(hasSecondary ? '📷 Retake snapshot of canvas' : '📷 Snapshot current canvas', () => {
          if (hasSecondary && !window.confirm('Replace the saved snapshot with the current canvas?')) return;
          captureFullCanvasToSecondary();
        }, {
          variant: hasSecondary ? '' : 'primary big',
          title: 'Copy the whole canvas into the snapshot buffer, so you can paint parts of it back later'
        }));
        flyout.appendChild(ui.line(
          ui.button('💾 Download', downloadSecondaryCanvas, { grow: true, disabled: !hasSecondary, title: 'Save the snapshot as a PNG file' }),
          ui.button('📂 Load image', promptLoadSecondaryFile, { grow: true, title: 'Use an image file as the snapshot' }),
          ui.button('🗑️', () => {
            if (window.confirm('Clear the saved snapshot?')) clearSecondaryBuffer();
          }, { variant: 'icon', disabled: !hasSecondary, title: 'Clear snapshot' })
        ));

        // ---- Step 2: mask ----
        const maskSec = ui.section(null);
        maskSec.appendChild(ui.caption('② Paint what to restore', null, true));
        if (!hasSecondary) {
          maskSec.appendChild(ui.hint('Take a snapshot (or load an image) first. Then keep working on the canvas and paint here to bring parts of the snapshot back.'));
          flyout.appendChild(maskSec);
          return;
        }

        maskSec.appendChild(ui.segmented([
          { value: 'paint', label: '🖌️ Paint mask', title: 'Paint areas to restore (X toggles)' },
          { value: 'erase', label: '🧽 Erase mask', title: 'Remove areas from the mask (X toggles)' }
        ], brushCfg.mode, (v) => { brushCfg.mode = v; redraw(); requestUpdateHud(); }));

        maskSec.appendChild(ui.slider('Size  [ ]', 4, 160, 2, brushCfg.size, 'px', (v) => { brushCfg.size = v; redraw(); }, {
          title: 'Brush size ([ and ] keys)'
        }));
        maskSec.appendChild(ui.slider('Softness', 0, 100, 5, Math.round(brushCfg.softness * 100), '%', (v) => {
          brushCfg.softness = v / 100;
          redraw();
        }, { title: 'Feathered edge width' }));
        maskSec.appendChild(ui.slider('Strength', 10, 100, 5, Math.round(brushCfg.strength * 100), '%', (v) => {
          brushCfg.strength = v / 100;
        }, { title: 'How strongly each stroke restores the snapshot' }));

        maskSec.appendChild(ui.line(
          ui.button(`↶ Undo${maskUndoStack.length ? ' ' + maskUndoStack.length : ''}`, undoMaskStroke, {
            grow: true, disabled: !maskUndoStack.length, title: 'Undo last mask stroke (Backspace / Ctrl+Z)'
          }),
          ui.button('⇄ Invert', invertMask, { grow: true, title: 'Invert the mask' }),
          ui.button('⬛ All', fillMaskAll, { grow: true, title: 'Mask the entire canvas' }),
          ui.button('✕', () => clearMask(true), { variant: 'icon', disabled: !hasMaskPixels, title: 'Clear mask' })
        ));

        const viewCap = ui.caption('Show on canvas');
        maskSec.appendChild(viewCap);
        maskSec.appendChild(ui.line(
          ui.toggle('Result', viewCfg.liveResult, (v) => { viewCfg.liveResult = v; redraw(); }, {
            grow: true, title: 'Preview the snapshot inside the mask on top of the canvas'
          }),
          ui.toggle('Tint', viewCfg.showTint, (v) => { viewCfg.showTint = v; redraw(); }, {
            grow: true, title: 'Highlight the mask in magenta'
          }),
          ui.toggle('👁 Peek', viewCfg.peekSecondary, (v) => { viewCfg.peekSecondary = v; refreshAllUI(); }, {
            grow: true, title: 'Overlay the whole snapshot to compare'
          })
        ));
        if (viewCfg.peekSecondary) {
          maskSec.appendChild(ui.slider('Peek', 10, 100, 5, Math.round(viewCfg.peekOpacity * 100), '%', (v) => {
            viewCfg.peekOpacity = v / 100;
            redraw();
          }, { title: 'Peek overlay opacity' }));
        }
        flyout.appendChild(maskSec);

        // ---- Step 3: apply ----
        const applySec = ui.section(null);
        applySec.appendChild(ui.caption('③ Apply', null, true));
        applySec.appendChild(ui.line(
          ui.button('✓ Apply mask to canvas', applyMaskToOriginal, {
            variant: 'primary big', grow: true, disabled: !hasMaskPixels,
            title: 'Bake the masked snapshot pixels onto the live canvas (Enter)'
          }),
          lastApplyUndo ? ui.button('↶ Undo apply', undoLastApply, { variant: 'warn big', title: 'Revert the last Apply' }) : null
        ));
        const keys = ui.hint('');
        keys.append(ui.kbd('Enter'), ' apply · ', ui.kbd('X'), ' paint/erase · ', ui.kbd('[ ]'), ' size · ', ui.kbd('Backspace'), ' undo stroke');
        applySec.appendChild(keys);
        flyout.appendChild(applySec);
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