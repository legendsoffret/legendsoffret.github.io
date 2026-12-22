# LEGENDS OF FRET & LEGENDS OF SONG — GPT Codex Technical Handoff

## 1. Project Identity, Live URL & Repository
- **Permanent Live URL (DO NOT CHANGE):**
  - Dual-Game Hub + *Legends of Fret* (Guitar Hero / Clone Hero web port): `https://legendsoffret.github.io/`
  - *Legends of Song* (SingStar / UltraStar Deluxe live-mic karaoke): `https://legendsoffret.github.io/song.html`
- **GitHub Repository:** `https://github.com/legendsoffret/legendsoffret.github.io.git` (`origin/main`)
- **Local Workspace:** `C:\Users\musti\.gemini\antigravity\scratch\guitar-hero-web`
- **Local Dev Server:** `node server.js` (`http://127.0.0.1:8765`, also launched via `launch.bat`)
- **Single-File Offline Bundle Builder:** `node build-standalone.js` -> outputs `legends-of-fret-standalone.html` (~2.2 MB, bundles `index.html` + `css/styles.css` + all JS including `js/vendor/three.min.js`)
- **GitHub Pages Notes:** `.nojekyll` is present in repo root. Legacy GitHub Pages builds propagate in ~45–55 seconds after `git push origin main` (note: public `pages/builds/latest` returns 404 unauthenticated; verify by fetching the live HTML/JS files directly).
- **Latest Commit Before This Patch:** `209edd7` (stage preferences, Pro Drums and handoff)

### Recent Git History
```text
209edd7 Add CODEX_HANDOFF.md, default 3D band OFF, add 2-bone IK arm animations, and 1-to-1 Pro Drums
84b2043 Add toggleable PS2 Guitar Hero 3D animated band stage and smart camera director
667dece Fix Legends of Song search CSS, add Most Downloaded Top 100 and sort modes, add saved Spotify playlists with difficulty filters and tab-race fix
b6254f6 Support multi-thousand song Spotify playlists via direct Pathfinder pagination and artist-grouped bulk Encore matching
9036dd4 Add Spotify Playlist zero-download matcher, 2P Duel/Co-op vocals, zero-latency mic reverb/amp/radio FX, HOPO/Tap strum fix, and visual calibration sync
0ba1b43 Add Y2K grunge Dual-Game Hub, Legends of Song SingStar/UltraStar mode, Open UltraStar GitHub library, and selectable Artist filter
b6bd7d8 Add word-timed karaoke lyrics, Karplus-Strong guitar miss SFX, lobby UI sounds, separate FX sliders, section practice, and full outro playback
7636555 Add README with live legendsoffret.github.io link
4daa855 Remove top fretboard dark veil and smoothly fade notes in from horizon
8e2d6f8 Add 3D Star Gems, forked Star Power lightning VFX/SFX, and GH3 ASDFG + Enter standard keybinds
2f6a44d Clip horizon mist cleanly to 3D fretboard trapezoid
997303b Initial release: Legends of Fret Guitar Hero & Clone Hero Web Port
```

---

## 2. Non-Negotiable User Preferences & Constraints
1. **Zero-Download Browser Play:** Everything streams directly into browser RAM (designed for locked-down work/school PCs where users cannot download/install software). No local backend required.
2. **Zero Emojis / Zero AI SaaS Look:** Strictly no emojis in HTML/CSS/JS UI (only hand-crafted SVG icons + plain text, plus `★`/`☆` text stars if already used in results). Authentic gritty Y2K / PS2 *Guitar Hero II/III* grunge rock aesthetic (Marshall tolex & brass, halftone grain, `New Rocker` / `Oswald` / `Special Elite` fonts, hard ink shadows).
3. **Standard Keybinds (`gh3_standard`):** `A S D F G` frets + `Enter` / `ArrowDown` strum (matching `https://gh3.thediaryofchris.net/index.html`). All keyboard + gamepad/USB guitar controls are fully remappable Clone Hero style.
4. **Optional FX & 3D Band Must Default to `OFF`:** Heavy/stylistic extras (vocal distortion/radio/grunge FX and the PS2 3D Band Stage) must stay **OFF by default** and persist once the user explicitly enables them.
5. **Never Change the Permanent URL** (`legendsoffret.github.io`) or break existing Guitar / Vocal gameplay.

---

## 3. Complete Workspace Inventory & Global Module Map

