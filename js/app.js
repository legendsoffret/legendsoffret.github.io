/* ==========================================================================
   WEB HERO — Main Application Controller
   Coordinates Online Chorus Encore Song Browser, Built-in Setlist, Local Drop,
   Song Setup & Modifiers, Calibration Wizard, Gameplay & High Score Persistence
   ========================================================================== */

(function () {
  'use strict';

  const SETTINGS_KEY = 'webhero_settings_v3';
  const SCORES_KEY = 'webhero_scores_v1';
  const SPOTIFY_CACHE_KEY = 'webhero_spotify_fret_v1';
  const SPOTIFY_LIB_KEY = 'webhero_spotify_library_v2';

  const settings = {
    audioOffsetMs: 0,
    calibV2: true,
    masterVol: 85,
    sfxVol: 65,
    spVol: 35,
    uiVol: 60,
    noteSpeed: 7,
    neckTheme: 'rosewood',
    muteOnMiss: true,
    autoSp: false,
    showTimingMs: false,
    showStageBg: true,
    noFail: true,
    leftyFlip: false
  };

  let highScores = {}; // { `${md5}_${instrument}_${difficulty}`: { score, stars, pct, fc } }

  // Library state
  let activeTab = 'online'; // 'online' | 'spotify' | 'builtin' | 'local'
  let currentQuery = '';
  let currentPage = 1;
  let onlineReqSeq = 0;
  let currentSongs = [];
  let savedSpotifyPlaylists = []; // [{ id, title, url, songs }]
  let activeSpotifyId = '';
  let spotifySongs = [];
  let spotifyPlaylistTitle = '';
  let spotifyAbort = null;
  let selectedSong = null;
  let loadedPackage = null; // Unpacked package when already loaded for selectedSong
  let isStreaming = false;

  // Sample-accurate Visual + Audio Calibration wizard state
  let calibActive = false;
  let calibExpectedTimes = [];
  let calibTapOffsets = [];
  let calibRafId = null;
  let calibBeatPerfTimes = [];

  function loadPersistedState() {
    try {
      const rawSet = localStorage.getItem(SETTINGS_KEY);
      if (rawSet) {
        const parsed = JSON.parse(rawSet);
        // Reset legacy v1 tap-calibrator double-counted hardware latency offset once so visuals align 1:1!
        if (!parsed.calibV2) {
          parsed.audioOffsetMs = 0;
          parsed.calibV2 = true;
        }
        Object.assign(settings, parsed);
        saveSettings();
      }
    } catch (_) {}

    try {
      const rawScores = localStorage.getItem(SCORES_KEY);
      if (rawScores) highScores = JSON.parse(rawScores) || {};
    } catch (_) {}

    try {
      const rawLib = localStorage.getItem(SPOTIFY_LIB_KEY);
      if (rawLib) {
        const parsed = JSON.parse(rawLib);
        if (Array.isArray(parsed?.playlists)) {
          savedSpotifyPlaylists = parsed.playlists
            .filter((p) => p && Array.isArray(p.songs))
            .map((p) => ({
              id: p.id || ('pl_' + Math.random().toString(36).slice(2, 8)),
              title: p.title || 'Saved Spotify Setlist',
              url: p.url || '',
              songs: p.songs.map((s) => window.SngLoader.hydrateCompactSong(s)).filter(Boolean)
            }));
          activeSpotifyId = parsed.activeId || savedSpotifyPlaylists[0]?.id || '';
        }
      } else {
        // Migrate legacy v1 single-playlist cache cleanly
        const rawSp = localStorage.getItem(SPOTIFY_CACHE_KEY);
        if (rawSp) {
          const sp = JSON.parse(rawSp);
          if (Array.isArray(sp?.songs) && sp.songs.length) {
            const hyd = sp.songs.map((s) => window.SngLoader.hydrateCompactSong(s)).filter(Boolean);
            const migId = 'migrated_v1';
            savedSpotifyPlaylists = [{
              id: migId,
              title: sp.title || 'Saved Spotify Setlist',
              url: '',
              songs: hyd
            }];
            activeSpotifyId = migId;
            saveSpotifyLibrary();
          }
        }
      }
      const activePl = savedSpotifyPlaylists.find((p) => p.id === activeSpotifyId) || savedSpotifyPlaylists[0];
      if (activePl) {
        activeSpotifyId = activePl.id;
        spotifySongs = activePl.songs;
        spotifyPlaylistTitle = activePl.title;
      }
    } catch (_) {}
  }

  function saveSpotifyLibrary() {
    try {
      const compactPlaylists = savedSpotifyPlaylists.slice(0, 8).map((p) => ({
        id: p.id,
        title: p.title,
        url: p.url || '',
        songs: (p.songs || []).slice(0, 1500).map((s) => window.SngLoader.compactSerializeSong(s)).filter(Boolean)
      }));
      localStorage.setItem(SPOTIFY_LIB_KEY, JSON.stringify({
        activeId: activeSpotifyId,
        playlists: compactPlaylists
      }));
    } catch (err) {
      console.warn('Could not persist Spotify library:', err);
    }
  }

  function makeSpotifyPlaylistId(rawInput, title) {
    const m = String(rawInput || '').match(/(?:playlist|album)[/:]([A-Za-z0-9]+)/i);
    if (m) return 'sp_' + m[1];
    const clean = String(title || 'custom').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
    return 'txt_' + (clean || 'custom');
  }

  function upsertSpotifyPlaylist(id, title, url, songs) {
    const existingIdx = savedSpotifyPlaylists.findIndex((p) => p.id === id);
    const entry = { id, title: title || 'Spotify Setlist', url: url || '', songs };
    if (existingIdx >= 0) {
      savedSpotifyPlaylists.splice(existingIdx, 1);
    }
    savedSpotifyPlaylists.unshift(entry);
    if (savedSpotifyPlaylists.length > 8) savedSpotifyPlaylists.length = 8;
    activeSpotifyId = id;
    saveSpotifyLibrary();
  }

  function syncSpotifyMetaUI() {
    const tabCnt = document.getElementById('spotify-tab-count');
    if (tabCnt) tabCnt.textContent = spotifySongs.length > 0 ? `(${spotifySongs.length})` : '';

    const savedRow = document.getElementById('spotify-saved-row');
    const savedSel = document.getElementById('spotify-saved-select');
    const filterBox = document.getElementById('spotify-filter-row');

    if (savedRow && savedSel) {
      savedRow.classList.toggle('hidden', savedSpotifyPlaylists.length === 0);
      savedSel.innerHTML = savedSpotifyPlaylists
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title.toUpperCase())} (${p.songs.length} CHARTS)</option>`)
        .join('');
      if (activeSpotifyId && savedSpotifyPlaylists.some((p) => p.id === activeSpotifyId)) {
        savedSel.value = activeSpotifyId;
      }
    }

    if (filterBox) {
      filterBox.classList.toggle('hidden', spotifySongs.length === 0);
    }

    const activePl = savedSpotifyPlaylists.find((p) => p.id === activeSpotifyId);
    const urlIn = document.getElementById('spotify-url-input');
    if (urlIn && activePl?.url && !urlIn.value.trim()) {
      urlIn.value = activePl.url;
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function saveHighScore(summary) {
    const key = `${summary.songMeta.md5}_${summary.instrument}_${summary.difficulty}`;
    const prev = highScores[key];
    if (!prev || summary.score > prev.score) {
      highScores[key] = {
        name: summary.songMeta.name,
        artist: summary.songMeta.artist,
        instrument: summary.instrument,
        difficulty: summary.difficulty,
        score: summary.score,
        stars: summary.stars,
        pct: Math.round(summary.pct * 10) / 10,
        fc: Boolean(summary.isFullCombo || prev?.fc),
        ts: Date.now()
      };
      try {
        localStorage.setItem(SCORES_KEY, JSON.stringify(highScores));
      } catch (_) {}
    }
  }

  function getBestScoreForSong(md5) {
    let best = null;
    const prefix = `${md5}_`;
    for (const [k, v] of Object.entries(highScores)) {
      if (k.startsWith(prefix) && (!best || v.score > best.score)) {
        best = v;
      }
    }
    return best;
  }

  /* ==================== SCREEN NAVIGATION ==================== */

  function showScreen(screenId) {
    if (screenId === 'screen-game' && document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    for (const el of document.querySelectorAll('.screen')) {
      el.classList.toggle('active', el.id === screenId);
    }
    const topBar = document.getElementById('top-bar');
    if (topBar) {
      topBar.classList.toggle('hidden', screenId === 'screen-game');
    }
    if (screenId !== 'screen-game') {
      updateBackdropImage(selectedSong?.albumArtUrl || null);
    }
    if (window.Stage3D) {
      window.Stage3D.setStageVisible(screenId === 'screen-game');
    }
  }

  function updateBackdropImage(url) {
    const bgEl = document.getElementById('song-bg-image');
    if (!bgEl) return;
    if (settings.showStageBg && url && !url.startsWith('data:image/svg')) {
      bgEl.style.backgroundImage = `url("${url}")`;
      bgEl.classList.add('visible');
    } else {
      bgEl.classList.remove('visible');
    }
  }

  /* ==================== LIBRARY TABS & ONLINE SEARCH ==================== */

  function switchLibraryTab(tab) {
    activeTab = tab;
    document.getElementById('tab-online').classList.toggle('active', tab === 'online');
    document.getElementById('tab-spotify').classList.toggle('active', tab === 'spotify');
    document.getElementById('tab-builtin').classList.toggle('active', tab === 'builtin');
    document.getElementById('tab-local').classList.toggle('active', tab === 'local');

    document.getElementById('panel-online-controls').classList.toggle('hidden', tab !== 'online');
    document.getElementById('panel-spotify').classList.toggle('hidden', tab !== 'spotify');
    document.getElementById('panel-local-drop').classList.toggle('hidden', tab !== 'local');
    document.getElementById('pagination-bar').classList.toggle('hidden', tab !== 'online');

    if (tab === 'online') {
      fetchOnlinePage(currentPage);
    } else if (tab === 'spotify') {
      const st = document.getElementById('song-list-status');
      syncSpotifyMetaUI();
      currentSongs = getFilteredSpotifySongs();
      renderSongList(currentSongs);
      if (spotifySongs.length) {
        if (!currentSongs.length) {
          st.textContent = 'NO SONGS IN THIS PLAYLIST MATCHED THAT DIFFICULTY FILTER — TRY "ANY DIFF" OR "ALL TIERS".';
          st.classList.remove('hidden');
        } else {
          st.classList.add('hidden');
          if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
            if (currentSongs[0]) selectSongItem(currentSongs[0]);
          }
        }
      } else {
        st.textContent = 'PASTE ANY PUBLIC SPOTIFY PLAYLIST LINK ABOVE (EVEN 1,000+ SONG PLAYLISTS!) — MATCHES ALL TRACKS WITH ZERO DOWNLOAD UNTIL YOU PRESS HIT THE STAGE.';
        st.classList.remove('hidden');
      }
    } else if (tab === 'builtin') {
      document.getElementById('song-list-status').classList.add('hidden');
      currentSongs = window.AudioEngine.getBuiltinSongs();
      renderSongList(currentSongs);
      if (currentSongs.length) selectSongItem(currentSongs[0]);
    } else if (tab === 'local') {
      const localExisting = currentSongs.filter((s) => s.source === 'local');
      renderSongList(localExisting);
      const st = document.getElementById('song-list-status');
      if (!localExisting.length) {
        st.textContent = 'Drop a .sng file or chart + audio folder above to play local files directly in browser memory.';
        st.classList.remove('hidden');
      } else {
        st.classList.add('hidden');
      }
    }
  }

  async function fetchOnlinePage(page = 1) {
    currentPage = Math.max(1, page);
    const reqId = ++onlineReqSeq;
    const listEl = document.getElementById('song-list');
    const statusEl = document.getElementById('song-list-status');
    const searchField = document.getElementById('filter-field')?.value || 'any';
    const sortMode = document.getElementById('filter-sort')?.value || 'newest';
    const instrument = document.getElementById('filter-instrument').value;
    const difficulty = document.getElementById('filter-difficulty').value;

    listEl.innerHTML = '';
    statusEl.textContent = sortMode === 'popular'
      ? 'LOADING MOST DOWNLOADED HALL-OF-FAME CHARTS...'
      : 'LOADING SETLIST FROM CHORUS ENCORE...';
    statusEl.classList.remove('hidden');

    try {
      const res = await window.SngLoader.searchOnlineSongs({
        query: currentQuery,
        searchField,
        sortMode,
        page: currentPage,
        instrument,
        difficulty
      });

      // Prevent late-resolving responses from overwriting another tab!
      if (activeTab !== 'online' || reqId !== onlineReqSeq) return;

      const badge = document.getElementById('online-count-badge');
      if (badge && sortMode !== 'popular' && !currentQuery && res.found) {
        badge.textContent = Number(res.found).toLocaleString();
      }

      const labelTag = sortMode === 'popular' ? 'TOP 100 HITS' : 'CHARTS';
      document.getElementById('lbl-page-info').textContent =
        `PAGE ${currentPage} // ${Number(res.found || 0).toLocaleString()} ${labelTag}`;
      document.getElementById('btn-prev-page').disabled = currentPage <= 1;
      document.getElementById('btn-next-page').disabled = sortMode === 'popular'
        ? (currentPage * 25 >= Number(res.found || 0))
        : res.songs.length === 0;

      currentSongs = res.songs;
      if (!currentSongs.length) {
        statusEl.textContent = 'No charts matched your search. Try another artist, song, or difficulty filter.';
        return;
      }

      statusEl.classList.add('hidden');
      renderSongList(currentSongs);

      // Auto-select first result if nothing selected yet
      if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
        selectSongItem(currentSongs[0]);
      } else {
        highlightSelectedRow();
      }
    } catch (err) {
      if (activeTab !== 'online' || reqId !== onlineReqSeq) return;
      console.error(err);
      statusEl.innerHTML = `COULD NOT REACH CHORUS ENCORE (<code>api.enchor.us</code>): ${escapeHtml(err.message)}.<br/>SWITCH TO THE <strong>HOUSE SETLIST</strong> TAB TO PLAY OFFLINE.`;
    }
  }

  function buildSongRowElement(song) {
    const row = document.createElement('div');
    row.className = 'song-row' + (selectedSong && selectedSong.id === song.id ? ' selected' : '');
    row.dataset.songId = song.id;

    const img = document.createElement('img');
    img.className = 'song-thumb';
    img.loading = 'lazy';
    img.src = song.albumArtUrl;
    img.alt = '';
    img.onerror = () => { img.src = song.fallbackArtUrl; };

    const metaDiv = document.createElement('div');
    metaDiv.className = 'song-main-meta';
    const maxNps = getSongMaxNps(song);
    const rankHtml = song.popularRank ? `<span class="top-rank-tag">TOP #${song.popularRank}</span>` : '';
    metaDiv.innerHTML = `
      <div class="song-row-title">${escapeHtml(song.name)}</div>
      <div class="song-row-artist">${escapeHtml(song.artist)}</div>
      <div class="song-row-sub">
        ${rankHtml}
        <span>CHARTER: ${escapeHtml(song.charter)}</span>
        <span>TIME: ${escapeHtml(song.lengthFormatted || '—')}</span>
        ${maxNps ? `<span>PEAK: ${maxNps} NPS</span>` : ''}
      </div>
    `;

    const rightDiv = document.createElement('div');
    rightDiv.className = 'song-right-meta';
    const tierHtml = formatDifficultyTierHtml(song.diffGuitar);
    const best = getBestScoreForSong(song.md5);
    rightDiv.innerHTML = `
      <span class="skull-tier">${tierHtml}</span>
      ${best ? `<span class="pb-mini-badge">${best.fc ? 'FC ' : best.stars + '* '}${best.pct}%</span>` : ''}
    `;

    row.append(img, metaDiv, rightDiv);
    row.addEventListener('click', () => selectSongItem(song));
    row.addEventListener('dblclick', () => {
      selectSongItem(song);
      handlePlaySelectedSong();
    });
    return row;
  }

  function renderSongList(songs) {
    const listEl = document.getElementById('song-list');
    listEl.innerHTML = '';
    for (const song of songs) {
      listEl.appendChild(buildSongRowElement(song));
    }
  }

  /**
   * Append newly matched Spotify rows in-place without resetting scroll position!
   */
  function syncSongListIncremental(songs) {
    const listEl = document.getElementById('song-list');
    const existingIds = new Set(Array.from(listEl.children).map((el) => el.dataset.songId));
    for (const song of songs) {
      if (!existingIds.has(song.id)) {
        listEl.appendChild(buildSongRowElement(song));
      }
    }
  }

  function getSongEffectiveTier(song, inst) {
    const diffMap = {
      guitar: song.diffGuitar,
      bass: song.diffBass,
      rhythm: song.diffRhythm,
      keys: song.diffKeys
    };
    const d = diffMap[inst];
    if (typeof d === 'number' && d >= 0) return d;
    const npsArr = song.notesData?.maxNps || [];
    const hit = npsArr.find((x) => x.instrument === inst) || npsArr[0];
    if (hit && hit.nps > 0) {
      if (hit.nps < 4.5) return 1.5;
      if (hit.nps < 7.5) return 3.2;
      if (hit.nps < 10.5) return 4.4;
      return 5.5;
    }
    return 3.0;
  }

  function hasSpotifyFiltersActive() {
    const q = (document.getElementById('spotify-filter-input')?.value || '').trim();
    const inst = document.getElementById('spotify-filter-inst')?.value || 'guitar';
    const diff = document.getElementById('spotify-filter-diff')?.value || '';
    const tier = document.getElementById('spotify-filter-tier')?.value || 'all';
    return Boolean(q || diff || inst !== 'guitar' || tier !== 'all');
  }

  function getFilteredSpotifySongs() {
    const q = (document.getElementById('spotify-filter-input')?.value || '').trim().toLowerCase();
    const inst = document.getElementById('spotify-filter-inst')?.value || 'guitar';
    const diff = document.getElementById('spotify-filter-diff')?.value || '';
    const tier = document.getElementById('spotify-filter-tier')?.value || 'all';

    let list = spotifySongs.filter((s) => {
      if (q) {
        const hit =
          s.name.toLowerCase().includes(q) ||
          s.artist.toLowerCase().includes(q) ||
          (s.album || '').toLowerCase().includes(q) ||
          (s.charter || '').toLowerCase().includes(q);
        if (!hit) return false;
      }

      const ncs = s.notesData?.noteCounts || [];
      if (ncs.length > 0) {
        if (!ncs.some((nc) => nc.instrument === inst && nc.count > 0)) return false;
        if (diff && !ncs.some((nc) => nc.instrument === inst && nc.difficulty === diff && nc.count > 0)) {
          return false;
        }
      }

      const eff = getSongEffectiveTier(s, inst);
      if (tier === 'chill' && eff > 2.4) return false;
      if (tier === 'mid' && (eff <= 2.4 || eff > 4.5)) return false;
      if (tier === 'shred' && eff <= 4.5) return false;
      return true;
    });

    if (tier === 'sort_easy') {
      list = [...list].sort((a, b) => getSongEffectiveTier(a, inst) - getSongEffectiveTier(b, inst));
    } else if (tier === 'sort_hard') {
      list = [...list].sort((a, b) => getSongEffectiveTier(b, inst) - getSongEffectiveTier(a, inst));
    }

    const cntEl = document.getElementById('spotify-showing-count');
    if (cntEl) {
      cntEl.textContent = spotifySongs.length
        ? (list.length === spotifySongs.length
            ? `${spotifySongs.length} CHARTS`
            : `SHOWING ${list.length} / ${spotifySongs.length}`)
        : '';
    }
    return list;
  }

  function highlightSelectedRow() {
    for (const el of document.querySelectorAll('.song-row')) {
      el.classList.toggle('selected', Boolean(selectedSong && el.dataset.songId === selectedSong.id));
    }
  }

  function selectSongItem(song) {
    selectedSong = song;
    if (loadedPackage && loadedPackage.songMeta.md5 !== song.md5) {
      loadedPackage = null;
    }
    highlightSelectedRow();

    document.getElementById('inspector-empty').classList.add('hidden');
    document.getElementById('inspector-content').classList.remove('hidden');

    const artEl = document.getElementById('insp-art');
    artEl.src = song.albumArtUrl;
    artEl.onerror = () => { artEl.src = song.fallbackArtUrl; };

    document.getElementById('insp-length').textContent = song.lengthFormatted || '—';
    document.getElementById('insp-title').textContent = song.name;
    document.getElementById('insp-artist').textContent = song.artist;
    document.getElementById('insp-album').textContent = song.album || '—';
    document.getElementById('insp-charter').textContent = song.charter || '—';
    document.getElementById('insp-year').textContent = song.year || '—';
    document.getElementById('insp-genre').textContent = song.genre || 'Rock';

    updateBackdropImage(song.albumArtUrl);

    // Populate chart feature badges
    const badgesEl = document.getElementById('insp-badges');
    const tags = [];
    if (song.source === 'online') tags.push('LIVE .SNG STREAM');
    if (song.source === 'builtin') tags.push('MULTI-STEM SYNTH');
    if (song.notesData) {
      if (song.notesData.hasTapNotes) tags.push('TAPS');
      if (song.notesData.hasOpenNotes) tags.push('OPEN NOTES');
      if (song.notesData.hasSoloSections) tags.push('SOLO');
      if (song.notesData.hasLyrics) tags.push('LYRICS');
    }
    badgesEl.innerHTML = tags.map((t) => `<span class="mini-tag">${t}</span>`).join('');

    // Personal best display
    const best = getBestScoreForSong(song.md5);
    const pbBox = document.getElementById('insp-pb-box');
    if (best) {
      pbBox.classList.remove('hidden');
      document.getElementById('insp-pb-val').textContent =
        `${best.score.toLocaleString()} (${best.fc ? 'FC' : best.stars + '*'} // ${best.pct}%)`;
    } else {
      pbBox.classList.add('hidden');
    }

    // Populate Instrument & Difficulty selectors from notesData (or already unpacked chart!)
    populateSetupDropdowns(song, loadedPackage?.parsedChart || null);
  }

  function populateSetupDropdowns(song, parsedChart) {
    const instSelect = document.getElementById('setup-instrument');
    const diffSelect = document.getElementById('setup-difficulty');
    const preferredInst = activeTab === 'spotify'
      ? (document.getElementById('spotify-filter-inst')?.value || 'guitar')
      : (document.getElementById('filter-instrument')?.value || 'guitar');
    const preferredDiff = activeTab === 'spotify'
      ? (document.getElementById('spotify-filter-diff')?.value || '')
      : (document.getElementById('filter-difficulty')?.value || '');

    let available = [];
    if (parsedChart && parsedChart.availableTracks.length) {
      available = parsedChart.availableTracks;
    } else if (song.notesData && Array.isArray(song.notesData.noteCounts)) {
      const byInst = {};
      const validInst = new Set(['guitar', 'bass', 'rhythm', 'keys', 'guitarcoop']);
      for (const nc of song.notesData.noteCounts) {
        if (!validInst.has(nc.instrument) || nc.count <= 0) continue;
        if (!byInst[nc.instrument]) byInst[nc.instrument] = [];
        byInst[nc.instrument].push({
          id: nc.difficulty,
          label: `${capitalize(nc.difficulty)} (${nc.count.toLocaleString()} notes)`,
          noteCount: nc.count
        });
      }
      const orderDiff = ['expert', 'hard', 'medium', 'easy'];
      available = Object.keys(byInst).map((inst) => ({
        id: inst,
        label: window.ChartParser.INSTRUMENT_LABELS[inst] || inst,
        difficulties: byInst[inst].sort((a, b) => orderDiff.indexOf(a.id) - orderDiff.indexOf(b.id))
      }));
    }

    if (!available.length) {
      available = [{
        id: 'guitar',
        label: 'LEAD GUITAR',
        difficulties: [
          { id: 'expert', label: 'EXPERT' },
          { id: 'hard', label: 'HARD' },
          { id: 'medium', label: 'MEDIUM' },
          { id: 'easy', label: 'EASY' }
        ]
      }];
    }

    instSelect.innerHTML = available
      .map((a) => `<option value="${a.id}">${a.label}</option>`)
      .join('');

    if (available.some((a) => a.id === preferredInst)) {
      instSelect.value = preferredInst;
    }

    const syncDiffOptions = () => {
      const cur = available.find((a) => a.id === instSelect.value) || available[0];
      const prevDiff = preferredDiff || diffSelect.value || 'expert';
      diffSelect.innerHTML = cur.difficulties
        .map((d) => `<option value="${d.id}">${d.noteCount ? `${capitalize(d.id)} (${d.noteCount.toLocaleString()} notes)` : d.label}</option>`)
        .join('');
      if (cur.difficulties.some((d) => d.id === prevDiff)) {
        diffSelect.value = prevDiff;
      }
    };

    instSelect.onchange = syncDiffOptions;
    syncDiffOptions();
  }

  /* ==================== STREAMING & STARTING GAMEPLAY ==================== */

  async function handlePlaySelectedSong() {
    if (!selectedSong || isStreaming) return;
    isStreaming = true;

    const playBtn = document.getElementById('btn-play-song');
    const progBox = document.getElementById('stream-progress-box');
    const stageTxt = document.getElementById('stream-stage-text');
    const pctTxt = document.getElementById('stream-pct-text');
    const barFill = document.getElementById('stream-bar-fill');

    playBtn.disabled = true;
    progBox.classList.remove('hidden');

    const updateProgress = (msg, pct) => {
      stageTxt.textContent = msg;
      pctTxt.textContent = `${pct}%`;
      barFill.style.width = `${pct}%`;
    };

    try {
      window.AudioEngine.ensureContext();

      let pkg = loadedPackage;
      if (!pkg || pkg.songMeta.md5 !== selectedSong.md5) {
        if (selectedSong.source === 'builtin') {
          updateProgress('Synthesizing multi-stem rock audio...', 45);
          pkg = window.AudioEngine.buildBuiltinSongPackage(selectedSong.id);
        } else if (selectedSong.source === 'online') {
          pkg = await window.SngLoader.loadOnlineSongPackage(selectedSong, updateProgress);
        }
        loadedPackage = pkg;
      }

      if (!pkg || !pkg.parsedChart.availableTracks.length) {
        throw new Error('This song package contains no playable 5-fret guitar/bass/keys tracks.');
      }

      // Ensure chosen instrument & difficulty exist in the parsed chart (fallback gracefully if needed)
      let chosenInst = document.getElementById('setup-instrument').value;
      let chosenDiff = document.getElementById('setup-difficulty').value;
      if (!pkg.parsedChart.tracks[chosenInst]) {
        chosenInst = pkg.parsedChart.availableTracks[0].id;
      }
      if (!pkg.parsedChart.tracks[chosenInst][chosenDiff]) {
        const avail = pkg.parsedChart.availableTracks.find((t) => t.id === chosenInst);
        chosenDiff = avail.difficulties[0].id;
      }

      updateProgress('Decoding multi-track WebAudio stems...', 97);
      const fallbackSec = (selectedSong.songLengthMs || 120000) / 1000;
      await window.AudioEngine.prepareSongAudio(pkg.audioFiles, pkg.preDecodedStems, fallbackSec);

      updateProgress('Launching highway!', 100);
      updateBackdropImage(pkg.backgroundUrl || selectedSong.albumArtUrl);

      const songSpeed = (Number(document.getElementById('setup-speed').value) || 100) / 100;
      const noteSpeed = Number(document.getElementById('setup-notespeed').value) || settings.noteSpeed;
      const modifier = document.getElementById('setup-modifier').value || 'normal';
      const noFail = document.getElementById('chk-no-fail').checked;
      const leftyFlip = document.getElementById('chk-lefty-flip').checked;

      settings.noteSpeed = noteSpeed;
      settings.noFail = noFail;
      settings.leftyFlip = leftyFlip;
      saveSettings();

      showScreen('screen-game');

      window.Gameplay.startSession({
        songMeta: pkg.songMeta,
        parsedChart: pkg.parsedChart,
        instrument: chosenInst,
        difficulty: chosenDiff,
        modifier,
        songSpeed,
        noteSpeed,
        noFail,
        leftyFlip,
        getAudioOffsetMs: () => settings.audioOffsetMs,
        getAutoSp: () => settings.autoSp,
        getShowTimingMs: () => settings.showTimingMs,
        getNeckTheme: () => settings.neckTheme
      });
    } catch (err) {
      console.error(err);
      stageTxt.textContent = `ERROR: ${err.message}`;
      pctTxt.textContent = 'ERR';
    } finally {
      isStreaming = false;
      playBtn.disabled = false;
      setTimeout(() => {
        if (!isStreaming && !window.Gameplay.isActive()) {
          // Keep error visible if failed, hide if started
        } else if (window.Gameplay.isActive()) {
          progBox.classList.add('hidden');
        }
      }, 400);
    }
  }

  /* ==================== POST-SONG RESULTS ==================== */

  function handleSongCompleted(summary) {
    saveHighScore(summary);
    showScreen('screen-results');

    document.getElementById('res-fc-banner').classList.toggle('hidden', !summary.isFullCombo);
    document.getElementById('res-title').textContent = summary.songMeta.name;
    document.getElementById('res-artist').textContent =
      `${summary.songMeta.artist} • ${capitalize(summary.difficulty)} ${capitalize(summary.instrument)}`;

    document.getElementById('res-stars').textContent =
      summary.stars >= 6 ? `★ × ${summary.stars}` : ('★'.repeat(summary.stars) + '☆'.repeat(Math.max(0, 5 - summary.stars)));
    document.getElementById('res-score').textContent = summary.score.toLocaleString();
    document.getElementById('res-pct').textContent = `${summary.pct.toFixed(1)}%`;

    document.getElementById('res-notes-hit').textContent =
      `${summary.notesHit.toLocaleString()} / ${summary.totalNotes.toLocaleString()}`;
    document.getElementById('res-best-streak').textContent = summary.bestStreak.toLocaleString();
    document.getElementById('res-overstrums').textContent = String(summary.overstrums);
    document.getElementById('res-avg-timing').textContent =
      `${summary.avgTimingMs > 0 ? '+' : ''}${summary.avgTimingMs} ms`;
    document.getElementById('res-sp-phrases').textContent =
      `${summary.spPhrasesEarned} / ${summary.spPhrasesTotal}`;
    document.getElementById('res-speed').textContent = `${Math.round(summary.songSpeed * 100)}%`;

    const secList = document.getElementById('res-sections-list');
    secList.innerHTML = summary.sections
      .map((s) => `<div class="res-sec-pill">
        <span>${escapeHtml(s.name)}</span>
        <strong style="color:${s.pct === 100 ? '#36ff7a' : '#ffc837'}">${s.pct}%</strong>
      </div>`)
      .join('');

    // Refresh song rows so PB badge updates
    if (currentSongs.length) renderSongList(currentSongs);
  }

  /* ==================== SAMPLE-ACCURATE VISUAL + AUDIO CALIBRATION WIZARD ==================== */

  function startCalibrationWizard() {
    if (calibActive) {
      stopCalibrationWizard('Cancelled.');
      return;
    }
    const audioCtx = window.AudioEngine.ensureContext();
    calibActive = true;
    calibExpectedTimes = [];
    calibTapOffsets = [];
    calibBeatPerfTimes = [];

    const btn = document.getElementById('btn-calib-tap');
    const status = document.getElementById('calib-status-text');
    const gemEl = document.getElementById('calib-visual-gem');
    const zoneEl = document.getElementById('calib-target-zone');
    btn.textContent = 'STOP CALIBRATOR';
    status.textContent = 'WATCH GEM & LISTEN: WAIT 4 CLICKS, TAP SPACE ON BEATS 5-12';

    const beatSec = 0.5; // 120 BPM
    const totalBeats = 12;
    const baseCtx = audioCtx.currentTime + 0.35;
    const basePerf = performance.now() + 350;
    // AudioEngine.getSongTime() ALREADY subtracts getHardwareLatencyMs()!
    // Include hwMs in expected physical sound arrival so we NEVER double-subtract hardware latency!
    const hwMs = window.AudioEngine.getHardwareLatencyMs ? window.AudioEngine.getHardwareLatencyMs() : 28;
    const kbScanGraceMs = 14;

    for (let step = 0; step < totalBeats; step++) {
      const clickCtx = baseCtx + step * beatSec;
      window.AudioEngine.playCalibrationTick(step % 4 === 0, clickCtx);
      const heardPerf = basePerf + step * beatSec * 1000 + hwMs;
      calibBeatPerfTimes.push(heardPerf);
      if (step >= 4) {
        calibExpectedTimes.push(heardPerf + kbScanGraceMs);
      }
    }

    const animateCalibBar = () => {
      if (!calibActive) return;
      const now = performance.now();
      const firstBeat = calibBeatPerfTimes[0];
      const elapsedBeats = (now - firstBeat) / (beatSec * 1000);
      const beatIdx = Math.floor(elapsedBeats + 0.5);

      if (beatIdx >= 4 && beatIdx < 12) {
        status.textContent = `TAP SPACE WITH THE BEAT! (${Math.min(8, beatIdx - 3)} / 8)`;
      }

      // Move visual preview gem across track so it crosses target zone (82% width) right on each heard click + current offset!
      const frac = ((elapsedBeats % 1) + 1) % 1; // 0.0 = exact beat!
      // Map phase [-0.75 .. +0.25] -> x [4% .. 100%] so phase 0.0 lands right at 82% (target zone)!
      const shiftedPhase = ((frac + 0.75) % 1);
      if (gemEl) {
        gemEl.style.left = `${(4 + shiftedPhase * 96).toFixed(1)}%`;
      }
      if (zoneEl) {
        zoneEl.classList.toggle('flash', frac < 0.09 || frac > 0.93);
      }

      if (now > calibBeatPerfTimes[totalBeats - 1] + 420) {
        finishCalibrationWizard();
        return;
      }
      calibRafId = requestAnimationFrame(animateCalibBar);
    };
    calibRafId = requestAnimationFrame(animateCalibBar);
  }

  function handleCalibrationKeyTap(e) {
    if (!calibActive || calibExpectedTimes.length === 0) return;
    if (e.repeat || e.code === 'Escape') return;
    const now = performance.now();
    // Match tap to closest expected beat 5..12
    let bestDiff = Infinity;
    for (const exp of calibExpectedTimes) {
      const d = now - exp;
      if (Math.abs(d) < Math.abs(bestDiff)) bestDiff = d;
    }
    if (Math.abs(bestDiff) <= 210) {
      calibTapOffsets.push(bestDiff);
    }
  }

  function finishCalibrationWizard() {
    if (calibRafId) cancelAnimationFrame(calibRafId);
    calibRafId = null;
    calibActive = false;

    const btn = document.getElementById('btn-calib-tap');
    const status = document.getElementById('calib-status-text');
    const zoneEl = document.getElementById('calib-target-zone');
    if (zoneEl) zoneEl.classList.remove('flash');
    btn.textContent = 'RUN 8-BEAT VISUAL + AUDIO CALIBRATOR';

    if (calibTapOffsets.length >= 3) {
      // Trim extreme outlier if >= 5 taps for rock-solid accuracy
      const sorted = [...calibTapOffsets].sort((a, b) => a - b);
      const trimmed = sorted.length >= 5 ? sorted.slice(1, -1) : sorted;
      const avg = Math.round(
        trimmed.reduce((a, b) => a + b, 0) / trimmed.length / 5
      ) * 5;
      const clamped = Math.max(-250, Math.min(250, avg));
      settings.audioOffsetMs = clamped;
      saveSettings();
      syncSettingsDOM();
      status.textContent = `VISUALS & AUDIO LOCKED AT ${clamped > 0 ? '+' : ''}${clamped} MS`;
    } else {
      status.textContent = 'TOO FEW TAPS — TAP SPACE ON BEATS 5-12.';
    }
  }

  function stopCalibrationWizard(msg = '') {
    if (calibRafId) cancelAnimationFrame(calibRafId);
    calibRafId = null;
    calibActive = false;
    const zoneEl = document.getElementById('calib-target-zone');
    if (zoneEl) zoneEl.classList.remove('flash');
    document.getElementById('btn-calib-tap').textContent = 'RUN 8-BEAT VISUAL + AUDIO CALIBRATOR';
    document.getElementById('calib-status-text').textContent = msg;
  }

  /* ==================== ZERO-DOWNLOAD SPOTIFY PLAYLIST BUILDER ==================== */

  async function runSpotifyPlaylistBuild(rawInput) {
    if (spotifyAbort) spotifyAbort.abort();
    spotifyAbort = new AbortController();
    const signal = spotifyAbort.signal;

    const progWrap = document.getElementById('spotify-progress-bar');
    const progTxt = document.getElementById('spotify-progress-text');
    const progFill = document.getElementById('spotify-progress-fill');
    const stopBtn = document.getElementById('btn-spotify-stop');
    const buildBtn = document.getElementById('btn-spotify-build');
    const filterIn = document.getElementById('spotify-filter-input');
    const st = document.getElementById('song-list-status');

    if (filterIn) filterIn.value = '';
    const spDiffSel = document.getElementById('spotify-filter-diff');
    if (spDiffSel) spDiffSel.value = '';
    const spTierSel = document.getElementById('spotify-filter-tier');
    if (spTierSel) spTierSel.value = 'all';

    spotifySongs = [];
    if (activeTab === 'spotify') {
      document.getElementById('song-list').innerHTML = '';
    }

    progWrap.classList.remove('hidden');
    stopBtn.classList.remove('hidden');
    buildBtn.disabled = true;
    progFill.style.width = '3%';

    const cleanedUrl = rawInput.includes('\n') ? '' : rawInput.trim();
    let plId = makeSpotifyPlaylistId(cleanedUrl, 'Spotify Setlist');

    try {
      const { playlistName, tracks } = await window.SngLoader.extractSpotifyPlaylistTracks(rawInput, (msg) => {
        progTxt.textContent = msg;
      });
      spotifyPlaylistTitle = playlistName;
      plId = makeSpotifyPlaylistId(cleanedUrl, playlistName);
      progTxt.textContent = `LOADED ALL ${tracks.length.toLocaleString()} TRACKS FROM "${playlistName.toUpperCase()}" — BULK-MATCHING ENCORE...`;

      const instrument = document.getElementById('spotify-filter-inst')?.value || document.getElementById('filter-instrument')?.value || 'guitar';
      await window.SngLoader.matchPlaylistToEncore(tracks, {
        vocalsOnly: false,
        instrument,
        signal,
        onBatchProgress: ({ matched, scanned, total, cooldownSec }) => {
          spotifySongs = matched;
          const pct = Math.round((scanned / Math.max(1, total)) * 100);
          progFill.style.width = `${pct}%`;
          const coolMsg = cooldownSec > 0
            ? ` • ENCORE API COOLDOWN ${cooldownSec}S (PLAY ANY MATCHED TRACK NOW!)`
            : '';
          progTxt.textContent = `${playlistName.toUpperCase()}: MATCHED ${matched.length} PLAYABLE CHARTS (${scanned}/${total} SCANNED)${coolMsg}`;

          upsertSpotifyPlaylist(plId, playlistName, cleanedUrl, spotifySongs);
          syncSpotifyMetaUI();

          if (activeTab === 'spotify' && matched.length > 0) {
            st.classList.add('hidden');
            const filtered = getFilteredSpotifySongs();
            currentSongs = filtered;
            if (hasSpotifyFiltersActive()) {
              renderSongList(filtered);
            } else {
              syncSongListIncremental(matched);
            }
            if (!selectedSong || !spotifySongs.some((s) => s.id === selectedSong.id)) {
              if (filtered[0]) selectSongItem(filtered[0]);
            }
          }
        }
      });

      upsertSpotifyPlaylist(plId, spotifyPlaylistTitle, cleanedUrl, spotifySongs);
      syncSpotifyMetaUI();

      // Cleanly hide the active loading bar once finished so it doesn't stay stuck open!
      if (!signal.aborted) {
        progWrap.classList.add('hidden');
      }

      if (activeTab === 'spotify') {
        currentSongs = getFilteredSpotifySongs();
        renderSongList(currentSongs);
        if (!spotifySongs.length) {
          st.textContent = 'NO MATCHING GUITAR CHARTS FOUND ON ENCORE FOR THOSE TRACKS — TRY A ROCK / POP / METAL PLAYLIST.';
          st.classList.remove('hidden');
        } else {
          st.classList.add('hidden');
          if (!selectedSong || !currentSongs.some((s) => s.id === selectedSong.id)) {
            if (currentSongs[0]) selectSongItem(currentSongs[0]);
          }
        }
      }
    } catch (err) {
      if (!signal.aborted) {
        progTxt.textContent = `SPOTIFY IMPORT ERROR: ${err.message}`;
      }
    } finally {
      stopBtn.classList.add('hidden');
      buildBtn.disabled = false;
    }
  }

  /* ==================== SETTINGS & UI EVENT WIRING ==================== */

  function syncSettingsDOM() {
    document.getElementById('opt-audio-offset').value = settings.audioOffsetMs;
    document.getElementById('val-audio-offset').textContent =
      `${settings.audioOffsetMs > 0 ? '+' : ''}${settings.audioOffsetMs} ms`;

    document.getElementById('opt-master-vol').value = settings.masterVol;
    document.getElementById('val-master-vol').textContent = `${settings.masterVol}%`;
    window.AudioEngine.setMasterVolume(settings.masterVol / 100);

    document.getElementById('opt-sfx-vol').value = settings.sfxVol;
    document.getElementById('val-sfx-vol').textContent = `${settings.sfxVol}%`;
    window.AudioEngine.setMissSfxVolume(settings.sfxVol / 100);

    document.getElementById('opt-sp-vol').value = settings.spVol;
    document.getElementById('val-sp-vol').textContent = `${settings.spVol}%`;
    window.AudioEngine.setSpSfxVolume(settings.spVol / 100);

    document.getElementById('opt-ui-vol').value = settings.uiVol;
    document.getElementById('val-ui-vol').textContent = `${settings.uiVol}%`;
    window.AudioEngine.setUiSfxVolume(settings.uiVol / 100);

    document.getElementById('opt-neck-theme').value = settings.neckTheme || 'rosewood';

    document.getElementById('opt-highway-speed').value = settings.noteSpeed;
    document.getElementById('val-highway-speed').textContent = String(settings.noteSpeed);
    document.getElementById('setup-notespeed').value = settings.noteSpeed;
    document.getElementById('lbl-note-speed').textContent = String(settings.noteSpeed);

    document.getElementById('opt-mute-on-miss').checked = settings.muteOnMiss;
    window.AudioEngine.setMuteOnMiss(settings.muteOnMiss);

    document.getElementById('opt-auto-sp').checked = settings.autoSp;
    document.getElementById('opt-show-fps').checked = settings.showTimingMs;
    document.getElementById('opt-stage-bg').checked = settings.showStageBg;

    document.getElementById('chk-no-fail').checked = settings.noFail;
    document.getElementById('chk-lefty-flip').checked = settings.leftyFlip;

    if (window.Stage3D) {
      const sOn = window.Stage3D.isEnabled();
      const sDim = window.Stage3D.getDimPct();
      const chkRig = document.getElementById('chk-3d-band');
      if (chkRig) chkRig.checked = sOn;
      const optChk = document.getElementById('opt-3d-band');
      if (optChk) optChk.checked = sOn;
      const optDim = document.getElementById('opt-3d-dim');
      if (optDim) optDim.value = sDim;
      const valDim = document.getElementById('val-3d-dim');
      if (valDim) valDim.textContent = `${sDim}%`;
      const pStat = document.getElementById('lbl-pause-3d-stat');
      if (pStat) pStat.textContent = sOn ? `PS2 3D BAND: ON (${window.Stage3D.getCameraOverride()})` : 'PS2 3D BAND: OFF';
      const hudBtn = document.getElementById('btn-hud-3dband');
      if (hudBtn) hudBtn.textContent = sOn ? `3D BAND: ON • ${window.Stage3D.getCurrentCameraLabel()}` : '3D BAND: OFF';
    }
  }

  function openControlsModal() {
    window.Controls.renderBindingsTable();
    document.getElementById('modal-controls').classList.remove('hidden');
  }

  function openScoresModal() {
    const box = document.getElementById('scores-list-box');
    const entries = Object.values(highScores)
      .filter((x) => x && typeof x.score === 'number')
      .sort((a, b) => b.score - a.score);

    if (!entries.length) {
      box.innerHTML = `<div class="song-list-status">NO TOUR RECORDS YET — COMPLETE A SONG TO POST YOUR FIRST HIGH SCORE.</div>`;
    } else {
      box.innerHTML = entries
        .map((rec) => `<div class="score-record-row">
          <div class="score-rec-left">
            <strong>${escapeHtml(rec.name || 'Custom Track')}</strong>
            <span>${escapeHtml(rec.artist || 'Artist')} • ${escapeHtml((rec.difficulty || 'expert').toUpperCase())} ${escapeHtml((rec.instrument || 'guitar').toUpperCase())}</span>
          </div>
          <div class="score-rec-right">
            <strong>${rec.score.toLocaleString()}</strong>
            <span>${rec.fc ? 'FC • ' : ''}${rec.stars}* • ${rec.pct}%</span>
          </div>
        </div>`)
        .join('');
    }
    document.getElementById('modal-scores').classList.remove('hidden');
  }

  function wireLobbyAudioFeedback() {
    const hoverSel = '.gh-slab, .amp-btn, .amp-switch-btn, .lib-tab, .preset-chip, .song-row, .gh-stamp-btn, .gh-small-btn, .bind-slot-btn';
    let lastHoveredEl = null;

    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest(hoverSel);
      if (target && target !== lastHoveredEl) {
        lastHoveredEl = target;
        window.AudioEngine.playUiHover();
      } else if (!target) {
        lastHoveredEl = null;
      }
    });

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button, .song-row, .brand-logo, .toggle-tag');
      if (!btn) return;
      if (btn.id === 'btn-play-song') {
        window.AudioEngine.playUiLaunch();
      } else if (btn.classList.contains('modal-close-btn') || btn.id === 'btn-home-logo' || btn.id === 'btn-pause-quit') {
        window.AudioEngine.playUiBack();
      } else {
        window.AudioEngine.playUiSelect();
      }
    });
  }

  function openSettingsModal() {
    syncSettingsDOM();
    document.getElementById('modal-settings').classList.remove('hidden');
  }

  function wireEvents() {
    // Top bar & Dual-Game Stage Hub
    document.getElementById('btn-home-logo').addEventListener('click', () => showScreen('screen-home'));
    document.getElementById('btn-stage-hub').addEventListener('click', () => showScreen('screen-hub'));
    document.getElementById('btn-hub-fret').addEventListener('click', () => showScreen('screen-home'));
    document.getElementById('btn-hub-fret').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showScreen('screen-home');
      }
    });
    document.getElementById('btn-control-mode-pill').addEventListener('click', () => {
      window.Controls.setGamepadMode(!window.Controls.isGamepadMode());
    });
    document.getElementById('btn-open-scores').addEventListener('click', openScoresModal);
    document.getElementById('btn-close-scores').addEventListener('click', () => {
      document.getElementById('modal-scores').classList.add('hidden');
    });
    document.getElementById('btn-done-scores').addEventListener('click', () => {
      document.getElementById('modal-scores').classList.add('hidden');
    });
    document.getElementById('btn-open-controls').addEventListener('click', openControlsModal);
    document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);

    document.getElementById('btn-menu-online').addEventListener('click', () => {
      showScreen('screen-library');
      switchLibraryTab('online');
    });
    document.getElementById('btn-menu-quickplay').addEventListener('click', () => {
      showScreen('screen-library');
      switchLibraryTab('builtin');
    });
    document.getElementById('btn-menu-controls').addEventListener('click', openControlsModal);
    document.getElementById('btn-menu-settings').addEventListener('click', openSettingsModal);

    // Library tabs
    document.getElementById('tab-online').addEventListener('click', () => switchLibraryTab('online'));
    document.getElementById('tab-spotify').addEventListener('click', () => switchLibraryTab('spotify'));
    document.getElementById('tab-builtin').addEventListener('click', () => switchLibraryTab('builtin'));
    document.getElementById('tab-local').addEventListener('click', () => switchLibraryTab('local'));

    // Spotify Playlist Setlist Builder
    document.getElementById('spotify-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById('spotify-url-input').value;
      if (val.trim()) runSpotifyPlaylistBuild(val);
    });
    document.getElementById('btn-spotify-stop').addEventListener('click', () => {
      if (spotifyAbort) spotifyAbort.abort();
    });
    document.getElementById('btn-spotify-paste-toggle').addEventListener('click', () => {
      document.getElementById('spotify-paste-wrap').classList.toggle('hidden');
    });
    document.getElementById('btn-spotify-paste-run').addEventListener('click', () => {
      const txt = document.getElementById('spotify-paste-area').value;
      if (txt.trim()) runSpotifyPlaylistBuild(txt);
    });
    const applySpotifyFilterUI = () => {
      if (activeTab !== 'spotify') return;
      const st = document.getElementById('song-list-status');
      currentSongs = getFilteredSpotifySongs();
      renderSongList(currentSongs);
      if (spotifySongs.length && !currentSongs.length) {
        st.textContent = 'NO SONGS IN THIS PLAYLIST MATCHED THAT DIFFICULTY FILTER — TRY "ANY DIFF" OR "ALL TIERS".';
        st.classList.remove('hidden');
      } else if (spotifySongs.length) {
        st.classList.add('hidden');
      }
    };

    document.getElementById('spotify-filter-input').addEventListener('input', applySpotifyFilterUI);
    document.getElementById('spotify-filter-inst').addEventListener('change', applySpotifyFilterUI);
    document.getElementById('spotify-filter-diff').addEventListener('change', applySpotifyFilterUI);
    document.getElementById('spotify-filter-tier').addEventListener('change', applySpotifyFilterUI);

    document.getElementById('spotify-saved-select').addEventListener('change', (e) => {
      const targetId = e.target.value;
      const found = savedSpotifyPlaylists.find((p) => p.id === targetId);
      if (!found) return;
      activeSpotifyId = found.id;
      spotifySongs = found.songs;
      spotifyPlaylistTitle = found.title;
      if (found.url) document.getElementById('spotify-url-input').value = found.url;
      saveSpotifyLibrary();
      syncSpotifyMetaUI();
      applySpotifyFilterUI();
      if (currentSongs[0]) selectSongItem(currentSongs[0]);
    });

    document.getElementById('btn-spotify-delete').addEventListener('click', () => {
      if (!activeSpotifyId) return;
      savedSpotifyPlaylists = savedSpotifyPlaylists.filter((p) => p.id !== activeSpotifyId);
      const nextPl = savedSpotifyPlaylists[0] || null;
      activeSpotifyId = nextPl ? nextPl.id : '';
      spotifySongs = nextPl ? nextPl.songs : [];
      spotifyPlaylistTitle = nextPl ? nextPl.title : '';
      document.getElementById('spotify-url-input').value = nextPl?.url || '';
      saveSpotifyLibrary();
      syncSpotifyMetaUI();
      switchLibraryTab('spotify');
    });

    for (const spChip of document.querySelectorAll('.spotify-preset-chip')) {
      spChip.addEventListener('click', () => {
        const url = spChip.dataset.spUrl;
        document.getElementById('spotify-url-input').value = url;
        runSpotifyPlaylistBuild(url);
      });
    }

    // Online Search & Quick Setlist Chips (Scoped strictly to #panel-online-controls!)
    document.getElementById('search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      currentQuery = document.getElementById('search-input').value;
      updateActivePresetChip(currentQuery);
      fetchOnlinePage(1);
    });
    document.getElementById('btn-clear-search').addEventListener('click', () => {
      document.getElementById('search-input').value = '';
      currentQuery = '';
      updateActivePresetChip('');
      fetchOnlinePage(1);
    });
    document.getElementById('filter-field').addEventListener('change', () => fetchOnlinePage(1));
    document.getElementById('filter-instrument').addEventListener('change', () => fetchOnlinePage(1));
    document.getElementById('filter-difficulty').addEventListener('change', () => fetchOnlinePage(1));
    document.getElementById('filter-sort').addEventListener('change', () => fetchOnlinePage(1));

    for (const chip of document.querySelectorAll('#panel-online-controls .preset-chip')) {
      chip.addEventListener('click', () => {
        const q = chip.dataset.query || '';
        document.getElementById('search-input').value = q;
        if (chip.dataset.field) {
          document.getElementById('filter-field').value = chip.dataset.field;
        }
        const sortEl = document.getElementById('filter-sort');
        if (sortEl) {
          if (chip.dataset.sort) sortEl.value = chip.dataset.sort;
          else if (!q) sortEl.value = 'newest';
        }
        currentQuery = q;
        for (const c of document.querySelectorAll('#panel-online-controls .preset-chip')) {
          c.classList.toggle('active', c === chip);
        }
        fetchOnlinePage(1);
      });
    }

    document.getElementById('btn-prev-page').addEventListener('click', () => {
      if (currentPage > 1) fetchOnlinePage(currentPage - 1);
    });
    document.getElementById('btn-next-page').addEventListener('click', () => {
      fetchOnlinePage(currentPage + 1);
    });

    // Local Drag & Drop
    const dz = document.getElementById('dropzone');
    const fileInput = document.getElementById('local-file-input');
    const handleFiles = async (fileList) => {
      try {
        const st = document.getElementById('song-list-status');
        st.textContent = 'Unpacking local chart in memory...';
        st.classList.remove('hidden');
        const pkg = await window.SngLoader.loadLocalFiles(fileList);
        st.classList.add('hidden');
        loadedPackage = pkg;
        currentSongs = [pkg.songMeta, ...currentSongs.filter((s) => s.source === 'local')];
        renderSongList(currentSongs);
        selectSongItem(pkg.songMeta);
        populateSetupDropdowns(pkg.songMeta, pkg.parsedChart);
      } catch (err) {
        const st = document.getElementById('song-list-status');
        st.textContent = `ERROR: ${err.message}`;
        st.classList.remove('hidden');
      }
    };
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.length) handleFiles(fileInput.files);
    });

    // Song Setup Controls
    document.getElementById('setup-speed').addEventListener('input', (e) => {
      document.getElementById('lbl-song-speed').textContent = `${e.target.value}%`;
    });
    document.getElementById('setup-notespeed').addEventListener('input', (e) => {
      document.getElementById('lbl-note-speed').textContent = e.target.value;
    });
    document.getElementById('chk-gamepad-mode').addEventListener('change', (e) => {
      window.Controls.setGamepadMode(e.target.checked);
    });
    document.getElementById('btn-play-song').addEventListener('click', handlePlaySelectedSong);

    // Pause & Fail Overlays
    const refreshPauseTimingStat = () => {
      const stats = window.Gameplay.getTimingStats ? window.Gameplay.getTimingStats() : { samples: 0, avgMs: 0 };
      const lbl = document.getElementById('lbl-pause-timing-stat');
      if (!lbl) return;
      const offStr = `${settings.audioOffsetMs > 0 ? '+' : ''}${settings.audioOffsetMs}ms`;
      if (stats.samples >= 5) {
        const dir = stats.avgMs < -6 ? 'EARLY' : (stats.avgMs > 6 ? 'LATE' : 'DEAD ON');
        lbl.textContent = `SYNC ${offStr} • AVG HIT: ${stats.avgMs > 0 ? '+' : ''}${stats.avgMs}ms (${dir})`;
      } else {
        lbl.textContent = `VISUAL SYNC OFFSET: ${offStr}`;
      }
    };
    document.getElementById('btn-hud-pause').addEventListener('click', () => {
      window.Gameplay.pause();
      refreshPauseTimingStat();
    });
    window.Controls.on('pause', () => setTimeout(refreshPauseTimingStat, 10));
    document.getElementById('btn-pause-autosync').addEventListener('click', () => {
      const stats = window.Gameplay.getTimingStats ? window.Gameplay.getTimingStats() : { samples: 0, avgMs: 0 };
      if (stats.samples >= 3) {
        // If avgMs is negative (player hits before gem reaches socket), decrease offset so gems arrive earlier in lockstep!
        const delta = Math.round(stats.avgMs / 5) * 5;
        settings.audioOffsetMs = Math.max(-250, Math.min(250, settings.audioOffsetMs + delta));
        saveSettings();
        syncSettingsDOM();
        document.getElementById('lbl-pause-timing-stat').textContent =
          `ALIGNED VISUALS TO ${settings.audioOffsetMs > 0 ? '+' : ''}${settings.audioOffsetMs}ms!`;
      } else {
        openSettingsModal();
      }
    });
    document.getElementById('btn-pause-resume').addEventListener('click', () => window.Gameplay.resume());
    document.getElementById('btn-pause-restart').addEventListener('click', () => window.Gameplay.restart());
    document.getElementById('btn-pause-jump').addEventListener('click', () => {
      const sec = Number(document.getElementById('pause-section-select').value || -2);
      window.Gameplay.jumpToPracticeSection(sec);
    });
    document.getElementById('btn-pause-controls').addEventListener('click', openControlsModal);
    document.getElementById('btn-pause-settings').addEventListener('click', openSettingsModal);
    document.getElementById('btn-pause-quit').addEventListener('click', () => {
      window.Gameplay.stopSession();
      document.getElementById('stream-progress-box').classList.add('hidden');
      showScreen('screen-library');
    });

    document.getElementById('btn-fail-retry').addEventListener('click', () => window.Gameplay.restart());
    document.getElementById('btn-fail-nofail').addEventListener('click', () => {
      settings.noFail = true;
      document.getElementById('chk-no-fail').checked = true;
      saveSettings();
      window.Gameplay.restart({ forceNoFail: true });
    });
    document.getElementById('btn-fail-quit').addEventListener('click', () => {
      window.Gameplay.stopSession();
      document.getElementById('stream-progress-box').classList.add('hidden');
      showScreen('screen-library');
    });

    // Results Screen buttons
    document.getElementById('btn-res-replay').addEventListener('click', () => {
      showScreen('screen-game');
      window.Gameplay.restart();
    });
    document.getElementById('btn-res-library').addEventListener('click', () => {
      document.getElementById('stream-progress-box').classList.add('hidden');
      showScreen('screen-library');
    });

    // Controls Modal
    document.getElementById('btn-close-controls').addEventListener('click', () => {
      document.getElementById('modal-controls').classList.add('hidden');
    });
    document.getElementById('btn-done-controls').addEventListener('click', () => {
      document.getElementById('modal-controls').classList.add('hidden');
    });
    document.getElementById('btn-reset-controls').addEventListener('click', () => {
      window.Controls.applyPreset('gh3_standard');
    });
    document.getElementById('modal-chk-gamepad-mode').addEventListener('change', (e) => {
      window.Controls.setGamepadMode(e.target.checked);
    });
    for (const btn of document.querySelectorAll('[data-bind-preset]')) {
      btn.addEventListener('click', () => window.Controls.applyPreset(btn.dataset.bindPreset));
    }

    // Settings & Calibration Modal
    const closeSettings = () => {
      stopCalibrationWizard();
      document.getElementById('modal-settings').classList.add('hidden');
    };
    document.getElementById('btn-close-settings').addEventListener('click', closeSettings);
    document.getElementById('btn-done-settings').addEventListener('click', closeSettings);

    document.getElementById('opt-audio-offset').addEventListener('input', (e) => {
      settings.audioOffsetMs = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-master-vol').addEventListener('input', (e) => {
      settings.masterVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-sfx-vol').addEventListener('input', (e) => {
      settings.sfxVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
      window.AudioEngine.playMissClack();
    });
    document.getElementById('opt-sp-vol').addEventListener('input', (e) => {
      settings.spVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-ui-vol').addEventListener('input', (e) => {
      settings.uiVol = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-neck-theme').addEventListener('change', (e) => {
      settings.neckTheme = e.target.value;
      saveSettings();
    });
    document.getElementById('opt-highway-speed').addEventListener('input', (e) => {
      settings.noteSpeed = Number(e.target.value);
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-mute-on-miss').addEventListener('change', (e) => {
      settings.muteOnMiss = e.target.checked;
      syncSettingsDOM();
      saveSettings();
    });
    document.getElementById('opt-auto-sp').addEventListener('change', (e) => {
      settings.autoSp = e.target.checked;
      saveSettings();
    });
    document.getElementById('opt-show-fps').addEventListener('change', (e) => {
      settings.showTimingMs = e.target.checked;
      saveSettings();
    });
    document.getElementById('opt-stage-bg').addEventListener('change', (e) => {
      settings.showStageBg = e.target.checked;
      saveSettings();
      updateBackdropImage(selectedSong?.albumArtUrl || null);
    });

    // PS2 3D Live Band Stage Controls (Rig + HUD + Pause + Settings + Unbound F8)
    const setStage3dEnabledUI = (val) => {
      if (!window.Stage3D) return;
      window.Stage3D.setEnabled(val);
      syncSettingsDOM();
    };
    document.getElementById('chk-3d-band')?.addEventListener('change', (e) => setStage3dEnabledUI(e.target.checked));
    document.getElementById('opt-3d-band')?.addEventListener('change', (e) => setStage3dEnabledUI(e.target.checked));
    document.getElementById('opt-3d-dim')?.addEventListener('input', (e) => {
      if (!window.Stage3D) return;
      window.Stage3D.setDimPct(Number(e.target.value));
      const valDim = document.getElementById('val-3d-dim');
      if (valDim) valDim.textContent = `${window.Stage3D.getDimPct()}%`;
    });
    document.getElementById('btn-hud-3dband')?.addEventListener('click', () => {
      if (window.Stage3D) setStage3dEnabledUI(!window.Stage3D.isEnabled());
    });
    document.getElementById('btn-pause-3dtoggle')?.addEventListener('click', () => {
      if (window.Stage3D) setStage3dEnabledUI(!window.Stage3D.isEnabled());
    });
    document.getElementById('btn-pause-3dcut')?.addEventListener('click', () => {
      if (!window.Stage3D) return;
      if (!window.Stage3D.isEnabled()) window.Stage3D.setEnabled(true);
      const ov = window.Stage3D.cycleCameraOverride();
      syncSettingsDOM();
      const pStat = document.getElementById('lbl-pause-3d-stat');
      if (pStat) pStat.textContent = `PS2 3D BAND: ON (${ov})`;
    });

    document.getElementById('btn-calib-tap').addEventListener('click', startCalibrationWizard);
    document.getElementById('btn-calib-reset').addEventListener('click', () => {
      stopCalibrationWizard('RESET TO 0 MS (AUTO HARDWARE SYNC)');
      settings.audioOffsetMs = 0;
      saveSettings();
      syncSettingsDOM();
    });
    window.addEventListener('keydown', handleCalibrationKeyTap);

    // Live in-game [ and ] +/-5ms offset nudging (when not bound to frets/strum)
    window.addEventListener('keydown', (e) => {
      if (!window.Gameplay.isActive() || window.Gameplay.isPaused()) return;
      const b = window.Controls.getBindings();
      const usedCodes = new Set(Object.values(b).flatMap((x) => [x.kb1, x.kb2]).filter(Boolean));
      if (!usedCodes.has(e.code)) {
        if (e.code === 'BracketLeft') {
          settings.audioOffsetMs = Math.max(-250, settings.audioOffsetMs - 5);
          saveSettings();
        } else if (e.code === 'BracketRight') {
          settings.audioOffsetMs = Math.min(250, settings.audioOffsetMs + 5);
          saveSettings();
        } else if (e.code === 'F8' && window.Stage3D) {
          e.preventDefault();
          setStage3dEnabledUI(!window.Stage3D.isEnabled());
        }
      }
    });

    // Keep gamepad live tester polling even when sitting on menus
    setInterval(() => {
      if (!window.Gameplay.isActive()) {
        window.Controls.pollGamepads();
      }
    }, 50);
  }

  function updateActivePresetChip(query) {
    const sortMode = document.getElementById('filter-sort')?.value || 'newest';
    for (const chip of document.querySelectorAll('#panel-online-controls .preset-chip')) {
      if (chip.dataset.sort === 'popular') {
        chip.classList.toggle('active', !query && sortMode === 'popular');
      } else if (!(chip.dataset.query || '')) {
        chip.classList.toggle('active', !query && sortMode !== 'popular');
      } else {
        chip.classList.toggle('active', chip.dataset.query === query);
      }
    }
  }

  function getSongMaxNps(song) {
    const arr = song.notesData?.maxNps;
    if (!Array.isArray(arr) || !arr.length) return null;
    const g = arr.find((x) => x.instrument === 'guitar') || arr[0];
    return g?.nps ? Math.round(g.nps * 10) / 10 : null;
  }

  function formatDifficultyTierHtml(diff) {
    const skullSvg = '<svg viewBox="0 0 24 24"><use href="#ico-skull"/></svg>';
    if (diff === undefined || diff === null || diff < 0) {
      return `${skullSvg}<span>CUSTOM</span>`;
    }
    const count = Math.max(1, Math.min(5, Math.ceil((Math.min(6, Math.max(0, diff)) + 1) / 1.4)));
    return `${skullSvg.repeat(count)}<span>T${diff}</span>`;
  }

  function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : '';
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  }

  function boot() {
    loadPersistedState();
    window.Controls.init();
    window.HighwayRenderer.init(document.getElementById('game-canvas'));
    window.Gameplay.init({
      onComplete: handleSongCompleted,
      onFailed: () => {}
    });
    syncSettingsDOM();
    syncSpotifyMetaUI();
    wireEvents();
    wireLobbyAudioFeedback();

    // Jump straight to Guitar Home when returning via ?mode=fret from Legends of Song
    if (window.location.search.includes('mode=fret')) {
      showScreen('screen-home');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
