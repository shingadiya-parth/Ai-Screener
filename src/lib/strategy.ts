/**
 * CandleSense AI — Multi-Strategy Binary Options Engine
 *
 * Upgraded specifically for Pocket Option & Quotex mobile/portrait screens:
 * - Preserves full aspect ratio (no letterboxing collapse on 9:20 phones)
 * - Detects BOTH light-theme (white bg) & dark-theme red/green candles
 * - 1px column resolution so narrow mobile candles (3–8px wide) are never missed
 * - Rejects thin moving-average lines & wide BUY/SELL UI buttons
 * - Runs 6 complementary price-action strategies + confluence voting
 * - Enforces strict Pocket Option entry window (no late-candle entries!)
 */

export type Timeframe = '5s' | '10s' | '15s' | '30s' | '1m' | '2m' | '5m';
export type TimeframeSelection = 'auto' | Timeframe;
export type SignalDirection = 'CALL' | 'PUT' | 'WAIT';
export type SignalResult = 'PENDING' | 'WIN' | 'LOSS' | 'DRAW';
export type EntryWindowPhase = 'ENTRY_OPEN' | 'CUTOFF' | 'WAITING';

export const BINARY_TIMEFRAMES: Timeframe[] = ['5s', '10s', '15s', '30s', '1m', '2m', '5m'];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '5s': 5,
  '10s': 10,
  '15s': 15,
  '30s': 30,
  '1m': 60,
  '2m': 120,
  '5m': 300,
};

/**
 * Returns the Pocket Option entry-window duration in seconds for a timeframe.
 * For 1m candles, entries must be taken in the first 30s (before the 30s cutoff)
 * so the trade expires cleanly with the current candle instead of rolling into ~1m30s.
 */
export function getEntryWindowSeconds(tf: Timeframe): number {
  const total = TIMEFRAME_SECONDS[tf];
  if (tf === '5s') return 3;
  if (tf === '10s') return 5;
  if (tf === '15s') return 8;
  if (tf === '30s') return 15;
  if (tf === '1m') return 30;
  if (tf === '2m') return 60;
  return 150; // 5m -> first 2m30s
}

export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  timestamp: number;
  x?: number;
  width?: number;
  color?: 'green' | 'red';
}

export interface DetectedBox {
  x: number;
  width: number;
  topY: number;
  bottomY: number;
  bodyTopY: number;
  bodyBottomY: number;
  color: 'green' | 'red';
}

