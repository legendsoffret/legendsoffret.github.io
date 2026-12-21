/* ==========================================================================
   LEGENDS OF SONG — UltraStar / SingStar Live Mic Pitch & Karaoke Engine
   Features:
   - Real-time YIN / Normalized Autocorrelation vocal pitch detection (75-980 Hz)
   - Octave-invariant SingStar / UltraStar pitch matching + live mic VU & note tuner
   - Multi-library streaming: 10,600+ Chorus Encore Pitched Multi-Stem Vocals
     + Official Open UltraStar Deluxe GitHub Vault + Offline Demos & Local .TXT/.SNG
   - Isolated Original Vocal Guide stem fader (0% Pure Instrumental -> 100% Duet)
   - Y2K Grunge horizontal pitch-tube canvas with Golden Notes, Rap Talkies & Comet
   ========================================================================== */

(function () {
  'use strict';

  const VOCAL_SETTINGS_KEY = 'legendsofsong_settings_v1';
  const VOCAL_SCORES_KEY = 'legendsofsong_scores_v1';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const DIFF_TOLERANCE = {
    easy: 2.25,    // Party (±2.25 semitones)
    medium: 1.55,  // Club / Standard SingStar (±1.55 semitones)
    hard: 1.05,    // Studio (±1.05 semitones)
    expert: 0.68   // Virtuoso (±0.68 semitones)
  };

  const settings = {
    audioOffsetMs: 0,
    masterVol: 85,
    vocalGuideVol: 30,
    sfxVol: 55,
    micGate: 12, // 0..50 -> RMS threshold 0.004 .. 0.05
    octaveFlex: true,
    difficulty: 'medium',
    deviceId: ''
  };

  let highScores = {};

  // Microphone WebAudio graph
  let micStream = null;
  let micSource = null;
  let micHpFilter = null;
  let micLpFilter = null;
  let micAnalyser = null;
  let micBuf = null;
  let micActive = false;

  // Live detected voice state
  const pitchHistory = [];
  let liveVoice = {
    voiced: false,
    rms: 0,
    freqHz: 0,
    midiFloat: 0,
    noteLabel: '—'
  };

  // Keyboard hum fallback (Spacebar + Up/Down pitch bend for testing without a mic!)
  let spaceHumHeld = false;
  let humBendSemitones = 0;

  // Library & Selection State
  let activeTab = 'encore'; // 'encore' | 'ultrastar' | 'builtin' | 'local'
  let currentQuery = '';
  let currentPage = 1;
  let currentSongs = [];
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
  let lyrics = [];
  let activePhraseIdx = 0;
  let cameraCenterPitch = 60;

  let score = 0;
  let maxPossibleWeight = 1;
  let earnedWeight = 0;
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

  const cometTrail = []; // [{ time, pitch, locked }]
  const sparks = [];
  const phrasePopups = [];

  /* ==================== PERSISTENCE ==================== */

  function loadState() {
    try {
      const s = localStorage.getItem(VOCAL_SETTINGS_KEY);
      if (s) Object.assign(settings, JSON.parse(s));
    } catch (_) {}
    try {
      const sc = localStorage.getItem(VOCAL_SCORES_KEY);
      if (sc) highScores = JSON.parse(sc) || {};
    } catch (_) {}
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

  /* ==================== YIN REAL-TIME MICROPHONE PITCH ENGINE ==================== */

  async function refreshMicDeviceList() {
    const sel = document.getElementById('mic-device-select');
    if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const mics = devs.filter((d) => d.kind === 'audioinput');
      const opts = [`<option value="">DEFAULT SYSTEM MICROPHONE</option>`];
      mics.forEach((m, idx) => {
        const lbl = m.label || `MICROPHONE ${idx + 1}`;
        opts.push(`<option value="${escapeHtml(m.deviceId)}">${escapeHtml(lbl.toUpperCase())}</option>`);
      });
      sel.innerHTML = opts.join('');
      if (settings.deviceId && mics.some((m) => m.deviceId === settings.deviceId)) {
        sel.value = settings.deviceId;
      }
    } catch (_) {}
  }

  async function enableMicrophone(explicitDeviceId) {
    const audioCtx = window.AudioEngine.ensureContext();
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicStatusDOM('BROWSER BLOCKS MIC ON INSECURE ORIGIN — USE HTTPS OR LOCALHOST', false);
      return false;
    }

    try {
      if (micStream) {
        micStream.getTracks().forEach((t) => t.stop());
      }

      const devId = explicitDeviceId !== undefined ? explicitDeviceId : settings.deviceId;
      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      };
      if (devId) audioConstraints.deviceId = { exact: devId };

      micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      await refreshMicDeviceList();

      micSource = audioCtx.createMediaStreamSource(micStream);

      // Isolate human singing fundamental range (75 Hz - 1100 Hz)
      micHpFilter = audioCtx.createBiquadFilter();
      micHpFilter.type = 'highpass';
      micHpFilter.frequency.value = 72;

      micLpFilter = audioCtx.createBiquadFilter();
      micLpFilter.type = 'lowpass';
      micLpFilter.frequency.value = 1150;

      micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 2048;
      micBuf = new Float32Array(micAnalyser.fftSize);

      micSource.connect(micHpFilter);
      micHpFilter.connect(micLpFilter);
      micLpFilter.connect(micAnalyser);

      micActive = true;
      const trackLabel = micStream.getAudioTracks()[0]?.label || 'MICROPHONE LIVE';
      setMicStatusDOM(`LIVE: ${trackLabel.toUpperCase()}`, true);
      return true;
    } catch (err) {
      console.warn('Mic access error:', err);
      micActive = false;
      setMicStatusDOM('MIC NOT CONNECTED (CLICK ENABLE MIC OR HOLD SPACE TO TEST-HUM)', false);
      return false;
    }
  }

  function setMicStatusDOM(text, isLive) {
    const badge = document.getElementById('mic-status-badge');
    if (badge) {
      badge.textContent = text;
      badge.classList.toggle('live', isLive);
    }
    const led = document.getElementById('mic-led');
    if (led) led.classList.toggle('on', isLive);
    const btn = document.getElementById('btn-toggle-mic');
    if (btn) btn.querySelector('strong').textContent = isLive ? 'MIC LIVE' : 'ENABLE MIC';
  }

  /**
   * YIN Cumulative Mean Normalized Difference Pitch Detector (75 Hz .. 980 Hz)
   */
  function detectYinPitch(buf, sampleRate) {
    const n = buf.length;
    let sumSq = 0;
    for (let i = 0; i < n; i++) sumSq += buf[i] * buf[i];
    const rms = Math.sqrt(sumSq / n);

    const gateThresh = 0.004 + (settings.micGate / 100) * 0.06;
    if (rms < gateThresh) {
      return { voiced: false, rms, freq: 0 };
    }

    const halfN = n >> 1;
    const tauMin = Math.max(2, Math.floor(sampleRate / 980));
    const tauMax = Math.min(halfN - 2, Math.floor(sampleRate / 72));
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

    // Find first local minimum below threshold 0.19
    let bestTau = -1;
    const thresh = 0.19;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (yin[tau] < thresh) {
        while (tau + 1 <= tauMax && yin[tau + 1] < yin[tau]) {
          tau++;
        }
        bestTau = tau;
        break;
      }
    }

    // Fallback global minimum if strong confidence < 0.32
    if (bestTau < 0) {
      let minVal = 0.32;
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

    // Parabolic interpolation for sub-cent precision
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
    if (freq < 70 || freq > 1020) return { voiced: false, rms, freq: 0 };
    return { voiced: true, rms, freq };
  }

  function pollVoicePitch(targetHintPitch = null) {
    // 1. Real Microphone Input
    if (micActive && micAnalyser && micBuf) {
      micAnalyser.getFloatTimeDomainData(micBuf);
      const sr = window.AudioEngine.getContext()?.sampleRate || 48000;
      const res = detectYinPitch(micBuf, sr);

      if (res.voiced && res.freq > 0) {
        const rawMidi = 69 + 12 * Math.log2(res.freq / 440);
        pitchHistory.push(rawMidi);
        if (pitchHistory.length > 3) pitchHistory.shift();

        // Median-of-3 de-glitch filter
        const sorted = [...pitchHistory].sort((a, b) => a - b);
        const smoothMidi = sorted[Math.floor(sorted.length / 2)];
        const rounded = Math.round(smoothMidi);
        const noteName = NOTE_NAMES[((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);

        liveVoice = {
          voiced: true,
          rms: res.rms,
          freqHz: res.freq,
          midiFloat: smoothMidi,
          noteLabel: `${noteName} (${Math.round(res.freq)} HZ)`
        };
        updateMicTunerDOM();
        return;
      } else {
        pitchHistory.length = 0;
        liveVoice = { voiced: false, rms: res.rms, freqHz: 0, midiFloat: 0, noteLabel: 'SILENT' };
      }
    }

    // 2. Keyboard Spacebar Test-Hum Fallback (so players without a mic can test any song!)
    if (spaceHumHeld) {
      const baseP = targetHintPitch !== null ? targetHintPitch : 60;
      const m = baseP + humBendSemitones;
      const freq = 440 * Math.pow(2, (m - 69) / 12);
      const rounded = Math.round(m);
      const noteName = NOTE_NAMES[((rounded % 12) + 12) % 12] + (Math.floor(rounded / 12) - 1);
      liveVoice = {
        voiced: true,
        rms: 0.18,
        freqHz: freq,
        midiFloat: m,
        noteLabel: `HUM: ${noteName}`
      };
    }

    updateMicTunerDOM();
  }

  function updateMicTunerDOM() {
    const vuFill = document.getElementById('mic-vu-fill');
    if (vuFill) {
      const pct = Math.min(100, Math.round(Math.sqrt(liveVoice.rms) * 240));
      vuFill.style.width = `${pct}%`;
    }
    const noteEl = document.getElementById('mic-live-note');
    if (noteEl) {
      noteEl.textContent = liveVoice.voiced ? liveVoice.noteLabel : 'SING TO TEST';
    }
  }

  /**
   * Compute SingStar / UltraStar pitch difference in semitones (octave-folded when octaveFlex is ON)
   */
  function getPitchErrorSemitones(sungMidi, targetMidi) {
    if (settings.octaveFlex) {
      let diff = (sungMidi - targetMidi) % 12;
      if (diff > 6) diff -= 12;
      if (diff < -6) diff += 12;
      return diff;
    }
    return sungMidi - targetMidi;
  }

  /**
   * Project singer's pitch onto the visual display staff near referencePitch
   */
  function getDisplayPitch(sungMidi, referencePitch) {
    if (!settings.octaveFlex) return sungMidi;
    const diff = getPitchErrorSemitones(sungMidi, referencePitch);
    return referencePitch + diff;
  }

  /* ==================== LIBRARY BROWSING ==================== */

  function switchTab(tab) {
    activeTab = tab;
    for (const id of ['encore', 'ultrastar', 'builtin', 'local']) {
      const el = document.getElementById(`vtab-${id}`);
      if (el) el.classList.toggle('active', id === tab);
    }

    document.getElementById('vpanel-search').classList.toggle('hidden', tab !== 'encore' && tab !== 'ultrastar');
    document.getElementById('vchips-row').classList.toggle('hidden', tab !== 'encore');
    document.getElementById('vpanel-local').classList.toggle('hidden', tab !== 'local');
    document.getElementById('vpagination').classList.toggle('hidden', tab !== 'encore');

    if (tab === 'encore') {
      fetchEncoreVocals(currentPage);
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
    const st = document.getElementById('vsong-status');
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';
    st.textContent = 'SCANNING CHORUS ENCORE PITCHED VOCAL STEMS...';
    st.classList.remove('hidden');

    try {
      const searchField = document.getElementById('vfilter-field')?.value || 'any';
      const res = await window.SngLoader.searchOnlineSongs({
        query: currentQuery,
        searchField,
        page: currentPage,
        vocalsOnly: true
      });
      const badge = document.getElementById('encore-vocal-count');
      if (badge && !currentQuery && res.found) badge.textContent = Number(res.found).toLocaleString();

      document.getElementById('vlbl-page').textContent = `PAGE ${currentPage} // ${Number(res.found || 0).toLocaleString()} VOCAL TRACKS`;
      document.getElementById('vbtn-prev').disabled = currentPage <= 1;
      document.getElementById('vbtn-next').disabled = res.songs.length === 0;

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
      st.textContent = `ENCORE CONNECTION ERROR: ${err.message}. TRY THE ULTRASTAR VAULT OR HOUSE DEMOS TAB.`;
    }
  }

  async function fetchUltraStarVault() {
    const st = document.getElementById('vsong-status');
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';
    st.textContent = 'FETCHING OFFICIAL OPEN ULTRASTAR DELUXE CATALOG...';
    st.classList.remove('hidden');

    try {
      const searchField = document.getElementById('vfilter-field')?.value || 'any';
      const res = await window.SngLoader.fetchUltraStarOpenSongs(currentQuery, searchField);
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
      st.textContent = `ULTRASTAR GITHUB VAULT ERROR: ${err.message}`;
    }
  }

  function renderSongRows(songs) {
    const list = document.getElementById('vsong-list');
    list.innerHTML = '';

    for (const song of songs) {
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
      meta.innerHTML = `
        <div class="song-row-title">${escapeHtml(song.name)}</div>
        <div class="song-row-artist">${escapeHtml(song.artist)}</div>
        <div class="song-row-sub">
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
      list.appendChild(row);
    }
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
      if (!micActive) {
        // Attempt polite mic activation automatically when taking the stage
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
      const guideVol = Number(document.getElementById('vsetup-guide').value) || 0;
      const songSpeed = (Number(document.getElementById('vsetup-speed').value) || 100) / 100;
      const octFlex = document.getElementById('vchk-octave').checked;

      settings.difficulty = diff;
      settings.vocalGuideVol = guideVol;
      settings.octaveFlex = octFlex;
      saveSettings();

      window.AudioEngine.setVocalGuideVolume(guideVol / 100);

      progBox.classList.add('hidden');
      startVocalGameplay({
        songMeta: pkg.songMeta,
        vocalData,
        lyrics: pkg.parsedChart.lyrics || [],
        difficulty: diff,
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
      sungSec: 0,
      judgedSec: 0,
      hitRatio: 0,
      goldenAwarded: false
    }));

    vPhrases = cfg.vocalData.phrases.map((p) => ({
      ...p,
      completed: false,
      earnedSec: 0,
      totalSec: p.noteIds.reduce((s, id) => s + vNotes[id].duration, 0)
    }));

    lyrics = cfg.lyrics;
    activePhraseIdx = 0;
    cameraCenterPitch = vPhrases[0]?.centerPitch || 60;

    score = 0;
    earnedWeight = 0;
    maxPossibleWeight = Math.max(
      0.1,
      vNotes.reduce((sum, n) => sum + n.duration * (n.isGolden ? 2 : 1), 0)
    );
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

    cometTrail.length = 0;
    sparks.length = 0;
    phrasePopups.length = 0;

    resizeCanvas();

    window.AudioEngine.startPlayback({
      fromSongTime: -window.AudioEngine.PRE_ROLL_SEC,
      rate: cfg.songSpeed,
      instrument: 'vocals'
    });

    const stemTag = window.AudioEngine.hasIsolatedStems() ? 'ISOLATED VOCAL STEM' : 'MASTER BACKING';
    document.getElementById('vhud-title').textContent = cfg.songMeta.name;
    document.getElementById('vhud-artist').textContent = `${cfg.songMeta.artist} • ${stemTag}`;
    document.getElementById('vhud-diff').textContent = cfg.difficulty.toUpperCase();
    document.getElementById('vhud-lyrics-cur').innerHTML = '';
    document.getElementById('vhud-lyrics-next').textContent = '';
    document.getElementById('voverlay-pause').classList.add('hidden');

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

  function vocalLoop(nowMs) {
    if (!gameActive) return;
    rafId = requestAnimationFrame(vocalLoop);

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    if (gamePaused) return;

    const t = getCalibratedTime();
    const tol = DIFF_TOLERANCE[session.difficulty] || 1.55;

    // Determine currently active note (if any) at playhead time t
    let curNote = null;
    for (let i = 0; i < vNotes.length; i++) {
      const n = vNotes[i];
      if (n.endTime < t - 0.05) continue;
      if (n.startTime > t + 0.05) break;
      if (t >= n.startTime && t <= n.endTime) {
        curNote = n;
        break;
      }
    }

    // Track current phrase for smooth vertical pitch framing
    while (activePhraseIdx + 1 < vPhrases.length && t > vPhrases[activePhraseIdx].endTime + 0.35) {
      activePhraseIdx++;
    }
    const targetCenter = vPhrases[activePhraseIdx]?.centerPitch || 60;
    cameraCenterPitch += (targetCenter - cameraCenterPitch) * Math.min(1, dt * 4.5);

    pollVoicePitch(curNote ? curNote.pitch : Math.round(cameraCenterPitch));

    // Evaluate singing accuracy on curNote!
    let isLockedOnNote = false;
    let dispPitch = null;

    if (liveVoice.voiced) {
      const refPitch = curNote && !curNote.isTalkie ? curNote.pitch : Math.round(cameraCenterPitch);
      dispPitch = getDisplayPitch(liveVoice.midiFloat, refPitch);

      if (curNote) {
        if (curNote.isTalkie) {
          // Rap / Talkie note: any voiced syllable hits!
          isLockedOnNote = true;
        } else {
          const err = Math.abs(getPitchErrorSemitones(liveVoice.midiFloat, curNote.pitch));
          if (err <= tol) {
            isLockedOnNote = true;
            // Magnetic visual snap slightly toward tube center when inside tolerance (classic SingStar feel!)
            const pull = 1 - (err / tol) * 0.45;
            dispPitch = dispPitch + (curNote.pitch - dispPitch) * pull;
          }
        }
      }

      cometTrail.push({ time: t, pitch: dispPitch, locked: isLockedOnNote });
      while (cometTrail.length > 140 || (cometTrail.length && t - cometTrail[0].time > 3.2)) {
        cometTrail.shift();
      }
    }

    if (curNote) {
      const songDt = dt * session.songSpeed;
      curNote.judgedSec = Math.min(curNote.duration, curNote.judgedSec + songDt);

      if (isLockedOnNote) {
        curNote.sungSec = Math.min(curNote.duration, curNote.sungSec + songDt);
        curNote.hitRatio = Math.min(1, curNote.sungSec / Math.max(0.04, curNote.duration));

        const weight = songDt * (curNote.isGolden ? 2 : 1);
        earnedWeight += weight;
        const mult = getPhraseMultiplier() * (spActive ? 2 : 1);
        score = Math.round((earnedWeight / maxPossibleWeight) * 100000 * (0.7 + 0.3 * Math.min(4, mult) / 2));

        const ph = vPhrases[curNote.phraseIdx];
        if (ph) ph.earnedSec += songDt;

        if (curNote.isGolden && !curNote.goldenAwarded && curNote.hitRatio >= 0.72) {
          curNote.goldenAwarded = true;
          goldenEarned++;
          spMeter = Math.min(1, spMeter + 0.14);
          window.AudioEngine.playStarNoteSpark();
        }

        // Spawn golden/cyan sparks at playhead
        if (Math.random() < 0.65) {
          sparks.push({
            pitch: curNote.isTalkie ? cameraCenterPitch : curNote.pitch,
            vx: -40 - Math.random() * 90,
            vy: (Math.random() - 0.5) * 110,
            size: 2.5 + Math.random() * 3.5,
            color: curNote.isGolden || spActive ? '#ffe066' : '#38e8ff',
            life: 1.0
          });
        }
      }
    } else if (liveVoice.voiced && liveVoice.rms > 0.08 && spMeter >= 0.5 && !spActive) {
      // Shout / clap into the mic during a vocal rest to deploy Vocal Overdrive (just like Rock Band Vocals!)
      activateVocalOverdrive();
    }

    if (spActive) {
      spMeter -= dt / 8.0;
      if (spMeter <= 0) {
        spMeter = 0;
        spActive = false;
      }
    }

    // Check completed vocal phrases -> award SingStar phrase rating!
    for (const ph of vPhrases) {
      if (!ph.completed && t > ph.endTime + 0.08) {
        ph.completed = true;
        phrasesJudged++;
        const ratio = ph.totalSec > 0 ? Math.min(1, ph.earnedSec / ph.totalSec) : 1;
        let label = 'ROUGH';
        let color = '#c45a45';
        if (ratio >= 0.84) {
          label = 'AWESOME!';
          color = '#ffe066';
          phraseStreak++;
          awesomePhrases++;
          spMeter = Math.min(1, spMeter + 0.18);
          if (phraseStreak > bestPhraseStreak) bestPhraseStreak = phraseStreak;
        } else if (ratio >= 0.66) {
          label = 'GREAT!';
          color = '#38e8ff';
          phraseStreak++;
          if (phraseStreak > bestPhraseStreak) bestPhraseStreak = phraseStreak;
        } else if (ratio >= 0.45) {
          label = 'GOOD';
          color = '#52e66a';
        } else if (ratio >= 0.25) {
          label = 'OKAY';
          color = '#cbbba0';
          phraseStreak = 0;
        } else {
          phraseStreak = 0;
        }

        phrasePopups.push({
          text: `${label} ${Math.round(ratio * 100)}%`,
          color,
          life: 1.0,
          yOff: 0
        });
      }
    }

    renderVocalStage(t, dispPitch, isLockedOnNote, dt);
    updateVocalHudDOM(t);

    // Check natural song end (full outro playback!)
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

  /* ==================== Y2K GRUNGE SINGSTAR PITCH-TUBE RENDERER ==================== */

  function resizeCanvas() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = window.innerWidth;
    ch = window.innerHeight;
    canvas.width = Math.floor(cw * dpr);
    canvas.height = Math.floor(ch * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function renderVocalStage(t, dispPitch, isLocked, dt) {
    if (!ctx2d) return;
    ctx2d.clearRect(0, 0, cw, ch);

    const staffTop = Math.max(105, ch * 0.19);
    const staffBot = Math.min(ch - 155, ch * 0.72);
    const staffH = staffBot - staffTop;
    const playheadX = Math.max(170, cw * 0.27);
    const pxPerSec = Math.max(155, cw * 0.17);

    // Show ±9.5 semitones around cameraCenterPitch
    const semiSpan = 9.5;
    const pitchToY = (p) => {
      const norm = (p - (cameraCenterPitch - semiSpan)) / (semiSpan * 2);
      return staffBot - norm * staffH;
    };

    // 1. Grungy Brushed-Steel Staff Housing
    ctx2d.save();
    ctx2d.fillStyle = spActive ? 'rgba(8, 24, 34, 0.88)' : 'rgba(14, 11, 10, 0.88)';
    ctx2d.fillRect(0, staffTop - 16, cw, staffH + 32);

    ctx2d.strokeStyle = spActive ? '#38e8ff' : '#c99b42';
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.moveTo(0, staffTop - 16);
    ctx2d.lineTo(cw, staffTop - 16);
    ctx2d.moveTo(0, staffBot + 16);
    ctx2d.lineTo(cw, staffBot + 16);
    ctx2d.stroke();

    // Horizontal semitone pitch guide wires + natural note labels on left margin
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
        ? 'rgba(216, 171, 78, 0.30)'
        : (isNatural ? 'rgba(255, 240, 215, 0.08)' : 'rgba(255, 255, 255, 0.03)');
      ctx2d.lineWidth = isNaturalC ? 1.8 : 1;
      ctx2d.stroke();

      if (isNatural) {
        ctx2d.fillStyle = isNaturalC ? '#f2c96b' : 'rgba(203, 187, 160, 0.45)';
        ctx2d.fillText(NOTE_NAMES[pc] + (Math.floor(p / 12) - 1), 14, py + 4);
      }
    }

    // Phrase divider vertical dashed markers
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
      ctx2d.strokeStyle = 'rgba(216, 171, 78, 0.18)';
      ctx2d.lineWidth = 1.4;
      ctx2d.stroke();
      ctx2d.restore();
    }

    // 2. Render Vocal Pitch Tubes + Syllable Captions
    const tubeH = Math.max(13, (staffH / (semiSpan * 2)) * 0.96);

    for (let i = 0; i < vNotes.length; i++) {
      const n = vNotes[i];
      if (n.endTime < minVisTime) continue;
      if (n.startTime > maxVisTime) break;

      const x1 = playheadX + (n.startTime - t) * pxPerSec;
      const x2 = Math.max(x1 + 8, playheadX + (n.endTime - t) * pxPerSec);
      const w = x2 - x1;
      const ny = n.isTalkie ? pitchToY(cameraCenterPitch) : pitchToY(n.pitch);

      // Melisma slide connector from previous note
      if (n.isSlide && i > 0) {
        const prev = vNotes[i - 1];
        const px2 = playheadX + (prev.endTime - t) * pxPerSec;
        const py = prev.isTalkie ? pitchToY(cameraCenterPitch) : pitchToY(prev.pitch);
        ctx2d.beginPath();
        ctx2d.moveTo(px2, py);
        ctx2d.bezierCurveTo((px2 + x1) * 0.5, py, (px2 + x1) * 0.5, ny, x1, ny);
        ctx2d.strokeStyle = 'rgba(242, 201, 107, 0.55)';
        ctx2d.lineWidth = tubeH * 0.55;
        ctx2d.stroke();
      }

      if (n.isTalkie) {
        // Rap / Spoken Talkie Tube (wide stencil dashed frame)
        const th = tubeH * 2.1;
        roundRect(ctx2d, x1, ny - th * 0.5, w, th, 5);
        ctx2d.fillStyle = 'rgba(40, 32, 28, 0.72)';
        ctx2d.fill();
        if (n.hitRatio > 0.01) {
          roundRect(ctx2d, x1, ny - th * 0.5, w * n.hitRatio, th, 5);
          ctx2d.fillStyle = 'rgba(56, 232, 255, 0.45)';
          ctx2d.fill();
        }
        ctx2d.save();
        ctx2d.setLineDash([5, 4]);
        ctx2d.strokeStyle = '#f2c96b';
        ctx2d.lineWidth = 2;
        ctx2d.stroke();
        ctx2d.restore();
      } else {
        // Standard or Golden 3D Pitch Tube
        // Shadow
        roundRect(ctx2d, x1 + 2, ny - tubeH * 0.5 + 3, w, tubeH, tubeH * 0.48);
        ctx2d.fillStyle = 'rgba(0, 0, 0, 0.75)';
        ctx2d.fill();

        // Unfilled metallic tube shell
        roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
        ctx2d.fillStyle = n.isGolden ? '#36270c' : '#241c19';
        ctx2d.fill();

        // Live Sung Plasma Fill inside tube!
        if (n.hitRatio > 0.01) {
          const fillW = Math.min(w, Math.max(tubeH * 0.6, w * n.hitRatio));
          ctx2d.save();
          roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
          ctx2d.clip();

          const fGrad = ctx2d.createLinearGradient(0, ny - tubeH * 0.5, 0, ny + tubeH * 0.5);
          if (n.isGolden) {
            fGrad.addColorStop(0, '#fff7cc');
            fGrad.addColorStop(0.5, '#f5c238');
            fGrad.addColorStop(1, '#9e6b08');
          } else {
            fGrad.addColorStop(0, '#d8fbff');
            fGrad.addColorStop(0.5, '#38e8ff');
            fGrad.addColorStop(1, '#0c6c8a');
          }
          ctx2d.fillStyle = fGrad;
          ctx2d.fillRect(x1, ny - tubeH * 0.5, fillW, tubeH);
          ctx2d.restore();
        }

        // Crisp metallic tube border
        roundRect(ctx2d, x1, ny - tubeH * 0.5, w, tubeH, tubeH * 0.48);
        ctx2d.lineWidth = n.isGolden ? 2.4 : 1.8;
        ctx2d.strokeStyle = n.isGolden ? '#ffe066' : (spActive ? '#38e8ff' : '#b89f7d');
        ctx2d.stroke();
      }

      // Syllable text directly underneath each tube
      if (n.lyric) {
        const isNow = t >= n.startTime - 0.04 && t <= n.endTime + 0.05;
        ctx2d.font = isNow ? '700 14px "Oswald", sans-serif' : '500 12.5px "Oswald", sans-serif';
        ctx2d.textAlign = 'left';
        ctx2d.fillStyle = isNow ? '#ffe066' : 'rgba(236, 224, 200, 0.78)';
        ctx2d.fillText(n.lyric, x1, ny + tubeH * 0.5 + 16);
      }
    }

    // 3. Vertical Playhead Bar
    ctx2d.beginPath();
    ctx2d.moveTo(playheadX, staffTop - 16);
    ctx2d.lineTo(playheadX, staffBot + 16);
    ctx2d.strokeStyle = isLocked ? '#ffe066' : 'rgba(236, 224, 200, 0.55)';
    ctx2d.lineWidth = isLocked ? 3.5 : 2;
    ctx2d.stroke();

    // 4. Singer's Live Voice Pitch Ribbon Trail & Glowing Comet!
    if (cometTrail.length > 1) {
      for (let i = 1; i < cometTrail.length; i++) {
        const a = cometTrail[i - 1];
        const b = cometTrail[i];
        if (b.time - a.time > 0.14) continue;
        const ax = playheadX + (a.time - t) * pxPerSec;
        const bx = playheadX + (b.time - t) * pxPerSec;
        if (bx < 48) continue;
        const ay = Math.max(staffTop - 8, Math.min(staffBot + 8, pitchToY(a.pitch)));
        const by = Math.max(staffTop - 8, Math.min(staffBot + 8, pitchToY(b.pitch)));

        ctx2d.beginPath();
        ctx2d.moveTo(ax, ay);
        ctx2d.lineTo(bx, by);
        ctx2d.strokeStyle = b.locked ? '#38e8ff' : 'rgba(242, 121, 22, 0.65)';
        ctx2d.lineWidth = b.locked ? 4.2 : 2.4;
        ctx2d.stroke();
      }
    }

    if (dispPitch !== null) {
      const cy = Math.max(staffTop - 6, Math.min(staffBot + 6, pitchToY(dispPitch)));
      ctx2d.save();
      ctx2d.shadowBlur = isLocked ? 20 : 10;
      ctx2d.shadowColor = isLocked ? '#38e8ff' : '#f27916';
      ctx2d.beginPath();
      ctx2d.arc(playheadX, cy, isLocked ? 9.5 : 6.8, 0, Math.PI * 2);
      ctx2d.fillStyle = isLocked ? '#ffffff' : '#f27916';
      ctx2d.fill();
      ctx2d.lineWidth = 2.5;
      ctx2d.strokeStyle = isLocked ? '#38e8ff' : '#000000';
      ctx2d.stroke();
      ctx2d.restore();
    }

    // 5. Sparks & Phrase Judgment Stamps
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
      pp.life -= dt * 0.95;
      pp.yOff -= dt * 26;
      if (pp.life <= 0) { phrasePopups.splice(i, 1); continue; }
      ctx2d.save();
      ctx2d.font = '700 28px "New Rocker", Georgia, serif';
      ctx2d.textAlign = 'center';
      ctx2d.globalAlpha = Math.min(1, pp.life * 1.2);
      ctx2d.fillStyle = '#000';
      ctx2d.fillText(pp.text, playheadX + 123, staffTop + 34 + pp.yOff);
      ctx2d.fillStyle = pp.color;
      ctx2d.fillText(pp.text, playheadX + 120, staffTop + 31 + pp.yOff);
      ctx2d.restore();
    }

    ctx2d.restore();
  }

  function updateVocalHudDOM(t) {
    document.getElementById('vhud-score').textContent = score.toLocaleString();
    const mult = getPhraseMultiplier() * (spActive ? 2 : 1);
    document.getElementById('vhud-mult').innerHTML = `${mult}<span>X</span>`;
    document.getElementById('vhud-streak').textContent = `${phraseStreak} PHRASE STREAK`;

    const stars = Math.min(5, Math.floor(score / 18000));
    document.getElementById('vhud-stars').textContent = '★'.repeat(stars) + '☆'.repeat(5 - stars);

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

    // Bottom 2-Line SingStar Karaoke Box (Current word highlighted + faded next phrase underneath!)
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
    const accPct = Math.min(100, (earnedWeight / maxPossibleWeight) * 100);
    let rank = 'GARAGE OPENER';
    if (accPct >= 92) rank = 'VOCAL LEGEND';
    else if (accPct >= 80) rank = 'HEADLINER';
    else if (accPct >= 65) rank = 'CROWD FAVORITE';
    else if (accPct >= 45) rank = 'CLUB SINGER';

    const summary = {
      songMeta: session.songMeta,
      difficulty: session.difficulty,
      score,
      accuracyPct: accPct,
      rank,
      bestPhraseStreak,
      awesomePhrases,
      totalPhrases: vPhrases.length,
      goldenEarned,
      goldenTotal
    };

    stopVocalGameplay();
    saveScore(summary);
    showScreen('vscreen-results');

    document.getElementById('vres-rank').textContent = summary.rank;
    document.getElementById('vres-title').textContent = summary.songMeta.name;
    document.getElementById('vres-artist').textContent = `${summary.songMeta.artist} • ${summary.difficulty.toUpperCase()} VOCALS`;
    document.getElementById('vres-score').textContent = summary.score.toLocaleString();
    document.getElementById('vres-pct').textContent = `${summary.accuracyPct.toFixed(1)}%`;
    document.getElementById('vres-phrases').textContent = `${summary.awesomePhrases} / ${summary.totalPhrases}`;
    document.getElementById('vres-streak').textContent = String(summary.bestPhraseStreak);
    document.getElementById('vres-golden').textContent = `${summary.goldenEarned} / ${summary.goldenTotal}`;

    if (currentSongs.length) renderSongRows(currentSongs);
  }

  function pauseGame() {
    if (!gameActive || gamePaused) return;
    gamePaused = true;
    window.AudioEngine.pausePlayback();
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

  /* ==================== UI WIRING ==================== */

  function syncSettingsDOM() {
    document.getElementById('vsetup-difficulty').value = settings.difficulty;
    document.getElementById('vsetup-guide').value = settings.vocalGuideVol;
    document.getElementById('vlbl-guide').textContent = `${settings.vocalGuideVol}%`;
    document.getElementById('vchk-octave').checked = settings.octaveFlex;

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
  }

  function wireEvents() {
    // Lobby tactile button sounds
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
    document.getElementById('vbtn-test-mic').addEventListener('click', () => {
      settings.deviceId = document.getElementById('mic-device-select').value;
      saveSettings();
      enableMicrophone(settings.deviceId);
    });

    // Tabs
    for (const id of ['encore', 'ultrastar', 'builtin', 'local']) {
      document.getElementById(`vtab-${id}`).addEventListener('click', () => switchTab(id));
    }

    // Search & Chips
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

    for (const chip of document.querySelectorAll('.preset-chip')) {
      chip.addEventListener('click', () => {
        for (const c of document.querySelectorAll('.preset-chip')) c.classList.toggle('active', c === chip);
        currentQuery = chip.dataset.query || '';
        document.getElementById('vsearch-input').value = currentQuery;
        if (chip.dataset.field) {
          document.getElementById('vfilter-field').value = chip.dataset.field;
        }
        fetchEncoreVocals(1);
      });
    }

    document.getElementById('vbtn-prev').addEventListener('click', () => {
      if (currentPage > 1) fetchEncoreVocals(currentPage - 1);
    });
    document.getElementById('vbtn-next').addEventListener('click', () => fetchEncoreVocals(currentPage + 1));

    // Local Dropzone (.txt + audio or .sng)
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

    // Rig Sliders
    document.getElementById('vsetup-guide').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      document.getElementById('vlbl-guide').textContent = `${v}%`;
      settings.vocalGuideVol = v;
      window.AudioEngine.setVocalGuideVolume(v / 100);
      saveSettings();
    });
    document.getElementById('vsetup-speed').addEventListener('input', (e) => {
      document.getElementById('vlbl-speed').textContent = `${e.target.value}%`;
    });
    document.getElementById('btn-sing-now').addEventListener('click', launchSelectedVocalSong);

    // Stage Pause & Results
    document.getElementById('vhud-pause').addEventListener('click', pauseGame);
    document.getElementById('vbtn-resume').addEventListener('click', resumeGame);
    document.getElementById('vbtn-restart').addEventListener('click', () => {
      if (session) startVocalGameplay(session);
    });
    document.getElementById('vbtn-pause-mic').addEventListener('click', () => {
      document.getElementById('vmodal-settings').classList.remove('hidden');
    });
    document.getElementById('vbtn-quit').addEventListener('click', () => {
      stopVocalGameplay();
      showScreen('vscreen-library');
    });

    document.getElementById('vres-replay').addEventListener('click', () => {
      if (session) startVocalGameplay(session);
    });
    document.getElementById('vres-library').addEventListener('click', () => showScreen('vscreen-library'));

    // Modal Settings Sliders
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

    // Keyboard shortcuts: ESC pauses, Space deploys Overdrive (or hold Space to test-hum when no mic!)
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.code === 'Escape' && gameActive) {
        e.preventDefault();
        if (gamePaused) resumeGame();
        else pauseGame();
      } else if (e.code === 'Space' && gameActive && !gamePaused) {
        e.preventDefault();
        if (spMeter >= 0.5 && !spActive) {
          activateVocalOverdrive();
        } else if (!micActive) {
          spaceHumHeld = true;
        }
      } else if (e.code === 'ArrowUp' && spaceHumHeld) {
        e.preventDefault();
        humBendSemitones = Math.min(6, humBendSemitones + 1);
      } else if (e.code === 'ArrowDown' && spaceHumHeld) {
        e.preventDefault();
        humBendSemitones = Math.max(-6, humBendSemitones - 1);
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        spaceHumHeld = false;
        humBendSemitones = 0;
      }
    });

    // Keep live mic tuner & VU meter ticking while browsing songs in the rig!
    setInterval(() => {
      if (!gameActive && micActive) {
        pollVoicePitch(60);
      }
    }, 55);
  }

  function boot() {
    loadState();
    canvas = document.getElementById('vocal-canvas');
    ctx2d = canvas.getContext('2d', { alpha: true });
    window.addEventListener('resize', resizeCanvas);
    syncSettingsDOM();
    wireEvents();
    switchTab('encore');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