| File | Size (KB) | Lines | Global(s) | Responsibility |
| --- | ---: | ---: | --- | --- |
| `index.html` | 46.7 | 970 | — | Stage Hub + *Legends of Fret* screens (Library, Game Stage, Results) & modals (Controls, Amp & Sync, Records) |
| `song.html` | 36.2 | 735 | — | *Legends of Song* SingStar/UltraStar karaoke UI, Dual-Mic/FX console, Pause FX rack |
| `css/styles.css` | 53.0 | 2597 | — | Shared Marshall amp/grunge theme, Stage Hub, Guitar HUD, Spotify panel, `#stage-3d-canvas` layering |
| `css/song.css` | 13.4 | 701 | — | Darker Y2K Underground Club (`body.y2k-vocal-theme.dark-club`) & Warm Zine alternate finish |
| `js/audio.js` | 44.7 | 1382 | `window.AudioEngine` | WebAudio multi-stem mixer, Karplus-Strong guitar miss flubs, lobby UI SFX, SP thunder SFX, vocal guide EQ (`1.85 kHz`), passive FFT `getStageAudioEnergy()`, built-in synth demo tracks |
| `js/chart-parser.js` | 52.2 | 1558 | `window.ChartParser` | Auto-detect `.chart`, binary MIDI `notes.mid`, and UltraStar `.txt`; extracts SyncTrack, HOPOs/Taps/Open notes, Star Power, Solos, word-timed lyrics, pitched vocals (36..84), and `bandCues` (`drums` + `venueCuts`) |
| `js/sng-loader.js` | 72.9 | 1924 | `window.SngLoader` | Chorus Encore API (`api.enchor.us` / `files.enchor.us`), HTTP byte-range `.sng` RAM unpacker (`video.*` skipped), Top 100 Most Downloaded feed, direct zero-proxy Spotify Pathfinder paginator, UltraStar Open GitHub Vault (39 CC songs), local file drop loader, compact playlist serializer |
| `js/controls.js` | 22.9 | 634 | `window.Controls` | Clone Hero remappable keyboard + Gamepad/USB Guitar polling, Auto-Strum toggle, overlapping 2-key alternate strum handling, live tester |
| `js/renderer.js` | 44.6 | 1379 | `window.HighwayRenderer` | 2D Canvas 3D-perspective GH3 highway, rosewood/ebony/translucent neck themes, extruded 3D gems, translucent glass Tap domes with halo rings, 3D 5-pointed Star Gems, forked Star Power lightning VFX |
| `js/gameplay.js` | 39.8 | 1269 | `window.Gameplay` | GH3 `±95ms` hit window, `60ms` strum slop, Clone Hero infinite-frontend HOPO pre-hold + `lastNonStrumHit` re-strum absorb, whammy SP charge, full outro playback, practice section jump, timing stats for Auto-Align Visuals |
| `js/app.js` | 65.0 | 1603 | — | *Legends of Fret* UI controller, Encore search/filters/chips, Spotify playlist builder + multi-playlist persistence, 8-Beat Visual+Audio Calibrator, High Scores, Stage3D controls, `F8` toggle |
| `js/vocals.js` | 114.4 | 3020 | — | *Legends of Song* controller: YIN real-time pitch detection, Solo / 1v1 Duel / 2P Co-op Together modes, SingStar Stereo USB splitter (`ChannelSplitterNode(2)`), zero-latency live mic pass-through (`oversample='none'`), 1.65s stereo hall reverb `ConvolverNode`, persistent `CLEAN`/`GARAGE AMP`/`AM RADIO`/`GRUNGE` FX, vocal guide booster (`0%–150%`), pitch-tube renderer, Spotify vocal matcher |
| `js/stage-band.js` | 48.8 | 1015 | `window.StageBand` | Casts, face and cloth maps, weighted meshes, pose and instrument IK. Load after Three.js and before stage3d.js. |
| `js/stage3d.js` | 65.9 | 1828 | `window.Stage3D` | Shared venue, line-up selection, isolated percussion, chart clock, cameras and live performance |
| `tests/stage3d.test.js` | 7.2 | 173 | Node | MIDI fixture, scene graph, camera cycling, hand clearances, mic and preferences |
| `js/vendor/three.min.js` | 589.3 | 7 | `window.THREE` | Locally vendored Three.js r128 UMD build |
| `server.js` | 1.3 | 48 | — | Static HTTP server on `127.0.0.1:8765` |
| `build-standalone.js` | 1.4 | 42 | — | Inlines CSS + JS into `legends-of-fret-standalone.html` |
| `legends-of-fret-standalone.html` | 2234.2 | 16179 | — | Generated standalone single-file build (rerun `node build-standalone.js` after editing!) |
| `launch.bat` | 0.2 | — | — | Windows quick launcher for local server |
| `README.md` | 0.2 | 6 | — | Repo readme with live link |

---