export interface ScanRegion {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StrategyVote {
  id: string;
  name: string;
  direction: 'CALL' | 'PUT';
  weight: number;
  reason: string;
}

export interface StrategyEvaluation {
  direction: SignalDirection;
  confidence: number;
  strategyName: string;
  reason: string;
  votes: StrategyVote[];
  callScore: number;
  putScore: number;
  conflict: boolean;
  marketRegime: 'UPTREND' | 'DOWNTREND' | 'RANGING';
  checks: {
    c2Red: boolean;
    c1Red: boolean;
    c2LowerWick: boolean;
    c1LowerWick: boolean;
    decreasingLows: boolean;
    c2Green: boolean;
    c1Green: boolean;
    c2UpperWick: boolean;
    c1UpperWick: boolean;
    increasingHighs: boolean;
    c2UpperRatio: number;
    c1UpperRatio: number;
    c2LowerRatio: number;
    c1LowerRatio: number;
  };
}

export interface SignalRecord {
  id: string;
  timestamp: number;
  timeframe: Timeframe;
  source: string;
  strategyName: string;
  direction: 'CALL' | 'PUT';
  confidence: number;
  reason: string;
  settleAt: number;
  result: SignalResult;
}

export interface PixelScanOutput {
  candles: Candle[];
  boxes: DetectedBox[];
  theme: 'light' | 'dark';
}

export const WICK_THRESHOLD_RATIO = 0.3;

export function hasUpperWick(c: Candle, ratio = WICK_THRESHOLD_RATIO): boolean {
  const range = c.high - c.low;
  if (range <= 0) return false;
  return c.high - Math.max(c.open, c.close) > ratio * range;
}

export function hasLowerWick(c: Candle, ratio = WICK_THRESHOLD_RATIO): boolean {
  const range = c.high - c.low;
  if (range <= 0) return false;
  return Math.min(c.open, c.close) - c.low > ratio * range;
}

function bodySize(c: Candle): number {
  return Math.abs(c.close - c.open);
}

function candleRange(c: Candle): number {
  return Math.max(1e-6, c.high - c.low);
}

function isGreen(c: Candle): boolean {
  return c.close > c.open;
}

function isRed(c: Candle): boolean {
  return c.close < c.open;
}

function detectMarketRegime(candles: Candle[]): 'UPTREND' | 'DOWNTREND' | 'RANGING' {
  if (candles.length < 5) return 'RANGING';
  const window = candles.slice(-8);
  const firstMid = (window[0].open + window[0].close) / 2;
  const lastMid = (window[window.length - 1].open + window[window.length - 1].close) / 2;

  let avgRange = 0;
  for (const c of window) avgRange += candleRange(c);
  avgRange /= window.length;

  const netMove = lastMid - firstMid;
  if (netMove > avgRange * 1.15) return 'UPTREND';
  if (netMove < -avgRange * 1.15) return 'DOWNTREND';
  return 'RANGING';
}

/**
 * Multi-Strategy Binary AI Confluence Engine
 *
 * Evaluates ALL price-action strategies simultaneously on closed candles and
 * selects the highest-conviction signal (or WAIT when strategies conflict).
 */
export function evaluateMultiStrategy(closedCandles: Candle[]): StrategyEvaluation {
  const emptyChecks = {
    c2Red: false,
    c1Red: false,
    c2LowerWick: false,
    c1LowerWick: false,
    decreasingLows: false,
    c2Green: false,
    c1Green: false,
    c2UpperWick: false,
    c1UpperWick: false,
    increasingHighs: false,
    c2UpperRatio: 0,
    c1UpperRatio: 0,
    c2LowerRatio: 0,
    c1LowerRatio: 0,
  };

  if (closedCandles.length < 2) {
    return {
      direction: 'WAIT',
      confidence: 0,
      strategyName: 'Scanning',
      reason: 'Need at least 2 closed candles',
      votes: [],
      callScore: 0,
      putScore: 0,
      conflict: false,
      marketRegime: 'RANGING',
      checks: emptyChecks,
    };
  }

  const c1 = closedCandles[closedCandles.length - 1];
  const c2 = closedCandles[closedCandles.length - 2];
  const c3 = closedCandles.length >= 3 ? closedCandles[closedCandles.length - 3] : null;
  const regime = detectMarketRegime(closedCandles);

  const c2Range = candleRange(c2);
  const c1Range = candleRange(c1);
  const c2Red = isRed(c2);
  const c1Red = isRed(c1);
  const c2Green = isGreen(c2);
  const c1Green = isGreen(c1);

  const c2LowerRatio = (Math.min(c2.open, c2.close) - c2.low) / c2Range;
  const c1LowerRatio = (Math.min(c1.open, c1.close) - c1.low) / c1Range;
  const c2UpperRatio = (c2.high - Math.max(c2.open, c2.close)) / c2Range;
  const c1UpperRatio = (c1.high - Math.max(c1.open, c1.close)) / c1Range;

  const c2LowerWick = (c2.close - c2.low) / c2Range > WICK_THRESHOLD_RATIO;
  const c1LowerWick = (c1.close - c1.low) / c1Range > WICK_THRESHOLD_RATIO;
  const c2UpperWick = (c2.high - c2.close) / c2Range > WICK_THRESHOLD_RATIO;
  const c1UpperWick = (c1.high - c1.close) / c1Range > WICK_THRESHOLD_RATIO;
  const decreasingLows = c2.low > c1.low;
  const increasingHighs = c2.high < c1.high;

  const checks = {
    c2Red,
    c1Red,
    c2LowerWick,
    c1LowerWick,
    decreasingLows,
    c2Green,
    c1Green,
    c2UpperWick,
    c1UpperWick,
    increasingHighs,
    c2UpperRatio,
    c1UpperRatio,
    c2LowerRatio,
    c1LowerRatio,
  };

  const votes: StrategyVote[] = [];

  // Strategy 1: 2-Candle Wick Reversal (Core user rule)
  if (c2Red && c1Red && c2LowerWick && c1LowerWick && decreasingLows) {
    votes.push({
      id: 'wick-reversal',
      name: '2-Candle Wick Reversal',
      direction: 'CALL',
      weight: 34,
      reason: '2 red candles with lower-wick rejection & lower low',
    });
  } else if (c2Green && c1Green && c2UpperWick && c1UpperWick && increasingHighs) {
    votes.push({
      id: 'wick-reversal',
      name: '2-Candle Wick Reversal',
      direction: 'PUT',
      weight: 34,
      reason: '2 green candles with upper-wick rejection & higher high',
    });
  }

  // Strategy 2: Pin Bar / Hammer & Shooting Star Rejection
  const c1BodyRatio = bodySize(c1) / c1Range;
  if (c1LowerRatio >= 0.55 && c1UpperRatio <= 0.2 && c1BodyRatio <= 0.38) {
    votes.push({
      id: 'pin-bar',
      name: 'Hammer Pin Bar',
      direction: 'CALL',
      weight: 28 + (regime === 'DOWNTREND' ? 6 : 0),
      reason: `Strong lower rejection wick (${Math.round(c1LowerRatio * 100)}%)`,
    });
  } else if (c1UpperRatio >= 0.55 && c1LowerRatio <= 0.2 && c1BodyRatio <= 0.38) {
    votes.push({
      id: 'pin-bar',
      name: 'Shooting Star',
      direction: 'PUT',
      weight: 28 + (regime === 'UPTREND' ? 6 : 0),
      reason: `Strong upper rejection wick (${Math.round(c1UpperRatio * 100)}%)`,
    });
  }

  // Strategy 3: Bullish / Bearish Engulfing
  const c1Body = bodySize(c1);
  const c2Body = bodySize(c2);
  if (c2Red && c1Green && c1.close >= c2.open && c1.open <= c2.close && c1Body > c2Body * 1.15) {
    votes.push({
      id: 'engulfing',
      name: 'Bullish Engulfing',
      direction: 'CALL',
      weight: 30,
      reason: 'Green body fully engulfed prior red candle',
    });
  } else if (c2Green && c1Red && c1.close <= c2.open && c1.open >= c2.close && c1Body > c2Body * 1.15) {
    votes.push({
      id: 'engulfing',
      name: 'Bearish Engulfing',
      direction: 'PUT',
      weight: 30,
      reason: 'Red body fully engulfed prior green candle',
    });
  }

  // Strategy 4: Doji Breakout Reversal
  const c2BodyRatio = c2Body / c2Range;
  if (c2BodyRatio <= 0.16) {
    if (c1Green && c1BodyRatio >= 0.45 && c1.close > c2.high) {
      votes.push({
        id: 'doji-reversal',
        name: 'Doji Breakout',
        direction: 'CALL',
        weight: 22,
        reason: 'Decisive green breakout after doji indecision',
      });
    } else if (c1Red && c1BodyRatio >= 0.45 && c1.close < c2.low) {
      votes.push({
        id: 'doji-reversal',
        name: 'Doji Breakout',
        direction: 'PUT',
        weight: 22,
        reason: 'Decisive red breakdown after doji indecision',
      });
    }
  }

  // Strategy 5: 3-Candle Momentum Continuation (trend-aligned)
  if (c3) {
    const c3Green = isGreen(c3);
    const c3Red = isRed(c3);
    if (
      c3Green &&
      c2Green &&
      c1Green &&
      c1.close > c2.close &&
      c2.close > c3.close &&
      c1UpperRatio < 0.35 &&
      regime === 'UPTREND'
    ) {
      votes.push({
        id: 'momentum',
        name: '3-Bar Momentum',
        direction: 'CALL',
        weight: 22,
        reason: '3 rising green bars with strong trend body',
      });
    } else if (
      c3Red &&
      c2Red &&
      c1Red &&
      c1.close < c2.close &&
      c2.close < c3.close &&
      c1LowerRatio < 0.35 &&
      regime === 'DOWNTREND'
    ) {
      votes.push({
        id: 'momentum',
        name: '3-Bar Momentum',
        direction: 'PUT',
        weight: 22,
        reason: '3 falling red bars with strong trend body',
      });
    }
  }

  // Strategy 6: Support / Resistance Swing Bounce
  if (closedCandles.length >= 7) {
    const lookback = closedCandles.slice(-10, -1);
    let swingHigh = -Infinity;
    let swingLow = Infinity;
    for (const c of lookback) {
      if (c.high > swingHigh) swingHigh = c.high;
      if (c.low < swingLow) swingLow = c.low;
    }
    const span = Math.max(1e-6, swingHigh - swingLow);
    const nearSupport = (c1.low - swingLow) / span <= 0.14;
    const nearResistance = (swingHigh - c1.high) / span <= 0.14;

    if (nearSupport && c1LowerRatio >= 0.36 && c1.close >= swingLow) {
      votes.push({
        id: 'sr-bounce',
        name: 'Support Bounce',
        direction: 'CALL',
        weight: 25,
        reason: 'Rejection wick at recent swing support zone',
      });
    } else if (nearResistance && c1UpperRatio >= 0.36 && c1.close <= swingHigh) {
      votes.push({
        id: 'sr-bounce',
        name: 'Resistance Reject',
        direction: 'PUT',
        weight: 25,
        reason: 'Rejection wick at recent swing resistance zone',
      });
    }
  }

  // Confluence & conflict resolution
  let callScore = 0;
  let putScore = 0;
  for (const v of votes) {
    if (v.direction === 'CALL') callScore += v.weight;
    else putScore += v.weight;
  }

  if (votes.length === 0) {
    return {
      direction: 'WAIT',
      confidence: 0,
      strategyName: 'Scanning',
      reason: 'No clean pattern setup on last close',
      votes,
      callScore,
      putScore,
      conflict: false,
      marketRegime: regime,
      checks,
    };
  }

  // If opposing strategies are close in strength, stay flat (avoid whipsaws)
  const diff = Math.abs(callScore - putScore);
  if (callScore > 0 && putScore > 0 && diff < 18) {
    return {
      direction: 'WAIT',
      confidence: Math.min(46, Math.round(diff + 24)),
      strategyName: 'Mixed Signals',
      reason: 'Opposing logics detected — staying safe',
      votes,
      callScore,
      putScore,
      conflict: true,
      marketRegime: regime,
      checks,
    };
  }

  const winningDir: 'CALL' | 'PUT' = callScore > putScore ? 'CALL' : 'PUT';
  const netScore = winningDir === 'CALL' ? callScore - putScore * 0.5 : putScore - callScore * 0.5;
  const winningVotes = votes
    .filter((v) => v.direction === winningDir)
    .sort((a, b) => b.weight - a.weight);

  const primary = winningVotes[0];
  const confidence = Math.round(Math.min(93, Math.max(52, 42 + netScore * 0.72)));

  const strategyName =
    winningVotes.length >= 2
      ? `${primary.name} +${winningVotes.length - 1}`
      : primary.name;

  return {
    direction: winningDir,
    confidence,
    strategyName,
    reason: primary.reason,
    votes,
    callScore,
    putScore,
    conflict: false,
    marketRegime: regime,
    checks,
  };
}

/**
 * Samples a quick background grid to detect whether Pocket Option / Quotex is
 * running in Light Theme (white chart) or Dark Theme.
 */
function detectChartTheme(data: Uint8ClampedArray, w: number, h: number): 'light' | 'dark' {
  let sumLuma = 0;
  let count = 0;
  const stepX = Math.max(8, Math.floor(w / 14));
  const stepY = Math.max(8, Math.floor(h / 14));
  for (let y = stepY; y < h - stepY; y += stepY) {
    for (let x = stepX; x < w - stepX; x += stepX) {
      const idx = (y * w + x) * 4;
      const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      sumLuma += luma;
      count += 1;
    }
  }
  const avg = count > 0 ? sumLuma / count : 0;
  return avg > 145 ? 'light' : 'dark';
}

/**
 * Theme-aware RGB pixel classifier tuned specifically for Pocket Option
 * (light coral-red / lime-green candles) and Quotex (dark emerald / crimson).
 */
function classifyCandlePixel(
  r: number,
  g: number,
  b: number,
  a: number,
  theme: 'light' | 'dark'
): 'green' | 'red' | null {
  if (a < 150) return null;

  if (theme === 'light') {
    // Pocket Option light-theme red/coral candle (#f2543e family)
    if (r > 165 && r - g > 48 && r - b > 48 && g < 165) {
      return 'red';
    }
    // Pocket Option light-theme green candle (#38b753 / #43c54b family)
    // Exclude very bright desaturated white/gray pixels
    if (g > 110 && g - r > 32 && g - b > 26 && r < 185) {
      return 'green';
    }
    return null;
  }

  // Dark theme (Quotex / Pocket Option dark)
  if (g > 92 && g - r > 28 && g - b > 16) {
    return 'green';
  }
  if (r > 108 && r - g > 30 && r - b > 22) {
    return 'red';
  }
  return null;
}

/**
 * High-resolution 1px column candle scanner built for portrait mobile screenshots
 * AND landscape desktop charts. Filters out thin diagonal MA lines and wide UI buttons.
 */
export function scanCanvasForCandles(
  canvas: HTMLCanvasElement,
  region: ScanRegion
): PixelScanOutput {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 60 || canvas.height < 60) {
    return { candles: [], boxes: [], theme: 'dark' };
  }

