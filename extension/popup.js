/**
 * CandleSense AI — Popup Controller (Manifest V3, Firefox & Android compatible)
 * Manages settings via browser.storage.local and communicates with content.js.
 * Uses safe DOM creation (no innerHTML) and zero external libraries.
 */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    settings: 'cs_ai_settings',
    signals: 'cs_ai_signals',
    liveState: 'cs_ai_live_state',
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    scanning: true,
    timeframe: '1m',
    demoMode: true,
    overlayPos: null,
  };

  const api = typeof browser !== 'undefined' ? browser : chrome;

  /** Cached DOM references */
  const els = {
    connNote: document.getElementById('cs-conn-note'),
    toggleEnabled: document.getElementById('cs-toggle-enabled'),
    tf5s: document.getElementById('cs-tf-5s'),
    tf1m: document.getElementById('cs-tf-1m'),
    scanBtn: document.getElementById('cs-scan-btn'),
    resetBtn: document.getElementById('cs-reset-btn'),
    resetConfirm: document.getElementById('cs-reset-confirm'),
    resetCancel: document.getElementById('cs-reset-cancel'),
    resetYes: document.getElementById('cs-reset-yes'),
    statRate: document.getElementById('cs-stat-rate'),
    statWins: document.getElementById('cs-stat-wins'),
    statLosses: document.getElementById('cs-stat-losses'),
    statTotal: document.getElementById('cs-stat-total'),
    liveStatus: document.getElementById('cs-live-status'),
    liveSignal: document.getElementById('cs-live-signal'),
    signalsBody: document.getElementById('cs-signals-body'),
  };

  let currentSettings = { ...DEFAULT_SETTINGS };
  let currentSignals = [];
  let currentLiveState = {
    status: 'PAUSED',
    lastSignal: 'WAIT / NEUTRAL',
    chartDetected: false,
  };

  /**
   * Wrapper for storage.local.get compatible with Firefox Promise API.
   */
  async function storageGet(keys) {
    try {
      return await api.storage.local.get(keys);
    } catch (err) {
      console.error('[CandleSense AI] Storage read failed:', err);
      return {};
    }
  }

  /**
   * Wrapper for storage.local.set compatible with Firefox Promise API.
   */
  async function storageSet(payload) {
    try {
      await api.storage.local.set(payload);
    } catch (err) {
      console.error('[CandleSense AI] Storage write failed:', err);
    }
  }

  /**
   * Sends a message to the active tab's content script if available.
   */
  async function sendToActiveTab(message) {
    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      if (!tabs || tabs.length === 0 || !tabs[0].id) {
        els.connNote.hidden = false;
        return null;
      }
      const response = await api.tabs.sendMessage(tabs[0].id, message);
      els.connNote.hidden = true;
      return response || null;
    } catch (_err) {
      // Tab is not on a matching trading page or content script not yet ready
      els.connNote.hidden = false;
      return null;
    }
  }

  /**
   * Formats a timestamp to HH:MM:SS local time.
   */
  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch (_err) {
      return '--:--:--';
    }
  }

  /**
   * Computes rolling accuracy stats from signal history.
   */
  function computeStats(signals) {
    let wins = 0;
    let losses = 0;
    for (const sig of signals) {
      if (sig.result === 'WIN') wins += 1;
      else if (sig.result === 'LOSS') losses += 1;
    }
    const decided = wins + losses;
    const rate = decided > 0 ? Math.round((wins / decided) * 100) : null;
    return { wins, losses, total: signals.length, decided, rate };
  }

  /**
   * Updates all popup UI controls and summary metrics from current state.
   */
  function render() {
    // Enable toggle
    els.toggleEnabled.setAttribute('aria-checked', String(Boolean(currentSettings.enabled)));

    // Timeframe buttons
    els.tf5s.setAttribute('aria-pressed', String(currentSettings.timeframe === '5s'));
    els.tf1m.setAttribute('aria-pressed', String(currentSettings.timeframe === '1m'));

    // Start / Stop button
    if (currentSettings.scanning && currentSettings.enabled) {
      els.scanBtn.textContent = 'Stop Scanning';
      els.scanBtn.className = 'cs-btn cs-btn-stop';
    } else {
      els.scanBtn.textContent = 'Start Scanning';
      els.scanBtn.className = 'cs-btn cs-btn-start';
    }

    // Accuracy summary
    const stats = computeStats(currentSignals);
    els.statRate.textContent = stats.rate === null ? '--%' : `${stats.rate}%`;
    els.statWins.textContent = String(stats.wins);
    els.statLosses.textContent = String(stats.losses);
    els.statTotal.textContent = String(stats.total);

    // Live status bar
    const statusText = !currentSettings.enabled
      ? 'DISABLED'
      : currentSettings.scanning
      ? 'SCANNING'
      : 'PAUSED';
    els.liveStatus.textContent = currentLiveState.status || statusText;
    els.liveSignal.textContent = currentLiveState.lastSignal || 'WAIT / NEUTRAL';

    renderSignalsTable(currentSignals.slice(0, 10));
  }

  /**
   * Renders the last 10 signals table safely using DOM node creation.
   */
  function renderSignalsTable(rows) {
    while (els.signalsBody.firstChild) {
      els.signalsBody.removeChild(els.signalsBody.firstChild);
    }

    if (!rows || rows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'cs-empty-cell';
      td.textContent = 'No signals logged yet.';
      tr.appendChild(td);
      els.signalsBody.appendChild(tr);
      return;
    }

    for (const sig of rows) {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      tdTime.textContent = formatTime(sig.timestamp);

      const tdTf = document.createElement('td');
      tdTf.textContent = sig.timeframe || currentSettings.timeframe;

      const tdDir = document.createElement('td');
      const isCall = sig.direction === 'CALL';
      tdDir.textContent = isCall ? 'UP / CALL' : 'DOWN / PUT';
      tdDir.className = isCall ? 'cs-sig-call' : 'cs-sig-put';

      const tdConf = document.createElement('td');
      tdConf.textContent = `${Math.round(sig.confidence || 0)}%`;

      const tdRes = document.createElement('td');
      const result = sig.result || 'PENDING';
      tdRes.textContent = result;
      if (result === 'WIN') tdRes.className = 'cs-res-win';
      else if (result === 'LOSS') tdRes.className = 'cs-res-loss';
      else if (result === 'DRAW') tdRes.className = 'cs-res-draw';
      else tdRes.className = 'cs-res-pending';

      tr.appendChild(tdTime);
      tr.appendChild(tdTf);
      tr.appendChild(tdDir);
      tr.appendChild(tdConf);
      tr.appendChild(tdRes);
      els.signalsBody.appendChild(tr);
    }
  }

  /**
   * Saves updated settings and notifies content script.
   */
  async function updateSettings(patch) {
    currentSettings = {
      ...currentSettings,
      ...patch,
      demoMode: true, // Always enforce DEMO mode for safety
    };
    await storageSet({ [STORAGE_KEYS.settings]: currentSettings });
    render();
    await sendToActiveTab({ type: 'UPDATE_SETTINGS', settings: currentSettings });
  }

  /**
   * Attaches event listeners to interactive popup elements.
   */
  function bindEvents() {
    els.toggleEnabled.addEventListener('click', () => {
      updateSettings({ enabled: !currentSettings.enabled });
    });

    els.tf5s.addEventListener('click', () => {
      updateSettings({ timeframe: '5s' });
    });

    els.tf1m.addEventListener('click', () => {
      updateSettings({ timeframe: '1m' });
    });

    els.scanBtn.addEventListener('click', () => {
      if (!currentSettings.enabled) {
        updateSettings({ enabled: true, scanning: true });
      } else {
        updateSettings({ scanning: !currentSettings.scanning });
      }
    });

    els.resetBtn.addEventListener('click', () => {
      els.resetConfirm.hidden = false;
    });

    els.resetCancel.addEventListener('click', () => {
      els.resetConfirm.hidden = true;
    });

    els.resetYes.addEventListener('click', async () => {
      currentSignals = [];
      await storageSet({ [STORAGE_KEYS.signals]: [] });
      els.resetConfirm.hidden = true;
      await sendToActiveTab({ type: 'RESET_STATS' });
      render();
    });

    // Live updates when content.js writes new signals or state
    if (api.storage && api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        if (changes[STORAGE_KEYS.settings]) {
          currentSettings = {
            ...DEFAULT_SETTINGS,
            ...(changes[STORAGE_KEYS.settings].newValue || {}),
            demoMode: true,
          };
        }
        if (changes[STORAGE_KEYS.signals]) {
          currentSignals = Array.isArray(changes[STORAGE_KEYS.signals].newValue)
            ? changes[STORAGE_KEYS.signals].newValue
            : [];
        }
        if (changes[STORAGE_KEYS.liveState]) {
          currentLiveState = changes[STORAGE_KEYS.liveState].newValue || currentLiveState;
        }
        render();
      });
    }
  }

  /**
   * Initializes popup state from local storage and queries the active tab.
   */
  async function init() {
    bindEvents();

    const stored = await storageGet([
      STORAGE_KEYS.settings,
      STORAGE_KEYS.signals,
      STORAGE_KEYS.liveState,
    ]);

    currentSettings = {
      ...DEFAULT_SETTINGS,
      ...(stored[STORAGE_KEYS.settings] || {}),
      demoMode: true,
    };

    currentSignals = Array.isArray(stored[STORAGE_KEYS.signals])
      ? stored[STORAGE_KEYS.signals]
      : [];

    if (stored[STORAGE_KEYS.liveState]) {
      currentLiveState = stored[STORAGE_KEYS.liveState];
    }

    render();

    // Sync directly with active content script if present
    const live = await sendToActiveTab({ type: 'GET_STATE' });
    if (live) {
      if (live.settings) {
        currentSettings = { ...DEFAULT_SETTINGS, ...live.settings, demoMode: true };
      }
      if (Array.isArray(live.signals)) {
        currentSignals = live.signals;
      }
      if (live.liveState) {
        currentLiveState = live.liveState;
      }
      render();
    }
  }

  init();
})();
