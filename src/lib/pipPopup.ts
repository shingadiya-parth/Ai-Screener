/**
 * Renders the live CandleSense AI HUD onto an offscreen canvas for Android
 * Video Picture-in-Picture (PiP). Displays full real-time reading status,
 * chart visibility, candle counts (G/R), market regime, entry window countdown,
 * next-search countdown, winning strategy, and MediaSession button hints.
 */

import type { EntryWindowPhase, SignalDirection, SignalRecord } from './strategy';

export interface PipHudSnapshot {
  sourceActive: boolean;
  scanning: boolean;
  chartVisible: boolean;
  detectedCount: number;
  greenCount: number;
  redCount: number;
  theme: 'light' | 'dark';
  marketRegime: 'UPTREND' | 'DOWNTREND' | 'RANGING';
  pairLabel: string;
  timeframeLabel: string;
  cropLabel: string;
  entryPhase: EntryWindowPhase;
  entrySecondsLeft: number;
  candleSecondsLeft: number;
  signalDirection: SignalDirection;
  strategyName: string;
  signalReason: string;
  confidence: number;
  progressRatio: number;
  signals: SignalRecord[];
}

export function drawPipHudFrame(canvas: HTMLCanvasElement, snap: PipHudSnapshot): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;

  // Deep dark navy surface
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0a1222');
  bg.addColorStop(1, '#040710');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const isActionable =
    snap.sourceActive &&
    snap.scanning &&
    snap.chartVisible &&
    snap.entryPhase === 'ENTRY_OPEN' &&
    (snap.signalDirection === 'CALL' || snap.signalDirection === 'PUT');

  const borderColor = isActionable
    ? snap.signalDirection === 'CALL'
      ? 'rgba(16, 185, 129, 0.92)'
      : 'rgba(239, 68, 68, 0.92)'
    : !snap.chartVisible
    ? 'rgba(245, 158, 11, 0.65)'
    : snap.entryPhase === 'CUTOFF'
    ? 'rgba(245, 158, 11, 0.6)'
    : 'rgba(148, 163, 184, 0.35)';

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 4;
  roundRect(ctx, 2, 2, w - 4, h - 4, 22);
  ctx.stroke();

  // Row 1: App title + Pair tag + Timeframe
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(snap.pairLabel ? `CandleSense · ${snap.pairLabel}` : 'CandleSense AI', 20, 32);

  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'right';
  ctx.font = 'bold 13.5px ui-monospace, monospace';
  ctx.fillText(snap.timeframeLabel, w - 20, 32);

  // Row 2: Live reading state pill + Chart visibility status + bar breakdown
  const stateLabel = !snap.sourceActive
    ? 'NO SOURCE'
    : !snap.scanning
    ? 'PAUSED'
    : !snap.chartVisible
    ? 'CHART NOT FOUND'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? 'READING · ENTRY OPEN'
    : 'READING · CUTOFF';

  const stateBg = !snap.sourceActive || !snap.scanning
    ? 'rgba(148, 163, 184, 0.2)'
    : !snap.chartVisible || snap.entryPhase === 'CUTOFF'
    ? 'rgba(245, 158, 11, 0.22)'
    : 'rgba(16, 185, 129, 0.22)';

  const stateFg = !snap.sourceActive || !snap.scanning
    ? '#cbd5e1'
    : !snap.chartVisible || snap.entryPhase === 'CUTOFF'
    ? '#fcd34d'
    : '#6ee7b7';

  ctx.fillStyle = stateBg;
  roundRect(ctx, 20, 44, 174, 23, 11);
  ctx.fill();
  ctx.fillStyle = stateFg;
  ctx.font = 'bold 10.5px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(stateLabel, 107, 59);

  // Right chart stats readout
  ctx.textAlign = 'right';
  ctx.font = '600 11px ui-monospace, monospace';
  ctx.fillStyle = snap.chartVisible ? '#93c5fd' : '#fbbf24';
  const statsText = snap.chartVisible
    ? `${snap.detectedCount} bars (${snap.greenCount}G/${snap.redCount}R) · ${snap.theme === 'light' ? 'Light' : 'Dark'}`
    : `${snap.detectedCount} bars · Area: ${snap.cropLabel}`;
  ctx.fillText(statsText, w - 20, 59);

  // Row 3: Main Signal Banner
  const sigGrad = ctx.createLinearGradient(20, 78, w - 20, 168);
  if (isActionable && snap.signalDirection === 'CALL') {
    sigGrad.addColorStop(0, '#059669');
    sigGrad.addColorStop(1, '#064e3b');
  } else if (isActionable && snap.signalDirection === 'PUT') {
    sigGrad.addColorStop(0, '#dc2626');
    sigGrad.addColorStop(1, '#7f1d1d');
  } else if (!snap.chartVisible || snap.entryPhase === 'CUTOFF') {
    sigGrad.addColorStop(0, '#3b2006');
    sigGrad.addColorStop(1, '#1e293b');
  } else {
    sigGrad.addColorStop(0, '#1e293b');
    sigGrad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = sigGrad;
  roundRect(ctx, 20, 78, w - 40, 92, 16);
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
  ctx.font = 'bold 10.5px system-ui, sans-serif';
  const metaLine = !snap.sourceActive
    ? 'START SCAN IN CHROME'
    : !snap.chartVisible
    ? 'CHART NOT DETECTED'
    : isActionable
    ? snap.strategyName.toUpperCase()
    : snap.entryPhase === 'CUTOFF'
    ? `NEXT SEARCH IN ${formatMMSS(snap.candleSecondsLeft)}`
    : `${snap.marketRegime} · 6 STRATEGIES ACTIVE`;
  ctx.fillText(metaLine.slice(0, 34), 36, 102);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 28px system-ui, sans-serif';
  const mainHeadline = !snap.sourceActive
    ? 'IDLE'
    : !snap.chartVisible
    ? 'NO CHART'
    : isActionable
    ? snap.signalDirection === 'CALL'
      ? 'UP / CALL ↑'
      : 'DOWN / PUT ↓'
    : snap.entryPhase === 'CUTOFF'
    ? 'NO TRADE'
    : 'WAIT';
  ctx.fillText(mainHeadline, 36, 136);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
  ctx.font = '500 11.5px system-ui, sans-serif';
  const detailLine = !snap.sourceActive
    ? 'Tap Screen / Camera / Recording'
    : !snap.scanning
    ? 'Press Play in popup to resume'
    : !snap.chartVisible
    ? 'Press |<< to change Scan Area'
    : isActionable
    ? snap.signalReason
    : snap.entryPhase === 'CUTOFF'
    ? 'Cutoff passed — avoids 1m30s rollover'
    : snap.signalReason;
  ctx.fillText(detailLine.slice(0, 38), 36, 157);

  // Confidence Ring
  const cx = w - 68;
  const cy = 124;
  const r = 28;
  ctx.lineWidth = 6.5;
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
  ctx.font = 'bold 15px ui-monospace, monospace';
  ctx.fillText(`${pct}%`, cx, cy + 5);

  // Row 4: Accuracy & Entry / Next-Search Countdown
  const settled = snap.signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const acc = settled.length > 0 ? `${Math.round((wins / settled.length) * 100)}%` : '--%';

  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.font = '600 11.5px ui-monospace, monospace';
  ctx.fillText(`ACC ${acc} (${wins}W/${losses}L) · Area: ${snap.cropLabel}`, 20, 194);

  const timerLabel = !snap.sourceActive
    ? '--:--'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? `ENTER ${formatMMSS(snap.entrySecondsLeft)}`
    : `NEXT ${formatMMSS(snap.candleSecondsLeft)}`;
  ctx.fillStyle = snap.entryPhase === 'ENTRY_OPEN' ? '#6ee7b7' : '#fcd34d';
  ctx.textAlign = 'right';
  ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.fillText(timerLabel, w - 20, 194);

  // Progress bar
  ctx.fillStyle = '#1e293b';
  roundRect(ctx, 20, 204, w - 40, 8, 4);
  ctx.fill();

  const barW = Math.max(0, Math.min(1, snap.progressRatio)) * (w - 40);
  if (barW > 0) {
    const barGrad = ctx.createLinearGradient(20, 0, w - 20, 0);
    if (snap.entryPhase === 'ENTRY_OPEN') {
      barGrad.addColorStop(0, '#10b981');
      barGrad.addColorStop(1, '#38bdf8');
    } else {
      barGrad.addColorStop(0, '#f59e0b');
      barGrad.addColorStop(1, '#ef4444');
    }
    ctx.fillStyle = barGrad;
    roundRect(ctx, 20, 204, barW, 8, 4);
    ctx.fill();
  }

  // Row 5: Real Android PiP hardware button legend
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  ctx.font = '600 10.5px ui-monospace, monospace';
  ctx.fillText('|<< Area   ·   Play/Pause Scan   ·   >>| Timeframe', w / 2, h - 18);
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

export function isDocumentPipSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    'documentPictureInPicture' in window &&
      typeof (window as unknown as { documentPictureInPicture?: { requestWindow?: unknown } })
        .documentPictureInPicture?.requestWindow === 'function'
  );
}

