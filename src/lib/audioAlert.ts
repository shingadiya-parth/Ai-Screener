/**
 * Live signal notification suite for Android & desktop browsers:
 * - Distinct Web Audio API chime (zero external MP3 files)
 * - Android haptic vibration via navigator.vibrate
 * - OS Notification banner via Notification API
 */

let audioCtx: AudioContext | null = null;

function ensureContext(): AudioContext | null {
  try {
    if (typeof window === 'undefined') return null;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function playSignalAlert(direction: 'CALL' | 'PUT'): void {
  const ctx = ensureContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    if (direction === 'CALL') {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.11);
      osc.frequency.setValueAtTime(783.99, now + 0.22);
    } else {
      osc.frequency.setValueAtTime(493.88, now);
      osc.frequency.setValueAtTime(369.99, now + 0.11);
      osc.frequency.setValueAtTime(311.13, now + 0.22);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  } catch {
    // Ignore audio restrictions
  }
}

export function triggerHapticVibration(direction: 'CALL' | 'PUT'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (direction === 'CALL') {
        navigator.vibrate([120, 60, 120]);
      } else {
        navigator.vibrate([220, 80, 100]);
      }
    }
  } catch {
    // Ignore unsupported vibration API
  }
}

export async function requestSignalNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function pushOsSignalNotification(
  direction: 'CALL' | 'PUT',
  timeframe: string,
  confidence: number,
  reason: string
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const title =
    direction === 'CALL'
      ? `UP / CALL Signal (${timeframe}) · ${confidence}%`
      : `DOWN / PUT Signal (${timeframe}) · ${confidence}%`;

  try {
    new Notification(title, {
      body: `${reason} — On candle close`,
      tag: 'candlesense-live-signal',
      renotify: true,
    } as NotificationOptions);
  } catch {
    // Ignore notification restrictions inside iframes or WebViews
  }
}