## 4. External APIs & Zero-Proxy Data Architecture
- **Chorus Encore (`https://api.enchor.us`, `https://files.enchor.us`):**
  - Supports `/search` and `/search/advanced` with selectable search field (`any`, `artist`, `artist_exact`, `name`, `album`, `charter`), sort modes (`newest`, `popular` Top 100 Hall of Fame, `official` GH/RB, `artist_asc`, `name_asc`, `year_desc`, `year_asc`).
  - Rate limit pacing: artist-grouped bulk `per_page: 250` queries at concurrency `2`, respecting `x-ratelimit-remaining` / `x-ratelimit-reset` headers to avoid 429/503 bursts.
  - `.sng` packages are streamed via byte ranges into RAM (`selectWantedSngFiles` currently skips `video.mp4`/`video.webm`).
- **Spotify Playlist Importer (`js/sng-loader.js`):**
  - Direct zero-proxy browser flow: `https://open.spotify.com/embed/api/token` (`ACAO: *`) + `https://api-partner.spotify.com/pathfinder/v1/query` (`300` tracks/page pagination — tested on 1,175-track playlist in ~2s).
  - Compact multi-playlist persistence (~513 B/song, up to 8 saved playlists per game mode).
- **UltraStar Deluxe Open Vault (`js/sng-loader.js`):**
  - GitHub API catalog of 39 CC-licensed UltraStar Deluxe songs + local `.txt` + audio file drag-and-drop.

---

## 5. `localStorage` Keys
- `webhero_settings_v3` (`js/app.js`) — Guitar settings, volumes, sync offset, neck theme, etc.
- `webhero_scores_v1` (`js/app.js`) — Guitar high scores
- `webhero_spotify_library_v2` (`js/app.js`) — Up to 8 saved Spotify guitar playlists (migrates legacy `webhero_spotify_fret_v1`)
- `webhero_controls_v3` (`js/controls.js`) — Keyboard + gamepad/guitar bindings & auto-strum flag
- `legendsofsong_settings_v2` (`js/vocals.js`) — Vocal settings, FX preset, reverb, guide vol, theme finish (migrates `legendsofsong_settings_v1`)
- `legendsofsong_scores_v1` (`js/vocals.js`) — Vocal high scores
- `legendsofsong_spotify_library_v2` (`js/vocals.js`) — Up to 8 saved Spotify vocal playlists (migrates `legendsofsong_spotify_vocal_v1`)
- `webhero_stage3d_v2` (`js/stage3d.js`) — 3D Band `{ enabled: false, dimPct: 28, band: 'auto', guest: 'off' }` (upgraded from `v1` so default is strictly **OFF**)
- `legendsoffret_sp_anon_tok_v1` (`js/sng-loader.js`) — Cached Spotify embed anonymous token

---

## 6. Implemented Features Summary
### *Legends of Fret* (`index.html`)
- GH3 mechanics: `±95ms` window, `60ms` strum slop, Clone Hero infinite-frontend HOPO pre-hold + `lastNonStrumHit` re-strum absorb, overlapping 2-key alternate strum (`Enter` + `ArrowDown`).
- Audio & FX: Karplus-Strong physically modeled guitar miss flubs, separate gain sliders for Music / Miss FX / Star Power Thunder / Lobby UI SFX, full-outro playback (no abrupt cutoffs).
- Visuals: 3D Star Gems, forked Star Power lightning VFX, translucent lane-colored Tap domes with halo rings, gem guide legend, horizon-fade fix, word-timed two-line karaoke lyrics (current word highlighted + smaller semi-transparent next line).
- Calibration & Practice: 8-Beat Visual + Audio Calibrator with live animated preview bar + 1-click `AUTO-ALIGN VISUALS` in `ESC` Pause + practice section jumping + high-score Hall of Fame.
- Library: Encore 89k+ search with strict Artist filter, `MOST DOWNLOADED` Top 100, `OFFICIAL GH / RB`, multi-thousand-song Spotify importer with difficulty/tier filters & tab-race guards, 3 built-in house tracks, local `.sng`/folder drop.

### *Legends of Song* (`song.html`)
- Dual-library streaming: 10,687+ Encore pitched vocal tracks + 39 open UltraStar GitHub songs + Spotify vocal matcher + local `.txt`.
- 3 Party Modes: `SOLO (1P)`, `DUEL (1V1 VS)` (split Cyan/Crimson tubes + live lead HUD), `TOGETHER (CO-OP)` (harmony unison bonus). Dual-mic + SingStar Stereo USB (`ChannelSplitterNode(2)`).
- Forgiving SingStar/UltraStar scoring: `easy: 2.65`, `medium: 2.05`, `hard: 1.45`, `expert: 0.95` semitones; `72%` hold = full note credit; `±45ms` timing slop; `85ms` pitch-lock carryover; octave flex; 100k curve.
- Zero-Latency Vocal FX Rack: live mic output pass-through (`oversample='none'`, pre-FX clean YIN pitch tap), 1.65s stereo hall reverb `ConvolverNode`, persistent optional `CLEAN` / `GARAGE AMP` / `AM RADIO` / `GRUNGE` presets (`[F]` hotkey & inside `ESC` Pause), original song vocal guide booster `0%–150%` (`[V]` hotkey), Darker Y2K Club / Warm Zine toggle.

