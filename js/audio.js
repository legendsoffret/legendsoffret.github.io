/* ==========================================================================
   LEGENDS OF FRET — Authentic Guitar Hero WebAudio Engine & Stage FX
   - Hardware outputLatency sync & silent dummy-stem detection
   - High-voltage Tesla lightning crack & arc sizzle on Star Power phrase award
   - Massive thunderbolt boom + stadium crowd roar on Star Power deployment
   - Tube-amp palm-mute chugs on 2x/3x/4x multiplier ups & guitar bad-note clank
   ========================================================================== */

(function () {
  'use strict';

  let ctx = null;
  let masterGain = null;
  let sfxGain = null;
  let playerStemGain = null;
  let backingStemGain = null;
  let whiteNoiseBuf = null;
  let pinkNoiseBuf = null;
  let hardClipCurve = null;

  let masterVolume = 0.85;
  let sfxVolume = 0.78;
  let muteTrackOnMiss = true;

  let decodedStems = [];
  let activeSources = [];
  let activeInstrument = 'guitar';
  let hasDedicatedPlayerStem = false;

  let playbackRate = 1.0;
  let isPlaying = false;
  let isPaused = false;
  let songStartCtxTime = 0;
  let pausedAtSongTime = -2.0;
  let songDurationSec = 0;
  let lastWhammySparkSfxTime = 0;

  const PRE_ROLL_SEC = 2.0;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      ctx = new AudioCtx({ latencyHint: 'interactive' });

      masterGain = ctx.createGain();
      masterGain.gain.value = masterVolume;
      masterGain.connect(ctx.destination);

      playerStemGain = ctx.createGain();
      playerStemGain.gain.value = 1.0;
      playerStemGain.connect(masterGain);

      backingStemGain = ctx.createGain();
      backingStemGain.gain.value = 1.0;
      backingStemGain.connect(masterGain);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = sfxVolume;
      sfxGain.connect(ctx.destination);

      // Build 2.0s white noise & pink noise buffers for realistic thunder, lightning arcs & stadium crowd roar!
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
        hardClipCurve[i] = Math.tanh(x * 4.8);
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    return ctx;
  }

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

  async function prepareSongAudio(audioFiles, preDecodedStems = null, fallbackDurationSec = 120) {
    ensureContext();
    stopPlayback();
    decodedStems = [];
    songDurationSec = fallbackDurationSec;

    if (Array.isArray(preDecodedStems) && preDecodedStems.length > 0) {
      decodedStems = preDecodedStems.map((s) => ({
        ...s,
        isAudible: checkBufferAudible(s.buffer)
      }));
      for (const s of decodedStems) {
        if (s.buffer.duration > songDurationSec) songDurationSec = s.buffer.duration;
      }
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

    const matchesPlayer = (stem) =>
      stem === instrument || (instrument === 'guitarcoop' && stem === 'guitar');

    const hasPlayerTrack = decodedStems.some((s) => s.isAudible && matchesPlayer(s.stem));
    const hasAudibleBacking = decodedStems.some((s) => s.isAudible && !matchesPlayer(s.stem) && s.stem !== 'crowd');
    hasDedicatedPlayerStem = hasPlayerTrack && hasAudibleBacking;

    playerStemGain.gain.setValueAtTime(1.0, ctx.currentTime);
    backingStemGain.gain.setValueAtTime(1.0, ctx.currentTime);

    const now = ctx.currentTime;
    songStartCtxTime = now - (fromSongTime / playbackRate);

    for (const item of decodedStems) {
      const src = ctx.createBufferSource();
      src.buffer = item.buffer;
      src.playbackRate.value = playbackRate;

      const isPlayerStem = hasDedicatedPlayerStem && matchesPlayer(item.stem);
      src.connect(isPlayerStem ? playerStemGain : backingStemGain);

      if (fromSongTime < 0) {
        const delayRealSec = (-fromSongTime) / playbackRate;
        src.start(now + delayRealSec, 0);
      } else if (fromSongTime < item.buffer.duration) {
        src.start(now, fromSongTime);
      }

      activeSources.push({ src, isPlayerStem });
    }

    isPlaying = true;
    isPaused = false;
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
      try { item.src.stop(); } catch (_) {}
      try { item.src.disconnect(); } catch (_) {}
    }
    activeSources = [];
  }

  function stopPlayback() {
    stopSourcesOnly();
    isPlaying = false;
    isPaused = false;
    pausedAtSongTime = -PRE_ROLL_SEC;
  }

  function getSongTime() {
    if (isPaused) return pausedAtSongTime;
    if (!isPlaying || !ctx) return -PRE_ROLL_SEC;
    const hwLatency = (ctx.baseLatency || 0) + (ctx.outputLatency !== undefined ? ctx.outputLatency : 0.024);
    return (ctx.currentTime - hwLatency - songStartCtxTime) * playbackRate;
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
     AUTHENTIC GUITAR HERO II / III STAGE & ELECTRICITY SOUND EFFECTS
     Zero synth "beep-boop" — real electric arcs, thunder, crowd & guitar amps!
     ========================================================================== */

  /**
   * 1. Bad-Note / Overstrum Clank:
   * Dissonant muted electric guitar string buzz + sharp pick-scrape transient
   */
  function playMissClack() {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const basePitches = [98, 116.5, 134, 152];
    const f0 = basePitches[Math.floor(Math.random() * basePitches.length)];

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, now);
    filter.frequency.exponentialRampToValueAtTime(250, now + 0.155);
    filter.Q.value = 3.2;

    const clankGain = ctx.createGain();
    clankGain.gain.setValueAtTime(0.48, now);
    clankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'square';

    osc1.frequency.setValueAtTime(f0, now);
    osc1.frequency.exponentialRampToValueAtTime(f0 * 0.72, now + 0.16);
    osc2.frequency.setValueAtTime(f0 * 1.07, now);
    osc2.frequency.exponentialRampToValueAtTime(f0 * 0.68, now + 0.16);

    osc1.connect(shaper);
    osc2.connect(shaper);
    shaper.connect(filter);
    filter.connect(clankGain);
    clankGain.connect(sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.175);
    osc2.stop(now + 0.175);

    if (whiteNoiseBuf) {
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = whiteNoiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850, now);
      bp.Q.value = 1.8;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.55, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      nSrc.connect(bp);
      bp.connect(nGain);
      nGain.connect(sfxGain);
      nSrc.start(now, 0, 0.07);
    }
  }

  /**
   * 2. Individual Star Gem Electric Snap (subtle crisp electric spark when hitting each star note in a phrase)
   */
  function playStarNoteSpark() {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    if (!whiteNoiseBuf) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = whiteNoiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4200 + Math.random() * 1400, now);
    bp.Q.value = 4.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    src.connect(bp);
    bp.connect(g);
    g.connect(sfxGain);
    src.start(now, Math.random() * 0.5, 0.06);
  }

  /**
   * 3. Star Power Phrase Completed! ("when you hit all the star frets & lightning shoots into the meter")
   * Authentic GH2/GH3 High-Voltage Tesla Lightning Whip-Crack + Arc Sizzle + Sub Impact!
   */
  function playStarPowerPhraseAward(madeMeterReady = false) {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    // Layer A: Sharp Lightning Whip-Crack & Stuttering High-Voltage Arcs (KZZZ-CRACK-ZZZT!)
    if (whiteNoiseBuf) {
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = whiteNoiseBuf;

      const shaper = ctx.createWaveShaper();
      shaper.curve = hardClipCurve;

      const sweepBp = ctx.createBiquadFilter();
      sweepBp.type = 'bandpass';
      sweepBp.frequency.setValueAtTime(5200, now);
      sweepBp.frequency.exponentialRampToValueAtTime(780, now + 0.28);
      sweepBp.Q.value = 2.1;

      // Rapid stuttering electric arc envelope!
      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.75, now);
      arcGain.gain.setValueAtTime(0.18, now + 0.025);
      arcGain.gain.setValueAtTime(0.68, now + 0.045);
      arcGain.gain.setValueAtTime(0.22, now + 0.075);
      arcGain.gain.setValueAtTime(0.54, now + 0.095);
      arcGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      crackSrc.connect(sweepBp);
      sweepBp.connect(shaper);
      shaper.connect(arcGain);
      arcGain.connect(sfxGain);
      crackSrc.start(now, 0.1, 0.45);
    }

    // Layer B: Low Thunder Thump as the lightning slams into the Star Power Bulb!
    if (pinkNoiseBuf) {
      const thumpSrc = ctx.createBufferSource();
      thumpSrc.buffer = pinkNoiseBuf;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(360, now + 0.04);
      lp.frequency.exponentialRampToValueAtTime(55, now + 0.48);

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.01, now);
      tGain.gain.linearRampToValueAtTime(0.65, now + 0.045);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

      thumpSrc.connect(lp);
      lp.connect(tGain);
      tGain.connect(sfxGain);
      thumpSrc.start(now, 0, 0.55);
    }

    // Layer C: Overdriven Guitar Pinch-Harmonic Feedback Swell (NOT a beep chime!)
    const shaper2 = ctx.createWaveShaper();
    shaper2.curve = hardClipCurve;
    const fbFilter = ctx.createBiquadFilter();
    fbFilter.type = 'bandpass';
    fbFilter.frequency.setValueAtTime(1320, now);
    fbFilter.frequency.exponentialRampToValueAtTime(2640, now + 0.32);
    fbFilter.Q.value = 5.5;

    const fbGain = ctx.createGain();
    fbGain.gain.setValueAtTime(0.01, now);
    fbGain.gain.linearRampToValueAtTime(madeMeterReady ? 0.28 : 0.18, now + 0.06);
    fbGain.gain.exponentialRampToValueAtTime(0.001, now + (madeMeterReady ? 0.62 : 0.38));

    [329.63, 659.25].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * (idx === 1 ? 1.004 : 0.98), now);
      osc.frequency.exponentialRampToValueAtTime(f * (madeMeterReady ? 1.5 : 1.02), now + 0.35);
      osc.connect(shaper2);
      osc.start(now);
      osc.stop(now + 0.65);
    });
    shaper2.connect(fbFilter);
    fbFilter.connect(fbGain);
    fbGain.connect(sfxGain);

    // If this phrase pushed the meter past 50% ("STAR POWER READY!"), add brief crowd cheer surge!
    if (madeMeterReady) {
      triggerCrowdCheer(0.32, 0.75);
    }
  }

  /**
   * 4. Whammying a Star Power Sustain: Subtle crackling high-voltage sizzle tick
   */
  function playWhammyElectricSizzle() {
    if (sfxVolume <= 0.01 || !whiteNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;
    if (now - lastWhammySparkSfxTime < 0.085) return;
    lastWhammySparkSfxTime = now;

    const src = ctx.createBufferSource();
    src.buffer = whiteNoiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3400 + Math.random() * 2400, now);
    hp.Q.value = 5.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    src.connect(hp);
    hp.connect(g);
    g.connect(sfxGain);
    src.start(now, Math.random() * 1.2, 0.05);
  }

  /**
   * 5. DEPLOYING STAR POWER! ("KRAKOOOOM!" Sky Thunderbolt + Rolling Sub-Thunder + Stadium Crowd Eruption!)
   */
  function playStarPowerDeploy() {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    // Layer A: Blinding Initial Thunderbolt Crack + Jagged Secondary Arcs
    if (whiteNoiseBuf) {
      const boltSrc = ctx.createBufferSource();
      boltSrc.buffer = whiteNoiseBuf;

      const shaper = ctx.createWaveShaper();
      shaper.curve = hardClipCurve;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(3800, now);
      hp.frequency.exponentialRampToValueAtTime(520, now + 0.55);
      hp.Q.value = 1.4;

      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.92, now);
      bGain.gain.setValueAtTime(0.28, now + 0.035);
      bGain.gain.setValueAtTime(0.84, now + 0.06);
      bGain.gain.setValueAtTime(0.35, now + 0.11);
      bGain.gain.setValueAtTime(0.66, now + 0.145);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

      boltSrc.connect(hp);
      hp.connect(shaper);
      shaper.connect(bGain);
      bGain.connect(sfxGain);
      boltSrc.start(now, 0, 0.75);
    }

    // Layer B: Deep Rolling Sub-Bass Thunder Boom (shakes speakers like GH3!)
    if (pinkNoiseBuf) {
      const thunderSrc = ctx.createBufferSource();
      thunderSrc.buffer = pinkNoiseBuf;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(280, now);
      lp.frequency.exponentialRampToValueAtTime(48, now + 1.15);

      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(105, now);
      subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.65);

      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.82, now);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

      thunderSrc.connect(lp);
      lp.connect(tGain);
      subOsc.connect(tGain);
      tGain.connect(sfxGain);

      thunderSrc.start(now, 0, 1.25);
      subOsc.start(now);
      subOsc.stop(now + 0.7);
    }

    // Layer C: Stadium Crowd Roar Eruption!
    triggerCrowdCheer(0.46, 1.45);
  }

  /**
   * Realistic Multi-Formant Stadium Crowd Roar / Cheer Swell
   */
  function triggerCrowdCheer(peakGain = 0.4, durationSec = 1.2) {
    if (sfxVolume <= 0.01 || !pinkNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;

    // Three vocal formant bands (550Hz, 1150Hz, 2350Hz) simulate thousands of cheering voices
    const formants = [
      { freq: 540, q: 2.2, weight: 0.5 },
      { freq: 1180, q: 2.6, weight: 0.65 },
      { freq: 2350, q: 3.0, weight: 0.35 }
    ];

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.005, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.14);
    env.gain.setValueAtTime(peakGain * 0.92, now + durationSec * 0.45);
    env.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    env.connect(sfxGain);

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

  /**
   * 6. Multiplier Up (`2x`, `3x`, `4x`) Tube-Amp Power-Chord Thump!
   */
  function playMultiplierUp(tier) {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    // Power-chord roots rising with tier: E2 (2x) -> A2 (3x) -> D3 (4x)
    const roots = { 2: 82.41, 3: 110.0, 4: 146.83 };
    const root = roots[tier] || 110.0;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1900, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + 0.22);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    // Root + Perfect Fifth power chord
    [root, root * 1.498].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(shaper);
      osc.start(now);
      osc.stop(now + 0.25);
    });

    shaper.connect(lp);
    lp.connect(g);
    g.connect(sfxGain);

    if (tier === 4) {
      triggerCrowdCheer(0.22, 0.7);
    }
  }

  /**
   * 7. Mechanical Amp Footswitch / Pick Click for Menu Buttons
   */
  function playUiSwitch() {
    if (sfxVolume <= 0.01 || !whiteNoiseBuf) return;
    ensureContext();
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = whiteNoiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.value = 3.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

    src.connect(bp);
    bp.connect(g);
    g.connect(sfxGain);
    src.start(now, 0, 0.03);
  }

  function playFailScratch() {
    if (sfxVolume <= 0.01) return;
    ensureContext();
    const now = ctx.currentTime;

    const shaper = ctx.createWaveShaper();
    shaper.curve = hardClipCurve;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.38, now);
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
    g.connect(sfxGain);
  }

  function playCalibrationTick(isAccent = false) {
    ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1200 : 820, now);
    g.gain.setValueAtTime(0.4, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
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
    const totalSec = totalBeats * beatSec + 1.5;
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
          addSynthGuitarNote(gL, gR, sr, (tick / res) * beatSec, beatSec * 3.0, 329.63, true);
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

    // Put first Star Power phrase right on Bar 1 so players experience 3D Star Gems & Lightning immediately!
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
  ${4 * 4 * res} = E "section Driving Verse"
  ${8 * 4 * res} = E "section Power Chorus"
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
      const release = i > count - 450 ? (count - i) / 450 : 1;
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

  function setSfxVolume(val01) {
    sfxVolume = Math.max(0, Math.min(1, val01));
    if (sfxGain && ctx) sfxGain.gain.setValueAtTime(sfxVolume, ctx.currentTime);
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
    getDuration: () => songDurationSec,
    isPlaying: () => isPlaying,
    isPaused: () => isPaused,
    hasIsolatedStems,
    setPlayerTrackMuted,
    setWhammyModulation,
    setMasterVolume,
    setSfxVolume,
    setMuteOnMiss,
    playMissClack,
    playStarNoteSpark,
    playStarPowerPhraseAward,
    playStarPowerReady: () => playStarPowerPhraseAward(true),
    playWhammyElectricSizzle,
    playStarPowerDeploy,
    playMultiplierUp,
    playUiSwitch,
    triggerCrowdCheer,
    playFailScratch,
    playCalibrationTick,
    getBuiltinSongs,
    buildBuiltinSongPackage
  };
})();
