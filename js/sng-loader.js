/* ==========================================================================
   WEB HERO — Chorus Encore Online Library & Smart SNG Range Streamer
   Streams real Clone Hero .sng packages directly into RAM (zero disk download)
   ========================================================================== */

(function () {
  'use strict';

  const ENCORE_API = 'https://api.enchor.us';
  const ENCORE_FILES = 'https://files.enchor.us';

  const AUDIO_EXTS = new Set(['opus', 'ogg', 'mp3', 'wav', 'flac']);
  const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);

  // In-memory LRU cache so replaying or changing difficulty doesn't re-stream
  const memoryCache = new Map();
  const MAX_CACHE_ENTRIES = 4;

  /**
   * Strip Clone Hero / Unity rich-text tags like <color=#AEFFFF>Name</color>, <b>, <i>
   */
  function stripRichTags(input) {
    if (!input) return '';
    return String(input)
      .replace(/<\/?(?:color|b|i|u|size|material|quad)(?:=[^>]*)?>/gi, '')
      .replace(/<#[0-9a-fA-F]{3,8}>/g, '')
      .trim();
  }

  /**
   * Format milliseconds into M:SS
   */
  function formatDurationMs(ms) {
    if (!ms || ms <= 0) return '—';
    const totalSec = Math.round(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  /**
   * Generate fallback SVG data URI album art when song has no albumArtMd5
   */
  function makeFallbackArt(title, artist) {
    const clean = stripRichTags(title).replace(/[^A-Za-z0-9]/g, '');
    const safeInitial = (clean[0] || 'X').toUpperCase();
    const hue = Math.abs(hashCode((title || '') + (artist || ''))) % 36;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="hsl(${hue}, 68%, 22%)"/>
          <stop offset="100%" stop-color="#0d0a09"/>
        </linearGradient>
      </defs>
      <rect width="240" height="240" fill="url(#g)"/>
      <rect x="8" y="8" width="224" height="224" fill="none" stroke="#d8ab4e" stroke-width="3" opacity="0.45"/>
      <circle cx="120" cy="120" r="76" fill="#0b0908" stroke="#2c231d" stroke-width="3"/>
      <circle cx="120" cy="120" r="52" fill="none" stroke="#261e19" stroke-width="2"/>
      <circle cx="120" cy="120" r="28" fill="#9e1515" stroke="#d8ab4e" stroke-width="2"/>
      <text x="120" y="131" text-anchor="middle" fill="#ece0c8" font-family="Georgia, serif" font-weight="900" font-size="32">${escapeXml(safeInitial)}</text>
    </svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }

  function escapeXml(s) {
    return String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  }

  function hashCode(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return h;
  }

  /**
   * Search Chorus Encore online Clone Hero / Rock Band database
   * Supports selectable searchField ('any'|'artist'|'artist_exact'|'name'|'album'|'charter'),
   * sortMode ('newest'|'popular'|'official'|'artist_asc'|'name_asc'|'year_desc'|'year_asc'),
   * and vocalsOnly=true using /search/advanced (10,600+ real pitched SingStar/RB vocal charts!)
   */
  async function searchOnlineSongs({
    query = '',
    searchField = 'any',
    sortMode = 'newest',
    page = 1,
    instrument = 'guitar',
    difficulty = '',
    vocalsOnly = false
  } = {}) {
    const cleanQ = query.trim();
    const safePage = Math.max(1, Number(page) || 1);

    // 1. Most Downloaded / Top 100 All-Time Hall of Fame mode
    if (sortMode === 'popular') {
      return await fetchPopularHitsPage({
        query: cleanQ,
        searchField,
        page: safePage,
        instrument,
        difficulty,
        vocalsOnly
      });
    }

    const SORT_MAP = {
      artist_asc: { type: 'artist', direction: 'asc' },
      name_asc: { type: 'name', direction: 'asc' },
      year_desc: { type: 'year', direction: 'desc' },
      year_asc: { type: 'year', direction: 'asc' }
    };
    const sortObj = SORT_MAP[sortMode] || null;

    let rawList = [];
    let foundCount = 0;

    // 2. Official GH / Rock Band Charter Mode (Neversoft / Harmonix)
    if (sortMode === 'official') {
      const advBody = {
        page: safePage,
        charter: { value: vocalsOnly ? 'Harmonix' : 'Neversoft', exact: false, exclude: false }
      };
      if (vocalsOnly) {
        advBody.hasVocals = true;
      } else {
        if (instrument) advBody.instrument = instrument;
        if (difficulty) advBody.difficulty = difficulty;
      }
      if (cleanQ) {
        const isExact = searchField === 'artist_exact';
        const targetKey = (!searchField || searchField === 'any') ? 'name' : (isExact ? 'artist' : searchField);
        advBody[targetKey] = { value: cleanQ, exact: isExact, exclude: false };
      }
      if (sortObj) advBody.sort = sortObj;

      const resp = await fetch(`${ENCORE_API}/search/advanced`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(advBody)
      });
      if (!resp.ok) throw new Error(`Chorus Encore official search HTTP ${resp.status}`);
      const json = await resp.json();
      rawList = Array.isArray(json.data) ? json.data : [];
      foundCount = json.found || rawList.length;
    } else if (cleanQ && searchField && searchField !== 'any') {
      // Field-scoped advanced search (e.g. Artist Only, Exact Artist, Song Title, Album, Charter)
      const advBody = { page: safePage };
      if (vocalsOnly) {
        advBody.hasVocals = true;
      } else {
        if (instrument) advBody.instrument = instrument;
        if (difficulty) advBody.difficulty = difficulty;
      }

      const isExact = searchField === 'artist_exact';
      const targetKey = isExact ? 'artist' : searchField; // 'artist' | 'name' | 'album' | 'charter'
      advBody[targetKey] = { value: cleanQ, exact: isExact, exclude: false };
      if (sortObj) advBody.sort = sortObj;

      const resp = await fetch(`${ENCORE_API}/search/advanced`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(advBody)
      });
      if (!resp.ok) throw new Error(`Chorus Encore advanced search HTTP ${resp.status}`);
      const json = await resp.json();
      rawList = Array.isArray(json.data) ? json.data : [];
      foundCount = json.found || rawList.length;

      // Sort exact artist name matches to the top when searching non-exact Artist without explicit sort
      if (targetKey === 'artist' && !isExact && !sortObj) {
        const lowerQ = cleanQ.toLowerCase();
        rawList.sort((a, b) => {
          const aEx = stripRichTags(a.artist).toLowerCase() === lowerQ ? 0 : 1;
          const bEx = stripRichTags(b.artist).toLowerCase() === lowerQ ? 0 : 1;
          return aEx - bEx;
        });
      }
    } else if (vocalsOnly) {
      if (!cleanQ) {
        const advBody = { hasVocals: true, page: safePage };
        if (sortObj) advBody.sort = sortObj;
        const resp = await fetch(`${ENCORE_API}/search/advanced`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(advBody)
        });
        if (!resp.ok) throw new Error(`Chorus Encore vocal search HTTP ${resp.status}`);
        const json = await resp.json();
        rawList = Array.isArray(json.data) ? json.data : [];
        foundCount = json.found || rawList.length;
      } else {
        // Search across standard full-text + advanced name/artist with hasVocals:true in parallel!
        const bStd = { search: cleanQ, page: safePage };
        const bName = { name: { value: cleanQ, exact: false, exclude: false }, hasVocals: true, page: safePage };
        const bArt = { artist: { value: cleanQ, exact: false, exclude: false }, hasVocals: true, page: safePage };
        if (sortObj) {
          bStd.sort = sortObj;
          bName.sort = sortObj;
          bArt.sort = sortObj;
        }
        const [rStd, rName, rArt] = await Promise.all([
          fetch(`${ENCORE_API}/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bStd)
          }).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] })),
          fetch(`${ENCORE_API}/search/advanced`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bName)
          }).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] })),
          fetch(`${ENCORE_API}/search/advanced`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bArt)
          }).then((r) => (r.ok ? r.json() : { data: [] })).catch(() => ({ data: [] }))
        ]);

        const seen = new Set();
        const merged = [];
        const addIfVocal = (arr, strictPitched) => {
          for (const item of arr || []) {
            if (!item || !item.md5 || seen.has(item.md5)) continue;
            const ok = strictPitched
              ? Boolean(item.notesData?.hasVocals)
              : Boolean(item.notesData?.hasVocals || item.notesData?.hasLyrics);
            if (ok) {
              seen.add(item.md5);
              merged.push(item);
            }
          }
        };
        // Prioritize true MIDI pitched vocals first, then lyric charts!
        addIfVocal(rStd.data, true);
        addIfVocal(rName.data, true);
        addIfVocal(rArt.data, true);
        addIfVocal(rStd.data, false);
        rawList = merged;
        foundCount = Math.max(merged.length, (rName.found || 0) + (rArt.found || 0));
      }
    } else {
      const body = {
        search: cleanQ,
        page: safePage
      };
      if (instrument) body.instrument = instrument;
      if (difficulty) body.difficulty = difficulty;
      if (sortObj) body.sort = sortObj;

      const resp = await fetch(`${ENCORE_API}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (!resp.ok) {
        throw new Error(`Chorus Encore search returned HTTP ${resp.status}`);
      }

      const json = await resp.json();
      rawList = Array.isArray(json.data) ? json.data : [];
      foundCount = json.found || rawList.length;
    }

    const songs = rawList
      .filter((item) => item && item.md5)
      .map(mapRawEncoreItem);

    return {
      found: foundCount || songs.length,
      outOf: foundCount || songs.length,
      page: safePage,
      songs
    };
  }

  /**
   * Read Little-Endian uint64 safely as JS Number
   */
  function readU64(view, offset) {
    const lo = view.getUint32(offset, true);
    const hi = view.getUint32(offset + 4, true);
    return hi * 4294967296 + lo;
  }

  /**
   * Parse SNGPKG Header, MetadataPairs, and FileMeta index from header buffer.
   * If buffer is too short to hold the full header + FileMeta, returns { needBytes }.
   */
  function parseSngDirectory(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    if (bytes.length < 34) {
      throw new Error('Invalid .sng package (too small)');
    }

    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (magic !== 'SNGPKG') {
      throw new Error(`Unrecognized SNG header "${magic}"`);
    }

    const version = view.getUint32(6, true);
    const xorMask = bytes.slice(10, 26);
    const metadataLen = readU64(view, 26);
    const fileMetaSectionOffset = 34 + metadataLen;

    if (bytes.length < fileMetaSectionOffset + 16) {
      return { needBytes: fileMetaSectionOffset + 65536 };
    }

    const fileMetaLen = readU64(view, fileMetaSectionOffset);
    const totalDirEnd = fileMetaSectionOffset + 8 + fileMetaLen;
    if (bytes.length < totalDirEnd) {
      return { needBytes: totalDirEnd };
    }

    const decoder = new TextDecoder('utf-8');

    // Parse Metadata key/value pairs (song.ini equivalents)
    const metadata = {};
    const metaCount = readU64(view, 34);
    let pos = 42;
    for (let i = 0; i < metaCount && pos < fileMetaSectionOffset; i++) {
      const keyLen = view.getInt32(pos, true);
      pos += 4;
      const key = decoder.decode(bytes.subarray(pos, pos + keyLen)).trim().toLowerCase();
      pos += keyLen;
      const valLen = view.getInt32(pos, true);
      pos += 4;
      const val = decoder.decode(bytes.subarray(pos, pos + valLen)).trim();
      pos += valLen;
      if (key) metadata[key] = val;
    }

    // Parse FileMeta entries
    const fileCount = readU64(view, fileMetaSectionOffset + 8);
    let fPos = fileMetaSectionOffset + 16;
    const files = [];
    for (let i = 0; i < fileCount && fPos < totalDirEnd; i++) {
      const nameLen = bytes[fPos];
      fPos += 1;
      const filename = decoder.decode(bytes.subarray(fPos, fPos + nameLen));
      fPos += nameLen;
      const contentsLen = readU64(view, fPos);
      const contentsIndex = readU64(view, fPos + 8);
      fPos += 16;
      files.push({ filename, contentsLen, contentsIndex });
    }

    return { version, xorMask, metadata, files, totalDirEnd };
  }

  /**
   * Unmask a file payload extracted from an .sng package in-place.
   * Per mdsitton/SngFileFormat spec:
   *   xorKey = xorMask[i % 16] ^ (i & 0xFF)
   *   unmasked[i] = masked[i] ^ xorKey
   */
  function unmaskSngFileBytes(uint8, xorMask) {
    for (let i = 0; i < uint8.length; i++) {
      uint8[i] = uint8[i] ^ xorMask[i & 15] ^ (i & 0xff);
    }
    return uint8;
  }

  /**
   * Classify files inside an SNG directory so we only stream chart + audio stems
   * (skipping 150MB video.mp4 backgrounds or .sfk peak files!)
   */
  function selectWantedSngFiles(files) {
    let chartEntry = null;
    let iniEntry = null;
    let bgEntry = null;
    const audioEntries = [];

    for (const f of files) {
      const base = f.filename.split('/').pop();
      const lower = base.toLowerCase();
      const dotIdx = lower.lastIndexOf('.');
      const stemName = dotIdx > 0 ? lower.slice(0, dotIdx) : lower;
      const ext = dotIdx > 0 ? lower.slice(dotIdx + 1) : '';

      if (lower === 'notes.chart' || (!chartEntry && ext === 'chart')) {
        chartEntry = { ...f, format: 'chart' };
      } else if (lower === 'notes.mid' || lower === 'notes.midi' || (!chartEntry && (ext === 'mid' || ext === 'midi'))) {
        if (!chartEntry || chartEntry.format !== 'chart') {
          chartEntry = { ...f, format: 'mid' };
        }
      } else if (lower === 'song.ini') {
        iniEntry = f;
      } else if (AUDIO_EXTS.has(ext)) {
        // Skip short preview.ogg clips so we don't double-play preview audio over the real song
        if (stemName === 'preview') continue;
        audioEntries.push({
          ...f,
          stem: classifyAudioStem(stemName),
          ext,
          mime: extToMime(ext)
        });
      } else if (IMAGE_EXTS.has(ext) && stemName.startsWith('background') && f.contentsLen <= 2500000) {
        bgEntry = { ...f, mime: ext === 'png' ? 'image/png' : 'image/jpeg' };
      }
    }

    if (!chartEntry) {
      throw new Error('No playable .chart or .mid file found inside song package');
    }

    return { chartEntry, iniEntry, audioEntries, bgEntry };
  }

  function classifyAudioStem(stemName) {
    if (stemName.includes('guitar') && !stemName.includes('coop')) return 'guitar';
    if (stemName.includes('bass')) return 'bass';
    if (stemName.includes('rhythm')) return 'rhythm';
    if (stemName.includes('keys')) return 'keys';
    if (stemName.startsWith('drum')) return 'drums';
    if (stemName.startsWith('vocal')) return 'vocals';
    if (stemName.includes('crowd')) return 'crowd';
    return 'song';
  }

  function extToMime(ext) {
    switch (ext) {
      case 'opus': return 'audio/ogg; codecs=opus';
      case 'ogg': return 'audio/ogg';
      case 'mp3': return 'audio/mpeg';
      case 'wav': return 'audio/wav';
      case 'flac': return 'audio/flac';
      default: return 'application/octet-stream';
    }
  }

  /**
   * Fetch a specific byte range [start, start + length - 1] with streaming progress callback
   */
  async function fetchByteRange(url, start, length, onChunkBytes) {
    if (length <= 0) return new Uint8Array(0);
    const end = start + length - 1;
    const resp = await fetch(url, {
      headers: { Range: `bytes=${start}-${end}` }
    });

    if (!resp.ok) {
      throw new Error(`Failed streaming SNG range (${resp.status})`);
    }

    // If server returned 200 full file instead of 206 partial, slice the requested range
    if (resp.status === 200) {
      const full = new Uint8Array(await resp.arrayBuffer());
      const sliced = full.slice(start, start + length);
      if (onChunkBytes) onChunkBytes(sliced.length);
      return sliced;
    }

    if (!resp.body || !resp.body.getReader) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (onChunkBytes) onChunkBytes(buf.length);
      return buf;
    }

    const reader = resp.body.getReader();
    const out = new Uint8Array(length);
    let offset = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length) {
        const copyLen = Math.min(value.length, length - offset);
        out.set(value.subarray(0, copyLen), offset);
        offset += copyLen;
        if (onChunkBytes) onChunkBytes(copyLen);
      }
    }

    return offset === length ? out : out.subarray(0, offset);
  }

  /**
   * Parse INI string into key-value object
   */
  function parseSongIni(text) {
    const meta = {};
    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue;
      const eq = line.indexOf('=');
      if (eq > 0) {
        const k = line.slice(0, eq).trim().toLowerCase();
        const v = line.slice(eq + 1).trim();
        meta[k] = v;
      }
    }
    return meta;
  }

  /**
   * Stream & unpack an online Chorus Encore .sng package directly in browser RAM
   */
  async function loadOnlineSongPackage(songMeta, onProgress = () => {}) {
    if (memoryCache.has(songMeta.md5)) {
      const cached = memoryCache.get(songMeta.md5);
      // Refresh LRU order
      memoryCache.delete(songMeta.md5);
      memoryCache.set(songMeta.md5, cached);
      onProgress('Loaded from instant memory cache!', 100);
      return cached;
    }

    const sngUrl = `${ENCORE_FILES}/${songMeta.md5}.sng`;
    onProgress('Reading SNG package header...', 4);

    // Step 1: Fetch first 64KB to read SNGPKG header & FileMeta index
    let headerResp = await fetch(sngUrl, {
      headers: { Range: 'bytes=0-65535' }
    });
    if (!headerResp.ok) {
      throw new Error(`Unable to stream SNG from Chorus CDN (HTTP ${headerResp.status})`);
    }

    // If whole .sng was tiny and came back as 200
    if (headerResp.status === 200) {
      const fullBuf = await headerResp.arrayBuffer();
      const pkg = unpackFullSngBuffer(fullBuf, songMeta, onProgress);
      saveToCache(songMeta.md5, pkg);
      return pkg;
    }

    let headerBuf = await headerResp.arrayBuffer();
    let dir = parseSngDirectory(headerBuf);
    if (dir.needBytes) {
      const fullHeaderBytes = await fetchByteRange(sngUrl, 0, dir.needBytes);
      dir = parseSngDirectory(fullHeaderBytes.buffer);
    }

    const { chartEntry, iniEntry, audioEntries, bgEntry } = selectWantedSngFiles(dir.files);

    const wantedTasks = [chartEntry, ...audioEntries];
    if (iniEntry) wantedTasks.push(iniEntry);
    if (bgEntry) wantedTasks.push(bgEntry);

    const totalBytes = wantedTasks.reduce((acc, item) => acc + item.contentsLen, 0);
    let loadedBytes = 0;

    const reportBytes = (delta, label) => {
      loadedBytes += delta;
      const pct = totalBytes > 0 ? Math.min(94, Math.round(8 + (loadedBytes / totalBytes) * 84)) : 50;
      const mbDone = (loadedBytes / 1048576).toFixed(1);
      const mbTot = (totalBytes / 1048576).toFixed(1);
      onProgress(`${label} (${mbDone} / ${mbTot} MB)`, pct);
    };

    // Fetch chart + optional song.ini first so chart metadata is ready quickly
    onProgress('Streaming chart notes...', 8);
    const chartMasked = await fetchByteRange(
      sngUrl,
      chartEntry.contentsIndex,
      chartEntry.contentsLen,
      (n) => reportBytes(n, 'Streaming chart & stems')
    );
    const chartBytes = unmaskSngFileBytes(chartMasked, dir.xorMask);

    let mergedMeta = { ...dir.metadata };
    if (iniEntry) {
      const iniMasked = await fetchByteRange(
        sngUrl,
        iniEntry.contentsIndex,
        iniEntry.contentsLen,
        (n) => reportBytes(n, 'Reading song.ini')
      );
      const iniText = new TextDecoder('utf-8').decode(unmaskSngFileBytes(iniMasked, dir.xorMask));
      mergedMeta = { ...parseSongIni(iniText), ...mergedMeta };
    }

    // Stream audio stems with up to 4 concurrent range streams
    const audioFiles = [];
    const queue = [...audioEntries];
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length > 0) {
        const entry = queue.shift();
        const masked = await fetchByteRange(
          sngUrl,
          entry.contentsIndex,
          entry.contentsLen,
          (n) => reportBytes(n, 'Streaming audio stems')
        );
        const unmasked = unmaskSngFileBytes(masked, dir.xorMask);
        audioFiles.push({
          filename: entry.filename,
          stem: entry.stem,
          mime: entry.mime,
          bytes: unmasked
        });
      }
    });
    await Promise.all(workers);

    let backgroundDataUrl = null;
    if (bgEntry) {
      try {
        const bgMasked = await fetchByteRange(
          sngUrl,
          bgEntry.contentsIndex,
          bgEntry.contentsLen,
          (n) => reportBytes(n, 'Streaming stage art')
        );
        const bgBytes = unmaskSngFileBytes(bgMasked, dir.xorMask);
        const blob = new Blob([bgBytes], { type: bgEntry.mime });
        backgroundDataUrl = URL.createObjectURL(blob);
      } catch (_) {
        // Non-fatal if background art fails
      }
    }

    onProgress('Parsing Clone Hero chart...', 95);
    const parsedChart = window.ChartParser.parseChartAuto(chartBytes, chartEntry.format, {
      delayMs: mergedMeta.delay !== undefined ? Number(mergedMeta.delay) : songMeta.delayMs,
      hopoFrequency: mergedMeta.hopo_frequency !== undefined ? Number(mergedMeta.hopo_frequency) : songMeta.hopoFrequency,
      eighthNoteHopo: mergedMeta.eighthnote_hopo === '1' || mergedMeta.eighthnote_hopo === 'true' || songMeta.eighthNoteHopo,
      sustainCutoffThreshold: mergedMeta.sustain_cutoff_threshold !== undefined
        ? Number(mergedMeta.sustain_cutoff_threshold)
        : songMeta.sustainCutoffThreshold,
      chordSnapThreshold: mergedMeta.chord_snap_threshold !== undefined
        ? Number(mergedMeta.chord_snap_threshold)
        : songMeta.chordSnapThreshold
    });

    const result = {
      songMeta,
      iniMeta: mergedMeta,
      parsedChart,
      audioFiles,
      backgroundUrl: backgroundDataUrl || songMeta.albumArtUrl
    };

    saveToCache(songMeta.md5, result);
    onProgress('Ready to rock!', 100);
    return result;
  }

  /**
   * Unpack a complete .sng ArrayBuffer (used for local .sng files or small HTTP 200 responses)
   */
  function unpackFullSngBuffer(arrayBuffer, songMeta, onProgress = () => {}) {
    onProgress('Unpacking SNG container...', 35);
    const dir = parseSngDirectory(arrayBuffer);
    const fullBytes = new Uint8Array(arrayBuffer);
    const { chartEntry, iniEntry, audioEntries, bgEntry } = selectWantedSngFiles(dir.files);

    let mergedMeta = { ...dir.metadata };
    if (iniEntry) {
      const slice = fullBytes.slice(iniEntry.contentsIndex, iniEntry.contentsIndex + iniEntry.contentsLen);
      const iniText = new TextDecoder('utf-8').decode(unmaskSngFileBytes(slice, dir.xorMask));
      mergedMeta = { ...parseSongIni(iniText), ...mergedMeta };
    }

    const chartSlice = fullBytes.slice(chartEntry.contentsIndex, chartEntry.contentsIndex + chartEntry.contentsLen);
    const chartBytes = unmaskSngFileBytes(chartSlice, dir.xorMask);

    const audioFiles = audioEntries.map((entry) => {
      const slice = fullBytes.slice(entry.contentsIndex, entry.contentsIndex + entry.contentsLen);
      return {
        filename: entry.filename,
        stem: entry.stem,
        mime: entry.mime,
        bytes: unmaskSngFileBytes(slice, dir.xorMask)
      };
    });

    let backgroundUrl = songMeta?.albumArtUrl || null;
    if (bgEntry) {
      const bgSlice = fullBytes.slice(bgEntry.contentsIndex, bgEntry.contentsIndex + bgEntry.contentsLen);
      const blob = new Blob([unmaskSngFileBytes(bgSlice, dir.xorMask)], { type: bgEntry.mime });
      backgroundUrl = URL.createObjectURL(blob);
    }

    const cleanTitle = stripRichTags(mergedMeta.name || songMeta?.name || 'Custom SNG Track');
    const cleanArtist = stripRichTags(mergedMeta.artist || songMeta?.artist || 'Custom Artist');

    const finalMeta = songMeta || {
      id: 'local_' + Date.now(),
      md5: 'local_' + hashCode(cleanTitle + cleanArtist),
      source: 'local',
      name: cleanTitle,
      artist: cleanArtist,
      album: stripRichTags(mergedMeta.album || 'Local SNG'),
      charter: stripRichTags(mergedMeta.charter || mergedMeta.frets || 'Custom'),
      year: stripRichTags(mergedMeta.year || '—'),
      genre: stripRichTags(mergedMeta.genre || 'Rock'),
      albumArtUrl: makeFallbackArt(cleanTitle, cleanArtist),
      fallbackArtUrl: makeFallbackArt(cleanTitle, cleanArtist)
    };

    const parsedChart = window.ChartParser.parseChartAuto(chartBytes, chartEntry.format, {
      delayMs: Number(mergedMeta.delay || 0),
      hopoFrequency: Number(mergedMeta.hopo_frequency || 0),
      eighthNoteHopo: mergedMeta.eighthnote_hopo === '1' || mergedMeta.eighthnote_hopo === 'true',
      sustainCutoffThreshold: Number(mergedMeta.sustain_cutoff_threshold ?? -1),
      chordSnapThreshold: Number(mergedMeta.chord_snap_threshold || 0)
    });

    return {
      songMeta: finalMeta,
      iniMeta: mergedMeta,
      parsedChart,
      audioFiles,
      backgroundUrl: backgroundUrl || finalMeta.albumArtUrl
    };
  }

  /**
   * Load local files dropped by user (.sng OR loose notes.chart / notes.mid + audio stems)
   */
  async function loadLocalFiles(fileList, onProgress = () => {}) {
    const files = Array.from(fileList || []);
    if (!files.length) throw new Error('No files selected');

    const sngFile = files.find((f) => f.name.toLowerCase().endsWith('.sng'));
    if (sngFile) {
      const buf = await sngFile.arrayBuffer();
      return unpackFullSngBuffer(buf, null, onProgress);
    }

    let chartFile = null;
    let chartFormat = 'chart';
    let iniFile = null;
    let artUrl = null;
    const audioFiles = [];

    for (const f of files) {
      const lower = f.name.toLowerCase();
      const dot = lower.lastIndexOf('.');
      const stem = dot > 0 ? lower.slice(0, dot) : lower;
      const ext = dot > 0 ? lower.slice(dot + 1) : '';

      if (ext === 'chart') {
        chartFile = f;
        chartFormat = 'chart';
      } else if (ext === 'txt' && !chartFile) {
        chartFile = f;
        chartFormat = 'ultrastar';
      } else if ((ext === 'mid' || ext === 'midi') && !chartFile) {
        chartFile = f;
        chartFormat = 'mid';
      } else if (lower === 'song.ini') {
        iniFile = f;
      } else if (AUDIO_EXTS.has(ext) && stem !== 'preview') {
        const ab = await f.arrayBuffer();
        audioFiles.push({
          filename: f.name,
          stem: classifyAudioStem(stem),
          mime: extToMime(ext),
          bytes: new Uint8Array(ab)
        });
      } else if (IMAGE_EXTS.has(ext) && !artUrl) {
        artUrl = URL.createObjectURL(f);
      }
    }

    if (!chartFile) {
      throw new Error('Please include a .sng file, or a notes.chart / notes.mid file along with its audio file(s).');
    }

    let iniMeta = {};
    if (iniFile) {
      iniMeta = parseSongIni(await iniFile.text());
    }

    const chartBytes = new Uint8Array(await chartFile.arrayBuffer());
    const parsedChart = chartFormat === 'ultrastar'
      ? window.ChartParser.parseUltraStarTxt(new TextDecoder('utf-8').decode(chartBytes))
      : window.ChartParser.parseChartAuto(chartBytes, chartFormat, {
          delayMs: Number(iniMeta.delay || 0),
          hopoFrequency: Number(iniMeta.hopo_frequency || 0),
          eighthNoteHopo: iniMeta.eighthnote_hopo === '1' || iniMeta.eighthnote_hopo === 'true',
          sustainCutoffThreshold: Number(iniMeta.sustain_cutoff_threshold ?? -1),
          chordSnapThreshold: Number(iniMeta.chord_snap_threshold || 0)
        });

    const cleanTitle = stripRichTags(iniMeta.name || parsedChart.metadata.name || chartFile.name);
    const cleanArtist = stripRichTags(iniMeta.artist || parsedChart.metadata.artist || 'Custom Artist');
    const fallback = makeFallbackArt(cleanTitle, cleanArtist);

    const songMeta = {
      id: 'local_' + Date.now(),
      md5: 'local_' + hashCode(cleanTitle + cleanArtist),
      source: 'local',
      name: cleanTitle,
      artist: cleanArtist,
      album: stripRichTags(iniMeta.album || parsedChart.metadata.album || 'Local Folder'),
      charter: stripRichTags(iniMeta.charter || iniMeta.frets || parsedChart.metadata.charter || 'Custom'),
      year: stripRichTags(iniMeta.year || parsedChart.metadata.year || '—'),
      genre: stripRichTags(iniMeta.genre || parsedChart.metadata.genre || 'Rock'),
      lengthFormatted: 'Custom',
      albumArtUrl: artUrl || fallback,
      fallbackArtUrl: fallback
    };

    return {
      songMeta,
      iniMeta,
      parsedChart,
      audioFiles,
      backgroundUrl: artUrl || fallback
    };
  }

  function saveToCache(key, pkg) {
    if (memoryCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = memoryCache.keys().next().value;
      memoryCache.delete(oldestKey);
    }
    memoryCache.set(key, pkg);
  }

  /* ==================== OFFICIAL OPEN ULTRASTAR GITHUB LIBRARY ==================== */

  const ULTRASTAR_GH_DIR_API = 'https://api.github.com/repos/UltraStar-Deluxe/songs/contents/Creative%20Commons';
  const ULTRASTAR_RAW_BASE = 'https://raw.githubusercontent.com/UltraStar-Deluxe/songs/master/Creative%20Commons';
  let cachedUltraStarCatalog = null;

  async function fetchUltraStarOpenSongs(query = '', searchField = 'any') {
    if (!cachedUltraStarCatalog) {
      const resp = await fetch(ULTRASTAR_GH_DIR_API, {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (!resp.ok) {
        throw new Error(`UltraStar GitHub catalog returned HTTP ${resp.status}`);
      }
      const items = await resp.json();
      cachedUltraStarCatalog = (Array.isArray(items) ? items : [])
        .filter((it) => it && it.type === 'dir')
        .map((it) => {
          const dashIdx = it.name.indexOf(' - ');
          const artist = dashIdx > 0 ? it.name.slice(0, dashIdx).trim() : 'UltraStar Artist';
          const name = dashIdx > 0 ? it.name.slice(dashIdx + 3).trim() : it.name;
          const encFolder = encodeURIComponent(it.name);
          const coverUrl = `${ULTRASTAR_RAW_BASE}/${encFolder}/cover.jpg`;
          return {
            id: 'us_' + it.name,
            md5: 'us_' + hashCode(it.name),
            source: 'ultrastar_gh',
            folderName: it.name,
            apiUrl: it.url,
            name,
            artist,
            album: 'UltraStar Open Vault',
            charter: 'UltraStar Deluxe',
            year: 'CC',
            genre: 'Indie / Geek Rock',
            lengthFormatted: 'KARAOKE',
            albumArtUrl: coverUrl,
            fallbackArtUrl: makeFallbackArt(name, artist),
            notesData: { hasVocals: true, hasLyrics: true }
          };
        });
    }

    const q = query.trim().toLowerCase();
    const filtered = q
      ? cachedUltraStarCatalog.filter((s) => {
          if (searchField === 'artist') return s.artist.toLowerCase().includes(q);
          if (searchField === 'artist_exact') return s.artist.toLowerCase() === q;
          if (searchField === 'name') return s.name.toLowerCase().includes(q);
          return s.name.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q);
        })
      : cachedUltraStarCatalog;

    return {
      found: filtered.length,
      outOf: cachedUltraStarCatalog.length,
      page: 1,
      songs: filtered
    };
  }

  async function loadUltraStarGithubSong(songMeta, onProgress = () => {}) {
    if (memoryCache.has(songMeta.md5)) {
      onProgress('Loaded from memory cache!', 100);
      return memoryCache.get(songMeta.md5);
    }

    onProgress('Reading UltraStar folder index...', 10);
    const dirResp = await fetch(songMeta.apiUrl, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!dirResp.ok) throw new Error(`Failed reading UltraStar folder (HTTP ${dirResp.status})`);
    const entries = await dirResp.json();

    const txtEntry = entries.find((e) => e.name.toLowerCase().endsWith('.txt') && !e.name.toLowerCase().includes('license'));
    if (!txtEntry) throw new Error('No UltraStar .txt chart found in folder');

    // Prefer .ogg first (smaller, fast decode), fallback to .mp3
    const audioEntry =
      entries.find((e) => e.name.toLowerCase().endsWith('.ogg')) ||
      entries.find((e) => e.name.toLowerCase().endsWith('.mp3')) ||
      entries.find((e) => e.name.toLowerCase().endsWith('.opus') || e.name.toLowerCase().endsWith('.wav'));

    if (!audioEntry) throw new Error('No playable audio file found in UltraStar folder');

    const bgEntry = entries.find((e) => /^background\.(jpg|jpeg|png)$/i.test(e.name));

    onProgress('Streaming UltraStar pitch notes...', 22);
    const txtResp = await fetch(txtEntry.download_url);
    if (!txtResp.ok) throw new Error('Failed fetching UltraStar .txt');
    const txtContent = await txtResp.text();
    const parsedChart = window.ChartParser.parseUltraStarTxt(txtContent);

    onProgress('Streaming karaoke audio track...', 45);
    const audBytes = await fetchByteRange(audioEntry.download_url, 0, audioEntry.size, (chunk) => {
      // Progress updated smoothly during stream
    });
    // Note: raw.githubusercontent.com supports standard GET; if fetchByteRange got full buffer, use it directly
    let finalAudioBytes = audBytes;
    if (!finalAudioBytes || finalAudioBytes.length < 1024) {
      const fullAud = await fetch(audioEntry.download_url);
      finalAudioBytes = new Uint8Array(await fullAud.arrayBuffer());
    }

    const ext = audioEntry.name.split('.').pop().toLowerCase();
    const pkg = {
      songMeta: {
        ...songMeta,
        year: parsedChart.metadata.year || songMeta.year,
        genre: parsedChart.metadata.genre || songMeta.genre
      },
      iniMeta: {},
      parsedChart,
      audioFiles: [{
        filename: audioEntry.name,
        stem: 'song',
        mime: extToMime(ext),
        bytes: finalAudioBytes
      }],
      backgroundUrl: bgEntry ? bgEntry.download_url : songMeta.albumArtUrl
    };

    saveToCache(songMeta.md5, pkg);
    onProgress('Ready to sing!', 100);
    return pkg;
  }

  /* ==================== ZERO-DOWNLOAD SPOTIFY PLAYLIST -> ENCORE SETLIST MATCHER ====================
     Supports playlists of ANY size (100 .. 5,000+ tracks!):
     1. Extracts anonymous Web Player session token from Spotify Embed __NEXT_DATA__ (cached until expiry)
     2. Paginates ALL tracks (300/page) directly from Spotify Pathfinder GraphQL (native CORS enabled!)
     3. Groups playlist tracks by Artist and bulk-queries Chorus Encore with per_page=250 + automatic
        x-ratelimit-remaining / 503 / 429 cooldown pacing so ZERO tracks are dropped on 1,700+ song lists!
     ================================================================================================== */

  const SPOTIFY_TOKEN_CACHE_KEY = 'legendsoffret_sp_anon_tok_v1';
  const SPOTIFY_PATHFINDER_URL = 'https://api-partner.spotify.com/pathfinder/v1/query';
  const SPOTIFY_PLAYLIST_HASH = '9d10e82a075b6d371a5a8161fc8b1b802ca55971d52bb79d127a0251a432c57e';

  function cleanSpotifyTrackTitle(raw) {
    return String(raw || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?|radio edit|single version|album version|mono|stereo|deluxe|bonus track|explicit|clean|live\b).*$/i, '')
      .replace(/\s*\((?:feat\.?|ft\.?|with\s+|\d{4}\s*remaster|remastered|deluxe|bonus|audio|official|radio edit).*?\)/gi, '')
      .replace(/\s*\[(?:feat\.?|ft\.?|\d{4}\s*remaster|remastered|deluxe|bonus).*?\]/gi, '')
      .trim();
  }

  function cleanSpotifyArtist(raw) {
    return String(raw || '')
      .replace(/\u00a0/g, ' ')
      .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
      .trim();
  }

  function normalizeSongCompare(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function mapRawEncoreItem(item) {
    const cleanName = stripRichTags(item.name) || 'Untitled Track';
    const cleanArtist = stripRichTags(item.artist) || 'Unknown Artist';
    const cleanCharter = stripRichTags(item.charter) || 'Unknown Charter';
    const cleanAlbum = stripRichTags(item.album) || '—';
    return {
      id: item.md5,
      md5: item.md5,
      source: 'online',
      name: cleanName,
      artist: cleanArtist,
      album: cleanAlbum,
      charter: cleanCharter,
      year: stripRichTags(item.year) || '—',
      genre: stripRichTags(item.genre) || 'Rock',
      songLengthMs: item.song_length || item.notesData?.effectiveLength || 0,
      lengthFormatted: formatDurationMs(item.song_length || item.notesData?.effectiveLength || 0),
      albumArtUrl: item.albumArtMd5
        ? `${ENCORE_FILES}/${item.albumArtMd5}.jpg`
        : makeFallbackArt(cleanName, cleanArtist),
      fallbackArtUrl: makeFallbackArt(cleanName, cleanArtist),
      diffGuitar: item.diff_guitar,
      diffBass: item.diff_bass,
      diffRhythm: item.diff_rhythm,
      diffKeys: item.diff_keys,
      diffGuitarCoop: item.diff_guitar_coop,
      delayMs: Number(item.delay || item.chart_offset * 1000 || 0),
      hopoFrequency: Number(item.hopo_frequency || 0),
      eighthNoteHopo: Boolean(item.eighthnote_hopo),
      sustainCutoffThreshold: Number(item.sustain_cutoff_threshold ?? -1),
      chordSnapThreshold: Number(item.chord_snap_threshold || 0),
      notesData: item.notesData || null
    };
  }

  function getCachedSpotifyAnonToken() {
    try {
      const raw = localStorage.getItem(SPOTIFY_TOKEN_CACHE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj?.token && obj?.expMs > Date.now() + 60000) return obj.token;
    } catch (_) {}
    return null;
  }

  function saveSpotifyAnonToken(token, expMs) {
    if (!token) return;
    try {
      localStorage.setItem(SPOTIFY_TOKEN_CACHE_KEY, JSON.stringify({
        token,
        expMs: expMs || (Date.now() + 25 * 60 * 1000)
      }));
    } catch (_) {}
  }

  async function getDirectSpotifyEmbedToken() {
    const cached = getCachedSpotifyAnonToken();
    if (cached) return cached;

    // Official Spotify Embed anonymous session endpoint — returns Access-Control-Allow-Origin: * directly in ~80ms!
    const r = await fetch('https://open.spotify.com/embed/api/token');
    if (!r.ok) throw new Error(`Spotify token HTTP ${r.status}`);
    const j = await r.json();
    if (!j?.accessToken) throw new Error('No anonymous token returned by Spotify');
    saveSpotifyAnonToken(j.accessToken, j.accessTokenExpirationTimestampMs);
    return j.accessToken;
  }

  async function fetchSpotifyEmbedData(kind, spotifyId) {
    const embedUrl = `https://open.spotify.com/embed/${kind}/${spotifyId}`;
    const attempts = [
      async () => {
        const r = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(embedUrl)}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        return j.contents || '';
      },
      async () => {
        const r = await fetch(`https://r.jina.ai/https://open.spotify.com/${kind}/${spotifyId}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.text();
      }
    ];

    let fallbackText = '';
    let lastErr = null;
    for (const fn of attempts) {
      try {
        const txt = await fn();
        if (txt && txt.includes('__NEXT_DATA__')) {
          const m = txt.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
          if (m) {
            const parsed = JSON.parse(m[1]);
            const sess = parsed?.props?.pageProps?.state?.settings?.session;
            if (sess?.accessToken) {
              saveSpotifyAnonToken(sess.accessToken, sess.accessTokenExpirationTimestampMs);
            }
            return { nextData: parsed, rawHtml: txt };
          }
        }
        if (txt && txt.length > 400 && !fallbackText) fallbackText = txt;
      } catch (err) {
        lastErr = err;
      }
    }
    if (fallbackText) return { nextData: null, rawHtml: fallbackText };
    throw lastErr || new Error('Could not reach public Spotify playlist relay.');
  }

  /**
   * Paginate ALL tracks (even 1,000 .. 5,000+ songs!) from a public Spotify playlist
   * directly via Spotify's CORS-enabled Pathfinder GraphQL endpoint!
   */
  async function fetchFullPlaylistViaPathfinder(playlistId, accessToken, onStatus = () => {}) {
    const mkUrl = (opName, offset, limit) => {
      const vars = JSON.stringify({
        uri: `spotify:playlist:${playlistId}`,
        offset,
        limit,
        enableWatchFeedEntrypoint: false
      });
      const exts = JSON.stringify({
        persistedQuery: { version: 1, sha256Hash: SPOTIFY_PLAYLIST_HASH }
      });
      return `${SPOTIFY_PATHFINDER_URL}?operationName=${opName}&variables=${encodeURIComponent(vars)}&extensions=${encodeURIComponent(exts)}`;
    };

    const PAGE_SIZE = 300;
    const firstResp = await fetch(mkUrl('fetchPlaylist', 0, PAGE_SIZE), {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!firstResp.ok) {
      throw new Error(`Pathfinder HTTP ${firstResp.status}`);
    }
    const firstJson = await firstResp.json();
    const pl = firstJson?.data?.playlistV2;
    const content = pl?.content;
    if (!content || !Array.isArray(content.items)) {
      throw new Error('Unexpected Pathfinder playlist payload');
    }

    const playlistName = String(pl?.name || 'Spotify Playlist').trim();
    const totalCount = Number(content.totalCount) || content.items.length;
    const allTracks = [];

    const pushItems = (items) => {
      for (const it of items || []) {
        const d = it?.itemV2?.data;
        if (!d || !d.name) continue;
        const artists = (d.artists?.items || [])
          .map((a) => a?.profile?.name)
          .filter(Boolean)
          .join(', ');
        allTracks.push({
          title: String(d.name).trim(),
          artist: artists
        });
      }
    };

    pushItems(content.items);
    onStatus(`LOADED ${allTracks.length} / ${totalCount} TRACKS FROM SPOTIFY...`);

    if (totalCount > PAGE_SIZE) {
      const offsets = [];
      for (let off = PAGE_SIZE; off < totalCount; off += PAGE_SIZE) {
        offsets.push(off);
      }
      // Fetch remaining pages of 300 tracks in parallel batches of 3 (handles 5,000+ songs in ~1s!)
      const BATCH = 3;
      for (let i = 0; i < offsets.length; i += BATCH) {
        const slice = offsets.slice(i, i + BATCH);
        const pages = await Promise.all(
          slice.map(async (off) => {
            const r = await fetch(mkUrl('fetchPlaylistContents', off, PAGE_SIZE), {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (!r.ok) return [];
            const j = await r.json();
            return j?.data?.playlistV2?.content?.items || [];
          })
        );
        for (const items of pages) pushItems(items);
        onStatus(`LOADED ${allTracks.length} / ${totalCount} TRACKS FROM SPOTIFY...`);
      }
    }

    return { playlistName, tracks: allTracks };
  }

  /**
   * Extract ALL [{ title, artist }] from a public Spotify Playlist/Album URL (100 .. 5,000+ tracks!),
   * Spotify Track URLs, or pasted multi-line tracklist — ZERO audio download!
   */
  async function extractSpotifyPlaylistTracks(rawInput, onStatus = () => {}) {
    const input = String(rawInput || '').trim();
    if (!input) throw new Error('Paste a Spotify playlist link or track list first.');

    // 1. Spotify Playlist or Album URL / URI (supports /intl-de/ and all regional links!)
    const plMatch =
      input.match(/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?(playlist|album)\/([A-Za-z0-9]+)/i) ||
      input.match(/spotify:(playlist|album):([A-Za-z0-9]+)/i);

    if (plMatch && !input.includes('\n')) {
      const kind = plMatch[1].toLowerCase();
      const id = plMatch[2];

      // Primary zero-proxy direct path for Playlists:
      // 1) Mint anonymous token directly from open.spotify.com/embed/api/token (ACAO: *, ~80ms!)
      // 2) Paginate ALL 100..5,000+ songs directly from api-partner.spotify.com/pathfinder/v1/query!
      if (kind === 'playlist') {
        try {
          onStatus('CONNECTING DIRECTLY TO SPOTIFY...');
          const directTok = await getDirectSpotifyEmbedToken();
          const full = await fetchFullPlaylistViaPathfinder(id, directTok, onStatus);
          if (full.tracks.length > 0) return full;
        } catch (directErr) {
          console.warn('Direct Spotify Pathfinder failed, trying fallback:', directErr);
          // Clear possibly stale cached token and retry once with a fresh token!
          try {
            localStorage.removeItem(SPOTIFY_TOKEN_CACHE_KEY);
            const freshDirectTok = await getDirectSpotifyEmbedToken();
            const fullRetry = await fetchFullPlaylistViaPathfinder(id, freshDirectTok, onStatus);
            if (fullRetry.tracks.length > 0) return fullRetry;
          } catch (_) {}
        }
      }

      onStatus('CONNECTING TO SPOTIFY PLAYLIST...');
      const { nextData, rawHtml } = await fetchSpotifyEmbedData(kind, id);

      // Use newly extracted anonymous session token to paginate ALL 1,000+ tracks via Pathfinder!
      const freshTok = nextData?.props?.pageProps?.state?.settings?.session?.accessToken || getCachedSpotifyAnonToken();
      if (kind === 'playlist' && freshTok) {
        try {
          const full = await fetchFullPlaylistViaPathfinder(id, freshTok, onStatus);
          if (full.tracks.length > 0) return full;
        } catch (pfErr) {
          console.warn('Pathfinder pagination fallback to embed trackList:', pfErr);
        }
      }

      // Fallback to embed's first 100 tracks (or full Album trackList)
      if (nextData) {
        const entity = nextData?.props?.pageProps?.state?.data?.entity;
        const list = entity?.trackList || [];
        if (list.length > 0) {
          const fallbackArtist = entity?.subtitle || '';
          const tracks = list
            .map((t) => ({
              title: String(t.title || '').trim(),
              artist: String(t.subtitle || fallbackArtist || '').replace(/\u00a0/g, ' ').trim()
            }))
            .filter((t) => t.title);
          return {
            playlistName: String(entity?.name || entity?.title || 'Spotify Setlist').trim(),
            tracks
          };
        }
      }

      // Markdown text fallback
      const mdTracks = [];
      const lines = (rawHtml || '').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(/\[([^\]]+)\]\(https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]+/);
        if (m && m[1] && !m[1].startsWith('!')) {
          const nextLine = (lines[i + 1] || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
          mdTracks.push({ title: m[1].trim(), artist: nextLine.length < 65 ? nextLine : '' });
        }
      }
      if (mdTracks.length > 0) {
        return { playlistName: 'Spotify Setlist', tracks: mdTracks };
      }

      throw new Error('Playlist appears private or empty. Make sure the Spotify playlist is Public, or paste Artist - Song lines below.');
    }

    // 2. Pasted Spotify Track URLs (Ctrl+A, Ctrl+C inside Spotify Desktop/Web!)
    const trackUrls = Array.from(
      input.matchAll(/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?track\/([A-Za-z0-9]+)/gi)
    ).map((m) => m[1]);

    if (trackUrls.length > 0) {
      const uniqueIds = Array.from(new Set(trackUrls));
      const resolved = [];
      onStatus(`RESOLVING ${uniqueIds.length} SPOTIFY TRACK LINKS...`);
      const BATCH = 8;
      for (let i = 0; i < uniqueIds.length; i += BATCH) {
        const slice = uniqueIds.slice(i, i + BATCH);
        const res = await Promise.all(
          slice.map(async (tid) => {
            try {
              const r = await fetch(`https://open.spotify.com/oembed?url=https://open.spotify.com/track/${tid}`);
              if (!r.ok) return null;
              const j = await r.json();
              const rawT = String(j.title || '').trim();
              if (!rawT) return null;
              return { title: rawT, artist: '' };
            } catch (_) {
              return null;
            }
          })
        );
        for (const item of res) {
          if (item) resolved.push(item);
        }
        onStatus(`RESOLVED ${Math.min(uniqueIds.length, i + BATCH)} / ${uniqueIds.length} SPOTIFY TRACKS...`);
      }
      if (resolved.length > 0) {
        return { playlistName: `Pasted Spotify Tracks (${resolved.length})`, tracks: resolved };
      }
    }

    // 3. Pasted multi-line text ("Artist - Song", TSV, etc.)
    const rawLines = input
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*\d+[\.\)]\s*/, '').trim())
      .filter((l) => l.length >= 2 && !/^#|^https?:\/\//i.test(l));

    const parsedTracks = [];
    for (const line of rawLines) {
      const tabParts = line.split('\t').map((s) => s.trim()).filter(Boolean);
      if (tabParts.length >= 2) {
        parsedTracks.push({ title: tabParts[0], artist: tabParts[1] });
        continue;
      }
      const dashParts = line.split(/\s+[-–—]\s+/);
      if (dashParts.length >= 2) {
        parsedTracks.push({ artist: dashParts[0].trim(), title: dashParts.slice(1).join(' - ').trim() });
      } else {
        parsedTracks.push({ title: line, artist: '' });
      }
    }

    if (!parsedTracks.length) {
      throw new Error('Could not recognize any tracks. Paste a public Spotify playlist URL or "Artist - Song" lines.');
    }

    return {
      playlistName: `Custom Playlist (${parsedTracks.length} Tracks)`,
      tracks: parsedTracks
    };
  }

  // Shared rate-limit tracker for api.enchor.us (50 requests / window)
  let encoreRateRemaining = 50;
  let encoreRateResetSec = 0;

  function sleepAbortable(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      }
    });
  }

  async function waitEncoreRateWindowIfNeeded(signal, onCooldown) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (encoreRateRemaining <= 1 && encoreRateResetSec > nowSec) {
      let waitSec = Math.min(45, encoreRateResetSec - nowSec + 1);
      while (waitSec > 0) {
        if (onCooldown) onCooldown(waitSec);
        await sleepAbortable(1000, signal);
        waitSec--;
      }
      encoreRateRemaining = 50;
    }
  }

  async function encoreSafePost(endpointPath, body, { signal, onCooldown } = {}) {
    for (let attempt = 0; attempt < 4; attempt++) {
      await waitEncoreRateWindowIfNeeded(signal, onCooldown);
      const r = await fetch(`${ENCORE_API}${endpointPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal
      });

      const remHdr = r.headers.get('x-ratelimit-remaining');
      const rstHdr = r.headers.get('x-ratelimit-reset');
      if (remHdr !== null) encoreRateRemaining = Number(remHdr);
      if (rstHdr !== null) encoreRateResetSec = Number(rstHdr);

      if (r.ok) {
        return await r.json();
      }

      if (r.status === 429 || r.status === 503) {
        const nowSec = Math.floor(Date.now() / 1000);
        if (encoreRateRemaining <= 2 && encoreRateResetSec > nowSec) {
          await waitEncoreRateWindowIfNeeded(signal, onCooldown);
        } else {
          // Brief backoff on transient burst 503
          await sleepAbortable(450 * (attempt + 1), signal);
        }
        continue;
      }

      return { data: [], found: 0 };
    }
    return { data: [], found: 0 };
  }

  function pickBestChartFromPool(pool, cleanTitle, cleanArtist, vocalsOnly) {
    if (!Array.isArray(pool) || !pool.length || !cleanTitle) return null;
    const tNorm = normalizeSongCompare(cleanTitle);
    const tBaseParen = normalizeSongCompare(cleanTitle.replace(/\s*[\(\[].*$/, ''));
    const aNorm = normalizeSongCompare(cleanArtist);
    if (!tNorm) return null;

    const candidates = [];
    for (const it of pool) {
      if (!it || !it.md5) continue;
      if (vocalsOnly && !(it.notesData?.hasVocals || it.notesData?.hasLyrics)) continue;

      const itTitle = normalizeSongCompare(stripRichTags(it.name));
      const itBase = normalizeSongCompare(stripRichTags(it.name).replace(/\s*[\(\[].*$/, ''));
      if (!itTitle) continue;

      const exactTitle = itTitle === tNorm || (tBaseParen.length >= 4 && itBase === tBaseParen);
      const prefixOrSub = !exactTitle && tNorm.length >= 5 && (itTitle.includes(tNorm) || tNorm.includes(itTitle));
      if (!exactTitle && !prefixOrSub) continue;

      const itArt = normalizeSongCompare(stripRichTags(it.artist));
      if (aNorm && itArt && !(itArt === aNorm || itArt.includes(aNorm) || aNorm.includes(itArt))) {
        continue;
      }

      let rank = exactTitle ? 10 : 4;
      if (aNorm && itArt === aNorm) rank += 5;
      // Prefer studio original versions over (Live) / (Acoustic) / (Instrumental) unless query asked for them
      if (/\blive\b/.test(itTitle) && !/\blive\b/.test(tNorm)) rank -= 4;
      if (/\b(acoustic|instrumental|karaoke|cover|8 bit|midi)\b/.test(itTitle) && !/\b(acoustic|instrumental|karaoke|cover)\b/.test(tNorm)) rank -= 3;
      if (vocalsOnly) {
        if (it.notesData?.hasVocals) rank += 5;
      } else {
        if ((it.notesData?.noteCounts?.length || 0) >= 3) rank += 2;
        if (it.notesData?.hasLyrics) rank += 1;
      }
      candidates.push({ it, rank });
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => b.rank - a.rank);
    return mapRawEncoreItem(candidates[0].it);
  }

  /**
   * Artist-Grouped Bulk Matcher for playlists up to 5,000+ songs!
   * - Multi-track artists (e.g. 63 Radiohead songs, 43 Deftones songs) are matched in ONE bulk
   *   per_page=250 query instead of 63 separate calls!
   * - Respects Chorus Encore's 50-req rate window automatically so ZERO songs fail with 503/429.
   * - ZERO audio/.sng bytes are downloaded until the player actually clicks Play on a track!
   */
  async function matchPlaylistToEncore(tracks, {
    vocalsOnly = false,
    instrument = 'guitar',
    signal = null,
    onBatchProgress = () => {}
  } = {}) {
    const matched = [];
    const unmatched = [];
    const seenMd5 = new Set();
    const total = tracks.length;

    // Group all playlist tracks by primary cleaned artist
    const artistBuckets = new Map();
    const noArtistTracks = [];

    for (const tr of tracks) {
      const cTitle = cleanSpotifyTrackTitle(tr.title);
      const cArtist = cleanSpotifyArtist(tr.artist);
      if (!cTitle) continue;
      const entry = { orig: tr, cleanTitle: cTitle, cleanArtist: cArtist };
      const aKey = normalizeSongCompare(cArtist);
      if (!aKey) {
        noArtistTracks.push(entry);
      } else {
        if (!artistBuckets.has(aKey)) {
          artistBuckets.set(aKey, { artistQuery: cArtist, items: [] });
        }
        artistBuckets.get(aKey).items.push(entry);
      }
    }

    // Sort artist buckets by most songs in the playlist first so hundreds of hits appear in the first 2-3 seconds!
    const sortedGroups = Array.from(artistBuckets.values()).sort((a, b) => b.items.length - a.items.length);
    for (const orphan of noArtistTracks) {
      sortedGroups.push({ artistQuery: '', items: [orphan] });
    }

    let scanned = 0;
    const CONCURRENCY = 2; // Safe concurrency that never triggers Encore burst 503s!

    const emitCooldown = (waitSec) => {
      onBatchProgress({
        matched: [...matched],
        unmatched: [...unmatched],
        scanned,
        total,
        cooldownSec: waitSec
      });
    };

    for (let g = 0; g < sortedGroups.length; g += CONCURRENCY) {
      if (signal?.aborted) break;
      const pair = sortedGroups.slice(g, g + CONCURRENCY);

      await Promise.all(
        pair.map(async (group) => {
          if (signal?.aborted) return;
          let pool = [];

          if (group.artistQuery && group.items.length >= 2) {
            // BULK ARTIST FETCH: 1 request fetches up to 250 charts for this band!
            const advBody = {
              artist: { value: group.artistQuery, exact: false, exclude: false },
              page: 1,
              per_page: 250
            };
            if (vocalsOnly) advBody.hasVocals = true;
            else if (instrument) advBody.instrument = instrument;

            const j1 = await encoreSafePost('/search/advanced', advBody, { signal, onCooldown: emitCooldown });
            pool = Array.isArray(j1.data) ? j1.data : [];

            // If band has > 250 charts on Encore and user has >= 6 tracks by them, pull page 2 (up to 500 charts!)
            if ((j1.found || 0) > 250 && group.items.length >= 6 && !signal?.aborted) {
              const j2 = await encoreSafePost('/search/advanced', { ...advBody, page: 2 }, { signal, onCooldown: emitCooldown });
              if (Array.isArray(j2.data)) pool = pool.concat(j2.data);
            }
          } else if (group.artistQuery && group.items.length === 1) {
            // Single-song artist: targeted artist + title lookup (per_page: 25)
            const single = group.items[0];
            const advBody = {
              name: { value: single.cleanTitle, exact: false, exclude: false },
              artist: { value: group.artistQuery, exact: false, exclude: false },
              page: 1,
              per_page: 25
            };
            if (vocalsOnly) advBody.hasVocals = true;
            else if (instrument) advBody.instrument = instrument;

            const j = await encoreSafePost('/search/advanced', advBody, { signal, onCooldown: emitCooldown });
            pool = Array.isArray(j.data) ? j.data : [];
          } else if (group.items.length === 1) {
            // Title-only fallback
            const single = group.items[0];
            const body = { search: single.cleanTitle, page: 1, per_page: 25 };
            if (!vocalsOnly && instrument) body.instrument = instrument;
            const j = await encoreSafePost('/search', body, { signal, onCooldown: emitCooldown });
            pool = Array.isArray(j.data) ? j.data : [];
          }

          for (const item of group.items) {
            const best = pickBestChartFromPool(pool, item.cleanTitle, item.cleanArtist, vocalsOnly);
            if (best && !seenMd5.has(best.md5)) {
              seenMd5.add(best.md5);
              matched.push(best);
            } else if (!best) {
              unmatched.push(item.orig);
            }
          }
          scanned += group.items.length;
        })
      );

      onBatchProgress({
        matched: [...matched],
        unmatched: [...unmatched],
        scanned: Math.min(total, scanned),
        total,
        cooldownSec: 0
      });
    }

    return { matched, unmatched, total };
  }

  /* ==================== COMPACT SONG SERIALIZER & HYDRATOR ==================== */

  function compactSerializeSong(song) {
    if (!song || !song.md5) return null;
    let artMd5 = '';
    const artUrl = String(song.albumArtUrl || '');
    const m = artUrl.match(/^https:\/\/files\.enchor\.us\/([a-f0-9]+)\.jpg$/i);
    if (m) artMd5 = m[1];

    let nd = null;
    if (song.notesData) {
      const rawNd = song.notesData;
      nd = {
        hv: rawNd.hasVocals ? 1 : 0,
        hl: rawNd.hasLyrics ? 1 : 0,
        ht: rawNd.hasTapNotes ? 1 : 0,
        ho: rawNd.hasOpenNotes ? 1 : 0,
        hs: rawNd.hasSoloSections ? 1 : 0,
        nc: Array.isArray(rawNd.noteCounts)
          ? rawNd.noteCounts
              .filter((x) => x && x.count > 0 && (x.instrument === 'guitar' || x.instrument === 'bass' || x.instrument === 'rhythm' || x.instrument === 'keys' || x.instrument === 'guitarcoop'))
              .map((x) => [x.instrument, x.difficulty, x.count])
          : [],
        nps: Array.isArray(rawNd.maxNps)
          ? rawNd.maxNps
              .filter((x) => x && (x.instrument === 'guitar' || x.instrument === 'bass' || x.instrument === 'rhythm' || x.instrument === 'keys'))
              .map((x) => [x.instrument, Math.round((x.nps || 0) * 10) / 10])
          : []
      };
    }

    return {
      m: song.md5,
      n: song.name,
      a: song.artist,
      al: song.album || '—',
      c: song.charter || 'Custom',
      y: song.year || '—',
      g: song.genre || 'Rock',
      ms: song.songLengthMs || 0,
      art: artMd5,
      dg: song.diffGuitar,
      db: song.diffBass,
      dr: song.diffRhythm,
      dk: song.diffKeys,
      dc: song.diffGuitarCoop,
      dl: song.delayMs || 0,
      hf: song.hopoFrequency || 0,
      eh: song.eighthNoteHopo ? 1 : 0,
      sc: song.sustainCutoffThreshold ?? -1,
      cs: song.chordSnapThreshold || 0,
      pr: song.popularRank || 0,
      nd
    };
  }

  function hydrateCompactSong(raw) {
    if (!raw) return null;
    // Legacy v1 full object backward-compatibility
    if (raw.md5 && raw.name) {
      const fb = raw.fallbackArtUrl || makeFallbackArt(raw.name, raw.artist || 'Unknown Artist');
      return {
        ...raw,
        id: raw.id || raw.md5,
        source: raw.source || 'online',
        fallbackArtUrl: fb,
        albumArtUrl: raw.albumArtUrl || fb,
        lengthFormatted: raw.lengthFormatted || formatDurationMs(raw.songLengthMs || 0)
      };
    }
    if (!raw.m || !raw.n) return null;
    const fb = makeFallbackArt(raw.n, raw.a || 'Unknown Artist');
    const notesData = raw.nd
      ? {
          hasVocals: Boolean(raw.nd.hv),
          hasLyrics: Boolean(raw.nd.hl),
          hasTapNotes: Boolean(raw.nd.ht),
          hasOpenNotes: Boolean(raw.nd.ho),
          hasSoloSections: Boolean(raw.nd.hs),
          noteCounts: (raw.nd.nc || []).map(([instrument, difficulty, count]) => ({
            instrument,
            difficulty,
            count
          })),
          maxNps: (raw.nd.nps || []).map(([instrument, nps]) => ({
            instrument,
            nps
          }))
        }
      : null;

    const obj = {
      id: raw.m,
      md5: raw.m,
      source: 'online',
      name: raw.n,
      artist: raw.a || 'Unknown Artist',
      album: raw.al || '—',
      charter: raw.c || 'Custom',
      year: raw.y || '—',
      genre: raw.g || 'Rock',
      songLengthMs: raw.ms || 0,
      lengthFormatted: formatDurationMs(raw.ms || 0),
      albumArtUrl: raw.art ? `${ENCORE_FILES}/${raw.art}.jpg` : fb,
      fallbackArtUrl: fb,
      diffGuitar: raw.dg,
      diffBass: raw.db,
      diffRhythm: raw.dr,
      diffKeys: raw.dk,
      diffGuitarCoop: raw.dc,
      delayMs: raw.dl || 0,
      hopoFrequency: raw.hf || 0,
      eighthNoteHopo: Boolean(raw.eh),
      sustainCutoffThreshold: raw.sc ?? -1,
      chordSnapThreshold: raw.cs || 0,
      notesData
    };
    if (raw.pr > 0) obj.popularRank = raw.pr;
    return obj;
  }

  /* ==================== ALL-TIME MOST DOWNLOADED TOP 100 CATALOG ==================== */

  const TOP_100_POPULAR_TRACKS = [
    // Page 1 (#1 - #25)
    { artist: 'DragonForce', title: 'Through the Fire and Flames' },
    { artist: 'Metallica', title: 'Master of Puppets' },
    { artist: 'Nirvana', title: 'Smells Like Teen Spirit' },
    { artist: 'Linkin Park', title: 'In the End' },
    { artist: 'Queen', title: 'Bohemian Rhapsody' },
    { artist: 'Guns N\' Roses', title: 'Sweet Child O\' Mine' },
    { artist: 'Radiohead', title: 'Creep' },
    { artist: 'The Killers', title: 'Mr. Brightside' },
    { artist: 'My Chemical Romance', title: 'Welcome to the Black Parade' },
    { artist: 'System of a Down', title: 'Chop Suey!' },
    { artist: 'Evanescence', title: 'Bring Me To Life' },
    { artist: 'Foo Fighters', title: 'Everlong' },
    { artist: 'Linkin Park', title: 'Numb' },
    { artist: 'Muse', title: 'Knights of Cydonia' },
    { artist: 'Paramore', title: 'Misery Business' },
    { artist: 'Green Day', title: 'American Idiot' },
    { artist: 'Metallica', title: 'Enter Sandman' },
    { artist: 'Lynyrd Skynyrd', title: 'Free Bird' },
    { artist: 'Eagles', title: 'Hotel California' },
    { artist: 'Deftones', title: 'My Own Summer (Shove It)' },
    { artist: 'Gorillaz', title: 'Feel Good Inc.' },
    { artist: 'The White Stripes', title: 'Seven Nation Army' },
    { artist: 'Muse', title: 'Hysteria' },
    { artist: 'Rage Against the Machine', title: 'Killing in the Name' },
    { artist: 'blink-182', title: 'All the Small Things' },
    // Page 2 (#26 - #50)
    { artist: 'Metallica', title: 'One' },
    { artist: 'System of a Down', title: 'Toxicity' },
    { artist: 'Green Day', title: 'Basket Case' },
    { artist: 'Deftones', title: 'Change (In the House of Flies)' },
    { artist: 'Deftones', title: 'Be Quiet and Drive (Far Away)' },
    { artist: 'The Strokes', title: 'Reptilia' },
    { artist: 'The Strokes', title: 'The Adults Are Talking' },
    { artist: 'Arctic Monkeys', title: 'Do I Wanna Know?' },
    { artist: 'Queen', title: 'Don\'t Stop Me Now' },
    { artist: 'Bon Jovi', title: 'Livin\' on a Prayer' },
    { artist: 'Oasis', title: 'Wonderwall' },
    { artist: 'The Cranberries', title: 'Zombie' },
    { artist: 'Black Sabbath', title: 'Paranoid' },
    { artist: 'Black Sabbath', title: 'Iron Man' },
    { artist: 'Ozzy Osbourne', title: 'Crazy Train' },
    { artist: 'Eric Johnson', title: 'Cliffs of Dover' },
    { artist: 'Kansas', title: 'Carry On Wayward Son' },
    { artist: 'Blue Oyster Cult', title: '(Don\'t Fear) The Reaper' },
    { artist: 'Heart', title: 'Barracuda' },
    { artist: 'AC/DC', title: 'Back in Black' },
    { artist: 'AC/DC', title: 'Thunderstruck' },
    { artist: 'Iron Maiden', title: 'The Trooper' },
    { artist: 'Megadeth', title: 'Symphony of Destruction' },
    { artist: 'Avenged Sevenfold', title: 'Afterlife' },
    { artist: 'Linkin Park', title: 'Faint' },
    // Page 3 (#51 - #75)
    { artist: 'Linkin Park', title: 'Crawling' },
    { artist: 'Nirvana', title: 'Come As You Are' },
    { artist: 'Nirvana', title: 'Heart-Shaped Box' },
    { artist: 'Radiohead', title: 'Karma Police' },
    { artist: 'Radiohead', title: 'No Surprises' },
    { artist: 'Sum 41', title: 'Fat Lip' },
    { artist: 'Sum 41', title: 'In Too Deep' },
    { artist: 'Jimmy Eat World', title: 'The Middle' },
    { artist: 'Fall Out Boy', title: 'Sugar, We\'re Goin Down' },
    { artist: 'My Chemical Romance', title: 'Helena' },
    { artist: 'My Chemical Romance', title: 'Teenagers' },
    { artist: 'Paramore', title: 'Decode' },
    { artist: 'Green Day', title: 'Boulevard of Broken Dreams' },
    { artist: 'blink-182', title: 'What\'s My Age Again?' },
    { artist: 'System of a Down', title: 'Aerials' },
    { artist: 'System of a Down', title: 'B.Y.O.B.' },
    { artist: 'Korn', title: 'Freak on a Leash' },
    { artist: 'Slipknot', title: 'Duality' },
    { artist: 'Slipknot', title: 'Before I Forget' },
    { artist: 'Pierce the Veil', title: 'King For A Day' },
    { artist: 'bôa', title: 'Duvet' },
    { artist: 'Pixies', title: 'Where Is My Mind?' },
    { artist: 'The Smashing Pumpkins', title: '1979' },
    { artist: 'The Cure', title: 'Boys Don\'t Cry' },
    { artist: 'Deftones', title: 'Sextape' },
    // Page 4 (#76 - #100)
    { artist: 'TV Girl', title: 'Not Allowed' },
    { artist: 'Eyedress', title: 'Jealous' },
    { artist: 'The Smiths', title: 'There Is a Light That Never Goes Out' },
    { artist: 'The Killers', title: 'Somebody Told Me' },
    { artist: 'Arctic Monkeys', title: 'R U Mine?' },
    { artist: 'Arctic Monkeys', title: '505' },
    { artist: 'Muse', title: 'Supermassive Black Hole' },
    { artist: 'Muse', title: 'Plug In Baby' },
    { artist: 'Foo Fighters', title: 'The Pretender' },
    { artist: 'Red Hot Chili Peppers', title: 'Californication' },
    { artist: 'Red Hot Chili Peppers', title: 'Under the Bridge' },
    { artist: 'Red Hot Chili Peppers', title: 'Can\'t Stop' },
    { artist: 'Weezer', title: 'Buddy Holly' },
    { artist: 'Weezer', title: 'Say It Ain\'t So' },
    { artist: 'Franz Ferdinand', title: 'Take Me Out' },
    { artist: 'Journey', title: 'Don\'t Stop Believin\'' },
    { artist: 'Toto', title: 'Africa' },
    { artist: 'Survivor', title: 'Eye of the Tiger' },
    { artist: 'Michael Jackson', title: 'Beat It' },
    { artist: 'Fleetwood Mac', title: 'The Chain' },
    { artist: 'Creedence Clearwater Revival', title: 'Fortunate Son' },
    { artist: 'Led Zeppelin', title: 'Stairway to Heaven' },
    { artist: 'Pink Floyd', title: 'Comfortably Numb' },
    { artist: 'Sleep Token', title: 'The Summoning' },
    { artist: 'Linkin Park', title: 'What I\'ve Done' }
  ];

  const popularHitsMemCache = new Map();

  async function fetchPopularHitsPage({
    query = '',
    searchField = 'any',
    page = 1,
    instrument = 'guitar',
    difficulty = '',
    vocalsOnly = false
  } = {}) {
    const cleanQ = String(query || '').trim().toLowerCase();
    const safePage = Math.max(1, Number(page) || 1);
    const indexed = TOP_100_POPULAR_TRACKS.map((tr, i) => ({ ...tr, rank: i + 1 }));

    const filteredCatalog = cleanQ
      ? indexed.filter((tr) => {
          const tLow = tr.title.toLowerCase();
          const aLow = tr.artist.toLowerCase();
          if (searchField === 'artist') return aLow.includes(cleanQ);
          if (searchField === 'artist_exact') return aLow === cleanQ;
          if (searchField === 'name') return tLow.includes(cleanQ);
          return tLow.includes(cleanQ) || aLow.includes(cleanQ);
        })
      : indexed;

    const PAGE_SIZE = 25;
    const start = (safePage - 1) * PAGE_SIZE;
    const pageSlice = filteredCatalog.slice(start, start + PAGE_SIZE);
    if (!pageSlice.length) {
      return { found: filteredCatalog.length, outOf: TOP_100_POPULAR_TRACKS.length, page: safePage, songs: [] };
    }

    const cacheKey = `pop_v1_${vocalsOnly ? 'voc' : instrument}_${difficulty || 'any'}_${searchField}_${cleanQ}_p${safePage}`;
    if (popularHitsMemCache.has(cacheKey)) {
      return {
        found: filteredCatalog.length,
        outOf: TOP_100_POPULAR_TRACKS.length,
        page: safePage,
        songs: popularHitsMemCache.get(cacheKey)
      };
    }

    try {
      if (typeof sessionStorage !== 'undefined') {
        const raw = sessionStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length) {
            const hydrated = parsed.map(hydrateCompactSong).filter(Boolean);
            if (hydrated.length) {
              popularHitsMemCache.set(cacheKey, hydrated);
              return {
                found: filteredCatalog.length,
                outOf: TOP_100_POPULAR_TRACKS.length,
                page: safePage,
                songs: hydrated
              };
            }
          }
        }
      }
    } catch (_) {}

    const { matched } = await matchPlaylistToEncore(pageSlice, { vocalsOnly, instrument });

    // Re-attach global Top 100 rank & sort strictly by rank order
    const ranked = [];
    for (const song of matched) {
      const sTitle = normalizeSongCompare(song.name);
      const sArt = normalizeSongCompare(song.artist);
      let bestRank = 999;
      for (const item of pageSlice) {
        const iTitle = normalizeSongCompare(cleanSpotifyTrackTitle(item.title));
        const iArt = normalizeSongCompare(cleanSpotifyArtist(item.artist));
        if (
          (sTitle === iTitle || (iTitle.length >= 4 && sTitle.includes(iTitle)) || (sTitle.length >= 4 && iTitle.includes(sTitle))) &&
          (!iArt || sArt.includes(iArt) || iArt.includes(sArt))
        ) {
          bestRank = Math.min(bestRank, item.rank);
        }
      }
      if (difficulty && !vocalsOnly) {
        const ncs = song.notesData?.noteCounts || [];
        if (ncs.length > 0 && !ncs.some((nc) => nc.instrument === instrument && nc.difficulty === difficulty && nc.count > 0)) {
          continue;
        }
      }
      song.popularRank = bestRank < 999 ? bestRank : (start + ranked.length + 1);
      ranked.push(song);
    }

    ranked.sort((a, b) => (a.popularRank || 999) - (b.popularRank || 999));
    popularHitsMemCache.set(cacheKey, ranked);
    try {
      if (typeof sessionStorage !== 'undefined' && ranked.length) {
        sessionStorage.setItem(cacheKey, JSON.stringify(ranked.map(compactSerializeSong).filter(Boolean)));
      }
    } catch (_) {}

    return {
      found: filteredCatalog.length,
      outOf: TOP_100_POPULAR_TRACKS.length,
      page: safePage,
      songs: ranked
    };
  }

  window.SngLoader = {
    searchOnlineSongs,
    fetchPopularHitsPage,
    compactSerializeSong,
    hydrateCompactSong,
    loadOnlineSongPackage,
    fetchUltraStarOpenSongs,
    loadUltraStarGithubSong,
    extractSpotifyPlaylistTracks,
    matchPlaylistToEncore,
    loadLocalFiles,
    stripRichTags,
    formatDurationMs,
    makeFallbackArt
  };
})();
