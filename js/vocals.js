/* ==========================================================================
   LEGENDS OF SONG — SingStar & UltraStar Live Mic, Co-Op/Duel & Vocal FX Engine
   Features:
   - Tuned SingStar / UltraStar pitch forgiveness: onset attack grace (72% fill
     = 100% note credit), ±45ms note window, 85ms consonant pitch carryover,
     and true 100,000-point scoring curve
   - 3 Party Modes: SOLO (1P), DUEL (1v1 SingStar Battle), TOGETHER (2P Co-op Duet)
   - Dual Microphone Support: 2 Separate USB/Headset Mics OR SingStar Stereo USB
     Adapter (Left=P1 Cyan, Right=P2 Crimson) + Keyboard hum test fallbacks
   - Zero-Latency Live Mic Output + Procedural Stereo Hall Reverb Convolver
   - Persistent Optional Vocal FX Pedalboard: CLEAN (default), GARAGE AMP OVERDRIVE
     (tube saturation + 4x12 cab sim), LO-FI AM RADIO, & 90S GRUNGE SLAPBACK
   - Live Original Song Vocals Booster (0% Mute -> 150% Loud Sing-Along)
   ========================================================================== */

(function () {
  'use strict';

  const VOCAL_SETTINGS_KEY = 'legendsofsong_settings_v2';
  const LEGACY_SETTINGS_KEY = 'legendsofsong_settings_v1';
  const VOCAL_SCORES_KEY = 'legendsofsong_scores_v1';
  const VOCAL_SPOTIFY_KEY = 'legendsofsong_spotify_vocal_v1';
  const VOCAL_SPOTIFY_LIB_KEY = 'legendsofsong_spotify_library_v2';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // Matched to real UltraStar Deluxe & SingStar semitone tolerances!
  const DIFF_TOLERANCE = {
    easy: 2.65,    // Party (±2.65 semitones)
    medium: 2.05,  // SingStar / UltraStar Standard (±2.05 semitones)
    hard: 1.45,    // Studio (±1.45 semitones)
    expert: 0.95   // Virtuoso (±0.95 semitones)
  };

  // Holding pitch for 72% of a syllable tube gives full 100% credit (forgives consonant onset & breath!)
  const NOTE_FULL_CREDIT_RATIO = 0.72;
  const VOICE_HANGOVER_MS = 85;

  const FX_LABELS = {
    clean: 'CLEAN',
    amp: 'GARAGE AMP',
    radio: 'AM RADIO',
    grunge: 'GRUNGE'
  };
  const FX_ORDER = ['clean', 'amp', 'radio', 'grunge'];

  const settings = {
    audioOffsetMs: 0,
    masterVol: 85,
    vocalGuideVol: 45,   // 0..150%
    sfxVol: 55,
    micGate: 7,          // Softer gate so quiet/falsetto singing registers cleanly
    octaveFlex: true,
    difficulty: 'medium',
    partyMode: 'solo',   // 'solo' | 'duel' | 'coop'
    darkClubTheme: true, // Darker Y2K grunge club palette by default
    swapMics: false,
    deviceId: '',
    device2Id: 'none',   // 'none' | 'stereo_split' | <deviceId>
    micMonitor: false,   // Live mic pass-through to speakers/headphones
    lowLatencyMic: true, // Direct zero-buffering DSP (fastest real-time voice monitoring!)
    micOutVol: 100,      // 0..160%
    reverbVol: 38,       // 0..100% Karaoke Hall Reverb
    vocalFx: 'clean',    // Persistent ONLY when user chooses ('clean' | 'amp' | 'radio' | 'grunge')
    fxGrit: 62           // 10..100% Amp / Radio overdrive intensity
  };

  let highScores = {};

  // Shared Zero-Latency Vocal Monitor + Karaoke Hall Reverb Output Bus
  let busCtx = null;
  let micDryBus = null;
  let micReverbSend = null;
  let reverbConvolver = null;
  let reverbReturnGain = null;
  let ampDriveCurve = null;
  let radioDriveCurve = null;
  let tapeDriveCurve = null;

  // Dual Player Microphone & Pitch State (Index 0 = P1 Cyan, Index 1 = P2 Crimson)
  function createSingerState(id, colorHex) {
    return {
      id,
      color: colorHex,
      stream: null,
      sharedStream: false,
      strip: null,
      active: false,
      pitchHistory: [],
      lastVoicedAtMs: 0,
      lastValidVoice: null,
      voice: {
        voiced: false,
        rms: 0,
        freqHz: 0,
        midiFloat: 0,
        noteLabel: '—'
      },
      // Keyboard test-hum fallback
      humHeld: false,
      humBend: 0,
      // Per-song gameplay stats
      dispPitch: null,
      isLocked: false,
      cometTrail: [],
      earnedWeight: 0,
      phraseBonusPts: 0,
      score: 0,
      phraseStreak: 0,
      bestPhraseStreak: 0,
      awesomePhrases: 0,
      goldenEarned: 0
    };
  }

  const singers = [
    createSingerState(1, '#38e8ff'), // P1 Electric Cyan
    createSingerState(2, '#ff334b')  // P2 Blood Crimson
  ];

  // Library & Selection State
  let activeTab = 'encore';
  let currentQuery = '';
  let currentPage = 1;
  let vocalReqSeq = 0;
  let currentSongs = [];
  let savedVocalSpotifyPlaylists = []; // [{ id, title, url, songs }]
  let activeVocalSpotifyId = '';
  let spotifyVocalSongs = [];
  let spotifyVocalTitle = '';
  let spotifyVocalAbort = null;
  let selectedSong = null;
  let loadedPackage = null;
  let isStreaming = false;

  // Gameplay State
  let gameActive = false;
  let gamePaused = false;
  let rafId = null;
  let lastFrameMs = 0;

  let canvas = null;
  let ctx2d = null;
  let dpr = 1;
  let cw = 1280;
  let ch = 720;

  let session = null;
  let vNotes = [];
  let vPhrases = [];
  let activePhraseIdx = 0;
  let cameraCenterPitch = 60;

  let score = 0;
  let maxPossibleWeight = 1;
  let earnedWeight = 0;
  let harmonyBonusPts = 0;
  let goldenEarned = 0;
  let goldenTotal = 0;
  let phraseStreak = 0;
  let bestPhraseStreak = 0;
  let phrasesJudged = 0;
  let awesomePhrases = 0;
  let spMeter = 0;
  let spActive = false;
  let outroUnmuted = false;
  let outroFinishAtMs = 0;
  let lastLyricKey = '';

  const sparks = [];
  const phrasePopups = [];

  /* ==================== PERSISTENCE ==================== */

  function loadState() {
    try {
      const s2 = localStorage.getItem(VOCAL_SETTINGS_KEY);
      if (s2) {
        Object.assign(settings, JSON.parse(s2));
      } else {
        const s1 = localStorage.getItem(LEGACY_SETTINGS_KEY);
        if (s1) {
          const parsed = JSON.parse(s1);
          Object.assign(settings, parsed);
          // Upgrade harsh v1 default gate (12) to smoother v2 gate (7)
          if (parsed.micGate === 12) settings.micGate = 7;
          if (parsed.vocalGuideVol === 30) settings.vocalGuideVol = 45;
        }
      }
    } catch (_) {}

    if (!FX_ORDER.includes(settings.vocalFx)) settings.vocalFx = 'clean';
    if (!['solo', 'duel', 'coop'].includes(settings.partyMode)) settings.partyMode = 'solo';

    try {
      const sc = localStorage.getItem(VOCAL_SCORES_KEY);
      if (sc) highScores = JSON.parse(sc) || {};
    } catch (_) {}

    try {
      const rawLib = localStorage.getItem(VOCAL_SPOTIFY_LIB_KEY);
      if (rawLib) {
        const parsed = JSON.parse(rawLib);
        if (Array.isArray(parsed?.playlists)) {
          savedVocalSpotifyPlaylists = parsed.playlists
            .filter((p) => p && Array.isArray(p.songs))
            .map((p) => ({
              id: p.id || ('vpl_' + Math.random().toString(36).slice(2, 8)),
              title: p.title || 'Saved Vocal Setlist',
              url: p.url || '',
              songs: p.songs.map((s) => window.SngLoader.hydrateCompactSong(s)).filter(Boolean)
            }));
          activeVocalSpotifyId = parsed.activeId || savedVocalSpotifyPlaylists[0]?.id || '';
        }
      } else {
        const sp = localStorage.getItem(VOCAL_SPOTIFY_KEY);
        if (sp) {
          const parsedSp = JSON.parse(sp);
          if (Array.isArray(parsedSp?.songs) && parsedSp.songs.length) {
            const hyd = parsedSp.songs.map((s) => window.SngLoader.hydrateCompactSong(s)).filter(Boolean);
            const migId = 'migrated_v1';
            savedVocalSpotifyPlaylists = [{
              id: migId,
              title: parsedSp.title || 'Saved Vocal Setlist',
              url: '',
              songs: hyd
            }];
            activeVocalSpotifyId = migId;
            saveVocalSpotifyLibrary();
          }
        }
      }
      const activePl = savedVocalSpotifyPlaylists.find((p) => p.id === activeVocalSpotifyId) || savedVocalSpotifyPlaylists[0];
      if (activePl) {
        activeVocalSpotifyId = activePl.id;
        spotifyVocalSongs = activePl.songs;
        spotifyVocalTitle = activePl.title;
      }
    } catch (_) {}
  }

  function saveVocalSpotifyLibrary() {
    try {
      const compactPlaylists = savedVocalSpotifyPlaylists.slice(0, 8).map((p) => ({
        id: p.id,
        title: p.title,
        url: p.url || '',
        songs: (p.songs || []).slice(0, 1500).map((s) => window.SngLoader.compactSerializeSong(s)).filter(Boolean)
      }));
      localStorage.setItem(VOCAL_SPOTIFY_LIB_KEY, JSON.stringify({
        activeId: activeVocalSpotifyId,
        playlists: compactPlaylists
      }));
    } catch (err) {
      console.warn('Could not persist vocal Spotify library:', err);
    }
  }

  function makeVocalPlaylistId(rawInput, title) {
    const m = String(rawInput || '').match(/(?:playlist|album)[/:]([A-Za-z0-9]+)/i);
    if (m) return 'sp_' + m[1];
    const clean = String(title || 'custom').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
    return 'txt_' + (clean || 'custom');
  }

  function upsertVocalSpotifyPlaylist(id, title, url, songs) {
    const idx = savedVocalSpotifyPlaylists.findIndex((p) => p.id === id);
    const entry = { id, title: title || 'Vocal Setlist', url: url || '', songs };
    if (idx >= 0) savedVocalSpotifyPlaylists.splice(idx, 1);
    savedVocalSpotifyPlaylists.unshift(entry);
    if (savedVocalSpotifyPlaylists.length > 8) savedVocalSpotifyPlaylists.length = 8;
    activeVocalSpotifyId = id;
    saveVocalSpotifyLibrary();
  }

  function syncVocalSpotifyMetaUI() {
    const tabCnt = document.getElementById('vspotify-tab-count');
    if (tabCnt) tabCnt.textContent = spotifyVocalSongs.length > 0 ? `(${spotifyVocalSongs.length})` : '';

    const savedRow = document.getElementById('vspotify-saved-row');
    const savedSel = document.getElementById('vspotify-saved-select');
    const filterRow = document.getElementById('vspotify-filter-row');

    if (savedRow && savedSel) {
      savedRow.classList.toggle('hidden', savedVocalSpotifyPlaylists.length === 0);
      savedSel.innerHTML = savedVocalSpotifyPlaylists
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title.toUpperCase())} (${p.songs.length} TRACKS)</option>`)
        .join('');
      if (activeVocalSpotifyId && savedVocalSpotifyPlaylists.some((p) => p.id === activeVocalSpotifyId)) {
        savedSel.value = activeVocalSpotifyId;
      }
    }

    if (filterRow) {
      filterRow.classList.toggle('hidden', spotifyVocalSongs.length === 0);
    }

    const activePl = savedVocalSpotifyPlaylists.find((p) => p.id === activeVocalSpotifyId);
    const urlIn = document.getElementById('vspotify-url-input');
    if (urlIn && activePl?.url && !urlIn.value.trim()) {
      urlIn.value = activePl.url;
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(VOCAL_SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function saveScore(summary) {
    const key = `${summary.songMeta.md5}_${summary.difficulty}`;
    const prev = highScores[key];
    if (!prev || summary.score > prev.score) {
      highScores[key] = {
        name: summary.songMeta.name,
        artist: summary.songMeta.artist,
        difficulty: summary.difficulty,
        score: summary.score,
        pct: Math.round(summary.accuracyPct * 10) / 10,
        rank: summary.rank
      };
      try {
        localStorage.setItem(VOCAL_SCORES_KEY, JSON.stringify(highScores));
      } catch (_) {}
    }
  }

  function getBestForSong(md5) {
    let best = null;
    for (const [k, v] of Object.entries(highScores)) {
      if (k.startsWith(md5 + '_') && (!best || v.score > best.score)) best = v;
    }
    return best;
  }

  /* ==================== ZERO-LATENCY KARAOKE REVERB & AMP/RADIO FX ENGINE ==================== */

  function makeSaturationCurves() {
    const N = 1024;
    ampDriveCurve = new Float32Array(N);
    radioDriveCurve = new Float32Array(N);
    tapeDriveCurve = new Float32Array(N);

    for (let i = 0; i < N; i++) {
      const x = (i * 2) / (N - 1) - 1;
      // Asymmetric warm tube guitar-amp clipping (rich 2nd + 3rd order harmonics, zero lookahead latency!)
      ampDriveCurve[i] = x >= 0 ? Math.tanh(x * 2.55) : Math.tanh(x * 1.85) * 0.90;
      // Transistor AM radio / megaphone crunch
      radioDriveCurve[i] = Math.tanh(x * 2.15);
      // Warm 90s analog tape saturation
      tapeDriveCurve[i] = Math.tanh(x * 1.45);
    }
  }

  /**
   * Synthesize a lush stereo Karaoke Lounge / Concert Stage impulse response (1.65s decay)
   * Starts early reflections at 16ms so the 0ms direct dry voice stays crystal-clear up front!
   */
  function buildKaraokeHallImpulse(audioCtx) {
    const sr = audioCtx.sampleRate;
    const dur = 1.65;
    const len = Math.floor(sr * dur);
    const ir = audioCtx.createBuffer(2, len, sr);
    const preDelaySamples = Math.floor(sr * 0.016);

    for (let chIdx = 0; chIdx < 2; chIdx++) {
      const data = ir.getChannelData(chIdx);
      let lp = 0;
      // Warm 3.6 kHz room absorption so vocal sibilants ("s", "sh") never hiss in the reverb tail!
      const damp = Math.exp((-2 * Math.PI * 3600) / sr);

      for (let i = preDelaySamples; i < len; i++) {
        const t = (i - preDelaySamples) / (len - preDelaySamples);
        const env = Math.pow(1 - t, 2.65) * Math.exp(-t * 2.4);
        const white = Math.random() * 2 - 1;
        lp = (1 - damp) * white + damp * lp;
        data[i] = lp * env * 0.52;
      }

      // Add 4 distinct early stage-wall reflections (18ms .. 54ms) for realistic karaoke room depth
      const taps = chIdx === 0 ? [0.018, 0.029, 0.041, 0.053] : [0.021, 0.033, 0.045, 0.057];
      taps.forEach((sec, idx) => {
        const s = Math.floor(sec * sr);
        if (s < len) data[s] += (idx % 2 === 0 ? 0.24 : -0.19) * (1 - idx * 0.16);
      });
    }
    return ir;
  }

  function ensureVocalOutputBus(audioCtx) {
    if (busCtx === audioCtx && micDryBus) return;
    busCtx = audioCtx;
    makeSaturationCurves();

    micDryBus = audioCtx.createGain();
    micDryBus.gain.value = 1.0;
    micDryBus.connect(audioCtx.destination);

    micReverbSend = audioCtx.createGain();
    reverbConvolver = audioCtx.createConvolver();
    reverbConvolver.buffer = buildKaraokeHallImpulse(audioCtx);

    reverbReturnGain = audioCtx.createGain();
    reverbReturnGain.gain.value = 0.85;

    micReverbSend.connect(reverbConvolver);
    reverbConvolver.connect(reverbReturnGain);
    reverbReturnGain.connect(audioCtx.destination);

    updateVocalBusLevels();
  }

  function createPlayerAudioStrip(audioCtx, mediaSourceNode, stereoChannel = null) {
    ensureVocalOutputBus(audioCtx);

    let inputTap = mediaSourceNode;
    let splitter = null;
    if (stereoChannel !== null) {
      splitter = audioCtx.createChannelSplitter(2);
      mediaSourceNode.connect(splitter);
      inputTap = audioCtx.createGain();
      // Connect requested stereo side (0 = Left Blue Mic, 1 = Right Red Mic); mono is rejected before routing
      splitter.connect(inputTap, stereoChannel);
    }

    // BRANCH 1: Clean Pre-FX Pitch Detection Path (100% unaffected by distortion/radio/reverb!)
    const pitchHp = audioCtx.createBiquadFilter();
    pitchHp.type = 'highpass';
    pitchHp.frequency.value = 70;

    const pitchLp = audioCtx.createBiquadFilter();
    pitchLp.type = 'lowpass';
    pitchLp.frequency.value = 1150;

    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    const pcmBuf = new Float32Array(analyser.fftSize);

    inputTap.connect(pitchHp);
    pitchHp.connect(pitchLp);
    pitchLp.connect(analyser);

    // BRANCH 2: Zero-Latency Live Vocal Monitor + Amp/Radio FX Chain (oversample = 'none' -> 0.00ms delay!)
    const fxPreHp = audioCtx.createBiquadFilter();
    fxPreHp.type = 'highpass';
    fxPreHp.frequency.value = 85;

    const fxMidPeak = audioCtx.createBiquadFilter();
    fxMidPeak.type = 'peaking';
    fxMidPeak.frequency.value = 2800;
    fxMidPeak.Q.value = 0.9;
    fxMidPeak.gain.value = 2.0;

    const fxDriveGain = audioCtx.createGain();
    fxDriveGain.gain.value = 1.0;

    const fxShaper = audioCtx.createWaveShaper();
    fxShaper.oversample = 'none'; // Crucial: zero FIR lookahead buffer latency!
    fxShaper.curve = null;

    const fxCabLp1 = audioCtx.createBiquadFilter();
    fxCabLp1.type = 'lowpass';
    fxCabLp1.frequency.value = 16000;

    const fxCabLp2 = audioCtx.createBiquadFilter();
    fxCabLp2.type = 'lowpass';
    fxCabLp2.frequency.value = 16000;

    const fxMakeup = audioCtx.createGain();
    fxMakeup.gain.value = 1.0;

    // Optional 78ms Grunge Tape Slapback Doubler (parallel wet tap)
    const slapDelay = audioCtx.createDelay(0.25);
    slapDelay.delayTime.value = 0.078;
    const slapFb = audioCtx.createGain();
    slapFb.gain.value = 0.24;
    const slapLp = audioCtx.createBiquadFilter();
    slapLp.type = 'lowpass';
    slapLp.frequency.value = 2400;
    const slapMix = audioCtx.createGain();
    slapMix.gain.value = 0.0;

    const monitorOutGain = audioCtx.createGain();
    monitorOutGain.gain.value = 0.0;

    inputTap.connect(fxPreHp);
    fxPreHp.connect(fxMidPeak);
    fxMidPeak.connect(fxDriveGain);
    fxDriveGain.connect(fxShaper);
    fxShaper.connect(fxCabLp1);
    fxCabLp1.connect(fxCabLp2);
    fxCabLp2.connect(fxMakeup);

    // Direct 0ms voice path -> monitorOutGain
    fxMakeup.connect(monitorOutGain);

    // Parallel slapback echo loop -> monitorOutGain
    fxMakeup.connect(slapDelay);
    slapDelay.connect(slapLp);
    slapLp.connect(slapFb);
    slapFb.connect(slapDelay);
    slapLp.connect(slapMix);
    slapMix.connect(monitorOutGain);

    // Route live voice to both 0ms Dry Bus and Stereo Karaoke Hall Reverb
    monitorOutGain.connect(micDryBus);
    monitorOutGain.connect(micReverbSend);

    const strip = {
      mediaSourceNode,
      splitter,
      inputTap,
      analyser,
      pcmBuf,
      fxPreHp,
      fxMidPeak,
      fxDriveGain,
      fxShaper,
      fxCabLp1,
      fxCabLp2,
      fxMakeup,
      slapMix,
      monitorOutGain,
      disconnect() {
        try { monitorOutGain.disconnect(); } catch (_) {}
        try { pitchHp.disconnect(); } catch (_) {}
        try { fxPreHp.disconnect(); } catch (_) {}
        try { if (splitter) splitter.disconnect(); } catch (_) {}
        try { mediaSourceNode.disconnect(); } catch (_) {}
      }
    };

    applyFxPresetToStrip(strip);
    return strip;
  }

  function applyFxPresetToStrip(strip) {
    if (!strip || !busCtx) return;
    const now = busCtx.currentTime;
    const grit = Math.max(0.1, Math.min(1.0, settings.fxGrit / 100));
    const fx = settings.vocalFx;

    if (fx === 'amp') {
      // RAW GARAGE AMP OVERDRIVE (The Strokes / Nirvana / Muse / White Stripes overdriven mic-through-amp!)
      strip.fxPreHp.frequency.setTargetAtTime(210, now, 0.015);
      strip.fxPreHp.Q.setTargetAtTime(0.85, now, 0.015);
      strip.fxMidPeak.frequency.setTargetAtTime(1350, now, 0.015);
      strip.fxMidPeak.Q.setTargetAtTime(1.15, now, 0.015);
      strip.fxMidPeak.gain.setTargetAtTime(5.5, now, 0.015);

      strip.fxDriveGain.gain.setTargetAtTime(1.8 + grit * 5.2, now, 0.015);
      strip.fxShaper.curve = ampDriveCurve;

      // 4x12 / Tweed Combo Speaker Cabinet Roll-off (kills harsh fizz, keeps raw aggressive bark!)
      strip.fxCabLp1.frequency.setTargetAtTime(3450, now, 0.015);
      strip.fxCabLp1.Q.setTargetAtTime(0.9, now, 0.015);
      strip.fxCabLp2.frequency.setTargetAtTime(4100, now, 0.015);
      strip.fxCabLp2.Q.setTargetAtTime(0.7, now, 0.015);

      strip.fxMakeup.gain.setTargetAtTime(0.60 / (1 + grit * 0.40), now, 0.015);
      strip.slapMix.gain.setTargetAtTime(0.07, now, 0.02);
    } else if (fx === 'radio') {
      // VINTAGE LO-FI AM RADIO / BULLHORN MEGAPHONE
      strip.fxPreHp.frequency.setTargetAtTime(540, now, 0.015);
      strip.fxPreHp.Q.setTargetAtTime(1.25, now, 0.015);
      strip.fxMidPeak.frequency.setTargetAtTime(1620, now, 0.015);
      strip.fxMidPeak.Q.setTargetAtTime(2.1, now, 0.015);
      strip.fxMidPeak.gain.setTargetAtTime(7.2, now, 0.015);

      strip.fxDriveGain.gain.setTargetAtTime(1.4 + grit * 2.5, now, 0.015);
      strip.fxShaper.curve = radioDriveCurve;

      strip.fxCabLp1.frequency.setTargetAtTime(2420, now, 0.015);
      strip.fxCabLp1.Q.setTargetAtTime(1.2, now, 0.015);
      strip.fxCabLp2.frequency.setTargetAtTime(2750, now, 0.015);
      strip.fxCabLp2.Q.setTargetAtTime(0.9, now, 0.015);

      strip.fxMakeup.gain.setTargetAtTime(0.65 / (1 + grit * 0.25), now, 0.015);
      strip.slapMix.gain.setTargetAtTime(0.0, now, 0.02);
    } else if (fx === 'grunge') {
      // 90S SEATTLE GRUNGE TAPE SATURATION + SLAPBACK DOUBLER
      strip.fxPreHp.frequency.setTargetAtTime(135, now, 0.015);
      strip.fxPreHp.Q.setTargetAtTime(0.75, now, 0.015);
      strip.fxMidPeak.frequency.setTargetAtTime(2150, now, 0.015);
      strip.fxMidPeak.Q.setTargetAtTime(0.95, now, 0.015);
      strip.fxMidPeak.gain.setTargetAtTime(3.4, now, 0.015);

      strip.fxDriveGain.gain.setTargetAtTime(1.25 + grit * 2.1, now, 0.015);
      strip.fxShaper.curve = tapeDriveCurve;

      strip.fxCabLp1.frequency.setTargetAtTime(5800, now, 0.015);
      strip.fxCabLp1.Q.setTargetAtTime(0.7, now, 0.015);
      strip.fxCabLp2.frequency.setTargetAtTime(7500, now, 0.015);
      strip.fxCabLp2.Q.setTargetAtTime(0.7, now, 0.015);

      strip.fxMakeup.gain.setTargetAtTime(0.76 / (1 + grit * 0.24), now, 0.015);
      strip.slapMix.gain.setTargetAtTime(0.36, now, 0.02);
    } else {
      // CLEAN KARAOKE STUDIO VOICE (Default — zero distortion!)
      strip.fxPreHp.frequency.setTargetAtTime(85, now, 0.015);
      strip.fxPreHp.Q.setTargetAtTime(0.7, now, 0.015);
      strip.fxMidPeak.frequency.setTargetAtTime(3100, now, 0.015);
      strip.fxMidPeak.Q.setTargetAtTime(0.85, now, 0.015);
      strip.fxMidPeak.gain.setTargetAtTime(2.0, now, 0.015);

      strip.fxDriveGain.gain.setTargetAtTime(1.0, now, 0.015);
      strip.fxShaper.curve = null;

      strip.fxCabLp1.frequency.setTargetAtTime(16000, now, 0.015);
      strip.fxCabLp1.Q.setTargetAtTime(0.7, now, 0.015);
      strip.fxCabLp2.frequency.setTargetAtTime(16000, now, 0.015);
      strip.fxCabLp2.Q.setTargetAtTime(0.7, now, 0.015);

      strip.fxMakeup.gain.setTargetAtTime(1.0, now, 0.015);
      strip.slapMix.gain.setTargetAtTime(0.0, now, 0.02);
    }

    const targetOut = settings.micMonitor ? (settings.micOutVol / 100) : 0;
    strip.monitorOutGain.gain.setTargetAtTime(targetOut, now, 0.015);
  }

  function updateVocalBusLevels() {
    if (!busCtx) return;
    const now = busCtx.currentTime;
    if (micReverbSend) {
      // Dampen reverb slightly on AM Radio preset so it stays authentically boxy unless cranked
      const revScale = settings.vocalFx === 'radio' ? 0.45 : 1.0;
      micReverbSend.gain.setTargetAtTime((settings.reverbVol / 100) * 1.15 * revScale, now, 0.02);
    }
    for (const s of singers) {
      if (s.strip) applyFxPresetToStrip(s.strip);
    }
  }

  /* ==================== DUAL MICROPHONE HARDWARE & YIN PITCH DETECTION ==================== */

  const micEl = id => document.getElementById(id);
  let micGeneration = 0;
  let micListRevision = 0;

  async function refreshMicDeviceList(preserve = false) {
    const first = micEl('mic-device-select'), second = micEl('mic2-device-select');
    if (!first || !second || !navigator.mediaDevices?.enumerateDevices) return;
    const revision = ++micListRevision;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (revision !== micListRevision) return;
      const inputs = devices.filter(d => d.kind === 'audioinput' && d.deviceId);
      const ids = preserve ? [first.value, second.value] : [settings.deviceId, settings.device2Id];
      first.replaceChildren(new Option('System default', ''));
      second.replaceChildren(new Option('Off / Right Shift', 'none'), new Option('Auto detect two mic channels', 'auto_stereo'), new Option('PS3 SingStar USB • stereo split', 'stereo_split'));
      for (const [i, input] of inputs.entries()) {
        const name = input.label || 'Microphone ' + (i + 1);
        first.add(new Option(name, input.deviceId));
        second.add(new Option(name, input.deviceId));
      }
      for (const [i, select] of [first, second].entries()) {
        if (ids[i] && !Array.from(select.options).some(o => o.value === ids[i])) {
          select.add(new Option('Saved input unavailable', ids[i]));
        }
        select.value = ids[i];
      }
      if (!preserve) micEl('mic-swap').checked = Boolean(settings.swapMics);
      syncMicChoice();
    } catch (err) {
      micEl('mic-route-help').textContent = 'Could not list audio inputs. Check browser microphone permission.';
    }
  }

  function syncMicChoice() {
    const mode = micEl('mic2-device-select').value;
    const split = mode === 'stereo_split' || mode === 'auto_stereo';
    micEl('mic-swap-row').hidden = !split;
    micEl('mic-connect').textContent = mode === 'none' ? 'CONNECT P1' : 'CONNECT BOTH';
    micEl('mic-route-help').textContent = split
      ? 'Choose the USB adapter or system default. We request raw stereo automatically. Test blue and red separately using the two meters.'
      : 'For Duel or Co-op select two different inputs. If names are hidden, connect the default mic first to allow access.';
  }

  function buildMicConstraints(devId, split) {
    const direct = settings.lowLatencyMic || split;
    const c = { echoCancellation: !direct, noiseSuppression: !direct, autoGainControl: !direct, latency: 0 };
    if (split) c.channelCount = { exact: 2 };
    if (devId) c.deviceId = { exact: devId };
    return c;
  }

  function stopMics() {
    ++micGeneration;
    for (const [idx,s] of singers.entries()) {
      s.strip?.disconnect();
      if (s.stream && !s.sharedStream) s.stream.getTracks().forEach(t => t.stop());
      s.stream = s.strip = s.lastValidVoice = null;
      s.active = s.sharedStream = s.humHeld = false;
      s.pitchHistory.length = 0;
      s.voice = { voiced:false, rms:0, freqHz:0, midiFloat:0, noteLabel:'—' };
      setMicStatusDOM(idx, idx ? 'P2 OFF • RIGHT SHIFT' : 'P1 OFF • ENABLE MIC', false);
    }
    updateMicTunerDOM();
  }

  async function enableMicrophone() {
    stopMics();
    const generation = micGeneration;
    let first = settings.deviceId; const second = settings.device2Id;
    const autoStereo = second === 'auto_stereo';
    const split = second === 'stereo_split' || autoStereo;
    const pair = second && second !== 'none' && !split;
    const streams = [];
    let player = 0;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('Use HTTPS or localhost for microphone access.');
      if (pair && first === second) throw Error('Choose two different microphones or PS3 SingStar USB.');
      const ctx = window.AudioEngine.ensureContext();
      if (ctx.state === 'suspended') await ctx.resume();
      const tracks = [];
      if (autoStereo && !first && navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const candidate = devices.find(d => d.kind === 'audioinput' && d.deviceId && /singstar|usb mic serial|sing star/i.test(d.label || ''));
        if (candidate) first = candidate.deviceId;
      }
      for (const id of pair ? [first, second] : [first]) {
        if (generation !== micGeneration) return false;
        player = streams.length;
        setMicStatusDOM(player, 'Connecting…', false);
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints(id, split) });
        } catch (error) {
          if (!autoStereo || error.name !== 'OverconstrainedError' || error.constraint === 'deviceId') throw error;
          const preferred = buildMicConstraints(id, true);
          preferred.channelCount = { ideal: 2 };
          stream = await navigator.mediaDevices.getUserMedia({ audio: preferred });
        }
        streams.push(stream);
        if (generation !== micGeneration) return false;
        const track = stream.getAudioTracks()[0];
        if (!track || track.readyState === 'ended') throw Error('No active audio track. Reconnect your microphone.');
        tracks.push(track);
        track.addEventListener('ended', () => {
          if (generation !== micGeneration) return;
          stopMics();
          setMicStatusDOM(0, 'Input disconnected. Reconnect the microphones.', false);
          refreshMicDeviceList();
        });
      }
      const info = tracks.map(t => t.getSettings?.() || {});
      if (split && info[0].channelCount !== 2) {
        throw Error('Windows/browser is providing only mono. The second voice cannot be recovered; try switching audio enhancements off and selecting two recording channels.');
      }
      if (pair && ((info[0].deviceId && info[0].deviceId === info[1].deviceId) ||
          (info[0].groupId && info[0].groupId === info[1].groupId &&
            [first,second].some(id => !id || id === 'default' || id === 'communications')))) {
        throw Error('Both inputs point to the same mic. Select two distinct devices.');
      }
      const sources = streams.map(s => ctx.createMediaStreamSource(s));
      for (let i=0; i<(split || pair ? 2 : 1); i++) {
        const index = split ? 0 : i;
        const channel = split ? (settings.swapMics ? 1-i : i) : null;
        const s = singers[i];
        s.stream = streams[index];
        s.sharedStream = split && i === 1;
        s.strip = createPlayerAudioStrip(ctx, sources[index], channel);
        s.active = true;
        const side = split ? (channel ? ' R' : ' L') : '';
        setMicStatusDOM(i, 'P' + (i+1) + side + ' • ' + (tracks[index].label || 'Live'), true);
      }
      await refreshMicDeviceList();
      return generation === micGeneration;
    } catch (err) {
      if (generation !== micGeneration) return false;
      stopMics();
      const message = err.name === 'NotAllowedError' ? 'Allow microphone access in your browser.'
        : split && err.name === 'OverconstrainedError' && err.constraint !== 'deviceId'
        ? 'The browser cannot negotiate stereo. Choose the SingStar USB input; if it still fails, Windows must expose 2 recording channels.'
        : err.name === 'Error' ? err.message : 'P' + (player+1) + ' unavailable. Check the device and reconnect.';
      setMicStatusDOM(0, message, false);
      if (pair || split) setMicStatusDOM(1, 'P2 OFF • CHECK INPUTS', false);
      return false;
    } finally {
      for (const stream of streams) {
        if (!singers.some(s => s.stream === stream)) {
          stream.getTracks().forEach(t => { if (t.readyState !== 'ended') t.stop(); });
        }
      }
    }
  }

  function setMicStatusDOM(idx, text, isLive) {
    const status = micEl('mic-link-' + idx);
    if (status) status.textContent = text;
    if (idx === 0) {
      const badge = document.getElementById('mic-status-badge');
      if (badge) {
        badge.textContent = text;
        badge.classList.toggle('live', isLive);
      }
      const led = document.getElementById('mic-led');
      if (led) led.classList.toggle('on', isLive);
      const btn = document.getElementById('btn-toggle-mic');
      if (btn) btn.querySelector('strong').textContent = isLive ? 'MIC LIVE' : 'ENABLE MIC';
    } else {
      const badge2 = document.getElementById('mic2-status-badge');
      if (badge2) {
        badge2.textContent = text;
        badge2.classList.toggle('live', isLive);
      }
    }
  }

  /**
   * Forgiving YIN Cumulative Mean Normalized Difference Pitch Detector (70 Hz .. 1020 Hz)
   */
  function detectYinPitch(buf, sampleRate) {
    const n = buf.length;
    let sumSq = 0;
    for (let i = 0; i < n; i++) sumSq += buf[i] * buf[i];
    const rms = Math.sqrt(sumSq / n);

    const gateThresh = 0.0028 + (settings.micGate / 100) * 0.052;
    if (rms < gateThresh) {
      return { voiced: false, rms, freq: 0 };
    }

    const halfN = n >> 1;
    const tauMin = Math.max(2, Math.floor(sampleRate / 1000));
    const tauMax = Math.min(halfN - 2, Math.floor(sampleRate / 70));
    const yin = new Float32Array(tauMax + 2);
    yin[0] = 1;

    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let diffSum = 0;
      for (let i = 0; i < halfN; i++) {
        const d = buf[i] - buf[i + tau];
        diffSum += d * d;
      }
      runningSum += diffSum;
      yin[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
    }

    // Relaxed UltraStar-grade YIN threshold (0.24 primary, 0.38 fallback) for breathy/soft singing
    let bestTau = -1;
    const thresh = 0.24;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (yin[tau] < thresh) {
        while (tau + 1 <= tauMax && yin[tau + 1] < yin[tau]) {
          tau++;
        }
        bestTau = tau;
        break;
      }
    }

    if (bestTau < 0) {
      let minVal = 0.38;
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (yin[tau] < minVal) {
          minVal = yin[tau];
          bestTau = tau;
        }
      }
    }

    if (bestTau < 0) {
      return { voiced: false, rms, freq: 0 };
    }

    let refinedTau = bestTau;
    if (bestTau > 1 && bestTau < tauMax) {
      const s0 = yin[bestTau - 1];
      const s1 = yin[bestTau];
      const s2 = yin[bestTau + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-6) {
        refinedTau = bestTau + (s2 - s0) / denom;
      }
    }

    const freq = sampleRate / refinedTau;
    if (freq < 68 || freq > 1040) return { voiced: false, rms, freq: 0 };
    return { voiced: true, rms, freq };
  }

  function pollSingerPitch(singer, targetHintPitch, nowMs) {
    if (singer.active && singer.strip) {
      singer.strip.analyser.getFloatTimeDomainData(singer.strip.pcmBuf);
      const sr = window.AudioEngine.getContext()?.sampleRate || 48000;
      const res = detectYinPitch(singer.strip.pcmBuf, sr);

      if (res.voiced && res.freq > 0) {
        const rawMidi = 69 + 12 * Math.log2(res.freq / 440);
        singer.pitchHistory.push(rawMidi);
        if (singer.pitchHistory.length > 3) singer.pitchHistory.shift();

        const sorted = [...singer.pitchHistory].sort((a, b) => a - b);
        const smoothMidi = sorted[Math.floor(sorted.length / 2)];
        const rounded = Math.round(smoothMidi);
        const noteName = NOTE_NAMES[((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);

        singer.voice = {
          voiced: true,
          rms: res.rms,
          freqHz: res.freq,
          midiFloat: smoothMidi,
          noteLabel: `${noteName} (${Math.round(res.freq)} HZ)`
        };
        singer.lastVoicedAtMs = nowMs;
        singer.lastValidVoice = { ...singer.voice };
        return;
      }

      // 85ms Consonant / Breath Carryover Grace (prevents plosives like 't', 'k', 's' from breaking pitch lock!)
      if (singer.lastValidVoice && nowMs - singer.lastVoicedAtMs <= VOICE_HANGOVER_MS) {
        singer.voice = {
          ...singer.lastValidVoice,
          rms: Math.max(res.rms, singer.lastValidVoice.rms * 0.65)
        };
        return;
      }

      singer.pitchHistory.length = 0;
      singer.voice = { voiced: false, rms: res.rms, freqHz: 0, midiFloat: 0, noteLabel: 'SILENT' };
    }

    // Keyboard Test-Hum Fallback (P1 = Spacebar + Up/Down, P2 = RightShift + W/S)
    if (singer.humHeld) {
      const baseP = targetHintPitch !== null ? targetHintPitch : 60;
      const m = baseP + singer.humBend;
      const freq = 440 * Math.pow(2, (m - 69) / 12);
      const rounded = Math.round(m);
      const noteName = NOTE_NAMES[((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);
      singer.voice = {
        voiced: true,
        rms: 0.18,
        freqHz: freq,
        midiFloat: m,
        noteLabel: `HUM: ${noteName}`
      };
    } else if (!singer.active) {
      singer.voice = { voiced: false, rms: 0, freqHz: 0, midiFloat: 0, noteLabel: '—' };
    }
  }

  function pollAllSingers(targetHintPitch = null) {
    const nowMs = performance.now();
    pollSingerPitch(singers[0], targetHintPitch, nowMs);
    if (settings.partyMode !== 'solo' || singers[1].active) {
      pollSingerPitch(singers[1], targetHintPitch, nowMs);
    }
    updateMicTunerDOM();
  }

  function updateMicTunerDOM() {
    for (const [i,s] of singers.entries()) {
      const meter = micEl('mic-level-' + i);
      if (meter) meter.value = s.active ? Math.min(1, Math.sqrt(s.voice.rms)*2.45) : 0;
    }
    const routeCheck = micEl('mic-channel-check');
    if (routeCheck) {
      const both = singers[0].active && singers[1].active;
      const l = singers[0].voice.rms || 0, r = singers[1].voice.rms || 0;
      routeCheck.textContent = !both ? 'Connect both mics to check channels.' : l > .006 && l > r * 2.4 ? 'P1 signal isolated. Now test P2 separately.' : r > .006 && r > l * 2.4 ? 'P2 signal isolated. Now test P1 separately.' : l > .006 && r > .006 ? 'Both signals active. Test each microphone one at a time; equal meters may indicate a mono mix.' : 'Speak into only one microphone, then the other.';
    }
    const p1 = singers[0].voice;
    const vu1 = document.getElementById('mic-vu-fill');
    if (vu1) vu1.style.width = `${Math.min(100, Math.round(Math.sqrt(p1.rms) * 245))}%`;
    const n1 = document.getElementById('mic-live-note');
    if (n1) n1.textContent = p1.voiced ? p1.noteLabel : 'SING TO TEST';

    if (settings.partyMode !== 'solo') {
      const p2 = singers[1].voice;
      const vu2 = document.getElementById('mic2-vu-fill');
      if (vu2) vu2.style.width = `${Math.min(100, Math.round(Math.sqrt(p2.rms) * 245))}%`;
      const n2 = document.getElementById('mic2-live-note');
      if (n2) n2.textContent = p2.voiced ? p2.noteLabel : (singers[1].active ? 'SING P2' : 'R-SHIFT HUM');
    }
  }

  function getPitchErrorSemitones(sungMidi, targetMidi) {
    if (settings.octaveFlex) {
      let diff = (sungMidi - targetMidi) % 12;
      if (diff > 6) diff -= 12;
      if (diff < -6) diff += 12;
      return diff;
    }
    return sungMidi - targetMidi;
  }

  function getDisplayPitch(sungMidi, referencePitch) {
    if (!settings.octaveFlex) return sungMidi;
    return referencePitch + getPitchErrorSemitones(sungMidi, referencePitch);
  }

  /* ==================== LIBRARY BROWSING ==================== */

  function switchTab(tab) {
    activeTab = tab;
    for (const id of ['encore', 'spotify', 'ultrastar', 'builtin', 'local']) {
      const el = document.getElementById(`vtab-${id}`);
      if (el) el.classList.toggle('active', id === tab);
    }

    document.getElementById('vpanel-search').classList.toggle('hidden', tab !== 'encore' && tab !== 'ultrastar');
    document.getElementById('vpanel-spotify').classList.toggle('hidden', tab !== 'spotify');
    document.getElementById('vchips-row').classList.toggle('hidden', tab !== 'encore');
    document.getElementById('vpanel-local').classList.toggle('hidden', tab !== 'local');
    document.getElementById('vpagination').classList.toggle('hidden', tab !== 'encore');

    if (tab === 'encore') {
      fetchEncoreVocals(currentPage);
    } else if (tab === 'spotify') {
      syncVocalSpotifyMetaUI();
      currentSongs = getFilteredVocalSpotifySongs();
      renderSongRows(currentSongs);
      const st = document.getElementById('vsong-status');
      if (spotifyVocalSongs.length) {
        if (!currentSongs.length) {
          st.textContent = 'NO VOCAL TRACKS MATCHED THAT FILTER — TRY "ALL VOCALS".';
          st.classList.remove('hidden');
        } else {
          st.classList.add('hidden');
          if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
            if (currentSongs[0]) selectSong(currentSongs[0]);
          }
        }
      } else {
        st.textContent = 'PASTE ANY PUBLIC SPOTIFY PLAYLIST LINK ABOVE (EVEN 1,000+ SONG PLAYLISTS!) — BUILDS A SINGSTAR KARAOKE SETLIST WITH ZERO DOWNLOAD UNTIL YOU PRESS TAKE THE MIC.';
        st.classList.remove('hidden');
      }
    } else if (tab === 'ultrastar') {
      fetchUltraStarVault();
    } else if (tab === 'builtin') {
      document.getElementById('vsong-status').classList.add('hidden');
      currentSongs = window.AudioEngine.getBuiltinSongs();
      renderSongRows(currentSongs);
      if (currentSongs.length) selectSong(currentSongs[0]);
    } else if (tab === 'local') {
      const loc = currentSongs.filter((s) => s.source === 'local');
      renderSongRows(loc);
      const st = document.getElementById('vsong-status');
      if (!loc.length) {
        st.textContent = 'DROP AN ULTRASTAR .TXT + AUDIO FILE (OR CLONE HERO .SNG / .MID) ABOVE TO SING IN RAM.';
        st.classList.remove('hidden');
      } else {
        st.classList.add('hidden');
      }
    }
  }

  async function fetchEncoreVocals(page = 1) {
    currentPage = Math.max(1, page);
    const reqId = ++vocalReqSeq;
    const st = document.getElementById('vsong-status');
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';
    const sortMode = document.getElementById('vfilter-sort')?.value || 'newest';
    st.textContent = sortMode === 'popular'
      ? 'LOADING MOST DOWNLOADED SINGSTAR & ROCK VOCAL HITS...'
      : 'SCANNING CHORUS ENCORE PITCHED VOCAL STEMS...';
    st.classList.remove('hidden');

    try {
      const searchField = document.getElementById('vfilter-field')?.value || 'any';
      const res = await window.SngLoader.searchOnlineSongs({
        query: currentQuery,
        searchField,
        sortMode,
        page: currentPage,
        vocalsOnly: true
      });
      if (activeTab !== 'encore' || reqId !== vocalReqSeq) return;

      const badge = document.getElementById('encore-vocal-count');
      if (badge && sortMode !== 'popular' && !currentQuery && res.found) badge.textContent = Number(res.found).toLocaleString();

      const tag = sortMode === 'popular' ? 'TOP 100 VOCALS' : 'VOCAL TRACKS';
      document.getElementById('vlbl-page').textContent = `PAGE ${currentPage} // ${Number(res.found || 0).toLocaleString()} ${tag}`;
      document.getElementById('vbtn-prev').disabled = currentPage <= 1;
      document.getElementById('vbtn-next').disabled = sortMode === 'popular'
        ? (currentPage * 25 >= Number(res.found || 0))
        : res.songs.length === 0;

      currentSongs = res.songs;
      if (!currentSongs.length) {
        st.textContent = 'NO PITCHED VOCAL TRACKS MATCHED THAT QUERY — TRY ANOTHER BAND OR SONG.';
        return;
      }
      st.classList.add('hidden');
      renderSongRows(currentSongs);
      if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
        selectSong(currentSongs[0]);
      }
    } catch (err) {
      if (activeTab !== 'encore' || reqId !== vocalReqSeq) return;
      st.textContent = `ENCORE CONNECTION ERROR: ${err.message}. TRY THE ULTRASTAR VAULT OR HOUSE DEMOS TAB.`;
    }
  }

  async function fetchUltraStarVault() {
    const reqId = ++vocalReqSeq;
    const st = document.getElementById('vsong-status');
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';
    st.textContent = 'FETCHING OFFICIAL OPEN ULTRASTAR DELUXE CATALOG...';
    st.classList.remove('hidden');

    try {
      const searchField = document.getElementById('vfilter-field')?.value || 'any';
      const res = await window.SngLoader.fetchUltraStarOpenSongs(currentQuery, searchField);
      if (activeTab !== 'ultrastar' || reqId !== vocalReqSeq) return;
      currentSongs = res.songs;
      if (!currentSongs.length) {
        st.textContent = 'NO OPEN ULTRASTAR TRACKS MATCHED THAT FILTER.';
        return;
      }
      st.classList.add('hidden');
      renderSongRows(currentSongs);
      if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
        selectSong(currentSongs[0]);
      }
    } catch (err) {
      if (activeTab !== 'ultrastar' || reqId !== vocalReqSeq) return;
      st.textContent = `ULTRASTAR GITHUB VAULT ERROR: ${err.message}`;
    }
  }

  function buildVocalSongRow(song) {
    const row = document.createElement('div');
    row.className = 'song-row' + (selectedSong && selectedSong.id === song.id ? ' selected' : '');
    row.dataset.songId = song.id;

    const img = document.createElement('img');
    img.className = 'song-thumb';
    img.loading = 'lazy';
    img.src = song.albumArtUrl;
    img.alt = '';
    img.onerror = () => { img.src = song.fallbackArtUrl; };

    const isTruePitched = song.source === 'ultrastar_gh' || Boolean(song.notesData?.hasVocals);
    const best = getBestForSong(song.md5);

    const meta = document.createElement('div');
    meta.className = 'song-main-meta';
    const rankHtml = song.popularRank ? `<span class="top-rank-tag">TOP #${song.popularRank}</span>` : '';
    meta.innerHTML = `
      <div class="song-row-title">${escapeHtml(song.name)}</div>
      <div class="song-row-artist">${escapeHtml(song.artist)}</div>
      <div class="song-row-sub">
        ${rankHtml}
        <span>${escapeHtml(song.charter || 'ULTRASTAR')}</span>
        <span>TIME: ${escapeHtml(song.lengthFormatted || '—')}</span>
      </div>
    `;

    const right = document.createElement('div');
    right.className = 'song-right-meta';
    right.innerHTML = `
      <span class="vocal-type-tag ${isTruePitched ? 'pitched' : ''}">${isTruePitched ? 'PITCHED VOCALS' : 'LYRIC PITCH'}</span>
      ${best ? `<span class="pb-mini-badge">${escapeHtml(best.rank)} • ${best.pct}%</span>` : ''}
    `;

    row.append(img, meta, right);
    row.addEventListener('click', () => selectSong(song));
    row.addEventListener('dblclick', () => {
      selectSong(song);
      launchSelectedVocalSong();
    });
    return row;
  }

  function renderSongRows(songs) {
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';
    for (const song of songs) {
      list.appendChild(buildVocalSongRow(song));
    }
  }

  function syncVocalSongRowsIncremental(songs) {
    const list = document.getElementById('vsong-list');
    const existing = new Set(Array.from(list.children).map((el) => el.dataset.songId));
    for (const song of songs) {
      if (!existing.has(song.id)) {
        list.appendChild(buildVocalSongRow(song));
      }
    }
  }

  function getFilteredVocalSpotifySongs() {
    const q = (document.getElementById('vspotify-filter-input')?.value || '').trim().toLowerCase();
    const fDiff = document.getElementById('vspotify-filter-diff')?.value || 'all';

    let list = spotifyVocalSongs.filter((s) => {
      if (q) {
        const hit =
          s.name.toLowerCase().includes(q) ||
          s.artist.toLowerCase().includes(q) ||
          (s.album || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (fDiff === 'pitched' && !s.notesData?.hasVocals) return false;
      return true;
    });

    if (fDiff === 'sort_artist') {
      list = [...list].sort((a, b) => a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name));
    } else if (fDiff === 'sort_title') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    }

    const cntEl = document.getElementById('vspotify-showing-count');
    if (cntEl) {
      cntEl.textContent = spotifyVocalSongs.length
        ? (list.length === spotifyVocalSongs.length
            ? `${spotifyVocalSongs.length} TRACKS`
            : `SHOWING ${list.length} / ${spotifyVocalSongs.length}`)
        : '';
    }
    return list;
  }

  function selectSong(song) {
    selectedSong = song;
    if (loadedPackage && loadedPackage.songMeta.md5 !== song.md5) {
      loadedPackage = null;
    }
    for (const el of document.querySelectorAll('.song-row')) {
      el.classList.toggle('selected', el.dataset.songId === song.id);
    }

    document.getElementById('vinsp-empty').classList.add('hidden');
    document.getElementById('vinsp-content').classList.remove('hidden');

    const art = document.getElementById('vinsp-art');
    art.src = song.albumArtUrl;
    art.onerror = () => { art.src = song.fallbackArtUrl; };

    document.getElementById('vinsp-length').textContent = song.lengthFormatted || '—';
    document.getElementById('vinsp-title').textContent = song.name;
    document.getElementById('vinsp-artist').textContent = song.artist;
    document.getElementById('vinsp-album').textContent = song.album || '—';
    document.getElementById('vinsp-charter').textContent = song.charter || '—';

    const bgEl = document.getElementById('song-bg-image');
    if (bgEl && song.albumArtUrl && !song.albumArtUrl.startsWith('data:image/svg')) {
      bgEl.style.backgroundImage = `url("${song.albumArtUrl}")`;
      bgEl.classList.add('visible');
    }

    const best = getBestForSong(song.md5);
    const pbBox = document.getElementById('vinsp-pb-box');
    if (best) {
      pbBox.classList.remove('hidden');
      document.getElementById('vinsp-pb-val').textContent = `${best.score.toLocaleString()} (${best.rank} • ${best.pct}%)`;
    } else {
      pbBox.classList.add('hidden');
    }
  }

  /* ==================== STREAMING & VOCAL GAMEPLAY ==================== */

  async function launchSelectedVocalSong() {
    if (!selectedSong || isStreaming) return;
    isStreaming = true;

    const btn = document.getElementById('btn-sing-now');
    const progBox = document.getElementById('vstream-box');
    const stageTxt = document.getElementById('vstream-text');
    const pctTxt = document.getElementById('vstream-pct');
    const fill = document.getElementById('vstream-fill');

    btn.disabled = true;
    progBox.classList.remove('hidden');
    const report = (msg, pct) => {
      stageTxt.textContent = msg.toUpperCase();
      pctTxt.textContent = `${pct}%`;
      fill.style.width = `${pct}%`;
    };

    try {
      window.AudioEngine.ensureContext();
      if (!singers[0].active || (settings.partyMode !== 'solo' &&
          !singers[1].active && settings.device2Id !== 'none')) {
        await enableMicrophone();
      }

      let pkg = loadedPackage;
      if (!pkg || pkg.songMeta.md5 !== selectedSong.md5) {
        if (selectedSong.source === 'builtin') {
          report('Building synth vocal stems...', 40);
          pkg = window.AudioEngine.buildBuiltinSongPackage(selectedSong.id);
        } else if (selectedSong.source === 'ultrastar_gh') {
          pkg = await window.SngLoader.loadUltraStarGithubSong(selectedSong, report);
        } else if (selectedSong.source === 'online') {
          pkg = await window.SngLoader.loadOnlineSongPackage(selectedSong, report);
        }
        loadedPackage = pkg;
      }

      let vocalData = pkg?.parsedChart?.vocals;
      if (!vocalData && pkg?.parsedChart?.lyrics?.length) {
        vocalData = window.ChartParser.synthesizeFallbackVocalsFromLyrics(
          pkg.parsedChart.lyrics,
          pkg.parsedChart.tracks?.guitar
        );
      }

      if (!vocalData || !vocalData.notes || vocalData.notes.length === 0) {
        throw new Error('THIS CHART HAS NO VOCAL NOTES OR LYRICS — PICK ANOTHER TRACK.');
      }

      report('Decoding multi-track audio stems...', 96);
      const fallbackDur = (selectedSong.songLengthMs || 150000) / 1000;
      await window.AudioEngine.prepareSongAudio(pkg.audioFiles, pkg.preDecodedStems, fallbackDur);

      const diff = document.getElementById('vsetup-difficulty').value || 'medium';
      const guideVol = Number(document.getElementById('vsetup-guide').value);
      const songSpeed = (Number(document.getElementById('vsetup-speed').value) || 100) / 100;
      const octFlex = document.getElementById('vchk-octave').checked;

      settings.difficulty = diff;
      settings.vocalGuideVol = Number.isFinite(guideVol) ? guideVol : 45;
      settings.octaveFlex = octFlex;
      saveSettings();

      window.AudioEngine.setVocalGuideVolume(settings.vocalGuideVol / 100);
      updateVocalBusLevels();

      progBox.classList.add('hidden');
      startVocalGameplay({
        songMeta: pkg.songMeta,
        vocalData,
        lyrics: pkg.parsedChart.lyrics || [],
        difficulty: diff,
        partyMode: settings.partyMode,
        songSpeed
      });
    } catch (err) {
      console.error(err);
      stageTxt.textContent = `ERROR: ${err.message}`;
      pctTxt.textContent = 'ERR';
    } finally {
      isStreaming = false;
      btn.disabled = false;
    }
  }

  function startVocalGameplay(cfg) {
    stopVocalGameplay();
    if (document.activeElement?.blur) document.activeElement.blur();
    showScreen('vscreen-stage');

    session = cfg;
    vNotes = cfg.vocalData.notes.map((n) => ({
      ...n,
      // Forgiving effective duration (holding 72% of syllable reaches full 100% tube fill!)
      effDur: Math.max(0.035, n.duration * NOTE_FULL_CREDIT_RATIO),
      weight: n.duration * (n.isGolden ? 2 : 1),
      sungSec: 0,
      p1SungSec: 0,
      p2SungSec: 0,
      hitRatio: 0,
      p1Ratio: 0,
      p2Ratio: 0,
      harmonyActive: false,
      goldenAwarded: false,
      p1Golden: false,
      p2Golden: false
    }));

    vPhrases = cfg.vocalData.phrases.map((p) => {
      const effTotal = p.noteIds.reduce((s, id) => s + vNotes[id].effDur, 0);
      return {
        ...p,
        completed: false,
        effTotal: Math.max(0.05, effTotal),
        earnedSec: 0,
        p1EarnedSec: 0,
        p2EarnedSec: 0
      };
    });

    activePhraseIdx = 0;
    cameraCenterPitch = vPhrases[0]?.centerPitch || 60;

    score = 0;
    earnedWeight = 0;
    harmonyBonusPts = 0;
    maxPossibleWeight = Math.max(0.1, vNotes.reduce((sum, n) => sum + n.weight, 0));
    goldenTotal = vNotes.filter((n) => n.isGolden).length;
    goldenEarned = 0;
    phraseStreak = 0;
    bestPhraseStreak = 0;
    phrasesJudged = 0;
    awesomePhrases = 0;
    spMeter = 0;
    spActive = false;
    outroUnmuted = false;
    outroFinishAtMs = 0;
    lastLyricKey = '';

    for (const s of singers) {
      s.dispPitch = null;
      s.isLocked = false;
      s.cometTrail.length = 0;
      s.earnedWeight = 0;
      s.phraseBonusPts = 0;
      s.score = 0;
      s.phraseStreak = 0;
      s.bestPhraseStreak = 0;
      s.awesomePhrases = 0;
      s.goldenEarned = 0;
    }

    sparks.length = 0;
    phrasePopups.length = 0;

    resizeCanvas();
    if (window.Stage3D) {
      window.Stage3D.setSongData({
        parsedChart: loadedPackage?.parsedChart || {
          vocals: cfg.vocalData,
          lyrics: cfg.lyrics,
          beatLines: [],
          tracks: {},
          bandCues: { drums: [], venueCuts: [] }
        },
        gameMode: 'vocals',
        genre: cfg.songMeta?.genre,
        activeInstrument: 'vocals'
      });
      window.Stage3D.setStageVisible(true);
    }

    window.AudioEngine.startPlayback({
      fromSongTime: -window.AudioEngine.PRE_ROLL_SEC,
      rate: cfg.songSpeed,
      instrument: 'vocals'
    });
    window.AudioEngine.setVocalGuideVolume(settings.vocalGuideVol / 100);

    const isDuel = cfg.partyMode === 'duel';
    const isCoop = cfg.partyMode === 'coop';
    document.getElementById('vhud-solo-box').classList.toggle('hidden', isDuel);
    document.getElementById('vhud-duel-box').classList.toggle('hidden', !isDuel);
    document.getElementById('vhud-score-lbl').textContent = isCoop ? 'CO-OP DUET SCORE' : 'VOCAL SCORE';

    const stemTag = window.AudioEngine.hasIsolatedStems() ? 'ISOLATED VOCAL STEM' : 'MASTER BACKING';
    const modeTag = isDuel ? '1V1 DUEL' : (isCoop ? '2P TOGETHER' : cfg.difficulty.toUpperCase());
    document.getElementById('vhud-title').textContent = cfg.songMeta.name;
    document.getElementById('vhud-artist').textContent = `${cfg.songMeta.artist} • ${stemTag}`;
    document.getElementById('vhud-diff').textContent = modeTag;
    document.getElementById('vhud-lyrics-cur').innerHTML = '';
    document.getElementById('vhud-lyrics-next').textContent = '';
    document.getElementById('voverlay-pause').classList.add('hidden');
    syncStageQuickButtonsDOM();

    gameActive = true;
    gamePaused = false;
    lastFrameMs = performance.now();
    rafId = requestAnimationFrame(vocalLoop);
  }

  function stopVocalGameplay() {
    gameActive = false;
    gamePaused = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.AudioEngine.stopPlayback();
  }

  function getCalibratedTime() {
    const raw = window.AudioEngine.getSongTime();
    return raw - (settings.audioOffsetMs / 1000) * (session?.songSpeed || 1);
  }

  function evaluateSingerOnNote(singer, curNote, tol, t) {
    singer.isLocked = false;
    singer.dispPitch = null;
    if (!singer.voice.voiced) return;

    const refPitch = curNote && !curNote.isTalkie ? curNote.pitch : Math.round(cameraCenterPitch);
    let disp = getDisplayPitch(singer.voice.midiFloat, refPitch);

    if (curNote) {
      if (curNote.isTalkie) {
        singer.isLocked = true;
      } else {
        const err = Math.abs(getPitchErrorSemitones(singer.voice.midiFloat, curNote.pitch));
        if (err <= tol) {
          singer.isLocked = true;
          // Smooth SingStar magnetic snap inside pitch window
          const pull = 1 - (err / tol) * 0.48;
          disp = disp + (curNote.pitch - disp) * pull;
        }
      }
    }

    singer.dispPitch = disp;
    singer.cometTrail.push({ time: t, pitch: disp, locked: singer.isLocked });
    while (singer.cometTrail.length > 135 || (singer.cometTrail.length && t - singer.cometTrail[0].time > 3.0)) {
      singer.cometTrail.shift();
    }
  }

  /**
   * Authentic SingStar / UltraStar 100,000-point scoring formula:
   * - Up to 85,000 base pitch points (100% reachable when tubes fill to 100%)
   * - Up to 15,000 phrase streak & Vocal Overdrive bonus points
   */
  function computeSingStarScore(weightEarned, bonusPts) {
    const basePts = (Math.min(maxPossibleWeight, weightEarned) / maxPossibleWeight) * 85000;
    return Math.round(basePts + bonusPts);
  }

  function vocalLoop(nowMs) {
    if (!gameActive) return;
    rafId = requestAnimationFrame(vocalLoop);

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    if (gamePaused) return;

    const t = getCalibratedTime();
    const tol = DIFF_TOLERANCE[session.difficulty] || 2.05;
    const mode = session.partyMode || 'solo';
    const isTwoPlayer = mode === 'duel' || mode === 'coop';

    // Find active note with ±45ms SingStar timing slop window!
    let curNote = null;
    for (let i = 0; i < vNotes.length; i++) {
      const n = vNotes[i];
      if (n.endTime < t - 0.045) continue;
      if (n.startTime > t + 0.045) break;
      if (t >= n.startTime - 0.045 && t <= n.endTime + 0.045) {
        curNote = n;
        break;
      }
    }

    while (activePhraseIdx + 1 < vPhrases.length && t > vPhrases[activePhraseIdx].endTime + 0.35) {
      activePhraseIdx++;
    }
    const targetCenter = vPhrases[activePhraseIdx]?.centerPitch || 60;
    cameraCenterPitch += (targetCenter - cameraCenterPitch) * Math.min(1, dt * 4.5);

    const hintPitch = curNote && !curNote.isTalkie ? curNote.pitch : Math.round(cameraCenterPitch);
    pollAllSingers(hintPitch);

    evaluateSingerOnNote(singers[0], curNote, tol, t);
    if (isTwoPlayer) {
      evaluateSingerOnNote(singers[1], curNote, tol, t);
    }

    const p1Locked = singers[0].isLocked;
    const p2Locked = isTwoPlayer && singers[1].isLocked;

    if (curNote) {
      const songDt = dt * session.songSpeed;
      const ph = vPhrases[curNote.phraseIdx];

      // Player 1 accumulation
      if (p1Locked && curNote.p1Ratio < 1) {
        const prevRatio = curNote.p1Ratio;
        curNote.p1SungSec = Math.min(curNote.effDur, curNote.p1SungSec + songDt);
        curNote.p1Ratio = Math.min(1, curNote.p1SungSec / curNote.effDur);
        const deltaRatio = curNote.p1Ratio - prevRatio;
        singers[0].earnedWeight += deltaRatio * curNote.weight;
        if (spActive) singers[0].phraseBonusPts += deltaRatio * (curNote.weight / maxPossibleWeight) * 8000;
        if (ph) ph.p1EarnedSec += deltaRatio * curNote.effDur;
      }

      // Player 2 accumulation
      if (p2Locked && curNote.p2Ratio < 1) {
        const prevRatio = curNote.p2Ratio;
        curNote.p2SungSec = Math.min(curNote.effDur, curNote.p2SungSec + songDt);
        curNote.p2Ratio = Math.min(1, curNote.p2SungSec / curNote.effDur);
        const deltaRatio = curNote.p2Ratio - prevRatio;
        singers[1].earnedWeight += deltaRatio * curNote.weight;
        if (spActive) singers[1].phraseBonusPts += deltaRatio * (curNote.weight / maxPossibleWeight) * 8000;
        if (ph) ph.p2EarnedSec += deltaRatio * curNote.effDur;
      }

      // Shared / Combined Note Progress (for Solo & Co-op Together)
      const eitherLocked = mode === 'solo' ? p1Locked : (p1Locked || p2Locked);
      const bothHarmony = mode === 'coop' && p1Locked && p2Locked;
      curNote.harmonyActive = bothHarmony;

      if (eitherLocked && curNote.hitRatio < 1) {
        const prevHit = curNote.hitRatio;
        const boostRate = bothHarmony ? 1.18 : 1.0;
        curNote.sungSec = Math.min(curNote.effDur, curNote.sungSec + songDt * boostRate);
        curNote.hitRatio = Math.min(1, curNote.sungSec / curNote.effDur);
        const deltaHit = curNote.hitRatio - prevHit;
        earnedWeight += deltaHit * curNote.weight;
        if (ph) ph.earnedSec += deltaHit * curNote.effDur;

        if (spActive) {
          harmonyBonusPts += deltaHit * (curNote.weight / maxPossibleWeight) * 8000;
        }
      }

      if (bothHarmony) {
        // Co-op Unison Harmony Bonus!
        harmonyBonusPts += (songDt / Math.max(10, vNotes.length * 0.35)) * 7500;
        spMeter = Math.min(1, spMeter + songDt * 0.045);
      }

      // Golden Note Completion Awards
      if (curNote.isGolden) {
        if (p1Locked && !curNote.p1Golden && curNote.p1Ratio >= 0.85) {
          curNote.p1Golden = true;
          singers[0].goldenEarned++;
        }
        if (p2Locked && !curNote.p2Golden && curNote.p2Ratio >= 0.85) {
          curNote.p2Golden = true;
          singers[1].goldenEarned++;
        }
        const checkRatio = mode === 'duel' ? Math.max(curNote.p1Ratio, curNote.p2Ratio) : curNote.hitRatio;
        if (!curNote.goldenAwarded && checkRatio >= 0.85) {
          curNote.goldenAwarded = true;
          goldenEarned++;
          spMeter = Math.min(1, spMeter + 0.15);
          window.AudioEngine.playStarNoteSpark();
        }
      }

      // Update live scores
      singers[0].score = computeSingStarScore(singers[0].earnedWeight, singers[0].phraseBonusPts);
      singers[1].score = computeSingStarScore(singers[1].earnedWeight, singers[1].phraseBonusPts);
      score = mode === 'duel'
        ? Math.max(singers[0].score, singers[1].score)
        : computeSingStarScore(earnedWeight, singers[0].phraseBonusPts + harmonyBonusPts);

      // Spawn plasma sparks for locked singers
      if ((p1Locked || p2Locked) && Math.random() < 0.68) {
        const sparkColor = bothHarmony || curNote.isGolden
          ? '#ffe066'
          : (p1Locked && !p2Locked ? '#38e8ff' : '#ff334b');
        sparks.push({
          pitch: curNote.isTalkie ? cameraCenterPitch : curNote.pitch,
          vx: -42 - Math.random() * 92,
          vy: (Math.random() - 0.5) * 115,
          size: 2.6 + Math.random() * 3.6,
          color: sparkColor,
          life: 1.0
        });
      }
    } else {
      const loudShout = (singers[0].voice.voiced && singers[0].voice.rms > 0.08) ||
        (isTwoPlayer && singers[1].voice.voiced && singers[1].voice.rms > 0.08);
      if (loudShout && spMeter >= 0.5 && !spActive) {
        activateVocalOverdrive();
      }
    }

    if (spActive) {
      spMeter -= dt / 8.0;
      if (spMeter <= 0) {
        spMeter = 0;
        spActive = false;
      }
    }

    // Phrase Completion Judgment (Tuned to rewarding SingStar / UltraStar thresholds!)
    const phraseShareBonus = 12000 / Math.max(1, vPhrases.length);
    for (const ph of vPhrases) {
      if (!ph.completed && t > ph.endTime + 0.08) {
        ph.completed = true;
        phrasesJudged++;

        if (mode === 'duel') {
          const r1 = Math.min(1, ph.p1EarnedSec / ph.effTotal);
          const r2 = Math.min(1, ph.p2EarnedSec / ph.effTotal);
          const j1 = judgeSingerPhrase(singers[0], r1, phraseShareBonus);
          const j2 = judgeSingerPhrase(singers[1], r2, phraseShareBonus);
          singers[0].score = computeSingStarScore(singers[0].earnedWeight, singers[0].phraseBonusPts);
          singers[1].score = computeSingStarScore(singers[1].earnedWeight, singers[1].phraseBonusPts);
          score = Math.max(singers[0].score, singers[1].score);

          phrasePopups.push({
            text: `P1 ${j1.label} (${Math.round(r1 * 100)}%)  //  P2 ${j2.label} (${Math.round(r2 * 100)}%)`,
            color: r1 >= r2 ? '#38e8ff' : '#ff4d63',
            life: 1.15,
            yOff: 0
          });
        } else {
          const ratio = Math.min(1, ph.earnedSec / ph.effTotal);
          const j = judgeSingerPhrase(singers[0], ratio, phraseShareBonus);
          phraseStreak = singers[0].phraseStreak;
          bestPhraseStreak = singers[0].bestPhraseStreak;
          awesomePhrases = singers[0].awesomePhrases;
          score = computeSingStarScore(earnedWeight, singers[0].phraseBonusPts + harmonyBonusPts);

          phrasePopups.push({
            text: `${j.label} ${Math.round(ratio * 100)}%`,
            color: j.color,
            life: 1.05,
            yOff: 0
          });
        }
      }
    }

    if (window.Stage3D && window.Stage3D.isEnabled()) {
      window.Stage3D.renderFrame({
        songTime: t,
        dt,
        spActive,
        soloActive: false,
        rockMeter: 0.72,
        heldFrets: null,
        liveVocalRms: Math.max(singers[0].voice?.rms || 0, singers[1].voice?.rms || 0),
        liveVocalPitch: singers[0].voice?.voiced ? singers[0].voice.midiFloat : 0
      });
      const bEl = document.getElementById('vhud-btn-3dband');
      const wantTxt = `3D BAND: ON • ${window.Stage3D.getCurrentCameraLabel()}`;
      if (bEl && bEl.textContent !== wantTxt) bEl.textContent = wantTxt;
    }

    renderVocalStage(t, dt);
    updateVocalHudDOM(t);

    // Full Outro Playback
    const lastEnd = vNotes.length ? vNotes[vNotes.length - 1].endTime : 0;
    const songDur = Math.max(window.AudioEngine.getDuration(), lastEnd + 1.5);

    if (t > lastEnd + 0.4 && !outroUnmuted) {
      outroUnmuted = true;
      window.AudioEngine.unmuteForOutro();
    }

    const audDone = window.AudioEngine.hasAllAudioEnded() || t >= songDur + 1.2;
    if (t >= lastEnd + 0.8 && audDone) {
      if (outroFinishAtMs === 0) outroFinishAtMs = nowMs + 600;
      else if (nowMs >= outroFinishAtMs) finishVocalSong();
    }
  }

  function judgeSingerPhrase(singer, ratio, maxBonus) {
    if (ratio >= 0.75) {
      singer.phraseStreak++;
      singer.awesomePhrases++;
      if (singer.phraseStreak > singer.bestPhraseStreak) singer.bestPhraseStreak = singer.phraseStreak;
      singer.phraseBonusPts += maxBonus;
      spMeter = Math.min(1, spMeter + 0.18);
      return { label: 'AWESOME!', color: '#ffe066' };
    }
    if (ratio >= 0.56) {
      singer.phraseStreak++;
      singer.awesomePhrases++;
      if (singer.phraseStreak > singer.bestPhraseStreak) singer.bestPhraseStreak = singer.phraseStreak;
      singer.phraseBonusPts += maxBonus * 0.68;
      spMeter = Math.min(1, spMeter + 0.10);
      return { label: 'GREAT!', color: '#38e8ff' };
    }
    if (ratio >= 0.36) {
      singer.phraseBonusPts += maxBonus * 0.35;
      return { label: 'GOOD', color: '#52e66a' };
    }
    if (ratio >= 0.18) {
      singer.phraseStreak = 0;
      return { label: 'OKAY', color: '#b5c2d1' };
    }
    singer.phraseStreak = 0;
    return { label: 'MISS', color: '#c45a45' };
  }

  function activateVocalOverdrive() {
    if (spActive || spMeter < 0.5) return;
    spActive = true;
    window.AudioEngine.playStarPowerDeploy();
    phrasePopups.push({ text: 'VOCAL OVERDRIVE 2X!', color: '#38e8ff', life: 1.2, yOff: -24 });
  }

  function getPhraseMultiplier() {
    if (phraseStreak >= 6) return 4;
    if (phraseStreak >= 4) return 3;
    if (phraseStreak >= 2) return 2;
    return 1;
  }

  /* ==================== DARK Y2K GRUNGE SINGSTAR PITCH-TUBE RENDERER ==================== */

  function resizeCanvas() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.floor(cw * dpr);
    canvas.height = Math.floor(ch * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function renderVocalStage(t, dt) {
    if (!ctx2d) return;
    ctx2d.clearRect(0, 0, cw, ch);

    const mode = session?.partyMode || 'solo';
    const isDuel = mode === 'duel';
    const isTwoPlayer = isDuel || mode === 'coop';
    const isDark = settings.darkClubTheme;

    const staffTop = Math.max(115, ch * 0.21);
    const staffBot = Math.min(ch - 150, ch * 0.72);
    const staffH = staffBot - staffTop;
    const playheadX = Math.max(170, cw * 0.27);
    const pxPerSec = Math.max(155, cw * 0.17);

    const semiSpan = 9.5;
    const pitchToY = (p) => {
      const norm = (p - (cameraCenterPitch - semiSpan)) / (semiSpan * 2);
      return staffBot - norm * staffH;
    };

    // 1. Dark Brushed-Obsidian / Gunmetal Staff Housing (translucent when PS2 3D Band Stage is ON!)
    const s3dOn = Boolean(window.Stage3D && window.Stage3D.isEnabled());
    ctx2d.save();
    ctx2d.fillStyle = spActive
      ? (s3dOn ? 'rgba(6, 22, 34, 0.48)' : 'rgba(6, 22, 34, 0.92)')
      : (isDark
          ? (s3dOn ? 'rgba(5, 7, 12, 0.46)' : 'rgba(5, 7, 12, 0.92)')
          : (s3dOn ? 'rgba(14, 11, 10, 0.46)' : 'rgba(14, 11, 10, 0.89)'));
    ctx2d.fillRect(0, staffTop - 16, cw, staffH + 32);

    ctx2d.strokeStyle = spActive ? '#38e8ff' : (isDark ? '#3a4c61' : '#c99b42');
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.moveTo(0, staffTop - 16);
    ctx2d.lineTo(cw, staffTop - 16);
    ctx2d.moveTo(0, staffBot + 16);
    ctx2d.lineTo(cw, staffBot + 16);
    ctx2d.stroke();

    // Semitone guide wires
    const minP = Math.floor(cameraCenterPitch - semiSpan) + 1;
    const maxP = Math.ceil(cameraCenterPitch + semiSpan) - 1;
    ctx2d.font = '700 11px "Oswald", sans-serif';
    ctx2d.textAlign = 'left';

    for (let p = minP; p <= maxP; p++) {
      const py = pitchToY(p);
      const pc = ((p % 12) + 12) % 12;
      const isNaturalC = pc === 0;
      const isNatural = [0, 2, 4, 5, 7, 9, 11].includes(pc);

      ctx2d.beginPath();
      ctx2d.moveTo(52, py);
      ctx2d.lineTo(cw, py);
      ctx2d.strokeStyle = isNaturalC
        ? (isDark ? 'rgba(92, 168, 214, 0.28)' : 'rgba(216, 171, 78, 0.30)')
        : (isNatural ? 'rgba(215, 230, 250, 0.07)' : 'rgba(255, 255, 255, 0.025)');
      ctx2d.lineWidth = isNaturalC ? 1.8 : 1;
      ctx2d.stroke();

      if (isNatural) {
        ctx2d.fillStyle = isNaturalC
          ? (isDark ? '#7fd4ff' : '#f2c96b')
          : 'rgba(165, 180, 198, 0.45)';
        ctx2d.fillText(NOTE_NAMES[pc] + (Math.floor(p / 12) - 1), 14, py + 4);
      }
    }

    // Phrase divider lines
    const minVisTime = t - playheadX / pxPerSec - 0.5;
    const maxVisTime = t + (cw - playheadX) / pxPerSec + 0.5;

    for (const ph of vPhrases) {
      if (ph.endTime < minVisTime) continue;
      if (ph.startTime > maxVisTime) break;
      const px = playheadX + (ph.endTime - t) * pxPerSec;
      ctx2d.save();
      ctx2d.setLineDash([6, 6]);
      ctx2d.beginPath();
      ctx2d.moveTo(px, staffTop - 10);
      ctx2d.lineTo(px, staffBot + 10);
      ctx2d.strokeStyle = isDark ? 'rgba(110, 145, 180, 0.18)' : 'rgba(216, 171, 78, 0.18)';
      ctx2d.lineWidth = 1.4;
      ctx2d.stroke();
      ctx2d.restore();
    }

    // 2. Render Vocal Pitch Tubes (Solo, Co-op Harmony, or Duel Split Cyan/Crimson!)
    const tubeH = Math.max(14, (staffH / (semiSpan * 2)) * 0.98);

    for (let i = 0; i < vNotes.length; i++) {
      const n = vNotes[i];
      if (n.endTime < minVisTime) continue;
      if (n.startTime > maxVisTime) break;

      const x1 = playheadX + (n.startTime - t) * pxPerSec;
      const x2 = Math.max(x1 + 8, playheadX + (n.endTime - t) * pxPerSec);
      const w = x2 - x1;
      const ny = n.isTalkie ? pitchToY(cameraCenterPitch) : pitchToY(n.pitch);

      if (n.isSlide && i > 0) {
        const prev = vNotes[i - 1];
        const px2 = playheadX + (prev.endTime - t) * pxPerSec;
        const py = prev.isTalkie ? pitchToY(cameraCenterPitch) : pitchToY(prev.pitch);
        ctx2d.beginPath();
        ctx2d.moveTo(px2, py);
        ctx2d.bezierCurveTo((px2 + x1) * 0.5, py, (px2 + x1) * 0.5, ny, x1, ny);
        ctx2d.strokeStyle = isDark ? 'rgba(92, 198, 235, 0.45)' : 'rgba(242, 201, 107, 0.55)';
        ctx2d.lineWidth = tubeH * 0.52;
        ctx2d.stroke();
      }

      if (n.isTalkie) {
        const th = tubeH * 2.1;
        roundRect(ctx2d, x1, ny - th * 0.5, w, th, 5);
        ctx2d.fillStyle = 'rgba(20, 26, 36, 0.78)';
        ctx2d.fill();
        const fillR = isDuel ? Math.max(n.p1Ratio, n.p2Ratio) : n.hitRatio;
        if (fillR > 0.01) {
          roundRect(ctx2d, x1, ny - th * 0.5, w * fillR, th, 5);
          ctx2d.fillStyle = 'rgba(56, 232, 255, 0.45)';
          ctx2d.fill();
        }
        ctx2d.save();
        ctx2d.setLineDash([5, 4]);
        ctx2d.strokeStyle = '#ffe066';
        ctx2d.lineWidth = 2;
        ctx2d.stroke();
        ctx2d.restore();
      } else {
        // Drop shadow
        roundRect(ctx2d, x1 + 2, ny - tubeH * 0.5 + 3, w, tubeH, tubeH * 0.48);
        ctx2d.fillStyle = 'rgba(0, 0, 0, 0.8)';
        ctx2d.fill();

        // Unfilled metallic tube casing
        roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
        ctx2d.fillStyle = n.isGolden ? '#2e2209' : (isDark ? '#141b26' : '#241c19');
        ctx2d.fill();

        if (isDuel) {
          // SINGSTAR 1V1 DUEL: Top half fills Cyan (P1), Bottom half fills Crimson (P2)!
          if (n.p1Ratio > 0.01 || n.p2Ratio > 0.01) {
            ctx2d.save();
            roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
            ctx2d.clip();
            if (n.p1Ratio > 0.01) {
              ctx2d.fillStyle = '#38e8ff';
              ctx2d.fillRect(x1, ny - tubeH * 0.5, w * n.p1Ratio, tubeH * 0.5);
            }
            if (n.p2Ratio > 0.01) {
              ctx2d.fillStyle = '#ff334b';
              ctx2d.fillRect(x1, ny, w * n.p2Ratio, tubeH * 0.5);
            }
            ctx2d.restore();
          }
        } else if (n.hitRatio > 0.01) {
          // SOLO OR CO-OP TOGETHER PLASMA FILL
          const fillW = Math.min(w, Math.max(tubeH * 0.55, w * n.hitRatio));
          ctx2d.save();
          roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
          ctx2d.clip();

          const fGrad = ctx2d.createLinearGradient(0, ny - tubeH * 0.5, 0, ny + tubeH * 0.5);
          if (n.isGolden || n.harmonyActive) {
            fGrad.addColorStop(0, '#fff9d6');
            fGrad.addColorStop(0.5, '#ffd24c');
            fGrad.addColorStop(1, '#b87409');
          } else {
            fGrad.addColorStop(0, '#dcFBff');
            fGrad.addColorStop(0.5, '#38e8ff');
            fGrad.addColorStop(1, '#0d6885');
          }
          ctx2d.fillStyle = fGrad;
          ctx2d.fillRect(x1, ny - tubeH * 0.5, fillW, tubeH);
          ctx2d.restore();
        }

        // Crisp tube outline
        roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
        ctx2d.lineWidth = n.isGolden ? 2.4 : 1.8;
        ctx2d.strokeStyle = n.isGolden
          ? '#ffe066'
          : (spActive ? '#38e8ff' : (isDark ? '#667c94' : '#b89f7d'));
        ctx2d.stroke();
      }

      if (n.lyric) {
        const isNow = t >= n.startTime - 0.05 && t <= n.endTime + 0.06;
        ctx2d.font = isNow ? '700 14px "Oswald", sans-serif' : '500 12.5px "Oswald", sans-serif';
        ctx2d.textAlign = 'left';
        ctx2d.fillStyle = isNow ? '#ffe066' : 'rgba(220, 230, 242, 0.80)';
        ctx2d.fillText(n.lyric, x1, ny + tubeH * 0.5 + 16);
      }
    }

    // 3. Vertical Playhead Bar
    const anyLocked = singers[0].isLocked || (isTwoPlayer && singers[1].isLocked);
    ctx2d.beginPath();
    ctx2d.moveTo(playheadX, staffTop - 16);
    ctx2d.lineTo(playheadX, staffBot + 16);
    ctx2d.strokeStyle = anyLocked ? '#ffe066' : 'rgba(210, 224, 240, 0.50)';
    ctx2d.lineWidth = anyLocked ? 3.5 : 2;
    ctx2d.stroke();

    // 4. Render P1 (Cyan) & P2 (Crimson) Live Pitch Ribbons & Comets!
    drawSingerComet(singers[0], t, playheadX, pxPerSec, staffTop, staffBot, pitchToY, '#38e8ff', '#f27916');
    if (isTwoPlayer) {
      drawSingerComet(singers[1], t, playheadX, pxPerSec, staffTop, staffBot, pitchToY, '#ff334b', '#b83280');
    }

    // 5. Sparks & Phrase Judgment Popups
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.life -= dt * 3.2;
      if (sp.life <= 0) { sparks.splice(i, 1); continue; }
      const sy = pitchToY(sp.pitch) + (1 - sp.life) * sp.vy * 0.4;
      const sx = playheadX + (1 - sp.life) * sp.vx * 0.4;
      ctx2d.beginPath();
      ctx2d.arc(sx, sy, sp.size * sp.life, 0, Math.PI * 2);
      ctx2d.fillStyle = sp.color;
      ctx2d.fill();
    }

    for (let i = phrasePopups.length - 1; i >= 0; i--) {
      const pp = phrasePopups[i];
      pp.life -= dt * 0.92;
      pp.yOff -= dt * 24;
      if (pp.life <= 0) { phrasePopups.splice(i, 1); continue; }
      ctx2d.save();
      ctx2d.font = isDuel ? '700 21px "New Rocker", Georgia, serif' : '700 28px "New Rocker", Georgia, serif';
      ctx2d.textAlign = 'center';
      ctx2d.globalAlpha = Math.min(1, pp.life * 1.2);
      const px = isDuel ? Math.max(playheadX + 180, cw * 0.5) : playheadX + 125;
      ctx2d.fillStyle = '#000';
      ctx2d.fillText(pp.text, px + 3, staffTop + 34 + pp.yOff);
      ctx2d.fillStyle = pp.color;
      ctx2d.fillText(pp.text, px, staffTop + 31 + pp.yOff);
      ctx2d.restore();
    }

    ctx2d.restore();
  }

  function drawSingerComet(singer, t, playheadX, pxPerSec, staffTop, staffBot, pitchToY, lockColor, offColor) {
    const trail = singer.cometTrail;
    if (trail.length > 1) {
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1];
        const b = trail[i];
        if (b.time - a.time > 0.14) continue;
        const ax = playheadX + (a.time - t) * pxPerSec;
        const bx = playheadX + (b.time - t) * pxPerSec;
        if (bx < 48) continue;
        const ay = Math.max(staffTop - 8, Math.min(staffBot + 8, pitchToY(a.pitch)));
        const by = Math.max(staffTop - 8, Math.min(staffBot + 8, pitchToY(b.pitch)));

        ctx2d.beginPath();
        ctx2d.moveTo(ax, ay);
        ctx2d.lineTo(bx, by);
        ctx2d.strokeStyle = b.locked ? lockColor : offColor;
        ctx2d.globalAlpha = b.locked ? 0.95 : 0.62;
        ctx2d.lineWidth = b.locked ? 4.2 : 2.3;
        ctx2d.stroke();
      }
      ctx2d.globalAlpha = 1;
    }

    if (singer.dispPitch !== null) {
      const cy = Math.max(staffTop - 6, Math.min(staffBot + 6, pitchToY(singer.dispPitch)));
      ctx2d.save();
      ctx2d.shadowBlur = singer.isLocked ? 20 : 10;
      ctx2d.shadowColor = singer.isLocked ? lockColor : offColor;
      ctx2d.beginPath();
      ctx2d.arc(playheadX, cy, singer.isLocked ? 9.5 : 6.8, 0, Math.PI * 2);
      ctx2d.fillStyle = singer.isLocked ? '#ffffff' : offColor;
      ctx2d.fill();
      ctx2d.lineWidth = 2.6;
      ctx2d.strokeStyle = singer.isLocked ? lockColor : '#000000';
      ctx2d.stroke();
      ctx2d.restore();
    }
  }

  function updateVocalHudDOM(t) {
    const mode = session?.partyMode || 'solo';
    if (mode === 'duel') {
      const s1 = singers[0].score;
      const s2 = singers[1].score;
      const pct1 = Math.min(100, (singers[0].earnedWeight / maxPossibleWeight) * 100);
      const pct2 = Math.min(100, (singers[1].earnedWeight / maxPossibleWeight) * 100);

      document.getElementById('vhud-p1-score').textContent = s1.toLocaleString();
      document.getElementById('vhud-p2-score').textContent = s2.toLocaleString();
      document.getElementById('vhud-p1-pct').textContent = `${pct1.toFixed(0)}% PITCH`;
      document.getElementById('vhud-p2-pct').textContent = `${pct2.toFixed(0)}% PITCH`;

      const leadEl = document.getElementById('vhud-duel-lead');
      if (Math.abs(s1 - s2) < 150) {
        leadEl.textContent = 'SINGSTAR DUEL — NECK & NECK!';
        leadEl.style.color = '#ffe066';
      } else if (s1 > s2) {
        leadEl.textContent = `P1 CYAN LEADS (+${(s1 - s2).toLocaleString()})`;
        leadEl.style.color = '#38e8ff';
      } else {
        leadEl.textContent = `P2 CRIMSON LEADS (+${(s2 - s1).toLocaleString()})`;
        leadEl.style.color = '#ff4d63';
      }
    } else {
      document.getElementById('vhud-score').textContent = score.toLocaleString();
      const mult = getPhraseMultiplier() * (spActive ? 2 : 1);
      document.getElementById('vhud-mult').innerHTML = `${mult}<span>X</span>`;
      document.getElementById('vhud-streak').textContent = mode === 'coop'
        ? `${phraseStreak} STREAK • HARMONY +${Math.round(harmonyBonusPts).toLocaleString()}`
        : `${phraseStreak} PHRASE STREAK`;

      const stars = Math.min(5, Math.floor(score / 17000));
      document.getElementById('vhud-stars').textContent = '★'.repeat(stars) + '☆'.repeat(5 - stars);
    }

    const spFill = document.getElementById('vhud-sp-fill');
    if (spFill) spFill.style.width = `${Math.round(spMeter * 100)}%`;
    const spLbl = document.getElementById('vhud-sp-lbl');
    if (spLbl) {
      spLbl.textContent = spActive
        ? 'OVERDRIVE 2X ACTIVE!'
        : (spMeter >= 0.5 ? 'READY — SHOUT OR PRESS SPACE!' : `OVERDRIVE ${Math.round(spMeter * 100)}%`);
    }

    const dur = Math.max(window.AudioEngine.getDuration(), vNotes.length ? vNotes[vNotes.length - 1].endTime + 1.5 : 10);
    const clamped = Math.max(0, t);
    document.getElementById('vhud-time-fill').style.width = `${Math.min(100, (clamped / dur) * 100).toFixed(1)}%`;
    document.getElementById('vhud-time-cur').textContent = formatSec(clamped);
    document.getElementById('vhud-time-tot').textContent = formatSec(dur);

    updateBottomKaraokeBox(t);
  }

  function updateBottomKaraokeBox(t) {
    let pIdx = -1;
    for (let i = 0; i < vPhrases.length; i++) {
      const p = vPhrases[i];
      const nextP = i + 1 < vPhrases.length ? vPhrases[i + 1] : null;
      const endLim = nextP ? Math.min(p.endTime + 0.5, nextP.startTime - 0.05) : p.endTime + 0.8;
      if (t >= p.startTime - 1.4 && t <= endLim) {
        pIdx = i;
      }
      if (p.startTime > t + 1.4) break;
    }

    const curEl = document.getElementById('vhud-lyrics-cur');
    const nextEl = document.getElementById('vhud-lyrics-next');
    if (!curEl || !nextEl) return;

    if (pIdx < 0) {
      const upIdx = vPhrases.findIndex((p) => p.startTime > t && p.startTime - t <= 4.5);
      const key = `idle_${upIdx}`;
      if (lastLyricKey !== key) {
        lastLyricKey = key;
        curEl.innerHTML = '';
        nextEl.textContent = upIdx >= 0 ? phraseToPlainText(vPhrases[upIdx]) : '';
      }
      return;
    }

    const ph = vPhrases[pIdx];
    let activeNoteId = -1;
    for (const id of ph.noteIds) {
      if (t >= vNotes[id].startTime - 0.04) activeNoteId = id;
    }

    const nextPh = (pIdx + 1 < vPhrases.length && vPhrases[pIdx + 1].startTime - t <= 16)
      ? vPhrases[pIdx + 1]
      : null;

    const key = `${pIdx}_${activeNoteId}_${nextPh ? pIdx + 1 : -1}`;
    if (lastLyricKey === key) return;
    lastLyricKey = key;

    let html = '';
    for (const id of ph.noteIds) {
      const n = vNotes[id];
      if (!n.lyric) continue;
      if (n.spaceBefore) html += ' ';
      const cls = id < activeNoteId ? 'lyr-sung' : (id === activeNoteId ? 'lyr-active' : 'lyr-pending');
      html += `<span class="${cls}">${escapeHtml(n.lyric)}</span>`;
    }
    curEl.innerHTML = html;
    nextEl.textContent = nextPh ? phraseToPlainText(nextPh) : '';
  }

  function phraseToPlainText(ph) {
    let s = '';
    for (const id of ph.noteIds) {
      const n = vNotes[id];
      if (!n.lyric) continue;
      s += (n.spaceBefore && s ? ' ' : '') + n.lyric;
    }
    return s;
  }

  function finishVocalSong() {
    const mode = session.partyMode || 'solo';
    const p1Pct = Math.min(100, (singers[0].earnedWeight / maxPossibleWeight) * 100);
    const p2Pct = Math.min(100, (singers[1].earnedWeight / maxPossibleWeight) * 100);
    const accPct = mode === 'duel'
      ? Math.max(p1Pct, p2Pct)
      : Math.min(100, (earnedWeight / maxPossibleWeight) * 100);

    let rank = 'GARAGE OPENER';
    if (accPct >= 90) rank = 'VOCAL LEGEND';
    else if (accPct >= 76) rank = 'HEADLINER';
    else if (accPct >= 60) rank = 'CROWD FAVORITE';
    else if (accPct >= 42) rank = 'CLUB SINGER';

    const bestStreakFinal = mode === 'duel'
      ? Math.max(singers[0].bestPhraseStreak, singers[1].bestPhraseStreak)
      : bestPhraseStreak;
    const awesomeFinal = mode === 'duel'
      ? Math.max(singers[0].awesomePhrases, singers[1].awesomePhrases)
      : awesomePhrases;

    const summary = {
      songMeta: session.songMeta,
      difficulty: session.difficulty,
      score,
      accuracyPct: accPct,
      rank,
      bestPhraseStreak: bestStreakFinal,
      awesomePhrases: awesomeFinal,
      totalPhrases: vPhrases.length,
      goldenEarned,
      goldenTotal
    };

    stopVocalGameplay();
    saveScore(summary);
    showScreen('vscreen-results');

    document.getElementById('vres-rank').textContent = summary.rank;
    document.getElementById('vres-kicker').textContent = mode === 'duel'
      ? 'SINGSTAR 1V1 DUEL VERDICT'
      : (mode === 'coop' ? '2-PLAYER CO-OP DUET REVIEW' : 'SINGSTAR STAGE REVIEW');
    document.getElementById('vres-title').textContent = summary.songMeta.name;
    document.getElementById('vres-artist').textContent = `${summary.songMeta.artist} • ${summary.difficulty.toUpperCase()} VOCALS`;
    document.getElementById('vres-score').textContent = summary.score.toLocaleString();
    document.getElementById('vres-pct').textContent = `${summary.accuracyPct.toFixed(1)}%`;
    document.getElementById('vres-phrases').textContent = `${summary.awesomePhrases} / ${summary.totalPhrases}`;
    document.getElementById('vres-streak').textContent = String(summary.bestPhraseStreak);
    document.getElementById('vres-golden').textContent = `${summary.goldenEarned} / ${summary.goldenTotal}`;

    const duelBanner = document.getElementById('vres-duel-banner');
    if (mode === 'duel') {
      const s1 = singers[0].score;
      const s2 = singers[1].score;
      const winText = Math.abs(s1 - s2) < 150
        ? 'DEAD HEAT TIE!'
        : (s1 > s2 ? 'PLAYER 1 (CYAN) WINS THE DUEL!' : 'PLAYER 2 (CRIMSON) WINS THE DUEL!');
      duelBanner.innerHTML = `
        <div class="res-duel-headline">${winText}</div>
        <div class="res-duel-cols">
          <div class="res-duel-p p1">
            <span>PLAYER 1 (CYAN)</span>
            <strong>${s1.toLocaleString()} (${p1Pct.toFixed(1)}%)</strong>
          </div>
          <div class="res-duel-p p2">
            <span>PLAYER 2 (CRIMSON)</span>
            <strong>${s2.toLocaleString()} (${p2Pct.toFixed(1)}%)</strong>
          </div>
        </div>
      `;
      duelBanner.classList.remove('hidden');
    } else if (mode === 'coop') {
      duelBanner.innerHTML = `
        <div class="res-duel-headline">CO-OP TOGETHER HARMONY BONUS: +${Math.round(harmonyBonusPts).toLocaleString()} PTS</div>
        <div class="res-duel-cols">
          <div class="res-duel-p p1">
            <span>P1 CYAN CONTRIBUTION</span>
            <strong>${p1Pct.toFixed(1)}% PITCH</strong>
          </div>
          <div class="res-duel-p p2">
            <span>P2 CRIMSON CONTRIBUTION</span>
            <strong>${p2Pct.toFixed(1)}% PITCH</strong>
          </div>
        </div>
      `;
      duelBanner.classList.remove('hidden');
    } else {
      duelBanner.classList.add('hidden');
    }

    if (currentSongs.length) renderSongRows(currentSongs);
  }

  function pauseGame() {
    if (!gameActive || gamePaused) return;
    gamePaused = true;
    window.AudioEngine.pausePlayback();
    syncSettingsDOM();
    document.getElementById('vpause-name').textContent = `${session.songMeta.artist} — ${session.songMeta.name}`;
    document.getElementById('voverlay-pause').classList.remove('hidden');
  }

  function resumeGame() {
    if (!gameActive || !gamePaused) return;
    gamePaused = false;
    document.getElementById('voverlay-pause').classList.add('hidden');
    lastFrameMs = performance.now();
    window.AudioEngine.resumePlayback();
  }

  function showScreen(id) {
    for (const s of document.querySelectorAll('.screen')) {
      s.classList.toggle('active', s.id === id);
    }
    document.getElementById('vtop-bar').classList.toggle('hidden', id === 'vscreen-stage');
    if (window.Stage3D) {
      window.Stage3D.setStageVisible(id === 'vscreen-stage');
    }
  }

  function roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  }

  /* ==================== UI & LIVE FX WIRING ==================== */

  function setVocalGuideAll(val) {
    const v = Math.max(0, Math.min(150, Math.round(Number(val) || 0)));
    settings.vocalGuideVol = v;
    window.AudioEngine.setVocalGuideVolume(v / 100);
    saveSettings();
    syncSettingsDOM();
  }

  function toggleMicMonitor(forceVal) {
    settings.micMonitor = forceVal !== undefined ? Boolean(forceVal) : !settings.micMonitor;
    if (settings.micMonitor && !singers[0].active) {
      enableMicrophone();
    }
    updateVocalBusLevels();
    saveSettings();
    syncSettingsDOM();
  }

  function setVocalFxPreset(fx) {
    if (!FX_ORDER.includes(fx)) return;
    settings.vocalFx = fx;
    updateVocalBusLevels();
    saveSettings();
    syncSettingsDOM();
  }

  function setPartyMode(mode) {
    if (!['solo', 'duel', 'coop'].includes(mode)) return;
    settings.partyMode = mode;
    saveSettings();
    syncSettingsDOM();
  }

  function syncStageQuickButtonsDOM() {
    const monBtn = document.getElementById('vhud-btn-monitor');
    if (monBtn) {
      monBtn.textContent = settings.micMonitor ? 'MIC OUT: LIVE' : 'MIC OUT: OFF';
      monBtn.classList.toggle('on', settings.micMonitor);
    }
    const fxBtn = document.getElementById('vhud-btn-fx');
    if (fxBtn) {
      fxBtn.textContent = `FX: ${FX_LABELS[settings.vocalFx] || 'CLEAN'}`;
      fxBtn.classList.toggle('fx-hot', settings.vocalFx !== 'clean');
    }
    const gBtn = document.getElementById('vhud-btn-guide');
    if (gBtn) {
      const v = settings.vocalGuideVol;
      const tag = v === 0 ? 'MUTED' : (v > 105 ? `LOUD ${v}%` : `${v}%`);
      gBtn.textContent = `SONG VOCALS: ${tag}`;
    }
    const s3dBtn = document.getElementById('vhud-btn-3dband');
    if (s3dBtn && window.Stage3D) {
      const sOn = window.Stage3D.isEnabled();
      s3dBtn.textContent = sOn ? `3D BAND: ON • ${window.Stage3D.getCurrentCameraLabel()}` : '3D BAND: OFF';
      s3dBtn.classList.toggle('on', sOn);
    }
  }

  function syncSettingsDOM() {
    // Theme finish
    document.body.classList.toggle('dark-club', Boolean(settings.darkClubTheme));
    const themeLbl = document.getElementById('lbl-theme-mode');
    if (themeLbl) themeLbl.textContent = settings.darkClubTheme ? 'FINISH: DARK Y2K' : 'FINISH: WARM ZINE';

    // Party mode buttons & P2 VU visibility
    for (const btn of document.querySelectorAll('.vmode-btn')) {
      btn.classList.toggle('active', btn.dataset.vmode === settings.partyMode);
    }
    const p2Row = document.getElementById('mic2-monitor-row');
    if (p2Row) p2Row.classList.toggle('hidden', settings.partyMode === 'solo');
    const ctaLbl = document.getElementById('lbl-sing-cta');
    if (ctaLbl) {
      ctaLbl.textContent = settings.partyMode === 'duel'
        ? 'START 1V1 VOCAL DUEL'
        : (settings.partyMode === 'coop' ? 'SING TOGETHER (2P CO-OP)' : 'TAKE THE MIC');
    }

    // Difficulty & Octave
    document.getElementById('vsetup-difficulty').value = settings.difficulty;
    const spPitchDiff = document.getElementById('vspotify-pitch-diff');
    if (spPitchDiff) spPitchDiff.value = settings.difficulty;
    document.getElementById('vchk-octave').checked = settings.octaveFlex;

    if (window.Stage3D) {
      const sOn = window.Stage3D.isEnabled();
      const sDim = window.Stage3D.getDimPct();
      const cRig = document.getElementById('vchk-3d-band');
      if (cRig) cRig.checked = sOn;
      const cOpt = document.getElementById('vopt-3d-band');
      if (cOpt) cOpt.checked = sOn;
      const dOpt = document.getElementById('vopt-3d-dim');
      if (dOpt) dOpt.value = sDim;
      const dVal = document.getElementById('vval-3d-dim');
      if (dVal) dVal.textContent = `${sDim}%`;
      const vpBtn = document.getElementById('vp-btn-3dband');
      if (vpBtn) vpBtn.textContent = sOn ? `3D BAND: ON (${window.Stage3D.getCameraOverride()})` : '3D BAND: OFF';
    }

    // Song Original Vocals (Rig + Pause + Presets)
    const gv = settings.vocalGuideVol;
    const guideText = gv === 0 ? '0% (MUTED)' : (gv > 105 ? `${gv}% (BOOST)` : `${gv}%`);
    document.getElementById('vsetup-guide').value = gv;
    document.getElementById('vlbl-guide').textContent = guideText;
    document.getElementById('vp-guide').value = gv;
    document.getElementById('vp-lbl-guide').textContent = guideText;
    for (const p of document.querySelectorAll('.vguide-preset')) {
      p.classList.toggle('active', Number(p.dataset.guide) === gv);
    }

    // Live Mic Monitor Switches (Rig + Pause + Modal)
    const monOn = Boolean(settings.micMonitor);
    const rigMon = document.getElementById('btn-rig-monitor');
    if (rigMon) rigMon.classList.toggle('live', monOn);
    document.getElementById('lbl-rig-monitor').textContent = monOn ? 'HEAR YOUR MIC: LIVE' : 'HEAR YOUR MIC: OFF';

    const vpMon = document.getElementById('vp-btn-monitor');
    if (vpMon) vpMon.classList.toggle('live', monOn);
    document.getElementById('vp-lbl-monitor').textContent = monOn ? 'HEAR YOUR MIC: LIVE' : 'HEAR YOUR MIC: OFF';

    document.getElementById('vopt-monitor-chk').checked = monOn;
    document.getElementById('vopt-lowlat-chk').checked = Boolean(settings.lowLatencyMic);

    // Persistent Vocal FX Preset Buttons (Rig + Pause + Modal)
    for (const b of document.querySelectorAll('.vfx-btn')) {
      b.classList.toggle('active', b.dataset.vfx === settings.vocalFx);
    }

    // Mic Out Vol, Reverb & Amp Grit Sliders
    document.getElementById('vsetup-micvol').value = settings.micOutVol;
    document.getElementById('vlbl-micvol').textContent = `${settings.micOutVol}%`;
    document.getElementById('vp-micvol').value = settings.micOutVol;
    document.getElementById('vp-lbl-micvol').textContent = `${settings.micOutVol}%`;
    document.getElementById('vopt-micvol').value = settings.micOutVol;
    document.getElementById('vval-micvol').textContent = `${settings.micOutVol}%`;

    document.getElementById('vsetup-reverb').value = settings.reverbVol;
    document.getElementById('vlbl-reverb').textContent = `${settings.reverbVol}%`;
    document.getElementById('vp-reverb').value = settings.reverbVol;
    document.getElementById('vp-lbl-reverb').textContent = `${settings.reverbVol}%`;
    document.getElementById('vopt-reverb').value = settings.reverbVol;
    document.getElementById('vval-reverb').textContent = `${settings.reverbVol}%`;

    document.getElementById('vp-grit').value = settings.fxGrit;
    document.getElementById('vp-lbl-grit').textContent = `${settings.fxGrit}%`;
    document.getElementById('vopt-grit').value = settings.fxGrit;
    document.getElementById('vval-grit').textContent = `GRIT: ${settings.fxGrit}%`;

    // Gate, Offset & Master
    document.getElementById('vopt-offset').value = settings.audioOffsetMs;
    document.getElementById('vval-offset').textContent = `${settings.audioOffsetMs > 0 ? '+' : ''}${settings.audioOffsetMs} ms`;
    document.getElementById('vopt-master').value = settings.masterVol;
    document.getElementById('vval-master').textContent = `${settings.masterVol}%`;
    window.AudioEngine.setMasterVolume(settings.masterVol / 100);

    document.getElementById('vopt-sfx').value = settings.sfxVol;
    document.getElementById('vval-sfx').textContent = `${settings.sfxVol}%`;
    window.AudioEngine.setUiSfxVolume(settings.sfxVol / 100);
    window.AudioEngine.setSpSfxVolume((settings.sfxVol / 100) * 0.65);

    document.getElementById('vopt-gate').value = settings.micGate;
    document.getElementById('vval-gate').textContent = `${settings.micGate}%`;

    syncStageQuickButtonsDOM();
  }

  function wireEvents() {
    document.addEventListener('mouseover', (e) => {
      if (e.target.closest('button, .song-row, .preset-chip, .lib-tab')) {
        window.AudioEngine.playUiHover();
      }
    });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button, .song-row, a.amp-btn');
      if (!btn) return;
      if (btn.id === 'btn-sing-now') window.AudioEngine.playUiLaunch();
      else if (btn.classList.contains('modal-close-btn')) window.AudioEngine.playUiBack();
      else window.AudioEngine.playUiSelect();
    });

    // Dark Y2K vs Warm Zine Finish Toggle
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      settings.darkClubTheme = !settings.darkClubTheme;
      saveSettings();
      syncSettingsDOM();
    });

    // Microphones & Settings Modal
    document.getElementById('btn-toggle-mic').addEventListener('click', () => enableMicrophone());
    document.getElementById('btn-mic-settings').addEventListener('click', async () => {
      await refreshMicDeviceList();
      syncSettingsDOM();
      document.getElementById('vmodal-settings').classList.remove('hidden');
    });
    document.getElementById('vbtn-close-settings').addEventListener('click', () => {
      document.getElementById('vmodal-settings').classList.add('hidden');
    });
    document.getElementById('vbtn-done-settings').addEventListener('click', () => {
      document.getElementById('vmodal-settings').classList.add('hidden');
    });
    micEl('mic2-device-select').addEventListener('change', syncMicChoice);
    micEl('mic-connect').addEventListener('click', () => {
      settings.deviceId = micEl('mic-device-select').value;
      settings.device2Id = micEl('mic2-device-select').value;
      settings.swapMics = micEl('mic-swap').checked;
      saveSettings();
      enableMicrophone();
    });
    micEl('mic-stop').addEventListener('click', stopMics);
    micEl('mic-auto-test')?.addEventListener('click', () => {
      settings.deviceId = micEl('mic-device-select').value;
      settings.device2Id = 'auto_stereo';
      settings.swapMics = micEl('mic-swap').checked;
      micEl('mic2-device-select').value = 'auto_stereo';
      saveSettings();
      syncMicChoice();
      enableMicrophone();
    });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => refreshMicDeviceList(true));

    // Party Mode Selector (SOLO / DUEL / CO-OP)
    for (const btn of document.querySelectorAll('.vmode-btn')) {
      btn.addEventListener('click', () => setPartyMode(btn.dataset.vmode));
    }

    // Persistent Vocal FX Preset Buttons (Rig + Pause + Modal all share .vfx-btn!)
    for (const btn of document.querySelectorAll('.vfx-btn')) {
      btn.addEventListener('click', () => {
        setVocalFxPreset(btn.dataset.vfx);
        // Helpful UX: if user clicks an FX like Garage Amp or AM Radio while mic monitor is off, turn monitor on so they hear it!
        if (btn.dataset.vfx !== 'clean' && !settings.micMonitor) {
          toggleMicMonitor(true);
        }
      });
    }

    // Live Mic Pass-Through Toggles
    document.getElementById('btn-rig-monitor').addEventListener('click', () => toggleMicMonitor());
    document.getElementById('vp-btn-monitor').addEventListener('click', () => toggleMicMonitor());
    document.getElementById('vopt-monitor-chk').addEventListener('change', (e) => toggleMicMonitor(e.target.checked));
    document.getElementById('vopt-lowlat-chk').addEventListener('change', (e) => {
      settings.lowLatencyMic = e.target.checked;
      saveSettings();
      if (singers[0].active) enableMicrophone();
    });

    // On-Stage 1-Click Quick Switches
    document.getElementById('vhud-btn-monitor').addEventListener('click', () => toggleMicMonitor());
    document.getElementById('vhud-btn-fx').addEventListener('click', () => {
      const nextFx = FX_ORDER[(FX_ORDER.indexOf(settings.vocalFx) + 1) % FX_ORDER.length];
      setVocalFxPreset(nextFx);
      if (nextFx !== 'clean' && !settings.micMonitor) toggleMicMonitor(true);
    });
    document.getElementById('vhud-btn-guide').addEventListener('click', () => {
      const steps = [0, 45, 100, 145];
      const cur = settings.vocalGuideVol;
      const next = steps.find((s) => s > cur + 5) ?? steps[0];
      setVocalGuideAll(next);
    });

    // Song Original Vocals Sliders & Quick Preset Pills
    for (const p of document.querySelectorAll('.vguide-preset')) {
      p.addEventListener('click', () => setVocalGuideAll(Number(p.dataset.guide)));
    }
    document.getElementById('vsetup-guide').addEventListener('input', (e) => setVocalGuideAll(e.target.value));
    document.getElementById('vp-guide').addEventListener('input', (e) => setVocalGuideAll(e.target.value));

    // Mic Out Volume, Karaoke Reverb & Amp Grit Sliders
    const onMicVol = (e) => {
      settings.micOutVol = Number(e.target.value);
      updateVocalBusLevels();
      saveSettings();
      syncSettingsDOM();
    };
    document.getElementById('vsetup-micvol').addEventListener('input', onMicVol);
    document.getElementById('vp-micvol').addEventListener('input', onMicVol);
    document.getElementById('vopt-micvol').addEventListener('input', onMicVol);

    const onReverb = (e) => {
      settings.reverbVol = Number(e.target.value);
      updateVocalBusLevels();
      saveSettings();
      syncSettingsDOM();
    };
    document.getElementById('vsetup-reverb').addEventListener('input', onReverb);
    document.getElementById('vp-reverb').addEventListener('input', onReverb);
    document.getElementById('vopt-reverb').addEventListener('input', onReverb);

    const onGrit = (e) => {
      settings.fxGrit = Number(e.target.value);
      updateVocalBusLevels();
      saveSettings();
      syncSettingsDOM();
    };
    document.getElementById('vp-grit').addEventListener('input', onGrit);
    document.getElementById('vopt-grit').addEventListener('input', onGrit);

    // Tabs
    for (const id of ['encore', 'spotify', 'ultrastar', 'builtin', 'local']) {
      document.getElementById(`vtab-${id}`).addEventListener('click', () => switchTab(id));
    }

    // Spotify Vocal Karaoke Playlist Builder (Supports 1,000+ Song Playlists!)
    const runVocalSpotify = async (rawInput) => {
      if (spotifyVocalAbort) spotifyVocalAbort.abort();
      spotifyVocalAbort = new AbortController();
      const signal = spotifyVocalAbort.signal;

      const progWrap = document.getElementById('vspotify-progress-bar');
      const progTxt = document.getElementById('vspotify-progress-text');
      const progFill = document.getElementById('vspotify-progress-fill');
      const stopBtn = document.getElementById('vbtn-spotify-stop');
      const buildBtn = document.getElementById('vbtn-spotify-build');
      const filterIn = document.getElementById('vspotify-filter-input');
      const st = document.getElementById('vsong-status');

      if (filterIn) filterIn.value = '';
      const fDiffSel = document.getElementById('vspotify-filter-diff');
      if (fDiffSel) fDiffSel.value = 'all';

      spotifyVocalSongs = [];
      if (activeTab === 'spotify') document.getElementById('vsong-list').innerHTML = '';

      progWrap.classList.remove('hidden');
      stopBtn.classList.remove('hidden');
      buildBtn.disabled = true;
      progFill.style.width = '3%';

      const cleanedUrl = rawInput.includes('\n') ? '' : rawInput.trim();
      let plId = makeVocalPlaylistId(cleanedUrl, 'Vocal Setlist');

      try {
        const { playlistName, tracks } = await window.SngLoader.extractSpotifyPlaylistTracks(rawInput, (msg) => {
          progTxt.textContent = msg;
        });
        spotifyVocalTitle = playlistName;
        plId = makeVocalPlaylistId(cleanedUrl, playlistName);
        progTxt.textContent = `LOADED ALL ${tracks.length.toLocaleString()} TRACKS FROM "${playlistName.toUpperCase()}" — BULK-MATCHING VOCALS...`;

        await window.SngLoader.matchPlaylistToEncore(tracks, {
          vocalsOnly: true,
          signal,
          onBatchProgress: ({ matched, scanned, total, cooldownSec }) => {
            spotifyVocalSongs = matched;
            progFill.style.width = `${Math.round((scanned / Math.max(1, total)) * 100)}%`;
            const coolMsg = cooldownSec > 0 ? ` • ENCORE COOLDOWN ${cooldownSec}S (SING ANY TRACK NOW!)` : '';
            progTxt.textContent = `${playlistName.toUpperCase()}: MATCHED ${matched.length} KARAOKE VOCAL TRACKS (${scanned}/${total} SCANNED)${coolMsg}`;

            upsertVocalSpotifyPlaylist(plId, playlistName, cleanedUrl, spotifyVocalSongs);
            syncVocalSpotifyMetaUI();

            if (activeTab === 'spotify' && matched.length > 0) {
              st.classList.add('hidden');
              const filtered = getFilteredVocalSpotifySongs();
              currentSongs = filtered;
              const fMode = document.getElementById('vspotify-filter-diff')?.value || 'all';
              if ((filterIn && filterIn.value.trim()) || fMode !== 'all') renderSongRows(filtered);
              else syncVocalSongRowsIncremental(matched);

              if (!selectedSong || !spotifyVocalSongs.some((s) => s.id === selectedSong.id)) {
                if (filtered[0]) selectSong(filtered[0]);
              }
            }
          }
        });

        upsertVocalSpotifyPlaylist(plId, spotifyVocalTitle, cleanedUrl, spotifyVocalSongs);
        syncVocalSpotifyMetaUI();

        if (!signal.aborted) {
          progWrap.classList.add('hidden');
        }

        if (activeTab === 'spotify') {
          currentSongs = getFilteredVocalSpotifySongs();
          renderSongRows(currentSongs);
          if (!spotifyVocalSongs.length) {
            st.textContent = 'NO PITCHED VOCAL CHARTS MATCHED THOSE TRACKS — TRY ANOTHER ROCK / POP PLAYLIST.';
            st.classList.remove('hidden');
          } else {
            st.classList.add('hidden');
            if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
              if (currentSongs[0]) selectSong(currentSongs[0]);
            }
          }
        }
      } catch (err) {
        if (!signal.aborted) progTxt.textContent = `SPOTIFY IMPORT ERROR: ${err.message}`;
      } finally {
        stopBtn.classList.add('hidden');
        buildBtn.disabled = false;
      }
    };

    const applyVocalSpotifyFilterUI = () => {
      if (activeTab !== 'spotify') return;
      const st = document.getElementById('vsong-status');
      currentSongs = getFilteredVocalSpotifySongs();
      renderSongRows(currentSongs);
      if (spotifyVocalSongs.length && !currentSongs.length) {
        st.textContent = 'NO VOCAL TRACKS MATCHED THAT FILTER — TRY "ALL VOCALS".';
        st.classList.remove('hidden');
      } else if (spotifyVocalSongs.length) {
        st.classList.add('hidden');
      }
    };

    document.getElementById('vspotify-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = document.getElementById('vspotify-url-input').value;
      if (v.trim()) runVocalSpotify(v);
    });
    document.getElementById('vbtn-spotify-stop').addEventListener('click', () => {
      if (spotifyVocalAbort) spotifyVocalAbort.abort();
    });
    document.getElementById('vbtn-spotify-paste-toggle').addEventListener('click', () => {
      document.getElementById('vspotify-paste-wrap').classList.toggle('hidden');
    });
    document.getElementById('vbtn-spotify-paste-run').addEventListener('click', () => {
      const txt = document.getElementById('vspotify-paste-area').value;
      if (txt.trim()) runVocalSpotify(txt);
    });
    document.getElementById('vspotify-filter-input').addEventListener('input', applyVocalSpotifyFilterUI);
    document.getElementById('vspotify-filter-diff').addEventListener('change', applyVocalSpotifyFilterUI);
    document.getElementById('vspotify-pitch-diff').addEventListener('change', (e) => {
      settings.difficulty = e.target.value;
      saveSettings();
      syncSettingsDOM();
    });
    document.getElementById('vsetup-difficulty').addEventListener('change', (e) => {
      settings.difficulty = e.target.value;
      saveSettings();
      syncSettingsDOM();
    });
    document.getElementById('vspotify-saved-select').addEventListener('change', (e) => {
      const found = savedVocalSpotifyPlaylists.find((p) => p.id === e.target.value);
      if (!found) return;
      activeVocalSpotifyId = found.id;
      spotifyVocalSongs = found.songs;
      spotifyVocalTitle = found.title;
      if (found.url) document.getElementById('vspotify-url-input').value = found.url;
      saveVocalSpotifyLibrary();
      syncVocalSpotifyMetaUI();
      applyVocalSpotifyFilterUI();
      if (currentSongs[0]) selectSong(currentSongs[0]);
    });
    document.getElementById('vbtn-spotify-delete').addEventListener('click', () => {
      if (!activeVocalSpotifyId) return;
      savedVocalSpotifyPlaylists = savedVocalSpotifyPlaylists.filter((p) => p.id !== activeVocalSpotifyId);
      const nextPl = savedVocalSpotifyPlaylists[0] || null;
      activeVocalSpotifyId = nextPl ? nextPl.id : '';
      spotifyVocalSongs = nextPl ? nextPl.songs : [];
      spotifyVocalTitle = nextPl ? nextPl.title : '';
      document.getElementById('vspotify-url-input').value = nextPl?.url || '';
      saveVocalSpotifyLibrary();
      syncVocalSpotifyMetaUI();
      switchTab('spotify');
    });
    for (const spChip of document.querySelectorAll('.vspotify-chip')) {
      spChip.addEventListener('click', () => {
        const url = spChip.dataset.spUrl;
        document.getElementById('vspotify-url-input').value = url;
        runVocalSpotify(url);
      });
    }

    // Search & Chips (Scoped strictly to #vchips-row!)
    document.getElementById('vsearch-form').addEventListener('submit', (e) => {
      e.preventDefault();
      currentQuery = document.getElementById('vsearch-input').value;
      if (activeTab === 'ultrastar') fetchUltraStarVault();
      else fetchEncoreVocals(1);
    });
    document.getElementById('vbtn-clear').addEventListener('click', () => {
      document.getElementById('vsearch-input').value = '';
      currentQuery = '';
      if (activeTab === 'ultrastar') fetchUltraStarVault();
      else fetchEncoreVocals(1);
    });
    document.getElementById('vfilter-field').addEventListener('change', () => {
      if (activeTab === 'ultrastar') fetchUltraStarVault();
      else fetchEncoreVocals(1);
    });
    document.getElementById('vfilter-sort').addEventListener('change', () => {
      if (activeTab === 'encore') fetchEncoreVocals(1);
    });

    for (const chip of document.querySelectorAll('#vchips-row .preset-chip')) {
      chip.addEventListener('click', () => {
        for (const c of document.querySelectorAll('#vchips-row .preset-chip')) c.classList.toggle('active', c === chip);
        currentQuery = chip.dataset.query || '';
        document.getElementById('vsearch-input').value = currentQuery;
        if (chip.dataset.field) {
          document.getElementById('vfilter-field').value = chip.dataset.field;
        }
        const sortEl = document.getElementById('vfilter-sort');
        if (sortEl) {
          if (chip.dataset.sort) sortEl.value = chip.dataset.sort;
          else if (!currentQuery) sortEl.value = 'newest';
        }
        fetchEncoreVocals(1);
      });
    }

    document.getElementById('vbtn-prev').addEventListener('click', () => {
      if (currentPage > 1) fetchEncoreVocals(currentPage - 1);
    });
    document.getElementById('vbtn-next').addEventListener('click', () => fetchEncoreVocals(currentPage + 1));

    // Local Dropzone
    const dz = document.getElementById('vdropzone');
    const fin = document.getElementById('vlocal-input');
    const onFiles = async (files) => {
      const st = document.getElementById('vsong-status');
      try {
        st.textContent = 'UNPACKING KARAOKE TRACK IN RAM...';
        st.classList.remove('hidden');
        const pkg = await window.SngLoader.loadLocalFiles(files);
        st.classList.add('hidden');
        loadedPackage = pkg;
        currentSongs = [pkg.songMeta, ...currentSongs.filter((s) => s.source === 'local')];
        renderSongRows(currentSongs);
        selectSong(pkg.songMeta);
      } catch (err) {
        st.textContent = `ERROR: ${err.message}`;
        st.classList.remove('hidden');
      }
    };
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer?.files?.length) onFiles(e.dataTransfer.files);
    });
    fin.addEventListener('change', () => {
      if (fin.files?.length) onFiles(fin.files);
    });

    document.getElementById('vsetup-speed').addEventListener('input', (e) => {
      document.getElementById('vlbl-speed').textContent = `${e.target.value}%`;
    });
    document.getElementById('btn-sing-now').addEventListener('click', launchSelectedVocalSong);

    // Stage Pause & Results
    document.getElementById('vhud-pause').addEventListener('click', pauseGame);
    document.getElementById('vbtn-resume').addEventListener('click', resumeGame);
    document.getElementById('vbtn-restart').addEventListener('click', () => {
      if (session) startVocalGameplay({ ...session, partyMode: settings.partyMode });
    });
    document.getElementById('vbtn-pause-mic').addEventListener('click', async () => {
      await refreshMicDeviceList();
      syncSettingsDOM();
      document.getElementById('vmodal-settings').classList.remove('hidden');
    });
    document.getElementById('vbtn-quit').addEventListener('click', () => {
      stopVocalGameplay();
      showScreen('vscreen-library');
    });

    document.getElementById('vres-replay').addEventListener('click', () => {
      if (session) startVocalGameplay({ ...session, partyMode: settings.partyMode });
    });
    document.getElementById('vres-library').addEventListener('click', () => showScreen('vscreen-library'));

    // Modal Sliders
    document.getElementById('vopt-offset').addEventListener('input', (e) => {
      settings.audioOffsetMs = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('vopt-master').addEventListener('input', (e) => {
      settings.masterVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('vopt-sfx').addEventListener('input', (e) => {
      settings.sfxVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('vopt-gate').addEventListener('input', (e) => {
      settings.micGate = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });

    // PS2 3D Live Band Stage Controls (Rig + Stage Quick Button + Pause + Modal)
    const setVocalStage3dUI = (val) => {
      if (!window.Stage3D) return;
      window.Stage3D.setEnabled(val);
      syncSettingsDOM();
      syncStageQuickButtonsDOM();
    };
    document.getElementById('vchk-3d-band')?.addEventListener('change', (e) => setVocalStage3dUI(e.target.checked));
    document.getElementById('vopt-3d-band')?.addEventListener('change', (e) => setVocalStage3dUI(e.target.checked));
    document.getElementById('vopt-3d-dim')?.addEventListener('input', (e) => {
      if (!window.Stage3D) return;
      window.Stage3D.setDimPct(Number(e.target.value));
      const dVal = document.getElementById('vval-3d-dim');
      if (dVal) dVal.textContent = `${window.Stage3D.getDimPct()}%`;
    });
    document.getElementById('vhud-btn-3dband')?.addEventListener('click', () => {
      if (window.Stage3D) setVocalStage3dUI(!window.Stage3D.isEnabled());
    });
    document.getElementById('vp-btn-3dband')?.addEventListener('click', () => {
      if (window.Stage3D) setVocalStage3dUI(!window.Stage3D.isEnabled());
    });
    document.getElementById('vp-btn-3dcut')?.addEventListener('click', () => {
      if (!window.Stage3D) return;
      if (!window.Stage3D.isEnabled()) window.Stage3D.setEnabled(true);
      const ov = window.Stage3D.cycleCameraOverride();
      syncSettingsDOM();
      syncStageQuickButtonsDOM();
      const vpBtn = document.getElementById('vp-btn-3dband');
      if (vpBtn) vpBtn.textContent = `3D BAND: ON (${ov})`;
    });

    // Keyboard Hotkeys: ESC Pause/FX, M Monitor, F Vocal FX, V Song Vocals, Space P1 Hum/SP, R-Shift P2 Hum
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.code === 'Escape' && gameActive) {
        e.preventDefault();
        if (!document.getElementById('vmodal-settings').classList.contains('hidden')) {
          document.getElementById('vmodal-settings').classList.add('hidden');
        } else if (gamePaused) {
          resumeGame();
        } else {
          pauseGame();
        }
      } else if (e.code === 'KeyM' && gameActive) {
        toggleMicMonitor();
      } else if (e.code === 'KeyF' && gameActive) {
        document.getElementById('vhud-btn-fx').click();
      } else if (e.code === 'KeyV' && gameActive) {
        document.getElementById('vhud-btn-guide').click();
      } else if (e.code === 'KeyB' && gameActive) {
        document.getElementById('vhud-btn-3dband')?.click();
      } else if (e.code === 'Space' && gameActive && !gamePaused) {
        e.preventDefault();
        if (spMeter >= 0.5 && !spActive) {
          activateVocalOverdrive();
        } else if (!singers[0].active) {
          singers[0].humHeld = true;
        }
      } else if (e.code === 'ShiftRight' && gameActive && !gamePaused) {
        if (!singers[1].active) singers[1].humHeld = true;
      } else if (e.code === 'ArrowUp' && singers[0].humHeld) {
        e.preventDefault();
        singers[0].humBend = Math.min(6, singers[0].humBend + 1);
      } else if (e.code === 'ArrowDown' && singers[0].humHeld) {
        e.preventDefault();
        singers[0].humBend = Math.max(-6, singers[0].humBend - 1);
      } else if (e.code === 'KeyW' && singers[1].humHeld) {
        singers[1].humBend = Math.min(6, singers[1].humBend + 1);
      } else if (e.code === 'KeyS' && singers[1].humHeld) {
        singers[1].humBend = Math.max(-6, singers[1].humBend - 1);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        singers[0].humHeld = false;
        singers[0].humBend = 0;
      } else if (e.code === 'ShiftRight') {
        singers[1].humHeld = false;
        singers[1].humBend = 0;
      }
    });

    // Live Lobby Tuner Poll
    setInterval(() => {
      if ((!gameActive || gamePaused) && (singers[0].active || singers[1].active)) {
        pollAllSingers(60);
      }
    }, 50);
  }

  function boot() {
    loadState();
    canvas = document.getElementById('vocal-canvas');
    ctx2d = canvas.getContext('2d', { alpha: true });
    window.addEventListener('resize', resizeCanvas);
    syncSettingsDOM();
    syncVocalSpotifyMetaUI();
    wireEvents();
    switchTab('encore');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
