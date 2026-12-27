(() => {
  'use strict';

  const STORAGE_KEYS = {
    history: 'abs.history',
    lastGoodWorkouts: 'abs.lastGoodWorkouts',
    settings: 'abs.settings',
  };

  const THEME_COLORS = {
    home: '#0f1318',
    done: '#0f1318',
    work: '#df5b22',
    rest: '#1f5ea8',
    paused: '#313c4b',
  };

  const state = {
    screen: 'home',
    config: null, // { defaults, workouts }
    settings: loadSettings(),
    history: loadHistory(),

    // Active workout session
    activeWorkout: null,
    schedule: [],
    totalDurationSec: 0,
    currentIndex: 0,
    intervalEndAt: 0,
    remainingMs: 0,
    paused: false,
    lastBeepSecond: null,
    hasLoggedCurrentRun: false,
    tickTimerId: null,
    wakeLockSentinel: null,
    audioCtx: null,
    toastTimerId: null,
    clearConfirmArmed: false,
    clearConfirmTimerId: null,

    voices: [],
    voicesReady: false,
  };

  // DOM references
  const dom = {
    body: document.body,
    metaThemeColor: document.getElementById('meta-theme-color'),

    // Home
    screenHome: document.getElementById('screen-home'),
    homeSubtitle: document.getElementById('home-subtitle'),
    offlineBadge: document.getElementById('offline-badge'),
    btnOpenHistory: document.getElementById('btn-open-history'),
    errorBanner: document.getElementById('error-banner'),
    errorBannerDetail: document.getElementById('error-banner-detail'),
    errorBannerFallback: document.getElementById('error-banner-fallback'),
    btnRetryLoad: document.getElementById('btn-retry-load'),
    workoutList: document.getElementById('workout-list'),

    // Player
    screenPlayer: document.getElementById('screen-player'),
    btnExitPlayer: document.getElementById('btn-exit-player'),
    playerWorkoutName: document.getElementById('player-workout-name'),
    playerRoundMeta: document.getElementById('player-round-meta'),
    btnToggleAudio: document.getElementById('btn-toggle-audio'),
    iconAudioOn: document.getElementById('icon-audio-on'),
    iconAudioOff: document.getElementById('icon-audio-off'),
    audioStatusText: document.getElementById('audio-status-text'),
    audioVolume: document.getElementById('audio-volume'),
    audioVolumeValue: document.getElementById('audio-volume-value'),
    voiceSelect: document.getElementById('voice-select'),
    audioPanel: document.querySelector('.audio-panel'),
    playerPhasePill: document.getElementById('player-phase-pill'),
    playerTotalRemaining: document.getElementById('player-total-remaining'),
    playerCountdown: document.getElementById('player-countdown'),
    playerIntervalBar: document.getElementById('player-interval-bar'),
    playerMoveLabel: document.getElementById('player-move-label'),
    playerCurrentMove: document.getElementById('player-current-move'),
    playerCurrentNote: document.getElementById('player-current-note'),
    playerNextLabel: document.getElementById('player-next-label'),
    playerNextMeta: document.getElementById('player-next-meta'),
    playerNextMove: document.getElementById('player-next-move'),
    playerNextNote: document.getElementById('player-next-note'),
    playerSegments: document.getElementById('player-segments'),
    btnPrev: document.getElementById('btn-prev'),
    btnPauseResume: document.getElementById('btn-pause-resume'),
    iconPause: document.getElementById('icon-pause'),
    iconPlay: document.getElementById('icon-play'),
    labelPauseResume: document.getElementById('label-pause-resume'),
    btnSkip: document.getElementById('btn-skip'),

    // Done
    screenDone: document.getElementById('screen-done'),
    doneWorkoutName: document.getElementById('done-workout-name'),
    doneDuration: document.getElementById('done-duration'),
    doneRounds: document.getElementById('done-rounds'),
    doneTotalRuns: document.getElementById('done-total-runs'),
    doneNote: document.getElementById('done-note'),
    btnDoneHome: document.getElementById('btn-done-home'),
    btnDoneAgain: document.getElementById('btn-done-again'),
    btnDoneExport: document.getElementById('btn-done-export'),

    // History modal
    modalHistory: document.getElementById('modal-history'),
    historySummary: document.getElementById('history-summary'),
    btnCloseHistory: document.getElementById('btn-close-history'),
    btnExportHistory: document.getElementById('btn-export-history'),
    btnClearHistory: document.getElementById('btn-clear-history'),
    historyList: document.getElementById('history-list'),

    // Exit confirmation modal
    modalExit: document.getElementById('modal-exit'),
    btnExitCancel: document.getElementById('btn-exit-cancel'),
    btnExitConfirm: document.getElementById('btn-exit-confirm'),

    // Toast
    toast: document.getElementById('toast'),
  };

  /* =========================================================
     STORAGE HELPERS (all keys prefixed "abs.")
     ========================================================= */

  function safeReadStorage(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function safeWriteStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function clampVolume(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : fallback;
  }

  function loadSettings() {
    const saved = safeReadStorage(STORAGE_KEYS.settings);
    const savedVolume = clampVolume(saved && saved.volume, NaN);
    return {
      audioEnabled: saved && typeof saved.audioEnabled === 'boolean' ? saved.audioEnabled : true,
      volume: Number.isFinite(savedVolume) ? savedVolume : 0.85,
      voiceURI: saved && typeof saved.voiceURI === 'string' && saved.voiceURI ? saved.voiceURI : '',
    };
  }

  function saveSettings() {
    safeWriteStorage(STORAGE_KEYS.settings, state.settings);
  }

  function loadHistory() {
    const saved = safeReadStorage(STORAGE_KEYS.history);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      return {};
    }
    return saved;
  }

  function saveHistory() {
    safeWriteStorage(STORAGE_KEYS.history, state.history);
  }

  function loadLastGoodWorkouts() {
    const saved = safeReadStorage(STORAGE_KEYS.lastGoodWorkouts);
    if (!saved || typeof saved !== 'object' || !saved.data) {
      return null;
    }
    const validation = validateWorkoutsData(saved.data);
    if (!validation.ok) return null;
    return {
      savedAt: typeof saved.savedAt === 'string' ? saved.savedAt : null,
      data: validation.data,
    };
  }

  function saveLastGoodWorkouts(data) {
    safeWriteStorage(STORAGE_KEYS.lastGoodWorkouts, {
      savedAt: new Date().toISOString(),
      data,
    });
  }

  /* =========================================================
     VALIDATION & SCHEDULE BUILDING
     ========================================================= */

  function isPlainObject(val) {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  }

  function isPositiveNumber(val) {
    return typeof val === 'number' && Number.isFinite(val) && val > 0;
  }

  function isNonNegativeNumber(val) {
    return typeof val === 'number' && Number.isFinite(val) && val >= 0;
  }

  function isPositiveInteger(val) {
    return typeof val === 'number' && Number.isInteger(val) && val >= 1;
  }

  function validateWorkoutsData(raw) {
    if (!isPlainObject(raw)) {
      return { ok: false, error: 'Root value must be a JSON object.' };
    }

    if (!isPlainObject(raw.defaults)) {
      return { ok: false, error: 'Missing or invalid "defaults" object.' };
    }

    const { work, rest, rounds } = raw.defaults;
    if (!isPositiveNumber(work)) {
      return { ok: false, error: '"defaults.work" must be a positive number (seconds).' };
    }
    if (!isNonNegativeNumber(rest)) {
      return { ok: false, error: '"defaults.rest" must be a number 0 or greater (seconds).' };
    }
    if (!isPositiveInteger(rounds)) {
      return { ok: false, error: '"defaults.rounds" must be a whole number of 1 or more.' };
    }

    if (!Array.isArray(raw.workouts) || raw.workouts.length === 0) {
      return { ok: false, error: '"workouts" must be a non-empty array.' };
    }

    const seenIds = new Set();
    const normalizedWorkouts = [];

    for (let i = 0; i < raw.workouts.length; i++) {
      const w = raw.workouts[i];
      const label = `workouts[${i}]`;

      if (!isPlainObject(w)) {
        return { ok: false, error: `${label} must be an object.` };
      }

      if (typeof w.id !== 'string' || !w.id.trim()) {
        return { ok: false, error: `${label}.id must be a non-empty string.` };
      }
      const id = w.id.trim();
      if (seenIds.has(id)) {
        return { ok: false, error: `Duplicate workout id "${id}".` };
      }
      seenIds.add(id);

      if (typeof w.name !== 'string' || !w.name.trim()) {
        return { ok: false, error: `${label}.name must be a non-empty string.` };
      }
      const name = w.name.trim();

      if (w.work !== undefined && !isPositiveNumber(w.work)) {
        return { ok: false, error: `"${name}": "work" must be a positive number.` };
      }
      if (w.rest !== undefined && !isNonNegativeNumber(w.rest)) {
        return { ok: false, error: `"${name}": "rest" must be a number 0 or greater.` };
      }
      if (w.rounds !== undefined && !isPositiveInteger(w.rounds)) {
        return { ok: false, error: `"${name}": "rounds" must be a whole number of 1 or more.` };
      }

      if (!Array.isArray(w.moves) || w.moves.length === 0) {
        return { ok: false, error: `"${name}": "moves" must be a non-empty array.` };
      }

      const normalizedMoves = [];
      for (let j = 0; j < w.moves.length; j++) {
        const move = w.moves[j];
        if (typeof move === 'string') {
          if (!move.trim()) {
            return { ok: false, error: `"${name}" move #${j + 1} cannot be empty.` };
          }
          normalizedMoves.push({ name: move.trim() });
        } else if (isPlainObject(move)) {
          if (typeof move.name !== 'string' || !move.name.trim()) {
            return { ok: false, error: `"${name}" move #${j + 1}: "name" must be a non-empty string.` };
          }
          if (move.note !== undefined && move.note !== null && typeof move.note !== 'string') {
            return { ok: false, error: `"${name}" move "${move.name}": "note" must be a string.` };
          }
          if (move.work !== undefined && !isPositiveNumber(move.work)) {
            return { ok: false, error: `"${name}" move "${move.name}": "work" must be a positive number.` };
          }
          if (move.rest !== undefined && !isNonNegativeNumber(move.rest)) {
            return { ok: false, error: `"${name}" move "${move.name}": "rest" must be a number 0 or greater.` };
          }

          const entry = { name: move.name.trim() };
          if (typeof move.note === 'string' && move.note.trim()) {
            entry.note = move.note.trim();
          }
          if (move.work !== undefined) entry.work = move.work;
          if (move.rest !== undefined) entry.rest = move.rest;
          normalizedMoves.push(entry);
        } else {
          return { ok: false, error: `"${name}" move #${j + 1} must be a string or an object.` };
        }
      }

      const workoutEntry = { id, name, moves: normalizedMoves };
      if (w.work !== undefined) workoutEntry.work = w.work;
      if (w.rest !== undefined) workoutEntry.rest = w.rest;
      if (w.rounds !== undefined) workoutEntry.rounds = w.rounds;
      normalizedWorkouts.push(workoutEntry);
    }

    return {
      ok: true,
      data: {
        defaults: { work, rest, rounds },
        workouts: normalizedWorkouts,
      },
    };
  }

  function buildSchedule(workout, defaults) {
    const workoutWork = workout.work ?? defaults.work;
    const workoutRest = workout.rest ?? defaults.rest;
    const rounds = workout.rounds ?? defaults.rounds;
    const intervals = [];

    for (let r = 1; r <= rounds; r++) {
      for (let m = 0; m < workout.moves.length; m++) {
        const move = workout.moves[m];
        const moveWork = move.work ?? workoutWork;
        const moveRest = move.rest ?? workoutRest;

        intervals.push({
          type: 'work',
          name: move.name,
          note: move.note || '',
          durationSec: moveWork,
          round: r,
          totalRounds: rounds,
          moveIndex: m,
          totalMoves: workout.moves.length,
          isFinalInterval: false,
        });

        if (moveRest > 0) {
          intervals.push({
            type: 'rest',
            name: 'Rest',
            note: '',
            durationSec: moveRest,
            round: r,
            totalRounds: rounds,
            moveIndex: m,
            totalMoves: workout.moves.length,
            isFinalInterval: false,
          });
        }
      }
    }

    if (intervals.length > 0) {
      intervals[intervals.length - 1].isFinalInterval = true;
    }

    const totalDurationSec = intervals.reduce((sum, item) => sum + item.durationSec, 0);
    return { intervals, totalDurationSec, rounds, workoutWork, workoutRest };
  }

  /* =========================================================
     FORMATTING
     ========================================================= */

  function formatMMSS(totalSeconds) {
    const clamped = Math.max(0, Math.round(totalSeconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  function formatDurationShort(sec) {
    if (Number.isInteger(sec)) return `${sec}s`;
    return `${sec.toFixed(1)}s`;
  }

  function formatDateRelative(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startOfToday - startOfDate) / 86400000);

    if (dayDiff === 0) return 'Today';
    if (dayDiff === 1) return 'Yesterday';
    if (dayDiff > 1 && dayDiff < 7) return `${dayDiff} days ago`;

    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    });
  }

  function formatDateTime(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  /* =========================================================
     LOADING WORKOUTS.JSON (with validation & last-good fallback)
     ========================================================= */

  async function loadWorkoutsConfig() {
    const lastGood = loadLastGoodWorkouts();
    let errorMessage = null;

    try {
      const response = await fetch('./workouts.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const rawText = await response.text();
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch (parseErr) {
        throw new Error(`Invalid JSON syntax: ${parseErr.message}`);
      }

      const validation = validateWorkoutsData(parsed);
      if (!validation.ok) {
        throw new Error(validation.error);
      }

      // Valid workouts.json: persist as last good copy and hide error banner
      saveLastGoodWorkouts(validation.data);
      state.config = validation.data;
      hideErrorBanner();
      renderHome();
      return;
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }

    if (lastGood) {
      state.config = lastGood.data;
      const savedText = lastGood.savedAt
        ? `Using the last good copy saved ${formatDateTime(lastGood.savedAt)}.`
        : 'Using the last good saved copy.';
      showErrorBanner(errorMessage, savedText);
    } else {
      state.config = null;
      showErrorBanner(errorMessage, 'No previous valid copy is cached yet.');
    }

    renderHome();
  }

  function showErrorBanner(detail, fallback) {
    dom.errorBannerDetail.textContent = detail;
    dom.errorBannerFallback.textContent = fallback;
    dom.errorBanner.hidden = false;
  }

  function hideErrorBanner() {
    dom.errorBanner.hidden = true;
  }

  /* =========================================================
     AUDIO (Web Audio API beeps) & SPEECH SYNTHESIS
     ========================================================= */

  function ensureAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!state.audioCtx) {
      try {
        state.audioCtx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(() => {});
    }
    return state.audioCtx;
  }

  function effectiveVolume() {
    if (!state.settings.audioEnabled) return 0;
    return clampVolume(state.settings.volume, 0.85);
  }

  function playTone(freq, durationSec, volume = 0.22, delaySec = 0, type = 'sine') {
    const level = effectiveVolume();
    if (level <= 0) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;

    try {
      const startTime = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const scaled = Math.max(0.0001, Math.min(1, volume * level));
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.exponentialRampToValueAtTime(scaled, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + durationSec + 0.02);
    } catch {
      // Ignore audio errors on restricted devices
    }
  }

  function playCountdownBeep(secondsLeft) {
    const freq = secondsLeft === 1 ? 740 : 660;
    playTone(freq, 0.1, 0.24, 0, 'triangle');
  }

  function playTransitionBeep(phase) {
    if (phase === 'work') {
      playTone(880, 0.16, 0.26, 0, 'triangle');
      playTone(1046.5, 0.22, 0.22, 0.11, 'triangle');
    } else if (phase === 'rest') {
      playTone(523.25, 0.22, 0.22, 0, 'sine');
    } else if (phase === 'done') {
      playTone(523.25, 0.16, 0.24, 0, 'triangle');
      playTone(659.25, 0.16, 0.24, 0.14, 'triangle');
      playTone(783.99, 0.34, 0.26, 0.28, 'triangle');
    }
  }

  function cancelSpeech() {
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  function voiceScore(voice) {
    const lang = (voice.lang || '').toLowerCase();
    const name = (voice.name || '').toLowerCase();
    let score = 0;
    if (lang.startsWith('en-us')) score += 90;
    else if (lang.startsWith('en-gb')) score += 84;
    else if (lang.startsWith('en')) score += 74;
    if (voice.localService) score += 12;
    if (voice.default) score += 4;
    if (/(premium|enhanced|natural|neural|siri|google us english|google uk english|samantha|ava|allison|jenny|aria)/.test(name)) score += 12;
    if (/(compact|novelty|espeak)/.test(name)) score -= 20;
    return score;
  }

  function refreshVoices() {
    if (!('speechSynthesis' in window) || typeof window.speechSynthesis.getVoices !== 'function') return;
    const voices = window.speechSynthesis.getVoices().slice();
    if (voices.length === 0) return;

    voices.sort((a, b) => {
      const scoreDiff = voiceScore(b) - voiceScore(a);
      if (scoreDiff !== 0) return scoreDiff;
      const langDiff = (a.lang || '').localeCompare(b.lang || '');
      if (langDiff !== 0) return langDiff;
      return (a.name || '').localeCompare(b.name || '');
    });

    state.voices = voices;
    state.voicesReady = true;

    if (state.settings.voiceURI && !voices.some((v) => v.voiceURI === state.settings.voiceURI)) {
      state.settings.voiceURI = '';
      saveSettings();
    }

    populateVoiceSelect();
  }

  function populateVoiceSelect() {
    if (!dom.voiceSelect) return;
    const voices = state.voices;
    const prev = state.settings.voiceURI;
    dom.voiceSelect.innerHTML = '';

    const auto = document.createElement('option');
    auto.value = '';
    auto.textContent = voices.length ? 'Voice: Auto (best available)' : 'Voice: System default';
    dom.voiceSelect.appendChild(auto);

    voices.forEach((voice) => {
      const option = document.createElement('option');
      option.value = voice.voiceURI;
      const tags = [];
      if (voice.lang) tags.push(voice.lang);
      if (voice.default) tags.push('default');
      option.textContent = tags.length ? `${voice.name} — ${tags.join(', ')}` : voice.name;
      dom.voiceSelect.appendChild(option);
    });

    dom.voiceSelect.value = prev && voices.some((v) => v.voiceURI === prev) ? prev : '';
  }

  function getSelectedVoice() {
    if (!state.voicesReady) refreshVoices();
    if (!state.voices.length) return null;
    if (state.settings.voiceURI) {
      const match = state.voices.find((v) => v.voiceURI === state.settings.voiceURI);
      if (match) return match;
    }
    const english = state.voices.filter((v) => (v.lang || '').toLowerCase().startsWith('en'));
    const pool = english.length ? english : state.voices;
    return pool[0] || null;
  }

  function initVoices() {
    if (!('speechSynthesis' in window)) return;
    refreshVoices();
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    // Some mobile browsers populate voices only after a delay/user action
    window.setTimeout(refreshVoices, 250);
    window.setTimeout(refreshVoices, 1200);
  }

  function speak(text) {
    if (!state.settings.audioEnabled) return;
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
    const level = effectiveVolume();
    if (level <= 0) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = getSelectedVoice();
      if (voice) {
        utterance.voice = voice;
        if (voice.lang) utterance.lang = voice.lang;
      }
      utterance.rate = 0.96;
      utterance.pitch = 1;
      utterance.volume = level;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore speech errors
    }
  }

  function announceInterval(index) {
    const interval = state.schedule[index];
    if (!interval) return;

    if (interval.type === 'work') {
      speak(interval.name);
      return;
    }

    if (interval.isFinalInterval) {
      speak('Final rest.');
      return;
    }

    const nextWork = getNextWorkInterval(index);
    if (nextWork) {
      speak(`Rest. Next up: ${nextWork.name}.`);
    } else {
      speak('Rest.');
    }
  }

  function syncAudioButtonUI() {
    const on = state.settings.audioEnabled;
    const volPct = Math.round(clampVolume(state.settings.volume, 0.85) * 100);

    dom.btnToggleAudio.setAttribute('aria-pressed', String(on));
    dom.btnToggleAudio.setAttribute('aria-label', on ? 'Mute sound and voice' : 'Unmute sound and voice');
    dom.btnToggleAudio.classList.toggle('is-muted', !on);
    dom.iconAudioOn.hidden = !on;
    dom.iconAudioOff.hidden = on;

    if (dom.audioStatusText) dom.audioStatusText.textContent = on ? `On · ${volPct}%` : 'Muted';
    if (dom.audioPanel) dom.audioPanel.classList.toggle('is-muted', !on);

    if (dom.audioVolume) {
      dom.audioVolume.value = String(volPct);
      dom.audioVolume.setAttribute('aria-valuenow', String(volPct));
    }
    if (dom.audioVolumeValue) dom.audioVolumeValue.textContent = `${volPct}%`;

    if (dom.voiceSelect) {
      dom.voiceSelect.disabled = !('speechSynthesis' in window);
      if (dom.voiceSelect.options.length > 0) {
        dom.voiceSelect.value = state.settings.voiceURI || '';
      }
    }
  }

  /* =========================================================
     WAKE LOCK API
     ========================================================= */

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    if (state.screen !== 'player' || state.paused) return;
    if (document.visibilityState !== 'visible') return;
    if (state.wakeLockSentinel) return;

    try {
      const sentinel = await navigator.wakeLock.request('screen');
      state.wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (state.wakeLockSentinel === sentinel) {
          state.wakeLockSentinel = null;
        }
      });
    } catch {
      // Wake Lock may be rejected due to low battery or browser policy
    }
  }

  async function releaseWakeLock() {
    const sentinel = state.wakeLockSentinel;
    state.wakeLockSentinel = null;
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch {
      // Already released
    }
  }

  /* =========================================================
     SCREEN NAVIGATION & THEME
     ========================================================= */

  function setScreen(screen) {
    state.screen = screen;
    dom.body.dataset.screen = screen;
    dom.screenHome.hidden = screen !== 'home';
    dom.screenPlayer.hidden = screen !== 'player';
    dom.screenDone.hidden = screen !== 'done';
    updateThemeColor();
  }

  function updateThemeColor() {
    let color = THEME_COLORS.home;
    if (state.screen === 'player') {
      if (state.paused) {
        color = THEME_COLORS.paused;
      } else {
        const current = state.schedule[state.currentIndex];
        color = current && current.type === 'rest' ? THEME_COLORS.rest : THEME_COLORS.work;
      }
    }
    dom.metaThemeColor.setAttribute('content', color);
  }

  /* =========================================================
     HOME SCREEN RENDERING
     ========================================================= */

  function getWorkoutHistoryEntries(workoutId) {
    const entries = state.history[workoutId];
    return Array.isArray(entries) ? entries : [];
  }

  function renderHome() {
    dom.workoutList.innerHTML = '';

    if (!state.config || state.config.workouts.length === 0) {
      dom.homeSubtitle.textContent = 'No workouts available';
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Fix workouts.json and tap Retry to load your workouts.';
      dom.workoutList.appendChild(empty);
      return;
    }

    const { defaults, workouts } = state.config;
    dom.homeSubtitle.textContent = `${workouts.length} workout${workouts.length === 1 ? '' : 's'} · ${defaults.work}s/${defaults.rest}s × ${defaults.rounds}`;

    for (const workout of workouts) {
      const built = buildSchedule(workout, defaults);
      const entries = getWorkoutHistoryEntries(workout.id);
      const hasCustomMoveTiming = workout.moves.some((m) => m.work !== undefined || m.rest !== undefined);

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'workout-card';
      card.addEventListener('click', () => startWorkout(workout));

      // Top row: Name + Total duration pill
      const top = document.createElement('div');
      top.className = 'workout-card-top';

      const title = document.createElement('h2');
      title.className = 'workout-card-title';
      title.textContent = workout.name;

      const duration = document.createElement('span');
      duration.className = 'workout-card-duration';
      duration.textContent = formatMMSS(built.totalDurationSec);

      top.append(title, duration);

      // Meta row
      const meta = document.createElement('div');
      meta.className = 'workout-card-meta';
      const timingLabel = hasCustomMoveTiming
        ? 'Custom intervals'
        : `${formatDurationShort(built.workoutWork)} work / ${formatDurationShort(built.workoutRest)} rest`;
      meta.textContent = `${workout.moves.length} moves · ${built.rounds} round${built.rounds === 1 ? '' : 's'} · ${timingLabel}`;

      // Moves preview
      const movesPreview = document.createElement('p');
      movesPreview.className = 'workout-card-moves';
      movesPreview.textContent = workout.moves.map((m) => m.name).join(' · ');

      // Footer: History summary + Start pill
      const footer = document.createElement('div');
      footer.className = 'workout-card-footer';

      const historyTag = document.createElement('span');
      historyTag.className = 'workout-history-tag';
      if (entries.length > 0) {
        const latest = entries[entries.length - 1];
        const rel = latest && latest.completedAt ? formatDateRelative(latest.completedAt) : '';
        historyTag.textContent = rel ? `Done ${entries.length}× · ${rel}` : `Done ${entries.length}×`;
      } else {
        historyTag.classList.add('is-empty');
        historyTag.textContent = 'Not done yet';
      }

      const startPill = document.createElement('span');
      startPill.className = 'card-start-pill';
      startPill.textContent = 'Start';
      const playSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      playSvg.setAttribute('width', '12');
      playSvg.setAttribute('height', '12');
      playSvg.setAttribute('viewBox', '0 0 24 24');
      playSvg.setAttribute('fill', 'currentColor');
      playSvg.setAttribute('aria-hidden', 'true');
      const playPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      playPath.setAttribute('d', 'M6 4l15 8-15 8z');
      playSvg.appendChild(playPath);
      startPill.prepend(playSvg);

      footer.append(historyTag, startPill);

      card.append(top, meta, movesPreview, footer);
      dom.workoutList.appendChild(card);
    }
  }

  /* =========================================================
     PLAYER ENGINE (timestamp-based)
     ========================================================= */

  function getNextWorkInterval(fromIndex) {
    for (let i = fromIndex + 1; i < state.schedule.length; i++) {
      if (state.schedule[i].type === 'work') {
        return state.schedule[i];
      }
    }
    return null;
  }

  function getTotalRemainingMs(now) {
    if (!state.schedule.length) return 0;
    const currentRem = state.paused
      ? state.remainingMs
      : Math.max(0, state.intervalEndAt - now);

    let futureMs = 0;
    for (let i = state.currentIndex + 1; i < state.schedule.length; i++) {
      futureMs += state.schedule[i].durationSec * 1000;
    }
    return currentRem + futureMs;
  }

  function renderSegments() {
    dom.playerSegments.innerHTML = '';
    for (let i = 0; i < state.schedule.length; i++) {
      const seg = document.createElement('div');
      seg.className = 'segment';
      if (state.schedule[i].type === 'rest') seg.classList.add('is-rest');
      if (i < state.currentIndex) seg.classList.add('is-done');
      else if (i === state.currentIndex) seg.classList.add('is-active');
      dom.playerSegments.appendChild(seg);
    }
  }

  function startWorkout(workout) {
    // Unlock audio context immediately inside user gesture
    ensureAudioContext();

    const built = buildSchedule(workout, state.config.defaults);
    if (built.intervals.length === 0) return;

    state.activeWorkout = workout;
    state.schedule = built.intervals;
    state.totalDurationSec = built.totalDurationSec;
    state.currentIndex = 0;
    state.paused = false;
    state.lastBeepSecond = null;
    state.hasLoggedCurrentRun = false;

    const now = Date.now();
    state.remainingMs = state.schedule[0].durationSec * 1000;
    state.intervalEndAt = now + state.remainingMs;

    dom.playerWorkoutName.textContent = workout.name;
    dom.body.dataset.paused = 'false';

    syncAudioButtonUI();
    setScreen('player');
    renderSegments();
    renderPlayerFrame(now);
    startTickLoop();
    requestWakeLock();

    playTransitionBeep(state.schedule[0].type);
    announceInterval(0);
  }

  function startTickLoop() {
    stopTickLoop();
    state.tickTimerId = window.setInterval(tick, 100);
  }

  function stopTickLoop() {
    if (state.tickTimerId !== null) {
      clearInterval(state.tickTimerId);
      state.tickTimerId = null;
    }
  }

  function tick() {
    if (state.screen !== 'player' || state.paused) return;

    const now = Date.now();
    let advanced = false;

    // Advance cleanly using timestamps so backgrounding/sleep stays accurate
    while (now >= state.intervalEndAt) {
      const overshootMs = now - state.intervalEndAt;
      if (state.currentIndex >= state.schedule.length - 1) {
        finishWorkout();
        return;
      }

      state.currentIndex += 1;
      const next = state.schedule[state.currentIndex];
      state.intervalEndAt = now + next.durationSec * 1000 - overshootMs;
      state.lastBeepSecond = null;
      advanced = true;
    }

    state.remainingMs = Math.max(0, state.intervalEndAt - now);

    if (advanced) {
      renderSegments();
      const landed = state.schedule[state.currentIndex];
      playTransitionBeep(landed.type);
      announceInterval(state.currentIndex);
    }

    // Beep during the last 3 seconds of each interval
    const displaySec = Math.ceil(state.remainingMs / 1000);
    if (displaySec >= 1 && displaySec <= 3 && displaySec !== state.lastBeepSecond) {
      state.lastBeepSecond = displaySec;
      playCountdownBeep(displaySec);
    }

    renderPlayerFrame(now);
  }

  function renderPlayerFrame(now) {
    const interval = state.schedule[state.currentIndex];
    if (!interval) return;

    const remainingMs = state.paused
      ? state.remainingMs
      : Math.max(0, state.intervalEndAt - now);
    const totalMs = interval.durationSec * 1000;
    const progressPct = totalMs > 0 ? Math.min(100, Math.max(0, (1 - remainingMs / totalMs) * 100)) : 100;
    const displaySec = Math.ceil(remainingMs / 1000);

    dom.body.dataset.phase = interval.type;
    dom.body.dataset.paused = String(state.paused);
    updateThemeColor();

    // Header round meta
    dom.playerRoundMeta.textContent = `Round ${interval.round} of ${interval.totalRounds} · Move ${interval.moveIndex + 1}/${interval.totalMoves}`;

    // Phase pill & total remaining
    if (state.paused) {
      dom.playerPhasePill.textContent = 'PAUSED';
    } else if (interval.type === 'work') {
      dom.playerPhasePill.textContent = 'WORK';
    } else {
      dom.playerPhasePill.textContent = interval.isFinalInterval ? 'FINAL REST' : 'REST';
    }

    const totalRemainingSec = Math.ceil(getTotalRemainingMs(now) / 1000);
    dom.playerTotalRemaining.textContent = `${formatMMSS(totalRemainingSec)} left`;

    // Countdown & progress bar
    dom.playerCountdown.textContent = formatMMSS(displaySec);
    dom.playerCountdown.classList.toggle('is-final-three', !state.paused && displaySec >= 1 && displaySec <= 3);
    dom.playerIntervalBar.style.width = `${progressPct}%`;

    // Current move
    if (interval.type === 'work') {
      dom.playerMoveLabel.textContent = 'CURRENT MOVE';
      dom.playerCurrentMove.textContent = interval.name;
      if (interval.note) {
        dom.playerCurrentNote.textContent = interval.note;
        dom.playerCurrentNote.hidden = false;
      } else {
        dom.playerCurrentNote.hidden = true;
      }
    } else {
      dom.playerMoveLabel.textContent = interval.isFinalInterval ? 'COOL DOWN' : 'RECOVER';
      dom.playerCurrentMove.textContent = interval.isFinalInterval ? 'Final rest' : 'Rest';
      dom.playerCurrentNote.textContent = interval.isFinalInterval
        ? 'Almost done — breathe it out'
        : 'Shake it out & get ready';
      dom.playerCurrentNote.hidden = false;
    }

    // Next move card
    const nextInterval = state.schedule[state.currentIndex + 1];
    const nextWork = getNextWorkInterval(state.currentIndex);

    if (interval.type === 'work') {
      dom.playerNextLabel.textContent = 'NEXT';
      if (nextWork) {
        const restGap = nextInterval && nextInterval.type === 'rest'
          ? `after ${formatDurationShort(nextInterval.durationSec)} rest`
          : 'straight into';
        dom.playerNextMeta.textContent = nextWork.round > interval.round
          ? `Round ${nextWork.round} · ${restGap}`
          : restGap;
        dom.playerNextMove.textContent = nextWork.name;
        if (nextWork.note) {
          dom.playerNextNote.textContent = nextWork.note;
          dom.playerNextNote.hidden = false;
        } else {
          dom.playerNextNote.hidden = true;
        }
      } else if (nextInterval && nextInterval.type === 'rest') {
        dom.playerNextMeta.textContent = formatDurationShort(nextInterval.durationSec);
        dom.playerNextMove.textContent = 'Final rest';
        dom.playerNextNote.hidden = true;
      } else {
        dom.playerNextMeta.textContent = '';
        dom.playerNextMove.textContent = 'Workout complete';
        dom.playerNextNote.hidden = true;
      }
    } else {
      dom.playerNextLabel.textContent = 'UP NEXT';
      if (nextWork) {
        dom.playerNextMeta.textContent = nextWork.round > interval.round
          ? `Round ${nextWork.round} · ${formatDurationShort(nextWork.durationSec)}`
          : formatDurationShort(nextWork.durationSec);
        dom.playerNextMove.textContent = nextWork.name;
        if (nextWork.note) {
          dom.playerNextNote.textContent = nextWork.note;
          dom.playerNextNote.hidden = false;
        } else {
          dom.playerNextNote.hidden = true;
        }
      } else {
        dom.playerNextMeta.textContent = '';
        dom.playerNextMove.textContent = 'Workout complete';
        dom.playerNextNote.hidden = true;
      }
    }

    // Pause / Resume button
    dom.iconPause.hidden = state.paused;
    dom.iconPlay.hidden = !state.paused;
    dom.labelPauseResume.textContent = state.paused ? 'Resume' : 'Pause';
    dom.btnPauseResume.setAttribute('aria-label', state.paused ? 'Resume workout' : 'Pause workout');
  }

  function togglePause() {
    if (state.screen !== 'player') return;
    ensureAudioContext();

    if (state.paused) {
      state.paused = false;
      state.intervalEndAt = Date.now() + state.remainingMs;
      requestWakeLock();
    } else {
      state.remainingMs = Math.max(0, state.intervalEndAt - Date.now());
      state.paused = true;
      cancelSpeech();
      releaseWakeLock();
    }

    renderPlayerFrame(Date.now());
  }

  function skipInterval() {
    if (state.screen !== 'player') return;
    ensureAudioContext();

    if (state.currentIndex >= state.schedule.length - 1) {
      finishWorkout();
      return;
    }

    state.currentIndex += 1;
    const next = state.schedule[state.currentIndex];
    const now = Date.now();
    state.remainingMs = next.durationSec * 1000;
    state.intervalEndAt = now + state.remainingMs;
    state.lastBeepSecond = null;

    renderSegments();
    renderPlayerFrame(now);

    if (!state.paused) {
      playTransitionBeep(next.type);
      announceInterval(state.currentIndex);
    }
  }

  function previousInterval() {
    if (state.screen !== 'player') return;
    ensureAudioContext();

    const current = state.schedule[state.currentIndex];
    if (!current) return;

    const now = Date.now();
    const currentRem = state.paused ? state.remainingMs : Math.max(0, state.intervalEndAt - now);
    const elapsedMs = current.durationSec * 1000 - currentRem;

    // If more than 2s into the interval, restart it; otherwise go back one interval
    if (elapsedMs > 2000 || state.currentIndex === 0) {
      state.remainingMs = current.durationSec * 1000;
    } else {
      state.currentIndex -= 1;
      state.remainingMs = state.schedule[state.currentIndex].durationSec * 1000;
    }

    state.intervalEndAt = now + state.remainingMs;
    state.lastBeepSecond = null;

    renderSegments();
    renderPlayerFrame(now);

    if (!state.paused) {
      announceInterval(state.currentIndex);
    }
  }

  function exitToHome() {
    stopTickLoop();
    cancelSpeech();
    releaseWakeLock();
    dom.modalExit.hidden = true;
    dom.body.dataset.phase = 'idle';
    dom.body.dataset.paused = 'false';
    setScreen('home');
    renderHome();
  }

  function finishWorkout() {
    stopTickLoop();
    releaseWakeLock();

    const workout = state.activeWorkout;
    const totalSec = state.totalDurationSec;
    const rounds = state.schedule.length > 0 ? state.schedule[0].totalRounds : 0;

    if (workout && !state.hasLoggedCurrentRun) {
      state.hasLoggedCurrentRun = true;
      const list = Array.isArray(state.history[workout.id]) ? state.history[workout.id] : [];
      list.push({
        completedAt: new Date().toISOString(),
        durationSec: totalSec,
        rounds,
        workoutName: workout.name,
        intervals: state.schedule.length,
      });
      state.history[workout.id] = list;
      saveHistory();
    }

    const runs = workout ? getWorkoutHistoryEntries(workout.id).length : 0;

    dom.doneWorkoutName.textContent = workout ? workout.name : 'Workout';
    dom.doneDuration.textContent = formatMMSS(totalSec);
    dom.doneRounds.textContent = String(rounds);
    dom.doneTotalRuns.textContent = String(runs);
    dom.doneNote.textContent = `Logged to history at ${formatDateTime(new Date().toISOString())}.`;

    dom.body.dataset.phase = 'idle';
    dom.body.dataset.paused = 'false';
    setScreen('done');

    playTransitionBeep('done');
    speak('Workout complete.');
  }

  /* =========================================================
     HISTORY MODAL & JSON EXPORT (Share Sheet -> Download)
     ========================================================= */

  function getFlattenedHistory() {
    const all = [];
    for (const [workoutId, entries] of Object.entries(state.history)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        all.push({
          workoutId,
          workoutName: entry.workoutName || findWorkoutName(workoutId) || workoutId,
          completedAt: entry.completedAt || '',
          durationSec: typeof entry.durationSec === 'number' ? entry.durationSec : 0,
        });
      }
    }
    all.sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());
    return all;
  }

  function findWorkoutName(id) {
    if (!state.config) return null;
    const match = state.config.workouts.find((w) => w.id === id);
    return match ? match.name : null;
  }

  function openHistoryModal() {
    resetClearConfirm();
    renderHistoryModal();
    dom.modalHistory.hidden = false;
  }

  function closeHistoryModal() {
    resetClearConfirm();
    dom.modalHistory.hidden = true;
  }

  function renderHistoryModal() {
    const entries = getFlattenedHistory();
    dom.historySummary.textContent = `${entries.length} workout${entries.length === 1 ? '' : 's'} logged`;
    dom.btnClearHistory.hidden = entries.length === 0;
    dom.historyList.innerHTML = '';

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'Finish a workout and it will show up here automatically.';
      dom.historyList.appendChild(empty);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = 'history-entry';

      const main = document.createElement('div');
      main.className = 'history-entry-main';

      const name = document.createElement('div');
      name.className = 'history-entry-name';
      name.textContent = entry.workoutName;

      const date = document.createElement('div');
      date.className = 'history-entry-date';
      date.textContent = formatDateTime(entry.completedAt);

      main.append(name, date);

      const time = document.createElement('div');
      time.className = 'history-entry-time';
      time.textContent = formatMMSS(entry.durationSec);

      row.append(main, time);
      dom.historyList.appendChild(row);
    }
  }

  function resetClearConfirm() {
    state.clearConfirmArmed = false;
    dom.btnClearHistory.textContent = 'Clear History';
    if (state.clearConfirmTimerId !== null) {
      clearTimeout(state.clearConfirmTimerId);
      state.clearConfirmTimerId = null;
    }
  }

  function handleClearHistoryClick() {
    if (!state.clearConfirmArmed) {
      state.clearConfirmArmed = true;
      dom.btnClearHistory.textContent = 'Tap again to clear';
      state.clearConfirmTimerId = window.setTimeout(resetClearConfirm, 3500);
      return;
    }

    state.history = {};
    saveHistory();
    resetClearConfirm();
    renderHistoryModal();
    renderHome();
    showToast('History cleared');
  }

  async function exportHistoryJson() {
    const payload = {
      app: 'abs-timer',
      version: 1,
      exportedAt: new Date().toISOString(),
      history: state.history,
    };
    const json = JSON.stringify(payload, null, 2);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `abs-history-${dateStamp}.json`;

    // Try Web Share API with file first
    if (typeof navigator.share === 'function' && typeof File === 'function') {
      try {
        const file = new File([json], filename, { type: 'application/json' });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'Abs Timer History',
          });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          // User dismissed share sheet — do not trigger a fallback download
          return;
        }
      }
    }

    // Fallback to file download
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Downloaded ${filename}`);
  }

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    if (state.toastTimerId !== null) {
      clearTimeout(state.toastTimerId);
    }
    state.toastTimerId = window.setTimeout(() => {
      dom.toast.hidden = true;
    }, 2600);
  }

  /* =========================================================
     ONLINE / OFFLINE INDICATOR & SERVICE WORKER
     ========================================================= */

  function updateOnlineStatus() {
    dom.offlineBadge.hidden = navigator.onLine !== false;
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // Ignore registration errors in unsupported environments
      });
    });
  }

  /* =========================================================
     EVENT LISTENERS
     ========================================================= */

  function bindEvents() {
    dom.btnRetryLoad.addEventListener('click', loadWorkoutsConfig);
    dom.btnOpenHistory.addEventListener('click', openHistoryModal);
    dom.btnCloseHistory.addEventListener('click', closeHistoryModal);
    dom.modalHistory.addEventListener('click', (e) => {
      if (e.target === dom.modalHistory) closeHistoryModal();
    });

    dom.btnExportHistory.addEventListener('click', exportHistoryJson);
    dom.btnDoneExport.addEventListener('click', exportHistoryJson);
    dom.btnClearHistory.addEventListener('click', handleClearHistoryClick);

    dom.btnToggleAudio.addEventListener('click', () => {
      state.settings.audioEnabled = !state.settings.audioEnabled;
      saveSettings();
      syncAudioButtonUI();
      if (!state.settings.audioEnabled) {
        cancelSpeech();
      } else {
        ensureAudioContext();
        playCountdownBeep(2);
        showToast('Sound on');
      }
    });

    if (dom.audioVolume) {
      dom.audioVolume.addEventListener('input', (e) => {
        const next = clampVolume(Number(e.target.value) / 100, state.settings.volume);
        state.settings.volume = next;
        saveSettings();
        syncAudioButtonUI();
      });
      dom.audioVolume.addEventListener('change', () => {
        if (state.settings.audioEnabled) {
          ensureAudioContext();
          playCountdownBeep(2);
        }
      });
    }

    if (dom.voiceSelect) {
      dom.voiceSelect.addEventListener('change', (e) => {
        state.settings.voiceURI = e.target.value || '';
        saveSettings();
        syncAudioButtonUI();
        if (state.settings.audioEnabled) {
          ensureAudioContext();
          speak('Voice selected.');
        }
      });
    }

    dom.btnPauseResume.addEventListener('click', togglePause);
    dom.btnSkip.addEventListener('click', skipInterval);
    dom.btnPrev.addEventListener('click', previousInterval);

    dom.btnExitPlayer.addEventListener('click', () => {
      dom.modalExit.hidden = false;
    });
    dom.btnExitCancel.addEventListener('click', () => {
      dom.modalExit.hidden = true;
    });
    dom.modalExit.addEventListener('click', (e) => {
      if (e.target === dom.modalExit) dom.modalExit.hidden = true;
    });
    dom.btnExitConfirm.addEventListener('click', exitToHome);

    dom.btnDoneHome.addEventListener('click', () => {
      setScreen('home');
      renderHome();
    });
    dom.btnDoneAgain.addEventListener('click', () => {
      if (state.activeWorkout) startWorkout(state.activeWorkout);
    });

    // Re-acquire Wake Lock and re-sync timer immediately on visibilitychange
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (state.screen === 'player' && !state.paused) {
          tick();
          requestWakeLock();
        }
      }
    });

    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    // Helpful keyboard shortcuts on desktop
    document.addEventListener('keydown', (e) => {
      if (state.screen !== 'player') {
        if (e.key === 'Escape' && !dom.modalHistory.hidden) {
          closeHistoryModal();
        }
        return;
      }

      if (!dom.modalExit.hidden) {
        if (e.key === 'Escape') dom.modalExit.hidden = true;
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skipInterval();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        previousInterval();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        dom.modalExit.hidden = false;
      }
    });
  }

  /* =========================================================
     INIT
     ========================================================= */

  initVoices();
  syncAudioButtonUI();
  updateOnlineStatus();
  bindEvents();
  registerServiceWorker();
  loadWorkoutsConfig();
})();
