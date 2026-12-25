/**
 * CandleSense AI — Content Script (Manifest V3, Firefox & Android compatible)
 *
 * Visually scans the chart canvas using pixel-reading logic (no WebSocket
 * injection, no remote APIs, no auto-trading, DEMO monitoring only).
 * Applies the exact 2-candle wick reversal strategy on candle close and
 * renders a draggable dark glassmorphism HUD overlay.
 */

(() => {
  'use strict';

  // Prevent duplicate injection on SPA navigation or repeated reloads
  if (window.__CANDLESENSE_AI_INITIALIZED__) {
    return;
  }
  window.__CANDLESENSE_AI_INITIALIZED__ = true;

  const api = typeof browser !== 'undefined' ? browser : chrome;

  const STORAGE_KEYS = {
    settings: 'cs_ai_settings',
    signals: 'cs_ai_signals',
    liveState: 'cs_ai_live_state',
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    scanning: true,
    timeframe: '1m',
    demoMode: true,
    overlayPos: null,
  };

  const TIMEFRAME_MS = {
    '5s': 5000,
    '1m': 60000,
  };

  const RING_RADIUS = 24;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const MAX_STORED_SIGNALS = 100;
  const WICK_THRESHOLD_RATIO = 0.3;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const CHART_SELECTORS = [
    '.chart-container canvas',
    '[class*="chart-area"] canvas',
    '[class*="chart-container"] canvas',
    '[class*="trading-chart"] canvas',
    '#chart canvas',
    '[data-testid*="chart"] canvas',
    'main canvas',
    'canvas',
  ];

  // Runtime state
  let settings = { ...DEFAULT_SETTINGS };
  let signalHistory = [];
  let chartCanvas = null;
  let chartDetected = false;
  let lastCanvasError = null;
  let lastEvaluatedBarKey = null;
  let lastSignalDirection = 'WAIT'; // 'CALL' | 'PUT' | 'WAIT'
  let lastSignalReason = 'Waiting for candle close';
  let lastConfidence = 0;
  let lastPatternCandles = null;
  let scanIntervalId = null;
  let countdownIntervalId = null;
  let overlayEl = null;
  let ui = {};

  /* ========================================================================
     1. Storage Helpers
     ======================================================================== */

  async function storageGet(keys) {
    try {
      return await api.storage.local.get(keys);
    } catch (err) {
      console.error('[CandleSense AI] storage.local.get error:', err);
      return {};
    }
  }

  async function storageSet(data) {
    try {
      await api.storage.local.set(data);
    } catch (err) {
      console.error('[CandleSense AI] storage.local.set error:', err);
    }
  }

  function getLiveStateSnapshot() {
    const status = !settings.enabled
      ? 'PAUSED'
      : settings.scanning
      ? 'SCANNING'
      : 'PAUSED';

    const lastSignal =
      lastSignalDirection === 'CALL'
        ? 'UP / CALL'
        : lastSignalDirection === 'PUT'
        ? 'DOWN / PUT'
        : 'WAIT / NEUTRAL';

    return {
      status,
      lastSignal,
      confidence: lastConfidence,
      chartDetected,
      canvasError: lastCanvasError,
      updatedAt: Date.now(),
    };
  }

  async function persistLiveState() {
    await storageSet({ [STORAGE_KEYS.liveState]: getLiveStateSnapshot() });
  }

  /* ========================================================================
     2. Chart Detection & Visual Pixel Reading
     ======================================================================== */

  /**
   * Locates the primary chart <canvas> using DOM selectors with area ranking
   * and fallback to the largest visible canvas on the page.
   */
  function locateChartCanvas() {
    const seen = new Set();
    let bestCanvas = null;
    let bestScore = 0;

    for (const selector of CHART_SELECTORS) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch (_err) {
        continue;
      }

      for (const node of nodes) {
        if (!(node instanceof HTMLCanvasElement) || seen.has(node)) continue;
        seen.add(node);

        const rect = node.getBoundingClientRect();
        if (rect.width < 180 || rect.height < 120) continue;
        if (rect.bottom < 0 || rect.right < 0) continue;

        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          continue;
        }

        const areaScore = rect.width * rect.height;
        const aspectBonus = rect.width >= rect.height ? 1.25 : 0.9;
        const score = areaScore * aspectBonus;

        if (score > bestScore) {
          bestScore = score;
          bestCanvas = node;
        }
      }

      if (bestCanvas) break;
    }

    chartCanvas = bestCanvas;
    chartDetected = Boolean(bestCanvas);
    return bestCanvas;
  }

  /**
   * Classifies an RGB pixel as a bullish green candle, bearish red candle,
   * or background pixel. Tuned for dark Quotex-style chart themes.
   */
  function classifyCandleColor(r, g, b, a) {
    if (a < 140) return null;

    // Bullish green candle check
    if (g > 110 && g - r > 35 && g - b > 20) {
      return 'green';
    }
    // Bearish red candle check
    if (r > 120 && r - g > 38 && r - b > 30) {
      return 'red';
    }
    return null;
  }

  /**
   * Reads pixel columns from the chart canvas and extracts OHLC-like candle
   * objects. Coordinates are inverted so higher prices have higher values.
   */
  function extractCandlesFromCanvas(canvas) {
    if (!canvas) {
      return [];
    }

    const width = canvas.width;
    const height = canvas.height;
    if (width < 40 || height < 40) {
      return [];
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      lastCanvasError = 'Canvas 2D context unavailable';
      return [];
    }

    // Focus on the active right-hand portion of the chart (exclude axes/margins)
    const startX = Math.floor(width * 0.08);
    const scanWidth = Math.floor(width * 0.84);
    const startY = Math.floor(height * 0.06);
    const scanHeight = Math.floor(height * 0.86);

    let imageData;
    try {
      imageData = ctx.getImageData(startX, startY, scanWidth, scanHeight);
      lastCanvasError = null;
    } catch (_err) {
      lastCanvasError = 'Canvas read blocked by browser security policy';
      return [];
    }

    const data = imageData.data;
    const columns = [];

    // Sample every 2px horizontally for speed on mobile devices
    for (let x = 0; x < scanWidth; x += 2) {
      let greenCount = 0;
      let redCount = 0;
      let minGreenY = scanHeight;
      let maxGreenY = -1;
      let minRedY = scanHeight;
      let maxRedY = -1;

      for (let y = 0; y < scanHeight; y += 2) {
        const idx = (y * scanWidth + x) * 4;
        const kind = classifyCandleColor(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]);
        if (kind === 'green') {
          greenCount += 1;
          if (y < minGreenY) minGreenY = y;
          if (y > maxGreenY) maxGreenY = y;
        } else if (kind === 'red') {
          redCount += 1;
          if (y < minRedY) minRedY = y;
          if (y > maxRedY) maxRedY = y;
        }
      }

      const dominantColor =
        greenCount >= redCount && greenCount >= 3
          ? 'green'
          : redCount > greenCount && redCount >= 3
          ? 'red'
          : null;

      if (dominantColor) {
        columns.push({
          x,
          color: dominantColor,
          pixelCount: dominantColor === 'green' ? greenCount : redCount,
          minY: dominantColor === 'green' ? minGreenY : minRedY,
          maxY: dominantColor === 'green' ? maxGreenY : maxRedY,
        });
      }
    }

    // Group contiguous same-color columns into individual candles
    const groups = [];
    for (const col of columns) {
      const prev = groups[groups.length - 1];
      if (prev && prev.color === col.color && col.x - prev.lastX <= 4) {
        prev.cols.push(col);
        prev.lastX = col.x;
      } else {
        groups.push({
          color: col.color,
          cols: [col],
          firstX: col.x,
          lastX: col.x,
        });
      }
    }

    // Convert each candle cluster into an OHLC-like object
    const candles = [];
    for (const group of groups) {
      if (group.cols.length < 2) continue;

      let wickTopY = scanHeight;
      let wickBottomY = -1;

      // Scan every 1px column across the cluster so thin 1-2px wicks are never skipped
      const clusterStartX = Math.max(0, group.firstX - 1);
      const clusterEndX = Math.min(scanWidth - 1, group.lastX + 1);
      const rowWidths = new Int16Array(scanHeight);

      for (let y = 0; y < scanHeight; y += 1) {
        let countInRow = 0;
        for (let x = clusterStartX; x <= clusterEndX; x += 1) {
          const idx = (y * scanWidth + x) * 4;
          if (
            classifyCandleColor(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]) ===
            group.color
          ) {
            countInRow += 1;
          }
        }
        if (countInRow > 0) {
          rowWidths[y] = countInRow;
          if (y < wickTopY) wickTopY = y;
          if (y > wickBottomY) wickBottomY = y;
        }
      }

      if (wickBottomY <= wickTopY) continue;

      // Measure max horizontal row width to distinguish solid body from thin wick
      let maxRowWidth = 0;
      for (let y = wickTopY; y <= wickBottomY; y += 1) {
        if (rowWidths[y] > maxRowWidth) maxRowWidth = rowWidths[y];
      }

      const bodyWidthThreshold = Math.max(3, Math.floor(maxRowWidth * 0.6));
      let bodyTopY = scanHeight;
      let bodyBottomY = -1;
      for (let y = wickTopY; y <= wickBottomY; y += 1) {
        if (rowWidths[y] >= bodyWidthThreshold) {
          if (y < bodyTopY) bodyTopY = y;
          if (y > bodyBottomY) bodyBottomY = y;
        }
      }

      // Fallback body estimate if candle is a uniform-width doji/thin bar
      if (bodyBottomY <= bodyTopY) {
        const midY = (wickTopY + wickBottomY) / 2;
        const half = Math.max(1.5, (wickBottomY - wickTopY) * 0.25);
        bodyTopY = midY - half;
        bodyBottomY = midY + half;
      }

      // Invert Y axis so high price > low price
      const high = scanHeight - wickTopY;
      const low = scanHeight - wickBottomY;
      const bodyHigh = scanHeight - bodyTopY;
      const bodyLow = scanHeight - bodyBottomY;

      if (high - low < 4) continue;

      const isGreen = group.color === 'green';
      candles.push({
        open: isGreen ? bodyLow : bodyHigh,
        close: isGreen ? bodyHigh : bodyLow,
        high,
        low,
        color: group.color,
        x: startX + clusterStartX,
        width: Math.max(2, clusterEndX - clusterStartX + 1),
      });
    }

    return candles;
  }

  /* ========================================================================
     3. Strategy Engine: Exact 2-Candle Wick Reversal
     ======================================================================== */

  function hasUpperWick(candle) {
    const range = candle.high - candle.low;
    if (range <= 0) return false;
    return candle.high - candle.close > WICK_THRESHOLD_RATIO * range;
  }

  function hasLowerWick(candle) {
    const range = candle.high - candle.low;
    if (range <= 0) return false;
    return candle.close - candle.low > WICK_THRESHOLD_RATIO * range;
  }

  /**
   * Applies the exact 2-candle wick reversal rule to the last two CLOSED candles.
   *
   * BULLISH / CALL / UP:
   *  - c2 RED (close < open) AND lower wick
   *  - c1 RED (close < open) AND lower wick
   *  - c2.low > c1.low (decreasing lows)
   *
   * BEARISH / PUT / DOWN:
   *  - c2 GREEN (close > open) AND upper wick
   *  - c1 GREEN (close > open) AND upper wick
   *  - c2.high < c1.high (increasing highs)
   */
  function evaluateTwoCandleWickReversal(c2, c1) {
    const c2Range = Math.max(1e-6, c2.high - c2.low);
    const c1Range = Math.max(1e-6, c1.high - c1.low);

    const c2Red = c2.close < c2.open;
    const c1Red = c1.close < c1.open;
    const c2LowerWick = hasLowerWick(c2);
    const c1LowerWick = hasLowerWick(c1);
    const decreasingLows = c2.low > c1.low;

    if (c2Red && c1Red && c2LowerWick && c1LowerWick && decreasingLows) {
      const wickRatio2 = (c2.close - c2.low) / c2Range;
      const wickRatio1 = (c1.close - c1.low) / c1Range;
      const avgWick = (wickRatio2 + wickRatio1) / 2;
      const lowStep = Math.min(1, (c2.low - c1.low) / Math.max(c2Range, c1Range));
      const confidence = Math.round(Math.min(94, Math.max(48, 52 + avgWick * 42 + lowStep * 18)));
      return {
        direction: 'CALL',
        confidence,
        reason: '2 red candles, lower wicks, lower low',
      };
    }

    const c2Green = c2.close > c2.open;
    const c1Green = c1.close > c1.open;
    const c2UpperWick = hasUpperWick(c2);
    const c1UpperWick = hasUpperWick(c1);
    const increasingHighs = c2.high < c1.high;

    if (c2Green && c1Green && c2UpperWick && c1UpperWick && increasingHighs) {
      const wickRatio2 = (c2.high - c2.close) / c2Range;
      const wickRatio1 = (c1.high - c1.close) / c1Range;
      const avgWick = (wickRatio2 + wickRatio1) / 2;
      const highStep = Math.min(1, (c1.high - c2.high) / Math.max(c2Range, c1Range));
      const confidence = Math.round(Math.min(94, Math.max(48, 52 + avgWick * 42 + highStep * 18)));
      return {
        direction: 'PUT',
        confidence,
        reason: '2 green candles, upper wicks, higher high',
      };
    }

    return {
      direction: 'WAIT',
      confidence: 0,
      reason: 'No confirmed 2-candle wick reversal',
    };
  }

  /* ========================================================================
     4. Non-Repainting Candle-Close Loop & Accuracy Settlement
     ======================================================================== */

  async function settlePendingSignals(latestClosedCandle, nowMs) {
    let changed = false;
    for (const sig of signalHistory) {
      if (sig.result !== 'PENDING') continue;
      if (nowMs < sig.settleAt) continue;

      if (!latestClosedCandle) {
        continue;
      }

      if (latestClosedCandle.close === latestClosedCandle.open) {
        sig.result = 'DRAW';
      } else if (sig.direction === 'CALL') {
        sig.result = latestClosedCandle.close > latestClosedCandle.open ? 'WIN' : 'LOSS';
      } else if (sig.direction === 'PUT') {
        sig.result = latestClosedCandle.close < latestClosedCandle.open ? 'WIN' : 'LOSS';
      }
      sig.settledAt = nowMs;
      changed = true;
    }

    if (changed) {
      await storageSet({ [STORAGE_KEYS.signals]: signalHistory });
      updateOverlayUI(false);
    }
  }

  async function runScanTick() {
    if (!settings.enabled || !settings.scanning) {
      return;
    }

    if (!chartCanvas || !document.contains(chartCanvas)) {
      locateChartCanvas();
    }

    if (!chartCanvas) {
      updateOverlayUI(false);
      return;
    }

    const tfMs = TIMEFRAME_MS[settings.timeframe] || TIMEFRAME_MS['1m'];
    const now = Date.now();
    const barIndex = Math.floor(now / tfMs);
    const barKey = `${settings.timeframe}:${barIndex}`;

    // Wait for candle-close confirmation before locking any new signal
    if (barKey === lastEvaluatedBarKey) {
      updateOverlayUI(false);
      return;
    }

    const candles = extractCandlesFromCanvas(chartCanvas);
    if (candles.length < 3) {
      updateOverlayUI(false);
      return;
    }

    // Use the last two CLOSED candles (exclude the currently forming rightmost candle)
    const closedRight = candles[candles.length - 2];
    const closedPrev = candles[candles.length - 3];

    // Settle any pending signal that expired on this newly closed candle
    await settlePendingSignals(closedRight, now);

    // Mark this bar index as evaluated so signals never repaint during the bar
    lastEvaluatedBarKey = barKey;
    lastPatternCandles = [closedPrev, closedRight];

    const result = evaluateTwoCandleWickReversal(closedPrev, closedRight);
    lastSignalDirection = result.direction;
    lastConfidence = result.confidence;
    lastSignalReason = result.reason;

    if (result.direction === 'CALL' || result.direction === 'PUT') {
      const entry = {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        timeframe: settings.timeframe,
        direction: result.direction,
        confidence: result.confidence,
        reason: result.reason,
        settleAt: (barIndex + 1) * tfMs,
        result: 'PENDING',
      };
      signalHistory = [entry, ...signalHistory].slice(0, MAX_STORED_SIGNALS);
      await storageSet({ [STORAGE_KEYS.signals]: signalHistory });
      await persistLiveState();
      updateOverlayUI(true);
    } else {
      await persistLiveState();
      updateOverlayUI(false);
    }
  }

  /* ========================================================================
     5. Floating Overlay HUD Construction (Safe DOM & Inline SVG Only)
     ======================================================================== */

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function buildOverlay() {
    if (overlayEl && document.contains(overlayEl)) {
      return;
    }

    const root = document.createElement('aside');
    root.id = 'cs-ai-overlay';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'CandleSense AI Trading Monitor');

    // Header (Drag Handle)
    const header = document.createElement('div');
    header.className = 'cs-ai-header';
    header.setAttribute('aria-label', 'Drag handle for CandleSense AI overlay');

    const brand = document.createElement('div');
    brand.className = 'cs-ai-brand';

    const logoSvg = createSvgEl('svg', {
      class: 'cs-ai-logo',
      viewBox: '0 0 36 36',
      fill: 'none',
      'aria-hidden': 'true',
    });
    logoSvg.appendChild(
      createSvgEl('rect', { width: 36, height: 36, rx: 9, fill: '#0f172a', stroke: '#334155', 'stroke-width': 1.5 })
    );
    logoSvg.appendChild(
      createSvgEl('line', { x1: 12, y1: 7, x2: 12, y2: 29, stroke: '#ef4444', 'stroke-width': 2.2, 'stroke-linecap': 'round' })
    );
    logoSvg.appendChild(
      createSvgEl('rect', { x: 8.5, y: 11, width: 7, height: 10, rx: 1.8, fill: '#ef4444' })
    );
    logoSvg.appendChild(
      createSvgEl('line', { x1: 24, y1: 9, x2: 24, y2: 29, stroke: '#10b981', 'stroke-width': 2.2, 'stroke-linecap': 'round' })
    );
    logoSvg.appendChild(
      createSvgEl('rect', { x: 20.5, y: 13, width: 7, height: 11, rx: 1.8, fill: '#10b981' })
    );

    const titleGroup = document.createElement('div');
    titleGroup.className = 'cs-ai-title-group';
    const title = document.createElement('h2');
    title.className = 'cs-ai-title';
    title.textContent = 'CandleSense AI';
    const sub = document.createElement('div');
    sub.className = 'cs-ai-subtitle';
    sub.textContent = '2-Candle Wick Reversal';
    titleGroup.appendChild(title);
    titleGroup.appendChild(sub);

    brand.appendChild(logoSvg);
    brand.appendChild(titleGroup);

    const headerActions = document.createElement('div');
    headerActions.className = 'cs-ai-header-actions';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'cs-ai-icon-btn';
    collapseBtn.textContent = '−';
    collapseBtn.setAttribute('aria-label', 'Collapse or expand overlay');
    collapseBtn.setAttribute('aria-expanded', 'true');

    headerActions.appendChild(collapseBtn);
    header.appendChild(brand);
    header.appendChild(headerActions);

    // Status Pills Row
    const statusRow = document.createElement('div');
    statusRow.className = 'cs-ai-status-row';

    const pillGroup = document.createElement('div');
    pillGroup.className = 'cs-ai-pill-group';

    const scanPill = document.createElement('span');
    scanPill.className = 'cs-ai-pill cs-ai-pill-scanning';
    scanPill.textContent = 'SCANNING';

    const demoPill = document.createElement('span');
    demoPill.className = 'cs-ai-pill cs-ai-pill-demo';
    demoPill.textContent = 'DEMO';

    pillGroup.appendChild(scanPill);
    pillGroup.appendChild(demoPill);

    const tfLabel = document.createElement('span');
    tfLabel.className = 'cs-ai-tf-label';
    tfLabel.textContent = 'TF: 1m';

    statusRow.appendChild(pillGroup);
    statusRow.appendChild(tfLabel);

    // Fallback banner if chart is not detected
    const fallbackBanner = document.createElement('div');
    fallbackBanner.className = 'cs-ai-fallback cs-ai-hidden';
    fallbackBanner.setAttribute('role', 'status');

    const fallbackMsg = document.createElement('span');
    fallbackMsg.textContent = 'Chart not detected yet.';

    const rescanBtn = document.createElement('button');
    rescanBtn.type = 'button';
    rescanBtn.className = 'cs-ai-rescan-btn';
    rescanBtn.textContent = 'Rescan';

    fallbackBanner.appendChild(fallbackMsg);
    fallbackBanner.appendChild(rescanBtn);

    // Collapsible Body
    const body = document.createElement('div');
    body.className = 'cs-ai-body';

    // Signal Badge + Confidence Ring
    const signalCard = document.createElement('div');
    signalCard.className = 'cs-ai-signal-card cs-ai-badge-wait';
    signalCard.setAttribute('aria-live', 'polite');

    const signalText = document.createElement('div');
    signalText.className = 'cs-ai-signal-text';

    const signalLabel = document.createElement('div');
    signalLabel.className = 'cs-ai-signal-label';
    signalLabel.textContent = 'Next Candle Signal';

    const signalValue = document.createElement('div');
    signalValue.className = 'cs-ai-signal-value';
    signalValue.textContent = 'WAIT / NEUTRAL';

    const signalReason = document.createElement('div');
    signalReason.className = 'cs-ai-signal-reason';
    signalReason.textContent = 'Waiting for candle close';

    signalText.appendChild(signalLabel);
    signalText.appendChild(signalValue);
    signalText.appendChild(signalReason);

    const ringWrap = document.createElement('div');
    ringWrap.className = 'cs-ai-ring-wrap';
    ringWrap.setAttribute('aria-label', 'Signal confidence percentage');

    const ringSvg = createSvgEl('svg', { class: 'cs-ai-ring-svg', viewBox: '0 0 60 60', 'aria-hidden': 'true' });
    ringSvg.appendChild(createSvgEl('circle', { class: 'cs-ai-ring-track', cx: 30, cy: 30, r: RING_RADIUS }));
    const ringProgress = createSvgEl('circle', {
      class: 'cs-ai-ring-progress',
      cx: 30,
      cy: 30,
      r: RING_RADIUS,
      stroke: '#94a3b8',
      'stroke-dasharray': RING_CIRCUMFERENCE.toFixed(2),
      'stroke-dashoffset': RING_CIRCUMFERENCE.toFixed(2),
    });
    ringSvg.appendChild(ringProgress);

    const ringText = document.createElement('div');
    ringText.className = 'cs-ai-ring-text';
    const ringPct = document.createElement('span');
    ringPct.className = 'cs-ai-ring-pct';
    ringPct.textContent = '0%';
    const ringSub = document.createElement('span');
    ringSub.className = 'cs-ai-ring-sub';
    ringSub.textContent = 'CONF';
    ringText.appendChild(ringPct);
    ringText.appendChild(ringSub);

    ringWrap.appendChild(ringSvg);
    ringWrap.appendChild(ringText);

    signalCard.appendChild(signalText);
    signalCard.appendChild(ringWrap);

    // Mini Candle Pattern + Accuracy Grid
    const grid = document.createElement('div');
    grid.className = 'cs-ai-grid';

    const patternPanel = document.createElement('div');
    patternPanel.className = 'cs-ai-panel cs-ai-pattern-box';
    const patternTitle = document.createElement('div');
    patternTitle.className = 'cs-ai-panel-title';
    patternTitle.textContent = 'Pattern';
    const patternSvg = createSvgEl('svg', {
      class: 'cs-ai-pattern-svg',
      viewBox: '0 0 70 52',
      'aria-label': 'Two candle pattern preview',
    });
    const patternCaption = document.createElement('div');
    patternCaption.className = 'cs-ai-pattern-caption';
    patternCaption.textContent = 'Scanning';
    patternPanel.appendChild(patternTitle);
    patternPanel.appendChild(patternSvg);
    patternPanel.appendChild(patternCaption);

    const accPanel = document.createElement('div');
    accPanel.className = 'cs-ai-panel';
    const accTitle = document.createElement('div');
    accTitle.className = 'cs-ai-panel-title';
    accTitle.textContent = 'Rolling Accuracy';
    const accTop = document.createElement('div');
    accTop.className = 'cs-ai-acc-top';
    const accValue = document.createElement('span');
    accValue.className = 'cs-ai-acc-value';
    accValue.textContent = '--%';
    const accRecord = document.createElement('span');
    accRecord.className = 'cs-ai-acc-record';
    accRecord.textContent = '0W / 0L';
    accTop.appendChild(accValue);
    accTop.appendChild(accRecord);

    const chipsRow = document.createElement('div');
    chipsRow.className = 'cs-ai-chips';
    chipsRow.setAttribute('aria-label', 'Last 5 signal results');

    const sparkSvg = createSvgEl('svg', {
      class: 'cs-ai-sparkline',
      viewBox: '0 0 140 22',
      'aria-label': 'Recent accuracy sparkline',
    });

    accPanel.appendChild(accTitle);
    accPanel.appendChild(accTop);
    accPanel.appendChild(chipsRow);
    accPanel.appendChild(sparkSvg);

    grid.appendChild(patternPanel);
    grid.appendChild(accPanel);

    // Countdown Bar
    const countdown = document.createElement('div');
    countdown.className = 'cs-ai-countdown';
    const countdownMeta = document.createElement('div');
    countdownMeta.className = 'cs-ai-countdown-meta';
    const countdownLabel = document.createElement('span');
    countdownLabel.textContent = 'Next candle close';
    const countdownTime = document.createElement('span');
    countdownTime.className = 'cs-ai-countdown-time';
    countdownTime.textContent = '00:00';
    countdownMeta.appendChild(countdownLabel);
    countdownMeta.appendChild(countdownTime);

    const countdownTrack = document.createElement('div');
    countdownTrack.className = 'cs-ai-countdown-track';
    const countdownFill = document.createElement('div');
    countdownFill.className = 'cs-ai-countdown-fill';
    countdownTrack.appendChild(countdownFill);

    countdown.appendChild(countdownMeta);
    countdown.appendChild(countdownTrack);

    // Quick Controls
    const quickActions = document.createElement('div');
    quickActions.className = 'cs-ai-quick-actions';
    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'cs-ai-action-btn cs-ai-action-btn-active';
    pauseBtn.textContent = 'Pause';
    const tfBtn = document.createElement('button');
    tfBtn.type = 'button';
    tfBtn.className = 'cs-ai-action-btn';
    tfBtn.textContent = 'Switch 5s';

    quickActions.appendChild(pauseBtn);
    quickActions.appendChild(tfBtn);

    // Disclaimer Footer
    const footer = document.createElement('div');
    footer.className = 'cs-ai-footer';
    footer.textContent = 'Educational tool only. No profit guaranteed. Always test on a demo account.';

    body.appendChild(signalCard);
    body.appendChild(grid);
    body.appendChild(countdown);
    body.appendChild(quickActions);
    body.appendChild(footer);

    root.appendChild(header);
    root.appendChild(statusRow);
    root.appendChild(fallbackBanner);
    root.appendChild(body);

    document.body.appendChild(root);
    overlayEl = root;

    ui = {
      header,
      collapseBtn,
      scanPill,
      tfLabel,
      fallbackBanner,
      fallbackMsg,
      rescanBtn,
      body,
      signalCard,
      signalValue,
      signalReason,
      ringProgress,
      ringPct,
      patternSvg,
      patternCaption,
      accValue,
      accRecord,
      chipsRow,
      sparkSvg,
      countdownTime,
      countdownFill,
      pauseBtn,
      tfBtn,
    };

    // Restore persisted overlay position
    if (settings.overlayPos && typeof settings.overlayPos.left === 'number') {
      applyClampedPosition(settings.overlayPos.left, settings.overlayPos.top);
    }

    bindOverlayEvents();
    makeDraggable(root, header);
  }

  function applyClampedPosition(left, top) {
    if (!overlayEl) return;
    const width = overlayEl.offsetWidth || 290;
    const height = overlayEl.offsetHeight || 220;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const maxTop = Math.max(8, window.innerHeight - Math.min(height, 120) - 8);
    const clampedLeft = Math.min(Math.max(8, left), maxLeft);
    const clampedTop = Math.min(Math.max(8, top), maxTop);
    overlayEl.style.left = `${clampedLeft}px`;
    overlayEl.style.top = `${clampedTop}px`;
    overlayEl.style.right = 'auto';
  }

  /**
   * Enables smooth mouse and touch dragging for desktop and mobile Firefox.
   */
  function makeDraggable(target, handle) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    function startDrag(clientX, clientY) {
      const rect = target.getBoundingClientRect();
      dragging = true;
      startX = clientX;
      startY = clientY;
      originLeft = rect.left;
      originTop = rect.top;
      target.classList.add('cs-ai-dragging');
    }

    function moveDrag(clientX, clientY) {
      if (!dragging) return;
      const dx = clientX - startX;
      const dy = clientY - startY;
      applyClampedPosition(originLeft + dx, originTop + dy);
    }

    async function endDrag() {
      if (!dragging) return;
      dragging = false;
      target.classList.remove('cs-ai-dragging');
      const rect = target.getBoundingClientRect();
      settings.overlayPos = { left: Math.round(rect.left), top: Math.round(rect.top) };
      await storageSet({ [STORAGE_KEYS.settings]: settings });
    }

    // Mouse support
    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      startDrag(e.clientX, e.clientY);
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      moveDrag(e.clientX, e.clientY);
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      endDrag();
    });

    // Mobile Touch support (Huawei & Android Firefox)
    handle.addEventListener(
      'touchstart',
      (e) => {
        if (e.target.closest('button')) return;
        if (e.touches.length !== 1) return;
        startDrag(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: true }
    );

    window.addEventListener(
      'touchmove',
      (e) => {
        if (!dragging || e.touches.length !== 1) return;
        e.preventDefault();
        moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      },
      { passive: false }
    );

    window.addEventListener('touchend', () => {
      if (!dragging) return;
      endDrag();
    });

    window.addEventListener('resize', () => {
      if (!overlayEl || !settings.overlayPos) return;
      applyClampedPosition(settings.overlayPos.left, settings.overlayPos.top);
    });
  }

  function bindOverlayEvents() {
    let collapsed = false;

    ui.collapseBtn.addEventListener('click', () => {
      collapsed = !collapsed;
      ui.body.classList.toggle('cs-ai-collapsed', collapsed);
      ui.collapseBtn.textContent = collapsed ? '+' : '−';
      ui.collapseBtn.setAttribute('aria-expanded', String(!collapsed));
    });

    ui.rescanBtn.addEventListener('click', () => {
      locateChartCanvas();
      runScanTick();
      updateOverlayUI(false);
    });

    ui.pauseBtn.addEventListener('click', async () => {
      settings.scanning = !settings.scanning;
      await storageSet({ [STORAGE_KEYS.settings]: settings });
      await persistLiveState();
      updateOverlayUI(false);
    });

    ui.tfBtn.addEventListener('click', async () => {
      settings.timeframe = settings.timeframe === '1m' ? '5s' : '1m';
      lastEvaluatedBarKey = null;
      await storageSet({ [STORAGE_KEYS.settings]: settings });
      await persistLiveState();
      updateOverlayUI(false);
    });
  }

  /* ========================================================================
     6. SVG Visualizations (Confidence Ring, 2-Candle Pattern, Sparkline)
     ======================================================================== */

  function renderPatternSvg(direction) {
    const svg = ui.patternSvg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    if (direction === 'CALL') {
      // Bullish reversal: 2 RED candles with lower wicks and decreasing lows
      svg.appendChild(createSvgEl('line', { x1: 22, y1: 6, x2: 22, y2: 39, stroke: '#ef4444', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 16, y: 9, width: 12, height: 14, rx: 2, fill: '#ef4444' }));
      svg.appendChild(createSvgEl('line', { x1: 48, y1: 14, x2: 48, y2: 48, stroke: '#ef4444', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 42, y: 17, width: 12, height: 13, rx: 2, fill: '#ef4444' }));
      svg.appendChild(createSvgEl('path', { d: 'M58 26 L63 19 L68 26', stroke: '#10b981', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }));
      ui.patternCaption.textContent = 'Red-Red Bullish';
    } else if (direction === 'PUT') {
      // Bearish reversal: 2 GREEN candles with upper wicks and increasing highs
      svg.appendChild(createSvgEl('line', { x1: 22, y1: 13, x2: 22, y2: 46, stroke: '#10b981', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 16, y: 29, width: 12, height: 13, rx: 2, fill: '#10b981' }));
      svg.appendChild(createSvgEl('line', { x1: 48, y1: 4, x2: 48, y2: 38, stroke: '#10b981', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 42, y: 20, width: 12, height: 13, rx: 2, fill: '#10b981' }));
      svg.appendChild(createSvgEl('path', { d: 'M58 26 L63 33 L68 26', stroke: '#ef4444', 'stroke-width': 2, fill: 'none', 'stroke-linecap': 'round' }));
      ui.patternCaption.textContent = 'Green-Green Bearish';
    } else {
      // Neutral muted waiting candles
      svg.appendChild(createSvgEl('line', { x1: 22, y1: 10, x2: 22, y2: 42, stroke: '#64748b', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 16, y: 18, width: 12, height: 14, rx: 2, fill: '#475569' }));
      svg.appendChild(createSvgEl('line', { x1: 48, y1: 12, x2: 48, y2: 44, stroke: '#64748b', 'stroke-width': 2 }));
      svg.appendChild(createSvgEl('rect', { x: 42, y: 20, width: 12, height: 14, rx: 2, fill: '#475569' }));
      ui.patternCaption.textContent = 'Waiting';
    }
  }

  function renderAccuracySparkline(settledSignals) {
    const svg = ui.sparkSvg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    // Subtle 50% baseline
    svg.appendChild(
      createSvgEl('line', {
        x1: 0,
        y1: 11,
        x2: 140,
        y2: 11,
        stroke: 'rgba(148,163,184,0.22)',
        'stroke-width': 1,
        'stroke-dasharray': '3 3',
      })
    );

    const chronological = settledSignals.slice(0, 12).reverse();
    if (chronological.length === 0) return;

    let wins = 0;
    const points = chronological.map((sig, idx) => {
      if (sig.result === 'WIN') wins += 1;
      const pct = wins / (idx + 1);
      const x = chronological.length === 1 ? 70 : (idx / (chronological.length - 1)) * 136 + 2;
      const y = 19 - pct * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    svg.appendChild(
      createSvgEl('polyline', {
        fill: 'none',
        stroke: '#38bdf8',
        'stroke-width': 1.8,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
        points: points.join(' '),
      })
    );
  }

  function updateOverlayUI(pulse) {
    if (!overlayEl) return;

    overlayEl.classList.toggle('cs-ai-hidden', !settings.enabled);
    overlayEl.classList.toggle('cs-ai-signal-call', lastSignalDirection === 'CALL');
    overlayEl.classList.toggle('cs-ai-signal-put', lastSignalDirection === 'PUT');

    if (pulse) {
      overlayEl.classList.remove('cs-ai-pulse');
      // Force reflow so animation restarts cleanly on each new signal
      void overlayEl.offsetWidth;
      overlayEl.classList.add('cs-ai-pulse');
    }

    // Status pill
    if (settings.scanning && settings.enabled) {
      ui.scanPill.textContent = 'SCANNING';
      ui.scanPill.className = 'cs-ai-pill cs-ai-pill-scanning';
      ui.pauseBtn.textContent = 'Pause';
      ui.pauseBtn.className = 'cs-ai-action-btn cs-ai-action-btn-active';
    } else {
      ui.scanPill.textContent = 'PAUSED';
      ui.scanPill.className = 'cs-ai-pill cs-ai-pill-paused';
      ui.pauseBtn.textContent = 'Resume';
      ui.pauseBtn.className = 'cs-ai-action-btn';
    }

    ui.tfLabel.textContent = `TF: ${settings.timeframe}`;
    ui.tfBtn.textContent = settings.timeframe === '1m' ? 'Switch 5s' : 'Switch 1m';

    // Fallback banner
    if (!chartDetected) {
      ui.fallbackMsg.textContent = 'Chart not detected. Tap Rescan.';
      ui.fallbackBanner.classList.remove('cs-ai-hidden');
    } else if (lastCanvasError) {
      ui.fallbackMsg.textContent = lastCanvasError;
      ui.fallbackBanner.classList.remove('cs-ai-hidden');
    } else {
      ui.fallbackBanner.classList.add('cs-ai-hidden');
    }

    // Signal badge
    if (lastSignalDirection === 'CALL') {
      ui.signalCard.className = 'cs-ai-signal-card cs-ai-badge-call';
      ui.signalValue.textContent = 'UP / CALL';
    } else if (lastSignalDirection === 'PUT') {
      ui.signalCard.className = 'cs-ai-signal-card cs-ai-badge-put';
      ui.signalValue.textContent = 'DOWN / PUT';
    } else {
      ui.signalCard.className = 'cs-ai-signal-card cs-ai-badge-wait';
      ui.signalValue.textContent = 'WAIT / NEUTRAL';
    }
    ui.signalReason.textContent = lastSignalReason;

    // Confidence ring
    const clampedConf = Math.max(0, Math.min(100, Math.round(lastConfidence)));
    const offset = RING_CIRCUMFERENCE * (1 - clampedConf / 100);
    ui.ringProgress.setAttribute('stroke-dashoffset', offset.toFixed(2));
    const ringColor = clampedConf > 65 ? '#10b981' : clampedConf >= 50 ? '#f59e0b' : '#ef4444';
    ui.ringProgress.setAttribute('stroke', clampedConf === 0 ? '#64748b' : ringColor);
    ui.ringPct.textContent = `${clampedConf}%`;

    // Mini 2-candle SVG
    renderPatternSvg(lastSignalDirection);

    // Accuracy metrics
    const settled = signalHistory.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
    const wins = settled.filter((s) => s.result === 'WIN').length;
    const losses = settled.length - wins;
    const rate = settled.length > 0 ? Math.round((wins / settled.length) * 100) : null;
    ui.accValue.textContent = rate === null ? '--%' : `${rate}%`;
    ui.accRecord.textContent = `${wins}W / ${losses}L`;

    // Last 5 result chips
    while (ui.chipsRow.firstChild) ui.chipsRow.removeChild(ui.chipsRow.firstChild);
    const lastFive = settled.slice(0, 5);
    for (let i = 0; i < 5; i += 1) {
      const chip = document.createElement('span');
      const sig = lastFive[i];
      if (!sig) {
        chip.className = 'cs-ai-chip cs-ai-chip-empty';
        chip.textContent = '–';
      } else if (sig.result === 'WIN') {
        chip.className = 'cs-ai-chip cs-ai-chip-win';
        chip.textContent = 'W';
      } else {
        chip.className = 'cs-ai-chip cs-ai-chip-loss';
        chip.textContent = 'L';
      }
      ui.chipsRow.appendChild(chip);
    }

    renderAccuracySparkline(settled);
  }

  function updateCountdown() {
    if (!overlayEl || !settings.enabled) return;
    const tfMs = TIMEFRAME_MS[settings.timeframe] || TIMEFRAME_MS['1m'];
    const now = Date.now();
    const elapsed = now % tfMs;
    const remainingMs = tfMs - elapsed;
    const remainingSec = Math.ceil(remainingMs / 1000);
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    ui.countdownTime.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    ui.countdownFill.style.transform = `scaleX(${(remainingMs / tfMs).toFixed(4)})`;
  }

  /* ========================================================================
     7. Message Listener & Lifecycle Bootstrap
     ======================================================================== */

  function registerMessageListener() {
    if (!api.runtime || !api.runtime.onMessage) return;

    api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false;

      if (msg.type === 'GET_STATE') {
        sendResponse({
          settings,
          signals: signalHistory,
          liveState: getLiveStateSnapshot(),
        });
        return true;
      }

      if (msg.type === 'UPDATE_SETTINGS' && msg.settings) {
        const tfChanged = msg.settings.timeframe && msg.settings.timeframe !== settings.timeframe;
        settings = {
          ...settings,
          ...msg.settings,
          demoMode: true,
        };
        if (tfChanged) lastEvaluatedBarKey = null;
        storageSet({ [STORAGE_KEYS.settings]: settings });
        persistLiveState();
        updateOverlayUI(false);
        sendResponse({ ok: true, liveState: getLiveStateSnapshot() });
        return true;
      }

      if (msg.type === 'RESET_STATS') {
        signalHistory = [];
        lastSignalDirection = 'WAIT';
        lastConfidence = 0;
        lastSignalReason = 'Stats cleared';
        storageSet({ [STORAGE_KEYS.signals]: [] });
        persistLiveState();
        updateOverlayUI(false);
        sendResponse({ ok: true });
        return true;
      }

      if (msg.type === 'RESCAN_CHART') {
        locateChartCanvas();
        runScanTick();
        updateOverlayUI(false);
        sendResponse({ ok: true, chartDetected });
        return true;
      }

      return false;
    });
  }

  async function init() {
    const stored = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.signals]);
    if (stored[STORAGE_KEYS.settings]) {
      settings = { ...DEFAULT_SETTINGS, ...stored[STORAGE_KEYS.settings], demoMode: true };
    }
    if (Array.isArray(stored[STORAGE_KEYS.signals])) {
      signalHistory = stored[STORAGE_KEYS.signals];
    }

    locateChartCanvas();
    buildOverlay();
    updateOverlayUI(false);
    updateCountdown();
    registerMessageListener();
    await persistLiveState();

    // Scan loop (lightweight check every 500ms; only evaluates on candle close)
    scanIntervalId = window.setInterval(runScanTick, 500);
    // Smooth countdown updater
    countdownIntervalId = window.setInterval(updateCountdown, 200);

    // Clean up intervals if page unloads
    window.addEventListener('beforeunload', () => {
      if (scanIntervalId) window.clearInterval(scanIntervalId);
      if (countdownIntervalId) window.clearInterval(countdownIntervalId);
    });
  }

  init();
})();
