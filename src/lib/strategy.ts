export type Timeframe = '5s' | '10s' | '15s' | '30s' | '1m' | '2m' | '5m';
export type TimeframeSelection = 'auto' | Timeframe;
export type SignalDirection = 'CALL' | 'PUT' | 'WAIT';
export type SignalResult = 'PENDING' | 'WIN' | 'LOSS' | 'DRAW';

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

export interface StrategyEvaluation {
  direction: SignalDirection;
  confidence: number;
  reason: string;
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
  direction: 'CALL' | 'PUT';
  confidence: number;
  reason: string;
  settleAt: number;
  result: SignalResult;
}

export interface PixelScanOutput {
  candles: Candle[];
  boxes: DetectedBox[];
}

export const WICK_THRESHOLD_RATIO = 0.3;

export function hasUpperWick(c: Candle): boolean {
  const range = c.high - c.low;
  if (range <= 0) return false;
  return c.high - c.close > WICK_THRESHOLD_RATIO * range;
}

export function hasLowerWick(c: Candle): boolean {
  const range = c.high - c.low;
  if (range <= 0) return false;
  return c.close - c.low > WICK_THRESHOLD_RATIO * range;
}

/**
 * Exact 2-candle wick reversal rule for binary options expiry candles.
 */
export function evaluateTwoCandleWickReversal(c2: Candle, c1: Candle): StrategyEvaluation {
  const c2Range = Math.max(1e-6, c2.high - c2.low);
  const c1Range = Math.max(1e-6, c1.high - c1.low);

  const c2Red = c2.close < c2.open;
  const c1Red = c1.close < c1.open;
  const c2LowerWick = hasLowerWick(c2);
  const c1LowerWick = hasLowerWick(c1);
  const decreasingLows = c2.low > c1.low;

  const c2Green = c2.close > c2.open;
  const c1Green = c1.close > c1.open;
  const c2UpperWick = hasUpperWick(c2);
  const c1UpperWick = hasUpperWick(c1);
  const increasingHighs = c2.high < c1.high;

  const c2UpperRatio = (c2.high - c2.close) / c2Range;
  const c1UpperRatio = (c1.high - c1.close) / c1Range;
  const c2LowerRatio = (c2.close - c2.low) / c2Range;
  const c1LowerRatio = (c1.close - c1.low) / c1Range;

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

  if (c2Red && c1Red && c2LowerWick && c1LowerWick && decreasingLows) {
    const avgWick = (c2LowerRatio + c1LowerRatio) / 2;
    const lowStep = Math.min(1, (c2.low - c1.low) / Math.max(c2Range, c1Range));
    const confidence = Math.round(Math.min(94, Math.max(48, 52 + avgWick * 42 + lowStep * 18)));
    return {
      direction: 'CALL',
      confidence,
      reason: '2 red candles · lower wicks · lower low',
      checks,
    };
  }

  if (c2Green && c1Green && c2UpperWick && c1UpperWick && increasingHighs) {
    const avgWick = (c2UpperRatio + c1UpperRatio) / 2;
    const highStep = Math.min(1, (c1.high - c2.high) / Math.max(c2Range, c1Range));
    const confidence = Math.round(Math.min(94, Math.max(48, 52 + avgWick * 42 + highStep * 18)));
    return {
      direction: 'PUT',
      confidence,
      reason: '2 green candles · upper wicks · higher high',
      checks,
    };
  }

  return {
    direction: 'WAIT',
    confidence: 0,
    reason: 'Monitoring closed candles…',
    checks,
  };
}

/**
 * Classifies RGB pixels into bullish green or bearish red candle pixels.
 * Tuned for binary options platforms (Quotex, Pocket Option, Binomo, Olymp)
 * across both crisp screen share and phone camera captures.
 */
function classifyPixel(r: number, g: number, b: number, a: number): 'green' | 'red' | null {
  if (a < 130) return null;
  if (g > 90 && g - r > 26 && g - b > 14) return 'green';
  if (r > 105 && r - g > 28 && r - b > 20) return 'red';
  return null;
}

/**
 * Reads pixels inside the active scan region and extracts OHLC-like candles.
 */
