import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  ClipboardPaste,
  MonitorUp,
  PictureInPicture2,
  ScanSearch,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AndroidApkView } from './components/AndroidApkView';
import { FloatingOverlayHUD } from './components/FloatingOverlayHUD';
import { SignalsLogView } from './components/SignalsLogView';
import {
  playSignalAlert,
  pushOsSignalNotification,
  requestSignalNotificationPermission,
  triggerHapticVibration,
} from './lib/audioAlert';
import {
  drawPipHudFrame,
  isDocumentPipSupported,
  isPictureInPictureSupported,
  mountDocPipWindow,
  updateDocPipWindow,
  type DocPipElements,
  type PipHudSnapshot,
} from './lib/pipPopup';
import {
  BINARY_TIMEFRAMES,
  CandleTimeframeTracker,
  evaluateMultiStrategy,
  getEntryWindowSeconds,
  scanCanvasForCandles,
  TIMEFRAME_SECONDS,
  type DetectedBox,
  type EntryWindowPhase,
  type ScanRegion,
  type SignalRecord,
  type StrategyEvaluation,
  type Timeframe,
  type TimeframeSelection,
} from './lib/strategy';

type AppTab = 'scanner' | 'history' | 'apk';
type SourceMode = 'idle' | 'screen' | 'camera' | 'upload';
type CropPreset = 'portrait' | 'landscape' | 'full';

const STORAGE_SIGNALS_KEY = 'candlesense_live_binary_signals_v3';
const STORAGE_PAIR_KEY = 'candlesense_pair_label_v1';

const CROP_LABELS: Record<CropPreset, string> = {
  portrait: 'Portrait',
  landscape: 'Landscape',
  full: 'Full',
};

const CROP_ORDER: CropPreset[] = ['portrait', 'landscape', 'full'];

/**
 * Tailored scan regions:
 * - `portrait`: Pocket Option / Quotex mobile app (skips top header, bottom BUY/SELL bar, right axis)
 * - `landscape`: Desktop/tablet web chart
 * - `full`: Full chart frame
 */
const CROP_REGIONS: Record<CropPreset, ScanRegion> = {
  portrait: { left: 0.01, top: 0.19, width: 0.84, height: 0.53 },
  landscape: { left: 0.06, top: 0.12, width: 0.80, height: 0.72 },
  full: { left: 0.02, top: 0.08, width: 0.90, height: 0.82 },
};

