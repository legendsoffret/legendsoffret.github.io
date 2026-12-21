/* ==========================================================================
   LEGENDS OF FRET / SONG — PS2 Guitar Hero I/II Style 3D Live Band Stage
   & Smart Multi-Track Concert Camera Director (Three.js r128, zero download)

   Visual Direction (Authentic Harmonix PS2 Era):
   - 4-band warm cel-rock toon shading + bold #050304 BackSide ink outlines
   - Procedural grunge CanvasTextures: scuffed stage planks, Rat Cellar brick
     wall + torn gig flyers, Marshall 4x12 weave & brass heads, winged-star
     22" kick drum skin, creased leather/denim & radial par-can lens flares
   - Sculpted V-taper comic-rock band (Lead Guitar Flying-V, Punk Frontman w/
     chrome Shure-55 boom mic, Drummer on full 7-piece riser kit, Goth Bassist)
   - Hard-cut beat-synced Camera Director driven by real MIDI/chart tracks
     (PART DRUMS, PART VOCALS, PART GUITAR, PART BASS, VENUE) + FFT fallback
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'webhero_stage3d_v1';
  const CAM_MODES_AUTO = ['STAGE', 'GUITAR', 'VOCALS', 'DRUMS', 'BASS', 'DUO', 'ARENA'];
  const CAM_CYCLE_ORDER = ['AUTO', 'GUITAR', 'VOCALS', 'DRUMS', 'BASS', 'SOLO', 'STAGE'];

  let prefs = { enabled: true, dimPct: 28 };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.enabled === 'boolean') prefs.enabled = saved.enabled;
      if (typeof saved.dimPct === 'number' && Number.isFinite(saved.dimPct)) {
        prefs.dimPct = Math.max(0, Math.min(75, Math.round(saved.dimPct)));
      }
    }
  } catch (_) {}

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  let initialized = false;
  let stageVisible = false;
  let canvasEl = null;
  let dimEl = null;

  let renderer = null;
  let scene = null;
  let camera = null;
  let toonGradMap = null;

  // Dynamic lights & stage mood
  let keyLight = null;
  let rimLeftLight = null;
  let rimRightLight = null;
  let drumSpotLight = null;
  let stageAmbient = null;
  const parBeams = [];
  const parFlares = [];
  const ampSpeakerMeshes = [];

  // Pre-allocated pyro particle system (4 front wedge fountains)
  const PYRO_COUNT = 220;
  let pyroPoints = null;
  let pyroPosArr = null;
  let pyroVelArr = null;
  let pyroLifeArr = null;
  let pyroColorArr = null;
  let pyroOriginIdx = 0;

  // Crowd instanced meshes
  let crowdHeads = null;
  let crowdTorsos = null;
  let crowdArmsL = null;
  let crowdArmsR = null;
  let crowdBaseData = [];
  const dummyObj = { obj: null };

  // Band rigs
  let guitarist = null;
  let vocalist = null;
  let drummer = null;
  let bassist = null;

  // Active song data & cursors for zero-alloc per-frame sync
  let songData = {
    gameMode: 'fret',
    activeInstrument: 'guitar',
    guitarNotes: [],
    bassNotes: [],
    drumHits: [],
    vocalNotes: [],
    lyrics: [],
    beatLines: [],
    venueCuts: [],
    solos: []
  };
  let drumCursor = 0;
  let guitarCursor = 0;
  let bassCursor = 0;
  let venueCursor = 0;
  let lastBeatIndex = -1;
  let lastSongTime = -999;

  // Animation states (exponential decays)
  const anim = {
    kickPulse: 0,
    snareHit: 0,
    hihatHit: 0,
    tomHitL: 0,
    tomHitR: 0,
    crashL: 0,
    crashR: 0,
    crashOscL: 0,
    crashOscR: 0,
    guitarStrum: 0,
    guitarFretTarget: 0.45,
    guitarFretSmooth: 0.45,
    guitarTilt: 0,
    bassPluck: 0,
    bassFretTarget: 0.35,
    bassFretSmooth: 0.35,
    vocalOpen: 0,
    vocalPitchNorm: 0.5,
    vocalActiveSmooth: 0,
    spWasActive: false,
    spDeployFlash: 0,
    spStartedAt: -999,
    beatPhase: 0,
    bpmEst: 124,
    lastFallbackBeatAt: -10,
    lastFallbackSnareAt: -10,
    lastVocalActiveAt: -10,
    vocalSilentBeforeEnter: true,
    camOverride: 'AUTO',
    currentCam: 'STAGE',
    camCutTime: -10,
    camCutClock: 0,
    camSeed: 0,
    lastCamRotateIdx: 0,
    lastColorPhase: 0
  };

  // Pre-allocated math helpers
  let tmpPos = null;
  let tmpLook = null;
  let tmpColor = null;
  let tmpMat = null;
  let lastHueTarget = 0;

  // Authentic PS2 Concert Camera Presets (Hard-Cut Framing)
  const CAM_PRESETS = {
    STAGE: {
      pos: [0.0, 1.85, 6.45],
      look: [0.0, 1.38, -0.75],
      fov: 46,
      swayX: 0.16,
      swayY: 0.08,
      dollyZ: -0.35,
      label: 'FULL BAND'
    },
    GUITAR: {
      pos: [3.25, 1.32, 2.35],
      look: [2.05, 1.48, -0.25],
      fov: 40,
      swayX: 0.10,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'GUITAR'
    },
    SOLO: {
      pos: [2.75, 1.36, 1.28],
      look: [2.08, 1.28, -0.10],
      fov: 34,
      swayX: 0.07,
      swayY: 0.04,
      dollyZ: -0.12,
      label: 'SOLO'
    },
    VOCALS: {
      pos: [0.42, 1.56, 2.95],
      look: [-0.20, 1.62, 0.55],
      fov: 38,
      swayX: 0.09,
      swayY: 0.05,
      dollyZ: -0.18,
      label: 'VOCALS'
    },
    DUO: {
      pos: [-1.45, 1.34, 3.65],
      look: [1.05, 1.48, 0.10],
      fov: 43,
      swayX: 0.12,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'DUO'
    },
    DRUMS: {
      pos: [-1.35, 2.48, -0.15],
      look: [0.05, 1.48, -2.55],
      fov: 42,
      swayX: 0.11,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'DRUMS'
    },
    BASS: {
      pos: [-3.35, 1.28, 2.38],
      look: [-2.18, 1.42, -0.35],
      fov: 40,
      swayX: 0.10,
      swayY: 0.06,
      dollyZ: -0.20,
      label: 'BASS'
    },
    ARENA: {
      pos: [4.65, 2.55, 5.75],
      look: [-0.25, 1.35, -0.95],
      fov: 48,
      swayX: 0.18,
      swayY: 0.09,
      dollyZ: -0.30,
      label: 'ARENA'
    }
  };

  /* ==================== PROCEDURAL PS2 GRUNGE TEXTURES ==================== */

  function makeToonRamp() {
    // 4-band crisp Harmonix PS2 warm rock shading ramp (no blurry modern PBR mush)
    const data = new Uint8Array([
      48, 38, 44, 255,
      108, 92, 92, 255,
      188, 174, 162, 255,
      255, 246, 232, 255
    ]);
    const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  function makeCanvasTex(sizeW, sizeH, drawFn, repeatX = 1, repeatY = 1) {
    const c = document.createElement('canvas');
    c.width = sizeW;
    c.height = sizeH;
    const g = c.getContext('2d');
    drawFn(g, sizeW, sizeH);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (repeatX !== 1 || repeatY !== 1) tex.repeat.set(repeatX, repeatY);
    tex.needsUpdate = true;
    return tex;
  }

  function createStageWoodTexture() {
    return makeCanvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#1b120e';
      g.fillRect(0, 0, w, h);
      const planks = 8;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        const y = i * ph;
        const shade = 26 + ((i * 17) % 14);
        g.fillStyle = `rgb(${shade + 10}, ${shade}, ${shade - 8})`;
        g.fillRect(0, y + 2, w, ph - 3);
        // Wood grain streaks
        for (let s = 0; s < 16; s++) {
          g.fillStyle = s % 2 ? 'rgba(0,0,0,0.18)' : 'rgba(130,85,48,0.08)';
          g.fillRect(0, y + 4 + ((s * 9) % (ph - 8)), w, 1 + (s % 2));
        }
        // Plank seam & rusted nails
        g.fillStyle = '#090605';
        g.fillRect(0, y, w, 3);
        const jointX = ((i * 137) % 380) + 40;
        g.fillRect(jointX, y, 3, ph);
        g.fillStyle = '#40342e';
        g.fillRect(jointX - 9, y + 10, 4, 4);
        g.fillRect(jointX - 9, y + ph - 14, 4, 4);
        g.fillRect(jointX + 7, y + 10, 4, 4);
        g.fillRect(jointX + 7, y + ph - 14, 4, 4);
      }
      // Boot scuffs & beer/stage grime
      for (let i = 0; i < 65; i++) {
        g.fillStyle = `rgba(0,0,0,${0.08 + Math.random() * 0.16})`;
        g.beginPath();
        g.ellipse(Math.random() * w, Math.random() * h, 10 + Math.random() * 35, 3 + Math.random() * 10, Math.random() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      // Subtle yellow-aged gaffer tape X mark
      g.strokeStyle = 'rgba(198,176,120,0.35)';
      g.lineWidth = 7;
      g.beginPath();
      g.moveTo(220, 220); g.lineTo(292, 292);
      g.moveTo(292, 220); g.lineTo(220, 292);
      g.stroke();
    }, 3, 2);
  }

  function createBrickWallTexture() {
    return makeCanvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#140b0a';
      g.fillRect(0, 0, w, h);
      const rows = 14;
      const cols = 6;
      const bh = h / rows;
      const bw = w / cols;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (bw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * bw + off;
          const y = r * bh;
          const red = 48 + ((r * 31 + c * 17) & 31);
          const gr = 18 + ((r * 13 + c * 11) & 15);
          const bl = 16 + ((r * 7 + c * 23) & 15);
          g.fillStyle = `rgb(${red},${gr},${bl})`;
          g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
          g.fillStyle = 'rgba(0,0,0,0.22)';
          g.fillRect(x + 2, y + bh - 8, bw - 4, 6);
        }
      }
      // Soot vignette grime
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, 'rgba(0,0,0,0.68)');
      grd.addColorStop(0.5, 'rgba(0,0,0,0.12)');
      grd.addColorStop(1, 'rgba(0,0,0,0.72)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      // Torn rock gig flyers taped to the brick
      const drawFlyer = (fx, fy, fw, fh, rot, bg, accent, text) => {
        g.save();
        g.translate(fx, fy);
        g.rotate(rot);
        g.fillStyle = bg;
        g.fillRect(0, 0, fw, fh);
        g.strokeStyle = '#080606';
        g.lineWidth = 3;
        g.strokeRect(2, 2, fw - 4, fh - 4);
        g.fillStyle = accent;
        g.fillRect(6, 6, fw - 12, 14);
        g.fillStyle = '#0c0909';
        g.font = 'bold 13px Impact, sans-serif';
        g.fillText(text, 8, 36);
        g.fillRect(8, 44, fw - 16, 4);
        g.fillRect(8, 53, fw - 26, 3);
        g.restore();
      };
      drawFlyer(62, 180, 68, 86, -0.09, '#b8a582', '#8f1111', 'TONIGHT');
      drawFlyer(388, 165, 74, 92, 0.11, '#c4b89c', '#181414', 'LOUD!');
      drawFlyer(148, 305, 62, 78, 0.05, '#992020', '#e8dcc0', 'ENCORE');
      drawFlyer(320, 320, 66, 80, -0.06, '#a89674', '#161212', 'LIVE');
    }, 2, 1);
  }

  function createBannerTexture() {
    return makeCanvasTex(512, 256, (g, w, h) => {
      g.fillStyle = '#110c0b';
      g.fillRect(0, 0, w, h);
      // Distressed crimson diagonal slashes
      g.fillStyle = '#6c1010';
      g.beginPath();
      g.moveTo(0, 30); g.lineTo(w, 0); g.lineTo(w, 55); g.lineTo(0, 88);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(0, h - 55); g.lineTo(w, h - 90); g.lineTo(w, h - 25); g.lineTo(0, h - 10);
      g.closePath();
      g.fill();
      // Gold distressed border
      g.strokeStyle = '#c49b46';
      g.lineWidth = 6;
      g.strokeRect(12, 12, w - 24, h - 24);
      // Central winged star emblem
      g.fillStyle = '#d8ab4e';
      g.beginPath();
      const cx = w * 0.5, cy = h * 0.44;
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI / 5) * i - Math.PI / 2;
        const r = i % 2 === 0 ? 52 : 22;
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.strokeStyle = '#090606';
      g.lineWidth = 4;
      g.stroke();
      // Stencil wordmark
      g.fillStyle = '#ece0c8';
      g.font = 'bold 46px Impact, Georgia, serif';
      g.textAlign = 'center';
      g.fillText('LEGENDS', cx, h - 38);
      // Grit scratches
      for (let i = 0; i < 180; i++) {
        g.fillStyle = `rgba(0,0,0,${0.12 + Math.random() * 0.25})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 14, 1 + Math.random() * 2);
      }
    });
  }

  function createMarshallCabTexture() {
    return makeCanvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#141110';
      g.fillRect(0, 0, w, h);
      // Woven basketweave grill
      g.strokeStyle = '#2c2520';
      g.lineWidth = 2;
      for (let y = 0; y < h; y += 6) {
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      for (let x = 0; x < w; x += 6) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      }
      // 4x12 speaker cone shadows behind cloth
      const centers = [[70, 72], [186, 72], [70, 184], [186, 184]];
      for (const [cx, cy] of centers) {
        const rg = g.createRadialGradient(cx, cy, 8, cx, cy, 48);
        rg.addColorStop(0, 'rgba(0,0,0,0.72)');
        rg.addColorStop(0.5, 'rgba(0,0,0,0.34)');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg;
        g.beginPath(); g.arc(cx, cy, 48, 0, Math.PI * 2); g.fill();
      }
      // Iconic gold piping frame
      g.strokeStyle = '#d4a644';
      g.lineWidth = 6;
      g.strokeRect(8, 8, w - 16, h - 16);
      // White script plaque
      g.fillStyle = '#ece0c8';
      g.font = 'italic bold 28px Georgia, serif';
      g.textAlign = 'center';
      g.shadowColor = '#000';
      g.shadowBlur = 4;
      g.fillText('M-STACK', w / 2, 136);
    });
  }

  function createMarshallHeadTexture() {
    return makeCanvasTex(256, 96, (g, w, h) => {
      g.fillStyle = '#120f0e';
      g.fillRect(0, 0, w, h);
      // Brushed brass faceplate
      const bg = g.createLinearGradient(0, 50, 0, 88);
      bg.addColorStop(0, '#e0b85c');
      bg.addColorStop(0.5, '#b88d32');
      bg.addColorStop(1, '#7a5a18');
      g.fillStyle = bg;
      g.fillRect(10, 52, w - 20, 34);
      g.strokeStyle = '#090706';
      g.lineWidth = 3;
      g.strokeRect(10, 52, w - 20, 34);
      // Knobs + glowing red jewel lamp
      for (let i = 0; i < 8; i++) {
        const kx = 26 + i * 24;
        g.fillStyle = '#121010';
        g.beginPath(); g.arc(kx, 69, 8, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#f2d98a';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(kx, 69); g.lineTo(kx + 4, 63); g.stroke();
      }
      g.fillStyle = '#ff2a1f';
      g.beginPath(); g.arc(226, 69, 7, 0, Math.PI * 2); g.fill();
      // Script badge on top tolex
      g.fillStyle = '#f0e5cc';
      g.font = 'italic bold 26px Georgia, serif';
      g.textAlign = 'center';
      g.fillText('OVERDRIVE', w / 2, 34);
    });
  }

  function createKickDrumSkinTexture() {
    return makeCanvasTex(256, 256, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 18, cx, cy, 128);
      rg.addColorStop(0, '#efe2c6');
      rg.addColorStop(0.75, '#cbb68e');
      rg.addColorStop(1, '#614d33');
      g.fillStyle = rg;
      g.beginPath(); g.arc(cx, cy, 126, 0, Math.PI * 2); g.fill();
      // Crimson outer ring
      g.strokeStyle = '#991515';
      g.lineWidth = 10;
      g.beginPath(); g.arc(cx, cy, 108, 0, Math.PI * 2); g.stroke();
      // Black ink ring
      g.strokeStyle = '#0a0808';
      g.lineWidth = 6;
      g.beginPath(); g.arc(cx, cy, 98, 0, Math.PI * 2); g.stroke();
      // 5-pointed star crest
      g.fillStyle = '#0d0909';
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const r = i % 2 === 0 ? 64 : 26;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.fillStyle = '#b51616';
      g.beginPath(); g.arc(cx, cy, 20, 0, Math.PI * 2); g.fill();
      // Mic port hole
      g.fillStyle = '#070505';
      g.beginPath(); g.arc(cx + 52, cy + 52, 22, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#d4a644';
      g.lineWidth = 3;
      g.stroke();
    });
  }

  function createFlareTexture() {
    return makeCanvasTex(128, 128, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 2, cx, cy, 62);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.22, 'rgba(255,235,195,0.75)');
      rg.addColorStop(0.55, 'rgba(255,150,70,0.22)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });
  }

  function createSparkTexture() {
    return makeCanvasTex(64, 64, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 1, cx, cy, 30);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.4, 'rgba(255,215,120,0.85)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });
  }

  function createLeatherTexture(baseHex, stripeHex) {
    return makeCanvasTex(128, 128, (g, w, h) => {
      g.fillStyle = baseHex;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 42; i++) {
        g.strokeStyle = i % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.24)';
        g.lineWidth = 1 + (i % 3);
        g.beginPath();
        const y = Math.random() * h;
        g.moveTo(0, y);
        g.quadraticCurveTo(w * 0.5, y + (Math.random() - 0.5) * 24, w, y + (Math.random() - 0.5) * 14);
        g.stroke();
      }
      if (stripeHex) {
        g.fillStyle = stripeHex;
        g.fillRect(w * 0.44, 0, w * 0.12, h);
      }
    });
  }

  /* ==================== PS2 CEL-INK GEOMETRY HELPERS ==================== */

  function toonMat(color, opts = {}) {
    return new THREE.MeshToonMaterial({
      color,
      gradientMap: toonGradMap,
      map: opts.map || null,
      emissive: opts.emissive || 0x000000,
      emissiveIntensity: opts.emissiveIntensity || 0
    });
  }

  function addInkOutline(mesh, scale = 1.042, color = 0x050304) {
    if (!mesh || !mesh.geometry) return null;
    const outline = new THREE.Mesh(
      mesh.geometry,
      new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
    );
    outline.scale.setScalar(scale);
    mesh.add(outline);
    return outline;
  }

  function makeOutlined(geom, mat, outlineScale = 1.04) {
    const m = new THREE.Mesh(geom, mat);
    if (outlineScale > 1) addInkOutline(m, outlineScale);
    return m;
  }

  /* ==================== SCULPTED ROCK INSTRUMENTS ==================== */

  function buildFlyingVGuitar(bodyColor, accentColor) {
    const root = new THREE.Group();

    // Beveled asymmetric V / Explorer body via ExtrudeGeometry
    const shape = new THREE.Shape();
    shape.moveTo(0.0, 0.24);
    shape.lineTo(0.16, 0.10);
    shape.lineTo(0.32, -0.34);
    shape.lineTo(0.16, -0.40);
    shape.lineTo(0.0, -0.09);
    shape.lineTo(-0.18, -0.46);
    shape.lineTo(-0.34, -0.36);
    shape.lineTo(-0.16, 0.10);
    shape.closePath();

    const bodyGeom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.014,
      bevelSegments: 2
    });
    bodyGeom.center();
    const body = makeOutlined(bodyGeom, toonMat(bodyColor), 1.045);
    root.add(body);

    // Cream pickguard plate
    const pgGeom = new THREE.BoxGeometry(0.19, 0.28, 0.018);
    const pg = makeOutlined(pgGeom, toonMat(accentColor), 1.05);
    pg.position.set(0.0, 0.02, 0.044);
    root.add(pg);

    // Dual chrome humbucker pickups + bridge
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dde4, metalness: 0.78, roughness: 0.25 });
    for (const py of [-0.04, 0.08]) {
      const pu = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.042, 0.025), chrome);
      pu.position.set(0, py, 0.055);
      root.add(pu);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.024), chrome);
    bridge.position.set(0, -0.11, 0.055);
    root.add(bridge);

    // Long rosewood neck + frets + pointed rock headstock
    const neck = makeOutlined(new THREE.BoxGeometry(0.068, 0.86, 0.036), toonMat(0x281912), 1.04);
    neck.position.set(0, 0.62, 0.018);
    root.add(neck);

    const fretMat = new THREE.MeshBasicMaterial({ color: 0xd8ccb4 });
    for (let f = 0; f < 9; f++) {
      const fret = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.008, 0.01), fretMat);
      fret.position.set(0, 0.26 + f * 0.085, 0.038);
      root.add(fret);
    }

    const headShape = new THREE.Shape();
    headShape.moveTo(-0.038, 0);
    headShape.lineTo(0.038, 0);
    headShape.lineTo(0.082, 0.14);
    headShape.lineTo(-0.01, 0.24);
    headShape.lineTo(-0.068, 0.12);
    headShape.closePath();
    const headGeom = new THREE.ExtrudeGeometry(headShape, { depth: 0.028, bevelEnabled: false });
    const head = makeOutlined(headGeom, toonMat(bodyColor), 1.055);
    head.position.set(0, 1.04, 0.006);
    root.add(head);

    return root;
  }

  function buildThunderbirdBass() {
    const root = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(-0.08, 0.26);
    shape.lineTo(0.11, 0.18);
    shape.lineTo(0.24, -0.18);
    shape.lineTo(0.15, -0.34);
    shape.lineTo(-0.02, -0.26);
    shape.lineTo(-0.14, -0.36);
    shape.lineTo(-0.24, -0.12);
    shape.lineTo(-0.16, 0.16);
    shape.closePath();

    const bodyGeom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.014,
      bevelSegments: 2
    });
    bodyGeom.center();
    root.add(makeOutlined(bodyGeom, toonMat(0x18171d), 1.045));

    const brassStripe = makeOutlined(new THREE.BoxGeometry(0.11, 0.56, 0.02), toonMat(0xc99c42), 1.04);
    brassStripe.position.set(0, 0.0, 0.044);
    root.add(brassStripe);

    const neck = makeOutlined(new THREE.BoxGeometry(0.062, 1.08, 0.036), toonMat(0x211410), 1.04);
    neck.position.set(0, 0.72, 0.018);
    root.add(neck);

    const head = makeOutlined(new THREE.BoxGeometry(0.095, 0.22, 0.028), toonMat(0x18171d), 1.06);
    head.position.set(0.015, 1.32, 0.014);
    head.rotation.z = -0.12;
    root.add(head);

    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8b45c, metalness: 0.75, roughness: 0.28 });
    for (let i = 0; i < 4; i++) {
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.06, 6), chrome);
      peg.rotation.z = Math.PI / 2;
      peg.position.set(0.075, 1.24 + i * 0.045, 0.018);
      root.add(peg);
    }

    return root;
  }

  /* ==================== SCULPTED PS2 BAND CHARACTERS ==================== */

  function buildRockCharacter({
    skinColor = 0xe2b89b,
    jacketColor = 0x1a1719,
    shirtColor = 0x991616,
    pantsColor = 0x151822,
    hairColor = 0x120f12,
    hairStyle = 'metal', // 'metal' | 'mohawk' | 'bandana' | 'goth'
    hasJacketTex = null,
    isVocalist = false,
    isSeated = false
  }) {
    const root = new THREE.Group();
    const skinMat = toonMat(skinColor);
    const jacketMat = toonMat(jacketColor, { map: hasJacketTex });
    const shirtMat = toonMat(shirtColor);
    const pantsMat = toonMat(pantsColor);
    const bootMat = toonMat(0x0f0d0f);
    const hairMat = toonMat(hairColor);
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xd4dbe2, metalness: 0.8, roughness: 0.25 });

    // Pelvis / Belt pivot
    const hips = new THREE.Group();
    hips.position.set(0, isSeated ? 0.62 : 0.94, 0);
    root.add(hips);

    const beltGeom = new THREE.CylinderGeometry(0.19, 0.18, 0.12, 10);
    const belt = makeOutlined(beltGeom, toonMat(0x141010), 1.05);
    hips.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.075, 0.05), silverMat);
    buckle.position.set(0, 0, 0.17);
    hips.add(buckle);

    // Legs (Chunky flared rock jeans + lug-sole combat boots)
    const makeLeg = (side) => {
      const legPivot = new THREE.Group();
      legPivot.position.set(side * 0.145, -0.02, 0);
      const thigh = makeOutlined(new THREE.CylinderGeometry(0.095, 0.078, 0.48, 8), pantsMat, 1.045);
      thigh.position.set(0, -0.24, 0);
      legPivot.add(thigh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.47, 0);
      legPivot.add(kneePivot);

      const shin = makeOutlined(new THREE.CylinderGeometry(0.078, 0.102, 0.42, 8), pantsMat, 1.045);
      shin.position.set(0, -0.20, 0);
      kneePivot.add(shin);

      const boot = makeOutlined(new THREE.BoxGeometry(0.13, 0.13, 0.26), bootMat, 1.055);
      boot.position.set(0, -0.41, 0.055);
      kneePivot.add(boot);

      if (isSeated) {
        legPivot.rotation.x = -1.25;
        kneePivot.rotation.x = 1.25;
      } else {
        legPivot.rotation.z = side * 0.09;
      }
      hips.add(legPivot);
      return { legPivot, kneePivot };
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);

    // Broad V-Taper Torso Pivot
    const torso = new THREE.Group();
    torso.position.set(0, 0.06, 0);
    hips.add(torso);

    const chest = makeOutlined(new THREE.CylinderGeometry(0.285, 0.185, 0.54, 10), jacketMat, 1.045);
    chest.scale.set(1.08, 1, 0.68);
    chest.position.set(0, 0.28, 0);
    torso.add(chest);

    // Graphic undershirt strip in open vest/jacket
    const tee = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.48, 0.14), shirtMat);
    tee.position.set(0, 0.29, 0.135);
    torso.add(tee);

    // Sculpted rocker jacket lapels
    for (const s of [-1, 1]) {
      const lapel = makeOutlined(new THREE.BoxGeometry(0.09, 0.28, 0.06), jacketMat, 1.06);
      lapel.position.set(s * 0.13, 0.40, 0.185);
      lapel.rotation.z = s * -0.28;
      torso.add(lapel);
      // Studded shoulder pad silhouette
      const shCap = makeOutlined(new THREE.SphereGeometry(0.115, 8, 8), jacketMat, 1.055);
      shCap.position.set(s * 0.30, 0.50, 0);
      torso.add(shCap);
    }

    // Neck & Head Pivot
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.58, 0.01);
    torso.add(headPivot);

    const neckMesh = makeOutlined(new THREE.CylinderGeometry(0.075, 0.088, 0.14, 8), skinMat, 1.06);
    neckMesh.position.set(0, 0.06, 0);
    headPivot.add(neckMesh);

    // Sculpted angular comic-rock skull
    const cranium = makeOutlined(new THREE.SphereGeometry(0.165, 10, 10), skinMat, 1.05);
    cranium.scale.set(0.92, 1.12, 0.96);
    cranium.position.set(0, 0.23, 0.01);
    headPivot.add(cranium);

    // Angular jaw/chin (pivots down on vocalist when singing!)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.17, 0.03);
    headPivot.add(jawPivot);
    const jaw = makeOutlined(new THREE.BoxGeometry(0.16, 0.10, 0.14), skinMat, 1.05);
    jaw.position.set(0, -0.02, 0.05);
    jawPivot.add(jaw);

    if (isVocalist) {
      const mouth = new THREE.Mesh(
        new THREE.BoxGeometry(0.095, 0.032, 0.02),
        new THREE.MeshBasicMaterial({ color: 0x1a0406 })
      );
      mouth.position.set(0, 0.006, 0.125);
      jawPivot.add(mouth);
    }

    // Stylized nose bridge
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.085, 5), skinMat);
    nose.rotation.x = Math.PI * 0.42;
    nose.position.set(0, 0.215, 0.17);
    headPivot.add(nose);

    // Wrap-around dark punk shades (unmistakable PS2 GH attitude, zero uncanny valley eyes!)
    const shades = makeOutlined(new THREE.BoxGeometry(0.27, 0.068, 0.11), new THREE.MeshBasicMaterial({ color: 0x050508 }), 1.06);
    shades.position.set(0, 0.26, 0.125);
    headPivot.add(shades);
    const shadeBridge = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.016, 0.02), silverMat);
    shadeBridge.position.set(0, 0.29, 0.185);
    headPivot.add(shadeBridge);

    // Distinct PS2 Hairstyles
    if (hairStyle === 'metal') {
      // Long layered rock hair + headband
      const crown = makeOutlined(new THREE.SphereGeometry(0.175, 9, 8), hairMat, 1.045);
      crown.scale.set(1.04, 1.02, 1.08);
      crown.position.set(0, 0.29, -0.01);
      headPivot.add(crown);
      for (const s of [-1, 0, 1]) {
        const lock = makeOutlined(new THREE.ConeGeometry(0.095, 0.46, 6), hairMat, 1.05);
        lock.position.set(s * 0.12, 0.10, -0.11);
        lock.rotation.x = 0.22;
        lock.rotation.z = s * -0.16;
        headPivot.add(lock);
      }
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.018, 6, 14), toonMat(0xa81818));
      band.rotation.x = Math.PI / 2 - 0.12;
      band.position.set(0, 0.31, 0.01);
      headPivot.add(band);
    } else if (hairStyle === 'mohawk') {
      // Tall crimson-tipped punk mohawk spikes!
      const tipMat = toonMat(0xc41a1a);
      for (let i = 0; i < 6; i++) {
        const spike = makeOutlined(new THREE.ConeGeometry(0.055, 0.28 - Math.abs(i - 2.5) * 0.03, 5), i % 2 === 0 ? tipMat : hairMat, 1.06);
        spike.position.set(0, 0.44 - Math.abs(i - 2.5) * 0.02, 0.09 - i * 0.065);
        spike.rotation.x = -0.35 + i * 0.2;
        headPivot.add(spike);
      }
      const base = makeOutlined(new THREE.SphereGeometry(0.155, 8, 8), toonMat(0x282325), 1.045);
      base.position.set(0, 0.29, -0.02);
      headPivot.add(base);
    } else if (hairStyle === 'bandana') {
      // Knotted red rock bandana + dark tail behind
      const wrap = makeOutlined(new THREE.SphereGeometry(0.172, 9, 8), toonMat(0xa61616), 1.05);
      wrap.scale.set(1.02, 0.85, 1.05);
      wrap.position.set(0, 0.31, -0.01);
      headPivot.add(wrap);
      const tail = makeOutlined(new THREE.ConeGeometry(0.06, 0.24, 5), toonMat(0xa61616), 1.06);
      tail.position.set(0, 0.26, -0.22);
      tail.rotation.x = 1.2;
      headPivot.add(tail);
    } else if (hairStyle === 'goth') {
      // Asymmetric raven + crimson punk bob
      const bob = makeOutlined(new THREE.SphereGeometry(0.185, 9, 8), hairMat, 1.045);
      bob.position.set(0, 0.29, -0.02);
      headPivot.add(bob);
      const streak = makeOutlined(new THREE.ConeGeometry(0.075, 0.32, 6), toonMat(0x9e1628), 1.055);
      streak.position.set(-0.14, 0.20, 0.04);
      streak.rotation.z = -0.45;
      headPivot.add(streak);
      const tail = makeOutlined(new THREE.ConeGeometry(0.13, 0.38, 6), hairMat, 1.05);
      tail.position.set(0.04, 0.14, -0.14);
      tail.rotation.x = 0.25;
      headPivot.add(tail);
    }

    // Articulated Arms (Upper Arm + Elbow Pivot + Forearm + Studded Wristband + Fist)
    const makeArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.32, 0.48, 0);
      torso.add(shoulder);

      const upper = makeOutlined(new THREE.CylinderGeometry(0.068, 0.056, 0.32, 7), skinMat, 1.05);
      upper.position.set(0, -0.15, 0);
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.set(0, -0.30, 0);
      shoulder.add(elbow);

      const fore = makeOutlined(new THREE.CylinderGeometry(0.058, 0.048, 0.30, 7), skinMat, 1.05);
      fore.position.set(0, -0.14, 0);
      elbow.add(fore);

      const cuff = makeOutlined(new THREE.CylinderGeometry(0.057, 0.057, 0.07, 8), toonMat(0x111012), 1.05);
      cuff.position.set(0, -0.22, 0);
      elbow.add(cuff);

      const hand = makeOutlined(new THREE.SphereGeometry(0.054, 7, 7), skinMat, 1.06);
      hand.position.set(0, -0.29, 0);
      elbow.add(hand);

      return { shoulder, elbow, hand };
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);

    return { root, hips, torso, headPivot, jawPivot, armL, armR, legL, legR };
  }

  /* ==================== STAGE, DRUM KIT & AMP WALLS ==================== */

  function buildMarshallDoubleStack(cabTex, headTex) {
    const g = new THREE.Group();
    const tolex = toonMat(0x161211);
    const cabMat = new THREE.MeshStandardMaterial({ map: cabTex, roughness: 0.85, metalness: 0.1 });
    const headMat = new THREE.MeshStandardMaterial({ map: headTex, roughness: 0.5, metalness: 0.35 });

    // Bottom 4x12 straight cabinet
    const bot = makeOutlined(new THREE.BoxGeometry(1.15, 1.02, 0.62), tolex, 1.025);
    bot.position.y = 0.51;
    g.add(bot);
    const botGrill = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.94), cabMat);
    botGrill.position.set(0, 0.51, 0.316);
    g.add(botGrill);
    ampSpeakerMeshes.push(botGrill);

    // Top 4x12 angled cabinet
    const top = makeOutlined(new THREE.BoxGeometry(1.15, 1.02, 0.56), tolex, 1.025);
    top.position.set(0, 1.54, -0.02);
    g.add(top);
    const topGrill = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.94), cabMat);
    topGrill.position.set(0, 1.54, 0.266);
    topGrill.rotation.x = -0.06;
    g.add(topGrill);
    ampSpeakerMeshes.push(topGrill);

    // Valve amp head
    const head = makeOutlined(new THREE.BoxGeometry(1.08, 0.44, 0.46), tolex, 1.03);
    head.position.set(0, 2.27, -0.04);
    g.add(head);
    const headFace = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.38), headMat);
    headFace.position.set(0, 2.27, 0.194);
    g.add(headFace);

    return g;
  }

  function buildDrumKit(kickSkinTex) {
    const kit = new THREE.Group();
    const shellMat = toonMat(0x8e1212); // Blood-crimson lacquered shells
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd9e0e6, metalness: 0.85, roughness: 0.2 });
    const headMat = toonMat(0xe8dcc2);
    const cymbalMat = new THREE.MeshStandardMaterial({ color: 0xdcb448, metalness: 0.88, roughness: 0.24, side: THREE.DoubleSide });

    // 22" Bass/Kick Drum with custom winged-star front skin
    const kickGroup = new THREE.Group();
    kickGroup.position.set(0, 0.56, 0.35);
    kit.add(kickGroup);

    const kickShell = makeOutlined(new THREE.CylinderGeometry(0.56, 0.56, 0.62, 16), shellMat, 1.03);
    kickShell.rotation.x = Math.PI / 2;
    kickGroup.add(kickShell);

    const kickSkin = new THREE.Mesh(
      new THREE.CircleGeometry(0.53, 20),
      new THREE.MeshBasicMaterial({ map: kickSkinTex })
    );
    kickSkin.position.set(0, 0, 0.316);
    kickGroup.add(kickSkin);

    // Snare Drum on chrome stand
    const snareStand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.68, 6), chromeMat);
    snareStand.position.set(-0.36, 0.34, -0.10);
    kit.add(snareStand);
    const snareDrum = makeOutlined(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 12), chromeMat, 1.04);
    snareDrum.position.set(-0.36, 0.72, -0.10);
    kit.add(snareDrum);
    const snareHead = new THREE.Mesh(new THREE.CircleGeometry(0.20, 12), headMat);
    snareHead.rotation.x = -Math.PI / 2;
    snareHead.position.set(-0.36, 0.805, -0.10);
    kit.add(snareHead);

    // Twin Rack Toms
    const tomL = makeOutlined(new THREE.CylinderGeometry(0.18, 0.18, 0.24, 12), shellMat, 1.04);
    tomL.position.set(-0.22, 1.15, 0.18);
    tomL.rotation.x = -0.35;
    kit.add(tomL);
    const tomR = makeOutlined(new THREE.CylinderGeometry(0.20, 0.20, 0.26, 12), shellMat, 1.04);
    tomR.position.set(0.22, 1.13, 0.18);
    tomR.rotation.x = -0.35;
    kit.add(tomR);

    // Floor Tom
    const floorTom = makeOutlined(new THREE.CylinderGeometry(0.28, 0.28, 0.44, 12), shellMat, 1.04);
    floorTom.position.set(0.62, 0.56, -0.12);
    kit.add(floorTom);

    // Hi-Hat Stand + Discs
    const hhStand = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.05, 6), chromeMat);
    hhStand.position.set(-0.78, 0.52, 0.08);
    kit.add(hhStand);
    const hhDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.025, 14), cymbalMat);
    hhDisc.position.set(-0.78, 1.04, 0.08);
    kit.add(hhDisc);

    // Left & Right Overhead Crash Cymbals on Spring-Tilt Pivots
    const makeCrash = (x, y, z, r) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, y, 6), chromeMat);
      pole.position.set(x, y * 0.5, z);
      kit.add(pole);
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const disc = new THREE.Mesh(new THREE.ConeGeometry(r, 0.045, 16), cymbalMat);
      disc.position.y = 0.01;
      pivot.add(disc);
      kit.add(pivot);
      return pivot;
    };
    const crashLPivot = makeCrash(-0.76, 1.66, 0.42, 0.34);
    const crashRPivot = makeCrash(0.84, 1.62, 0.32, 0.38);

    // Drum Throne (seat)
    const throne = makeOutlined(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 10), toonMat(0x161212), 1.04);
    throne.position.set(0, 0.58, -0.58);
    kit.add(throne);

    return { kit, kickGroup, snareHead, tomL, tomR, hhDisc, crashLPivot, crashRPivot };
  }

  function buildStageScene() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060305);
    scene.fog = new THREE.FogExp2(0x070306, 0.036);

    camera = new THREE.PerspectiveCamera(46, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 65);
    camera.position.set(0, 1.85, 6.45);
    camera.lookAt(0, 1.38, -0.75);

    toonGradMap = makeToonRamp();
    const woodTex = createStageWoodTexture();
    const brickTex = createBrickWallTexture();
    const bannerTex = createBannerTexture();
    const cabTex = createMarshallCabTexture();
    const headTex = createMarshallHeadTexture();
    const kickSkinTex = createKickDrumSkinTexture();
    const flareTex = createFlareTexture();
    const sparkTex = createSparkTexture();
    const leatherTex = createLeatherTexture('#181416', null);
    const denimTex = createLeatherTexture('#1a2232', null);

    // 1. Lights (Warm PS2 tungsten amber + crimson left + cold rock cyan/blue right rim)
    stageAmbient = new THREE.AmbientLight(0x3a2a2e, 0.72);
    scene.add(stageAmbient);

    keyLight = new THREE.DirectionalLight(0xffe0b2, 1.25);
    keyLight.position.set(1.5, 6.5, 5.5);
    scene.add(keyLight);

    rimLeftLight = new THREE.PointLight(0xff4222, 2.2, 18, 1.4);
    rimLeftLight.position.set(-4.6, 3.8, 1.2);
    scene.add(rimLeftLight);

    rimRightLight = new THREE.PointLight(0x3898ff, 2.0, 18, 1.4);
    rimRightLight.position.set(4.6, 3.8, 1.2);
    scene.add(rimRightLight);

    drumSpotLight = new THREE.PointLight(0xffb454, 1.8, 11, 1.6);
    drumSpotLight.position.set(0, 4.2, -2.0);
    scene.add(drumSpotLight);

    // 2. Scuffed Club Stage Floor & Steel Stage Lip
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(15, 10),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.72, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -0.6);
    scene.add(floor);

    const lip = makeOutlined(new THREE.BoxGeometry(15, 1.4, 0.4), toonMat(0x131010), 1.01);
    lip.position.set(0, -0.7, 2.15);
    scene.add(lip);

    // 3. Dive-Bar Brick Back Wall & Distressed Winged-Star Backdrop Banner
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 7.5),
      new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.92, metalness: 0.05 })
    );
    backWall.position.set(0, 3.2, -4.65);
    scene.add(backWall);

    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 2.8),
      new THREE.MeshBasicMaterial({ map: bannerTex })
    );
    banner.position.set(0, 2.95, -4.52);
    scene.add(banner);

    // 4. Elevated Steel-Trimmed Drum Riser
    const riser = makeOutlined(new THREE.BoxGeometry(4.2, 0.48, 2.7), toonMat(0x1b1514), 1.018);
    riser.position.set(0, 0.24, -2.65);
    scene.add(riser);
    const riserTrim = new THREE.Mesh(
      new THREE.BoxGeometry(4.24, 0.055, 2.74),
      new THREE.MeshStandardMaterial({ color: 0xc99c42, metalness: 0.65, roughness: 0.35 })
    );
    riserTrim.position.set(0, 0.46, -2.65);
    scene.add(riserTrim);

    // 5. Flanking Angled Marshall 4x12 Double-Stack Walls
    const stackConfigs = [
      { x: -3.55, z: -2.25, ry: 0.36 },
      { x: -4.75, z: -1.45, ry: 0.56 },
      { x: 3.55, z: -2.25, ry: -0.36 },
      { x: 4.75, z: -1.45, ry: -0.56 }
    ];
    for (const cfg of stackConfigs) {
      const stk = buildMarshallDoubleStack(cabTex, headTex);
      stk.position.set(cfg.x, 0, cfg.z);
      stk.rotation.y = cfg.ry;
      scene.add(stk);
    }

    // 6. Four Front Wedge Monitors (Also Pyro Fountain Emitters!)
    const wedgeMat = toonMat(0x151314);
    for (const wx of [-2.8, -0.95, 0.95, 2.8]) {
      const wedge = makeOutlined(new THREE.BoxGeometry(0.95, 0.34, 0.52), wedgeMat, 1.03);
      wedge.position.set(wx, 0.14, 1.72);
      wedge.rotation.x = -0.38;
      scene.add(wedge);
    }

    // 7. Overhead Steel Lighting Truss + 7 Volumetric Par-Can Spotlights & Lens Flares
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x262426, metalness: 0.72, roughness: 0.4 });
    const trussBar = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.24, 0.24), trussMat);
    trussBar.position.set(0, 4.65, -1.65);
    scene.add(trussBar);
    for (const tx of [-5.2, 5.2]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.0, 0.24), trussMat);
      pillar.position.set(tx, 2.4, -1.65);
      scene.add(pillar);
    }

    const parCols = [0xd9381e, 0xff9e2c, 0xffe066, 0xff4222, 0x3898ff, 0xff9e2c, 0xc92434];
    parBeams.length = 0;
    parFlares.length = 0;
    for (let i = 0; i < 7; i++) {
      const px = (i - 3) * 1.48;
      const can = makeOutlined(new THREE.CylinderGeometry(0.11, 0.15, 0.26, 8), toonMat(0x111011), 1.04);
      can.position.set(px, 4.46, -1.55);
      can.rotation.x = 0.28;
      scene.add(can);

      const beamGeom = new THREE.ConeGeometry(1.18, 5.2, 16, 1, true);
      beamGeom.translate(0, -2.6, 0);
      const beamMat = new THREE.MeshBasicMaterial({
        color: parCols[i],
        transparent: true,
        opacity: 0.085,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const beam = new THREE.Mesh(beamGeom, beamMat);
      beam.position.set(px, 4.42, -1.52);
      beam.rotation.x = 0.28;
      beam.userData = { baseHue: new THREE.Color(parCols[i]).getHSL({ h: 0, s: 0, l: 0 }).h, idx: i };
      scene.add(beam);
      parBeams.push(beam);

      const flare = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flareTex,
        color: parCols[i],
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      flare.position.set(px, 4.35, -1.35);
      flare.scale.set(0.95, 0.95, 1);
      scene.add(flare);
      parFlares.push(flare);
    }

    // 8. Build the 4-Piece PS2 Rock Band!

    // --- A. LEAD GUITARIST "AXEL" (Stage Right) ---
    const gChar = buildRockCharacter({
      skinColor: 0xe4ba9c,
      jacketColor: 0x1c2536,
      shirtColor: 0x181517,
      pantsColor: 0x141720,
      hairColor: 0x140e0e,
      hairStyle: 'metal',
      hasJacketTex: denimTex
    });
    gChar.root.position.set(2.15, 0, -0.25);
    gChar.root.rotation.y = -0.34;
    const gPivot = new THREE.Group();
    gPivot.position.set(0.06, 0.14, 0.24);
    gPivot.rotation.set(0.06, 0.10, 0.92); // Neck pointing across left shoulder
    const gMesh = buildFlyingVGuitar(0xb8161a, 0xeadcc0);
    gPivot.add(gMesh);
    gChar.torso.add(gPivot);
    scene.add(gChar.root);
    guitarist = { ...gChar, guitarPivot: gPivot };

    // --- B. LEAD SINGER "JOHNNY" (Center Front + Chrome Shure-55 Boom Mic) ---
    const vChar = buildRockCharacter({
      skinColor: 0xdcb193,
      jacketColor: 0x141214,
      shirtColor: 0xb01919,
      pantsColor: 0x181518,
      hairColor: 0x110e10,
      hairStyle: 'mohawk',
      hasJacketTex: leatherTex,
      isVocalist: true
    });
    vChar.root.position.set(-0.20, 0, 0.65);
    vChar.root.rotation.y = 0.06;
    scene.add(vChar.root);

    // Vintage Shure-55 chrome stand anchored at floor in front of singer
    const micStandPivot = new THREE.Group();
    micStandPivot.position.set(-0.18, 0, 1.05);
    const baseDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.21, 0.045, 12),
      toonMat(0x18181c)
    );
    baseDisc.position.y = 0.022;
    micStandPivot.add(baseDisc);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xcbd2d9, metalness: 0.85, roughness: 0.22 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 1.56, 8), poleMat);
    pole.position.y = 0.78;
    micStandPivot.add(pole);
    const micHead = makeOutlined(new THREE.BoxGeometry(0.09, 0.13, 0.08), poleMat, 1.05);
    micHead.position.set(0, 1.58, -0.02);
    micHead.rotation.x = 0.26;
    micStandPivot.add(micHead);
    scene.add(micStandPivot);
    vocalist = { ...vChar, micStandPivot };

    // --- C. DRUMMER "STICKS" (Upstage Center on Elevated Riser + 7-Piece Kit) ---
    const kit = buildDrumKit(kickSkinTex);
    kit.kit.position.set(0, 0.48, -2.55);
    scene.add(kit.kit);

    const dChar = buildRockCharacter({
      skinColor: 0xd9ad8e,
      jacketColor: 0x262121,
      shirtColor: 0x161414,
      pantsColor: 0x141418,
      hairColor: 0x140e0e,
      hairStyle: 'bandana',
      isSeated: true
    });
    dChar.root.position.set(0, 0.48, -3.12);
    // Drumsticks held in hands
    const stickMat = toonMat(0xe2c794);
    const stickL = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.015, 0.46, 5), stickMat);
    stickL.rotation.x = Math.PI * 0.45;
    stickL.position.set(0, -0.28, 0.20);
    dChar.armL.elbow.add(stickL);
    const stickR = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.015, 0.46, 5), stickMat);
    stickR.rotation.x = Math.PI * 0.45;
    stickR.position.set(0, -0.28, 0.20);
    dChar.armR.elbow.add(stickR);
    scene.add(dChar.root);
    drummer = { ...dChar, kit };

    // --- D. BASSIST "PANDORA" (Stage Left) ---
    const bChar = buildRockCharacter({
      skinColor: 0xe9d2c8,
      jacketColor: 0x141218,
      shirtColor: 0x7a1224,
      pantsColor: 0x101015,
      hairColor: 0x0d0a10,
      hairStyle: 'goth',
      hasJacketTex: leatherTex
    });
    bChar.root.position.set(-2.25, 0, -0.35);
    bChar.root.rotation.y = 0.36;
    const bPivot = new THREE.Group();
    bPivot.position.set(0.04, 0.12, 0.24);
    bPivot.rotation.set(0.06, 0.08, 0.86);
    bPivot.add(buildThunderbirdBass());
    bChar.torso.add(bPivot);
    scene.add(bChar.root);
    bassist = { ...bChar, bassPivot: bPivot };

    // 9. Dark Rim-Lit Foreground Crowd Silhouette Pit (InstancedMesh, low edge framing!)
    const crowdN = 42;
    const crowdMat = new THREE.MeshStandardMaterial({ color: 0x0a0608, roughness: 0.9, metalness: 0.0 });
    crowdHeads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.18, 7, 6), crowdMat, crowdN);
    crowdTorsos = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.72, 0.26), crowdMat, crowdN);
    crowdArmsL = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.048, 0.062, 0.56, 5), crowdMat, crowdN);
    crowdArmsR = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.048, 0.062, 0.56, 5), crowdMat, crowdN);
    crowdBaseData = [];
    for (let i = 0; i < crowdN; i++) {
      const row = i % 2;
      const x = ((i / crowdN) - 0.5) * 10.6 + (Math.random() - 0.5) * 0.28;
      const z = 2.85 + row * 0.65 + (Math.random() - 0.5) * 0.25;
      const y = -0.78 - row * 0.16;
      const phase = Math.random() * Math.PI * 2;
      const raisesArm = Math.random() > 0.35;
      crowdBaseData.push({ x, y, z, phase, raisesArm, row });
    }
    scene.add(crowdHeads, crowdTorsos, crowdArmsL, crowdArmsR);

    // 10. Pre-Allocated Pyro Spark Fountain Pool (Star Power / Vocal Overdrive)
    pyroPosArr = new Float32Array(PYRO_COUNT * 3);
    pyroVelArr = new Float32Array(PYRO_COUNT * 3);
    pyroLifeArr = new Float32Array(PYRO_COUNT);
    pyroColorArr = new Float32Array(PYRO_COUNT * 3);
    for (let i = 0; i < PYRO_COUNT; i++) {
      pyroPosArr[i * 3 + 1] = -99;
      pyroLifeArr[i] = 0;
    }
    const pyroGeom = new THREE.BufferGeometry();
    pyroGeom.setAttribute('position', new THREE.BufferAttribute(pyroPosArr, 3));
    pyroGeom.setAttribute('color', new THREE.BufferAttribute(pyroColorArr, 3));
    const pyroMat = new THREE.PointsMaterial({
      map: sparkTex,
      size: 0.28,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    pyroPoints = new THREE.Points(pyroGeom, pyroMat);
    scene.add(pyroPoints);
  }

  function ensureInitialized() {
    if (initialized) return true;
    canvasEl = document.getElementById('stage-3d-canvas');
    dimEl = document.getElementById('stage-3d-dim');
    if (!canvasEl || typeof window.THREE === 'undefined') return false;

    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvasEl,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;

      tmpPos = new THREE.Vector3();
      tmpLook = new THREE.Vector3();
      tmpColor = new THREE.Color();
      tmpMat = new THREE.Matrix4();
      dummyObj.obj = new THREE.Object3D();

      buildStageScene();
      window.addEventListener('resize', handleResize);
      initialized = true;
      applyDimStyle();
      return true;
    } catch (err) {
      console.warn('Stage3D WebGL init skipped:', err.message);
      return false;
    }
  }

  function handleResize() {
    if (!initialized || !renderer || !camera) return;
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function applyDimStyle() {
    if (!dimEl) dimEl = document.getElementById('stage-3d-dim');
    if (dimEl) {
      dimEl.style.background = `rgba(4, 3, 4, ${(prefs.dimPct / 100).toFixed(2)})`;
    }
  }

  function syncDomVisibility() {
    if (!canvasEl) canvasEl = document.getElementById('stage-3d-canvas');
    if (!dimEl) dimEl = document.getElementById('stage-3d-dim');
    const show = Boolean(prefs.enabled && stageVisible && initialized);
    if (canvasEl) canvasEl.classList.toggle('hidden', !show);
    if (dimEl) dimEl.classList.toggle('hidden', !show);
    document.body.classList.toggle('stage-3d-active', show);
  }

  /* ==================== PUBLIC API & SONG DATA INGEST ==================== */

  function isEnabled() {
    return prefs.enabled;
  }

  function setEnabled(bool) {
    prefs.enabled = Boolean(bool);
    savePrefs();
    if (prefs.enabled && stageVisible) {
      ensureInitialized();
      handleResize();
    }
    syncDomVisibility();
  }

  function getDimPct() {
    return prefs.dimPct;
  }

  function setDimPct(pct) {
    prefs.dimPct = Math.max(0, Math.min(75, Math.round(Number(pct) || 0)));
    savePrefs();
    applyDimStyle();
  }

  function setStageVisible(visible) {
    stageVisible = Boolean(visible);
    if (stageVisible && prefs.enabled) {
      ensureInitialized();
      handleResize();
    }
    syncDomVisibility();
  }

  function setSongData({ parsedChart = null, gameMode = 'fret', activeInstrument = 'guitar' } = {}) {
    const pc = parsedChart || {};
    const tracks = pc.tracks || {};
    const pickTrack = (inst) => {
      const t = tracks[inst];
      if (!t) return [];
      return (t.expert || t.hard || t.medium || t.easy)?.notes || [];
    };

    const gNotes = pickTrack('guitar').length ? pickTrack('guitar') : pickTrack('rhythm');
    const bNotes = pickTrack('bass');
    const activeTrk = tracks[activeInstrument];
    const solos = (activeTrk?.expert || activeTrk?.hard || tracks.guitar?.expert)?.solos || [];
    const bandCues = pc.bandCues || { drums: [], venueCuts: [] };

    songData = {
      gameMode,
      activeInstrument,
      guitarNotes: gNotes,
      bassNotes: bNotes,
      drumHits: Array.isArray(bandCues.drums) ? bandCues.drums : [],
      vocalNotes: pc.vocals?.notes || [],
      lyrics: pc.lyrics || [],
      beatLines: pc.beatLines || [],
      venueCuts: Array.isArray(bandCues.venueCuts) ? bandCues.venueCuts : [],
      solos
    };

    drumCursor = 0;
    guitarCursor = 0;
    bassCursor = 0;
    venueCursor = 0;
    lastBeatIndex = -1;
    lastSongTime = -999;

    anim.camCutTime = -10;
    anim.currentCam = gameMode === 'vocals' ? 'VOCALS' : 'STAGE';
    anim.lastVocalActiveAt = -10;
    anim.vocalSilentBeforeEnter = true;
    anim.spWasActive = false;
    anim.spDeployFlash = 0;
    anim.lastFallbackBeatAt = -10;
    anim.lastFallbackSnareAt = -10;

    // Estimate average BPM from beatLines if available
    if (songData.beatLines.length >= 4) {
      const b0 = songData.beatLines[1];
      const b1 = songData.beatLines[3];
      const dtBeat = (b1.time - b0.time) * 0.5;
      if (dtBeat > 0.25 && dtBeat < 1.2) anim.bpmEst = 60 / dtBeat;
    } else {
      anim.bpmEst = 124;
    }
  }

  function getCurrentCameraLabel() {
    return (CAM_PRESETS[anim.currentCam] || CAM_PRESETS.STAGE).label;
  }

  function forceNextCut() {
    anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % CAM_MODES_AUTO.length;
    anim.currentCam = CAM_MODES_AUTO[anim.lastCamRotateIdx];
    anim.camCutTime = lastSongTime;
    anim.camSeed += 1.37;
    return getCurrentCameraLabel();
  }

  function cycleCameraOverride() {
    const idx = CAM_CYCLE_ORDER.indexOf(anim.camOverride);
    anim.camOverride = CAM_CYCLE_ORDER[(idx + 1) % CAM_CYCLE_ORDER.length];
    if (anim.camOverride !== 'AUTO') {
      anim.currentCam = anim.camOverride;
      anim.camCutTime = lastSongTime;
    }
    return anim.camOverride;
  }

  function getCameraOverride() {
    return anim.camOverride;
  }

  /* ==================== SMART MULTI-TRACK CAMERA DIRECTOR ==================== */

  function countNotesInWindow(arr, startSec, endSec, timeKey = 'time') {
    if (!arr || !arr.length) return 0;
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid][timeKey] < startSec) lo = mid + 1;
      else hi = mid - 1;
    }
    let cnt = 0;
    for (let i = lo; i < arr.length && arr[i][timeKey] <= endSec; i++) cnt++;
    return cnt;
  }

  function isVocalsActiveAt(t, liveVocalRms) {
    if (liveVocalRms > 0.085) return true;
    const vn = songData.vocalNotes;
    if (vn.length) {
      let lo = 0, hi = vn.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (vn[mid].endTime < t - 0.15) lo = mid + 1;
        else hi = mid - 1;
      }
      if (lo < vn.length && vn[lo].startTime <= t + 0.35 && vn[lo].endTime >= t - 0.15) {
        return true;
      }
    }
    const ly = songData.lyrics;
    if (ly.length) {
      for (let i = 0; i < ly.length; i++) {
        const p = ly[i];
        if (p.time > t + 0.35) break;
        if (p.endTime >= t - 0.12) return true;
      }
    }
    return false;
  }

  function mapVenueTargetToCam(target) {
    switch (target) {
      case 'drums': return 'DRUMS';
      case 'vocals': return 'VOCALS';
      case 'bass': return 'BASS';
      case 'guitar_closeup': return 'SOLO';
      case 'guitar': return 'GUITAR';
      default: return 'STAGE';
    }
  }

  function updateCameraDirector(t, dt, { spActive, soloActive, audioEnergy, liveVocalRms, isDownbeat }) {
    anim.camCutClock += dt;

    if (anim.camOverride !== 'AUTO') {
      anim.currentCam = anim.camOverride;
      return;
    }

    const winStart = t - 0.12;
    const winEnd = t + 1.35;
    const winLen = winEnd - winStart;

    const gCount = countNotesInWindow(songData.guitarNotes, winStart, winEnd, 'time');
    const bCount = countNotesInWindow(songData.bassNotes, winStart, winEnd, 'time');
    const dCount = countNotesInWindow(songData.drumHits, winStart, winEnd, 't');
    const gNps = gCount / winLen;
    const dNps = dCount / winLen;
    const vocalNow = isVocalsActiveAt(t, liveVocalRms);
    const drumsPlaying = dCount > 0 || audioEnergy.kick > 0.30 || audioEnergy.mid > 0.28;
    const bassPlaying = bCount > 0 || audioEnergy.bass > 0.35;

    const vocalJustEntered = vocalNow && anim.vocalSilentBeforeEnter;
    if (vocalNow) {
      anim.lastVocalActiveAt = t;
      anim.vocalSilentBeforeEnter = false;
    } else if (t - anim.lastVocalActiveAt > 2.4) {
      anim.vocalSilentBeforeEnter = true;
    }

    const holdSec = t - anim.camCutTime;
    const spJustTriggered = spActive && (t - anim.spStartedAt < 1.6);

    // Check explicit VENUE track camera cut
    let venueTarget = null;
    while (venueCursor < songData.venueCuts.length && songData.venueCuts[venueCursor].t <= t + 0.08) {
      if (t - songData.venueCuts[venueCursor].t <= 0.25) {
        venueTarget = songData.venueCuts[venueCursor].target;
      }
      venueCursor++;
    }

    let nextCam = null;

    if (spJustTriggered && anim.currentCam !== 'ARENA' && anim.currentCam !== 'GUITAR') {
      nextCam = 'ARENA';
    } else if (venueTarget && holdSec >= 0.9) {
      nextCam = soloActive ? 'SOLO' : mapVenueTargetToCam(venueTarget);
    } else if (soloActive && holdSec >= 1.2) {
      nextCam = (Math.floor(t / 2.6) % 2 === 0) ? 'SOLO' : 'GUITAR';
    } else if (
      holdSec >= 0.85 &&
      ((drumsPlaying && gCount === 0 && !vocalNow && bCount === 0) || (dNps >= 4.6 && !soloActive && !vocalNow))
    ) {
      nextCam = 'DRUMS';
    } else if (
      holdSec >= 0.9 &&
      ((bCount > 0 || bassPlaying) && gCount === 0 && !vocalNow && dNps < 4.0)
    ) {
      nextCam = 'BASS';
    } else if (vocalJustEntered && holdSec >= 0.85 && !soloActive) {
      nextCam = songData.gameMode === 'vocals' ? 'VOCALS' : (gNps < 4.2 ? 'VOCALS' : 'DUO');
    } else if (holdSec >= 2.25 && (isDownbeat || holdSec >= 4.2)) {
      if (songData.gameMode === 'vocals') {
        const pool = vocalNow ? ['VOCALS', 'DUO', 'VOCALS', 'STAGE', 'DRUMS'] : ['STAGE', 'GUITAR', 'DRUMS', 'BASS', 'ARENA'];
        anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % pool.length;
        nextCam = pool[anim.lastCamRotateIdx];
      } else if (gNps >= 5.6) {
        nextCam = anim.currentCam === 'SOLO' ? 'GUITAR' : 'SOLO';
      } else if (vocalNow) {
        const pool = ['VOCALS', 'GUITAR', 'DUO', 'DRUMS', 'STAGE', 'BASS'];
        anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % pool.length;
        nextCam = pool[anim.lastCamRotateIdx];
      } else if (gCount > 0) {
        const pool = ['GUITAR', 'GUITAR', 'DRUMS', 'STAGE', 'GUITAR', 'BASS'];
        anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % pool.length;
        nextCam = pool[anim.lastCamRotateIdx];
      } else {
        const pool = CAM_MODES_AUTO;
        anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % pool.length;
        nextCam = pool[anim.lastCamRotateIdx];
      }
    }

    if (nextCam && nextCam !== anim.currentCam) {
      anim.currentCam = nextCam;
      anim.camCutTime = t;
      anim.camSeed += 1.91;
    }
  }

  /* ==================== PYRO SPARK FOUNTAIN UPDATER ==================== */

  function updatePyro(dt, spActive) {
    if (!pyroPoints) return;
    const emitters = [-2.8, -0.95, 0.95, 2.8];
    if (spActive) {
      let spawned = 0;
      for (let i = 0; i < PYRO_COUNT && spawned < 10; i++) {
        if (pyroLifeArr[i] <= 0) {
          const ex = emitters[pyroOriginIdx % emitters.length];
          pyroOriginIdx++;
          pyroPosArr[i * 3] = ex + (Math.random() - 0.5) * 0.25;
          pyroPosArr[i * 3 + 1] = 0.25;
          pyroPosArr[i * 3 + 2] = 1.68 + (Math.random() - 0.5) * 0.14;
          pyroVelArr[i * 3] = (Math.random() - 0.5) * 0.95;
          pyroVelArr[i * 3 + 1] = 3.8 + Math.random() * 2.8;
          pyroVelArr[i * 3 + 2] = -0.35 + (Math.random() - 0.5) * 0.65;
          pyroLifeArr[i] = 0.75 + Math.random() * 0.55;
          const cyan = i % 3 === 0;
          pyroColorArr[i * 3] = cyan ? 0.3 : 1.0;
          pyroColorArr[i * 3 + 1] = cyan ? 0.92 : 0.85;
          pyroColorArr[i * 3 + 2] = cyan ? 1.0 : 0.32;
          spawned++;
        }
      }
    }

    for (let i = 0; i < PYRO_COUNT; i++) {
      if (pyroLifeArr[i] > 0) {
        pyroLifeArr[i] -= dt;
        pyroVelArr[i * 3 + 1] -= 6.8 * dt;
        pyroPosArr[i * 3] += pyroVelArr[i * 3] * dt;
        pyroPosArr[i * 3 + 1] += pyroVelArr[i * 3 + 1] * dt;
        pyroPosArr[i * 3 + 2] += pyroVelArr[i * 3 + 2] * dt;
        if (pyroLifeArr[i] <= 0 || pyroPosArr[i * 3 + 1] < -0.5) {
          pyroLifeArr[i] = 0;
          pyroPosArr[i * 3 + 1] = -99;
        }
      }
    }
    pyroPoints.geometry.attributes.position.needsUpdate = true;
    pyroPoints.geometry.attributes.color.needsUpdate = true;
  }

  /* ==================== MAIN PER-FRAME 3D RENDER LOOP ==================== */

  function renderFrame({
    songTime = 0,
    dt = 0.016,
    spActive = false,
    soloActive = false,
    rockMeter = 0.6,
    heldFrets = null,
    liveVocalRms = 0,
    liveVocalPitch = 0
  } = {}) {
    if (!prefs.enabled || !stageVisible) return;
    if (!initialized && !ensureInitialized()) return;

    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // Rewind cursors cleanly if song looped/restarted or seeked backwards
    if (songTime < lastSongTime - 0.5) {
      drumCursor = 0;
      guitarCursor = 0;
      bassCursor = 0;
      venueCursor = 0;
      lastBeatIndex = -1;
      anim.camCutTime = songTime;
    }
    lastSongTime = songTime;

    const energy = window.AudioEngine?.getStageAudioEnergy
      ? window.AudioEngine.getStageAudioEnergy()
      : { kick: 0, bass: 0, mid: 0, high: 0, rms: 0 };

    // Star Power deploy detection
    if (spActive && !anim.spWasActive) {
      anim.spStartedAt = songTime;
      anim.spDeployFlash = 1.0;
    }
    anim.spWasActive = Boolean(spActive);
    anim.spDeployFlash = Math.max(0, anim.spDeployFlash - safeDt * 2.2);

    // Beat clock (from real beatLines if present, else BPM estimate)
    let isDownbeat = false;
    const bl = songData.beatLines;
    if (bl.length >= 2) {
      while (lastBeatIndex + 1 < bl.length && bl[lastBeatIndex + 1].time <= songTime) {
        lastBeatIndex++;
        if (bl[lastBeatIndex].isMeasure) isDownbeat = true;
      }
      const curBeat = bl[Math.max(0, lastBeatIndex)];
      const nxtBeat = bl[Math.min(bl.length - 1, lastBeatIndex + 1)];
      const span = Math.max(0.2, nxtBeat.time - curBeat.time);
      anim.beatPhase = Math.max(0, Math.min(1, (songTime - curBeat.time) / span));
    } else {
      const beatSec = 60 / anim.bpmEst;
      const prevIdx = Math.floor((songTime - safeDt) / beatSec);
      const curIdx = Math.floor(songTime / beatSec);
      if (curIdx > prevIdx && curIdx % 4 === 0) isDownbeat = true;
      anim.beatPhase = ((songTime / beatSec) % 1 + 1) % 1;
    }

    // --- 1. Trigger Real Chart Drum Hits (or Audio-Synced Fallback) ---
    if (songData.drumHits.length > 0) {
      while (drumCursor < songData.drumHits.length && songData.drumHits[drumCursor].t <= songTime + 0.015) {
        const hit = songData.drumHits[drumCursor];
        if (songTime - hit.t <= 0.14) {
          if (hit.lane === 0) anim.kickPulse = 1.0;
          else if (hit.lane === 1) anim.snareHit = 1.0;
          else if (hit.lane === 2) { anim.hihatHit = 1.0; anim.tomHitL = 0.65; }
          else if (hit.lane === 3) { anim.tomHitR = 0.9; anim.crashR = 0.55; anim.crashOscR = 0.45; }
          else if (hit.lane === 4) { anim.crashL = 1.0; anim.crashR = 0.9; anim.crashOscL = 0.85; anim.crashOscR = 0.72; }
        }
        drumCursor++;
      }
    } else {
      // Uncharted drums fallback driven by real audio kick/mid transients & beat
      if ((energy.kick > 0.44 || (anim.beatPhase < 0.09 && energy.rms > 0.16)) && songTime - anim.lastFallbackBeatAt > 0.24) {
        anim.kickPulse = Math.max(anim.kickPulse, 0.85);
        anim.lastFallbackBeatAt = songTime;
      }
      if ((energy.mid > 0.48 || (anim.beatPhase > 0.48 && anim.beatPhase < 0.58 && energy.rms > 0.16)) && songTime - anim.lastFallbackSnareAt > 0.28) {
        anim.snareHit = Math.max(anim.snareHit, 0.82);
        anim.hihatHit = 0.65;
        anim.lastFallbackSnareAt = songTime;
      }
    }

    // --- 2. Trigger Guitar Notes & Fret Position ---
    if (songData.guitarNotes.length > 0) {
      while (guitarCursor < songData.guitarNotes.length && songData.guitarNotes[guitarCursor].time <= songTime + 0.02) {
        const gn = songData.guitarNotes[guitarCursor];
        if (songTime - gn.time <= 0.18) {
          anim.guitarStrum = 1.0;
          const lane = (gn.lanes && gn.lanes[0] !== undefined && gn.lanes[0] <= 4) ? gn.lanes[0] : 2;
          anim.guitarFretTarget = lane / 4;
        }
        guitarCursor++;
      }
    } else if (energy.mid > 0.36 && Math.random() < 0.12) {
      anim.guitarStrum = 0.8;
    }

    // Override guitarist's left fretting hand with the player's actual held fret in Legends of Fret!
    if (heldFrets && heldFrets.length === 5) {
      let maxHeld = -1;
      for (let i = 0; i < 5; i++) if (heldFrets[i]) maxHeld = i;
      if (maxHeld >= 0) anim.guitarFretTarget = maxHeld / 4;
    }

    // --- 3. Trigger Bass Notes & Fret Position ---
    if (songData.bassNotes.length > 0) {
      while (bassCursor < songData.bassNotes.length && songData.bassNotes[bassCursor].time <= songTime + 0.02) {
        const bn = songData.bassNotes[bassCursor];
        if (songTime - bn.time <= 0.18) {
          anim.bassPluck = 1.0;
          const lane = (bn.lanes && bn.lanes[0] !== undefined && bn.lanes[0] <= 4) ? bn.lanes[0] : 1;
          anim.bassFretTarget = lane / 4;
        }
        bassCursor++;
      }
    } else if (energy.bass > 0.38) {
      anim.bassPluck = Math.max(anim.bassPluck, 0.72);
    }

    // --- 4. Vocalist Intensity & Jaw Sync ---
    const vocalNow = isVocalsActiveAt(songTime, liveVocalRms);
    if (liveVocalRms > 0.06) {
      anim.vocalOpen = Math.min(1, liveVocalRms * 5.2);
      if (liveVocalPitch > 36) anim.vocalPitchNorm = Math.max(0, Math.min(1, (liveVocalPitch - 48) / 28));
    } else if (vocalNow) {
      const syllWave = 0.45 + 0.45 * Math.sin(songTime * 11.5);
      anim.vocalOpen = syllWave;
      anim.vocalPitchNorm = 0.5 + 0.25 * Math.sin(songTime * 2.4);
    } else {
      anim.vocalOpen *= Math.exp(-safeDt * 12);
    }
    anim.vocalActiveSmooth += ((vocalNow ? 1 : 0) - anim.vocalActiveSmooth) * Math.min(1, safeDt * 7);

    // Decay animation envelopes
    const decay = (v, rate) => v * Math.exp(-safeDt * rate);
    anim.kickPulse = decay(anim.kickPulse, 10);
    anim.snareHit = decay(anim.snareHit, 13);
    anim.hihatHit = decay(anim.hihatHit, 14);
    anim.tomHitL = decay(anim.tomHitL, 12);
    anim.tomHitR = decay(anim.tomHitR, 12);
    anim.crashL = decay(anim.crashL, 6.5);
    anim.crashR = decay(anim.crashR, 6.5);
    anim.crashOscL = decay(anim.crashOscL, 2.8);
    anim.crashOscR = decay(anim.crashOscR, 2.8);
    anim.guitarStrum = decay(anim.guitarStrum, 13);
    anim.bassPluck = decay(anim.bassPluck, 10);
    anim.guitarFretSmooth += (anim.guitarFretTarget - anim.guitarFretSmooth) * Math.min(1, safeDt * 12);
    anim.bassFretSmooth += (anim.bassFretTarget - anim.bassFretSmooth) * Math.min(1, safeDt * 10);
    anim.guitarTilt += ((spActive ? 0.85 : 0) - anim.guitarTilt) * Math.min(1, safeDt * 5.5);

    const bob = Math.sin(anim.beatPhase * Math.PI * 2);
    const beatBounce = Math.abs(Math.sin(anim.beatPhase * Math.PI));

    // --- 5. Animate Lead Guitarist ("AXEL") ---
    if (guitarist) {
      const intense = soloActive || spActive ? 1.5 : 1.0;
      guitarist.hips.position.y = 0.94 - beatBounce * 0.045 * intense - (soloActive ? 0.05 : 0);
      guitarist.torso.rotation.x = 0.14 + bob * 0.09 * intense;
      guitarist.torso.rotation.y = Math.sin(songTime * 1.15) * 0.12;
      guitarist.headPivot.rotation.x = 0.18 + Math.sin(anim.beatPhase * Math.PI * 2 + 0.6) * 0.24 * intense;
      guitarist.guitarPivot.rotation.z = 0.92 + anim.guitarTilt * 0.62 + bob * 0.03;
      // Right strumming arm snaps across pickups
      guitarist.armR.shoulder.rotation.set(-0.55, 0.25, -0.35);
      guitarist.armR.elbow.rotation.set(-0.85 - anim.guitarStrum * 0.48, 0, -0.45);
      // Left fretting arm slides along the neck!
      const fPos = anim.guitarFretSmooth;
      guitarist.armL.shoulder.rotation.set(-0.68 - fPos * 0.24, -0.42, 0.58 - fPos * 0.28);
      guitarist.armL.elbow.rotation.set(-0.78 + fPos * 0.35, 0, 0.35);
    }

    // --- 6. Animate Lead Singer ("JOHNNY") ---
    if (vocalist) {
      const va = anim.vocalActiveSmooth;
      vocalist.hips.position.y = 0.94 - beatBounce * 0.035;
      vocalist.torso.rotation.x = 0.08 + va * 0.18 + bob * 0.06;
      vocalist.headPivot.rotation.x = -0.04 + va * (0.12 - anim.vocalPitchNorm * 0.18) + bob * 0.14 * (1 - va * 0.5);
      vocalist.jawPivot.rotation.x = anim.vocalOpen * 0.34;
      vocalist.micStandPivot.rotation.x = -va * 0.15;
      // Right arm grips the chrome mic stand when singing
      vocalist.armR.shoulder.rotation.set(-0.95 * va - 0.18 * (1 - va), 0, -0.18);
      vocalist.armR.elbow.rotation.set(-0.75 * va - 0.35 * (1 - va), 0, -0.25);
      // Left arm gestures expressively or throws fist during solo!
      if (soloActive || spActive) {
        vocalist.armL.shoulder.rotation.set(-2.35 + bob * 0.25, 0, 0.25);
        vocalist.armL.elbow.rotation.set(-0.45, 0, 0);
      } else {
        vocalist.armL.shoulder.rotation.set(-0.55 - va * 0.45 + Math.sin(songTime * 2.2) * 0.18, 0, 0.28);
        vocalist.armL.elbow.rotation.set(-0.85 + Math.sin(songTime * 3.1) * 0.2, 0, 0);
      }
    }

    // --- 7. Animate Drummer ("STICKS") & 7-Piece Drum Kit ---
    if (drummer) {
      const k = drummer.kit;
      drummer.torso.rotation.x = 0.16 + anim.kickPulse * 0.06 + bob * 0.05;
      drummer.headPivot.rotation.x = 0.16 + bob * 0.18;
      // Left arm hits snare / hihat / left crash
      const swingL = Math.max(anim.snareHit, anim.tomHitL, anim.crashL);
      drummer.armL.shoulder.rotation.set(-0.78 - anim.crashL * 0.95 + swingL * 0.35, -0.25, 0.25);
      drummer.armL.elbow.rotation.set(-0.72 + anim.snareHit * 0.52, 0, 0);
      // Right arm hits hihat / right tom / right crash
      const swingR = Math.max(anim.hihatHit, anim.tomHitR, anim.crashR);
      drummer.armR.shoulder.rotation.set(-0.82 - anim.crashR * 0.95 + swingR * 0.35, 0.22, -0.24);
      drummer.armR.elbow.rotation.set(-0.68 + swingR * 0.48, 0, 0);
      // Drum hardware punch & spring cymbal wobbles
      const kScale = 1 + anim.kickPulse * 0.075;
      k.kickGroup.scale.set(kScale, kScale, 1 + anim.kickPulse * 0.03);
      k.snareHead.scale.setScalar(1 + anim.snareHit * 0.06);
      k.tomL.scale.setScalar(1 + anim.tomHitL * 0.06);
      k.tomR.scale.setScalar(1 + anim.tomHitR * 0.06);
      k.hhDisc.position.y = 1.04 - anim.hihatHit * 0.025;
      k.crashLPivot.rotation.x = Math.sin(songTime * 28) * anim.crashOscL * 0.34;
      k.crashRPivot.rotation.x = Math.cos(songTime * 26) * anim.crashOscR * 0.34;
    }

    // --- 8. Animate Bassist ("PANDORA") ---
    if (bassist) {
      bassist.hips.position.y = 0.94 - beatBounce * 0.04;
      bassist.torso.rotation.x = 0.12 + bob * 0.07;
      bassist.torso.rotation.y = Math.cos(songTime * 0.95) * 0.14;
      bassist.headPivot.rotation.x = 0.14 + bob * 0.18;
      bassist.armR.shoulder.rotation.set(-0.50, 0.22, -0.32);
      bassist.armR.elbow.rotation.set(-0.82 - anim.bassPluck * 0.38, 0, -0.4);
      const bp = anim.bassFretSmooth;
      bassist.armL.shoulder.rotation.set(-0.64 - bp * 0.25, -0.45, 0.54 - bp * 0.22);
      bassist.armL.elbow.rotation.set(-0.74 + bp * 0.28, 0, 0.32);
    }

    // Speaker grills subtly pump with the kick drum!
    const cabPump = 1 + anim.kickPulse * 0.022;
    for (let i = 0; i < ampSpeakerMeshes.length; i++) {
      ampSpeakerMeshes[i].scale.set(cabPump, cabPump, 1);
    }

    // --- 9. Update Foreground Crowd Silhouette Pit ---
    if (crowdHeads && dummyObj.obj) {
      const d = dummyObj.obj;
      const hype = spActive ? 1.85 : (rockMeter > 0.72 ? 1.35 : 0.95);
      for (let i = 0; i < crowdBaseData.length; i++) {
        const c = crowdBaseData[i];
        const jump = Math.abs(Math.sin(songTime * 3.8 * hype + c.phase)) * 0.12 * hype;
        d.position.set(c.x, c.y + jump, c.z);
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        crowdTorsos.setMatrixAt(i, d.matrix);

        d.position.set(c.x, c.y + 0.52 + jump, c.z);
        d.updateMatrix();
        crowdHeads.setMatrixAt(i, d.matrix);

        const armRaise = c.raisesArm ? (spActive ? 0.55 : 0.34 + 0.12 * Math.sin(songTime * 5 + c.phase)) : -0.15;
        d.position.set(c.x - 0.28, c.y + 0.42 + jump + armRaise * 0.5, c.z);
        d.rotation.set(0, 0, 0.25);
        d.updateMatrix();
        crowdArmsL.setMatrixAt(i, d.matrix);

        d.position.set(c.x + 0.28, c.y + 0.42 + jump + (c.raisesArm ? armRaise * 0.45 : -0.1), c.z);
        d.rotation.set(0, 0, -0.25);
        d.updateMatrix();
        crowdArmsR.setMatrixAt(i, d.matrix);
      }
      crowdHeads.instanceMatrix.needsUpdate = true;
      crowdTorsos.instanceMatrix.needsUpdate = true;
      crowdArmsL.instanceMatrix.needsUpdate = true;
      crowdArmsR.instanceMatrix.needsUpdate = true;
    }

    // --- 10. Dynamic Stage Lighting, Volumetric Beams & Pyro ---
    const isLowRock = rockMeter < 0.28 && !spActive;
    for (let i = 0; i < parBeams.length; i++) {
      const b = parBeams[i];
      const f = parFlares[i];
      b.rotation.z = Math.sin(songTime * (spActive ? 1.85 : 0.72) + i * 0.95) * 0.42;
      b.rotation.x = 0.26 + Math.sin(songTime * 0.55 + i * 1.1) * 0.14;
      if (spActive) {
        tmpColor.setHSL(0.52 + 0.04 * Math.sin(songTime * 6 + i), 0.92, 0.62);
      } else if (isLowRock) {
        tmpColor.setRGB(0.88, 0.12, 0.10);
      } else {
        const hue = (b.userData.baseHue + songTime * 0.008) % 1;
        tmpColor.setHSL(hue, 0.85, 0.55);
      }
      b.material.color.copy(tmpColor);
      b.material.opacity = (spActive ? 0.12 : 0.068) + anim.kickPulse * 0.05 + anim.spDeployFlash * 0.14;
      f.material.color.copy(tmpColor);
      f.material.opacity = (spActive ? 0.92 : 0.58) + anim.kickPulse * 0.25;
    }

    if (spActive) {
      keyLight.color.setHex(0xc8f6ff);
      keyLight.intensity = 1.65 + anim.spDeployFlash * 1.2;
      rimLeftLight.color.setHex(0x28e0ff);
      rimRightLight.color.setHex(0x52c8ff);
      scene.fog.color.setHex(0x061622);
    } else if (isLowRock) {
      keyLight.color.setHex(0xff5236);
      keyLight.intensity = 1.05;
      rimLeftLight.color.setHex(0xd41414);
      rimRightLight.color.setHex(0x9e1212);
      scene.fog.color.setHex(0x160303);
    } else {
      keyLight.color.setHex(0xffe0b2);
      keyLight.intensity = 1.22 + anim.kickPulse * 0.22;
      rimLeftLight.color.setHex(0xff4222);
      rimRightLight.color.setHex(0x3898ff);
      scene.fog.color.setHex(0x070306);
    }

    updatePyro(safeDt, spActive);

    // --- 11. Smart Concert Camera Director (Hard-Cuts + Subtle Handheld Sway) ---
    updateCameraDirector(songTime, safeDt, {
      spActive,
      soloActive,
      audioEnergy: energy,
      liveVocalRms,
      isDownbeat
    });

    const preset = CAM_PRESETS[anim.currentCam] || CAM_PRESETS.STAGE;
    const shotAge = Math.max(0, songTime - anim.camCutTime);
    const driftT = Math.min(1, shotAge / 4.2);
    const swX = Math.sin(anim.camCutClock * 1.1 + anim.camSeed) * preset.swayX;
    const swY = Math.cos(anim.camCutClock * 0.85 + anim.camSeed) * preset.swayY;

    camera.position.set(
      preset.pos[0] + swX,
      preset.pos[1] + swY,
      preset.pos[2] + preset.dollyZ * driftT
    );
    camera.fov = preset.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(preset.look[0] + swX * 0.25, preset.look[1], preset.look[2]);

    renderer.render(scene, camera);
  }

  window.Stage3D = {
    isEnabled,
    setEnabled,
    getDimPct,
    setDimPct,
    setStageVisible,
    setSongData,
    renderFrame,
    getCurrentCameraLabel,
    forceNextCut,
    cycleCameraOverride,
    getCameraOverride
  };
})();
