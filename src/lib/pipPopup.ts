/**
 * Renders the live CandleSense AI signal HUD onto an offscreen canvas so it
 * floats as a native OS Picture-in-Picture popup over binary trading apps/tabs.
 */

import type { SignalDirection, SignalRecord } from './strategy';

export interface PipHudSnapshot {
  scanning: boolean;
  timeframeLabel: string;
  signalDirection: SignalDirection;
  signalReason: string;
  confidence: number;
  remainingSeconds: number;
  progressRatio: number;
  signals: SignalRecord[];
}

export function drawPipHudFrame(canvas: HTMLCanvasElement, snap: PipHudSnapshot): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0b1220');
  bg.addColorStop(1, '#050811');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const borderColor =
    snap.signalDirection === 'CALL'
      ? 'rgba(16, 185, 129, 0.85)'
      : snap.signalDirection === 'PUT'
      ? 'rgba(239, 68, 68, 0.85)'
      : 'rgba(148, 163, 184, 0.35)';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 4;
  roundRect(ctx, 2, 2, w - 4, h - 4, 22);
  ctx.stroke();

  // Header
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('CandleSense AI', 24, 38);

  // Status badge
  const statusText = snap.scanning ? 'LIVE SCAN' : 'PAUSED';
  ctx.fillStyle = snap.scanning ? 'rgba(16, 185, 129, 0.22)' : 'rgba(245, 158, 11, 0.22)';
  roundRect(ctx, 24, 50, 102, 24, 12);
  ctx.fill();
  ctx.fillStyle = snap.scanning ? '#6ee7b7' : '#fcd34d';
  ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(statusText, 75, 66);

  // Timeframe pill
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'right';
  ctx.font = 'bold 14px ui-monospace, monospace';
  ctx.fillText(snap.timeframeLabel, w - 24, 38);

  // Signal Banner
  const sigGrad = ctx.createLinearGradient(24, 88, w - 24, 180);
  if (snap.signalDirection === 'CALL') {
    sigGrad.addColorStop(0, '#059669');
    sigGrad.addColorStop(1, '#064e3b');
  } else if (snap.signalDirection === 'PUT') {
    sigGrad.addColorStop(0, '#dc2626');
    sigGrad.addColorStop(1, '#7f1d1d');
  } else {
    sigGrad.addColorStop(0, '#334155');
    sigGrad.addColorStop(1, '#1e293b');
  }
  ctx.fillStyle = sigGrad;
  roundRect(ctx, 24, 88, w - 48, 92, 16);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(241, 245, 249, 0.8)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText('NEXT EXPIRY SIGNAL', 42, 114);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px system-ui, sans-serif';
  const dirLabel =
    snap.signalDirection === 'CALL'
      ? 'UP / CALL'
      : snap.signalDirection === 'PUT'
      ? 'DOWN / PUT'
      : 'WAIT';
  ctx.fillText(dirLabel, 42, 150);

  ctx.fillStyle = 'rgba(241, 245, 249, 0.84)';
  ctx.font = '500 12px system-ui, sans-serif';
  ctx.fillText(snap.signalReason.slice(0, 34), 42, 170);

  // Confidence ring
  const cx = w - 76;
  const cy = 134;
  const r = 30;
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.6)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  const pct = Math.max(0, Math.min(100, Math.round(snap.confidence)));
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

  // Accuracy & Countdown
  const settled = snap.signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const acc = settled.length > 0 ? `${Math.round((wins / settled.length) * 100)}%` : '--%';

  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(`Accuracy: ${acc}  (${wins}W / ${losses}L)`, 24, 208);

  const mins = Math.floor(Math.max(0, snap.remainingSeconds) / 60);
  const secs = Math.max(0, snap.remainingSeconds) % 60;
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'right';
  ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText(
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    w - 24,
    208
  );

  ctx.fillStyle = '#1e293b';
  roundRect(ctx, 24, 218, w - 48, 8, 4);
  ctx.fill();

  const barW = Math.max(0, Math.min(1, snap.progressRatio)) * (w - 48);
  if (barW > 0) {
    const barGrad = ctx.createLinearGradient(24, 0, w - 24, 0);
    barGrad.addColorStop(0, '#38bdf8');
    barGrad.addColorStop(1, '#10b981');
    ctx.fillStyle = barGrad;
    roundRect(ctx, 24, 218, barW, 8, 4);
    ctx.fill();
  }

  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  ctx.font = '500 11px system-ui, sans-serif';
  ctx.fillText('Educational signal tool only. High risk.', w / 2, h - 14);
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
