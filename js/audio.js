/* ==========================================================================
   LEGENDS OF FRET — Authentic Guitar Hero WebAudio Engine & Physical Guitar FX
   - Karplus-Strong physically-modeled electric guitar string flubs (miss/overstrum)
   - Dedicated gain channels: Music, Miss Guitar FX, Star Power Thunder FX, Lobby UI FX
   - Natural full-outro playback (never cuts songs off early; smooths hard-cut files)
   - Tactile Guitar Hero lobby/hub pick-hover, chord-select, back & stage-launch SFX
   ========================================================================== */

(function () {
  'use strict';

  let ctx = null;
  let masterGain = null;
  let missSfxGain = null;
  let spSfxGain = null;
  let uiSfxGain = null;
  let playerStemGain = null;
  let vocalGuideGain = null;
  let backingStemGain = null;
  let backingVocalEq = null;
  let stageAnalyser = null;
  let stageFreqBuf = null;

  let whiteNoiseBuf = null;
  let pinkNoiseBuf = null;
  let hardClipCurve = null;
  let guitarMissBuffers = []; // 5 pre-rendered Karplus-Strong muted electric guitar flubs!

  let masterVolume = 0.85;
  let missSfxVolume = 0.65;
  let spSfxVolume = 0.35;  // Quieter default so Star Power never overpowers the song!
  let uiSfxVolume = 0.60;
  let vocalGuideVolume = 0.35;
  let muteTrackOnMiss = true;

  let decodedStems = [];
  let activeSources = [];
  let activeInstrument = 'guitar';
  let hasDedicatedPlayerStem = false;
  let endedSourceCount = 0;

  let playbackRate = 1.0;
  let isPlaying = false;
  let isPaused = false;
  let songStartCtxTime = 0;
  let pausedAtSongTime = -2.0;
  let songDurationSec = 0;
  let lastWhammySparkSfxTime = 0;
  let lastHoverSfxTime = 0;
  let lastMissIdx = -1;

  const PRE_ROLL_SEC = 2.0;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      ctx = new AudioCtx({ latencyHint: 'interactive' });

      masterGain = ctx.createGain();
      masterGain.gain.value = masterVolume;
      masterGain.connect(ctx.destination);

      // Passive dead-end FFT tap for 3D PS2 Band reactive fallback (never routed to destination!)
      stageAnalyser = ctx.createAnalyser();
      stageAnalyser.fftSize = 256;
      stageAnalyser.smoothingTimeConstant = 0.68;
      stageFreqBuf = new Uint8Array(stageAnalyser.frequencyBinCount);
      masterGain.connect(stageAnalyser);

      playerStemGain = ctx.createGain();
      playerStemGain.gain.value = 1.0;
      playerStemGain.connect(masterGain);

      vocalGuideGain = ctx.createGain();
      vocalGuideGain.gain.value = 1.0;
      vocalGuideGain.connect(masterGain);

      backingStemGain = ctx.createGain();
      backingStemGain.gain.value = 1.0;

      // Subtle vocal-presence peaking EQ (1.85 kHz) for single-track master songs without isolated vocals.ogg
      backingVocalEq = ctx.createBiquadFilter();
      backingVocalEq.type = 'peaking';
      backingVocalEq.frequency.value = 1850;
      backingVocalEq.Q.value = 1.05;
      backingVocalEq.gain.value = 0;

      backingStemGain.connect(backingVocalEq);
      backingVocalEq.connect(masterGain);

      missSfxGain = ctx.createGain();
      missSfxGain.gain.value = missSfxVolume;
      missSfxGain.connect(ctx.destination);

      spSfxGain = ctx.createGain();
      spSfxGain.gain.value = spSfxVolume;
      spSfxGain.connect(ctx.destination);

      uiSfxGain = ctx.createGain();
      uiSfxGain.gain.value = uiSfxVolume;
      uiSfxGain.connect(ctx.destination);

      buildNoiseAndDistortion();
      buildKarplusStrongGuitarFlubs();
    }
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    return ctx;
  }

  function buildNoiseAndDistortion() {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.0);
    whiteNoiseBuf = ctx.createBuffer(1, len, sr);
    pinkNoiseBuf = ctx.createBuffer(1, len, sr);
    const wData = whiteNoiseBuf.getChannelData(0);
    const pData = pinkNoiseBuf.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      wData[i] = white;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }

    hardClipCurve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 128) - 1;
      hardClipCurve[i] = Math.tanh(x * 3.8);
    }
  }

  /**
   * Synthesize 5 realistic physically-modeled (Karplus-Strong) badly-fretted
   * electric guitar string plucks & muted pick-rakes through tube amp + 4x12 cab filtering!
   */
  function buildKarplusStrongGuitarFlubs() {
    const sr = ctx.sampleRate;
    const recipes = [
      // 1. Low E + A string half-muted power-chord flub
      { strings: [{ freq: 86.5, delayMs: 0, damp: 0.958 }, { freq: 119.0, delayMs: 6, damp: 0.942 }], drive: 2.8 },
      // 2. A-string fret-buzz choke (classic GH sour dead note)
      { strings: [{ freq: 111.5, delayMs: 0, damp: 0.952 }, { freq: 151.0, delayMs: 5, damp: 0.935 }], drive: 3.0 },
      // 3. D + G string mis-fretted sour double-stop
      { strings: [{ freq: 144.0, delayMs: 0, damp: 0.954 }, { freq: 187.5, delayMs: 4, damp: 0.940 }], drive: 2.6 },
      // 4. Palm-choked 3-string pick rake (chk-chk-twunk!)
      { strings: [{ freq: 97.0, delayMs: 0, damp: 0.946 }, { freq: 138.0, delayMs: 7, damp: 0.938 }, { freq: 193.0, delayMs: 13, damp: 0.928 }], drive: 2.9 },
      // 5. Low F# sour slip-off fret rattle
      { strings: [{ freq: 93.5, delayMs: 0, damp: 0.956 }, { freq: 131.0, delayMs: 5, damp: 0.936 }], drive: 2.8 }
    ];

    guitarMissBuffers = recipes.map((rec) => {
      const durSec = 0.25;
      const total = Math.floor(sr * durSec);
      const buf = ctx.createBuffer(1, total, sr);
      const out = buf.getChannelData(0);

      for (const st of rec.strings) {
        const startIdx = Math.floor((st.delayMs / 1000) * sr);
        const period = Math.max(20, Math.floor(sr / st.freq));
        const ring = new Float32Array(period);

        // Excite guitar string with shaped pick transient (warm low-mid pluck + pick edge)
        let prevExc = 0;
        for (let i = 0; i < period; i++) {
          const w = Math.random() * 2 - 1;
          const shaped = 0.65 * w + 0.35 * prevExc;
          prevExc = w;
          // Pluck position comb shape (simulates picking near bridge pickup!)
          const posEnv = Math.sin((i / period) * Math.PI);
          ring[i] = shaped * (0.65 + 0.35 * posEnv);
        }

        let rIdx = 0;
        for (let n = startIdx; n < total; n++) {
          const nextIdx = (rIdx + 1) % period;
          let cur = ring[rIdx];

          // Fret-wire buzz rattle on initial large string excursion
          if (Math.abs(cur) > 0.42) {
            cur = cur * 0.84 + Math.sign(cur) * 0.09;
          }

          // Finger-choked Karplus-Strong 2-point lowpass damping loop
          const fed = st.damp * (0.56 * cur + 0.44 * ring[nextIdx]);
          ring[rIdx] = fed;
          rIdx = nextIdx;

          out[n] += cur * 0.72;
        }
      }

      // Pass summed guitar strings through warm tube amp overdrive + 4x12 guitar speaker cab filter
      // (Highpass 95 Hz + lowpass speaker cone roll-off around 3.3 kHz so there's zero digital fizz!)
      let lp1 = 0;
      let lp2 = 0;
      let hpPrevIn = 0;
      let hpPrevOut = 0;
      const lpCoeff = Math.exp((-2 * Math.PI * 3200) / sr);
      const hpCoeff = 0.986;

      for (let i = 0; i < total; i++) {
        const t = i / sr;
        const envOut = i > total - 1200 ? (total - i) / 1200 : 1.0;

        // Tube saturation
        const driven = Math.tanh(out[i] * rec.drive);

        // Highpass ~95Hz (remove DC / sub mud)
        const hp = hpCoeff * (hpPrevOut + driven - hpPrevIn);
        hpPrevIn = driven;
        hpPrevOut = hp;

        // 2-pole 3.2kHz Guitar Cabinet Speaker Roll-Off
        lp1 = (1 - lpCoeff) * hp + lpCoeff * lp1;
        lp2 = (1 - lpCoeff) * lp1 + lpCoeff * lp2;

        // Add subtle initial 12ms plastic pick-against-wound-string click
        const pickClick = t < 0.012 ? (Math.random() * 2 - 1) * Math.exp(-t * 320) * 0.22 : 0;

        out[i] = (lp2 * 0.78 + pickClick) * envOut;
      }

      return buf;
    });
  }

  /**
   * Check whether a decoded stem actually contains audible music (filters out silent EOF dummy files)
   */
  function checkBufferAudible(audioBuffer) {
    if (!audioBuffer || audioBuffer.length === 0) return false;
    const ch0 = audioBuffer.getChannelData(0);
    const len = ch0.length;
    const step = Math.max(1, Math.floor(len / 3000));
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < len; i += step) {
      const v = Math.abs(ch0[i]);
      if (v > peak) peak = v;
      sumSq += v * v;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    return peak > 0.012 && rms > 0.0008;
  }

  /**
   * Smoothly feather ONLY the final 1.4s of an AudioBuffer if the charter chopped
   * the audio file abruptly while loud music was still playing!
   * (Preserves natural fade-outs untouched, while fixing hard-cut custom tracks!)
   */
  function smoothAbruptEndingIfNeeded(audioBuffer) {
    if (!audioBuffer || audioBuffer.duration < 5) return;
    const sr = audioBuffer.sampleRate;
    const len = audioBuffer.length;
    const tailCheckSamples = Math.min(len, Math.floor(sr * 0.18));

    let tailSumSq = 0;
    const ch0 = audioBuffer.getChannelData(0);
    for (let i = len - tailCheckSamples; i < len; i += 8) {
      tailSumSq += ch0[i] * ch0[i];
    }
    const tailRms = Math.sqrt(tailSumSq / Math.max(1, tailCheckSamples / 8));

    // If the very last 180ms of the file is still loud (RMS > 0.028), apply a smooth 1.5s cosine fade-out
    // so the file never clicks or slams off mid-chord!
    if (tailRms > 0.028) {
      const fadeSamples = Math.min(len, Math.floor(sr * 1.5));
      const fadeStart = len - fadeSamples;
      for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < fadeSamples; i++) {
          const prog = i / fadeSamples;
          const gain = 0.5 * (1 + Math.cos(Math.PI * prog));
          data[fadeStart + i] *= gain;
        }
      }
    } else {
      // Even on naturally faded tracks, zero the last 15ms to prevent any codec frame-boundary pop
      const microFade = Math.min(len, Math.floor(sr * 0.015));
      for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
        const data = audioBuffer.getChannelData(ch);
        for (let i = 0; i < microFade; i++) {
          data[len - 1 - i] *= (i / microFade);
        }
      }
    }
  }

  async function prepareSongAudio(audioFiles, preDecodedStems = null, fallbackDurationSec = 120) {
    ensureContext();
    stopPlayback();
    decodedStems = [];
    songDurationSec = fallbackDurationSec;

    if (Array.isArray(preDecodedStems) && preDecodedStems.length > 0) {
      decodedStems = preDecodedStems.map((s) => {
        smoothAbruptEndingIfNeeded(s.buffer);
        return { ...s, isAudible: checkBufferAudible(s.buffer) };
      });
      let maxBuiltIn = 0;
      for (const s of decodedStems) {
        if (s.buffer.duration > maxBuiltIn) maxBuiltIn = s.buffer.duration;
      }
      if (maxBuiltIn > 0) songDurationSec = maxBuiltIn;
      return;
    }

    let maxDur = 0;
    const decodePromises = (audioFiles || []).map(async (file) => {
      try {
        const copy = file.bytes.buffer.slice(
          file.bytes.byteOffset,
          file.bytes.byteOffset + file.bytes.byteLength
        );
        const audioBuffer = await ctx.decodeAudioData(copy);
        smoothAbruptEndingIfNeeded(audioBuffer);
        if (audioBuffer.duration > maxDur) maxDur = audioBuffer.duration;
        return {
          stem: file.stem,
          buffer: audioBuffer,
          isAudible: checkBufferAudible(audioBuffer)
        };
      } catch (err) {
        console.warn(`Audio stem decode skipped (${file.filename}):`, err);
        return null;
      }
    });

    const results = await Promise.all(decodePromises);
    const audible = results.filter((r) => r && r.isAudible);
    decodedStems = audible.length > 0 ? audible : results.filter(Boolean);
    if (maxDur > 0) songDurationSec = maxDur;
  }

  function startPlayback({ fromSongTime = -PRE_ROLL_SEC, rate = 1.0, instrument = 'guitar' } = {}) {
    ensureContext();
    stopSourcesOnly();

    playbackRate = Math.max(0.25, Math.min(2.0, rate || 1.0));
    activeInstrument = instrument;
    endedSourceCount = 0;

    const matchesPlayer = (stem) =>
      stem === instrument || (instrument === 'guitarcoop' && stem === 'guitar');

    const isVocalsMode = instrument === 'vocals';
    const hasVocalStem = decodedStems.some((s) => s.isAudible && s.stem === 'vocals') &&
      decodedStems.some((s) => s.isAudible && s.stem !== 'vocals' && s.stem !== 'crowd');

    const hasPlayerTrack = !isVocalsMode && decodedStems.some((s) => s.isAudible && matchesPlayer(s.stem));
    const hasAudibleBacking = decodedStems.some((s) => s.isAudible && !matchesPlayer(s.stem) && s.stem !== 'crowd');
    hasDedicatedPlayerStem = isVocalsMode ? hasVocalStem : (hasPlayerTrack && hasAudibleBacking);

    playerStemGain.gain.cancelScheduledValues(ctx.currentTime);
    vocalGuideGain.gain.cancelScheduledValues(ctx.currentTime);
    backingStemGain.gain.cancelScheduledValues(ctx.currentTime);
    playerStemGain.gain.setValueAtTime(1.0, ctx.currentTime);
    vocalGuideGain.gain.setValueAtTime(isVocalsMode && hasVocalStem ? vocalGuideVolume : 1.0, ctx.currentTime);
    backingStemGain.gain.setValueAtTime(1.0, ctx.currentTime);
    if (backingVocalEq) {
      let eqDb = 0;
      if (isVocalsMode && !hasVocalStem) {
        if (vocalGuideVolume <= 0.08) eqDb = -4.5;
        else if (vocalGuideVolume > 1.05) eqDb = Math.min(5.0, (vocalGuideVolume - 1.0) * 8.5);
      }
      backingVocalEq.gain.setValueAtTime(eqDb, ctx.currentTime);
    }

    const now = ctx.currentTime;
    songStartCtxTime = now - (fromSongTime / playbackRate);

    for (const item of decodedStems) {
      const src = ctx.createBufferSource();
      src.buffer = item.buffer;
      src.playbackRate.value = playbackRate;

      const isVocalGuide = isVocalsMode && hasVocalStem && item.stem === 'vocals';
      const isPlayerStem = !isVocalsMode && hasDedicatedPlayerStem && matchesPlayer(item.stem);
      src.connect(isVocalGuide ? vocalGuideGain : (isPlayerStem ? playerStemGain : backingStemGain));

      let started = false;
      if (fromSongTime < 0) {
        const delayRealSec = (-fromSongTime) / playbackRate;
        src.start(now + delayRealSec, 0);
        started = true;
      } else if (fromSongTime < item.buffer.duration) {
        src.start(now, fromSongTime);
        started = true;
      }

      if (started) {
        const entry = { src, isPlayerStem, ended: false };
        src.onended = () => {
          if (!entry.ended) {
            entry.ended = true;
            endedSourceCount++;
          }
        };
        activeSources.push(entry);
      }
    }

    isPlaying = true;
    isPaused = false;
  }

  /**
   * True only after ALL active audio stem buffers have naturally finished playing to their very last sample!
   */
  function hasAllAudioEnded() {
    if (!isPlaying || isPaused) return false;
    if (activeSources.length === 0) {
      return getSongTime() >= songDurationSec;
    }
    return endedSourceCount >= activeSources.length && getSongTime() >= songDurationSec - 0.05;
  }

  /**
   * Restore player guitar stem to 100% during a song's post-note instrumental outro
   * so if the player missed the very last note, the song's ending outro still plays cleanly!
   */
  function unmuteForOutro() {
    if (!ctx) return;
    const now = ctx.currentTime;
    playerStemGain.gain.cancelScheduledValues(now);
    backingStemGain.gain.cancelScheduledValues(now);
    playerStemGain.gain.setTargetAtTime(1.0, now, 0.04);
    backingStemGain.gain.setTargetAtTime(1.0, now, 0.04);
  }

  function pausePlayback() {
    if (!isPlaying || isPaused) return;
    pausedAtSongTime = getSongTime();
    stopSourcesOnly();
    isPaused = true;
    isPlaying = false;
  }

  function resumePlayback() {
    if (!isPaused) return;
    startPlayback({
      fromSongTime: pausedAtSongTime,
      rate: playbackRate,
      instrument: activeInstrument
    });
  }

  function stopSourcesOnly() {
    for (const item of activeSources) {
      item.src.onended = null;
      try { item.src.stop(); } catch (_) {}
      try { item.src.disconnect(); } catch (_) {}
    }
    activeSources = [];
    endedSourceCount = 0;
  }

  function stopPlayback() {
    stopSourcesOnly();
    isPlaying = false;
    isPaused = false;
    pausedAtSongTime = -PRE_ROLL_SEC;
  }

  function getHardwareLatencySec() {
    if (!ctx) return 0.024;
    return (ctx.baseLatency || 0) + (ctx.outputLatency !== undefined ? ctx.outputLatency : 0.024);
  }

  function getHardwareLatencyMs() {
    return Math.round(getHardwareLatencySec() * 1000);
  }

  function getSongTime() {
    if (isPaused) return pausedAtSongTime;
    if (!isPlaying || !ctx) return -PRE_ROLL_SEC;
    return (ctx.currentTime - getHardwareLatencySec() - songStartCtxTime) * playbackRate;
  }

  function setPlayerTrackMuted(muted) {
    if (!ctx || !muteTrackOnMiss) return;
    const now = ctx.currentTime;
    if (hasDedicatedPlayerStem) {
      playerStemGain.gain.cancelScheduledValues(now);
      playerStemGain.gain.setTargetAtTime(muted ? 0.0 : 1.0, now, muted ? 0.016 : 0.008);
    } else {
      backingStemGain.gain.cancelScheduledValues(now);
      backingStemGain.gain.setTargetAtTime(muted ? 0.88 : 1.0, now, 0.02);
    }
  }

  function hasIsolatedStems() {
    return hasDedicatedPlayerStem;
  }

  function setWhammyModulation(amount, activeSustain) {
    if (!activeSources.length) return;
    const cents = activeSustain && amount > 0.05 ? -Math.abs(amount) * 65 : 0;
    for (const item of activeSources) {
      if (!hasDedicatedPlayerStem || item.isPlayerStem) {
        if (item.src.detune) {
          item.src.detune.value = cents;
        }
      }
    }
  }

  /* ==========================================================================
     1. KARPLUS-STRONG ELECTRIC GUITAR MISS / OVERSTRUM SOUND
     ========================================================================== */

  function playMissClack() {
    if (missSfxVolume <= 0.01) return;
    ensureContext();
    if (!guitarMissBuffers.length) return;

    // Pick a different guitar string flub than the immediate previous one so rapid strums sound organic
    let idx = Math.floor(Math.random() * guitarMissBuffers.length);
    if (idx === lastMissIdx) idx = (idx + 1) % guitarMissBuffers.length;
    lastMissIdx = idx;

    const src = ctx.createBufferSource();
    src.buffer = guitarMissBuffers[idx];
    // Slight natural pitch micro-variation (±3%) like real human finger pressure
    src.playbackRate.value = 0.97 + Math.random() * 0.06;

    const g = ctx.createGain();
    g.gain.value = 0.95;
    src.connect(g);
    g.connect(missSfxGain);
    src.start(ctx.currentTime);
  }

  /* ==========================================================================
     2. LOBBY / HUB GUITAR-HERO MENU & SETLIST BUTTON SOUNDS
     ========================================================================== */

  /**
   * Subtle guitar-pick fret tick when hovering over menu slabs or setlist rows
   */
  function playUiHover() {
    if (uiSfxVolume <= 0.01 || !ctx || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - lastHoverSfxTime < 38) return;
    lastHoverSfxTime = nowMs;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(175, now + 0.026);

    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

    osc.connect(g);
    g.connect(uiSfxGain);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  /**
   * Punchy palm-muted guitar harmonic click when selecting buttons, tabs, or songs in the hub
   */
  function playUiSelect() {
    if (uiSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2100, now);
    lp.frequency.exponentialRampToValueAtTime(480, now + 0.095);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.10);

    // Quick A5 fifth harmonic stab
    [220, 329.63].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(shaper);
      osc.start(now);
      osc.stop(now + 0.105);
    });

    shaper.connect(lp);
    lp.connect(g);
    g.connect(uiSfxGain);
  }

  /**
   * Lower amp-toggle thud when closing modals or backing out to the lobby
   */
  function playUiBack() {
    if (uiSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.08);

    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(g);
    g.connect(uiSfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /**
   * Overdriven E5 guitar power-chord ring when clicking "HIT THE STAGE"!
   */
  function playUiLaunch() {
    if (uiSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, now);
    lp.frequency.exponentialRampToValueAtTime(750, now + 0.36);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    [164.81, 246.94, 329.63].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now + idx * 0.008);
      osc.connect(shaper);
      osc.start(now + idx * 0.008);
      osc.stop(now + 0.39);
    });

    shaper.connect(lp);
    lp.connect(g);
    g.connect(uiSfxGain);
  }

  /* ==========================================================================
     3. BALANCED STAR POWER LIGHTNING, THUNDER & CROWD FX (Routed to spSfxGain!)
     ========================================================================== */

  function playStarNoteSpark() {
    if (spSfxVolume <= 0.01 || !whiteNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = whiteNoiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4000 + Math.random() * 1200, now);
    bp.Q.value = 4.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

    src.connect(bp);
    bp.connect(g);
    g.connect(spSfxGain);
    src.start(now, Math.random() * 0.5, 0.055);
  }

  function playStarPowerPhraseAward(madeMeterReady = false) {
    if (spSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    if (whiteNoiseBuf) {
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = whiteNoiseBuf;

      const shaper = ctx.createWaveShaper();
      shaper.curve = hardClipCurve;

      const sweepBp = ctx.createBiquadFilter();
      sweepBp.type = 'bandpass';
      sweepBp.frequency.setValueAtTime(4600, now);
      sweepBp.frequency.exponentialRampToValueAtTime(780, now + 0.25);
      sweepBp.Q.value = 2.2;

      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.42, now);
      arcGain.gain.setValueAtTime(0.11, now + 0.024);
      arcGain.gain.setValueAtTime(0.36, now + 0.044);
      arcGain.gain.setValueAtTime(0.12, now + 0.072);
      arcGain.gain.setValueAtTime(0.28, now + 0.092);
      arcGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      crackSrc.connect(sweepBp);
      sweepBp.connect(shaper);
      shaper.connect(arcGain);
      arcGain.connect(spSfxGain);
      crackSrc.start(now, 0.1, 0.40);
    }

    if (pinkNoiseBuf) {
      const thumpSrc = ctx.createBufferSource();
      thumpSrc.buffer = pinkNoiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(320, now + 0.03);
      lp.frequency.exponentialRampToValueAtTime(55, now + 0.40);

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.01, now);
      tGain.gain.linearRampToValueAtTime(0.36, now + 0.04);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

      thumpSrc.connect(lp);
      lp.connect(tGain);
      tGain.connect(spSfxGain);
      thumpSrc.start(now, 0, 0.46);
    }

    if (madeMeterReady) {
      triggerCrowdCheer(0.20, 0.65);
    }
  }

  function playWhammyElectricSizzle() {
    if (spSfxVolume <= 0.01 || !whiteNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;
    if (now - lastWhammySparkSfxTime < 0.095) return;
    lastWhammySparkSfxTime = now;

    const src = ctx.createBufferSource();
    src.buffer = whiteNoiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3400 + Math.random() * 2000, now);
    hp.Q.value = 5.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    src.connect(hp);
    hp.connect(g);
    g.connect(spSfxGain);
    src.start(now, Math.random() * 1.2, 0.045);
  }

  function playStarPowerDeploy() {
    if (spSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    if (whiteNoiseBuf) {
      const boltSrc = ctx.createBufferSource();
      boltSrc.buffer = whiteNoiseBuf;

      const shaper = ctx.createWaveShaper();
      shaper.curve = hardClipCurve;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3400, now);
      hp.frequency.exponentialRampToValueAtTime(520, now + 0.48);
      hp.Q.value = 1.5;

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.50, now);
      bGain.gain.setValueAtTime(0.16, now + 0.035);
      bGain.gain.setValueAtTime(0.44, now + 0.06);
      bGain.gain.setValueAtTime(0.18, now + 0.11);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

      boltSrc.connect(hp);
      hp.connect(shaper);
      shaper.connect(bGain);
      bGain.connect(spSfxGain);
      boltSrc.start(now, 0, 0.62);
    }

    if (pinkNoiseBuf) {
      const thunderSrc = ctx.createBufferSource();
      thunderSrc.buffer = pinkNoiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(250, now);
      lp.frequency.exponentialRampToValueAtTime(48, now + 0.95);

      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(96, now);
      subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.55);

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.45, now);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 1.0);

      thunderSrc.connect(lp);
      lp.connect(tGain);
      subOsc.connect(tGain);
      tGain.connect(spSfxGain);

      thunderSrc.start(now, 0, 1.05);
      subOsc.start(now);
      subOsc.stop(now + 0.58);
    }

    triggerCrowdCheer(0.28, 1.25);
  }

  function triggerCrowdCheer(peakGain = 0.28, durationSec = 1.1) {
    if (spSfxVolume <= 0.01 || !pinkNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;

    const formants = [
      { freq: 540, q: 2.2, weight: 0.5 },
      { freq: 1180, q: 2.6, weight: 0.65 },
      { freq: 2350, q: 3.0, weight: 0.35 }
    ];

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.005, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.14);
    env.gain.setValueAtTime(peakGain * 0.9, now + durationSec * 0.45);
    env.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    env.connect(spSfxGain);

    formants.forEach((fm, idx) => {
      const src = ctx.createBufferSource();
      src.buffer = pinkNoiseBuf;
      src.loop = true;
      src.playbackRate.value = 0.94 + idx * 0.06;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(fm.freq * 0.92, now);
      bp.frequency.linearRampToValueAtTime(fm.freq * 1.08, now + durationSec * 0.6);
      bp.Q.value = fm.q;

      const fg = ctx.createGain();
      fg.gain.value = fm.weight;

      src.connect(bp);
      bp.connect(fg);
      fg.connect(env);
      src.start(now, idx * 0.35);
      src.stop(now + durationSec + 0.05);
    });
  }

  function playMultiplierUp(tier) {
    if (uiSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const roots = { 2: 82.41, 3: 110.0, 4: 146.83 };
    const root = roots[tier] || 110.0;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1700, now);
    lp.frequency.exponentialRampToValueAtTime(380, now + 0.18);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.20);

    [root, root * 1.498].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(shaper);
      osc.start(now);
      osc.stop(now + 0.21);
    });

    shaper.connect(lp);
    lp.connect(g);
    g.connect(uiSfxGain);
  }

  function playFailScratch() {
    if (missSfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.34, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    [293.66, 415.3].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.7);
      osc.connect(shaper);
      osc.start(now);
      osc.stop(now + 0.73);
    });
    shaper.connect(g);
    g.connect(missSfxGain);
  }

  function playCalibrationTick(isAccent = false, whenCtxTime = null) {
    ensureContext();
    const t0 = typeof whenCtxTime === 'number' ? Math.max(ctx.currentTime, whenCtxTime) : ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1200 : 820, t0);
    g.gain.setValueAtTime(0.4, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.055);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.06);
  }

  /* ==================== 3 BUILT-IN OFFLINE SYNTH-ROCK TRACKS ==================== */

  const BUILTIN_SONGS = [
    {
      id: 'builtin_neon_shred',
      md5: 'builtin_neon_shred',
      source: 'builtin',
      name: 'Neon Highway Shred',
      artist: 'Web Hero All-Stars',
      album: 'House Setlist',
      charter: 'Legends Studio',
      year: '2026',
      genre: 'Arena Rock',
      bpm: 132,
      bars: 20,
      diffGuitar: 3,
      songLengthMs: 36400,
      lengthFormatted: '0:36'
    },
    {
      id: 'builtin_cyber_riff',
      md5: 'builtin_cyber_riff',
      source: 'builtin',
      name: 'Midnight Amp Overdrive',
      artist: 'Iron Valve',
      album: 'House Setlist',
      charter: 'Legends Studio',
      year: '2026',
      genre: 'Heavy Metal',
      bpm: 148,
      bars: 24,
      diffGuitar: 4,
      songLengthMs: 38900,
      lengthFormatted: '0:39'
    },
    {
      id: 'builtin_browser_flames',
      md5: 'builtin_browser_flames',
      source: 'builtin',
      name: 'Through the Browser & Flames',
      artist: 'DragonScript',
      album: 'House Setlist',
      charter: 'Legends Studio',
      year: '2026',
      genre: 'Power Metal',
      bpm: 180,
      bars: 28,
      diffGuitar: 6,
      songLengthMs: 37300,
      lengthFormatted: '0:37'
    }
  ];

  function getBuiltinSongs() {
    return BUILTIN_SONGS.map((s) => ({
      ...s,
      albumArtUrl: window.SngLoader.makeFallbackArt(s.name, s.artist),
      fallbackArtUrl: window.SngLoader.makeFallbackArt(s.name, s.artist)
    }));
  }

  function buildBuiltinSongPackage(songId) {
    ensureContext();
    const def = BUILTIN_SONGS.find((s) => s.id === songId) || BUILTIN_SONGS[0];
    const bpm = def.bpm;
    const res = 192;
    const beatSec = 60 / bpm;
    const totalBeats = def.bars * 4;
    const totalSec = totalBeats * beatSec + 1.8;
    const sr = ctx.sampleRate;
    const totalSamples = Math.ceil(totalSec * sr);

    const backingBuf = ctx.createBuffer(2, totalSamples, sr);
    const guitarBuf = ctx.createBuffer(2, totalSamples, sr);
    const bL = backingBuf.getChannelData(0);
    const bR = backingBuf.getChannelData(1);
    const gL = guitarBuf.getChannelData(0);
    const gR = guitarBuf.getChannelData(1);

    const leadPitches = [164.81, 196.00, 220.00, 246.94, 293.66, 329.63, 392.00, 440.00, 493.88, 587.33, 659.25];
    const bassRoots = [82.41, 65.41, 73.42, 61.74];

    for (let beat = 0; beat < totalBeats; beat++) {
      const t0 = beat * beatSec;
      const bar = Math.floor(beat / 4);
      const inBar = beat % 4;
      const startSample = Math.floor(t0 * sr);

      if (inBar === 0 || inBar === 2 || (def.bpm >= 175 && inBar === 3)) {
        const len = Math.floor(0.18 * sr);
        for (let i = 0; i < len && startSample + i < totalSamples; i++) {
          const dt = i / sr;
          const f = 135 * Math.exp(-dt * 24) + 42;
          const env = Math.exp(-dt * 14);
          const v = Math.sin(2 * Math.PI * f * dt) * env * 0.45;
          bL[startSample + i] += v;
          bR[startSample + i] += v;
        }
      }

      if (inBar === 1 || inBar === 3) {
        const len = Math.floor(0.16 * sr);
        for (let i = 0; i < len && startSample + i < totalSamples; i++) {
          const dt = i / sr;
          const noise = (Math.random() * 2 - 1) * Math.exp(-dt * 20) * 0.28;
          const body = Math.sin(2 * Math.PI * 185 * dt) * Math.exp(-dt * 24) * 0.2;
          bL[startSample + i] += noise + body;
          bR[startSample + i] += noise + body;
        }
      }

      for (let sub = 0; sub < 2; sub++) {
        const st = Math.floor((t0 + sub * beatSec * 0.5) * sr);
        const hLen = Math.floor(0.05 * sr);
        for (let i = 0; i < hLen && st + i < totalSamples; i++) {
          const dt = i / sr;
          const hh = (Math.random() * 2 - 1) * Math.exp(-dt * 65) * 0.09;
          bL[st + i] += hh;
          bR[st + i] += hh;
        }

        const root = bassRoots[bar % bassRoots.length];
        const bLen = Math.floor(beatSec * 0.46 * sr);
        for (let i = 0; i < bLen && st + i < totalSamples; i++) {
          const dt = i / sr;
          const env = Math.min(1, dt * 120) * Math.exp(-dt * 4.5);
          const saw = ((dt * root) % 1) * 2 - 1;
          const v = Math.tanh(saw * 1.8) * env * 0.20;
          bL[st + i] += v;
          bR[st + i] += v;
        }
      }
    }

    const expertLines = [];
    const hardLines = [];
    const mediumLines = [];
    const easyLines = [];

    const stepsPerBeat = def.bpm >= 175 ? 4 : (def.bpm >= 145 ? 4 : 2);
    const stepTicks = res / stepsPerBeat;
    const totalSteps = totalBeats * stepsPerBeat;

    for (let s = 0; s < totalSteps; s++) {
      const tick = s * stepTicks;
      const bar = Math.floor(s / (4 * stepsPerBeat));
      const stepInBar = s % (4 * stepsPerBeat);

      if (bar === def.bars - 1) {
        if (stepInBar === 0) {
          expertLines.push(`  ${tick} = N 0 ${res * 3}`, `  ${tick} = N 2 ${res * 3}`, `  ${tick} = N 4 ${res * 3}`);
          hardLines.push(`  ${tick} = N 0 ${res * 3}`, `  ${tick} = N 2 ${res * 3}`);
          mediumLines.push(`  ${tick} = N 0 ${res * 3}`);
          easyLines.push(`  ${tick} = N 0 ${res * 3}`);
          addSynthGuitarNote(gL, gR, sr, (tick / res) * beatSec, beatSec * 3.5, 329.63, true);
        }
        continue;
      }

      const isSolo = bar >= Math.floor(def.bars * 0.55) && bar < def.bars - 3;
      const isChorus = !isSolo && (bar % 8 >= 4);

      if (!isSolo && def.bpm < 170 && (s % 2 === 1) && bar % 2 === 0) {
        continue;
      }

      const patternIdx = (bar * 3 + stepInBar) % 5;
      const lane = isSolo
        ? [0, 1, 2, 3, 4, 3, 2, 1][stepInBar % 8]
        : [0, 1, 2, 3, 4][patternIdx];

      const isSustained = !isSolo && stepInBar === 0 && bar % 2 === 1;
      const durTicks = isSustained ? res : 0;

      if (isChorus && stepInBar % stepsPerBeat === 0) {
        const secondLane = Math.min(4, lane + 2);
        expertLines.push(`  ${tick} = N ${lane} ${durTicks}`, `  ${tick} = N ${secondLane} ${durTicks}`);
        hardLines.push(`  ${tick} = N ${lane} ${durTicks}`);
      } else if (isSolo && def.bpm >= 170) {
        expertLines.push(`  ${tick} = N ${lane} 0`, `  ${tick} = N 6 0`);
        if (s % 2 === 0) hardLines.push(`  ${tick} = N ${lane} 0`);
      } else if (!isSolo && def.bpm === 148 && stepInBar === 0 && bar % 4 === 2) {
        expertLines.push(`  ${tick} = N 7 0`);
        hardLines.push(`  ${tick} = N 0 0`);
      } else {
        expertLines.push(`  ${tick} = N ${lane} ${durTicks}`);
        if (s % (stepsPerBeat >= 4 ? 2 : 1) === 0) {
          hardLines.push(`  ${tick} = N ${Math.min(3, lane)} ${durTicks}`);
        }
      }

      if (stepInBar % stepsPerBeat === 0) {
        mediumLines.push(`  ${tick} = N ${Math.min(3, lane)} ${durTicks}`);
      }
      if (stepInBar % (stepsPerBeat * 2) === 0) {
        easyLines.push(`  ${tick} = N ${Math.min(2, lane)} ${durTicks}`);
      }

      const pitch = leadPitches[(lane * 2 + (bar % 3)) % leadPitches.length];
      const noteSec = (tick / res) * beatSec;
      const noteLenSec = durTicks > 0 ? (durTicks / res) * beatSec : (beatSec / stepsPerBeat) * 0.92;
      addSynthGuitarNote(gL, gR, sr, noteSec, noteLenSec, pitch, isChorus && stepInBar % stepsPerBeat === 0);
    }

    const sp0Tick = 1 * 4 * res;
    const sp1Tick = 5 * 4 * res;
    const sp2Tick = 10 * 4 * res;
    const soloStartTick = Math.floor(def.bars * 0.55) * 4 * res;
    const soloEndTick = (def.bars - 3) * 4 * res;
    const spMarkers = [
      `  ${sp0Tick} = S 2 ${res * 6}`,
      `  ${sp1Tick} = S 2 ${res * 8}`,
      `  ${sp2Tick} = S 2 ${res * 8}`,
      `  ${soloStartTick} = E solo`,
      `  ${soloEndTick} = E soloend`
    ];

    const chartText = `[Song]
{
  Name = "${def.name}"
  Artist = "${def.artist}"
  Charter = "${def.charter}"
  Album = "${def.album}"
  Year = ", ${def.year}"
  Offset = 0
  Resolution = ${res}
}
[SyncTrack]
{
  0 = TS 4
  0 = B ${bpm * 1000}
}
[Events]
{
  0 = E "section Riff Intro"
  0 = E "phrase_start"
  0 = E "lyric Step"
  192 = E "lyric on"
  384 = E "lyric stage"
  576 = E "lyric turn"
  768 = E "lyric up"
  960 = E "lyric the"
  1152 = E "lyric gain"
  1440 = E "phrase_end"
  ${4 * 4 * res} = E "section Driving Verse"
  ${4 * 4 * res} = E "phrase_start"
  ${4 * 4 * res} = E "lyric Burn-"
  ${4 * 4 * res + 192} = E "lyric ing"
  ${4 * 4 * res + 384} = E "lyric down"
  ${4 * 4 * res + 576} = E "lyric the"
  ${4 * 4 * res + 768} = E "lyric mid-"
  ${4 * 4 * res + 960} = E "lyric night"
  ${4 * 4 * res + 1152} = E "lyric lane"
  ${4 * 4 * res + 1440} = E "phrase_end"
  ${8 * 4 * res} = E "section Power Chorus"
  ${8 * 4 * res} = E "phrase_start"
  ${8 * 4 * res} = E "lyric Scream"
  ${8 * 4 * res + 288} = E "lyric it"
  ${8 * 4 * res + 576} = E "lyric loud"
  ${8 * 4 * res + 864} = E "lyric into"
  ${8 * 4 * res + 1152} = E "lyric the"
  ${8 * 4 * res + 1344} = E "lyric night"
  ${8 * 4 * res + 1728} = E "phrase_end"
  ${soloStartTick} = E "section Shred Guitar Solo"
  ${soloEndTick} = E "section Finale Outro"
}
[ExpertSingle]
{
${expertLines.join('\n')}
${spMarkers.join('\n')}
}
[HardSingle]
{
${hardLines.join('\n')}
${spMarkers.join('\n')}
}
[MediumSingle]
{
${mediumLines.join('\n')}
${spMarkers.join('\n')}
}
[EasySingle]
{
${easyLines.join('\n')}
  ${sp0Tick} = S 2 ${res * 6}
  ${sp1Tick} = S 2 ${res * 8}
}
`;

    const parsedChart = window.ChartParser.parseDotChartText(chartText, {});
    const meta = getBuiltinSongs().find((s) => s.id === def.id);

    return {
      songMeta: meta,
      iniMeta: {},
      parsedChart,
      audioFiles: [],
      preDecodedStems: [
        { stem: 'song', buffer: backingBuf },
        { stem: 'guitar', buffer: guitarBuf }
      ],
      backgroundUrl: meta.albumArtUrl
    };
  }

  function addSynthGuitarNote(gL, gR, sr, startSec, lenSec, freq, isPowerChord) {
    const start = Math.floor(startSec * sr);
    const count = Math.floor(lenSec * sr);
    for (let i = 0; i < count && start + i < gL.length; i++) {
      const dt = i / sr;
      const attack = Math.min(1, dt * 180);
      const release = i > count - 1200 ? (count - i) / 1200 : 1;
      const decay = Math.exp(-dt * 2.1);
      const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 6.0 * dt);

      let sig = Math.sin(2 * Math.PI * freq * vibrato * dt) +
        0.55 * Math.sin(2 * Math.PI * freq * 2 * vibrato * dt) +
        0.25 * Math.sin(2 * Math.PI * freq * 3 * dt);

      if (isPowerChord) {
        sig += 0.75 * Math.sin(2 * Math.PI * freq * 1.498 * dt);
      }

      const driven = Math.tanh(sig * 2.3) * 0.24 * attack * decay * release;
      gL[start + i] += driven * 0.96;
      gR[start + i] += driven * 1.04;
    }
  }

  function setMasterVolume(val01) {
    masterVolume = Math.max(0, Math.min(1, val01));
    if (masterGain && ctx) masterGain.gain.setValueAtTime(masterVolume, ctx.currentTime);
  }

  function setMissSfxVolume(val01) {
    missSfxVolume = Math.max(0, Math.min(1, val01));
    if (missSfxGain && ctx) missSfxGain.gain.setValueAtTime(missSfxVolume, ctx.currentTime);
  }

  function setSpSfxVolume(val01) {
    spSfxVolume = Math.max(0, Math.min(1, val01));
    if (spSfxGain && ctx) spSfxGain.gain.setValueAtTime(spSfxVolume, ctx.currentTime);
  }

  function setUiSfxVolume(val01) {
    uiSfxVolume = Math.max(0, Math.min(1, val01));
    if (uiSfxGain && ctx) uiSfxGain.gain.setValueAtTime(uiSfxVolume, ctx.currentTime);
  }

  function setVocalGuideVolume(val01) {
    vocalGuideVolume = Math.max(0, Math.min(1.6, val01));
    if (!ctx) return;
    if (vocalGuideGain && activeInstrument === 'vocals' && hasDedicatedPlayerStem) {
      vocalGuideGain.gain.setTargetAtTime(vocalGuideVolume, ctx.currentTime, 0.02);
      if (backingVocalEq) backingVocalEq.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    } else if (backingVocalEq && activeInstrument === 'vocals') {
      let eqDb = 0;
      if (vocalGuideVolume <= 0.08) eqDb = -4.5;
      else if (vocalGuideVolume > 1.05) eqDb = Math.min(5.0, (vocalGuideVolume - 1.0) * 8.5);
      backingVocalEq.gain.setTargetAtTime(eqDb, ctx.currentTime, 0.03);
    }
  }

  function getStageAudioEnergy() {
    if (!ctx || !stageAnalyser || !stageFreqBuf || !isPlaying || isPaused) {
      return { kick: 0, bass: 0, mid: 0, high: 0, rms: 0 };
    }
    stageAnalyser.getByteFrequencyData(stageFreqBuf);
    const avg = (a, b) => {
      let s = 0;
      const hi = Math.min(stageFreqBuf.length, b);
      const lo = Math.max(0, a);
      const cnt = Math.max(1, hi - lo);
      for (let i = lo; i < hi; i++) s += stageFreqBuf[i];
      return s / (cnt * 255);
    };
    const kick = avg(1, 3);
    const bass = avg(3, 7);
    const mid = avg(8, 26);
    const high = avg(27, 70);
    const rms = kick * 0.32 + bass * 0.24 + mid * 0.28 + high * 0.16;
    return { kick, bass, mid, high, rms };
  }

  function setMuteOnMiss(enabled) {
    muteTrackOnMiss = Boolean(enabled);
  }

  window.AudioEngine = {
    PRE_ROLL_SEC,
    ensureContext,
    prepareSongAudio,
    startPlayback,
    pausePlayback,
    resumePlayback,
    stopPlayback,
    getSongTime,
    getHardwareLatencyMs,
    getStageAudioEnergy,
    getDuration: () => songDurationSec,
    hasAllAudioEnded,
    unmuteForOutro,
    isPlaying: () => isPlaying,
    isPaused: () => isPaused,
    hasIsolatedStems,
    setPlayerTrackMuted,
    setWhammyModulation,
    getContext: () => ctx,
    setMasterVolume,
    setMissSfxVolume,
    setSpSfxVolume,
    setUiSfxVolume,
    setVocalGuideVolume,
    setSfxVolume: setMissSfxVolume,
    setMuteOnMiss,
    playMissClack,
    playUiHover,
    playUiSelect,
    playUiBack,
    playUiLaunch,
    playUiSwitch: playUiSelect,
    playStarNoteSpark,
    playStarPowerPhraseAward,
    playStarPowerReady: () => playStarPowerPhraseAward(true),
    playWhammyElectricSizzle,
    playStarPowerDeploy,
    playMultiplierUp,
    triggerCrowdCheer,
    playFailScratch,
    playCalibrationTick,
    getBuiltinSongs,
    buildBuiltinSongPackage
  };
})();