function formatMMSS(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface DocPipApi {
  requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
}

const EMPTY_EVAL: StrategyEvaluation = {
  direction: 'WAIT',
  confidence: 0,
  strategyName: 'Scanning',
  reason: 'Waiting for chart candles…',
  votes: [],
  callScore: 0,
  putScore: 0,
  conflict: false,
  marketRegime: 'RANGING',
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

function sizeCanvasToSource(canvas: HTMLCanvasElement, srcW: number, srcH: number) {
  if (srcW <= 0 || srcH <= 0) return;
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const targetW = Math.max(120, Math.round(srcW * scale));
  const targetH = Math.max(120, Math.round(srcH * scale));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
}

function drawBoxesAndRegion(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  boxes: DetectedBox[],
  region: ScanRegion
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
  ctx.setLineDash([8, 5]);
  ctx.lineWidth = 2;
  ctx.strokeRect(
    width * region.left,
    height * region.top,
    width * region.width,
    height * region.height
  );
  ctx.setLineDash([]);

  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i];
    const isTarget = i >= boxes.length - 3 && i <= boxes.length - 2;
    ctx.strokeStyle = isTarget ? '#facc15' : 'rgba(56, 189, 248, 0.75)';
    ctx.lineWidth = isTarget ? 2.5 : 1.25;
    ctx.strokeRect(box.x, box.topY, box.width, Math.max(2, box.bottomY - box.topY));
    ctx.fillStyle =
      box.color === 'green' ? 'rgba(16, 185, 129, 0.18)' : 'rgba(239, 68, 68, 0.18)';
    ctx.fillRect(box.x, box.bodyTopY, box.width, Math.max(2, box.bodyBottomY - box.bodyTopY));
  }
  ctx.restore();
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('scanner');
  const [sourceMode, setSourceMode] = useState<SourceMode>('idle');
  const [cropPreset, setCropPreset] = useState<CropPreset>('portrait');
  const [tfSelection, setTfSelection] = useState<TimeframeSelection>('1m');
  const [autoDetectedTf, setAutoDetectedTf] = useState<Timeframe | null>(null);
  const [detectedTheme, setDetectedTheme] = useState<'light' | 'dark'>('light');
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
  const [greenCount, setGreenCount] = useState(0);
  const [redCount, setRedCount] = useState(0);
  const [pairLabel, setPairLabel] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_PAIR_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [uploadedType, setUploadedType] = useState<'video' | 'image' | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const [autoPasteEnabled, setAutoPasteEnabled] = useState(false);
  const [isAndroidDevice] = useState(() =>
    typeof navigator !== 'undefined' ? /Android/i.test(navigator.userAgent) : false
  );
  const lastClipSigRef = useRef<string>('');

  // Strict Pocket Option entry window state
  const [entryPhase, setEntryPhase] = useState<EntryWindowPhase>('ENTRY_OPEN');
  const [entrySecondsLeft, setEntrySecondsLeft] = useState(30);
  const [candleSecondsLeft, setCandleSecondsLeft] = useState(60);
  const [progressRatio, setProgressRatio] = useState(1);

  const [alertBanner, setAlertBanner] = useState<{
    direction: 'CALL' | 'PUT';
    timeframe: Timeframe;
    strategyName: string;
    confidence: number;
    reason: string;
  } | null>(null);

  const [evaluation, setEvaluation] = useState<StrategyEvaluation>(EMPTY_EVAL);
  const [signals, setSignals] = useState<SignalRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SIGNALS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore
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
  const docPipWinRef = useRef<Window | null>(null);
  const docPipElsRef = useRef<DocPipElements | null>(null);
  const trackerRef = useRef<CandleTimeframeTracker>(new CandleTimeframeTracker());

  // Always holds latest callbacks for MediaSession & Document PiP button handlers
  const pipActionsRef = useRef<{
    setScanning: (v: boolean) => void;
    toggleScanning: () => void;
    cycleCrop: () => void;
    cycleTimeframe: () => void;
  }>({
    setScanning: () => {},
    toggleScanning: () => {},
    cycleCrop: () => {},
    cycleTimeframe: () => {},
  });

  // Tracks the locked bar index so a signal fires ONCE inside the valid entry window and clears on cutoff/next bar
  const emittedBarKeyRef = useRef<string | null>(null);
  const lastActiveBarKeyRef = useRef<string | null>(null);
  const latestSignalDirRef = useRef<'CALL' | 'PUT' | 'WAIT'>('WAIT');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SIGNALS_KEY, JSON.stringify(signals.slice(0, 100)));
    } catch {
      // Ignore
    }
  }, [signals]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PAIR_KEY, pairLabel);
    } catch {
      // Ignore
    }
  }, [pairLabel]);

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
    emittedBarKeyRef.current = null;
    lastActiveBarKeyRef.current = null;
    latestSignalDirRef.current = 'WAIT';
    setUploadedType(null);
    setDetectedCount(0);
    setGreenCount(0);
    setRedCount(0);
    setAutoDetectedTf(null);
    setSourceMode('idle');
    setAlertBanner(null);
    setEvaluation(EMPTY_EVAL);
  }, []);

  useEffect(() => {
    return () => stopCapture();
  }, [stopCapture]);

  const emitSignal = useCallback(
    (
      direction: 'CALL' | 'PUT',
      strategyName: string,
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
        strategyName,
        direction,
        confidence,
        reason,
        settleAt: now + TIMEFRAME_SECONDS[tf] * 1000,
        result: 'PENDING',
      };
      setSignals((prev) => [record, ...prev].slice(0, 100));
      setPulseKey((k) => k + 1);
      setAlertBanner({ direction, timeframe: tf, strategyName, confidence, reason });
      latestSignalDirRef.current = direction;

      if (soundEnabled) playSignalAlert(direction);
      triggerHapticVibration(direction);
      if (notifEnabled) {
        pushOsSignalNotification(direction, tf, confidence, `${strategyName}: ${reason}`);
      }
    },
    [notifEnabled, soundEnabled]
  );

  const settlePending = useCallback(
    (closedCandle: { open: number; close: number }, candleCount: number, now: number) => {
      // Guard against bogus losses from noisy/partial frames (require >= 6 detected candles)
      if (candleCount < 6) return;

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
    },
    []
  );

  const handleToggleNotifications = useCallback(async () => {
    const res = await requestSignalNotificationPermission();
    if (res === 'granted') {
      setNotifEnabled(true);
      setCaptureError(null);
    } else if (res === 'unsupported') {
      setCaptureError('OS notification unsupported — sound & vibration active.');
    } else {
      setNotifEnabled(false);
      setCaptureError('Notification permission blocked. Allow notifications in Android Chrome settings.');
    }
  }, []);

  // 1. Live Screen Capture (resilient checks + honest Android Chrome guidance)
  const startScreenScan = useCallback(async () => {
    stopCapture();
    setCaptureError(null);
    setPipMessage(null);

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isAndroid = /Android/i.test(ua);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setCaptureError(
        'Screen Share માટે HTTPS (secure connection) જરૂરી છે. કૃપા કરીને https:// લિંકથી સાઈટ ખોલો.'
      );
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      if (isAndroid) {
        setCaptureError(
          'Android Chrome પોતે વેબસાઈટ માટે Screen Share (getDisplayMedia) બ્લોક કરે છે — આ સાઈટનો બગ નથી. હમણાં માટે Camera Scan, Recording / Photo અપલોડ, અથવા Desktop Chrome/Edge/Firefox વાપરો. (Android પર Pocket Option ની ઉપર સીધી સ્ક્રીન કેપ્ચર ફક્ત નેટિવ Android APK / MediaProjection થી જ શક્ય છે.)'
        );
      } else {
        setCaptureError(
          'આ બ્રાઉઝર Direct Screen Share સપોર્ટ નથી કરતું. Desktop Chrome/Edge/Firefox, Camera Scan, અથવા Recording / Photo અપલોડ વાપરો.'
        );
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => stopCapture());
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (videoRef.current.videoHeight > videoRef.current.videoWidth) {
          setCropPreset('portrait');
        } else {
          setCropPreset('landscape');
        }
      }
      setSourceMode('screen');
      setScanning(true);
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err);
      if (errName === 'NotAllowedError') {
        setCaptureError('Screen Share પરમિશન રદ થઈ. ફરી પ્રયાસ કરો અથવા Camera Scan / Recording અપલોડ વાપરો.');
      } else if (errName === 'NotSupportedError' || isAndroid) {
        setCaptureError(
          `આ Android બ્રાઉઝર Screen Share નથી આપતું (${msg}). Camera Scan, Recording / Photo અપલોડ, અથવા Desktop Chrome/Edge/Firefox વાપરો.`
        );
      } else {
        setCaptureError(`Screen capture નિષ્ફળ (${msg}). Camera Scan અથવા Recording / Photo અપલોડ વાપરો.`);
      }
    }
  }, [stopCapture]);

  // 2. Rear Camera Scan
  const startCameraScan = useCallback(async () => {
    stopCapture();
    setCaptureError(null);
    setPipMessage(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCaptureError('Camera access unavailable.');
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
        setCropPreset('full');
      }
      setSourceMode('camera');
      setScanning(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCaptureError(`Camera permission denied (${msg}).`);
    }
  }, [stopCapture]);

  // 3. Screenshot or Screen-Recording Upload (instant real analysis on Pocket Option screenshots!)
  const analyzeStaticImage = useCallback(
    (img: HTMLImageElement, preset: CropPreset, fireAlert = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      sizeCanvasToSource(canvas, img.naturalWidth, img.naturalHeight);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const region = CROP_REGIONS[preset];
      const scanned = scanCanvasForCandles(canvas, region);
      const greens = scanned.candles.filter((c) => c.close >= c.open).length;
      const reds = scanned.candles.length - greens;
      setDetectedTheme(scanned.theme);
      setDetectedCount(scanned.boxes.length);
      setGreenCount(greens);
      setRedCount(reds);

      if (showBoxes) {
        drawBoxesAndRegion(ctx, canvas.width, canvas.height, scanned.boxes, region);
      }

      if (scanned.candles.length >= 3) {
        const res = evaluateMultiStrategy(scanned.candles);
        setEvaluation(res);
        if (fireAlert && (res.direction === 'CALL' || res.direction === 'PUT')) {
          emitSignal(res.direction, res.strategyName, res.confidence, res.reason, activeTf, 'Screenshot');
        }
      } else {
        setEvaluation({
          ...EMPTY_EVAL,
          reason: 'ચાર્ટમાં ઓછી કેન્ડલ દેખાય છે — Area બદલીને જુઓ',
        });
      }
    },
    [activeTf, emitSignal, showBoxes]
  );

  const handleFileUpload = useCallback(
    (file: File | null, sourceLabel: 'upload' | 'paste' = 'upload') => {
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
          const autoPreset: CropPreset =
            img.naturalHeight > img.naturalWidth ? 'portrait' : 'landscape';
          setCropPreset(autoPreset);
          setUploadedType('image');
          setSourceMode('upload');
          setScanning(true);
          window.setTimeout(() => analyzeStaticImage(img, autoPreset, true), 50);
          if (sourceLabel === 'paste') {
            setPipMessage('Screenshot તરત સ્કેન થઈ ગયો!');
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
          videoRef.current.onloadedmetadata = () => {
            if (!videoRef.current) return;
            setCropPreset(
              videoRef.current.videoHeight > videoRef.current.videoWidth
                ? 'portrait'
                : 'landscape'
            );
          };
          videoRef.current.play().catch(() => {});
        }
      } else {
        setCaptureError('કૃપા કરીને PNG/JPG સ્ક્રીનશૉટ અથવા MP4/WebM સ્ક્રીન રેકોર્ડિંગ અપલોડ કરો.');
      }
    },
    [analyzeStaticImage, stopCapture]
  );

  // 4. Instant 1-Tap Clipboard Screenshot Scanner (works on Android Chrome with zero APK!)
  const handlePasteFromClipboard = useCallback(
    async (silent = false) => {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        if (!silent) {
          setCaptureError(
            'આ બ્રાઉઝરમાં 1-Tap Paste ઉપલબ્ધ નથી — કીબોર્ડમાંથી Paste કરો અથવા Recording / Photo બટનથી સ્ક્રીનશૉટ પસંદ કરો.'
          );
        }
        return;
      }

      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const sig = `${imgType}:${blob.size}`;
            if (silent && sig === lastClipSigRef.current) {
              return;
            }
            lastClipSigRef.current = sig;
            const ext = imgType.split('/')[1] || 'png';
            const file = new File([blob], `chart-paste.${ext}`, { type: imgType });
            handleFileUpload(file, 'paste');
            return;
          }
        }
        if (!silent) {
          setCaptureError(
            'ક્લિપબોર્ડમાં કોઈ સ્ક્રીનશૉટ નથી. Pocket Option માં સ્ક્રીનશૉટ લો → Copy દબાવો → અહીં Paste Chart દબાવો.'
          );
        }
      } catch {
        if (!silent) {
          setCaptureError(
            'Clipboard વાંચવાની પરમિશન મળી નથી. Chrome માં Allow Paste દબાવો અથવા Recording / Photo થી સ્ક્રીનશૉટ લો.'
          );
        }
      }
    },
    [handleFileUpload]
  );

  // Global paste event (Ctrl+V / Android keyboard paste)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleFileUpload(file, 'paste');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFileUpload]);

  // Optional Auto-Paste when returning from Pocket Option to CandleSense AI
  useEffect(() => {
    if (!autoPasteEnabled) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void handlePasteFromClipboard(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [autoPasteEnabled, handlePasteFromClipboard]);

  // Re-run analysis when user switches Scan Area preset on an uploaded screenshot
  useEffect(() => {
    if (sourceMode === 'upload' && uploadedType === 'image' && imageRef.current) {
      analyzeStaticImage(imageRef.current, cropPreset);
    }
  }, [analyzeStaticImage, cropPreset, sourceMode, uploadedType]);

  // Continuous live frame scanner + Pocket Option fixed-expiry entry-window scheduler
  useEffect(() => {
    if (sourceMode === 'idle') return;
    if (sourceMode === 'upload' && uploadedType === 'image') return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      sizeCanvasToSource(canvas, video.videoWidth, video.videoHeight);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      // Draw full native-aspect video frame (ZERO black letterboxing!)
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const region = CROP_REGIONS[cropPreset];
      const scanned = scanCanvasForCandles(canvas, region);
      const greens = scanned.candles.filter((c) => c.close >= c.open).length;
      const reds = scanned.candles.length - greens;
      setDetectedTheme(scanned.theme);
      setDetectedCount(scanned.boxes.length);
      setGreenCount(greens);
      setRedCount(reds);

      if (showBoxes) {
        drawBoxesAndRegion(ctx, canvas.width, canvas.height, scanned.boxes, region);
      }

      if (!scanning) return;

      const now = Date.now();
      const observed = trackerRef.current.observe(scanned.candles, now);
      if (observed.detected && observed.detected !== autoDetectedTf) {
        setAutoDetectedTf(observed.detected);
      }

      const effectiveTf: Timeframe =
        tfSelection === 'auto' ? observed.detected ?? autoDetectedTf ?? '1m' : tfSelection;
      const tfSec = TIMEFRAME_SECONDS[effectiveTf];
      const tfMs = tfSec * 1000;
      const entryWindowSec = getEntryWindowSeconds(effectiveTf);

      // Compute exact Pocket Option candle clock (synchronized to visual candle birth or clock boundary)
      const useVisualClock = tfSelection === 'auto' && observed.detected !== null;
      const elapsedMs = useVisualClock
        ? (now - trackerRef.current.getLastBirthTime()) % tfMs
        : now % tfMs;
      const elapsedSec = elapsedMs / 1000;
      const candleRemSec = Math.max(0, tfSec - elapsedSec);
      const entryRemSec = Math.max(0, entryWindowSec - elapsedSec);

      const phase: EntryWindowPhase = elapsedSec < entryWindowSec ? 'ENTRY_OPEN' : 'CUTOFF';
      setEntryPhase(phase);
      setCandleSecondsLeft(candleRemSec);
      setEntrySecondsLeft(entryRemSec);
      setProgressRatio(
        phase === 'ENTRY_OPEN'
          ? entryRemSec / entryWindowSec
          : candleRemSec / Math.max(1, tfSec - entryWindowSec)
      );

      const barKey = useVisualClock
        ? `${effectiveTf}:v:${Math.floor(trackerRef.current.getLastBirthTime() / 1000)}`
        : `${effectiveTf}:c:${Math.floor(now / tfMs)}`;

      // When a NEW candle starts, immediately clear the previous candle's signal!
      if (barKey !== lastActiveBarKeyRef.current) {
        lastActiveBarKeyRef.current = barKey;
        latestSignalDirRef.current = 'WAIT';
        setAlertBanner(null);

        if (scanned.candles.length >= 6) {
          const closedLast = scanned.candles[scanned.candles.length - 2];
          settlePending(closedLast, scanned.candles.length, now);
        }
      }

      // When past the Pocket Option 30s cutoff (second half of 1m candle), clear actionable banner immediately
      if (phase === 'CUTOFF') {
        setAlertBanner(null);
        latestSignalDirRef.current = 'WAIT';
      }

      if (scanned.candles.length < 4) {
        setEvaluation({
          ...EMPTY_EVAL,
          reason: `Chart candles dhundh raha hai (${scanned.candles.length} mila)… Scan Area check karein`,
        });
        return;
      }

      // Exclude the actively forming rightmost candle when evaluating strategies
      const closedCandles = scanned.candles.slice(0, -1);
      const evalResult = evaluateMultiStrategy(closedCandles);
      setEvaluation(evalResult);

      // Fire signal strictly ONCE inside the valid ENTRY_OPEN window (never late / never after cutoff!)
      if (
        phase === 'ENTRY_OPEN' &&
        (evalResult.direction === 'CALL' || evalResult.direction === 'PUT') &&
        emittedBarKeyRef.current !== barKey
      ) {
        emittedBarKeyRef.current = barKey;
        const srcLabel =
          sourceMode === 'screen' ? 'Screen' : sourceMode === 'camera' ? 'Camera' : 'Video';
        emitSignal(
          evalResult.direction,
          evalResult.strategyName,
          evalResult.confidence,
          evalResult.reason,
          effectiveTf,
          srcLabel
        );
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

  const cycleCrop = useCallback(() => {
    setCropPreset((prev) => CROP_ORDER[(CROP_ORDER.indexOf(prev) + 1) % CROP_ORDER.length]);
  }, []);

  const cycleTimeframe = useCallback(() => {
    const all: TimeframeSelection[] = ['auto', ...BINARY_TIMEFRAMES];
    setTfSelection((prev) => all[(all.indexOf(prev) + 1) % all.length]);
  }, []);

  // Keep latest callbacks accessible to MediaSession & Document PiP listeners
  pipActionsRef.current = {
    setScanning,
    toggleScanning: () => setScanning((s) => !s),
    cycleCrop,
    cycleTimeframe,
  };

  // Register Android Video PiP MediaSession action handlers once while active
  useEffect(() => {
    if (!pipActive || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const trySet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this browser
      }
    };
    trySet('play', () => pipActionsRef.current.setScanning(true));
    trySet('pause', () => pipActionsRef.current.setScanning(false));
    trySet('previoustrack', () => pipActionsRef.current.cycleCrop());
    trySet('nexttrack', () => pipActionsRef.current.cycleTimeframe());

    return () => {
      trySet('play', null);
      trySet('pause', null);
      trySet('previoustrack', null);
      trySet('nexttrack', null);
    };
  }, [pipActive]);

  // Build unified snapshot for both Video PiP canvas & Desktop Document PiP window
  const currentPipSnapshot: PipHudSnapshot = {
    sourceActive: sourceMode !== 'idle',
    scanning: sourceMode !== 'idle' && scanning,
    chartVisible: detectedCount >= 4,
    detectedCount,
    greenCount,
    redCount,
    theme: detectedTheme,
    marketRegime: evaluation.marketRegime,
    pairLabel: pairLabel.trim(),
    timeframeLabel: timeframeBadge,
    cropLabel: CROP_LABELS[cropPreset],
    entryPhase: sourceMode === 'idle' ? 'ENTRY_OPEN' : entryPhase,
    entrySecondsLeft,
    candleSecondsLeft,
    signalDirection: evaluation.direction,
    strategyName: evaluation.strategyName,
    signalReason: evaluation.reason,
    confidence: evaluation.confidence,
    progressRatio,
    signals,
  };

  // Keep Video PiP canvas, Document PiP window, and Android MediaSession metadata synced live
  useEffect(() => {
    if (pipCanvasRef.current) {
      drawPipHudFrame(pipCanvasRef.current, currentPipSnapshot);
    }
    if (docPipElsRef.current) {
      updateDocPipWindow(docPipElsRef.current, currentPipSnapshot);
    }
    if (pipActive && typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = currentPipSnapshot.scanning ? 'playing' : 'paused';
        if (typeof MediaMetadata !== 'undefined') {
          const titleBase = currentPipSnapshot.pairLabel
            ? `CandleSense · ${currentPipSnapshot.pairLabel}`
            : 'CandleSense AI';
          const statusPart = !currentPipSnapshot.sourceActive
            ? 'Idle'
            : !currentPipSnapshot.chartVisible
            ? `No Chart (${currentPipSnapshot.detectedCount} bars)`
            : currentPipSnapshot.entryPhase === 'CUTOFF'
            ? `Cutoff · Next ${formatMMSS(currentPipSnapshot.candleSecondsLeft)}`
            : currentPipSnapshot.signalDirection === 'WAIT'
            ? `Reading · ${currentPipSnapshot.detectedCount} bars (${currentPipSnapshot.greenCount}G/${currentPipSnapshot.redCount}R)`
            : `${currentPipSnapshot.signalDirection} ${Math.round(currentPipSnapshot.confidence)}%`;
          navigator.mediaSession.metadata = new MediaMetadata({
            title: titleBase,
            artist: statusPart,
            album: `${currentPipSnapshot.timeframeLabel} · Area: ${currentPipSnapshot.cropLabel}`,
          });
        }
      } catch {
        // Ignore MediaMetadata errors on older browsers
      }
    }
  });

  // Clean up any open Document PiP window on unmount
  useEffect(() => {
    return () => {
      if (docPipWinRef.current && !docPipWinRef.current.closed) {
        docPipWinRef.current.close();
      }
    };
  }, []);

  const handleTogglePip = useCallback(async () => {
    setPipMessage(null);

    // Close open Document PiP window if active
    if (docPipWinRef.current && !docPipWinRef.current.closed) {
      docPipWinRef.current.close();
      docPipWinRef.current = null;
      docPipElsRef.current = null;
      setPipActive(false);
      return;
    }

    // Close open Video PiP if active
    if (document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
        setPipActive(false);
      } catch {
        // Ignore
      }
      return;
    }

    // 1. Desktop Chrome/Edge interactive Document PiP (real clickable HTML controls!)
    if (isDocumentPipSupported()) {
      try {
        const docPip = (window as unknown as { documentPictureInPicture: DocPipApi })
          .documentPictureInPicture;
        const pipWin = await docPip.requestWindow({ width: 350, height: 295 });
        docPipWinRef.current = pipWin;
        const els = mountDocPipWindow(pipWin, {
          onToggleScanning: () => pipActionsRef.current.toggleScanning(),
          onCycleCrop: () => pipActionsRef.current.cycleCrop(),
          onCycleTimeframe: () => pipActionsRef.current.cycleTimeframe(),
        });
        docPipElsRef.current = els;
        updateDocPipWindow(els, currentPipSnapshot);
        setPipActive(true);
        pipWin.addEventListener(
          'pagehide',
          () => {
            docPipWinRef.current = null;
            docPipElsRef.current = null;
            setPipActive(false);
          },
          { once: true }
        );
        return;
      } catch {
        // Fall through to Video PiP + MediaSession
      }
    }

    // 2. Android Chrome Video PiP + MediaSession hardware buttons (|<< Area, Play/Pause, >>| TF)
    if (!isPictureInPictureSupported()) {
      setPipMessage(
        'આ બ્રાઉઝરમાં Floating PiP સપોર્ટ નથી. લાઈવ અલર્ટ માટે ઉપરથી Alerts (sound + vibration) ચાલુ કરો.'
      );
      return;
    }

    const pCanvas = pipCanvasRef.current;
    const pVideo = pipVideoRef.current;
    if (!pCanvas || !pVideo) return;

    try {
      drawPipHudFrame(pCanvas, currentPipSnapshot);
      const stream = pCanvas.captureStream(5);
      pVideo.srcObject = stream;
      await pVideo.play();
      await pVideo.requestPictureInPicture();
      setPipActive(true);
      setPipMessage(
        'Popup ખુલી ગયું! પોપઅપ પર |<< થી Scan Area, Play/Pause થી Scan અને >>| થી Timeframe Chrome ખોલ્યા વગર બદલો.'
      );
      pVideo.addEventListener('leavepictureinpicture', () => setPipActive(false), { once: true });
    } catch {
      setPipMessage('Popup બ્લોક થયું. લાઈવ sound + vibration માટે Alerts ચાલુ કરો.');
    }
  }, [currentPipSnapshot]);

  const handleResetStats = () => {
    setSignals([]);
    try {
      localStorage.removeItem(STORAGE_SIGNALS_KEY);
    } catch {
      // Ignore
    }
  };

  const activeEntrySec = getEntryWindowSeconds(activeTf);

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      {/* Hidden capture & PiP media nodes */}
      <video ref={videoRef} playsInline muted className="hidden" aria-hidden="true" />
      <canvas ref={pipCanvasRef} width={440} height={260} className="hidden" aria-hidden="true" />
      <video ref={pipVideoRef} playsInline muted className="hidden" aria-hidden="true" />
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          handleFileUpload(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />

      {/* Instant In-App Signal Alert Popup */}
      {alertBanner && (
        <div
          role="alert"
          aria-live="assertive"
          className={`fixed inset-x-3 top-[72px] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-2xl backdrop-blur-md ${
            alertBanner.direction === 'CALL'
              ? 'border-emerald-300/65 bg-emerald-700/95 text-white'
              : 'border-red-300/65 bg-red-700/95 text-white'
          }`}
        >
          <div className="min-w-0">
            <div className="font-mono-tabular text-[11px] font-bold tracking-[0.05em] text-white/85">
              {alertBanner.strategyName} · {alertBanner.timeframe} · {alertBanner.confidence}%
            </div>
            <div className="mt-0.5 text-xl font-extrabold leading-tight">
              {alertBanner.direction === 'CALL' ? 'UP / CALL ↑' : 'DOWN / PUT ↓'}
            </div>
            <div className="truncate text-xs text-white/90">{alertBanner.reason}</div>
          </div>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            aria-label="Dismiss signal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Top Bar — 3 clean zones */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-2 px-3 sm:gap-8 sm:px-5">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('scanner');
            }}
            className="whitespace-nowrap shrink-0 text-[15px] font-bold tracking-tight text-white sm:text-[17px]"
          >
            CandleSense AI
          </a>

          <nav className="flex items-center gap-3 text-[13px] font-medium sm:gap-6 sm:text-sm" aria-label="Primary">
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
            <button
              type="button"
              onClick={() => setActiveTab('apk')}
              className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                activeTab === 'apk'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              APK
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

      <main id="top" className="mx-auto max-w-[1160px] px-4 py-5 sm:px-5 sm:py-6">
        {activeTab === 'scanner' && (
          <div className="space-y-4">
            {/* Compact Android-First Controls Card */}
            <section className="rounded-2xl border border-slate-800 bg-[#0c1322] p-3.5 sm:p-4">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => void handlePasteFromClipboard(false)}
                  className="flex min-h-[50px] items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-600 px-3 text-sm font-bold text-white transition-colors hover:bg-emerald-500"
                >
                  <ClipboardPaste className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Paste Chart</span>
                </button>

                <button
                  type="button"
                  onClick={startCameraScan}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                    sourceMode === 'camera'
                      ? 'border-sky-400/60 bg-sky-600 text-white'
                      : 'border-sky-500/40 bg-sky-600/20 text-sky-100 hover:bg-sky-600/35'
                  }`}
                >
                  <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Camera Scan</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                    sourceMode === 'upload'
                      ? 'border-amber-400/60 bg-amber-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800'
                  }`}
                >
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Video / Photo</span>
                </button>

                <button
                  type="button"
                  onClick={startScreenScan}
                  className={`flex min-h-[50px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                    sourceMode === 'screen'
                      ? 'border-emerald-400/60 bg-emerald-600 text-white'
                      : isAndroidDevice
                      ? 'border-slate-800 bg-slate-950/70 text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                      : 'border-emerald-500/40 bg-emerald-600/20 text-emerald-100 hover:bg-emerald-600/35'
                  }`}
                >
                  <MonitorUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{isAndroidDevice ? 'Screen (PC)' : 'Start Screen Scan'}</span>
                </button>
              </div>

              {/* Quick Android 1-Tap Helper Row */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-300">
                <span>
                  ફોનમાં સૌથી ઝડપી રીત: Pocket Option નો સ્ક્રીનશૉટ લઈ <strong>Copy</strong> કરો → <strong>Paste Chart</strong> દબાવો (1 સેકન્ડમાં લાઈવ રિઝલ્ટ!).
                </span>
                <button
                  type="button"
                  onClick={() => setAutoPasteEnabled((v) => !v)}
                  className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    autoPasteEnabled
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                  }`}
                >
                  {autoPasteEnabled ? 'Auto-Paste: ON' : 'Auto-Paste: OFF'}
                </button>
              </div>

              {/* Binary Expiry Selector */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-800/80 pt-3">
                <div className="flex max-w-full items-center gap-1 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setTfSelection('auto')}
                    className={`font-mono-tabular shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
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

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleNotifications}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
                      notifEnabled
                        ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    {notifEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                    <span>{notifEnabled ? 'Alerts On' : 'Alerts'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSoundEnabled((s) => !s)}
                    aria-label="Toggle alert sound"
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-slate-200"
                  >
                    {soundEnabled ? <Volume2 className="h-4 w-4 text-emerald-300" /> : <VolumeX className="h-4 w-4 text-slate-500" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBoxes((v) => !v)}
                    aria-label="Toggle candle boxes"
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
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-400/40 bg-red-500/15 px-2.5 text-xs font-semibold text-red-200"
                    >
                      <Square className="h-3 w-3" />
                      Stop
                    </button>
                  )}
                </div>
              </div>

              {/* Optional Pair Tag + Pocket Option Crop & Entry Rule Strip */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-slate-400">
                    <span>Pair:</span>
                    <input
                      type="text"
                      value={pairLabel}
                      onChange={(e) => setPairLabel(e.target.value.slice(0, 20))}
                      placeholder="e.g. AUD/CAD OTC"
                      maxLength={20}
                      className="font-mono-tabular w-[138px] rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                    />
                  </label>

                  {sourceMode !== 'idle' && (
                    <div className="flex items-center gap-1">
                      <span className="text-slate-400">Area:</span>
                      {([
                        ['portrait', 'Portrait'],
                        ['landscape', 'Landscape'],
                        ['full', 'Full'],
                      ] as [CropPreset, string][]).map(([preset, label]) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setCropPreset(preset)}
                          className={`rounded-md px-2 py-1 font-medium transition-colors ${
                            cropPreset === preset
                              ? 'bg-slate-700 text-white'
                              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {sourceMode !== 'idle' && (
                  <div className="font-mono-tabular flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`font-semibold ${
                        detectedCount >= 4 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {detectedCount >= 4
                        ? `READING · ${detectedCount} bars (${greenCount}G/${redCount}R)`
                        : `CHART NOT FOUND (${detectedCount} bars)`}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-300">
                      {detectedTheme === 'light' ? 'Light' : 'Dark'}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className={entryPhase === 'ENTRY_OPEN' ? 'text-emerald-300' : 'text-amber-300'}>
                      {entryPhase === 'ENTRY_OPEN'
                        ? `OPEN ${formatMMSS(entrySecondsLeft)}`
                        : `NEXT SEARCH IN ${formatMMSS(candleSecondsLeft)}`}
                    </span>
                  </div>
                )}
              </div>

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

            {/* Live CHART ON / CHART OFF Confirmation Banner */}
            {sourceMode !== 'idle' && (
              <div
                role="status"
                aria-live="polite"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold sm:text-sm ${
                  detectedCount >= 4
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
                    : 'border-amber-400/40 bg-amber-500/12 text-amber-100'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      detectedCount >= 4
                        ? 'animate-pulse bg-emerald-400'
                        : 'bg-amber-400'
                    }`}
                  />
                  <span>
                    {detectedCount >= 4
                      ? 'CHART ON · ચાર્ટ દેખાય છે — લાઈવ સ્કેન ચાલુ છે!'
                      : 'CHART OFF · ચાર્ટ દેખાતો નથી — ચાર્ટ સામે લાવો અથવા Area બદલો'}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] opacity-90">
                  {detectedCount >= 4
                    ? `${detectedCount} bars (${greenCount}G/${redCount}R) · ${detectedTheme === 'light' ? 'Light' : 'Dark'}`
                    : `${detectedCount} bars`}
                </span>
              </div>
            )}

            {/* Live Native-Aspect Viewport */}
            <div
              ref={stageRef}
              className="relative flex min-h-[340px] items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-[#09101d]"
            >
              <canvas
                ref={canvasRef}
                width={960}
                height={540}
                className={`block max-h-[68vh] w-auto max-w-full ${
                  sourceMode === 'idle' ? 'opacity-10' : 'opacity-100'
                }`}
                aria-label="Live binary chart scan canvas"
              />

              {sourceMode === 'idle' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                  <MonitorUp className="h-10 w-10 text-emerald-400" aria-hidden="true" />
                  <h1 className="mt-3 text-lg font-bold text-white sm:text-xl">
                    Pocket Option &amp; Binary AI Scanner
                  </h1>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-300 sm:text-sm">
                    <strong>Start Screen Scan</strong> dabao → Pocket Option open karo → <strong>Float Popup</strong> dabao. Light &amp; dark theme dono detect honge. Har {activeTf} candle ke first <strong>{activeEntrySec}s ENTRY OPEN</strong> me hi signal milega — cutoff ke baad automatic <strong>NO TRADE</strong> aur next candle par auto-clear.
                  </p>
                </div>
              )}

              {sourceMode !== 'idle' && (
                <FloatingOverlayHUD
                  enabled={true}
                  scanning={scanning}
                  timeframe={timeframeBadge}
                  entryPhase={entryPhase}
                  entrySecondsLeft={entrySecondsLeft}
                  candleSecondsLeft={candleSecondsLeft}
                  signalDirection={evaluation.direction}
                  strategyName={evaluation.strategyName}
                  signalReason={evaluation.reason}
                  confidence={evaluation.confidence}
                  pulseKey={pulseKey}
                  signals={signals}
                  progressRatio={progressRatio}
                  containerRef={stageRef}
                  onToggleScanning={() => setScanning((s) => !s)}
                  onSwitchTimeframe={cycleTimeframe}
                  onOpenPip={handleTogglePip}
                  pipActive={pipActive}
                  chartVisible={detectedCount >= 4}
                  detectedCount={detectedCount}
                />
              )}
            </div>

            {/* Active Multi-Strategy Engine Breakdown */}
            {sourceMode !== 'idle' && (
              <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-white">
                      Multi-Strategy Confluence
                    </h2>
                    <span className="font-mono-tabular text-[11px] text-slate-400">
                      {evaluation.marketRegime}
                    </span>
                  </div>

                  {evaluation.votes.length === 0 ? (
                    <p className="mt-2.5 text-xs text-slate-400">
                      6 strategies live monitor ho rahi hain (Wick Reversal, Pin Bar, Engulfing, Doji Breakout, 3-Bar Momentum, Support/Resistance Bounce).
                    </p>
                  ) : (
                    <ul className="mt-2.5 space-y-1.5 text-xs">
                      {evaluation.votes.map((vote) => (
                        <li
                          key={vote.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-100">{vote.name}</div>
                            <div className="truncate text-[11px] text-slate-400">{vote.reason}</div>
                          </div>
                          <span
                            className={`font-mono-tabular shrink-0 font-bold ${
                              vote.direction === 'CALL' ? 'text-emerald-300' : 'text-red-300'
                            }`}
                          >
                            {vote.direction === 'CALL' ? 'CALL ↑' : 'PUT ↓'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#0c1322] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-white">
                      Entry Timing &amp; Consensus
                    </h2>
                    <span
                      className={`font-mono-tabular text-[11px] font-bold ${
                        entryPhase === 'ENTRY_OPEN' ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {entryPhase === 'ENTRY_OPEN'
                        ? `ENTRY OPEN · ${formatMMSS(entrySecondsLeft)}`
                        : `CUTOFF · NEXT IN ${formatMMSS(candleSecondsLeft)}`}
                    </span>
                  </div>
                  <div className="font-mono-tabular mt-3 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
                      <div className="text-[10px] text-slate-400">CALL Score</div>
                      <div className="mt-0.5 text-base font-bold text-emerald-300">
                        {evaluation.callScore}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
                      <div className="text-[10px] text-slate-400">PUT Score</div>
                      <div className="mt-0.5 text-base font-bold text-red-300">
                        {evaluation.putScore}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
                      <div className="text-[10px] text-slate-400">Candles</div>
                      <div className="mt-0.5 text-base font-bold text-white">{detectedCount}</div>
                    </div>
                  </div>
                  <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-400">
                    Fixed expiry rule: <strong>{activeTf}</strong> candle ke pehle{' '}
                    <strong>{activeEntrySec}s</strong> me hi signal trigger hoga. Cutoff ke baad trade rolling (1m30s+) rokne ke liye signal auto-clear ho jata hai.
                  </p>
                </div>
              </section>
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <SignalsLogView lang="hi" signals={signals} onResetStats={handleResetStats} />
        )}

        {activeTab === 'apk' && <AndroidApkView />}
      </main>

      <footer className="mt-8 border-t border-slate-800/80 py-5">
        <div className="mx-auto max-w-[1160px] px-4 text-center text-xs text-slate-400">
          Educational signal tool only. Binary options trading involves high risk. No profit is guaranteed.
        </div>
      </footer>
    </div>
  );
}
