import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  MonitorUp,
  PictureInPicture2,
  ScanSearch,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { FloatingOverlayHUD } from './components/FloatingOverlayHUD';
import { SignalsLogView } from './components/SignalsLogView';
import {
  playSignalAlert,
  pushOsSignalNotification,
  requestSignalNotificationPermission,
  triggerHapticVibration,
} from './lib/audioAlert';
import { drawPipHudFrame, isPictureInPictureSupported } from './lib/pipPopup';
import {
  BINARY_TIMEFRAMES,
  CandleTimeframeTracker,
  evaluateTwoCandleWickReversal,
  scanCanvasForCandles,
  TIMEFRAME_SECONDS,
  type DetectedBox,
  type ScanRegion,
  type SignalRecord,
  type StrategyEvaluation,
  type Timeframe,
  type TimeframeSelection,
} from './lib/strategy';

type AppTab = 'scanner' | 'history';
type SourceMode = 'idle' | 'screen' | 'camera' | 'upload';
type CropPreset = 'full' | 'center' | 'right';

const STORAGE_SIGNALS_KEY = 'candlesense_live_binary_signals_v2';

const CROP_REGIONS: Record<CropPreset, ScanRegion> = {
  full: { left: 0.04, top: 0.06, width: 0.90, height: 0.86 },
  center: { left: 0.12, top: 0.14, width: 0.76, height: 0.72 },
  right: { left: 0.34, top: 0.12, width: 0.62, height: 0.74 },
};

const EMPTY_EVAL: StrategyEvaluation = {
  direction: 'WAIT',
  confidence: 0,
  reason: 'Chart open karke scan shuru karein',
  checks: {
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
  },
};

