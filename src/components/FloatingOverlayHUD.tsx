import React, { useEffect, useRef, useState } from 'react';
import type { SignalDirection, SignalRecord } from '../lib/strategy';

interface FloatingOverlayHUDProps {
  enabled: boolean;
  scanning: boolean;
  timeframe: string;
  signalDirection: SignalDirection;
  signalReason: string;
  confidence: number;
  pulseKey: number;
  signals: SignalRecord[];
  remainingSeconds: number;
  progressRatio: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onToggleScanning: () => void;
  onSwitchTimeframe: () => void;
  onOpenPip?: () => void;
  pipActive?: boolean;
}

const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function FloatingOverlayHUD({
  enabled,
  scanning,
  timeframe,
  signalDirection,
  signalReason,
  confidence,
  pulseKey,
  signals,
  remainingSeconds,
  progressRatio,
  containerRef,
  onToggleScanning,
  onSwitchTimeframe,
  onOpenPip,
  pipActive,
}: FloatingOverlayHUDProps) {
  const overlayRef = useRef<HTMLElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const dragOriginRef = useRef<{ startX: number; startY: number; origLeft: number; origTop: number } | null>(null);

  useEffect(() => {
    if (pulseKey === 0) return;
    setPulsing(true);
    const id = window.setTimeout(() => setPulsing(false), 740);
    return () => window.clearTimeout(id);
  }, [pulseKey]);

  const clampPosition = (left: number, top: number) => {
    const container = containerRef.current;
    const node = overlayRef.current;
    if (!container || !node) return { left, top };
    const maxLeft = Math.max(8, container.clientWidth - node.offsetWidth - 8);
    const maxTop = Math.max(8, container.clientHeight - Math.min(node.offsetHeight, 120) - 8);
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    };
  };

  useEffect(() => {
    const handleMove = (clientX: number, clientY: number) => {
      if (!dragOriginRef.current) return;
      const dx = clientX - dragOriginRef.current.startX;
      const dy = clientY - dragOriginRef.current.startY;
      setPosition(clampPosition(dragOriginRef.current.origLeft + dx, dragOriginRef.current.origTop + dy));
    };

    const onMouseMove = (e: MouseEvent) => handleMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (!dragOriginRef.current || e.touches.length !== 1) return;
      e.preventDefault();
      handleMove(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onEnd = () => {
      if (!dragOriginRef.current) return;
      dragOriginRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onEnd);
    };
  });

  const startDrag = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    const node = overlayRef.current;
    if (!container || !node) return;
    const cRect = container.getBoundingClientRect();
    const nRect = node.getBoundingClientRect();
    dragOriginRef.current = {
      startX: clientX,
      startY: clientY,
      origLeft: nRect.left - cRect.left,
      origTop: nRect.top - cRect.top,
    };
    setIsDragging(true);
  };

  if (!enabled) {
    return null;
  }

  const settled = signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const accuracy = settled.length > 0 ? Math.round((wins / settled.length) * 100) : null;
  const lastFive = settled.slice(0, 5);

  const clampedConf = Math.max(0, Math.min(100, Math.round(confidence)));
  const ringOffset = RING_CIRCUMFERENCE * (1 - clampedConf / 100);
  const ringColor =
    clampedConf === 0
      ? '#64748b'
      : clampedConf > 65
      ? '#10b981'
      : clampedConf >= 50
      ? '#f59e0b'
      : '#ef4444';

  const mins = Math.floor(Math.max(0, remainingSeconds) / 60);
  const secs = Math.max(0, remainingSeconds) % 60;
  const countdownText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  // Sparkline points (chronological)
  const chronological = settled.slice(0, 12).reverse();
  let runningWins = 0;
  const sparkPoints = chronological
    .map((sig, idx) => {
      if (sig.result === 'WIN') runningWins += 1;
      const pct = runningWins / (idx + 1);
      const x = chronological.length === 1 ? 70 : (idx / (chronological.length - 1)) * 136 + 2;
      const y = 19 - pct * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const cardClasses =
    signalDirection === 'CALL'
      ? 'border-emerald-300/45 bg-gradient-to-br from-emerald-600/90 via-emerald-700/85 to-emerald-950/95 shadow-[0_8px_24px_rgba(16,185,129,0.24)]'
      : signalDirection === 'PUT'
      ? 'border-red-300/45 bg-gradient-to-br from-red-600/90 via-red-700/85 to-red-950/95 shadow-[0_8px_24px_rgba(239,68,68,0.24)]'
      : 'border-slate-400/25 bg-gradient-to-br from-slate-700/65 to-slate-800/85';

  return (
    <aside
      ref={overlayRef}
      role="region"
      aria-label="CandleSense AI floating overlay preview"
      style={
        position
          ? { left: `${position.left}px`, top: `${position.top}px`, right: 'auto' }
          : { top: '14px', right: '14px' }
      }
      className={`hud-glass absolute z-20 w-[288px] max-w-[calc(100%-20px)] rounded-[18px] border border-slate-400/25 p-3.5 text-slate-100 select-none transition-colors ${
        signalDirection === 'CALL' ? 'hud-signal-call' : ''
      } ${signalDirection === 'PUT' ? 'hud-signal-put' : ''} ${
        isDragging ? 'cursor-grabbing opacity-95' : ''
      } ${pulsing ? 'hud-pulse' : ''}`}
    >
      {/* Draggable Header */}
      <div
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.preventDefault();
          startDrag(e.clientX, e.clientY);
        }}
        onTouchStart={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          if (e.touches.length !== 1) return;
          startDrag(e.touches[0].clientX, e.touches[0].clientY);
        }}
        className="flex cursor-grab items-center justify-between gap-2 border-b border-slate-400/15 pb-2.5 touch-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          <svg
            className="h-6 w-6 shrink-0"
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
          >
            <rect width="36" height="36" rx="9" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
            <line x1="12" y1="7" x2="12" y2="29" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" />
            <rect x="8.5" y="11" width="7" height="10" rx="1.8" fill="#ef4444" />
            <line x1="24" y1="9" x2="24" y2="29" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" />
            <rect x="20.5" y="13" width="7" height="11" rx="1.8" fill="#10b981" />
          </svg>
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-bold tracking-[0.01em] text-slate-50">
              CandleSense AI
            </div>
            <div className="truncate text-[10px] tracking-[0.02em] text-slate-400">
              Drag handle · 2-Candle Wick
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand HUD overlay' : 'Collapse HUD overlay'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-400/25 bg-slate-800/80 text-sm text-slate-200 transition-colors hover:bg-slate-700"
        >
          {collapsed ? '+' : '−'}
        </button>
      </div>

      {/* Status Pills */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-[0.06em] ${
              scanning
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
            }`}
          >
            {scanning ? 'SCANNING' : 'PAUSED'}
          </span>
          <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold tracking-[0.06em] text-sky-300">
            LIVE
          </span>
        </div>
        <span className="font-mono-tabular text-[11px] font-semibold text-slate-400">
          TF: {timeframe}
        </span>
      </div>

      {!collapsed && (
        <div className="mt-2.5">
          {/* Signal Badge + Confidence Ring */}
          <div
            aria-live="polite"
            className={`flex items-center justify-between gap-2.5 rounded-[13px] border px-3 py-2.5 transition-colors ${cardClasses}`}
          >
            <div className="min-w-0">
              <div className="text-[10px] font-semibold tracking-[0.06em] text-slate-100/75">
                Next Candle Signal
              </div>
              <div className="mt-0.5 whitespace-nowrap text-[19px] font-extrabold leading-tight text-white">
                {signalDirection === 'CALL'
                  ? 'UP / CALL'
                  : signalDirection === 'PUT'
                  ? 'DOWN / PUT'
                  : 'WAIT / NEUTRAL'}
              </div>
              <div className="mt-0.5 max-w-[162px] truncate text-[10.5px] text-slate-100/80">
                {signalReason}
              </div>
            </div>

            <div className="relative flex h-[60px] w-[60px] shrink-0 items-center justify-center">
              <svg className="h-[60px] w-[60px] -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
                <circle
                  cx="30"
                  cy="30"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="rgba(15, 23, 42, 0.55)"
                  strokeWidth="5.5"
                />
                <circle
                  cx="30"
                  cy="30"
                  r={RING_RADIUS}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
                  strokeDashoffset={ringOffset.toFixed(2)}
                  className="transition-[stroke-dashoffset,stroke] duration-500 ease-out"
                />
              </svg>
              <div className="font-mono-tabular absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[12.5px] font-extrabold leading-none text-white">
                  {clampedConf}%
                </span>
                <span className="mt-0.5 text-[8px] font-semibold tracking-[0.05em] text-slate-200/80">
                  CONF
                </span>
              </div>
            </div>
          </div>

          {/* Mini 2-Candle SVG + Accuracy Panel */}
          <div className="mt-2.5 grid grid-cols-[88px_1fr] gap-2">
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-400/15 bg-slate-900/70 p-2">
              <div className="mb-1 text-[9.5px] font-semibold tracking-[0.05em] text-slate-400">
                Pattern
              </div>
              <svg className="h-[50px] w-[68px]" viewBox="0 0 70 52" aria-label="Detected 2-candle visual">
                {signalDirection === 'CALL' && (
                  <>
                    <line x1="22" y1="6" x2="22" y2="39" stroke="#ef4444" strokeWidth="2" />
                    <rect x="16" y="9" width="12" height="14" rx="2" fill="#ef4444" />
                    <line x1="48" y1="14" x2="48" y2="48" stroke="#ef4444" strokeWidth="2" />
                    <rect x="42" y="17" width="12" height="13" rx="2" fill="#ef4444" />
                    <path d="M58 26 L63 19 L68 26" stroke="#10b981" strokeWidth="2" fill="none" strokeLinecap="round" />
                  </>
                )}
                {signalDirection === 'PUT' && (
                  <>
                    <line x1="22" y1="13" x2="22" y2="46" stroke="#10b981" strokeWidth="2" />
                    <rect x="16" y="29" width="12" height="13" rx="2" fill="#10b981" />
                    <line x1="48" y1="4" x2="48" y2="38" stroke="#10b981" strokeWidth="2" />
                    <rect x="42" y="20" width="12" height="13" rx="2" fill="#10b981" />
                    <path d="M58 26 L63 33 L68 26" stroke="#ef4444" strokeWidth="2" fill="none" strokeLinecap="round" />
                  </>
                )}
                {signalDirection === 'WAIT' && (
                  <>
                    <line x1="22" y1="10" x2="22" y2="42" stroke="#64748b" strokeWidth="2" />
                    <rect x="16" y="18" width="12" height="14" rx="2" fill="#475569" />
                    <line x1="48" y1="12" x2="48" y2="44" stroke="#64748b" strokeWidth="2" />
                    <rect x="42" y="20" width="12" height="14" rx="2" fill="#475569" />
                  </>
                )}
              </svg>
              <div className="mt-0.5 whitespace-nowrap text-[9.5px] text-slate-300">
                {signalDirection === 'CALL'
                  ? 'Red-Red Up'
                  : signalDirection === 'PUT'
                  ? 'Green-Green Dn'
                  : 'Waiting'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-400/15 bg-slate-900/70 p-2">
              <div className="mb-1 text-[9.5px] font-semibold tracking-[0.05em] text-slate-400">
                Accuracy
              </div>
              <div className="flex items-baseline justify-between gap-1">
                <span className="font-mono-tabular text-[17px] font-extrabold leading-none text-white">
                  {accuracy === null ? '--%' : `${accuracy}%`}
                </span>
                <span className="font-mono-tabular text-[10.5px] text-slate-400">
                  {wins}W / {losses}L
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-1" aria-label="Last 5 signal results">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const sig = lastFive[idx];
                  if (!sig) {
                    return (
                      <span
                        key={idx}
                        className="font-mono-tabular flex h-[18px] flex-1 items-center justify-center rounded border border-slate-500/20 bg-slate-700/35 text-[9.5px] font-bold text-slate-500"
                      >
                        –
                      </span>
                    );
                  }
                  return sig.result === 'WIN' ? (
                    <span
                      key={sig.id}
                      className="font-mono-tabular flex h-[18px] flex-1 items-center justify-center rounded border border-emerald-400/45 bg-emerald-500/20 text-[9.5px] font-bold text-emerald-300"
                    >
                      W
                    </span>
                  ) : (
                    <span
                      key={sig.id}
                      className="font-mono-tabular flex h-[18px] flex-1 items-center justify-center rounded border border-red-400/45 bg-red-500/20 text-[9.5px] font-bold text-red-300"
                    >
                      L
                    </span>
                  );
                })}
              </div>
              <svg className="mt-1.5 h-[22px] w-full" viewBox="0 0 140 22" aria-label="Accuracy sparkline">
                <line
                  x1="0"
                  y1="11"
                  x2="140"
                  y2="11"
                  stroke="rgba(148,163,184,0.22)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                {sparkPoints && (
                  <polyline
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={sparkPoints}
                  />
                )}
              </svg>
            </div>
          </div>

          {/* Countdown Bar */}
          <div className="mt-2.5">
            <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
              <span>Next candle close</span>
              <span className="font-mono-tabular font-semibold text-slate-200">{countdownText}</span>
            </div>
            <div className="h-[5px] w-full overflow-hidden rounded-full bg-slate-800">
              <div
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressRatio))})` }}
                className="h-full w-full origin-left rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-transform duration-150 ease-linear"
              />
            </div>
          </div>

          {/* Quick Actions */}
          <div className="mt-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleScanning}
              className={`min-h-[34px] flex-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                scanning
                  ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-slate-400/25 bg-slate-800/80 text-slate-100 hover:bg-slate-700'
              }`}
            >
              {scanning ? 'Pause' : 'Resume'}
            </button>
            <button
              type="button"
              onClick={onSwitchTimeframe}
              className="min-h-[34px] flex-1 rounded-lg border border-slate-400/25 bg-slate-800/80 px-2 py-1 text-[11px] font-semibold whitespace-nowrap text-slate-100 transition-colors hover:bg-slate-700"
            >
              Next TF
            </button>
            {onOpenPip && (
              <button
                type="button"
                onClick={onOpenPip}
                className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  pipActive
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                    : 'border-slate-400/25 bg-slate-800/80 text-slate-100 hover:bg-slate-700'
                }`}
              >
                {pipActive ? 'PiP On' : 'Float'}
              </button>
            )}
          </div>

          {/* Footer Disclaimer */}
          <p className="mt-2.5 border-t border-slate-400/15 pt-2 text-center text-[9.5px] leading-snug text-slate-400">
            Educational tool only. No profit guaranteed. Always test on a demo account.
          </p>
        </div>
      )}
    </aside>
  );
}
