// ==UserScript==
// @name         NovelAI Creative Studio: Text & Shapes Tools
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Text (multi-line, bold/italic/align, perspective warp) & Shapes (drag-to-draw, rounded rect, circle, line, arrow) for NovelAI Creative Studio Core 5.2+ — streamlined panels, remembered settings
// @match        https://novelai.net/image*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  let initialized = false;

  function loadGoogleFonts() {
    if (document.getElementById('nai-suite-fonts')) return;
    const link = document.createElement('link');
    link.id = 'nai-suite-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Barlow:ital,wght@0,600;0,700;1,600&family=Caveat:wght@600;700&family=Merriweather:ital,wght@0,400;0,700;1,400&display=swap';
    document.head.appendChild(link);
  }

  function initModule(S) {
    if (initialized || !S || typeof S.registerTool !== 'function') return;
    initialized = true;
    loadGoogleFonts();

    if (!S.ui) {
      console.error('[NAI Text & Shapes] This version needs NovelAI Creative Studio Core 5.2 or newer.');
      S.registerTool({
        id: 'TEXT', label: '🔤 Text & Shapes (update Core)', order: 20,
        renderPanel: (f) => { f.textContent = 'Text & Shapes 1.1 needs Creative Studio Core 5.2 or newer. Please update the Core script.'; }
      });
      return;
    }

    const {
      css, createButton, makeRow, makeHint, ui, bindPersistentConfig,
      getStage, getViewportCenter, getActionLayer,
      initLayers, attachTransformer, bindHandleCursor, bakeCanvasToBase,
      buildTransformControlsBox, createSharedTransformHudRow, syncTransformFlyoutInputs,
      requestRenderPanel, requestUpdateHud, requestUpdateHudPosition, syncIsolation,
      isShiftHeld, getActiveToolId
    } = S;

    // =======================================================================
    // MODULE 1: TEXT TOOL (MULTI-LINE, STYLE, OPACITY & PERSPECTIVE WARP)
    // =======================================================================
    const textConfig = {
      content: 'NovelAI Text',
      fontFamily: 'Caveat',
      fontSize: 48,
      bold: true,
      italic: false,
      align: 'center',
      fill: '#ffffff',
      hasStroke: true,
      stroke: '#000000',
      strokeWidth: 3,
      opacity: 1.0
    };
    bindPersistentConfig('nai_studio_text_cfg_v1', textConfig);

    const FONTS = [
      { id: 'Caveat', short: 'Caveat', name: 'Caveat (handwriting)' },
      { id: 'Merriweather', short: 'Serif', name: 'Merriweather (serif)' },
      { id: 'Barlow', short: 'Barlow', name: 'Barlow (clean sans / Bahnschrift-like)' }
    ];
    let textAreaRef = null;

    let textTransformMode = 'BOX'; // 'BOX' | 'PERSPECTIVE'
    let textImageNode = null;
    let textSourceCanvas = null;
    let textCorners = null;
    let textCornerPins = [];
    let textWarpMeshShape = null;

    function renderTextCanvas() {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const fontStr = `${textConfig.italic ? 'italic ' : ''}${textConfig.bold ? 'bold ' : ''}${textConfig.fontSize}px "${textConfig.fontFamily}", sans-serif`;
      ctx.font = fontStr;

      const lines = String(textConfig.content || ' ').split(/\r?\n/);
      let maxW = 0;
      for (const line of lines) {
        const m = ctx.measureText(line || ' ');
        if (m.width > maxW) maxW = m.width;
      }

      const strokeW = textConfig.hasStroke ? Math.max(0, textConfig.strokeWidth) : 0;
      const pad = Math.max(16, strokeW * 3 + 12);
      const lineHeight = Math.ceil(textConfig.fontSize * 1.28);

      canvas.width = Math.max(48, Math.ceil(maxW) + pad * 2);
      canvas.height = Math.max(44, Math.ceil(lines.length * lineHeight) + pad * 2);

      ctx.font = fontStr;
      ctx.textBaseline = 'middle';
      ctx.textAlign = textConfig.align || 'center';

      let drawX = canvas.width / 2;
      if (textConfig.align === 'left') drawX = pad;
      else if (textConfig.align === 'right') drawX = canvas.width - pad;

      for (let i = 0; i < lines.length; i++) {
        const y = pad + (i + 0.5) * lineHeight;
        if (textConfig.hasStroke && strokeW > 0 && textConfig.stroke) {
          ctx.strokeStyle = textConfig.stroke;
          ctx.lineWidth = strokeW;
          ctx.lineJoin = 'round';
          ctx.miterLimit = 2;
          ctx.strokeText(lines[i], drawX, y);
        }
        ctx.fillStyle = textConfig.fill || '#ffffff';
        ctx.fillText(lines[i], drawX, y);
      }

      textSourceCanvas = canvas;
      return canvas;
    }

    function drawPerspectiveWarp(ctx, src, corners) {
      if (!src || corners.length !== 4) return;
      const [p0, p1, p2, p3] = corners;
      const divs = 16;

      for (let i = 0; i < divs; i++) {
        for (let j = 0; j < divs; j++) {
          const u0 = i / divs, u1 = (i + 1) / divs;
          const v0 = j / divs, v1 = (j + 1) / divs;
          const lerp = (u, v) => ({
            x: (1 - u) * (1 - v) * p0.x + u * (1 - v) * p1.x + u * v * p2.x + (1 - u) * v * p3.x,
            y: (1 - u) * (1 - v) * p0.y + u * (1 - v) * p1.y + u * v * p2.y + (1 - u) * v * p3.y
          });

          const q00 = lerp(u0, v0), q10 = lerp(u1, v0), q11 = lerp(u1, v1), q01 = lerp(u0, v1);
          const sx0 = u0 * src.width, sy0 = v0 * src.height;
          const sW = (u1 - u0) * src.width, sH = (v1 - v0) * src.height;

          const drawTri = (x0, y0, x1, y1, x2, y2, sxA, syA, sxB, syB, sxC, syC) => {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2);
            ctx.closePath();
            ctx.clip();

            const denom = sxA * (syB - syC) + sxB * (syC - syA) + sxC * (syA - syB);
            if (Math.abs(denom) > 1e-6) {
              const a = (x0 * (syB - syC) + x1 * (syC - syA) + x2 * (syA - syB)) / denom;
              const b = (y0 * (syB - syC) + y1 * (syC - syA) + y2 * (syA - syB)) / denom;
              const c = (x0 * (sxC - sxB) + x1 * (sxA - sxC) + x2 * (sxB - sxA)) / denom;
              const d = (y0 * (sxC - sxB) + y1 * (sxA - sxC) + y2 * (sxB - sxA)) / denom;
              const e = (x0 * (sxB * syC - sxC * syB) + x1 * (sxC * syA - sxA * syC) + x2 * (sxA * syB - sxB * syA)) / denom;
              const f = (y0 * (sxB * syC - sxC * syB) + y1 * (sxC * syA - sxA * syC) + y2 * (sxA * syB - sxB * syA)) / denom;
              ctx.transform(a, b, c, d, e, f);
              ctx.drawImage(src, 0, 0);
            }
            ctx.restore();
          };

          drawTri(q00.x, q00.y, q10.x, q10.y, q11.x, q11.y, sx0, sy0, sx0 + sW, sy0, sx0 + sW, sy0 + sH);
          drawTri(q00.x, q00.y, q11.x, q11.y, q01.x, q01.y, sx0, sy0, sx0 + sW, sy0 + sH, sx0, sy0 + sH);
        }
      }
    }

    function spawnText(targetX, targetY) {
      resetTextTool();
      if (!initLayers()) return;
      const actionLayer = getActionLayer();
      if (!actionLayer) return;

      renderTextCanvas();
      const center = (typeof targetX === 'number' && typeof targetY === 'number')
        ? { x: targetX, y: targetY }
        : getViewportCenter();
      const w = textSourceCanvas.width;
      const h = textSourceCanvas.height;

      textTransformMode = 'BOX';
      textImageNode = new window.Konva.Image({
        image: textSourceCanvas,
        x: Math.round(center.x),
        y: Math.round(center.y),
        width: w,
        height: h,
        offsetX: w / 2,
        offsetY: h / 2,
        opacity: textConfig.opacity,
        draggable: true
      });
      textImageNode.on('dragmove', requestUpdateHudPosition);

      actionLayer.add(textImageNode);
      attachTransformer(textImageNode);
      syncIsolation();
      requestRenderPanel();
      requestUpdateHud();

      // Jump straight into typing: focus the text box with its content selected.
      setTimeout(() => {
        if (textAreaRef && textAreaRef.isConnected && textAreaRef.offsetParent !== null) {
          textAreaRef.focus();
          textAreaRef.select();
        }
      }, 0);
    }

    function updateLiveText() {
      renderTextCanvas();
      const actionLayer = getActionLayer();
      if (textImageNode) {
        textImageNode.image(textSourceCanvas);
        textImageNode.width(textSourceCanvas.width);
        textImageNode.height(textSourceCanvas.height);
        textImageNode.offset({ x: textSourceCanvas.width / 2, y: textSourceCanvas.height / 2 });
        textImageNode.opacity(textConfig.opacity);
        actionLayer?.batchDraw();
        syncTransformFlyoutInputs();
        requestUpdateHudPosition();
      } else if (textWarpMeshShape) {
        actionLayer?.batchDraw();
      }
    }

    function toggleTextPerspectiveMode() {
      const actionLayer = getActionLayer();
      if (!actionLayer || (!textImageNode && !textWarpMeshShape)) return;

      if (textTransformMode === 'BOX') {
        textTransformMode = 'PERSPECTIVE';
        attachTransformer(null);

        const tf = textImageNode.getTransform();
        const w = textImageNode.width();
        const h = textImageNode.height();
        textCorners = [
          tf.point({ x: 0, y: 0 }),
          tf.point({ x: w, y: 0 }),
          tf.point({ x: w, y: h }),
          tf.point({ x: 0, y: h })
        ];

        textImageNode.visible(false);

        textWarpMeshShape = new window.Konva.Shape({
          sceneFunc: (context) => {
            const ctx = context._context;
            if (!textSourceCanvas || !textCorners || textCorners.length !== 4) return;
            ctx.save();
            ctx.globalAlpha = textConfig.opacity;
            drawPerspectiveWarp(ctx, textSourceCanvas, textCorners);
            ctx.restore();

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(textCorners[0].x, textCorners[0].y);
            ctx.lineTo(textCorners[1].x, textCorners[1].y);
            ctx.lineTo(textCorners[2].x, textCorners[2].y);
            ctx.lineTo(textCorners[3].x, textCorners[3].y);
            ctx.closePath();
            ctx.strokeStyle = 'rgba(0, 229, 255, 0.75)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.restore();
          },
          listening: false
        });
        actionLayer.add(textWarpMeshShape);

        textCornerPins = textCorners.map((pt, idx) => {
          const pin = new window.Konva.Circle({
            x: pt.x, y: pt.y, radius: 9,
            fill: '#ffffff', stroke: '#00e5ff', strokeWidth: 2,
            hitStrokeWidth: 22, draggable: true
          });
          bindHandleCursor(pin);
          pin.on('dragmove', () => {
            textCorners[idx] = { x: pin.x(), y: pin.y() };
            actionLayer.batchDraw();
            requestUpdateHudPosition();
          });
          actionLayer.add(pin);
          return pin;
        });
        actionLayer.batchDraw();
      } else {
        textTransformMode = 'BOX';
        if (textWarpMeshShape) { textWarpMeshShape.destroy(); textWarpMeshShape = null; }
        textCornerPins.forEach(p => p.destroy());
        textCornerPins = [];

        if (textCorners && textCorners.length === 4) {
          const minX = Math.min(textCorners[0].x, textCorners[3].x);
          const minY = Math.min(textCorners[0].y, textCorners[1].y);
          const maxX = Math.max(textCorners[1].x, textCorners[2].x);
          const maxY = Math.max(textCorners[2].y, textCorners[3].y);
          const newW = Math.max(40, maxX - minX);
          const newH = Math.max(30, maxY - minY);

          textImageNode.size({ width: newW, height: newH });
          textImageNode.offset({ x: newW / 2, y: newH / 2 });
          textImageNode.position({ x: minX + newW / 2, y: minY + newH / 2 });
          textImageNode.rotation(0);
          textImageNode.scale({ x: 1, y: 1 });
        }

        textImageNode.visible(true);
        attachTransformer(textImageNode);
      }

      if (getActiveToolId() === 'TEXT') requestRenderPanel();
      requestUpdateHud();
    }

    function bakeTextToBase() {
      if (textTransformMode === 'PERSPECTIVE' && textCorners && textSourceCanvas) {
        return bakeCanvasToBase((ctx) => {
          ctx.save();
          ctx.globalAlpha = textConfig.opacity;
          drawPerspectiveWarp(ctx, textSourceCanvas, textCorners);
          ctx.restore();
        });
      }
      if (textImageNode) {
        return bakeCanvasToBase((ctx) => {
          const m = textImageNode.getTransform().getMatrix();
          ctx.save();
          ctx.globalAlpha = textImageNode.opacity();
          ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
          ctx.drawImage(textImageNode.image(), 0, 0, textImageNode.width(), textImageNode.height());
          ctx.restore();
        });
      }
      return false;
    }

    function stampCopyText() {
      if (textImageNode && textTransformMode === 'BOX' && bakeTextToBase()) {
        textImageNode.x(textImageNode.x() + 12);
        textImageNode.y(textImageNode.y() + 12);
        getActionLayer()?.batchDraw();
        requestUpdateHudPosition();
      }
    }

    function commitText() {
      bakeTextToBase();
      resetTextTool();
    }

    function resetTextTool() {
      if (textImageNode) { textImageNode.destroy(); textImageNode = null; }
      if (textWarpMeshShape) { textWarpMeshShape.destroy(); textWarpMeshShape = null; }
      textCornerPins.forEach(p => p.destroy());
      textCornerPins = [];
      textCorners = null;
      textSourceCanvas = null;
      textTransformMode = 'BOX';
      attachTransformer(null);
      syncIsolation();
      if (getActiveToolId() === 'TEXT') requestRenderPanel();
      requestUpdateHud();
    }

    S.registerTool({
      id: 'TEXT',
      label: '🔤 Text Tool',
      order: 20,
      hasUncommittedWork: () => !!(textImageNode || textWarpMeshShape),
      shouldShowCrosshair: () => (!textImageNode && !textWarpMeshShape),
      getTransformableNode: () => (textTransformMode === 'BOX' ? textImageNode : null),
      onDeactivate: resetTextTool,
      onReset: resetTextTool,
      onCommit: commitText,
      onShieldDown: (pos) => {
        if (!textImageNode && !textWarpMeshShape) spawnText(pos.x, pos.y);
      },
      getHudAnchor: () => {
        if (textTransformMode === 'BOX') return textImageNode;
        if (textCorners && textCorners.length === 4) {
          return {
            x: (textCorners[0].x + textCorners[1].x + textCorners[2].x + textCorners[3].x) / 4,
            y: Math.max(textCorners[0].y, textCorners[1].y, textCorners[2].y, textCorners[3].y)
          };
        }
        return null;
      },
      renderHud: (hud) => {
        if (!textImageNode && !textWarpMeshShape) return false;
        if (textTransformMode === 'BOX') {
          hud.appendChild(createSharedTransformHudRow(textImageNode));
          hud.appendChild(makeRow(
            createButton('📐 Perspective', '#4527a0', toggleTextPerspectiveMode, 'Switch to 4-corner perspective warp'),
            createButton('📌 Stamp Copy', '#00695c', stampCopyText, 'Bake a copy and keep text editable'),
            createButton('✓ Commit', '#2e7d32', commitText, 'Bake onto canvas (Enter)'),
            createButton('✕ Discard', '#c62828', resetTextTool, 'Discard (Esc)')
          ));
          hud.appendChild(makeHint('Drag to move · <b>Arrows</b> nudge · <b>Enter</b> commit · <b>Esc</b> discard'));
        } else {
          hud.appendChild(makeRow(
            createButton('▭ Back to Box', '#00695c', toggleTextPerspectiveMode, 'Return to standard transform box'),
            createButton('✓ Commit', '#2e7d32', commitText, 'Bake onto canvas (Enter)'),
            createButton('✕ Discard', '#c62828', resetTextTool, 'Discard (Esc)')
          ));
          hud.appendChild(makeHint('Drag the <b>corner pins</b> to warp · <b>Enter</b> commit'));
        }
        return true;
      },
      renderPanel: (flyout) => {
        const hasText = !!(textImageNode || textWarpMeshShape);
        if (!hasText) {
          flyout.appendChild(ui.hint('<b>Click the canvas</b> where the text should go — or place it in the middle of the view.'));
          flyout.appendChild(ui.button('✨ Place text in view center', () => spawnText(), { variant: 'primary big' }));
        } else if (textTransformMode === 'PERSPECTIVE') {
          flyout.appendChild(ui.hint('Drag the <b>4 corner pins</b> to warp. Switch back to <b>Box</b> in the toolbar to move / rotate.'));
        } else {
          flyout.appendChild(ui.hint('Changes apply live. <b>Ctrl+Enter</b> (or Enter outside the text box) commits.'));
        }

        const textarea = document.createElement('textarea');
        textarea.rows = Math.min(6, Math.max(2, String(textConfig.content).split('\n').length));
        textarea.value = textConfig.content;
        textarea.placeholder = 'Type text (Enter = new line)…';
        textarea.spellcheck = false;
        css(textarea, { resize: 'vertical', width: '100%', minHeight: '44px', lineHeight: '1.35' });
        textarea.oninput = () => {
          textConfig.content = textarea.value;
          textarea.rows = Math.min(6, Math.max(2, textarea.value.split('\n').length));
          updateLiveText();
          ui.notifyChanged();
        };
        textarea.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            textarea.blur();
            if (textImageNode || textWarpMeshShape) commitText();
            else spawnText();
          }
        });
        textAreaRef = textarea;
        flyout.appendChild(textarea);

        // Font — each option is shown in its own typeface
        const fontSeg = ui.segmented(FONTS.map(f => ({ value: f.id, label: f.short, title: f.name })), textConfig.fontFamily, (v) => {
          textConfig.fontFamily = v;
          updateLiveText();
        });
        fontSeg.buttons.forEach((b, i) => { b.style.fontFamily = `"${FONTS[i].id}", sans-serif`; b.style.fontSize = '13px'; });
        flyout.appendChild(fontSeg);

        // Bold / italic + alignment
        const bBtn = ui.toggle('B', textConfig.bold, (v) => { textConfig.bold = v; updateLiveText(); }, { title: 'Bold' });
        bBtn.style.fontWeight = '900';
        bBtn.style.minWidth = '36px';
        const iBtn = ui.toggle('I', textConfig.italic, (v) => { textConfig.italic = v; updateLiveText(); }, { title: 'Italic' });
        iBtn.style.fontStyle = 'italic';
        iBtn.style.minWidth = '36px';
        const alignSeg = ui.segmented([
          { value: 'left', label: '⯇ Left', title: 'Align left' },
          { value: 'center', label: 'Center', title: 'Align center' },
          { value: 'right', label: 'Right ⯈', title: 'Align right' }
        ], textConfig.align, (v) => { textConfig.align = v; updateLiveText(); });
        flyout.appendChild(ui.line(bBtn, iBtn, ui.grow(alignSeg)));

        flyout.appendChild(ui.slider('Size', 8, 250, 1, textConfig.fontSize, 'px', (v) => {
          textConfig.fontSize = v;
          updateLiveText();
        }));

        // Colours
        const colSec = ui.section('Colors');
        colSec.appendChild(ui.color('Fill', textConfig.fill, (c) => { textConfig.fill = c; updateLiveText(); }, {
          quick: ['#ffffff', '#000000', '#ff4081', '#ffeb3b'], title: 'Text fill color'
        }));
        const outlineToggle = ui.toggle('Outline', textConfig.hasStroke, (v) => {
          textConfig.hasStroke = v;
          updateLiveText();
          requestRenderPanel();
        }, { title: 'Draw an outline around the letters' });
        outlineToggle.style.minWidth = '78px';
        const outlineColor = ui.color('', textConfig.stroke, (c) => { textConfig.stroke = c; updateLiveText(); }, {
          quick: ['#000000', '#ffffff'], title: 'Outline color'
        });
        colSec.appendChild(ui.line(outlineToggle, ui.grow(outlineColor)));
        outlineColor.style.justifyContent = 'flex-end';
        if (textConfig.hasStroke) {
          colSec.appendChild(ui.slider('Outline', 1, 30, 1, Math.max(1, textConfig.strokeWidth), 'px', (v) => {
            textConfig.strokeWidth = v;
            updateLiveText();
          }, { title: 'Outline thickness' }));
        }
        colSec.appendChild(ui.slider('Opacity', 0, 100, 5, Math.round(textConfig.opacity * 100), '%', (v) => {
          textConfig.opacity = v / 100;
          if (textImageNode) textImageNode.opacity(textConfig.opacity);
          getActionLayer()?.batchDraw();
        }));
        flyout.appendChild(colSec);

        if (textImageNode && textTransformMode === 'BOX') {
          const tfBox = buildTransformControlsBox({
            node: textImageNode,
            includeOpacity: false,
            onOpacityChange: (op) => { textConfig.opacity = op; }
          });
          if (tfBox) flyout.appendChild(tfBox);
        }
      }
    });

    // =======================================================================
    // MODULE 2: SHAPES TOOL (DRAG-TO-DRAW, ROUNDED RECT, CIRCLE, LINE, ARROW)
    // =======================================================================
    const shapeConfig = {
      type: 'rect',
      hasStroke: true,
      stroke: '#00e5ff',
      strokeWidth: 4,
      hasFill: false,
      fill: '#ffffff',
      cornerRadius: 0,
      opacity: 1.0
    };
    bindPersistentConfig('nai_studio_shape_cfg_v1', shapeConfig);

    let activeShapeNode = null;
    let isDrawingShape = false;
    let shapeDrawStart = null;

    function drawShapeToContext(ctx, w, h, cfg) {
      if (cfg.type === 'rect') {
        const r = Math.max(0, Math.min(cfg.cornerRadius || 0, w / 2, h / 2));
        ctx.beginPath();
        if (r > 0) {
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(0, 0, w, h, r);
          } else {
            ctx.moveTo(r, 0);
            ctx.lineTo(w - r, 0); ctx.quadraticCurveTo(w, 0, w, r);
            ctx.lineTo(w, h - r); ctx.quadraticCurveTo(w, h, w - r, h);
            ctx.lineTo(r, h); ctx.quadraticCurveTo(0, h, 0, h - r);
            ctx.lineTo(0, r); ctx.quadraticCurveTo(0, 0, r, 0);
            ctx.closePath();
          }
        } else {
          ctx.rect(0, 0, w, h);
        }
        if (cfg.hasFill && cfg.fill) { ctx.fillStyle = cfg.fill; ctx.fill(); }
        if (cfg.hasStroke && cfg.strokeWidth > 0 && cfg.stroke) {
          ctx.strokeStyle = cfg.stroke; ctx.lineWidth = cfg.strokeWidth; ctx.lineJoin = 'round'; ctx.stroke();
        }
      } else if (cfg.type === 'circle') {
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (cfg.hasFill && cfg.fill) { ctx.fillStyle = cfg.fill; ctx.fill(); }
        if (cfg.hasStroke && cfg.strokeWidth > 0 && cfg.stroke) {
          ctx.strokeStyle = cfg.stroke; ctx.lineWidth = cfg.strokeWidth; ctx.stroke();
        }
      } else if (cfg.type === 'line') {
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.strokeStyle = cfg.stroke || '#00e5ff';
        ctx.lineWidth = Math.max(1, cfg.strokeWidth || 2);
        ctx.lineCap = 'round';
        ctx.stroke();
      } else if (cfg.type === 'arrow') {
        const sw = Math.max(1, cfg.strokeWidth || 2);
        const headLen = Math.min(w * 0.45, Math.max(14, sw * 3.5));
        const headHalfW = headLen * 0.55;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(Math.max(0, w - headLen * 0.7), h / 2);
        ctx.strokeStyle = cfg.stroke || '#00e5ff';
        ctx.lineWidth = sw;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(w, h / 2);
        ctx.lineTo(w - headLen, h / 2 - headHalfW);
        ctx.lineTo(w - headLen, h / 2 + headHalfW);
        ctx.closePath();
        ctx.fillStyle = cfg.stroke || '#00e5ff';
        ctx.fill();
      }
    }

    function createShapeNode(x, y, w, h, rotationDeg = 0) {
      const node = new window.Konva.Shape({
        x, y, width: w, height: h,
        offsetX: w / 2, offsetY: h / 2,
        rotation: rotationDeg,
        opacity: shapeConfig.opacity,
        draggable: true,
        sceneFunc: (context, shape) => {
          const ctx = context._context;
          ctx.save();
          drawShapeToContext(ctx, shape.width(), shape.height(), shapeConfig);
          ctx.restore();
        },
        hitFunc: (context, shape) => {
          context.beginPath();
          context.rect(0, 0, shape.width(), shape.height());
          context.closePath();
          context.fillStrokeShape(shape);
        }
      });
      node.on('dragmove', requestUpdateHudPosition);
      return node;
    }

    function spawnShape() {
      resetShapeTool();
      if (!initLayers()) return;
      const actionLayer = getActionLayer();
      if (!actionLayer) return;

      const center = getViewportCenter();
      const isLinear = (shapeConfig.type === 'line' || shapeConfig.type === 'arrow');
      const w = isLinear ? 200 : 160;
      const h = isLinear ? Math.max(32, shapeConfig.strokeWidth * 4) : 160;

      activeShapeNode = createShapeNode(Math.round(center.x), Math.round(center.y), w, h, 0);
      actionLayer.add(activeShapeNode);
      attachTransformer(activeShapeNode);
      syncIsolation();
      requestRenderPanel();
      requestUpdateHud();
    }

    function handleShapeDrawStart(pos) {
      if (activeShapeNode) return;
      const actionLayer = getActionLayer();
      if (!actionLayer) return;
      isDrawingShape = true;
      shapeDrawStart = pos;

      const isLinear = (shapeConfig.type === 'line' || shapeConfig.type === 'arrow');
      activeShapeNode = createShapeNode(pos.x, pos.y, 2, isLinear ? Math.max(32, shapeConfig.strokeWidth * 4) : 2, 0);
      activeShapeNode.draggable(false);
      actionLayer.add(activeShapeNode);
      syncIsolation();
      actionLayer.batchDraw();
    }

    function handleShapeDrawMove(pos) {
      if (!isDrawingShape || !shapeDrawStart || !activeShapeNode) return;
      let dx = pos.x - shapeDrawStart.x;
      let dy = pos.y - shapeDrawStart.y;
      const isLinear = (shapeConfig.type === 'line' || shapeConfig.type === 'arrow');

      if (isLinear) {
        const dist = Math.hypot(dx, dy);
        let angle = Math.atan2(dy, dx);
        if (isShiftHeld()) {
          const snap = Math.PI / 12;
          angle = Math.round(angle / snap) * snap;
          dx = Math.cos(angle) * dist;
          dy = Math.sin(angle) * dist;
        }
        const h = Math.max(32, shapeConfig.strokeWidth * 4);
        const w = Math.max(4, dist);
        activeShapeNode.size({ width: w, height: h });
        activeShapeNode.offset({ x: w / 2, y: h / 2 });
        activeShapeNode.position({ x: shapeDrawStart.x + dx / 2, y: shapeDrawStart.y + dy / 2 });
        activeShapeNode.rotation((angle * 180) / Math.PI);
      } else {
        if (isShiftHeld()) {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          dx = (dx >= 0 ? 1 : -1) * side;
          dy = (dy >= 0 ? 1 : -1) * side;
        }
        const w = Math.max(4, Math.abs(dx));
        const h = Math.max(4, Math.abs(dy));
        activeShapeNode.size({ width: w, height: h });
        activeShapeNode.offset({ x: w / 2, y: h / 2 });
        activeShapeNode.position({ x: shapeDrawStart.x + dx / 2, y: shapeDrawStart.y + dy / 2 });
        activeShapeNode.rotation(0);
      }
      getActionLayer()?.batchDraw();
    }

    function handleShapeDrawEnd() {
      if (!isDrawingShape) return;
      isDrawingShape = false;

      if (!activeShapeNode || activeShapeNode.width() < 8) {
        resetShapeTool();
        return;
      }

      activeShapeNode.draggable(true);
      attachTransformer(activeShapeNode);
      syncIsolation();
      requestRenderPanel();
      requestUpdateHud();
    }

    function bakeShapeToBase() {
      if (!activeShapeNode) return false;
      return bakeCanvasToBase((ctx) => {
        const m = activeShapeNode.getTransform().getMatrix();
        ctx.save();
        ctx.globalAlpha = activeShapeNode.opacity();
        ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        drawShapeToContext(ctx, activeShapeNode.width(), activeShapeNode.height(), shapeConfig);
        ctx.restore();
      });
    }

    function stampCopyShape() {
      if (activeShapeNode && bakeShapeToBase()) {
        activeShapeNode.x(activeShapeNode.x() + 12);
        activeShapeNode.y(activeShapeNode.y() + 12);
        getActionLayer()?.batchDraw();
        requestUpdateHudPosition();
      }
    }

    function commitShape() {
      bakeShapeToBase();
      resetShapeTool();
    }

    function resetShapeTool() {
      isDrawingShape = false;
      shapeDrawStart = null;
      if (activeShapeNode) { activeShapeNode.destroy(); activeShapeNode = null; }
      attachTransformer(null);
      syncIsolation();
      if (getActiveToolId() === 'SHAPES') requestRenderPanel();
      requestUpdateHud();
    }

    S.registerTool({
      id: 'SHAPES',
      label: '⬛ Shapes',
      order: 30,
      hasUncommittedWork: () => !!activeShapeNode,
      shouldShowCrosshair: () => (!activeShapeNode || isDrawingShape),
      getTransformableNode: () => (!isDrawingShape ? activeShapeNode : null),
      onDeactivate: resetShapeTool,
      onReset: resetShapeTool,
      onCommit: commitShape,
      onShieldDown: handleShapeDrawStart,
      onPointerMove: handleShapeDrawMove,
      onPointerUp: handleShapeDrawEnd,
      getHudAnchor: () => (!isDrawingShape ? activeShapeNode : null),
      renderHud: (hud) => {
        if (!activeShapeNode || isDrawingShape) return false;
        hud.appendChild(createSharedTransformHudRow(activeShapeNode));
        hud.appendChild(makeRow(
          createButton('📌 Stamp Copy', '#00695c', stampCopyShape, 'Bake a copy and keep floating shape'),
          createButton('✓ Commit', '#2e7d32', commitShape, 'Bake onto canvas (Enter)'),
          createButton('✕ Discard', '#c62828', resetShapeTool, 'Discard (Esc)')
        ));
        hud.appendChild(makeHint('Drag to move · edit style in the panel · <b>Enter</b> commit · <b>Esc</b> discard'));
        return true;
      },
      renderPanel: (flyout) => {
        const isLinear = (shapeConfig.type === 'line' || shapeConfig.type === 'arrow');
        flyout.appendChild(ui.hint(activeShapeNode
          ? 'Adjust below — changes apply live. <b>Enter</b> commits, <b>Esc</b> discards.'
          : '<b>Drag on the canvas</b> to draw. Hold <b>Shift</b> for a square / circle / 15° angles.'));

        flyout.appendChild(ui.segmented([
          { value: 'rect', icon: '▭', label: 'Rect', title: 'Rectangle / rounded rectangle' },
          { value: 'circle', icon: '◯', label: 'Ellipse', title: 'Circle / ellipse' },
          { value: 'line', icon: '╱', label: 'Line', title: 'Straight line' },
          { value: 'arrow', icon: '➔', label: 'Arrow', title: 'Arrow' }
        ], shapeConfig.type, (v) => {
          shapeConfig.type = v;
          getActionLayer()?.batchDraw();
          requestRenderPanel();
        }, { tiles: true }));

        const redraw = () => getActionLayer()?.batchDraw();
        const sec = ui.section(isLinear ? 'Line' : 'Style');

        if (isLinear) {
          sec.appendChild(ui.color('Color', shapeConfig.stroke, (c) => { shapeConfig.stroke = c; redraw(); }, {
            quick: ['#000000', '#ffffff', '#ff4081', '#00e5ff']
          }));
          sec.appendChild(ui.slider('Width', 1, 40, 1, shapeConfig.strokeWidth, 'px', (v) => { shapeConfig.strokeWidth = v; redraw(); }));
        } else {
          const outT = ui.toggle('Outline', shapeConfig.hasStroke, (v) => { shapeConfig.hasStroke = v; redraw(); requestRenderPanel(); });
          outT.style.minWidth = '78px';
          const outC = ui.color('', shapeConfig.stroke, (c) => {
            shapeConfig.stroke = c;
            if (!shapeConfig.hasStroke) { shapeConfig.hasStroke = true; outT.setOn(true); }
            redraw();
          }, { quick: ['#000000', '#ffffff', '#00e5ff'], title: 'Outline color' });
          outC.style.justifyContent = 'flex-end';
          sec.appendChild(ui.line(outT, ui.grow(outC)));
          if (shapeConfig.hasStroke) {
            sec.appendChild(ui.slider('Outline', 1, 40, 1, shapeConfig.strokeWidth, 'px', (v) => { shapeConfig.strokeWidth = v; redraw(); }));
          }

          const fillT = ui.toggle('Fill', shapeConfig.hasFill, (v) => { shapeConfig.hasFill = v; redraw(); });
          fillT.style.minWidth = '78px';
          const fillC = ui.color('', shapeConfig.fill, (c) => {
            shapeConfig.fill = c;
            if (!shapeConfig.hasFill) { shapeConfig.hasFill = true; fillT.setOn(true); }
            redraw();
          }, { quick: ['#000000', '#ffffff', '#ff4081'], title: 'Fill color' });
          fillC.style.justifyContent = 'flex-end';
          sec.appendChild(ui.line(fillT, ui.grow(fillC)));

          if (shapeConfig.type === 'rect') {
            sec.appendChild(ui.slider('Corners', 0, 60, 2, shapeConfig.cornerRadius, 'px', (v) => { shapeConfig.cornerRadius = v; redraw(); }, {
              title: 'Corner radius'
            }));
          }
        }
        sec.appendChild(ui.slider('Opacity', 0, 100, 5, Math.round(shapeConfig.opacity * 100), '%', (v) => {
          shapeConfig.opacity = v / 100;
          if (activeShapeNode) activeShapeNode.opacity(shapeConfig.opacity);
          redraw();
        }));
        flyout.appendChild(sec);

        if (activeShapeNode && !isDrawingShape) {
          const tfBox = buildTransformControlsBox({
            node: activeShapeNode,
            includeOpacity: false,
            onOpacityChange: (op) => { shapeConfig.opacity = op; }
          });
          if (tfBox) flyout.appendChild(tfBox);
        } else {
          flyout.appendChild(ui.button('✨ Place shape in view center', spawnShape, { variant: 'primary big' }));
        }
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