function drawBoxesAndRegion(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  boxes: DetectedBox[],
  region: ScanRegion
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(
    width * region.left,
    height * region.top,
    width * region.width,
    height * region.height
  );
  ctx.setLineDash([]);

  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i];
    const isTargetPair = i === boxes.length - 2 || i === boxes.length - 3;
    ctx.strokeStyle = isTargetPair ? '#facc15' : 'rgba(56, 189, 248, 0.7)';
    ctx.lineWidth = isTargetPair ? 2 : 1;
    ctx.strokeRect(box.x, box.topY, box.width, Math.max(1, box.bottomY - box.topY));
    ctx.fillStyle =
      box.color === 'green' ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)';
    ctx.fillRect(box.x, box.bodyTopY, box.width, Math.max(1, box.bodyBottomY - box.bodyTopY));
  }
  ctx.restore();
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('scanner');
  const [sourceMode, setSourceMode] = useState<SourceMode>('idle');
  const [cropPreset, setCropPreset] = useState<CropPreset>('center');
  const [tfSelection, setTfSelection] = useState<TimeframeSelection>('auto');
  const [autoDetectedTf, setAutoDetectedTf] = useState<Timeframe | null>(null);
  const [scanning, setScanning] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notifEnabled, setNotifEnabled] = useState(
    () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [pipMessage, setPipMessage] = useState<string | null>(null);
  const [pipActive, setPipActive] = useState(false);
  const [detectedCount, setDetectedCount] = useState(0);
  const [uploadedType, setUploadedType] = useState<'video' | 'image' | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const [alertBanner, setAlertBanner] = useState<{
    direction: 'CALL' | 'PUT';
    timeframe: Timeframe;
    confidence: number;
    reason: string;
  } | null>(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [progressRatio, setProgressRatio] = useState(1);

  const [evaluation, setEvaluation] = useState<StrategyEvaluation>(EMPTY_EVAL);
  const [signals, setSignals] = useState<SignalRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SIGNALS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return [];
  });

  const activeTf: Timeframe =
    tfSelection === 'auto' ? autoDetectedTf ?? '1m' : tfSelection;
  const timeframeBadge =
    tfSelection === 'auto'
      ? autoDetectedTf
        ? `Auto · ${autoDetectedTf}`
        : 'Auto · Detecting'
      : tfSelection;

  // Refs
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const uploadUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const trackerRef = useRef<CandleTimeframeTracker>(new CandleTimeframeTracker());
  const lastSignalSignatureRef = useRef<string>('');
  const lastFallbackBarKeyRef = useRef<string>('');
  const alertTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SIGNALS_KEY, JSON.stringify(signals.slice(0, 100)));
    } catch {
      // Ignore storage quota errors
    }
  }, [signals]);

  const stopCapture = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.src = '';
    }
    if (uploadUrlRef.current) {
      URL.revokeObjectURL(uploadUrlRef.current);
      uploadUrlRef.current = null;
    }
    imageRef.current = null;
    trackerRef.current.reset();
    lastSignalSignatureRef.current = '';
    lastFallbackBarKeyRef.current = '';
    setUploadedType(null);
    setDetectedCount(0);
    setAutoDetectedTf(null);
    setSourceMode('idle');
    setEvaluation(EMPTY_EVAL);
  }, []);

  useEffect(() => {
    return () => {
      stopCapture();
      if (alertTimeoutRef.current) window.clearTimeout(alertTimeoutRef.current);
    };
  }, [stopCapture]);

  const emitSignal = useCallback(
    (
      direction: 'CALL' | 'PUT',
      confidence: number,
      reason: string,
      tf: Timeframe,
      sourceLabel: string
    ) => {
      const now = Date.now();
      const record: SignalRecord = {
        id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        timeframe: tf,
        source: sourceLabel,
        direction,
        confidence,
        reason,
        settleAt: now + TIMEFRAME_SECONDS[tf] * 1000,
        result: 'PENDING',
      };
      setSignals((prev) => [record, ...prev].slice(0, 100));
      setPulseKey((k) => k + 1);
      setAlertBanner({ direction, timeframe: tf, confidence, reason });
      if (alertTimeoutRef.current) window.clearTimeout(alertTimeoutRef.current);
      alertTimeoutRef.current = window.setTimeout(() => setAlertBanner(null), 7000);

      if (soundEnabled) playSignalAlert(direction);
      triggerHapticVibration(direction);
      if (notifEnabled) {
        pushOsSignalNotification(direction, tf, confidence, reason);
      }
    },
    [notifEnabled, soundEnabled]
  );

  const settlePending = useCallback((closedCandle: { open: number; close: number }, now: number) => {
    setSignals((prev) => {
      let changed = false;
      const next = prev.map((sig) => {
        if (sig.result !== 'PENDING' || now < sig.settleAt) return sig;
        changed = true;
        if (closedCandle.close === closedCandle.open) {
          return { ...sig, result: 'DRAW' as const };
        }
        if (sig.direction === 'CALL') {
          return {
            ...sig,
            result: closedCandle.close > closedCandle.open ? ('WIN' as const) : ('LOSS' as const),
          };
        }
        return {
          ...sig,
          result: closedCandle.close < closedCandle.open ? ('WIN' as const) : ('LOSS' as const),
        };
      });
      return changed ? next : prev;
    });
  }, []);

  const handleToggleNotifications = useCallback(async () => {
    const res = await requestSignalNotificationPermission();
    if (res === 'granted') {
      setNotifEnabled(true);
      setCaptureError(null);
    } else if (res === 'unsupported') {
      setCaptureError('Is browser me OS notification support nahi hai — Sound aur Vibration chalu rahenge.');
    } else {
      setNotifEnabled(false);
      setCaptureError('Notification permission blocked hai. Browser settings me allow karein.');
    }
  }, []);

  // 1. Live Screen Capture (Primary)
  const startScreenScan = useCallback(async () => {
    stopCapture();
    setCaptureError(null);
    setPipMessage(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setCaptureError(
        'Is Android browser me direct Screen Share support nahi hai. Niche "Camera Scan" ya "Recording / Photo" se apna binary chart scan karein.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 10, max: 15 } },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', () => {
        stopCapture();
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setSourceMode('screen');
      setScanning(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCaptureError(`Screen capture start nahi hua (${msg}). Camera ya Recording upload try karein.`);
    }
  }, [stopCapture]);

  // 2. Rear Camera Scan (Works on every Android phone & Huawei!)
  const startCameraScan = useCallback(async () => {
    stopCapture();
    setCaptureError(null);
    setPipMessage(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCaptureError('Camera access uplabdh nahi hai. Recording / Photo upload use karein.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setSourceMode('camera');
      setScanning(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCaptureError(`Camera permission nahi mili (${msg}). Settings me camera allow karein.`);
    }
  }, [stopCapture]);

  // 3. Upload saved Screen Recording or Screenshot
  const handleFileUpload = useCallback(
    (file: File | null) => {
      if (!file) return;
      stopCapture();
      setCaptureError(null);
      setPipMessage(null);

      const url = URL.createObjectURL(file);
      uploadUrlRef.current = url;

      if (file.type.startsWith('image/')) {
        const img = new Image();
        img.onload = () => {
          imageRef.current = img;
          setUploadedType('image');
          setSourceMode('upload');
          setScanning(true);
          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.fillStyle = '#09101d';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          ctx.drawImage(img, (canvas.width - drawW) / 2, (canvas.height - drawH) / 2, drawW, drawH);

          const region = CROP_REGIONS[cropPreset];
          const scanned = scanCanvasForCandles(canvas, region);
          setDetectedCount(scanned.boxes.length);
          if (showBoxes) {
            drawBoxesAndRegion(ctx, canvas.width, canvas.height, scanned.boxes, region);
          }

          if (scanned.candles.length >= 2) {
            const c2 = scanned.candles[scanned.candles.length - 2];
            const c1 = scanned.candles[scanned.candles.length - 1];
            const res = evaluateTwoCandleWickReversal(c2, c1);
            setEvaluation(res);
            if (res.direction === 'CALL' || res.direction === 'PUT') {
              emitSignal(res.direction, res.confidence, res.reason, activeTf, 'Screenshot');
            }
          } else {
            setEvaluation({
              ...EMPTY_EVAL,
              reason: 'Candles clear nahi mili — Crop region badal kar dekhein',
            });
          }
        };
        img.src = url;
      } else if (file.type.startsWith('video/')) {
        setUploadedType('video');
        setSourceMode('upload');
        setScanning(true);
        if (videoRef.current) {
          videoRef.current.srcObject = null;
          videoRef.current.src = url;
          videoRef.current.loop = true;
          videoRef.current.play().catch(() => {});
        }
      } else {
        setCaptureError('Sirf MP4/WebM screen recording ya PNG/JPG screenshot upload karein.');
      }
    },
    [activeTf, cropPreset, emitSignal, showBoxes, stopCapture]
  );

  // Real-time Pixel-Reading & Auto-Timeframe Engine
  useEffect(() => {
    if (sourceMode === 'idle') return;

    const timer = window.setInterval(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const region = CROP_REGIONS[cropPreset];

      if (sourceMode === 'upload' && uploadedType === 'image' && imageRef.current) {
        const img = imageRef.current;
        ctx.fillStyle = '#09101d';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        ctx.drawImage(img, (canvas.width - drawW) / 2, (canvas.height - drawH) / 2, drawW, drawH);
        const scanned = scanCanvasForCandles(canvas, region);
        setDetectedCount(scanned.boxes.length);
        if (showBoxes) {
          drawBoxesAndRegion(ctx, canvas.width, canvas.height, scanned.boxes, region);
        }
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      ctx.fillStyle = '#09101d';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
      const drawW = video.videoWidth * scale;
      const drawH = video.videoHeight * scale;
      ctx.drawImage(video, (canvas.width - drawW) / 2, (canvas.height - drawH) / 2, drawW, drawH);

      const scanned = scanCanvasForCandles(canvas, region);
      setDetectedCount(scanned.boxes.length);

      if (showBoxes) {
        drawBoxesAndRegion(ctx, canvas.width, canvas.height, scanned.boxes, region);
      }

      if (!scanning || scanned.candles.length < 3) {
        if (scanned.candles.length < 3) {
          setEvaluation({
            ...EMPTY_EVAL,
            reason: 'Chart candles dhundh raha hai… Crop frame set karein',
          });
        }
        return;
      }

      const now = Date.now();
      const observed = trackerRef.current.observe(scanned.candles, now);
      if (observed.detected && observed.detected !== autoDetectedTf) {
        setAutoDetectedTf(observed.detected);
      }

      const effectiveTf =
        tfSelection === 'auto' ? observed.detected ?? autoDetectedTf ?? '1m' : tfSelection;
      const tfMs = TIMEFRAME_SECONDS[effectiveTf] * 1000;

      // Update countdown synchronized to observed candle birth or clock boundary
      const elapsed =
        tfSelection === 'auto' && observed.detected
          ? (now - trackerRef.current.getLastBirthTime()) % tfMs
          : now % tfMs;
      const remMs = Math.max(0, tfMs - elapsed);
      setRemainingSec(Math.ceil(remMs / 1000));
      setProgressRatio(remMs / tfMs);

      const closedPrev = scanned.candles[scanned.candles.length - 3];
      const closedLast = scanned.candles[scanned.candles.length - 2];

      // Always keep live rule check updated cleanly
      const liveEval = evaluateTwoCandleWickReversal(closedPrev, closedLast);
      setEvaluation(liveEval);

      // Non-repainting candle-close trigger: either visual new candle birth OR timeframe boundary tick
      const barIndex = Math.floor(now / tfMs);
      const fallbackKey = `${sourceMode}:${effectiveTf}:${barIndex}`;
      const shouldConfirmClose =
        observed.newCandleClosed ||
        (tfSelection !== 'auto' && fallbackKey !== lastFallbackBarKeyRef.current);

      if (shouldConfirmClose) {
        lastFallbackBarKeyRef.current = fallbackKey;
        settlePending(closedLast, now);

        const sigHash = `${effectiveTf}:${closedPrev.color}:${closedLast.color}:${Math.round(closedLast.low)}:${Math.round(closedLast.high)}`;
        if (
          (liveEval.direction === 'CALL' || liveEval.direction === 'PUT') &&
          sigHash !== lastSignalSignatureRef.current
        ) {
          lastSignalSignatureRef.current = sigHash;
          const srcLabel =
            sourceMode === 'screen'
              ? 'Screen'
              : sourceMode === 'camera'
              ? 'Camera'
              : 'Video';
          emitSignal(liveEval.direction, liveEval.confidence, liveEval.reason, effectiveTf, srcLabel);
        }
      }
    }, 300);

    return () => window.clearInterval(timer);
  }, [
    autoDetectedTf,
    cropPreset,
    emitSignal,
    scanning,
    settlePending,
    showBoxes,
    sourceMode,
    tfSelection,
    uploadedType,
  ]);

  // Keep Picture-in-Picture offscreen canvas fresh
  useEffect(() => {
    if (!pipCanvasRef.current) return;
    drawPipHudFrame(pipCanvasRef.current, {
      scanning: sourceMode !== 'idle' && scanning,
      timeframeLabel: timeframeBadge,
      signalDirection: evaluation.direction,
      signalReason: evaluation.reason,
      confidence: evaluation.confidence,
      remainingSeconds: remainingSec,
      progressRatio,
      signals,
    });
  }, [
    evaluation.confidence,
    evaluation.direction,
    evaluation.reason,
    progressRatio,
    remainingSec,
    scanning,
    signals,
    sourceMode,
    timeframeBadge,
  ]);

  const handleTogglePip = useCallback(async () => {
    setPipMessage(null);
    if (document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
        setPipActive(false);
      } catch {
        // Ignore
      }
      return;
    }

    if (!isPictureInPictureSupported()) {
      setPipMessage(
        'Is browser me OS floating popup supported nahi hai. Alert bell on rakhein — signal aate hi sound + vibration notification milega.'
      );
      return;
    }

    const pCanvas = pipCanvasRef.current;
    const pVideo = pipVideoRef.current;
    if (!pCanvas || !pVideo) return;

    try {
      drawPipHudFrame(pCanvas, {
        scanning: sourceMode !== 'idle' && scanning,
        timeframeLabel: timeframeBadge,
        signalDirection: evaluation.direction,
        signalReason: evaluation.reason,
        confidence: evaluation.confidence,
        remainingSeconds: remainingSec,
        progressRatio,
        signals,
      });
      const stream = pCanvas.captureStream(5);
      pVideo.srcObject = stream;
      await pVideo.play();
      await pVideo.requestPictureInPicture();
      setPipActive(true);
      pVideo.addEventListener('leavepictureinpicture', () => setPipActive(false), { once: true });
    } catch {
      setPipMessage('Floating popup open nahi hua — Alert bell on rakhein taaki signal notification turant mile.');
    }
  }, [
    evaluation.confidence,
    evaluation.direction,
    evaluation.reason,
    progressRatio,
    remainingSec,
    scanning,
    signals,
    sourceMode,
    timeframeBadge,
  ]);

  const handleResetStats = () => {
    setSignals([]);
    try {
      localStorage.removeItem(STORAGE_SIGNALS_KEY);
    } catch {
      // Ignore
    }
  };

  const cycleTimeframe = () => {
    const all: TimeframeSelection[] = ['auto', ...BINARY_TIMEFRAMES];
    const idx = all.indexOf(tfSelection);
    setTfSelection(all[(idx + 1) % all.length]);
  };

  const { checks } = evaluation;

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      {/* Hidden capture & PiP elements */}
      <video ref={videoRef} playsInline muted className="hidden" aria-hidden="true" />
      <canvas ref={pipCanvasRef} width={440} height={260} className="hidden" aria-hidden="true" />
      <video ref={pipVideoRef} playsInline muted className="hidden" aria-hidden="true" />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          handleFileUpload(file);
          e.target.value = '';
        }}
      />

      {/* Live On-The-Spot Signal Popup Toast */}
      {alertBanner && (
        <div
          role="alert"
          aria-live="assertive"
          className={`fixed inset-x-3 top-[72px] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-2xl backdrop-blur-md ${
            alertBanner.direction === 'CALL'
              ? 'border-emerald-300/60 bg-emerald-700/95 text-white'
              : 'border-red-300/60 bg-red-700/95 text-white'
          }`}
        >
          <div className="min-w-0">
            <div className="font-mono-tabular text-[11px] font-bold tracking-[0.06em] text-white/85">
              LIVE SIGNAL · {alertBanner.timeframe} · {alertBanner.confidence}%
            </div>
            <div className="mt-0.5 text-xl font-extrabold leading-tight">
              {alertBanner.direction === 'CALL' ? 'UP / CALL ↑' : 'DOWN / PUT ↓'}
            </div>
            <div className="truncate text-xs text-white/85">{alertBanner.reason}</div>
          </div>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            aria-label="Close signal alert"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Top Bar — 3 zones */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-4 sm:gap-8 sm:px-5">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('scanner');
            }}
            className="whitespace-nowrap shrink-0 text-[16px] font-bold tracking-tight text-white sm:text-[17px]"
          >
            CandleSense AI
          </a>

          <nav className="flex items-center gap-5 text-sm font-medium sm:gap-6" aria-label="Main navigation">
            <button
              type="button"
              onClick={() => setActiveTab('scanner')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                activeTab === 'scanner'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Scanner
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                activeTab === 'history'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              History
            </button>
          </nav>

          <button
            type="button"
            onClick={handleTogglePip}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
              pipActive
                ? 'bg-sky-600 text-white hover:bg-sky-500'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
            {pipActive ? 'Popup On' : 'Float Popup'}
          </button>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-[1200px] px-4 py-5 sm:px-5 sm:py-6">
        {activeTab === 'scanner' && (
          <div className="space-y-4">
            {/* Android-First Action Bar */}
            <section className="rounded-2xl border border-slate-800 bg-[#0c1322] p-3.5 sm:p-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.3fr_1fr_1fr]">
                <button
                  type="button"
                  onClick={startScreenScan}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors ${
                    sourceMode === 'screen'
                      ? 'border-emerald-400/60 bg-emerald-600 text-white'
                      : 'border-emerald-500/40 bg-emerald-600/20 text-emerald-100 hover:bg-emerald-600/35'
                  }`}
                >
                  <MonitorUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Start Screen Scan
                </button>

                <button
                  type="button"
                  onClick={startCameraScan}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors ${
                    sourceMode === 'camera'
                      ? 'border-sky-400/60 bg-sky-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800'
                  }`}
                >
                  <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Camera Scan
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors ${
                    sourceMode === 'upload'
                      ? 'border-amber-400/60 bg-amber-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800'
                  }`}
                >
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Recording / Photo
                </button>
              </div>

              {/* Binary Expiry Timeframe Strip (Scrollable on Android) */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-800/80 pt-3">
                <div className="flex max-w-full items-center gap-1 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setTfSelection('auto')}
                    className={`font-mono-tabular shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      tfSelection === 'auto'
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {autoDetectedTf ? `Auto (${autoDetectedTf})` : 'Auto'}
                  </button>
                  {BINARY_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTfSelection(tf)}
                      className={`font-mono-tabular shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        tfSelection === tf
                          ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>

                {/* Essential Controls Only */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleNotifications}
                    aria-label="Enable OS signal notifications"
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      notifEnabled
                        ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {notifEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                    <span>{notifEnabled ? 'Alerts On' : 'Alerts'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSoundEnabled((s) => !s)}
                    aria-label={soundEnabled ? 'Mute sound alerts' : 'Enable sound alerts'}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-slate-200 hover:bg-slate-800"
                  >
                    {soundEnabled ? <Volume2 className="h-4 w-4 text-emerald-300" /> : <VolumeX className="h-4 w-4 text-slate-500" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBoxes((v) => !v)}
                    aria-label="Toggle detected candle boxes"
                    className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
                      showBoxes
                        ? 'border-sky-400/45 bg-sky-500/15 text-sky-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    <span className="font-mono-tabular">{detectedCount}</span>
                  </button>

                  {sourceMode !== 'idle' && (
                    <button
                      type="button"
                      onClick={stopCapture}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-400/40 bg-red-500/15 px-2.5 text-xs font-semibold text-red-200 hover:bg-red-500/25"
                    >
                      <Square className="h-3 w-3" />
                      Stop
                    </button>
                  )}
                </div>
              </div>

              {/* Crop preset row only shown while scanning live */}
              {sourceMode !== 'idle' && (
                <div className="mt-2.5 flex items-center gap-2 border-t border-slate-800/80 pt-2.5 text-xs">
                  <span className="text-slate-400">Scan Area:</span>
                  {(['full', 'center', 'right'] as CropPreset[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setCropPreset(p)}
                      className={`rounded-md px-2.5 py-1 font-medium capitalize transition-colors ${
                        cropPreset === p
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                  <span className="font-mono-tabular ml-auto text-[11px] text-slate-400">
                    {timeframeBadge}
                  </span>
                </div>
              )}

              {captureError && (
                <div className="mt-3 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
                  {captureError}
                </div>
              )}
              {pipMessage && (
                <div className="mt-3 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-sky-100">
                  {pipMessage}
                </div>
              )}
            </section>

            {/* Live Chart Capture Viewport */}
            <div
              ref={stageRef}
              className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#09101d]"
            >
              <canvas
                ref={canvasRef}
                width={1200}
                height={520}
                className={`block h-[340px] w-full object-contain sm:h-[460px] ${
                  sourceMode === 'idle' ? 'opacity-20' : 'opacity-100'
                }`}
                aria-label="Live binary chart scan canvas"
              />

              {/* Clean Empty State when no live stream is active yet */}
              {sourceMode === 'idle' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                  <MonitorUp className="h-10 w-10 text-emerald-400" aria-hidden="true" />
                  <h1 className="mt-3 text-lg font-bold text-white sm:text-xl">
                    Binary Chart Scanner Ready
                  </h1>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-300 sm:text-sm">
                    Upar <strong>Start Screen Scan</strong> dabayein (ya Android phone ke liye{' '}
                    <strong>Camera Scan</strong> / <strong>Recording</strong>). Chart load hote hi running candle ka timeframe auto-detect hoga aur 2-candle wick reversal signal popup/notification turant aayega.
                  </p>
                </div>
              )}

              {/* Live Draggable HUD only while scanning */}
              {sourceMode !== 'idle' && (
                <FloatingOverlayHUD
                  enabled={true}
                  scanning={scanning}
                  timeframe={timeframeBadge}
                  signalDirection={evaluation.direction}
                  signalReason={evaluation.reason}
                  confidence={evaluation.confidence}
                  pulseKey={pulseKey}
                  signals={signals}
                  remainingSeconds={remainingSec}
                  progressRatio={progressRatio}
                  containerRef={stageRef}
                  onToggleScanning={() => setScanning((s) => !s)}
                  onSwitchTimeframe={cycleTimeframe}
                  onOpenPip={handleTogglePip}
                  pipActive={pipActive}
                />
              )}
            </div>

            {/* Compact Live Rule Verification (only shown while live chart is loaded) */}
            {sourceMode !== 'idle' && (
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
                  <div className="mb-2 text-xs font-semibold text-emerald-300">
                    Bullish · UP / CALL Check
                  </div>
                  <ul className="font-mono-tabular space-y-1 text-xs">
                    <RuleRow label="C-2 RED" pass={checks.c2Red} />
                    <RuleRow
                      label={`C-2 lower wick (${(checks.c2LowerRatio * 100).toFixed(0)}%)`}
                      pass={checks.c2LowerWick}
                    />
                    <RuleRow label="C-1 RED" pass={checks.c1Red} />
                    <RuleRow
                      label={`C-1 lower wick (${(checks.c1LowerRatio * 100).toFixed(0)}%)`}
                      pass={checks.c1LowerWick}
                    />
                    <RuleRow label="low[-2] > low[-1]" pass={checks.decreasingLows} />
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
                  <div className="mb-2 text-xs font-semibold text-red-300">
                    Bearish · DOWN / PUT Check
                  </div>
                  <ul className="font-mono-tabular space-y-1 text-xs">
                    <RuleRow label="C-2 GREEN" pass={checks.c2Green} />
                    <RuleRow
                      label={`C-2 upper wick (${(checks.c2UpperRatio * 100).toFixed(0)}%)`}
                      pass={checks.c2UpperWick}
                    />
                    <RuleRow label="C-1 GREEN" pass={checks.c1Green} />
                    <RuleRow
                      label={`C-1 upper wick (${(checks.c1UpperRatio * 100).toFixed(0)}%)`}
                      pass={checks.c1UpperWick}
                    />
                    <RuleRow label="high[-2] < high[-1]" pass={checks.increasingHighs} />
                  </ul>
                </div>
              </section>
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <SignalsLogView lang="hi" signals={signals} onResetStats={handleResetStats} />
        )}
      </main>

      <footer className="mt-8 border-t border-slate-800/80 py-5">
        <div className="mx-auto max-w-[1200px] px-4 text-center text-xs text-slate-400">
          Educational signal tool only. Binary options trading involves high risk. No profit is guaranteed.
        </div>
      </footer>
    </div>
  );
}

function RuleRow({ label, pass }: { label: string; pass: boolean }) {
  return (
    <li className="flex items-center justify-between gap-2 text-slate-300">
      <span>{label}</span>
      <span className={pass ? 'font-semibold text-emerald-300' : 'text-slate-500'}>
        {pass ? 'PASS' : '—'}
      </span>
    </li>
  );
}