  const startX = Math.max(0, Math.floor(canvas.width * region.left));
  const startY = Math.max(0, Math.floor(canvas.height * region.top));
  const scanWidth = Math.max(
    20,
    Math.min(canvas.width - startX, Math.floor(canvas.width * region.width))
  );
  const scanHeight = Math.max(
    20,
    Math.min(canvas.height - startY, Math.floor(canvas.height * region.height))
  );

  let img: ImageData;
  try {
    img = ctx.getImageData(startX, startY, scanWidth, scanHeight);
  } catch {
    return { candles: [], boxes: [], theme: 'dark' };
  }

  const data = img.data;
  const theme = detectChartTheme(data, scanWidth, scanHeight);

  // Measure vertical colored pixel density at every 1px x-column so narrow mobile candles are preserved!
  const colColor: ('green' | 'red' | null)[] = new Array(scanWidth).fill(null);
  const colSpan: number[] = new Array(scanWidth).fill(0);

  for (let x = 0; x < scanWidth; x += 1) {
    let greenRun = 0;
    let redRun = 0;
    let maxGreenRun = 0;
    let maxRedRun = 0;
    let totalGreen = 0;
    let totalRed = 0;

    for (let y = 0; y < scanHeight; y += 1) {
      const idx = (y * scanWidth + x) * 4;
      const k = classifyCandlePixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3], theme);
      if (k === 'green') {
        greenRun += 1;
        totalGreen += 1;
        if (greenRun > maxGreenRun) maxGreenRun = greenRun;
        redRun = 0;
      } else if (k === 'red') {
        redRun += 1;
        totalRed += 1;
        if (redRun > maxRedRun) maxRedRun = redRun;
        greenRun = 0;
      } else {
        greenRun = 0;
        redRun = 0;
      }
    }

    // Ignore thin 1–3px horizontal/diagonal moving average lines crossing empty space
    const validGreen = maxGreenRun >= 6 && totalGreen >= 8;
    const validRed = maxRedRun >= 6 && totalRed >= 8;

    if (validGreen && (!validRed || maxGreenRun >= maxRedRun)) {
      colColor[x] = 'green';
      colSpan[x] = maxGreenRun;
    } else if (validRed) {
      colColor[x] = 'red';
      colSpan[x] = maxRedRun;
    }
  }

  // Group adjacent same-color columns into individual candles (allow 0px gap only so adjacent bars don't merge)
  const groups: { color: 'green' | 'red'; firstX: number; lastX: number; maxRun: number }[] = [];
  for (let x = 0; x < scanWidth; x += 1) {
    const color = colColor[x];
    if (!color) continue;
    const prev = groups[groups.length - 1];
    if (prev && prev.color === color && x - prev.lastX <= 1) {
      prev.lastX = x;
      if (colSpan[x] > prev.maxRun) prev.maxRun = colSpan[x];
    } else {
      groups.push({ color, firstX: x, lastX: x, maxRun: colSpan[x] });
    }
  }

  const boxes: DetectedBox[] = [];
  const candles: Candle[] = [];
  const now = Date.now();

  for (const group of groups) {
    const widthPx = group.lastX - group.firstX + 1;
    // Reject 1px vertical artifacts and wide UI buttons/badges
    if (widthPx < 2 || widthPx > Math.max(28, scanWidth * 0.11)) continue;

    // Scan exact 1px row widths across this candle column + 1px padding for thin wicks
    const x0 = Math.max(0, group.firstX - 1);
    const x1 = Math.min(scanWidth - 1, group.lastX + 1);
    const rowWidths = new Int16Array(scanHeight);
    let wickTopY = scanHeight;
    let wickBottomY = -1;

    for (let y = 0; y < scanHeight; y += 1) {
      let c = 0;
      for (let x = x0; x <= x1; x += 1) {
        const idx = (y * scanWidth + x) * 4;
        if (
          classifyCandlePixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3], theme) ===
          group.color
        ) {
          c += 1;
        }
      }
      if (c > 0) {
        rowWidths[y] = c;
        if (y < wickTopY) wickTopY = y;
        if (y > wickBottomY) wickBottomY = y;
      }
    }

    if (wickBottomY <= wickTopY) continue;
    const fullH = wickBottomY - wickTopY;
    // Filter tiny noise dots, moving-average slivers, and wide flat button bars
    if (fullH < 10 || fullH > scanHeight * 0.92) continue;
    if (widthPx > fullH * 1.15) continue;

    // Find thick solid body bounds (exclude thin 1–2px wick rows and stray horizontal MA intersections)
    const bodyThreshold = Math.max(2, Math.floor(widthPx * 0.65));
    let bodyTopY = scanHeight;
    let bodyBottomY = -1;
    for (let y = wickTopY; y <= wickBottomY; y += 1) {
      if (rowWidths[y] >= bodyThreshold) {
        if (y < bodyTopY) bodyTopY = y;
        if (y > bodyBottomY) bodyBottomY = y;
      }
    }

    if (bodyBottomY <= bodyTopY) {
      bodyTopY = wickTopY + fullH * 0.3;
      bodyBottomY = wickBottomY - fullH * 0.3;
    }

    // Refine true connected wick extremes from body outward so a distant MA line never stretches a candle wick
    const centerLeft = Math.max(0, Math.floor((group.firstX + group.lastX) / 2) - 1);
    const centerRight = Math.min(scanWidth - 1, Math.floor((group.firstX + group.lastX) / 2) + 1);

    let realTopY = bodyTopY;
    let gap = 0;
    for (let y = bodyTopY - 1; y >= Math.max(0, wickTopY - 24); y -= 1) {
      let hit = false;
      for (let x = centerLeft; x <= centerRight; x += 1) {
        const idx = (y * scanWidth + x) * 4;
        if (
          classifyCandlePixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3], theme) ===
          group.color
        ) {
          hit = true;
          break;
        }
      }
      if (hit) {
        realTopY = y;
        gap = 0;
      } else {
        gap += 1;
        if (gap > 2) break;
      }
    }

    let realBottomY = bodyBottomY;
    gap = 0;
    for (let y = bodyBottomY + 1; y <= Math.min(scanHeight - 1, wickBottomY + 24); y += 1) {
      let hit = false;
      for (let x = centerLeft; x <= centerRight; x += 1) {
        const idx = (y * scanWidth + x) * 4;
        if (
          classifyCandlePixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3], theme) ===
          group.color
        ) {
          hit = true;
          break;
        }
      }
      if (hit) {
        realBottomY = y;
        gap = 0;
      } else {
        gap += 1;
        if (gap > 2) break;
      }
    }

    const high = scanHeight - realTopY;
    const low = scanHeight - realBottomY;
    const bodyHigh = scanHeight - bodyTopY;
    const bodyLow = scanHeight - bodyBottomY;
    const isGreenCandle = group.color === 'green';

    boxes.push({
      x: startX + group.firstX,
      width: widthPx,
      topY: startY + realTopY,
      bottomY: startY + realBottomY,
      bodyTopY: startY + bodyTopY,
      bodyBottomY: startY + bodyBottomY,
      color: group.color,
    });

    candles.push({
      open: isGreenCandle ? bodyLow : bodyHigh,
      close: isGreenCandle ? bodyHigh : bodyLow,
      high,
      low,
      x: startX + group.firstX,
      width: widthPx,
      timestamp: now,
      color: group.color,
    });
  }

  return { candles, boxes, theme };
}