export function scanCanvasForCandles(
  canvas: HTMLCanvasElement,
  region: ScanRegion
): PixelScanOutput {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 40 || canvas.height < 40) {
    return { candles: [], boxes: [] };
  }

  const startX = Math.max(0, Math.floor(canvas.width * region.left));
  const startY = Math.max(0, Math.floor(canvas.height * region.top));
  const scanWidth = Math.max(
    10,
    Math.min(canvas.width - startX, Math.floor(canvas.width * region.width))
  );
  const scanHeight = Math.max(
    10,
    Math.min(canvas.height - startY, Math.floor(canvas.height * region.height))
  );

  let img: ImageData;
  try {
    img = ctx.getImageData(startX, startY, scanWidth, scanHeight);
  } catch {
    return { candles: [], boxes: [] };
  }

  const data = img.data;
  const columns: { x: number; color: 'green' | 'red' }[] = [];

  for (let x = 0; x < scanWidth; x += 2) {
    let greenCount = 0;
    let redCount = 0;
    for (let y = 0; y < scanHeight; y += 2) {
      const idx = (y * scanWidth + x) * 4;
      const k = classifyPixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]);
      if (k === 'green') greenCount += 1;
      else if (k === 'red') redCount += 1;
    }
    if (greenCount >= redCount && greenCount >= 3) columns.push({ x, color: 'green' });
    else if (redCount > greenCount && redCount >= 3) columns.push({ x, color: 'red' });
  }

  const groups: { color: 'green' | 'red'; firstX: number; lastX: number; count: number }[] = [];
  for (const col of columns) {
    const prev = groups[groups.length - 1];
    if (prev && prev.color === col.color && col.x - prev.lastX <= 4) {
      prev.lastX = col.x;
      prev.count += 1;
    } else {
      groups.push({ color: col.color, firstX: col.x, lastX: col.x, count: 1 });
    }
  }

  const boxes: DetectedBox[] = [];
  const candles: Candle[] = [];
  const now = Date.now();

  for (const group of groups) {
    if (group.count < 2) continue;
    const x0 = Math.max(0, group.firstX - 1);
    const x1 = Math.min(scanWidth - 1, group.lastX + 1);
    const widthPx = x1 - x0 + 1;
    if (widthPx > scanWidth * 0.14) continue; // Ignore large UI buttons/banners

    const rowWidths = new Int16Array(scanHeight);
    let wickTopY = scanHeight;
    let wickBottomY = -1;

    for (let y = 0; y < scanHeight; y += 1) {
      let c = 0;
      for (let x = x0; x <= x1; x += 1) {
        const idx = (y * scanWidth + x) * 4;
        if (classifyPixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]) === group.color) {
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
    if (fullH < 6 || fullH > scanHeight * 0.94) continue;

    let maxRow = 0;
    for (let y = wickTopY; y <= wickBottomY; y += 1) {
      if (rowWidths[y] > maxRow) maxRow = rowWidths[y];
    }
    const thresh = Math.max(3, Math.floor(maxRow * 0.6));
    let bodyTopY = scanHeight;
    let bodyBottomY = -1;
    for (let y = wickTopY; y <= wickBottomY; y += 1) {
      if (rowWidths[y] >= thresh) {
        if (y < bodyTopY) bodyTopY = y;
        if (y > bodyBottomY) bodyBottomY = y;
      }
    }
    if (bodyBottomY <= bodyTopY) {
      bodyTopY = wickTopY + fullH * 0.25;
      bodyBottomY = wickBottomY - fullH * 0.25;
    }

    const high = scanHeight - wickTopY;
    const low = scanHeight - wickBottomY;
    const bodyHigh = scanHeight - bodyTopY;
    const bodyLow = scanHeight - bodyBottomY;
    const isGreen = group.color === 'green';

    boxes.push({
      x: startX + x0,
      width: Math.max(2, widthPx),
      topY: startY + wickTopY,
      bottomY: startY + wickBottomY,
      bodyTopY: startY + bodyTopY,
      bodyBottomY: startY + bodyBottomY,
      color: group.color,
    });

    candles.push({
      open: isGreen ? bodyLow : bodyHigh,
      close: isGreen ? bodyHigh : bodyLow,
      high,
      low,
      x: startX + x0,
      width: Math.max(2, widthPx),
      timestamp: now,
      color: group.color,
    });
  }

  return { candles, boxes };
}

/**
 * Snaps an observed candle-formation interval (ms) to the closest binary expiry.
 */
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
 * Tracks horizontal shifts / births of the rightmost live candle on a real
 * binary chart stream so the app automatically identifies whether 5s, 10s,
 * 15s, 30s, 1m, 2m, or 5m candles are running.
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

  /**
   * Returns `true` when a new candle close/birth event is visually detected.
   */
  observe(candles: Candle[], nowMs: number): { newCandleClosed: boolean; detected: Timeframe | null } {
    if (candles.length < 3) {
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
    // Ignore tiny jitter (<3.2s since fastest binary candle is 5s)
    if (elapsed < 3200) {
      this.lastRightX = rightX;
      this.lastCount = candles.length;
      return { newCandleClosed: false, detected: this.detectedTimeframe };
    }

    const shiftedForward = rightX - this.lastRightX >= spacing * 0.55;
    const countIncreased = candles.length > this.lastCount && Math.abs(rightX - this.lastRightX) <= spacing * 1.8;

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
