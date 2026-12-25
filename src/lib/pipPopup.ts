/**
 * Renders the live Pocket Option–aligned CandleSense AI HUD onto an offscreen
 * canvas for native Android Picture-in-Picture floating popup display.
 */

import type { EntryWindowPhase, SignalDirection, SignalRecord } from './strategy';

export interface PipHudSnapshot {
  scanning: boolean;
  timeframeLabel: string;
  entryPhase: EntryWindowPhase;
  entrySecondsLeft: number;
  candleSecondsLeft: number;
  signalDirection: SignalDirection;
  strategyName: string;
  signalReason: string;
  confidence: number;
  progressRatio: number;
  detectedCount: number;
  signals: SignalRecord[];
}

export function drawPipHudFrame(canvas: HTMLCanvasElement, snap: PipHudSnapshot): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0a1222');
  bg.addColorStop(1, '#040710');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const isActionable =
    snap.entryPhase === 'ENTRY_OPEN' &&
    (snap.signalDirection === 'CALL' || snap.signalDirection === 'PUT');

  const borderColor = isActionable
    ? snap.signalDirection === 'CALL'
      ? 'rgba(16, 185, 129, 0.9)'
      : 'rgba(239, 68, 68, 0.9)'
    : snap.entryPhase === 'CUTOFF'
    ? 'rgba(245, 158, 11, 0.6)'
    : 'rgba(148, 163, 184, 0.32)';

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 4;
  roundRect(ctx, 2, 2, w - 4, h - 4, 22);
  ctx.stroke();

  // Header row
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('CandleSense AI', 22, 36);

  // Entry Phase badge (Pocket Option fixed expiry window)
  const phaseLabel = !snap.scanning
    ? 'PAUSED'
    : snap.detectedCount < 4
    ? 'FINDING CHART'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? 'ENTRY OPEN'
    : 'CUTOFF · WAIT';
  const phaseBg = !snap.scanning
    ? 'rgba(148, 163, 184, 0.2)'
    : snap.detectedCount < 4
    ? 'rgba(56, 189, 248, 0.22)'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? 'rgba(16, 185, 129, 0.24)'
    : 'rgba(245, 158, 11, 0.22)';
  const phaseFg = !snap.scanning
    ? '#cbd5e1'
    : snap.detectedCount < 4
    ? '#7dd3fc'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? '#6ee7b7'
    : '#fcd34d';

  ctx.fillStyle = phaseBg;
  roundRect(ctx, 22, 48, 132, 24, 12);
  ctx.fill();
  ctx.fillStyle = phaseFg;
  ctx.font = 'bold 11.5px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(phaseLabel, 88, 64);

  // Timeframe & candle count
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'right';
  ctx.font = 'bold 14px ui-monospace, monospace';
  ctx.fillText(snap.timeframeLabel, w - 22, 36);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 11px ui-monospace, monospace';
  ctx.fillText(`${snap.detectedCount} bars`, w - 22, 64);

  // Main Signal Card
  const sigGrad = ctx.createLinearGradient(22, 86, w - 22, 180);
  if (isActionable && snap.signalDirection === 'CALL') {
    sigGrad.addColorStop(0, '#059669');
    sigGrad.addColorStop(1, '#064e3b');
  } else if (isActionable && snap.signalDirection === 'PUT') {
    sigGrad.addColorStop(0, '#dc2626');
    sigGrad.addColorStop(1, '#7f1d1d');
  } else if (snap.entryPhase === 'CUTOFF') {
    sigGrad.addColorStop(0, '#451a03');
    sigGrad.addColorStop(1, '#1e293b');
  } else {
    sigGrad.addColorStop(0, '#1e293b');
    sigGrad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = sigGrad;
  roundRect(ctx, 22, 86, w - 44, 94, 16);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
  ctx.font = 'bold 11px system-ui, sans-serif';
  const topMeta = isActionable
    ? snap.strategyName.toUpperCase()
    : snap.entryPhase === 'CUTOFF'
    ? 'DEADLINE PASSED · NEXT CANDLE'
    : 'MULTI-STRATEGY SCAN';
  ctx.fillText(topMeta.slice(0, 32), 40, 112);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px system-ui, sans-serif';
  const mainText = isActionable
    ? snap.signalDirection === 'CALL'
      ? 'UP / CALL ↑'
      : 'DOWN / PUT ↓'
    : snap.entryPhase === 'CUTOFF'
    ? 'NO TRADE'
    : 'WAIT';
  ctx.fillText(mainText, 40, 148);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.86)';
  ctx.font = '500 12px system-ui, sans-serif';
  const subReason = isActionable
    ? snap.signalReason
    : snap.entryPhase === 'CUTOFF'
    ? 'Entry closed (avoids 1m30s rollover)'
    : snap.detectedCount < 4
    ? 'Set Scan Area to Pocket Option chart'
    : snap.signalReason;
  ctx.fillText(subReason.slice(0, 34), 40, 169);

  // Confidence ring
  const cx = w - 74;
  const cy = 133;
  const r = 30;
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.6)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  const pct = isActionable ? Math.max(0, Math.min(100, Math.round(snap.confidence))) : 0;
  const ringColor =
    pct === 0 ? '#64748b' : pct > 65 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';
  ctx.strokeStyle = ringColor;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (pct / 100) * Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 16px ui-monospace, monospace';
  ctx.fillText(`${pct}%`, cx, cy + 5);

  // Accuracy & Countdown row
  const settled = snap.signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const acc = settled.length > 0 ? `${Math.round((wins / settled.length) * 100)}%` : '--%';

  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.font = '600 12px ui-monospace, monospace';
  ctx.fillText(`ACC ${acc} (${wins}W/${losses}L)`, 22, 207);

  const timerLabel =
    snap.entryPhase === 'ENTRY_OPEN'
      ? `ENTER ${formatMMSS(snap.entrySecondsLeft)}`
      : `NEXT ${formatMMSS(snap.candleSecondsLeft)}`;
  ctx.fillStyle = snap.entryPhase === 'ENTRY_OPEN' ? '#6ee7b7' : '#fcd34d';
  ctx.textAlign = 'right';
  ctx.font = 'bold 12.5px ui-monospace, monospace';
  ctx.fillText(timerLabel, w - 22, 207);

  // Countdown bar
  ctx.fillStyle = '#1e293b';
  roundRect(ctx, 22, 217, w - 44, 8, 4);
  ctx.fill();

  const barW = Math.max(0, Math.min(1, snap.progressRatio)) * (w - 44);
  if (barW > 0) {
    const barGrad = ctx.createLinearGradient(22, 0, w - 22, 0);
    if (snap.entryPhase === 'ENTRY_OPEN') {
      barGrad.addColorStop(0, '#10b981');
      barGrad.addColorStop(1, '#38bdf8');
    } else {
      barGrad.addColorStop(0, '#f59e0b');
      barGrad.addColorStop(1, '#ef4444');
    }
    ctx.fillStyle = barGrad;
    roundRect(ctx, 22, 217, barW, 8, 4);
    ctx.fill();
  }

  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  ctx.font = '500 10.5px system-ui, sans-serif';
  ctx.fillText('Educational signal tool only. Binary options carry high risk.', w / 2, h - 14);
}

function formatMMSS(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function isPictureInPictureSupported(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    'pictureInPictureEnabled' in document &&
      (document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled
  );
}