export function snapDurationToBinaryTimeframe(durationMs: number): Timeframe {
  const sec = durationMs / 1000;
  if (sec < 7.5) return '5s';
  if (sec < 12.5) return '10s';
  if (sec < 22.5) return '15s';
  if (sec < 45) return '30s';
  if (sec < 90) return '1m';
  if (sec < 210) return '2m';
  return '5m';
}

/**
 * Tracks live candle births on Pocket Option / Quotex charts to synchronize
 * both the detected timeframe AND the exact entry-window start timestamp.
 */
export class CandleTimeframeTracker {
  private lastRightX: number | null = null;
  private lastCount = 0;
  private lastBirthAt: number | null = null;
  private intervals: number[] = [];
  public detectedTimeframe: Timeframe | null = null;

  reset(): void {
    this.lastRightX = null;
    this.lastCount = 0;
    this.lastBirthAt = null;
    this.intervals = [];
    this.detectedTimeframe = null;
  }

  observe(
    candles: Candle[],
    nowMs: number
  ): { newCandleClosed: boolean; detected: Timeframe | null } {
    if (candles.length < 4) {
      return { newCandleClosed: false, detected: this.detectedTimeframe };
    }

    const rightmost = candles[candles.length - 1];
    const prevCandle = candles[candles.length - 2];
    const rightX = rightmost.x ?? 0;
    const spacing = Math.max(4, Math.abs(rightX - (prevCandle.x ?? rightX - 10)));

    if (this.lastRightX === null || this.lastBirthAt === null) {
      this.lastRightX = rightX;
      this.lastCount = candles.length;
      this.lastBirthAt = nowMs;
      return { newCandleClosed: false, detected: this.detectedTimeframe };
    }

    const elapsed = nowMs - this.lastBirthAt;
    if (elapsed < 3400) {
      this.lastRightX = rightX;
      this.lastCount = candles.length;
      return { newCandleClosed: false, detected: this.detectedTimeframe };
    }

    const shiftedForward = rightX - this.lastRightX >= spacing * 0.55;
    const countIncreased =
      candles.length > this.lastCount && Math.abs(rightX - this.lastRightX) <= spacing * 2;

    if (shiftedForward || countIncreased) {
      if (elapsed <= 340000) {
        this.intervals.push(elapsed);
        if (this.intervals.length > 5) this.intervals.shift();
        const sorted = [...this.intervals].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        this.detectedTimeframe = snapDurationToBinaryTimeframe(median);
      }

      this.lastBirthAt = nowMs;
      this.lastRightX = rightX;
      this.lastCount = candles.length;
      return { newCandleClosed: true, detected: this.detectedTimeframe };
    }

    this.lastRightX = rightX;
    this.lastCount = candles.length;
    return { newCandleClosed: false, detected: this.detectedTimeframe };
  }

  getLastBirthTime(): number {
    return this.lastBirthAt ?? Date.now();
  }
}