export interface DocPipElements {
  title: HTMLDivElement;
  tf: HTMLSpanElement;
  statusBadge: HTMLSpanElement;
  barsText: HTMLSpanElement;
  signalCard: HTMLDivElement;
  meta: HTMLDivElement;
  headline: HTMLDivElement;
  detail: HTMLDivElement;
  confValue: HTMLDivElement;
  accText: HTMLSpanElement;
  timerText: HTMLSpanElement;
  barFill: HTMLDivElement;
  pauseBtn: HTMLButtonElement;
  areaBtn: HTMLButtonElement;
  tfBtn: HTMLButtonElement;
}

export function mountDocPipWindow(
  pipWin: Window,
  handlers: {
    onToggleScanning: () => void;
    onCycleCrop: () => void;
    onCycleTimeframe: () => void;
  }
): DocPipElements {
  const doc = pipWin.document;
  doc.title = 'CandleSense AI';
  doc.head.textContent = '';
  doc.body.textContent = '';

  const style = doc.createElement('style');
  style.textContent = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: linear-gradient(160deg, #0a1222 0%, #040710 100%);
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      padding: 12px;
      height: 100vh;
      display: flex;
      flex-direction: column;
      gap: 9px;
      overflow: hidden;
      user-select: none;
    }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
    .title { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tf { font-size: 11px; font-weight: 700; color: #e2e8f0; white-space: nowrap; }
    .badge { font-size: 10px; font-weight: 700; padding: 3px 8px; border-radius: 999px; white-space: nowrap; }
    .bars { font-size: 10px; font-weight: 600; white-space: nowrap; }
    .card {
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.25);
      padding: 10px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex: 1;
      min-height: 82px;
    }
    .meta { font-size: 10px; font-weight: 700; color: rgba(241,245,249,0.85); letter-spacing: 0.03em; }
    .headline { font-size: 22px; font-weight: 800; line-height: 1.15; color: #fff; margin-top: 2px; }
    .detail { font-size: 10.5px; color: rgba(226,232,240,0.9); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 210px; }
    .conf {
      width: 52px; height: 52px; border-radius: 999px;
      border: 4px solid #64748b;
      display: flex; align-items: center; justify-content: center;
      font-size: 13px; font-weight: 800; flex-shrink: 0;
      background: rgba(15,23,42,0.55);
    }
    .track { height: 6px; border-radius: 999px; background: #1e293b; overflow: hidden; }
    .fill { height: 100%; width: 100%; transform-origin: left; transition: transform 150ms linear; }
    .controls { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 6px; }
    button {
      border: 1px solid rgba(148,163,184,0.3);
      background: #1e293b;
      color: #f8fafc;
      border-radius: 8px;
      padding: 7px 6px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    button:hover { background: #334155; }
    .btn-active { border-color: rgba(16,185,129,0.55); background: rgba(16,185,129,0.2); color: #a7f3d0; }
    .btn-close { border-color: rgba(239,68,68,0.4); background: rgba(239,68,68,0.16); color: #fecaca; padding: 7px 9px; }
  `;
  doc.head.appendChild(style);

  const header = doc.createElement('div');
  header.className = 'row';
  const title = doc.createElement('div');
  title.className = 'title';
  const tf = doc.createElement('span');
  tf.className = 'tf mono';
  header.append(title, tf);

  const statusRow = doc.createElement('div');
  statusRow.className = 'row';
  const statusBadge = doc.createElement('span');
  statusBadge.className = 'badge mono';
  const barsText = doc.createElement('span');
  barsText.className = 'bars mono';
  statusRow.append(statusBadge, barsText);

  const signalCard = doc.createElement('div');
  signalCard.className = 'card';
  const cardLeft = doc.createElement('div');
  cardLeft.style.minWidth = '0';
  const meta = doc.createElement('div');
  meta.className = 'meta';
  const headline = doc.createElement('div');
  headline.className = 'headline';
  const detail = doc.createElement('div');
  detail.className = 'detail';
  cardLeft.append(meta, headline, detail);
  const confValue = doc.createElement('div');
  confValue.className = 'conf mono';
  signalCard.append(cardLeft, confValue);

  const timerWrap = doc.createElement('div');
  const timerMeta = doc.createElement('div');
  timerMeta.className = 'row';
  timerMeta.style.marginBottom = '4px';
  const accText = doc.createElement('span');
  accText.className = 'mono';
  accText.style.fontSize = '10.5px';
  accText.style.color = '#94a3b8';
  const timerText = doc.createElement('span');
  timerText.className = 'mono';
  timerText.style.fontSize = '10.5px';
  timerText.style.fontWeight = '700';
  timerMeta.append(accText, timerText);
  const track = doc.createElement('div');
  track.className = 'track';
  const barFill = doc.createElement('div');
  barFill.className = 'fill';
  track.appendChild(barFill);
  timerWrap.append(timerMeta, track);

  const controls = doc.createElement('div');
  controls.className = 'controls';
  const pauseBtn = doc.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.addEventListener('click', () => handlers.onToggleScanning());

  const areaBtn = doc.createElement('button');
  areaBtn.type = 'button';
  areaBtn.addEventListener('click', () => handlers.onCycleCrop());

  const tfBtn = doc.createElement('button');
  tfBtn.type = 'button';
  tfBtn.addEventListener('click', () => handlers.onCycleTimeframe());

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn-close';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => pipWin.close());

  controls.append(pauseBtn, areaBtn, tfBtn, closeBtn);
  doc.body.append(header, statusRow, signalCard, timerWrap, controls);

  return {
    title,
    tf,
    statusBadge,
    barsText,
    signalCard,
    meta,
    headline,
    detail,
    confValue,
    accText,
    timerText,
    barFill,
    pauseBtn,
    areaBtn,
    tfBtn,
  };
}

export function updateDocPipWindow(els: DocPipElements, snap: PipHudSnapshot): void {
  const isActionable =
    snap.sourceActive &&
    snap.scanning &&
    snap.chartVisible &&
    snap.entryPhase === 'ENTRY_OPEN' &&
    (snap.signalDirection === 'CALL' || snap.signalDirection === 'PUT');

  els.title.textContent = snap.pairLabel ? `CandleSense · ${snap.pairLabel}` : 'CandleSense AI';
  els.tf.textContent = snap.timeframeLabel;

  const stateLabel = !snap.sourceActive
    ? 'NO SOURCE'
    : !snap.scanning
    ? 'PAUSED'
    : !snap.chartVisible
    ? 'CHART NOT FOUND'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? 'READING · OPEN'
    : 'READING · CUTOFF';

  els.statusBadge.textContent = stateLabel;
  if (!snap.sourceActive || !snap.scanning) {
    els.statusBadge.style.background = 'rgba(148,163,184,0.2)';
    els.statusBadge.style.color = '#cbd5e1';
  } else if (!snap.chartVisible || snap.entryPhase === 'CUTOFF') {
    els.statusBadge.style.background = 'rgba(245,158,11,0.22)';
    els.statusBadge.style.color = '#fcd34d';
  } else {
    els.statusBadge.style.background = 'rgba(16,185,129,0.22)';
    els.statusBadge.style.color = '#6ee7b7';
  }

  els.barsText.style.color = snap.chartVisible ? '#93c5fd' : '#fbbf24';
  els.barsText.textContent = snap.chartVisible
    ? `${snap.detectedCount} bars (${snap.greenCount}G/${snap.redCount}R) · ${snap.theme === 'light' ? 'Light' : 'Dark'}`
    : `${snap.detectedCount} bars · ${snap.cropLabel}`;

  if (isActionable && snap.signalDirection === 'CALL') {
    els.signalCard.style.background = 'linear-gradient(135deg, #059669, #064e3b)';
    els.signalCard.style.borderColor = 'rgba(110,231,183,0.6)';
  } else if (isActionable && snap.signalDirection === 'PUT') {
    els.signalCard.style.background = 'linear-gradient(135deg, #dc2626, #7f1d1d)';
    els.signalCard.style.borderColor = 'rgba(252,165,165,0.6)';
  } else if (!snap.chartVisible || snap.entryPhase === 'CUTOFF') {
    els.signalCard.style.background = 'linear-gradient(135deg, #3b2006, #1e293b)';
    els.signalCard.style.borderColor = 'rgba(245,158,11,0.45)';
  } else {
    els.signalCard.style.background = 'linear-gradient(135deg, #1e293b, #0f172a)';
    els.signalCard.style.borderColor = 'rgba(148,163,184,0.25)';
  }

  els.meta.textContent = !snap.sourceActive
    ? 'START SCAN IN APP'
    : !snap.chartVisible
    ? 'CHART NOT DETECTED'
    : isActionable
    ? snap.strategyName.toUpperCase()
    : snap.entryPhase === 'CUTOFF'
    ? `NEXT SEARCH IN ${formatMMSS(snap.candleSecondsLeft)}`
    : `${snap.marketRegime} · 6 STRATEGIES`;

  els.headline.textContent = !snap.sourceActive
    ? 'IDLE'
    : !snap.scanning
    ? 'PAUSED'
    : !snap.chartVisible
    ? 'NO CHART'
    : isActionable
    ? snap.signalDirection === 'CALL'
      ? 'UP / CALL ↑'
      : 'DOWN / PUT ↓'
    : snap.entryPhase === 'CUTOFF'
    ? 'NO TRADE'
    : 'WAIT';

  els.detail.textContent = !snap.sourceActive
    ? 'Choose Screen, Camera, or Recording'
    : !snap.scanning
    ? 'Click Resume to continue reading'
    : !snap.chartVisible
    ? 'Click Area to switch crop preset'
    : isActionable
    ? snap.signalReason
    : snap.entryPhase === 'CUTOFF'
    ? 'Cutoff passed — avoids 1m30s rollover'
    : snap.signalReason;

  const pct = isActionable ? Math.max(0, Math.min(100, Math.round(snap.confidence))) : 0;
  els.confValue.textContent = `${pct}%`;
  els.confValue.style.borderColor =
    pct === 0 ? '#64748b' : pct > 65 ? '#10b981' : pct >= 50 ? '#f59e0b' : '#ef4444';

  const settled = snap.signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const acc = settled.length > 0 ? `${Math.round((wins / settled.length) * 100)}%` : '--%';
  els.accText.textContent = `ACC ${acc} (${wins}W/${losses}L)`;

  els.timerText.textContent = !snap.sourceActive
    ? '--:--'
    : snap.entryPhase === 'ENTRY_OPEN'
    ? `ENTER ${formatMMSS(snap.entrySecondsLeft)}`
    : `NEXT ${formatMMSS(snap.candleSecondsLeft)}`;
  els.timerText.style.color = snap.entryPhase === 'ENTRY_OPEN' ? '#6ee7b7' : '#fcd34d';

  const clampedRatio = Math.max(0, Math.min(1, snap.progressRatio));
  els.barFill.style.transform = `scaleX(${clampedRatio})`;
  els.barFill.style.background =
    snap.entryPhase === 'ENTRY_OPEN'
      ? 'linear-gradient(90deg, #10b981, #38bdf8)'
      : 'linear-gradient(90deg, #f59e0b, #ef4444)';

  els.pauseBtn.textContent = snap.scanning ? 'Pause' : 'Resume';
  els.pauseBtn.className = snap.scanning ? 'btn-active' : '';
  els.areaBtn.textContent = snap.cropLabel;
  els.tfBtn.textContent = snap.timeframeLabel.replace('Auto · ', 'A:');
}
