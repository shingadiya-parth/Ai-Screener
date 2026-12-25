import React, { useEffect, useRef, useState } from 'react';
import type { EntryWindowPhase, SignalDirection, SignalRecord } from '../lib/strategy';

interface FloatingOverlayHUDProps {
  enabled: boolean;
  scanning: boolean;
  timeframe: string;
  entryPhase: EntryWindowPhase;
  entrySecondsLeft: number;
  candleSecondsLeft: number;
  signalDirection: SignalDirection;
  strategyName: string;
  signalReason: string;
  confidence: number;
  pulseKey: number;
  signals: SignalRecord[];
  progressRatio: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onToggleScanning: () => void;
  onSwitchTimeframe: () => void;
  onOpenPip?: () => void;
  pipActive?: boolean;
  chartVisible?: boolean;
  detectedCount?: number;
}

const RING_RADIUS = 23;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function fmt(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function FloatingOverlayHUD({
  enabled,
  scanning,
  timeframe,
  entryPhase,
  entrySecondsLeft,
  candleSecondsLeft,
  signalDirection,
  strategyName,
  signalReason,
  confidence,
  pulseKey,
  signals,
  progressRatio,
  containerRef,
  onToggleScanning,
  onSwitchTimeframe,
  onOpenPip,
  pipActive,
  chartVisible = true,
  detectedCount = 0,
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
    const maxTop = Math.max(8, container.clientHeight - Math.min(node.offsetHeight, 100) - 8);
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

  if (!enabled) return null;

  const isActionable =
    entryPhase === 'ENTRY_OPEN' && (signalDirection === 'CALL' || signalDirection === 'PUT');

  const settled = signals.filter((s) => s.result === 'WIN' || s.result === 'LOSS');
  const wins = settled.filter((s) => s.result === 'WIN').length;
  const losses = settled.length - wins;
  const accuracy = settled.length > 0 ? Math.round((wins / settled.length) * 100) : null;
  const lastFive = settled.slice(0, 5);

  const clampedConf = isActionable ? Math.max(0, Math.min(100, Math.round(confidence))) : 0;
  const ringOffset = RING_CIRCUMFERENCE * (1 - clampedConf / 100);
  const ringColor =
    clampedConf === 0
      ? '#64748b'
      : clampedConf > 65
      ? '#10b981'
      : clampedConf >= 50
      ? '#f59e0b'
      : '#ef4444';

  const cardClasses =
    isActionable && signalDirection === 'CALL'
      ? 'border-emerald-300/50 bg-gradient-to-br from-emerald-600/92 via-emerald-700/88 to-emerald-950/95'
      : isActionable && signalDirection === 'PUT'
      ? 'border-red-300/50 bg-gradient-to-br from-red-600/92 via-red-700/88 to-red-950/95'
      : entryPhase === 'CUTOFF'
      ? 'border-amber-400/35 bg-gradient-to-br from-amber-950/70 to-slate-900/92'
      : 'border-slate-400/20 bg-gradient-to-br from-slate-800/80 to-slate-900/92';

  return (
    <aside
      ref={overlayRef}
      role="region"
      aria-label="CandleSense AI live signal HUD"
      style={
        position
          ? { left: `${position.left}px`, top: `${position.top}px`, right: 'auto' }
          : { top: '10px', right: '10px' }
      }
      className={`hud-glass absolute z-20 w-[268px] max-w-[calc(100%-16px)] rounded-2xl border border-slate-400/25 p-3 text-slate-100 select-none transition-colors sm:w-[292px] ${
        isActionable && signalDirection === 'CALL' ? 'hud-signal-call' : ''
      } ${isActionable && signalDirection === 'PUT' ? 'hud-signal-put' : ''} ${
        isDragging ? 'cursor-grabbing opacity-95' : ''
      } ${pulsing ? 'hud-pulse' : ''}`}
    >
      {/* Drag Handle */}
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
        className="flex cursor-grab items-center justify-between gap-2 border-b border-slate-400/15 pb-2 touch-none active:cursor-grabbing"
      >
        <div className="min-w-0">
          <div className="truncate text-[13px] font-bold text-white">CandleSense AI</div>
          <div className="truncate text-[10px] text-slate-400">
            {isActionable ? strategyName : 'Multi-Strategy AI'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand HUD' : 'Collapse HUD'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-400/25 bg-slate-800/80 text-sm text-slate-200 hover:bg-slate-700"
        >
          {collapsed ? '+' : '−'}
        </button>
      </div>

      {/* Phase & Timeframe Row */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span
          className={`rounded-full border px-2 py-0.5 text-[9.5px] font-bold tracking-[0.05em] whitespace-nowrap ${
            !scanning
              ? 'border-slate-400/35 bg-slate-500/15 text-slate-300'
              : !chartVisible
              ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
              : entryPhase === 'ENTRY_OPEN'
              ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
              : 'border-amber-400/45 bg-amber-500/15 text-amber-200'
          }`}
        >
          {!scanning
            ? 'PAUSED'
            : !chartVisible
            ? `CHART OFF (${detectedCount})`
            : entryPhase === 'ENTRY_OPEN'
            ? 'CHART ON · OPEN'
            : 'CHART ON · CUTOFF'}
        </span>
        <span className="font-mono-tabular truncate text-[10.5px] font-semibold text-slate-300">
          {timeframe}
        </span>
      </div>

      {!collapsed && (
        <div className="mt-2 space-y-2">
          {/* Signal Card + Ring */}
          <div
            aria-live="polite"
            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${cardClasses}`}
          >
            <div className="min-w-0">
              <div className="text-[9.5px] font-semibold text-slate-100/75">
                {entryPhase === 'CUTOFF' ? 'Deadline passed' : 'Current Expiry'}
              </div>
              <div className="mt-0.5 whitespace-nowrap text-[18px] font-extrabold leading-tight text-white">
                {isActionable
                  ? signalDirection === 'CALL'
                    ? 'UP / CALL ↑'
                    : 'DOWN / PUT ↓'
                  : entryPhase === 'CUTOFF'
                  ? 'NO TRADE'
                  : 'WAIT'}
              </div>
              <div className="mt-0.5 max-w-[155px] truncate text-[10px] text-slate-100/80">
                {isActionable
                  ? signalReason
                  : entryPhase === 'CUTOFF'
                  ? 'Wait for next candle open'
                  : signalReason}
              </div>
            </div>

            <div className="relative flex h-[56px] w-[56px] shrink-0 items-center justify-center">
              <svg className="h-[56px] w-[56px] -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                <circle
                  cx="28"
                  cy="28"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="rgba(15, 23, 42, 0.55)"
                  strokeWidth="5"
                />
                <circle
                  cx="28"
                  cy="28"
                  r={RING_RADIUS}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
                  strokeDashoffset={ringOffset.toFixed(2)}
                  className="transition-[stroke-dashoffset,stroke] duration-500 ease-out"
                />
              </svg>
              <div className="font-mono-tabular absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[12px] font-extrabold leading-none text-white">
                  {clampedConf}%
                </span>
                <span className="mt-0.5 text-[7.5px] font-semibold text-slate-200/80">CONF</span>
              </div>
            </div>
          </div>

          {/* Accuracy Strip */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-400/15 bg-slate-900/75 px-2.5 py-1.5">
            <div className="font-mono-tabular text-[11px] text-slate-300">
              <strong className="text-white">{accuracy === null ? '--%' : `${accuracy}%`}</strong>{' '}
              <span className="text-slate-400">({wins}W/{losses}L)</span>
            </div>
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 4].map((idx) => {
                const sig = lastFive[idx];
                if (!sig) {
                  return (
                    <span
                      key={idx}
                      className="font-mono-tabular flex h-4 w-4 items-center justify-center rounded border border-slate-600/30 text-[9px] text-slate-500"
                    >
                      –
                    </span>
                  );
                }
                return (
                  <span
                    key={sig.id}
                    className={`font-mono-tabular flex h-4 w-4 items-center justify-center rounded border text-[9px] font-bold ${
                      sig.result === 'WIN'
                        ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-300'
                        : 'border-red-400/45 bg-red-500/20 text-red-300'
                    }`}
                  >
                    {sig.result === 'WIN' ? 'W' : 'L'}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Entry Window Countdown */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[10px]">
              <span className={entryPhase === 'ENTRY_OPEN' ? 'text-emerald-300' : 'text-amber-300'}>
                {entryPhase === 'ENTRY_OPEN' ? 'Entry window left' : 'Next search in'}
              </span>
              <span className="font-mono-tabular font-semibold text-white">
                {entryPhase === 'ENTRY_OPEN' ? fmt(entrySecondsLeft) : fmt(candleSecondsLeft)}
              </span>
            </div>
            <div className="h-[5px] w-full overflow-hidden rounded-full bg-slate-800">
              <div
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressRatio))})` }}
                className={`h-full w-full origin-left rounded-full transition-transform duration-150 ease-linear ${
                  entryPhase === 'ENTRY_OPEN'
                    ? 'bg-gradient-to-r from-emerald-400 to-sky-400'
                    : 'bg-gradient-to-r from-amber-400 to-red-400'
                }`}
              />
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleScanning}
              className={`min-h-[32px] flex-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                scanning
                  ? 'border-emerald-400/45 bg-emerald-500/18 text-emerald-200'
                  : 'border-slate-400/25 bg-slate-800/80 text-slate-100'
              }`}
            >
              {scanning ? 'Pause' : 'Resume'}
            </button>
            <button
              type="button"
              onClick={onSwitchTimeframe}
              className="min-h-[32px] flex-1 rounded-lg border border-slate-400/25 bg-slate-800/80 px-2 text-[11px] font-semibold whitespace-nowrap text-slate-100"
            >
              Next TF
            </button>
            {onOpenPip && (
              <button
                type="button"
                onClick={onOpenPip}
                className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap ${
                  pipActive
                    ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                    : 'border-slate-400/25 bg-slate-800/80 text-slate-100'
                }`}
              >
                {pipActive ? 'PiP On' : 'Float'}
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
