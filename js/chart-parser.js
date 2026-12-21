/* ==========================================================================
   WEB HERO — Complete Clone Hero .chart & Standard MIDI (notes.mid) Parser
   Supports: SyncTrack BPM/Anchors/TimeSigs, Natural & Forced HOPOs, Tap Notes,
   Open Notes, Star Power Phrases, Solo Sections, Practice Sections & Lyrics
   ========================================================================== */

(function () {
  'use strict';

  const CHART_SECTION_TO_TRACK = {
    ExpertSingle: { instrument: 'guitar', difficulty: 'expert' },
    HardSingle: { instrument: 'guitar', difficulty: 'hard' },
    MediumSingle: { instrument: 'guitar', difficulty: 'medium' },
    EasySingle: { instrument: 'guitar', difficulty: 'easy' },

    ExpertDoubleBass: { instrument: 'bass', difficulty: 'expert' },
    HardDoubleBass: { instrument: 'bass', difficulty: 'hard' },
    MediumDoubleBass: { instrument: 'bass', difficulty: 'medium' },
    EasyDoubleBass: { instrument: 'bass', difficulty: 'easy' },

    ExpertDoubleRhythm: { instrument: 'rhythm', difficulty: 'expert' },
    HardDoubleRhythm: { instrument: 'rhythm', difficulty: 'hard' },
    MediumDoubleRhythm: { instrument: 'rhythm', difficulty: 'medium' },
    EasyDoubleRhythm: { instrument: 'rhythm', difficulty: 'easy' },

    ExpertDoubleGuitar: { instrument: 'guitarcoop', difficulty: 'expert' },
    HardDoubleGuitar: { instrument: 'guitarcoop', difficulty: 'hard' },
    MediumDoubleGuitar: { instrument: 'guitarcoop', difficulty: 'medium' },
    EasyDoubleGuitar: { instrument: 'guitarcoop', difficulty: 'easy' },

    ExpertKeyboard: { instrument: 'keys', difficulty: 'expert' },
    HardKeyboard: { instrument: 'keys', difficulty: 'hard' },
    MediumKeyboard: { instrument: 'keys', difficulty: 'medium' },
    EasyKeyboard: { instrument: 'keys', difficulty: 'easy' }
  };

  const MIDI_TRACK_TO_INSTRUMENT = {
    'PART GUITAR': 'guitar',
    'T1 GEMS': 'guitar',
    'PART BASS': 'bass',
    'PART RHYTHM': 'rhythm',
    'PART GUITAR COOP': 'guitarcoop',
    'PART KEYS': 'keys'
  };

  const MIDI_DIFF_BASES = [
    { difficulty: 'expert', base: 96, index: 3 },
    { difficulty: 'hard', base: 84, index: 2 },
    { difficulty: 'medium', base: 72, index: 1 },
    { difficulty: 'easy', base: 60, index: 0 }
  ];

  const INSTRUMENT_LABELS = {
    guitar: 'LEAD GUITAR',
    bass: 'BASS GUITAR',
    rhythm: 'RHYTHM GUITAR',
    keys: 'KEYS (5-FRET)',
    guitarcoop: 'CO-OP GUITAR'
  };

  const DIFFICULTY_LABELS = {
    expert: 'Expert',
    hard: 'Hard',
    medium: 'Medium',
    easy: 'Easy'
  };

  /**
   * Auto-detect and parse either .chart text bytes or binary MThd MIDI bytes
   */
  function parseChartAuto(uint8Bytes, formatHint, iniOptions = {}) {
    if (
      uint8Bytes.length >= 4 &&
      uint8Bytes[0] === 0x4d &&
      uint8Bytes[1] === 0x54 &&
      uint8Bytes[2] === 0x68 &&
      uint8Bytes[3] === 0x64
    ) {
      return parseMidiBytes(uint8Bytes, iniOptions);
    }
    if (formatHint === 'mid') {
      return parseMidiBytes(uint8Bytes, iniOptions);
    }
    const text = decodeChartText(uint8Bytes);
    return parseDotChartText(text, iniOptions);
  }

  /**
   * Decode UTF-8 (with BOM), UTF-16LE, or UTF-16BE .chart files cleanly
   */
  function decodeChartText(bytes) {
    let decoder;
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      decoder = new TextDecoder('utf-16le');
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      decoder = new TextDecoder('utf-16be');
    } else {
      decoder = new TextDecoder('utf-8');
    }
    return decoder.decode(bytes).replace(/^\uFEFF/, '');
  }

  /**
   * Build tick <-> seconds tempo map supporting BPM changes and optional Anchor ticks
   */
  function buildTempoMap(resolution, rawBpmEvents, anchorEvents = []) {
    const sorted = [...rawBpmEvents].sort((a, b) => a.tick - b.tick);
    const dedup = [];
    for (const ev of sorted) {
      if (dedup.length && dedup[dedup.length - 1].tick === ev.tick) {
        dedup[dedup.length - 1].bpm = ev.bpm;
      } else {
        dedup.push({ tick: ev.tick, bpm: Math.max(1, ev.bpm), time: 0 });
      }
    }
    if (!dedup.length || dedup[0].tick > 0) {
      dedup.unshift({ tick: 0, bpm: 120, time: 0 });
    }

    const anchorsByTick = new Map();
    for (const a of anchorEvents) {
      if (a.tick > 0) anchorsByTick.set(a.tick, a.timeSec);
    }

    for (let i = 1; i < dedup.length; i++) {
      const prev = dedup[i - 1];
      const cur = dedup[i];
      if (anchorsByTick.has(cur.tick) && anchorsByTick.get(cur.tick) > prev.time) {
        cur.time = anchorsByTick.get(cur.tick);
        const dt = cur.time - prev.time;
        const dTicks = cur.tick - prev.tick;
        if (dt > 0 && dTicks > 0) {
          prev.bpm = (dTicks / resolution) * (60 / dt);
        }
      } else {
        const dTicks = cur.tick - prev.tick;
        cur.time = prev.time + (dTicks / resolution) * (60 / prev.bpm);
      }
    }

    function tickToSec(tick) {
      if (tick <= 0) return 0;
      let lo = 0;
      let hi = dedup.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (dedup[mid].tick <= tick) lo = mid + 1;
        else hi = mid - 1;
      }
      const seg = dedup[Math.max(0, hi)];
      return seg.time + ((tick - seg.tick) / resolution) * (60 / seg.bpm);
    }

    return { segments: dedup, tickToSec };
  }

  /**
   * Generate 3D fretboard measure & beat lines from Time Signature events
   */
  function buildBeatLines(tempoMap, timeSigEvents, maxTick, resolution, offsetSec) {
    const sigs = [...timeSigEvents].sort((a, b) => a.tick - b.tick);
    if (!sigs.length || sigs[0].tick > 0) {
      sigs.unshift({ tick: 0, numerator: 4, denom: 4 });
    }

    const lines = [];
    const endTick = Math.max(maxTick + resolution * 8, resolution * 16);
    let sigIdx = 0;
    let tick = 0;
    let beatInMeasure = 0;

    let guard = 0;
    while (tick <= endTick && guard < 25000) {
      guard++;
      while (sigIdx + 1 < sigs.length && tick >= sigs[sigIdx + 1].tick) {
        sigIdx++;
        beatInMeasure = 0;
      }
      const sig = sigs[sigIdx];
      const time = tempoMap.tickToSec(tick) + offsetSec;
      if (time >= -1) {
        lines.push({
          time,
          isMeasure: beatInMeasure % Math.max(1, sig.numerator) === 0
        });
      }
      const stepTicks = Math.max(12, Math.round((resolution * 4) / Math.max(1, sig.denom)));
      tick += stepTicks;
      beatInMeasure++;
    }
    return lines;
  }

  /**
   * Compute Clone Hero HOPO threshold in ticks
   */
  function getHopoThresholdTicks(resolution, iniOptions, chartHopoThreshold) {
    if (iniOptions.hopoFrequency && iniOptions.hopoFrequency > 0) {
      return Math.round((iniOptions.hopoFrequency / 192) * resolution);
    }
    if (chartHopoThreshold && chartHopoThreshold > 0) {
      return chartHopoThreshold;
    }
    if (iniOptions.eighthNoteHopo) {
      return Math.floor(resolution / 2) + 1;
    }
    // Standard Clone Hero 1/12th+ threshold: 65 ticks at 192 TPQN (162.5 -> 163 at 480 TPQN)
    return Math.floor((65 * resolution) / 192) + 1;
  }

  /**
   * Finalize a track's grouped raw tick events into playable Note objects
   */
  function finalizeTrackNotes({
    tickGroups,
    spPhrasesRaw,
    soloSpansRaw,
    resolution,
    tempoMap,
    offsetSec,
    hopoThreshold,
    sustainCutoffTicks,
    isMidiSource
  }) {
    const sortedTicks = Array.from(tickGroups.keys()).sort((a, b) => a - b);
    const notes = [];

    // Normalize Star Power phrases
    const spPhrases = spPhrasesRaw
      .map((p, idx) => ({ id: idx, startTick: p.startTick, endTick: p.endTick, noteIndices: [] }))
      .sort((a, b) => a.startTick - b.startTick);

    let prevNote = null;

    for (let idx = 0; idx < sortedTicks.length; idx++) {
      const tick = sortedTicks[idx];
      const grp = tickGroups.get(tick);

      // Determine lanes: Open note (7) vs standard 5 frets (0..4)
      let isOpen = grp.isOpen;
      let lanes = [];
      if (isOpen) {
        lanes = [7];
      } else {
        lanes = Array.from(grp.lanes.keys()).sort((a, b) => a - b);
      }
      if (!lanes.length) continue;

      const isChord = !isOpen && lanes.length > 1;
      let mask = 0;
      if (!isOpen) {
        for (const l of lanes) mask |= (1 << l);
      }

      // Max sustain duration across lanes on this tick
      let rawDurTicks = isOpen ? (grp.openDuration || 0) : 0;
      if (!isOpen) {
        for (const l of lanes) {
          rawDurTicks = Math.max(rawDurTicks, grp.lanes.get(l) || 0);
        }
      }

      // Apply MIDI sustain cutoff (short MIDI note lengths are tap gems, not sustains!)
      if (isMidiSource && rawDurTicks <= sustainCutoffTicks) {
        rawDurTicks = 0;
      } else if (!isMidiSource && sustainCutoffTicks > 0 && rawDurTicks <= sustainCutoffTicks) {
        rawDurTicks = 0;
      }

      // Trim sustain so it doesn't collide right on top of the next same-lane note
      if (rawDurTicks > 0 && idx + 1 < sortedTicks.length) {
        const nextTick = sortedTicks[idx + 1];
        if (tick + rawDurTicks > nextTick - Math.floor(resolution / 12)) {
          const nextGrp = tickGroups.get(nextTick);
          let sharesLane = isOpen || nextGrp.isOpen;
          if (!sharesLane) {
            for (const l of lanes) {
              if (nextGrp.lanes.has(l)) { sharesLane = true; break; }
            }
          }
          if (sharesLane) {
            rawDurTicks = Math.max(0, nextTick - tick - Math.floor(resolution / 16));
            if (isMidiSource && rawDurTicks <= sustainCutoffTicks) rawDurTicks = 0;
          }
        }
      }

      // Natural HOPO calculation (Clone Hero standard)
      let naturalHopo = false;
      if (prevNote && !isChord && !isOpen) {
        const deltaTicks = tick - prevNote.tick;
        const sameSingleFret = !prevNote.isChord && !prevNote.isOpen && prevNote.lanes[0] === lanes[0];
        if (!sameSingleFret && deltaTicks <= hopoThreshold) {
          naturalHopo = true;
        }
      }

      let isHopo = naturalHopo;
      if (grp.flipForce) {
        // .chart N 5 flips natural HOPO <-> Strum
        isHopo = !naturalHopo;
      }
      if (grp.forceHopo) isHopo = true;
      if (grp.forceStrum) isHopo = false;

      const isTap = Boolean(grp.isTap);
      if (isTap) {
        isHopo = false; // Tap overrides HOPO
      }

      // Check Star Power phrase membership
      let spPhraseId = -1;
      for (const phrase of spPhrases) {
        const inSpan = phrase.endTick > phrase.startTick
          ? (tick >= phrase.startTick && tick < phrase.endTick)
          : (Math.abs(tick - phrase.startTick) <= 4);
        if (inSpan) {
          spPhraseId = phrase.id;
          phrase.noteIndices.push(notes.length);
          break;
        }
      }

      const startTime = tempoMap.tickToSec(tick) + offsetSec;
      const endTime = rawDurTicks > 0 ? tempoMap.tickToSec(tick + rawDurTicks) + offsetSec : startTime;
      const durationSec = Math.max(0, endTime - startTime);

      const noteObj = {
        id: notes.length,
        tick,
        time: startTime,
        endTime,
        durationSec,
        durationTicks: rawDurTicks,
        lanes,
        mask,
        isOpen,
        isChord,
        baseIsHopo: isHopo,
        baseIsTap: isTap,
        isHopo,
        isTap,
        isStarPower: spPhraseId >= 0,
        spPhraseId,
        isSpPhraseEnd: false
      };

      notes.push(noteObj);
      prevNote = noteObj;
    }

    // Mark the final note of each Star Power phrase
    const validSpPhrases = [];
    for (const p of spPhrases) {
      if (p.noteIndices.length > 0) {
        const lastIdx = p.noteIndices[p.noteIndices.length - 1];
        notes[lastIdx].isSpPhraseEnd = true;
        validSpPhrases.push({
          id: p.id,
          noteIndices: p.noteIndices,
          failed: false,
          awarded: false
        });
      }
    }

    // Convert solo tick spans into time + note counts
    const solos = [];
    for (const s of soloSpansRaw) {
      const startSec = tempoMap.tickToSec(s.startTick) + offsetSec;
      const endSec = tempoMap.tickToSec(Math.max(s.startTick + 1, s.endTick)) + offsetSec;
      const soloNotes = notes.filter((n) => n.tick >= s.startTick && n.tick <= s.endTick);
      if (soloNotes.length > 0) {
        solos.push({
          startTime: startSec,
          endTime: endSec,
          totalNotes: soloNotes.length,
          firstNoteId: soloNotes[0].id,
          lastNoteId: soloNotes[soloNotes.length - 1].id
        });
      }
    }

    return { notes, spPhrases: validSpPhrases, solos };
  }

  /* ==========================================================================
     1. DOT-CHART (.chart) PARSER
     ========================================================================== */
  function parseDotChartText(text, iniOptions = {}) {
    const sections = {};
    let currentSection = null;
    let insideBraces = false;

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('//')) continue;

      if (line.startsWith('[') && line.endsWith(']')) {
        currentSection = line.slice(1, -1).trim();
        if (!sections[currentSection]) sections[currentSection] = [];
        insideBraces = false;
        continue;
      }
      if (line === '{') {
        insideBraces = true;
        continue;
      }
      if (line === '}') {
        insideBraces = false;
        currentSection = null;
        continue;
      }
      if (currentSection && (insideBraces || line.includes('='))) {
        sections[currentSection].push(line);
      }
    }

    // 1. Parse [Song] metadata
    const metadata = {
      name: '',
      artist: '',
      charter: '',
      album: '',
      year: '',
      genre: '',
      resolution: 192,
      offsetSec: 0,
      hopoThreshold: 0
    };

    for (const line of sections.Song || []) {
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const key = line.slice(0, eq).trim().toLowerCase();
      const val = line.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
      if (key === 'name') metadata.name = val;
      else if (key === 'artist') metadata.artist = val;
      else if (key === 'charter') metadata.charter = val;
      else if (key === 'album') metadata.album = val;
      else if (key === 'year') metadata.year = val.replace(/^,\s*/, '');
      else if (key === 'genre') metadata.genre = val;
      else if (key === 'resolution') metadata.resolution = Math.max(24, parseInt(val, 10) || 192);
      else if (key === 'offset') metadata.offsetSec = parseFloat(val) || 0;
      else if (key === 'hopothreshold') metadata.hopoThreshold = parseInt(val, 10) || 0;
    }

    const totalOffsetSec = metadata.offsetSec + (Number(iniOptions.delayMs || 0) / 1000);

    // 2. Parse [SyncTrack]
    const bpmEvents = [];
    const anchorEvents = [];
    const timeSigEvents = [];

    for (const line of sections.SyncTrack || []) {
      const m = line.match(/^(\d+)\s*=\s*([A-Za-z]+)\s+(.+)$/);
      if (!m) continue;
      const tick = parseInt(m[1], 10);
      const code = m[2].toUpperCase();
      const args = m[3].trim().split(/\s+/);

      if (code === 'B') {
        const milliBpm = parseInt(args[0], 10);
        if (milliBpm > 0) bpmEvents.push({ tick, bpm: milliBpm / 1000 });
      } else if (code === 'A') {
        const microSec = parseInt(args[0], 10);
        if (microSec >= 0) anchorEvents.push({ tick, timeSec: microSec / 1000000 });
      } else if (code === 'TS') {
        const num = parseInt(args[0], 10) || 4;
        const denomExp = args[1] !== undefined ? parseInt(args[1], 10) : 2;
        timeSigEvents.push({ tick, numerator: num, denom: Math.pow(2, denomExp) });
      }
    }

    const tempoMap = buildTempoMap(metadata.resolution, bpmEvents, anchorEvents);

    // 3. Parse [Events] (Sections & Word-Timed Karaoke Lyrics)
    const practiceSections = [];
    const lyrics = [];
    let activeTokens = [];
    let activePhraseStartSec = 0;

    const flushLyricPhrase = (explicitEndSec = null) => {
      if (!activeTokens.length) return;
      const built = buildLyricPhraseObject(activeTokens, activePhraseStartSec, explicitEndSec);
      if (built) lyrics.push(built);
      activeTokens = [];
    };

    for (const line of sections.Events || []) {
      const m = line.match(/^(\d+)\s*=\s*E\s+"?([^"]+)"?$/);
      if (!m) continue;
      const tick = parseInt(m[1], 10);
      const rawText = m[2].trim();
      const tSec = tempoMap.tickToSec(tick) + totalOffsetSec;

      if (/^(?:section|prc_)\s+/i.test(rawText)) {
        const cleanSec = rawText
          .replace(/^(?:section|prc_)\s+/i, '')
          .replace(/_/g, ' ')
          .trim();
        if (cleanSec) practiceSections.push({ tick, time: tSec, name: cleanSec });
      } else if (rawText === 'phrase_start') {
        flushLyricPhrase(tSec);
        activePhraseStartSec = tSec;
      } else if (rawText === 'phrase_end') {
        flushLyricPhrase(tSec);
      } else if (/^lyric\s+/i.test(rawText)) {
        const word = rawText.replace(/^lyric\s+/i, '').trim();
        if (activeTokens.length > 0) {
          const prevT = activeTokens[activeTokens.length - 1].time;
          // Auto-wrap if chart omitted phrase_start/phrase_end and there is a long gap or long line
          if (tSec - prevT > 2.4 && activeTokens.length >= 4) {
            flushLyricPhrase(tSec - 0.1);
          } else if (activeTokens.length >= 12 && !activeTokens[activeTokens.length - 1].raw.endsWith('-')) {
            flushLyricPhrase(tSec);
          }
        }
        if (!activeTokens.length) activePhraseStartSec = tSec;
        activeTokens.push({ time: tSec, raw: word });
      }
    }
    flushLyricPhrase(null);

    // 4. Parse Instrument & Difficulty tracks
    const hopoThreshold = getHopoThresholdTicks(metadata.resolution, iniOptions, metadata.hopoThreshold);
    const sustainCutoffTicks = iniOptions.sustainCutoffThreshold > 0 ? iniOptions.sustainCutoffThreshold : 0;

    const tracks = {};
    let maxTick = 0;

    for (const [secName, trackInfo] of Object.entries(CHART_SECTION_TO_TRACK)) {
      const secLines = sections[secName];
      if (!secLines || !secLines.length) continue;

      const tickGroups = new Map();
      const spPhrasesRaw = [];
      const soloSpansRaw = [];
      let openSoloStart = null;

      const getGrp = (tick) => {
        let g = tickGroups.get(tick);
        if (!g) {
          g = { lanes: new Map(), isOpen: false, openDuration: 0, flipForce: false, forceHopo: false, forceStrum: false, isTap: false };
          tickGroups.set(tick, g);
        }
        return g;
      };

      for (const line of secLines) {
        const m = line.match(/^(\d+)\s*=\s*([NSE])\s+(.+)$/);
        if (!m) continue;
        const tick = parseInt(m[1], 10);
        if (tick > maxTick) maxTick = tick;
        const type = m[2];
        const rest = m[3].trim();

        if (type === 'N') {
          const parts = rest.split(/\s+/);
          const fret = parseInt(parts[0], 10);
          const dur = parseInt(parts[1], 10) || 0;
          if (tick + dur > maxTick) maxTick = tick + dur;
          const grp = getGrp(tick);

          if (fret >= 0 && fret <= 4) {
            grp.lanes.set(fret, Math.max(grp.lanes.get(fret) || 0, dur));
          } else if (fret === 5) {
            grp.flipForce = true;
          } else if (fret === 6) {
            grp.isTap = true;
          } else if (fret === 7) {
            grp.isOpen = true;
            grp.openDuration = Math.max(grp.openDuration, dur);
          }
        } else if (type === 'S') {
          const parts = rest.split(/\s+/);
          const sType = parseInt(parts[0], 10);
          const dur = parseInt(parts[1], 10) || 0;
          if (sType === 2) {
            spPhrasesRaw.push({ startTick: tick, endTick: tick + dur });
          }
        } else if (type === 'E') {
          const evText = rest.replace(/^"(.*)"$/, '$1').trim().toLowerCase();
          if (evText === 'solo') {
            openSoloStart = tick;
          } else if (evText === 'soloend' && openSoloStart !== null) {
            soloSpansRaw.push({ startTick: openSoloStart, endTick: tick });
            openSoloStart = null;
          }
        }
      }
      if (openSoloStart !== null) {
        soloSpansRaw.push({ startTick: openSoloStart, endTick: maxTick });
      }

      const finalized = finalizeTrackNotes({
        tickGroups,
        spPhrasesRaw,
        soloSpansRaw,
        resolution: metadata.resolution,
        tempoMap,
        offsetSec: totalOffsetSec,
        hopoThreshold,
        sustainCutoffTicks,
        isMidiSource: false
      });

      if (finalized.notes.length > 0) {
        if (!tracks[trackInfo.instrument]) tracks[trackInfo.instrument] = {};
        tracks[trackInfo.instrument][trackInfo.difficulty] = finalized;
      }
    }

    const beatLines = buildBeatLines(tempoMap, timeSigEvents, maxTick, metadata.resolution, totalOffsetSec);

    return {
      metadata,
      tracks,
      beatLines,
      sections: practiceSections,
      lyrics,
      availableTracks: summarizeAvailableTracks(tracks)
    };
  }

  /**
   * Build a word/syllable-timed karaoke lyric phrase object from raw { time, raw } events
   */
  function buildLyricPhraseObject(rawTokens, phraseStartSec, explicitEndSec) {
    const tokens = [];
    let prevJoinedSyllable = false;
    let plainText = '';

    for (const item of rawTokens) {
      let s = String(item.raw || '').trim();
      if (!s || s === '+') continue; // '+' is pitch-slide hold on previous syllable

      // Strip Rock Band / Clone Hero non-pitched / talkie / harmony control symbols
      s = s.replace(/[+#^%$§]/g, '').replace(/=/g, '-').trim();
      if (!s) continue;

      const joinsNext = s.endsWith('-') && s.length > 1;
      const display = joinsNext ? s.slice(0, -1) : s;
      if (!display) continue;

      const spaceBefore = tokens.length > 0 && !prevJoinedSyllable;
      tokens.push({
        time: item.time,
        text: display,
        spaceBefore
      });
      plainText += (spaceBefore ? ' ' : '') + display;
      prevJoinedSyllable = joinsNext;
    }

    if (!tokens.length) return null;
    const lastTokTime = tokens[tokens.length - 1].time;
    const startTime = Math.min(phraseStartSec, tokens[0].time);
    const endTime = explicitEndSec && explicitEndSec > lastTokTime
      ? explicitEndSec
      : lastTokTime + 2.8;

    return {
      time: startTime,
      endTime,
      text: plainText,
      tokens
    };
  }

  /* ==========================================================================
     2. STANDARD MIDI FILE (notes.mid) BINARY PARSER
     ========================================================================== */
  function parseMidiBytes(bytes, iniOptions = {}) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;

    function readStr(len) {
      let s = '';
      for (let i = 0; i < len && pos + i < bytes.length; i++) {
        s += String.fromCharCode(bytes[pos + i]);
      }
      pos += len;
      return s;
    }

    function readVLQ() {
      let val = 0;
      for (let i = 0; i < 4 && pos < bytes.length; i++) {
        const b = bytes[pos++];
        val = (val << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) break;
      }
      return val;
    }

    const headerTag = readStr(4);
    if (headerTag !== 'MThd') {
      throw new Error('Invalid MIDI file header');
    }
    const headerLen = view.getUint32(pos, false);
    pos += 4;
    const format = view.getUint16(pos, false);
    const numTracks = view.getUint16(pos + 2, false);
    const division = view.getUint16(pos + 4, false);
    pos += headerLen;

    const resolution = division & 0x7fff;
    const totalOffsetSec = Number(iniOptions.delayMs || 0) / 1000;

    const bpmEvents = [];
    const timeSigEvents = [];
    const rawMidiTracks = [];
    const decoder = new TextDecoder('utf-8');

    for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
      const tag = readStr(4);
      const trackLen = view.getUint32(pos, false);
      pos += 4;
      const trackEnd = Math.min(bytes.length, pos + trackLen);

      if (tag !== 'MTrk') {
        pos = trackEnd;
        continue;
      }

      let tick = 0;
      let runningStatus = 0;
      let trackName = '';
      const events = [];

      while (pos < trackEnd) {
        const delta = readVLQ();
        tick += delta;
        if (pos >= trackEnd) break;

        let status = bytes[pos];
        if (status < 0x80) {
          status = runningStatus;
        } else {
          pos++;
          if (status < 0xf0) runningStatus = status;
        }

        if (status === 0xff) {
          // Meta Event
          const metaType = bytes[pos++];
          const len = readVLQ();
          const data = bytes.subarray(pos, pos + len);
          pos += len;

          if (metaType === 0x03 && !trackName) {
            trackName = decoder.decode(data).trim();
          } else if (metaType === 0x51 && len === 3) {
            const usPerBeat = (data[0] << 16) | (data[1] << 8) | data[2];
            if (usPerBeat > 0) {
              bpmEvents.push({ tick, bpm: 60000000 / usPerBeat });
            }
          } else if (metaType === 0x58 && len >= 2) {
            timeSigEvents.push({
              tick,
              numerator: data[0] || 4,
              denom: Math.pow(2, data[1] || 2)
            });
          } else if (metaType === 0x01 || metaType === 0x05) {
            events.push({ tick, kind: 'text', metaType, text: decoder.decode(data).trim() });
          }
        } else if (status === 0xf0 || status === 0xf7) {
          // SysEx Event (Phase Shift Open Notes & Tap phrases!)
          const len = readVLQ();
          const data = bytes.subarray(pos, pos + len);
          pos += len;
          if (
            data.length >= 7 &&
            data[0] === 0x50 && // 'P'
            data[1] === 0x53 && // 'S'
            data[2] === 0x00 &&
            data[3] === 0x00
          ) {
            events.push({
              tick,
              kind: 'ps_sysex',
              diffIndex: data[4], // 0..3 or 0xFF for all
              modType: data[5],   // 0x01 = open note, 0x04 = tap phrase
              active: data[6] === 1
            });
          }
        } else {
          const high = status & 0xf0;
          if (high === 0x80 || high === 0x90) {
            const pitch = bytes[pos++];
            const vel = bytes[pos++];
            const isOn = high === 0x90 && vel > 0;
            events.push({ tick, kind: isOn ? 'on' : 'off', pitch });
          } else if (high === 0xa0 || high === 0xb0 || high === 0xe0) {
            pos += 2;
          } else if (high === 0xc0 || high === 0xd0) {
            pos += 1;
          } else {
            // Unknown byte, exit track cleanly
            break;
          }
        }
      }

      rawMidiTracks.push({ name: trackName.toUpperCase(), events });
      pos = trackEnd;
    }

    const tempoMap = buildTempoMap(resolution, bpmEvents, []);
    const practiceSections = [];
    const lyrics = [];
    const tracks = {};
    let maxTick = 0;

    // If MIDI Format 0 merged everything into 1 unnamed track, treat it as PART GUITAR if notes exist
    if (format === 0 && rawMidiTracks.length === 1 && !rawMidiTracks[0].name) {
      rawMidiTracks[0].name = 'PART GUITAR';
    }

    const hopoThreshold = getHopoThresholdTicks(resolution, iniOptions, 0);
    const sustainCutoffTicks = iniOptions.sustainCutoffThreshold >= 0
      ? iniOptions.sustainCutoffThreshold
      : Math.floor(resolution / 3);
    const chordSnap = Math.max(0, Number(iniOptions.chordSnapThreshold || 0));

    for (const trk of rawMidiTracks) {
      if (trk.name === 'EVENTS') {
        for (const ev of trk.events) {
          if (ev.kind !== 'text') continue;
          const clean = ev.text.replace(/^\[|\]$/g, '').trim();
          if (/^(?:section|prc_)\s+/i.test(clean)) {
            const secName = clean.replace(/^(?:section|prc_)\s+/i, '').replace(/_/g, ' ').trim();
            if (secName) {
              practiceSections.push({
                tick: ev.tick,
                time: tempoMap.tickToSec(ev.tick) + totalOffsetSec,
                name: secName
              });
            }
          }
        }
        continue;
      }

      if (trk.name === 'PART VOCALS') {
        // Pair MIDI phrase markers (pitch 105 / 106) with exact syllable timestamps!
        const phraseSpans = [];
        const openPhrase = new Map();
        const lyricMeta = [];

        for (const ev of trk.events) {
          if (ev.kind === 'on' && (ev.pitch === 105 || ev.pitch === 106)) {
            if (!openPhrase.has(ev.pitch)) openPhrase.set(ev.pitch, ev.tick);
          } else if (ev.kind === 'off' && (ev.pitch === 105 || ev.pitch === 106)) {
            if (openPhrase.has(ev.pitch)) {
              const st = openPhrase.get(ev.pitch);
              openPhrase.delete(ev.pitch);
              phraseSpans.push({
                startSec: tempoMap.tickToSec(st) + totalOffsetSec,
                endSec: tempoMap.tickToSec(Math.max(st, ev.tick)) + totalOffsetSec
              });
            }
          } else if (ev.kind === 'text' && !ev.text.startsWith('[')) {
            lyricMeta.push({
              time: tempoMap.tickToSec(ev.tick) + totalOffsetSec,
              raw: ev.text
            });
          }
        }

        if (phraseSpans.length > 0) {
          phraseSpans.sort((a, b) => a.startSec - b.startSec);
          for (const sp of phraseSpans) {
            const matching = lyricMeta.filter((m) => m.time >= sp.startSec - 0.04 && m.time <= sp.endSec + 0.04);
            const built = buildLyricPhraseObject(matching, sp.startSec, sp.endSec);
            if (built) lyrics.push(built);
          }
        } else if (lyricMeta.length > 0) {
          let bucket = [];
          for (const m of lyricMeta) {
            if (bucket.length > 0 && (m.time - bucket[bucket.length - 1].time > 2.2 || bucket.length >= 10)) {
              const built = buildLyricPhraseObject(bucket, bucket[0].time, m.time - 0.05);
              if (built) lyrics.push(built);
              bucket = [];
            }
            bucket.push(m);
          }
          if (bucket.length) {
            const built = buildLyricPhraseObject(bucket, bucket[0].time, null);
            if (built) lyrics.push(built);
          }
        }
        continue;
      }

      const instrument = MIDI_TRACK_TO_INSTRUMENT[trk.name];
      if (!instrument) continue;

      // Pair NoteOn -> NoteOff spans by pitch
      const activeByPitch = new Map();
      const noteSpans = [];
      const psSpans = []; // { diffIndex, modType, startTick, endTick }
      const openPs = new Map();

      for (const ev of trk.events) {
        if (ev.tick > maxTick) maxTick = ev.tick;
        if (ev.kind === 'on') {
          if (!activeByPitch.has(ev.pitch)) {
            activeByPitch.set(ev.pitch, ev.tick);
          }
        } else if (ev.kind === 'off') {
          if (activeByPitch.has(ev.pitch)) {
            const startTick = activeByPitch.get(ev.pitch);
            activeByPitch.delete(ev.pitch);
            noteSpans.push({ pitch: ev.pitch, startTick, endTick: Math.max(startTick, ev.tick) });
          }
        } else if (ev.kind === 'ps_sysex') {
          const key = `${ev.diffIndex}_${ev.modType}`;
          if (ev.active) {
            if (!openPs.has(key)) openPs.set(key, ev.tick);
          } else if (openPs.has(key)) {
            psSpans.push({
              diffIndex: ev.diffIndex,
              modType: ev.modType,
              startTick: openPs.get(key),
              endTick: Math.max(openPs.get(key), ev.tick)
            });
            openPs.delete(key);
          }
        }
      }

      // Track-wide spans: Star Power (116), Solo (103 or 101 legacy), Tap Phrase (104)
      const spPhrasesRaw = noteSpans.filter((s) => s.pitch === 116);
      const soloSpansRaw = noteSpans.filter((s) => s.pitch === 103);
      const globalTapSpans = noteSpans.filter((s) => s.pitch === 104);

      // Extract each difficulty (Expert, Hard, Medium, Easy)
      for (const diffDef of MIDI_DIFF_BASES) {
        const { difficulty, base, index: diffIdx } = diffDef;
        const tickGroups = new Map();

        const forceHopoSpans = noteSpans.filter((s) => s.pitch === base + 5);
        const forceStrumSpans = noteSpans.filter((s) => s.pitch === base + 6);
        const openModSpans = psSpans.filter((s) => s.modType === 0x01 && (s.diffIndex === diffIdx || s.diffIndex === 0xff));
        const tapModSpans = [
          ...globalTapSpans,
          ...psSpans.filter((s) => s.modType === 0x04 && (s.diffIndex === diffIdx || s.diffIndex === 0xff))
        ];

        const isTickInSpans = (t, spans) => {
          for (const sp of spans) {
            if (sp.endTick > sp.startTick) {
              if (t >= sp.startTick && t < sp.endTick) return true;
            } else if (Math.abs(t - sp.startTick) <= 4) {
              return true;
            }
          }
          return false;
        };

        const rawDiffNotes = noteSpans
          .filter((s) => s.pitch >= base && s.pitch <= base + 4)
          .sort((a, b) => a.startTick - b.startTick);

        let snappedTick = -9999;
        for (const n of rawDiffNotes) {
          let tick = n.startTick;
          if (chordSnap > 0 && tick - snappedTick <= chordSnap) {
            tick = snappedTick;
          } else {
            snappedTick = tick;
          }

          let grp = tickGroups.get(tick);
          if (!grp) {
            grp = {
              lanes: new Map(),
              isOpen: false,
              openDuration: 0,
              flipForce: false,
              forceHopo: isTickInSpans(tick, forceHopoSpans),
              forceStrum: isTickInSpans(tick, forceStrumSpans),
              isTap: isTickInSpans(tick, tapModSpans)
            };
            tickGroups.set(tick, grp);
          }

          const lane = n.pitch - base;
          const dur = Math.max(0, n.endTick - n.startTick);
          if (lane === 0 && isTickInSpans(tick, openModSpans)) {
            grp.isOpen = true;
            grp.openDuration = Math.max(grp.openDuration, dur);
          } else {
            grp.lanes.set(lane, Math.max(grp.lanes.get(lane) || 0, dur));
          }
        }

        const finalized = finalizeTrackNotes({
          tickGroups,
          spPhrasesRaw,
          soloSpansRaw,
          resolution,
          tempoMap,
          offsetSec: totalOffsetSec,
          hopoThreshold,
          sustainCutoffTicks,
          isMidiSource: true
        });

        if (finalized.notes.length > 0) {
          if (!tracks[instrument]) tracks[instrument] = {};
          tracks[instrument][difficulty] = finalized;
        }
      }
    }

    const beatLines = buildBeatLines(tempoMap, timeSigEvents, maxTick, resolution, totalOffsetSec);

    return {
      metadata: {
        name: '',
        artist: '',
        charter: '',
        album: '',
        year: '',
        genre: '',
        resolution,
        offsetSec: 0
      },
      tracks,
      beatLines,
      sections: practiceSections,
      lyrics,
      availableTracks: summarizeAvailableTracks(tracks)
    };
  }

  function summarizeAvailableTracks(tracks) {
    const out = [];
    const orderInst = ['guitar', 'bass', 'rhythm', 'keys', 'guitarcoop'];
    const orderDiff = ['expert', 'hard', 'medium', 'easy'];

    for (const inst of orderInst) {
      if (!tracks[inst]) continue;
      const diffs = [];
      for (const d of orderDiff) {
        if (tracks[inst][d] && tracks[inst][d].notes.length > 0) {
          diffs.push({
            id: d,
            label: DIFFICULTY_LABELS[d],
            noteCount: tracks[inst][d].notes.length
          });
        }
      }
      if (diffs.length) {
        out.push({
          id: inst,
          label: INSTRUMENT_LABELS[inst] || inst,
          difficulties: diffs
        });
      }
    }
    return out;
  }

  window.ChartParser = {
    parseChartAuto,
    parseDotChartText,
    parseMidiBytes,
    INSTRUMENT_LABELS,
    DIFFICULTY_LABELS
  };
})();