---

## 7. Known Gaps & Next Tasks for GPT Codex (Prioritized)
1. **Stage follow-up**
   - Check the stage on integrated graphics and test live mic response on target hardware. When adding a cast, include a complete set of roles and test the grip clearances.
2. **Optional `.sng` Stage Video Streaming Toggle:**
   - Official GH3 rips on Chorus Encore sometimes pack `video.mp4`/`video.webm` inside the `.sng` container. `js/sng-loader.js` (`selectWantedSngFiles`) currently skips video files for speed; Codex can add an opt-in toggle to stream those when present.
3. **Playable Drums / Bass Split-Highway or 2P Local Guitar Battle:**
   - `PART DRUMS` is already parsed for 3D drummer animation (`bandCues.drums`). Adding a playable 4-lane + kick drum mode or 2P split-screen guitar mode is a clean next milestone.
4. **Build & Verification Workflow (PowerShell 5.1 Caveats):**
   - PowerShell 5.1 does **not** support `&&` / `||` — chain with `;` and check `$LASTEXITCODE`.
   - Always run `node build-standalone.js` after changing `index.html`, `css/styles.css`, or any script listed in `build-standalone.js`.
   - Verify before pushing:
     - `new vm.Script(code)` on all `.js` files
     - Cross-check all `getElementById('...')` in `js/app.js` against `index.html` and in `js/vocals.js` against `song.html`
     - Verify zero emojis in app source files
     - Push to `origin/main` and verify live HTTP 200 on `https://legendsoffret.github.io/` and `song.html` after ~45–55s.

---

## 8. Genre-driven 3D stage

The 3D stage stays opt-in. The shared 3D LINEUP menu persists independently of the on/off toggle. AUTO uses song metadata in both modes. Unknown genres use Low Saints. A manual selection takes precedence until changed back to AUTO.

| Genre family | Band | Visual identity |
| --- | --- | --- |
| Goth, darkwave, post-punk, industrial | Veilburn | Blue-black hair, strapped boots, violet rim light |
| Metal, thrash, deathcore, doom | Ironwake | Copper waves, camouflage, blackened steel |
| Punk, ska, emo, pop | Riot Static | Crimson bob, violet twin tails, spiked vocalist, broad drummer in a 07 jersey |
| Rock, grunge, indie, other | Low Saints | Asymmetric fringe, plaid, torn denim |

- Each member uses one indexed SkinnedMesh, a Skeleton and three local 512x512 CanvasTextures for the outfit, portrait and hair. The rig shares attachment points across all casts. Cast changes dispose of the previous skin, maps and skeleton while retaining stage hardware.
- The 3D GUEST selectors in setup and settings share one saved mode. Off is the default. Random rolls once per setSongData call with 12.5% vocals, 12.5% lead and 75% no guest. A band change or F8 keeps the current role. Forced vocals and guitar work in every lineup.
- assets/stage-faces.jpg holds 16 original painted faces. assets/stage-guest.jpg is a personal portrait created from supplied references. Both are embedded in the standalone. The guest has modeled glasses, right brow jewelry and simplified tattoo drawings. No source photos are needed. Treat both the guest map and the built game as personal material before any release, including when guest appearances are disabled.
- Guitar and bass use cast-specific stances, changing foot placement, a fretting reach limit and a picking elbow constraint. Solos and sustained notes affect the pose. Strands have separate fringe and nape motion.
- setSongData accepts genre and difficulty. Chart notes drive the selected track. Held frets override the matching instrument. Camera modes include GUITAR, BASS, SOLO, DRUMS, VOCALS, DUO, STAGE and ARENA. Mic RMS, pitch, lyrics and pitched phrases feed the singer. The vocal staff remains translucent.
- scoreDrums preserves MIDI tom flags 110/111/112. Each drum has its own contact point and decay. The kick operates the pedal and skin. Simultaneous snare and cymbal cues use opposite sticks. With more than two simultaneous non-kick targets every surface responds, but only two sticks can be shown. Audio-only cues are approximate.
- Run `node tests/stage3d.test.js` in addition to the checks in section 7. It uses the real local Three.js math, parser and posed vertices with a stub renderer. Inspect rendered camera angles in WebGL separately.
- The standalone builder includes stage-band.js and both JPEGs. No downloaded meshes, remote loaders or additional runtime packages are needed.
