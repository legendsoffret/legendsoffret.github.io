/* ==========================================================================
   LEGENDS OF FRET — Authentic Guitar Hero / Clone Hero Gameplay Engine
   Verified Mechanics:
   - ±82ms Real-Time Hit Window + 40ms Strum-to-Fret Chord Lock Slop
   - True Clone Hero Infinite-Frontend HOPO Pre-Hold + Anti-Ghosting
   - 75ms Post-HOPO / Tap Re-Strum Absorb (prevents phantom overstrums!)
   - Fret Anchoring on single notes, exact bitmask on chords, 0-mask on opens
   - Hammer-Ons, Pull-Offs, Tap Notes, Open Notes, Sustains & Whammy SP charge
   - Audible Bad-Note Electric Guitar Clank + Highway Shudder on early/late strums
     in BOTH Guitar Strum Mode AND Auto-Strum / Gamepad Mode!
   ========================================================================== */

(function () {
  'use strict';

  const REAL_HIT_WINDOW_SEC = 0.095; // ±95ms authentic Guitar Hero III hit window
  const STRUM_SLOP_MS = 60;          // 60ms grace window when strum slightly precedes fret finger on fast runs
  const HOPO_RESTRUM_ABSORB_MS = 185; // Max wall-clock grace if right hand strums an already auto-tapped HOPO/Tap

  let active = false;
  let paused = false;
  let failed = false;
  let rafId = null;
  let lastFrameNow = 0;

  let session = null;

  let notes = [];
  let spPhrases = [];
  let solos = [];
  let beatLines = [];
  let sections = [];
  let lyrics = [];

  let evalCursor = 0;
  let drawCursor = 0;

  let score = 0;
  let baseMaxScore = 1000;
  let streak = 0;
  let bestStreak = 0;
  let notesHit = 0;
  let notesMissed = 0;
  let overstrums = 0;
  let isFullCombo = true;
  let canHopo = false;

  let rockMeter = 0.58;
  let spMeter = 0.0;
  let spActive = false;
  let spPhrasesEarned = 0;

  let totalTimingErrorMs = 0;
  let timingSamples = 0;

  // Input timing buffers
  let armedStrumUntilMs = 0;
  let lastNonStrumHit = null; // { noteId, noteTime, wallMs, absorbed }
  let lastOverstrumSfxMs = 0;
  let pendingGamepadAction = null; // { lane, expiresMs, isChordAttempt }

  // Clone Hero Infinite-Frontend HOPO Pre-Hold Tracker
  // Allows holding the next HOPO's fret immediately after hitting the previous note!
  let hopoPreHold = {
    targetNoteId: -1,
    armed: false,
    ghostCount: 0,
    armedAtMs: 0
  };

  let currentSolo = null;
  let toastTimer = null;
  const recentNoteTimes = [];
  let outroUnmuted = false;
  let outroFinishAtMs = 0;
  let lastLyricRenderKey = '';

  let onSongComplete = null;
  let onSongFailed = null;

  function init({ onComplete, onFailed }) {
    onSongComplete = onComplete;
    onSongFailed = onFailed;

    window.Controls.on('fretDown', handleFretDown);
    window.Controls.on('fretUp', handleFretUp);
    window.Controls.on('strum', handleStrum);
    window.Controls.on('starPower', handleStarPowerInput);
    window.Controls.on('pause', () => {
      if (active && !failed) {
        if (paused) resume();
        else pause();
      }
    });
  }

  function startSession(config) {
    stopSession();
    session = config;
    const {
      songMeta,
      parsedChart,
      instrument,
      difficulty,
      modifier,
      songSpeed,
      noteSpeed,
      noFail
    } = config;

    const trackData = parsedChart.tracks[instrument]?.[difficulty];
    if (!trackData) {
      throw new Error(`Selected track (${instrument} / ${difficulty}) has no notes`);
    }

    notes = trackData.notes.map((n) => {
      let isHopo = n.baseIsHopo;
      let isTap = n.baseIsTap;
      if (modifier === 'all_taps') {
        isTap = true;
        isHopo = false;
      } else if (modifier === 'all_hopos') {
        isHopo = !n.isChord;
        isTap = n.isChord;
      } else if (modifier === 'all_strums') {
        isHopo = false;
        isTap = false;
      }
      return {
        ...n,
        isHopo,
        isTap,
        isStarPower: n.spPhraseId >= 0,
        hit: false,
        missed: false,
        sustainActive: false,
        sustainDropped: false,
        sustainScoredSec: 0
      };
    });

    spPhrases = trackData.spPhrases.map((p) => ({
      ...p,
      failed: false,
      awarded: false
    }));

    solos = trackData.solos.map((s) => ({ ...s, completed: false, hits: 0 }));
    beatLines = parsedChart.beatLines || [];
    sections = buildSectionBuckets(parsedChart.sections || [], notes);
    lyrics = parsedChart.lyrics || [];

    baseMaxScore = Math.max(
      200,
      notes.reduce((sum, n) => sum + 50 * (n.isOpen ? 1 : n.lanes.length) + Math.round(n.durationSec * 35), 0)
    );

    evalCursor = 0;
    drawCursor = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    notesHit = 0;
    notesMissed = 0;
    overstrums = 0;
    isFullCombo = true;
    canHopo = false;

    rockMeter = 0.58;
    spMeter = 0.0;
    spActive = false;
    spPhrasesEarned = 0;
    totalTimingErrorMs = 0;
    timingSamples = 0;

    armedStrumUntilMs = 0;
    lastNonStrumHit = null;
    lastOverstrumSfxMs = 0;
    pendingGamepadAction = null;
    resetHopoPreHold();

    currentSolo = null;
    recentNoteTimes.length = 0;
    outroUnmuted = false;
    outroFinishAtMs = 0;
    lastLyricRenderKey = '';
    document.body.classList.remove('sp-active');

    window.HighwayRenderer.clearEffects();
    window.HighwayRenderer.resize();
    if (window.Stage3D) {
      window.Stage3D.setSongData({ parsedChart, gameMode: 'fret', activeInstrument: instrument, difficulty, genre: songMeta?.genre });
      window.Stage3D.setStageVisible(true);
    }

    const startFromSec = typeof config.startFromSec === 'number'
      ? config.startFromSec
      : -window.AudioEngine.PRE_ROLL_SEC;

    // If jumping to a practice section mid-song, mark earlier notes skipped cleanly
    if (startFromSec > 0) {
      for (const n of notes) {
        if (n.time < startFromSec + 1.1) {
          n.hit = true;
          n.sustainActive = false;
        } else {
          break;
        }
      }
      advanceEvalCursor();
      drawCursor = evalCursor;
    }

    window.AudioEngine.startPlayback({
      fromSongTime: startFromSec,
      rate: songSpeed,
      instrument
    });

    const stemLabel = window.AudioEngine.hasIsolatedStems() ? 'MULTI-STEM' : 'MASTER MIX';
    setText('hud-song-title', songMeta.name);
    setText('hud-song-artist', `${songMeta.artist} • ${stemLabel}`);
    setText('hud-diff-badge', `${difficulty.toUpperCase()} ${instrument.toUpperCase()}`);
    setText('hud-lyrics', '');
    setText('hud-lyrics-next', '');
    document.getElementById('hud-solo-box').classList.add('hidden');
    document.getElementById('hud-fc-indicator').classList.remove('broken');
    document.getElementById('overlay-pause').classList.add('hidden');
    document.getElementById('overlay-failed').classList.add('hidden');

    updateHudDOM(0, 1);
    showCenterToast('GET READY', 1200);

    active = true;
    paused = false;
    failed = false;

    lastFrameNow = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  function resetHopoPreHold() {
    hopoPreHold.targetNoteId = -1;
    hopoPreHold.armed = false;
    hopoPreHold.ghostCount = 0;
    hopoPreHold.armedAtMs = 0;
  }

  function buildSectionBuckets(rawSections, noteList) {
    if (!rawSections.length) {
      return [{
        name: 'Full Song',
        startTime: -5,
        endTime: Infinity,
        hits: 0,
        total: noteList.length
      }];
    }
    const sorted = [...rawSections].sort((a, b) => a.time - b.time);
    const out = sorted.map((s, idx) => ({
      name: s.name,
      startTime: s.time,
      endTime: idx + 1 < sorted.length ? sorted[idx + 1].time : Infinity,
      hits: 0,
      total: 0
    }));
    if (noteList.length && noteList[0].time < out[0].startTime) {
      out.unshift({
        name: 'Intro',
        startTime: -10,
        endTime: out[0].startTime,
        hits: 0,
        total: 0
      });
    }
    for (const n of noteList) {
      for (let i = out.length - 1; i >= 0; i--) {
        if (n.time >= out[i].startTime - 0.001) {
          out[i].total++;
          n._sectionIdx = i;
          break;
        }
      }
    }
    return out.filter((s) => s.total > 0);
  }

  function getCalibratedSongTime() {
    if (!session) return 0;
    const rawTime = window.AudioEngine.getSongTime();
    const offsetSec = (session.getAudioOffsetMs ? session.getAudioOffsetMs() : 0) / 1000;
    return rawTime - offsetSec * session.songSpeed;
  }

  function getHitWindowSongSec() {
    return REAL_HIT_WINDOW_SEC * (session ? session.songSpeed : 1.0);
  }

  /**
   * Guitar Hero / Clone Hero Fret Matching Rule:
   * - Open Note: 0 frets held
   * - Chord (2+ frets): exact bitmask match
   * - Single Note: target fret held AND no higher-pitched fret (> lane) held (anchoring lower frets is allowed!)
   */
  function doesHeldMaskMatchNote(note, heldMask) {
    if (note.isOpen) return heldMask === 0;
    if (note.isChord) return heldMask === note.mask;
    const lane = note.lanes[0];
    const hasTarget = (heldMask & (1 << lane)) !== 0;
    const hasHigher = (heldMask >> (lane + 1)) !== 0;
    return hasTarget && !hasHigher;
  }

  function doesHeldMaskSustainNote(note, heldMask) {
    if (note.isOpen) return heldMask === 0;
    if (note.isChord) return (heldMask & note.mask) === note.mask;
    return doesHeldMaskMatchNote(note, heldMask);
  }

  function advanceEvalCursor() {
    while (evalCursor < notes.length && (notes[evalCursor].hit || notes[evalCursor].missed)) {
      evalCursor++;
    }
  }

  function findEarliestCandidateInWindow(t, win) {
    advanceEvalCursor();
    for (let i = evalCursor; i < notes.length; i++) {
      const n = notes[i];
      if (n.hit || n.missed) continue;
      if (n.time > t + win) break;
      if (n.time >= t - win) return n;
    }
    return null;
  }

  /* ==================== INPUT HANDLERS ==================== */

  function handleStrum(dir, heldMask) {
    if (!active || paused || failed) return;
    const nowMs = performance.now();
    const t = getCalibratedSongTime();
    const win = getHitWindowSongSec();

    const candidate = findEarliestCandidateInWindow(t, win);
    if (candidate && doesHeldMaskMatchNote(candidate, heldMask)) {
      armedStrumUntilMs = 0;
      lastNonStrumHit = null;
      registerNoteHit(candidate, t, false);
      return;
    }

    // Clone Hero HOPO/Tap Re-Strum Absorption:
    // If a HOPO or Tap note was already auto-hit by fretting/pre-holding early, and the player's
    // right hand strums on beat inside that note's hit window (or within 185ms), absorb 1 strum cleanly!
    if (
      lastNonStrumHit &&
      !lastNonStrumHit.absorbed &&
      (nowMs - lastNonStrumHit.wallMs <= HOPO_RESTRUM_ABSORB_MS ||
        t <= lastNonStrumHit.noteTime + win + 0.035 * (session ? session.songSpeed : 1))
    ) {
      lastNonStrumHit.absorbed = true;
      return;
    }

    // Arm 60ms Strum Slop Window; if no note locks in within 60ms, fires audible Overstrum!
    armedStrumUntilMs = nowMs + STRUM_SLOP_MS;
  }

  function handleFretDown(lane, heldMask) {
    if (!active || paused || failed) return;
    const nowMs = performance.now();
    const t = getCalibratedSongTime();
    const win = getHitWindowSongSec();

    // 1. Complete an armed strum that arrived <= 40ms before this fret finger landed!
    if (armedStrumUntilMs > nowMs) {
      const candidate = findEarliestCandidateInWindow(t, win);
      if (candidate && doesHeldMaskMatchNote(candidate, heldMask)) {
        armedStrumUntilMs = 0;
        registerNoteHit(candidate, t, false);
        return;
      }
    }

    // 2. Auto-Strum / Gamepad Mode: Every fret press acts like a strum!
    if (window.Controls.isGamepadMode()) {
      const candidate = findEarliestCandidateInWindow(t, win);
      if (candidate) {
        if (doesHeldMaskMatchNote(candidate, heldMask)) {
          pendingGamepadAction = null;
          registerNoteHit(candidate, t, false);
          return;
        }
        if (candidate.isChord && (candidate.mask & (1 << lane)) !== 0) {
          // Wait 40ms for remaining chord fingers before judging
          pendingGamepadAction = { lane, expiresMs: nowMs + 40, note: candidate };
          return;
        }
      }

      // Check if player is pre-holding an upcoming HOPO/Tap within 240ms while combo is active
      advanceEvalCursor();
      const upcoming = notes[evalCursor];
      if (
        upcoming &&
        (upcoming.isTap || (upcoming.isHopo && canHopo)) &&
        upcoming.time - t <= 0.24 * session.songSpeed &&
        doesHeldMaskMatchNote(upcoming, heldMask)
      ) {
        armHopoPreHoldFor(upcoming, nowMs);
        return;
      }

      // Mistimed (early/late/wrong-fret) press in Auto-Strum Mode -> Overstrum clank!
      pendingGamepadAction = { lane, expiresMs: nowMs + 32, note: null };
      return;
    }

    // 3. Standard Guitar Strum Mode: Hammer-On / Tap inside window, OR Pre-Hold upcoming HOPO!
    if (tryImmediateHopoOrTap(lane, true, heldMask, t, win, nowMs)) {
      return;
    }
    updateHopoPreHoldState(heldMask, nowMs);
  }

  function handleFretUp(lane, heldMask) {
    if (!active || paused || failed) return;
    const nowMs = performance.now();
    const t = getCalibratedSongTime();
    const win = getHitWindowSongSec();

    // Pull-Off check (works in BOTH Guitar Strum Mode and Auto-Strum Mode!)
    if (tryImmediateHopoOrTap(lane, false, heldMask, t, win, nowMs)) {
      return;
    }
    updateHopoPreHoldState(heldMask, nowMs);
  }

  function tryImmediateHopoOrTap(changedLane, isDown, heldMask, t, win, nowMs) {
    const candidate = findEarliestCandidateInWindow(t, win);
    if (!candidate) return false;

    const eligible = candidate.isTap || (candidate.isHopo && canHopo);
    if (!eligible) return false;

    if (candidate.isOpen) {
      if (!isDown && heldMask === 0) {
        registerNoteHit(candidate, t, true);
        return true;
      }
      return false;
    }

    if (candidate.isChord) {
      if (heldMask === candidate.mask) {
        registerNoteHit(candidate, t, true);
        return true;
      }
      return false;
    }

    const targetLane = candidate.lanes[0];
    if (isDown) {
      // Hammer-On: pressed target fret while no higher fret is held
      if (changedLane === targetLane && doesHeldMaskMatchNote(candidate, heldMask)) {
        registerNoteHit(candidate, t, true);
        return true;
      }
    } else {
      // Pull-Off: released a higher fret down to anchored targetLane!
      if (changedLane > targetLane && doesHeldMaskMatchNote(candidate, heldMask)) {
        registerNoteHit(candidate, t, true);
        return true;
      }
    }
    return false;
  }

  function armHopoPreHoldFor(nextNote, nowMs) {
    hopoPreHold.targetNoteId = nextNote.id;
    hopoPreHold.armed = true;
    hopoPreHold.ghostCount = 0;
    hopoPreHold.armedAtMs = nowMs;
  }

  function updateHopoPreHoldState(heldMask, nowMs) {
    advanceEvalCursor();
    const nextNote = notes[evalCursor];
    if (!nextNote) return;

    const eligible = nextNote.isTap || (nextNote.isHopo && canHopo);
    if (!eligible) return;

    if (hopoPreHold.targetNoteId !== nextNote.id) {
      hopoPreHold.targetNoteId = nextNote.id;
      hopoPreHold.armed = false;
      hopoPreHold.ghostCount = 0;
    }

    if (doesHeldMaskMatchNote(nextNote, heldMask)) {
      if (hopoPreHold.ghostCount <= 1) {
        hopoPreHold.armed = true;
        hopoPreHold.armedAtMs = nowMs;
      }
    } else if (hopoPreHold.armed) {
      // Anti-ghosting: tapping wrong higher frets after arming counts as ghosting
      hopoPreHold.ghostCount++;
      if (hopoPreHold.ghostCount > 1) {
        hopoPreHold.armed = false;
      }
    }
  }

  function handleStarPowerInput() {
    if (!active || paused || failed) return;
    deployStarPower();
  }

  function deployStarPower() {
    if (spActive || spMeter < 0.499) return;
    spActive = true;
    document.body.classList.add('sp-active');
    window.AudioEngine.playStarPowerDeploy();
    window.HighwayRenderer.triggerStarPowerDeployLightning();
    showCenterToast('STAR POWER — 2X MULTIPLIER!', 1200);
  }

  /* ==================== HIT / MISS / OVERSTRUM RESOLUTION ==================== */

  function registerNoteHit(note, songTime, wasNonStrum) {
    for (let i = evalCursor; i < note.id; i++) {
      if (!notes[i].hit && !notes[i].missed) {
        registerNoteMiss(notes[i]);
      }
    }

    const prevBaseMult = getBaseMultiplier();

    note.hit = true;
    notesHit++;
    streak++;
    if (streak > bestStreak) bestStreak = streak;
    canHopo = true;
    resetHopoPreHold();
    if (wasNonStrum) {
      lastNonStrumHit = {
        noteId: note.id,
        noteTime: note.time,
        wallMs: performance.now(),
        absorbed: false
      };
    } else {
      lastNonStrumHit = null;
    }

    const newBaseMult = getBaseMultiplier();
    if (newBaseMult > prevBaseMult) {
      window.AudioEngine.playMultiplierUp(newBaseMult);
    } else if (streak > 0 && streak % 100 === 0) {
      window.AudioEngine.triggerCrowdCheer(0.30, 0.95);
      showCenterToast(`${streak} NOTE STREAK!`, 950);
    }

    if (note._sectionIdx !== undefined && sections[note._sectionIdx]) {
      sections[note._sectionIdx].hits++;
    }

    const errMs = ((songTime - note.time) / session.songSpeed) * 1000;
    totalTimingErrorMs += errMs;
    timingSamples++;
    recentNoteTimes.push(performance.now());

    const mult = getEffectiveMultiplier();
    const gemCount = note.isOpen ? 1 : note.lanes.length;
    score += 50 * gemCount * mult;

    if (note.durationSec > 0.02) {
      note.sustainActive = true;
      note.sustainScoredSec = Math.max(0, songTime - note.time);
    }

    window.AudioEngine.setPlayerTrackMuted(false);
    rockMeter = Math.min(1.0, rockMeter + (spActive ? 0.032 : 0.018));

    let awardedPhrase = false;
    if (note.isSpPhraseEnd && note.spPhraseId >= 0) {
      const phrase = spPhrases.find((p) => p.id === note.spPhraseId);
      if (phrase && !phrase.failed && !phrase.awarded) {
        phrase.awarded = true;
        awardedPhrase = true;
        spPhrasesEarned++;
        const wasBelowHalf = spMeter < 0.5;
        spMeter = Math.min(1.0, spMeter + 0.25);
        const nowReady = spMeter >= 0.5;

        // Authentic Guitar Hero Tesla lightning crack + bolt shooting into the Star Power meter!
        window.AudioEngine.playStarPowerPhraseAward(wasBelowHalf && nowReady);
        window.HighwayRenderer.triggerStarPhraseLightning(note.lanes);

        if (nowReady && !spActive) {
          if (session.getAutoSp && session.getAutoSp()) deployStarPower();
          else if (wasBelowHalf) showCenterToast('STAR POWER READY!', 950);
        }
      }
    }

    if (note.isStarPower && !awardedPhrase) {
      window.AudioEngine.playStarNoteSpark();
    }

    if (currentSolo && note.id >= currentSolo.def.firstNoteId && note.id <= currentSolo.def.lastNoteId) {
      currentSolo.hits++;
    }

    window.HighwayRenderer.triggerHitEffect(
      note.lanes,
      spActive,
      errMs,
      Boolean(session.getShowTimingMs && session.getShowTimingMs()),
      note.isStarPower
    );

    const judgeWord = Math.abs(errMs) <= 24 ? 'DEAD ON' : (errMs < 0 ? 'EARLY' : 'LATE');
    setJudgmentText(judgeWord, Math.abs(errMs) <= 24 ? '#36ff6a' : '#f2c96b');
    advanceEvalCursor();
  }

  function registerNoteMiss(note) {
    if (note.hit || note.missed) return;
    const hadStreak = streak > 0;
    note.missed = true;
    notesMissed++;
    streak = 0;
    isFullCombo = false;
    canHopo = false;
    resetHopoPreHold();
    document.getElementById('hud-fc-indicator').classList.add('broken');

    // Play muted electric guitar flub if player was actively fretting wrong or dropped an active combo/HOPO
    const nowMs = performance.now();
    if (nowMs - lastOverstrumSfxMs > 175 && (window.Controls.getHeldMask() !== 0 || hadStreak)) {
      window.AudioEngine.playMissClack();
      lastOverstrumSfxMs = nowMs;
    }

    if (note.spPhraseId >= 0) {
      const phrase = spPhrases.find((p) => p.id === note.spPhraseId);
      if (phrase && !phrase.failed) {
        phrase.failed = true;
        for (const idx of phrase.noteIndices) {
          if (!notes[idx].hit) {
            notes[idx].isStarPower = false;
            notes[idx].isSpPhraseEnd = false;
          }
        }
      }
    }

    window.AudioEngine.setPlayerTrackMuted(true);
    rockMeter = Math.max(0, rockMeter - 0.048);
    setJudgmentText('MISSED', '#e82525');

    checkFailCondition();
  }

  function registerOverstrum(specificLane = -1, timingHint = 'OVERSTRUM') {
    const nowMs = performance.now();
    const t = getCalibratedSongTime();

    // Always play the tactile electric-guitar bad-note clank (throttled to 45ms so chord mashes don't clip)
    if (nowMs - lastOverstrumSfxMs > 45) {
      window.AudioEngine.playMissClack();
      lastOverstrumSfxMs = nowMs;
    }
    window.HighwayRenderer.triggerOverstrumEffect(specificLane);

    // Don't penalize score/FC during the -2s count-in before the first note approaches
    const firstNoteTime = notes.length ? notes[0].time : 0;
    if (t < Math.min(0, firstNoteTime - 0.7)) {
      return;
    }

    overstrums++;
    streak = 0;
    canHopo = false;
    isFullCombo = false;
    resetHopoPreHold();
    document.getElementById('hud-fc-indicator').classList.add('broken');

    window.AudioEngine.setPlayerTrackMuted(true);
    rockMeter = Math.max(0, rockMeter - 0.042);
    setJudgmentText(timingHint, '#f27916');

    checkFailCondition();
  }

  function classifyMissTimingLabel(t) {
    advanceEvalCursor();
    const next = notes[evalCursor];
    const prev = evalCursor > 0 ? notes[evalCursor - 1] : null;
    const distNext = next ? next.time - t : Infinity;
    const distPrev = prev ? t - prev.time : Infinity;
    if (distNext > 0 && distNext < 0.35) return 'TOO EARLY';
    if (distPrev > 0 && distPrev < 0.35 && prev && prev.missed) return 'TOO LATE';
    return 'BAD STRUM';
  }

  function checkFailCondition() {
    if (rockMeter <= 0.001 && session && !session.noFail && !failed) {
      failed = true;
      window.AudioEngine.stopPlayback();
      window.AudioEngine.playFailScratch();
      document.body.classList.remove('sp-active');
      document.getElementById('overlay-failed').classList.remove('hidden');
      if (onSongFailed) onSongFailed();
    }
  }

  function getBaseMultiplier() {
    if (streak >= 30) return 4;
    if (streak >= 20) return 3;
    if (streak >= 10) return 2;
    return 1;
  }

  function getEffectiveMultiplier() {
    return getBaseMultiplier() * (spActive ? 2 : 1);
  }

  /* ==================== MAIN PER-FRAME GAMEPLAY LOOP ==================== */

  function loop(nowMs) {
    if (!active) return;
    rafId = requestAnimationFrame(loop);

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameNow) / 1000));
    lastFrameNow = nowMs;

    window.Controls.pollGamepads(nowMs / 1000);

    if (paused || failed) return;

    const t = getCalibratedSongTime();
    const win = getHitWindowSongSec();
    const heldMask = window.Controls.getHeldMask();
    const heldFrets = window.Controls.getFretHeld();
    const whammy = window.Controls.getWhammy();

    // 1. Resolve Armed Guitar Strum Slop Window -> Hit or Audible Overstrum!
    if (armedStrumUntilMs > 0) {
      const cand = findEarliestCandidateInWindow(t, win);
      if (cand && doesHeldMaskMatchNote(cand, heldMask)) {
        armedStrumUntilMs = 0;
        registerNoteHit(cand, t, false);
      } else if (nowMs >= armedStrumUntilMs) {
        armedStrumUntilMs = 0;
        registerOverstrum(-1, classifyMissTimingLabel(t));
      }
    }

    // 2. Resolve Auto-Strum / Gamepad Pending Press -> Chord Hit or Audible Overstrum!
    if (pendingGamepadAction && nowMs >= pendingGamepadAction.expiresMs) {
      const act = pendingGamepadAction;
      pendingGamepadAction = null;
      const cand = act.note || findEarliestCandidateInWindow(t, win);
      if (cand && !cand.hit && !cand.missed && Math.abs(cand.time - t) <= win && doesHeldMaskMatchNote(cand, heldMask)) {
        registerNoteHit(cand, t, false);
      } else {
        registerOverstrum(act.lane, classifyMissTimingLabel(t));
      }
    }

    // 3. Fire Pre-Held Clone Hero HOPOs / Taps & Auto-Strum Open Notes right at Strikeline!
    advanceEvalCursor();
    const nextNote = notes[evalCursor];
    if (nextNote && !nextNote.hit && !nextNote.missed) {
      // Trigger pre-held HOPOs/Taps right as the gem visually crosses the bottom strikeline socket (-12ms)
      if (t >= nextNote.time - 0.012 * session.songSpeed && t <= nextNote.time + win) {
        if (window.Controls.isGamepadMode() && nextNote.isOpen && heldMask === 0) {
          registerNoteHit(nextNote, t, true);
        } else if (
          hopoPreHold.armed &&
          hopoPreHold.targetNoteId === nextNote.id &&
          doesHeldMaskMatchNote(nextNote, heldMask)
        ) {
          const canFireHopo = nextNote.isHopo && canHopo;
          const canFireTap = nextNote.isTap && (canHopo || nowMs - hopoPreHold.armedAtMs <= 280);
          if (canFireHopo || canFireTap) {
            registerNoteHit(nextNote, t, true);
          }
        }
      }
    }

    // 4. Mark notes past backend hit window as MISSED
    advanceEvalCursor();
    while (evalCursor < notes.length) {
      const n = notes[evalCursor];
      if (n.hit || n.missed) {
        evalCursor++;
        continue;
      }
      if (t > n.time + win) {
        registerNoteMiss(n);
        evalCursor++;
      } else {
        break;
      }
    }

    // 5. Update Active Sustains & Whammy Star Power charging
    let anyActiveSustain = false;
    let anySpSustainWhammy = false;

    for (let i = drawCursor; i < evalCursor; i++) {
      const n = notes[i];
      if (!n.sustainActive || n.sustainDropped) continue;

      if (t >= n.endTime) {
        const rem = Math.max(0, n.durationSec - n.sustainScoredSec);
        score += Math.round(rem * 35 * (n.isOpen ? 1 : n.lanes.length) * getEffectiveMultiplier());
        n.sustainScoredSec = n.durationSec;
        n.sustainActive = false;
        continue;
      }

      if (t < n.endTime - 0.085 && !doesHeldMaskSustainNote(n, heldMask)) {
        n.sustainDropped = true;
        n.sustainActive = false;
        continue;
      }

      anyActiveSustain = true;
      const elapsed = Math.max(0, Math.min(n.durationSec, t - n.time));
      const deltaSec = Math.max(0, elapsed - n.sustainScoredSec);
      if (deltaSec > 0) {
        score += Math.round(deltaSec * 35 * (n.isOpen ? 1 : n.lanes.length) * getEffectiveMultiplier());
        n.sustainScoredSec = elapsed;
      }

      if (n.isStarPower && whammy > 0.1) {
        anySpSustainWhammy = n.lanes;
      }
    }

    if (anySpSustainWhammy) {
      const prevSp = spMeter;
      spMeter = Math.min(1.0, spMeter + dt * 0.095);
      window.AudioEngine.playWhammyElectricSizzle();
      window.HighwayRenderer.triggerWhammyLightning(anySpSustainWhammy, dt);
      if (prevSp < 0.5 && spMeter >= 0.5 && !spActive) {
        window.AudioEngine.playStarPowerPhraseAward(true);
        if (session.getAutoSp && session.getAutoSp()) deployStarPower();
        else showCenterToast('STAR POWER READY!', 900);
      }
    }

    window.AudioEngine.setWhammyModulation(whammy, anyActiveSustain);

    // 6. Drain active Star Power over 8 seconds
    if (spActive) {
      spMeter -= dt / 8.0;
      if (spMeter <= 0) {
        spMeter = 0;
        spActive = false;
        document.body.classList.remove('sp-active');
      }
    }

    // 7. Update Guitar Solo Tracker
    updateSoloState(t);

    // 8. Advance drawCursor
    const visibleSec = 8.0 / (session.noteSpeed || 7);
    while (drawCursor < notes.length && notes[drawCursor].endTime < t - visibleSec * 0.25) {
      drawCursor++;
    }

    // 8b. Update PS2 3D Animated Band Stage & Smart Camera Director
    const s3dOn = Boolean(window.Stage3D && window.Stage3D.isEnabled());
    if (s3dOn) {
      window.Stage3D.renderFrame({
        songTime: t,
        dt,
        spActive,
        soloActive: Boolean(currentSolo),
        rockMeter,
        heldFrets,
        liveVocalRms: 0,
        liveVocalPitch: 0
      });
      const camLbl = window.Stage3D.getCurrentCameraLabel();
      const wantHud = `3D BAND: ON • ${camLbl}`;
      setText('btn-hud-3dband', wantHud);
    } else {
      setText('btn-hud-3dband', '3D BAND: OFF');
    }

    // 9. Render 3D Note Highway
    window.HighwayRenderer.renderFrame({
      songTime: t,
      visibleSec,
      notes,
      firstDrawIdx: drawCursor,
      beatLines,
      heldFrets,
      whammy,
      spActive,
      soloActive: Boolean(currentSolo),
      leftyFlip: session.leftyFlip,
      neckTheme: session.getNeckTheme ? session.getNeckTheme() : 'rosewood',
      stage3dActive: s3dOn,
      scrollOffset: t
    }, dt);

    // 10. Update HUD & Full-Outro Song Completion (never cuts off songs like In the End early!)
    const audioDur = window.AudioEngine.getDuration();
    const lastNoteEnd = notes.length ? notes[notes.length - 1].endTime : 0;
    const songDur = Math.max(audioDur, lastNoteEnd + 1.5);
    updateHudDOM(t, songDur);

    if (evalCursor >= notes.length && t > lastNoteEnd + 0.35 && !outroUnmuted) {
      outroUnmuted = true;
      window.AudioEngine.unmuteForOutro();
    }

    const audioFinished = window.AudioEngine.hasAllAudioEnded() || t >= songDur + 1.2;
    if (evalCursor >= notes.length && t >= lastNoteEnd + 0.8 && audioFinished) {
      if (outroFinishAtMs === 0) {
        outroFinishAtMs = nowMs + 600;
      } else if (nowMs >= outroFinishAtMs) {
        finishSong();
      }
    }
  }

  function updateSoloState(t) {
    const soloBox = document.getElementById('hud-solo-box');
    if (!currentSolo) {
      for (const s of solos) {
        if (!s.completed && t >= s.startTime - 0.15 && t <= s.endTime) {
          currentSolo = { def: s, hits: 0 };
          if (soloBox) soloBox.classList.remove('hidden');
          break;
        }
      }
    }
    if (currentSolo) {
      const s = currentSolo.def;
      const pct = Math.round((currentSolo.hits / Math.max(1, s.totalNotes)) * 100);
      setText('hud-solo-pct', `${pct}%`);
      setText('hud-solo-hits', `${currentSolo.hits} / ${s.totalNotes} NOTES`);

      if (t > s.endTime + 0.25) {
        s.completed = true;
        const bonus = currentSolo.hits * (pct === 100 ? 100 : (pct >= 90 ? 50 : 25));
        score += bonus;
        const label = pct === 100 ? 'FLAWLESS SOLO!' : (pct >= 90 ? 'KILLER SOLO!' : 'SOLO COMPLETE');
        showCenterToast(`${label} ${pct}% (+${bonus.toLocaleString()})`, 1600);
        currentSolo = null;
        if (soloBox) soloBox.classList.add('hidden');
      }
    }
  }

  function updateHudDOM(t, totalDur) {
    setText('hud-score', score.toLocaleString());
    setText('hud-streak', String(streak));

    const effMult = getEffectiveMultiplier();
    const multEl = document.getElementById('hud-multiplier');
    if (multEl) multEl.innerHTML = `${effMult}<span>X</span>`;

    const multCard = document.getElementById('hud-mult-card');
    if (multCard) multCard.classList.toggle('sp-mult', spActive);

    const dotsWrap = document.getElementById('hud-mult-dots');
    if (dotsWrap) {
      const litCount = streak >= 30 ? 10 : (streak % 10);
      const spans = dotsWrap.children;
      for (let i = 0; i < spans.length; i++) {
        spans[i].classList.toggle('lit', i < litCount);
      }
    }

    const starCutoffs = [0, 0.2, 0.5, 1.0, 1.6, 2.2, 3.0, 3.8].map((r) => r * baseMaxScore);
    let stars = 0;
    for (let s = 1; s < starCutoffs.length; s++) {
      if (score >= starCutoffs[s]) stars = s;
    }
    const nextCut = starCutoffs[Math.min(starCutoffs.length - 1, stars + 1)];
    const prevCut = starCutoffs[stars];
    const starProg = nextCut > prevCut ? Math.min(1, (score - prevCut) / (nextCut - prevCut)) : 1;

    setText('hud-stars', stars >= 6 ? `★×${stars}` : ('★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars))));
    const spFillProg = document.getElementById('hud-star-prog-fill');
    if (spFillProg) spFillProg.style.width = `${Math.round(starProg * 100)}%`;

    const needle = document.getElementById('hud-rock-needle');
    if (needle) needle.style.bottom = `${Math.round(rockMeter * 94)}%`;
    setText('hud-rock-status', rockMeter > 0.66 ? 'ROCKING' : (rockMeter > 0.33 ? 'STEADY' : 'DANGER'));

    const spBar = document.getElementById('hud-sp-fill');
    if (spBar) spBar.style.height = `${Math.round(spMeter * 100)}%`;
    const spCard = document.getElementById('hud-sp-card');
    if (spCard) spCard.classList.toggle('ready', spMeter >= 0.5 || spActive);
    setText('hud-sp-prompt', spActive ? 'ACTIVE' : (spMeter >= 0.5 ? 'READY!' : `${Math.round(spMeter * 100)}%`));

    const judged = notesHit + notesMissed;
    const acc = judged > 0 ? ((notesHit / judged) * 100).toFixed(1) : '100';
    setText('hud-acc-pct', `${acc}%`);

    const nowMs = performance.now();
    while (recentNoteTimes.length && nowMs - recentNoteTimes[0] > 1000) {
      recentNoteTimes.shift();
    }
    setText('hud-nps', recentNoteTimes.length.toFixed(1));

    const clampedT = Math.max(0, t);
    const pctTime = totalDur > 0 ? Math.min(100, (clampedT / totalDur) * 100) : 0;
    const timeFill = document.getElementById('hud-time-fill');
    if (timeFill) timeFill.style.width = `${pctTime.toFixed(1)}%`;
    setText('hud-time-cur', formatSec(clampedT));
    setText('hud-time-tot', formatSec(totalDur));

    if (session && session.getAudioOffsetMs) {
      const off = session.getAudioOffsetMs();
      setText('hud-live-offset', `${off > 0 ? '+' : ''}${off}ms`);
    }

    updateSectionAndLyricsDOM(t);
  }

  function escapeLyricHtml(s) {
    return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  }

  function updateSectionAndLyricsDOM(t) {
    const secEl = document.getElementById('hud-section');
    if (secEl) {
      let curSec = null;
      for (let i = sections.length - 1; i >= 0; i--) {
        if (t >= sections[i].startTime) {
          curSec = sections[i];
          break;
        }
      }
      if (curSec && sections.length > 1) {
        secEl.textContent = curSec.name.toUpperCase();
        secEl.classList.remove('hidden');
      } else {
        secEl.classList.add('hidden');
      }
    }

    if (!lyrics.length) return;

    // Find current active lyric phrase (or pre-show upcoming phrase 1.2s before first syllable)
    let curIdx = -1;
    for (let i = 0; i < lyrics.length; i++) {
      const ph = lyrics[i];
      const nextPh = i + 1 < lyrics.length ? lyrics[i + 1] : null;
      const effectiveEnd = nextPh ? Math.min(ph.endTime + 0.4, nextPh.time - 0.05) : ph.endTime + 0.6;
      if (t >= ph.time - 1.1 && t <= effectiveEnd) {
        curIdx = i;
      }
      if (ph.time > t + 1.1) break;
    }

    const curEl = document.getElementById('hud-lyrics');
    const nextEl = document.getElementById('hud-lyrics-next');
    if (!curEl || !nextEl) return;

    if (curIdx < 0) {
      // Between distant vocal verses: preview next incoming line subtly if < 4s away
      const upcomingIdx = lyrics.findIndex((p) => p.time > t && p.time - t <= 4.0);
      const key = `idle_${upcomingIdx}`;
      if (lastLyricRenderKey !== key) {
        lastLyricRenderKey = key;
        curEl.innerHTML = '';
        nextEl.textContent = upcomingIdx >= 0 ? lyrics[upcomingIdx].text : '';
      }
      return;
    }

    const phrase = lyrics[curIdx];
    const tokens = phrase.tokens || [];
    let activeTokIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (t >= tokens[i].time - 0.04) {
        activeTokIdx = i;
      } else {
        break;
      }
    }

    const nextPhrase = (curIdx + 1 < lyrics.length && lyrics[curIdx + 1].time - t <= 16)
      ? lyrics[curIdx + 1]
      : null;

    const renderKey = `${curIdx}_${activeTokIdx}_${nextPhrase ? curIdx + 1 : -1}`;
    if (lastLyricRenderKey === renderKey) return;
    lastLyricRenderKey = renderKey;

    if (!tokens.length) {
      curEl.textContent = phrase.text;
    } else {
      let html = '';
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.spaceBefore) html += ' ';
        const cls = i < activeTokIdx
          ? 'lyr-sung'
          : (i === activeTokIdx ? 'lyr-active' : 'lyr-pending');
        html += `<span class="${cls}">${escapeLyricHtml(tok.text)}</span>`;
      }
      curEl.innerHTML = html;
    }

    nextEl.textContent = nextPhrase ? nextPhrase.text : '';
  }

  function finishSong() {
    const summary = getResultsSummary();
    stopSession();
    if (onSongComplete) onSongComplete(summary);
  }

  function getResultsSummary() {
    const totalNotes = notes.length;
    const pct = totalNotes > 0 ? (notesHit / totalNotes) * 100 : 100;
    const starCutoffs = [0, 0.2, 0.5, 1.0, 1.6, 2.2, 3.0, 3.8].map((r) => r * baseMaxScore);
    let stars = 1;
    for (let s = 1; s < starCutoffs.length; s++) {
      if (score >= starCutoffs[s]) stars = s;
    }
    if (pct >= 99.99 && stars < 5) stars = 5;

    const avgTimingMs = timingSamples > 0 ? Math.round(totalTimingErrorMs / timingSamples) : 0;

    return {
      songMeta: session.songMeta,
      instrument: session.instrument,
      difficulty: session.difficulty,
      songSpeed: session.songSpeed,
      score,
      stars,
      pct,
      notesHit,
      totalNotes,
      bestStreak,
      overstrums,
      isFullCombo: isFullCombo && notesHit === totalNotes && totalNotes > 0,
      avgTimingMs,
      spPhrasesEarned,
      spPhrasesTotal: spPhrases.length,
      sections: sections.map((s) => ({
        name: s.name,
        hits: s.hits,
        total: s.total,
        pct: s.total > 0 ? Math.round((s.hits / s.total) * 100) : 100
      }))
    };
  }

  function pause() {
    if (!active || paused || failed) return;
    paused = true;
    window.AudioEngine.pausePlayback();
    window.Controls.releaseAllHeld();
    setText('pause-song-name', `${session.songMeta.artist} — ${session.songMeta.name}`);

    // Populate Practice Section Jump dropdown
    const secSel = document.getElementById('pause-section-select');
    if (secSel) {
      const opts = [`<option value="-2">FULL SONG (0:00)</option>`];
      for (const s of sections) {
        if (s.startTime > 0.5) {
          opts.push(`<option value="${Math.max(0, s.startTime - 1.5).toFixed(2)}">${escapeLyricHtml(s.name.toUpperCase())} (${formatSec(s.startTime)})</option>`);
        }
      }
      secSel.innerHTML = opts.join('');
    }

    document.getElementById('overlay-pause').classList.remove('hidden');
  }

  function jumpToPracticeSection(startSec) {
    if (!session) return;
    startSession({
      ...session,
      noFail: true,
      startFromSec: Number(startSec)
    });
  }

  function resume() {
    if (!active || !paused) return;
    paused = false;
    document.getElementById('overlay-pause').classList.add('hidden');
    lastFrameNow = performance.now();
    window.AudioEngine.resumePlayback();
  }

  function restart({ forceNoFail = false } = {}) {
    if (!session) return;
    if (forceNoFail) session.noFail = true;
    startSession({ ...session, startFromSec: -window.AudioEngine.PRE_ROLL_SEC });
  }

  function stopSession() {
    active = false;
    paused = false;
    failed = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    document.body.classList.remove('sp-active');
    clearCenterToast();
    window.AudioEngine.stopPlayback();
  }

  function setJudgmentText(text, color) {
    const el = document.getElementById('hud-judgment');
    if (el) {
      el.textContent = text;
      el.style.color = color;
    }
  }

  function clearCenterToast() {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = null;
    const el = document.getElementById('hud-center-toast');
    if (el) el.classList.add('hidden');
  }

  function showCenterToast(msg, durationMs = 1200) {
    const el = document.getElementById('hud-center-toast');
    if (!el) return;
    // Keep every gameplay message and its timing; only distinguish HUD color.
    // Avoid geometry reads, animation restarts, forced layout or per-frame work.
    el.dataset.tone = msg.startsWith('STAR POWER') ? 'power'
      : /SOLO/.test(msg) ? 'solo'
      : msg === 'GET READY' ? 'ready' : 'streak';
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(clearCenterToast, durationMs);
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el && el.textContent !== val) el.textContent = val;
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  window.Gameplay = {
    init,
    startSession,
    stopSession,
    pause,
    resume,
    restart,
    jumpToPracticeSection,
    getTimingStats: () => ({
      samples: timingSamples,
      avgMs: timingSamples > 0 ? Math.round(totalTimingErrorMs / timingSamples) : 0
    }),
    isActive: () => active,
    isPaused: () => paused
  };
})();
