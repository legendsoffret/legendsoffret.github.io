/* ==========================================================================
   LEGENDS OF FRET — Physical 3D Guitar Hero III Highway, 3D Star Gems &
   High-Voltage Forked Lightning Renderer
   ========================================================================== */

(function () {
  'use strict';

  const LANE_COLORS = [
    '#26e639', // Green
    '#e82525', // Red
    '#f5d316', // Yellow
    '#1c84f2', // Blue
    '#f27916'  // Orange
  ];

  const LANE_LIGHT = [
    '#8aff96',
    '#ff8a8a',
    '#fff28c',
    '#8ac4ff',
    '#ffb878'
  ];

  const LANE_DARK = [
    '#0b5c14',
    '#6b0b0d',
    '#6e5b00',
    '#083369',
    '#6e3200'
  ];

  const OPEN_COLOR = '#a828e6';
  const SP_CYAN = '#38e8ff';
  const SP_CYAN_LIGHT = '#d6fbff';
  const SP_CYAN_DARK = '#084e66';

  let PERSP_K = 3.05;
  let S_HORIZON = 1 / (1 + PERSP_K);
  let legacyHud=false;
  function setHudStyle(style){legacyHud=style==='legacy';PERSP_K=legacyHud?3.7:3.05;S_HORIZON=1/(1+PERSP_K);if(canvas)resize();}

  let canvas = null;
  let ctx = null;
  let dpr = 1;
  let width = 1280;
  let height = 720;

  const flames = [];
  const sparks = [];
  const shockwaves = [];
  const timingPopups = [];
  const lightningBolts = []; // Active forked lightning arcs!
  const pistonBounce = [0, 0, 0, 0, 0];

  let shudderTimer = 0;
  let screenFlashAlpha = 0;
  let railFlickerClock = 0;
  let cachedRailPointsL = [];
  let cachedRailPointsR = [];
  let currentLefty = false;
  let cachedFlashGradient = null;
  const verticalGradients = new Map();
  let cachedSideVignette = null;
  let cachedRailPathL = null;
  let cachedRailPathR = null;
  let meterTargetCache = null;
  let meterJoltAnimation = null;
  let meterJoltFrame = null;

  function init(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d', { alpha: true });
    resize();
    window.addEventListener('resize', resize);
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Gradient coordinates live in the canvas's logical CSS-pixel space.
    // Rebuild only when its backing store or viewport changes.
    cachedFlashGradient = ctx.createRadialGradient(width * 0.5, height * 0.845 * 0.6,
      40, width * 0.5, height * 0.845 * 0.6, Math.max(width, height) * 0.75);
    cachedFlashGradient.addColorStop(0, 'rgba(185, 250, 255, 0.45)');
    cachedFlashGradient.addColorStop(0.5, 'rgba(45, 225, 255, 0.20)');
    cachedFlashGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    meterTargetCache = null;
    verticalGradients.clear();
    cachedSideVignette = null;
    cachedRailPointsL = [];
    cachedRailPointsR = [];
    cachedRailPathL = null;
    cachedRailPathR = null;
  }

  function cachedVerticalGradient(key, topY, bottomY, stops) {
    let gradient = verticalGradients.get(key);
    if (!gradient) {
      gradient = ctx.createLinearGradient(0, topY, 0, bottomY);
      for (const [position, color] of stops) gradient.addColorStop(position, color);
      verticalGradients.set(key, gradient);
    }
    return gradient;
  }

  function horizonFade(u) {
    if (u <= 0.80) return 1.0;
    if (u >= 0.98) return 0.0;
    return (0.98 - u) / 0.18;
  }

  function projectDepth(u, geom) {
    const scale = 1 / (1 + PERSP_K * u);
    const tPersp = (1 - scale) / (1 - S_HORIZON);
    const y = geom.yStrike + (geom.yTop - geom.yStrike) * tPersp;
    const halfW = geom.halfWStrike * scale;
    return { y, halfW, scale };
  }

  function laneCenterX(lane, yProj, halfW, centerX, leftyFlip) {
    const idx = leftyFlip ? (4 - lane) : lane;
    const norm = (idx - 2) * 0.39;
    return centerX + norm * halfW;
  }

  function getHighwayGeometry() {
    const shakeX = shudderTimer > 0
      ? Math.sin(shudderTimer * 95) * shudderTimer * 48
      : 0;
    const centerX = width * 0.5 + shakeX;
    const yTop = Math.max(96, height * (legacyHud ? .32 : .26));
    const yStrike = height * (legacyHud ? .90 : .88);
    const halfWStrike = Math.min(282, Math.max(185, width * 0.232));
    return { centerX, yTop, yStrike, halfWStrike };
  }

  function getStarPowerMeterTargetPos() {
    if (meterTargetCache) return meterTargetCache;
    const spEl = document.getElementById('hud-sp-card');
    if (spEl) {
      const rect = spEl.getBoundingClientRect();
      if (rect.width > 0) {
        meterTargetCache = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
        return meterTargetCache;
      }
    }
    const leftBase = Math.max(16, width * 0.5 - 460);
    return { x: leftBase + 112, y: height - 175 };
  }

  /* ==================== FRACTAL FORKED LIGHTNING GENERATOR ==================== */

  function generateJaggedPath(x1, y1, x2, y2, displacement, segments = 12, bowY = 0) {
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const bx = x1 + (x2 - x1) * t;
      const by = y1 + (y2 - y1) * t + Math.sin(t * Math.PI) * bowY;
      if (i === 0 || i === segments) {
        pts.push({ x: bx, y: by });
      } else {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const env = Math.sin(t * Math.PI);
        const jitter = (Math.random() * 2 - 1) * displacement * env;
        pts.push({
          x: bx + nx * jitter + (Math.random() - 0.5) * displacement * 0.25,
          y: by + ny * jitter + (Math.random() - 0.5) * displacement * 0.25
        });
      }
    }
    return pts;
  }

  function makeLightningPath(pts) {
    if (typeof Path2D === 'undefined') return null;
    const path = new Path2D();
    path.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
    return path;
  }

  function spawnLightningBolt({ x1, y1, x2, y2, displacement = 34, widthScale = 1.0, duration = 0.34, forks = 2, bowY = 0, color = SP_CYAN }) {
    const buildBranches = () => {
      const main = generateJaggedPath(x1, y1, x2, y2, displacement, 13, bowY);
      const subForks = [];
      for (let f = 0; f < forks; f++) {
        const idx = 2 + Math.floor(Math.random() * (main.length - 5));
        const origin = main[idx];
        const angle = Math.atan2(y2 - y1, x2 - x1) + (Math.random() > 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.55);
        const forkLen = Math.hypot(x2 - x1, y2 - y1) * (0.24 + Math.random() * 0.22);
        subForks.push(
          generateJaggedPath(
            origin.x,
            origin.y,
            origin.x + Math.cos(angle) * forkLen,
            origin.y + Math.sin(angle) * forkLen,
            displacement * 0.55,
            6,
            0
          )
        );
      }
      return { main, subForks,
        mainPath: makeLightningPath(main), forkPaths: subForks.map(makeLightningPath) };
    };

    const built = buildBranches();
    lightningBolts.push({
      ...built,
      rebuild: buildBranches,
      flickerTimer: 0.032,
      widthScale,
      color,
      life: 1.0,
      decay: 1 / Math.max(0.08, duration)
    });
  }

  /**
   * 1. Mini electric sparks whenever you hit ANY Star Gem inside a Star Power phrase!
   */
  function triggerStarNoteArc(lanes) {
    const geom = getHighwayGeometry();
    const isOpen = lanes.length === 1 && lanes[0] === 7;
    const targets = isOpen ? [0, 2, 4] : lanes;

    for (const lane of targets) {
      if (lane < 0 || lane > 4) continue;
      const sx = laneCenterX(lane, geom.yStrike, geom.halfWStrike, geom.centerX, currentLefty);
      const sy = geom.yStrike;
      for (let k = 0; k < 2; k++) {
        spawnLightningBolt({
          x1: sx,
          y1: sy,
          x2: sx + (Math.random() - 0.5) * 95,
          y2: sy - 65 - Math.random() * 75,
          displacement: 18,
          widthScale: 0.72,
          duration: 0.16,
          forks: 1
        });
      }
    }
  }

  /**
   * 2. HUGE GUITAR HERO LIGHTNING PHRASE COMPLETION!
   * Jagged forked lightning erupts from the hit Star fret(s) AND arcs directly
   * into the Star Power Meter on the left of the stage!
   */
  function triggerStarPhraseLightning(lanes) {
    const geom = getHighwayGeometry();
    const meterPos = getStarPowerMeterTargetPos();
    const isOpen = lanes.length === 1 && lanes[0] === 7;
    const targets = isOpen ? [0, 2, 4] : lanes;

    screenFlashAlpha = Math.max(screenFlashAlpha, 0.34);

    // Restart the meter pulse without a synchronous forced layout inside
    // the note-hit path. Use the existing CSS look through compositor animation.
    const spCard = document.getElementById('hud-sp-card');
    if (spCard) {
      if (meterJoltAnimation) meterJoltAnimation.cancel();
      if (meterJoltFrame !== null) cancelAnimationFrame(meterJoltFrame);
      spCard.classList.remove('sp-jolt');
      if (typeof spCard.animate === 'function') {
        meterJoltAnimation = spCard.animate([
          { transform: 'scale(1.18)', borderColor: '#ffffff',
            backgroundColor: 'rgba(120, 245, 255, 0.42)',
            boxShadow: '0 0 38px #38e8ff, 0 0 16px #ffffff' },
          { transform: 'scale(1)', borderColor: '#38e8ff',
            backgroundColor: '#151110',
            boxShadow: '5px 5px 0 #000, 0 0 18px rgba(56, 232, 255, 0.55)' }
        ], { duration: 480, easing: 'ease-out' });
      } else {
        meterJoltFrame = requestAnimationFrame(() => {
          meterJoltFrame = requestAnimationFrame(() => {
            meterJoltFrame = null;
            spCard.classList.add('sp-jolt');
          });
        });
      }
    }

    for (const lane of targets) {
      if (lane < 0 || lane > 4) continue;
      const sx = laneCenterX(lane, geom.yStrike, geom.halfWStrike, geom.centerX, currentLefty);
      const sy = geom.yStrike;

      // Twin high-voltage bolts arcing upward & slamming into the Star Power Meter!
      spawnLightningBolt({
        x1: sx,
        y1: sy,
        x2: meterPos.x,
        y2: meterPos.y,
        displacement: 42,
        widthScale: 1.35,
        duration: 0.44,
        forks: 3,
        bowY: -95
      });
      spawnLightningBolt({
        x1: sx,
        y1: sy,
        x2: meterPos.x,
        y2: meterPos.y + 18,
        displacement: 28,
        widthScale: 0.9,
        duration: 0.36,
        forks: 2,
        bowY: -45
      });

      // Vertical skyward lightning burst out of the fret socket!
      spawnLightningBolt({
        x1: sx,
        y1: sy,
        x2: sx + (Math.random() - 0.5) * 70,
        y2: geom.yTop + 20,
        displacement: 36,
        widthScale: 1.15,
        duration: 0.38,
        forks: 3
      });
    }

    // Electric burst sparks around the Star Power Meter itself!
    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 190;
      sparks.push({
        x: meterPos.x,
        y: meterPos.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3 + Math.random() * 4,
        color: i % 2 === 0 ? '#ffffff' : SP_CYAN,
        life: 1.0,
        decay: 2.6
      });
    }
  }

  /**
   * 3. Whammying a Star Power Sustain: Continuous electric arc feeding the meter!
   */
  let whammyArcCooldown = 0;
  function triggerWhammyLightning(lanes, dt) {
    whammyArcCooldown -= dt;
    if (whammyArcCooldown > 0) return;
    whammyArcCooldown = 0.075;

    const geom = getHighwayGeometry();
    const meterPos = getStarPowerMeterTargetPos();
    const lane = (lanes[0] === 7 || lanes[0] === undefined) ? 2 : lanes[0];
    const sx = laneCenterX(lane, geom.yStrike, geom.halfWStrike, geom.centerX, currentLefty);

    spawnLightningBolt({
      x1: sx,
      y1: geom.yStrike,
      x2: meterPos.x,
      y2: meterPos.y,
      displacement: 26,
      widthScale: 0.78,
      duration: 0.12,
      forks: 1,
      bowY: -55
    });
  }

  /**
   * 4. DEPLOYING STAR POWER! Giant Sky-to-Strikeline Twin Thunderbolts!
   */
  function triggerStarPowerDeployLightning() {
    const geom = getHighwayGeometry();
    screenFlashAlpha = 0.62;
    shudderTimer = 0.18;

    const leftX = geom.centerX - geom.halfWStrike * 0.92;
    const rightX = geom.centerX + geom.halfWStrike * 0.92;

    spawnLightningBolt({
      x1: leftX - 60,
      y1: -10,
      x2: leftX,
      y2: geom.yStrike,
      displacement: 52,
      widthScale: 1.7,
      duration: 0.52,
      forks: 4
    });
    spawnLightningBolt({
      x1: rightX + 60,
      y1: -10,
      x2: rightX,
      y2: geom.yStrike,
      displacement: 52,
      widthScale: 1.7,
      duration: 0.52,
      forks: 4
    });
    // Cross-strikeline arc connecting all 5 sockets!
    spawnLightningBolt({
      x1: leftX,
      y1: geom.yStrike,
      x2: rightX,
      y2: geom.yStrike,
      displacement: 24,
      widthScale: 1.35,
      duration: 0.45,
      forks: 2
    });
  }

  /* ==================== HIT FLAMES & OVERSTRUM EFFECTS ==================== */

  function triggerHitEffect(lanes, isStarPowerActive, timingOffsetMs, showTimingPopup, isStarNote = false) {
    const geom = getHighwayGeometry();
    const isOpen = lanes.length === 1 && lanes[0] === 7;

    if (isStarNote || isStarPowerActive) {
      triggerStarNoteArc(lanes);
    }

    if (isOpen) {
      for (let l = 0; l < 5; l++) {
        pistonBounce[l] = 1.0;
        const x = laneCenterX(l, geom.yStrike, geom.halfWStrike, geom.centerX, false);
        spawnFlameTongues(x, geom.yStrike, isStarPowerActive ? SP_CYAN : OPEN_COLOR, 2);
      }
      shockwaves.push({
        x: geom.centerX,
        y: geom.yStrike,
        rx: geom.halfWStrike * 0.90,
        ry: 14,
        color: isStarPowerActive ? SP_CYAN : '#e6a8ff',
        life: 1.0
      });
    } else {
      for (const lane of lanes) {
        if (lane < 0 || lane > 4) continue;
        pistonBounce[lane] = 1.0;
        const x = laneCenterX(lane, geom.yStrike, geom.halfWStrike, geom.centerX, currentLefty);
        const col = isStarPowerActive ? SP_CYAN : LANE_COLORS[lane];
        spawnFlameTongues(x, geom.yStrike, col, 4);
        shockwaves.push({
          x,
          y: geom.yStrike,
          rx: geom.halfWStrike * 0.16,
          ry: 9,
          color: isStarNote ? SP_CYAN : col,
          life: 1.0
        });
      }
    }

    if (showTimingPopup && typeof timingOffsetMs === 'number') {
      const ms = Math.round(timingOffsetMs);
      const sign = ms > 0 ? '+' : '';
      timingPopups.push({
        text: `${sign}${ms} ms`,
        x: geom.centerX,
        y: geom.yStrike - 54,
        color: Math.abs(ms) <= 24 ? '#36ff6a' : (ms < 0 ? '#38e8ff' : '#f2c96b'),
        life: 1.0
      });
    }
  }

  function triggerOverstrumEffect(specificLane = -1) {
    shudderTimer = 0.12;
    const geom = getHighwayGeometry();
    const lanes = specificLane >= 0 && specificLane <= 4 ? [specificLane] : [1, 2, 3];
    for (const l of lanes) {
      const x = laneCenterX(l, geom.yStrike, geom.halfWStrike, geom.centerX, currentLefty);
      for (let i = 0; i < 4; i++) {
        sparks.push({
          x: x + (Math.random() - 0.5) * 20,
          y: geom.yStrike,
          vx: (Math.random() - 0.5) * 160,
          vy: -40 - Math.random() * 90,
          size: 3 + Math.random() * 3,
          color: i % 2 === 0 ? '#ff6a33' : '#a89080',
          life: 0.75,
          decay: 4.5
        });
      }
    }
  }

  function spawnFlameTongues(x, y, baseColor, tongueCount) {
    for (let i = 0; i < tongueCount; i++) {
      flames.push({
        x: x + (Math.random() - 0.5) * 16,
        y,
        w: 14 + Math.random() * 12,
        h: 44 + Math.random() * 44,
        lean: (Math.random() - 0.5) * 18,
        color: baseColor,
        life: 1.0,
        decay: 5.2 + Math.random() * 2.2
      });
    }
    for (let i = 0; i < 7; i++) {
      sparks.push({
        x: x + (Math.random() - 0.5) * 18,
        y: y - 4,
        vx: (Math.random() - 0.5) * 135,
        vy: -150 - Math.random() * 210,
        size: 2.5 + Math.random() * 3.5,
        color: i % 2 === 0 ? '#fff6cc' : baseColor,
        life: 1.0,
        decay: 3.4 + Math.random() * 1.8
      });
    }
  }

  function clearEffects() {
    flames.length = 0;
    sparks.length = 0;
    shockwaves.length = 0;
    timingPopups.length = 0;
    lightningBolts.length = 0;
    shudderTimer = 0;
    screenFlashAlpha = 0;
    meterTargetCache = null;
    if (meterJoltAnimation) meterJoltAnimation.cancel();
    meterJoltAnimation = null;
    if (meterJoltFrame !== null) cancelAnimationFrame(meterJoltFrame);
    meterJoltFrame = null;
    const spCard = document.getElementById('hud-sp-card');
    if (spCard) spCard.classList.remove('sp-jolt');
  }

  /* ==================== MAIN RENDER PIPELINE ==================== */

  function renderFrame(state, dt) {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (shudderTimer > 0) shudderTimer = Math.max(0, shudderTimer - dt);
    if (screenFlashAlpha > 0) screenFlashAlpha = Math.max(0, screenFlashAlpha - dt * 2.2);

    const {
      songTime,
      visibleSec,
      notes,
      firstDrawIdx,
      beatLines,
      heldFrets,
      whammy,
      spActive,
      soloActive,
      leftyFlip,
      neckTheme,
      stage3dActive,
      scrollOffset
    } = state;

    currentLefty = Boolean(leftyFlip);
    const geom = getHighwayGeometry();

    // Optional lightning flash glow across the stage backdrop
    if (!stage3dActive && screenFlashAlpha > 0.005 && cachedFlashGradient) {
      ctx.save();
      ctx.fillStyle = cachedFlashGradient;
      ctx.globalAlpha = screenFlashAlpha;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // 1. 3D Fretboard Neck & Tarnished Brass Binding Rails
    drawFretboard(geom, songTime, visibleSec, spActive, soloActive, scrollOffset, dt, neckTheme, stage3dActive);

    // 2. Brushed Steel Fretwires
    drawBeatLines(geom, beatLines, songTime, visibleSec, spActive);

    // 3. Collect visible notes (stop at u = 0.98 so gems never pop in above the fretboard!)
    const visibleNotes = [];
    for (let i = firstDrawIdx; i < notes.length; i++) {
      const n = notes[i];
      const uHead = (n.time - songTime) / visibleSec;
      if (uHead >= 0.98) break;
      const uTail = (n.endTime - songTime) / visibleSec;
      if (uTail < -0.16 && uHead < -0.16) continue;
      visibleNotes.push({ note: n, uHead, uTail });
    }

    // 4. Sustain Ribbons
    for (let i = visibleNotes.length - 1; i >= 0; i--) {
      const item = visibleNotes[i];
      if (item.note.durationSec > 0.02) {
        drawSustainTail(geom, item.note, item.uHead, item.uTail, songTime, whammy, spActive, currentLefty);
      }
    }

    // 5. Chunky Chrome Strikeline Fret Sockets
    drawStrikelineSockets(geom, heldFrets, spActive, currentLefty, dt);

    // 6. Extruded 3D Gems (and 3D 5-Pointed Star Gems!) Back-to-Front
    for (let i = visibleNotes.length - 1; i >= 0; i--) {
      const { note, uHead } = visibleNotes[i];
      if (note.hit || uHead < -0.15) continue;
      drawExtrudedGem(geom, note, uHead, spActive, currentLefty);
    }

    // 7. Hit Flames, High-Voltage Forked Lightning Bolts, Sparks & Popups
    updateAndDrawEffects(dt);
  }

  function drawFretboard(geom, songTime, visibleSec, spActive, soloActive, scrollOffset, dt, neckTheme = 'rosewood', stage3dActive = false) {
    const pTop = projectDepth(1.0, geom);
    const pBot = projectDepth(-0.14, geom);

    ctx.save();
    ctx.shadowBlur = spActive ? 38 : 24;
    ctx.shadowColor = spActive ? 'rgba(56, 232, 255, 0.72)' : 'rgba(0, 0, 0, 0.95)';

    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.closePath();

    const boardKey = spActive ? 'board:power' : neckTheme === 'ebony' ? 'board:ebony'
      : neckTheme === 'translucent' ? 'board:translucent' : stage3dActive ? 'board:stage' : 'board:rosewood';
    let boardGrad = verticalGradients.get(boardKey);
    if (!boardGrad) {
      boardGrad = ctx.createLinearGradient(0, pTop.y, 0, pBot.y);
      verticalGradients.set(boardKey, boardGrad);
    if (spActive) {
      boardGrad.addColorStop(0, 'rgba(6, 22, 32, 0)');
      boardGrad.addColorStop(0.14, 'rgba(8, 28, 42, 0.94)');
      boardGrad.addColorStop(0.55, 'rgba(10, 34, 50, 0.97)');
      boardGrad.addColorStop(1, 'rgba(5, 16, 26, 0.99)');
    } else if (neckTheme === 'ebony') {
      boardGrad.addColorStop(0, 'rgba(10, 10, 12, 0)');
      boardGrad.addColorStop(0.14, 'rgba(12, 12, 15, 0.96)');
      boardGrad.addColorStop(0.5, '#111115');
      boardGrad.addColorStop(1, '#08080a');
    } else if (neckTheme === 'translucent') {
      boardGrad.addColorStop(0, 'rgba(16, 12, 10, 0)');
      boardGrad.addColorStop(0.14, 'rgba(20, 14, 12, 0.58)');
      boardGrad.addColorStop(1, 'rgba(10, 8, 8, 0.68)');
    } else if (stage3dActive) {
      // Slight translucency when PS2 3D band stage is behind the highway so lights & pyro bleed through cleanly!
      boardGrad.addColorStop(0, 'rgba(22, 15, 11, 0)');
      boardGrad.addColorStop(0.14, 'rgba(26, 17, 12, 0.84)');
      boardGrad.addColorStop(0.5, 'rgba(28, 17, 12, 0.88)');
      boardGrad.addColorStop(1, 'rgba(14, 9, 7, 0.92)');
    } else {
      boardGrad.addColorStop(0, 'rgba(26, 17, 12, 0)');
      boardGrad.addColorStop(0.14, 'rgba(30, 19, 13, 0.95)');
      boardGrad.addColorStop(0.5, '#241610');
      boardGrad.addColorStop(1, '#120b08');
    }
    }
    ctx.fillStyle = boardGrad;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.save();
    ctx.clip();

    let sideVignette = shudderTimer > 0 ? null : cachedSideVignette;
    if (!sideVignette) {
      sideVignette = ctx.createLinearGradient(geom.centerX - pBot.halfW, 0, geom.centerX + pBot.halfW, 0);
      sideVignette.addColorStop(0, 'rgba(0,0,0,0.38)');
      sideVignette.addColorStop(0.14, 'rgba(0,0,0,0)');
      sideVignette.addColorStop(0.86, 'rgba(0,0,0,0)');
      sideVignette.addColorStop(1, 'rgba(0,0,0,0.38)');
      if (shudderTimer <= 0) cachedSideVignette = sideVignette;
    }
    ctx.fillStyle = sideVignette;
    ctx.fillRect(geom.centerX - pBot.halfW, pTop.y + (pBot.y - pTop.y) * 0.12, pBot.halfW * 2, (pBot.y - pTop.y) * 0.88);

    // Long grain follows the neck perspective. Group paths by finish so
    // motion and hardware effects can reuse the same gradients each frame.
    if (!spActive && neckTheme === 'rosewood') {
      ctx.lineWidth = 1;
      for (let layer = 0; layer < 2; layer++) {
        ctx.strokeStyle = cachedVerticalGradient('grain:' + layer, pTop.y, pBot.y, [
          [0, 'transparent'], [0.18, layer ? 'rgba(0,0,0,.10)' : 'rgba(245,151,87,.045)'],
          [1, layer ? 'rgba(0,0,0,.26)' : 'rgba(245,151,87,.105)']
        ]);
        ctx.beginPath();
        for (let i = 0; i < 44; i++) {
          const x = (i * 37 % 89) / 45 - .96 + layer * .008;
          const bend = ((i * 13 % 11) - 5) * .003;
          ctx.moveTo(geom.centerX + x * pTop.halfW, pTop.y);
          ctx.quadraticCurveTo(geom.centerX + (x + bend) * (pTop.halfW + pBot.halfW) / 2,
            (pTop.y + pBot.y) / 2, geom.centerX + x * pBot.halfW, pBot.y);
        }
        ctx.stroke();
      }
    }

    // Rosewood fret spaces & mother-of-pearl inlays
    const bandStep = 0.16;
    const rawIdxBase = Math.floor((scrollOffset || songTime) / (visibleSec * bandStep));
    const phase = (((scrollOffset || songTime) / visibleSec) % bandStep + bandStep) % bandStep;
    let stepCounter = 0;
    for (let u = 0.96 - phase; u > -0.14; u -= bandStep) {
      const hFade = horizonFade(u);
      if (hFade <= 0.01) { stepCounter++; continue; }
      const p1 = projectDepth(u, geom);
      const p2 = projectDepth(u - bandStep * 0.5, geom);
      ctx.fillStyle = spActive
        ? `rgba(56, 232, 255, ${0.035 * hFade})`
        : `rgba(210, 150, 85, ${0.036 * hFade})`;
      ctx.fillRect(geom.centerX - p2.halfW, p1.y, p2.halfW * 2, p2.y - p1.y);

      const fretNum = Math.abs(rawIdxBase - stepCounter);
      const midY = (p1.y + p2.y) * 0.5;
      const midScale = (p1.scale + p2.scale) * 0.5;
      ctx.fillStyle = spActive
        ? `rgba(170, 245, 255, ${0.18 * hFade})`
        : `rgba(232, 218, 190, ${0.14 * hFade})`;
      // Pearl diamonds, deliberately quieter than a playable gem.
      if (fretNum % 4 === 0 || fretNum % 2 === 1) {
        const double = fretNum % 4 === 0;
        const w = midScale * 15, h = midScale * 6;
        ctx.beginPath();
        for (let side = double ? -1 : 0; side <= 1; side += 2) {
          const x = geom.centerX + side * (p1.halfW + p2.halfW) * .195;
          ctx.moveTo(x - w, midY);
          ctx.lineTo(x, midY - h);
          ctx.lineTo(x + w, midY);
          ctx.lineTo(x, midY + h);
          ctx.closePath();
        }
        ctx.fill();
      }
      stepCounter++;
    }

    const divGrad = cachedVerticalGradient('divider', pTop.y, pBot.y,
      [[0, 'rgba(255, 235, 200, 0)'], [0.16, 'rgba(255, 235, 200, 0.115)'], [1, 'rgba(255, 235, 200, 0.115)']]);
    for (let div = 1; div <= 4; div++) {
      const norm = -0.975 + div * 0.39;
      ctx.beginPath();
      ctx.moveTo(geom.centerX + norm * pTop.halfW, pTop.y);
      ctx.lineTo(geom.centerX + norm * pBot.halfW, pBot.y);
      ctx.strokeStyle = divGrad;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const strCol = spActive ? '130, 240, 255' : '215, 200, 180';
    const strAlpha = spActive ? 0.24 : 0.18;
    const strGrad = cachedVerticalGradient(spActive ? 'string:power' : 'string:normal', pTop.y, pBot.y,
      [[0, `rgba(${strCol}, 0)`], [0.16, `rgba(${strCol}, ${strAlpha})`], [1, `rgba(${strCol}, ${strAlpha})`]]);
    for (let lane = 0; lane < 5; lane++) {
      const topX = laneCenterX(lane, pTop.y, pTop.halfW, geom.centerX, false);
      const botX = laneCenterX(lane, pBot.y, pBot.halfW, geom.centerX, false);
      ctx.beginPath();
      ctx.moveTo(topX, pTop.y);
      ctx.lineTo(botX, pBot.y);
      ctx.strokeStyle = strGrad;
      const gaugeIdx = currentLefty ? (4 - lane) : lane;
      ctx.lineWidth = 2.1 - gaugeIdx * 0.25;
      ctx.stroke();
    }

    ctx.restore();

    // Neck Side Binding Rails (smoothly fading in from 0 alpha at the top horizon!)
    const railBackGrad = cachedVerticalGradient('rail:back', pTop.y, pBot.y,
      [[0, 'rgba(5, 4, 4, 0)'], [0.16, 'rgba(5, 4, 4, 1)'], [1, 'rgba(5, 4, 4, 1)']]);
    ctx.strokeStyle = railBackGrad;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.moveTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.stroke();

    const railHex = spActive ? '56, 232, 255' : (soloActive ? '242, 201, 107' : '201, 155, 66');
    const railFgGrad = cachedVerticalGradient('rail:' + railHex, pTop.y, pBot.y,
      [[0, `rgba(${railHex}, 0)`], [0.16, `rgba(${railHex}, 1)`], [1, `rgba(${railHex}, 1)`]]);
    ctx.strokeStyle = railFgGrad;
    ctx.lineWidth = spActive ? 4.2 : 3.6;
    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.moveTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.stroke();

    // Live Crackling Rail Electricity along both side rails while Star Power is active!
    if (spActive) {
      railFlickerClock -= dt;
      if (railFlickerClock <= 0 || !cachedRailPointsL.length) {
        railFlickerClock = 0.038;
        cachedRailPointsL = generateJaggedPath(
          geom.centerX - pTop.halfW, pTop.y,
          geom.centerX - pBot.halfW, pBot.y,
          16, 16, 0
        );
        cachedRailPointsR = generateJaggedPath(
          geom.centerX + pTop.halfW, pTop.y,
          geom.centerX + pBot.halfW, pBot.y,
          16, 16, 0
        );
        cachedRailPathL = makeLightningPath(cachedRailPointsL);
        cachedRailPathR = makeLightningPath(cachedRailPointsR);
      }
      drawElectricPolyline(cachedRailPointsL, 0.85, 0.9, SP_CYAN, cachedRailPathL);
      drawElectricPolyline(cachedRailPointsR, 0.85, 0.9, SP_CYAN, cachedRailPathR);
    }

    ctx.restore();
  }

  function drawBeatLines(geom, beatLines, songTime, visibleSec, spActive) {
    if (!beatLines || !beatLines.length) return;
    const minTime = songTime - visibleSec * 0.14;
    const maxTime = songTime + visibleSec * 1.0;

    let lo = 0;
    let hi = beatLines.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (beatLines[mid].time < minTime) lo = mid + 1;
      else hi = mid - 1;
    }

    for (let i = Math.max(0, lo); i < beatLines.length; i++) {
      const bl = beatLines[i];
      if (bl.time > maxTime) break;
      const u = (bl.time - songTime) / visibleSec;
      const hFade = horizonFade(u);
      if (hFade <= 0.01) continue;
      const p = projectDepth(u, geom);

      ctx.beginPath();
      ctx.moveTo(geom.centerX - p.halfW + 3, p.y + 1.2 * p.scale);
      ctx.lineTo(geom.centerX + p.halfW - 3, p.y + 1.2 * p.scale);
      ctx.strokeStyle = `rgba(0, 0, 0, ${0.65 * hFade})`;
      ctx.lineWidth = Math.max(1, (bl.isMeasure ? 3.4 : 1.8) * p.scale);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(geom.centerX - p.halfW + 3, p.y);
      ctx.lineTo(geom.centerX + p.halfW - 3, p.y);
      if (bl.isMeasure) {
        ctx.strokeStyle = spActive
          ? `rgba(150, 245, 255, ${0.55 * hFade})`
          : `rgba(222, 204, 172, ${0.44 * hFade})`;
        ctx.lineWidth = Math.max(1.3, 3.0 * p.scale);
      } else {
        ctx.strokeStyle = `rgba(195, 180, 155, ${0.17 * hFade})`;
        ctx.lineWidth = Math.max(0.9, 1.5 * p.scale);
      }
      ctx.stroke();
    }
  }

  function drawSustainTail(geom, note, uHead, uTail, songTime, whammy, spActive, leftyFlip) {
    const uStart = note.hit ? Math.max(0, uHead) : Math.max(-0.14, uHead);
    const uEnd = Math.min(0.96, uTail);
    if (uEnd <= uStart + 0.004) return;

    const isHeldActive = Boolean(note.sustainActive && !note.sustainDropped);
    const isDropped = Boolean(note.sustainDropped || note.missed);
    const vibrate = isHeldActive && whammy > 0.05 ? whammy : 0;
    const steps = vibrate > 0 ? 14 : 6;

    if (note.isOpen) {
      const col = isDropped
        ? 'rgba(90, 85, 85, 0.30)'
        : (spActive || note.isStarPower ? 'rgba(56, 232, 255, 0.55)' : 'rgba(168, 40, 230, 0.50)');
      const p1 = projectDepth(uStart, geom);
      const p2 = projectDepth(uEnd, geom);
      ctx.beginPath();
      ctx.moveTo(geom.centerX - p1.halfW * 0.76, p1.y);
      ctx.lineTo(geom.centerX + p1.halfW * 0.76, p1.y);
      ctx.lineTo(geom.centerX + p2.halfW * 0.76, p2.y);
      ctx.lineTo(geom.centerX - p2.halfW * 0.76, p2.y);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      return;
    }

    for (const lane of note.lanes) {
      const baseCol = (spActive || (note.isStarPower && isHeldActive)) ? SP_CYAN : LANE_COLORS[lane];
      const leftPts = [];
      const rightPts = [];

      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const u = uStart + (uEnd - uStart) * frac;
        const p = projectDepth(u, geom);
        let cx = laneCenterX(lane, p.y, p.halfW, geom.centerX, leftyFlip);

        if (vibrate > 0) {
          cx += Math.sin(frac * 13 - songTime * 32) * vibrate * 16 * p.scale;
        }

        const ribbonHalfW = (isHeldActive ? 0.084 : 0.062) * p.halfW;
        leftPts.push({ x: cx - ribbonHalfW, y: p.y });
        rightPts.push({ x: cx + ribbonHalfW, y: p.y });
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(leftPts[0].x, leftPts[0].y);
      for (let i = 1; i < leftPts.length; i++) ctx.lineTo(leftPts[i].x, leftPts[i].y);
      for (let i = rightPts.length - 1; i >= 0; i--) ctx.lineTo(rightPts[i].x, rightPts[i].y);
      ctx.closePath();

      if (isDropped) {
        ctx.fillStyle = 'rgba(75, 70, 68, 0.38)';
      } else {
        ctx.fillStyle = baseCol;
        ctx.globalAlpha = isHeldActive ? 0.92 : 0.70;
        if (isHeldActive) {
          ctx.shadowBlur = 14;
          ctx.shadowColor = baseCol;
        }
      }
      ctx.fill();

      if (!isDropped) {
        ctx.beginPath();
        for (let i = 0; i < leftPts.length; i++) {
          const mx = (leftPts[i].x + rightPts[i].x) * 0.5;
          if (i === 0) ctx.moveTo(mx, leftPts[i].y);
          else ctx.lineTo(mx, leftPts[i].y);
        }
        ctx.strokeStyle = '#fff9e6';
        ctx.globalAlpha = isHeldActive ? 0.92 : 0.42;
        ctx.lineWidth = isHeldActive ? 3.2 : 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawStrikelineSockets(geom, heldFrets, spActive, leftyFlip, dt) {
    ctx.save();

    ctx.beginPath();
    ctx.moveTo(geom.centerX - geom.halfWStrike * 0.97, geom.yStrike + 2);
    ctx.lineTo(geom.centerX + geom.halfWStrike * 0.97, geom.yStrike + 2);
    ctx.strokeStyle = '#080707';
    ctx.lineWidth = 9;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(geom.centerX - geom.halfWStrike * 0.97, geom.yStrike);
    ctx.lineTo(geom.centerX + geom.halfWStrike * 0.97, geom.yStrike);
    ctx.strokeStyle = spActive ? SP_CYAN : '#8c7a62';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    const rx = geom.halfWStrike * 0.148;
    const ry = rx * 0.52;

    for (let lane = 0; lane < 5; lane++) {
      if (pistonBounce[lane] > 0) {
        pistonBounce[lane] = Math.max(0, pistonBounce[lane] - dt * 8.0);
      }

      const cx = laneCenterX(lane, geom.yStrike, geom.halfWStrike, geom.centerX, leftyFlip);
      const isHeld = Boolean(heldFrets[lane]);
      const col = spActive ? SP_CYAN : LANE_COLORS[lane];
      const darkCol = spActive ? SP_CYAN_DARK : LANE_DARK[lane];
      const bScale = 1 + pistonBounce[lane] * 0.14;

      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike + 5, rx * 1.08 * bScale, ry * 1.12 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fill();

      const bezelGrad = cachedVerticalGradient('socket:bezel', geom.yStrike - ry, geom.yStrike + ry,
        [[0, '#cfc8bc'], [0.5, '#59524a'], [1, '#1c1816']]);

      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike + 1.5, rx * 1.04 * bScale, ry * 1.06 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = bezelGrad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#090807';
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike, rx * 0.88 * bScale, ry * 0.88 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = isHeld ? col : darkCol;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = col;
      ctx.stroke();

      if (isHeld || pistonBounce[lane] > 0.15) {
        const capY = geom.yStrike - (isHeld ? 4.5 : 2.5);
        ctx.save();
        ctx.shadowBlur = 18;
        ctx.shadowColor = col;
        ctx.beginPath();
        ctx.ellipse(cx, capY, rx * 0.64, ry * 0.62, 0, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(cx, capY - 1.5, rx * 0.36, ry * 0.32, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#fffdf5';
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.ellipse(cx, geom.yStrike + 1, rx * 0.64, ry * 0.60, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#0e0c0b';
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(cx, geom.yStrike + 1, rx * 0.34, ry * 0.30, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 245, 230, 0.08)';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /* ==================== 3D EXTRUDED GEMS & TRUE 3D STAR GEMS ==================== */

  function traceStarPath(c, cx, cy, rx, ry, innerRatio = 0.46) {
    c.beginPath();
    const spikes = 5;
    for (let i = 0; i < spikes * 2; i++) {
      const rFactor = i % 2 === 0 ? 1.0 : innerRatio;
      const angle = (i * Math.PI) / spikes - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx * rFactor;
      const y = cy + Math.sin(angle) * ry * rFactor;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
  }

  /**
   * Authentic 3D Extruded 5-Pointed Guitar Hero Star Gem!
   */
  function drawExtrudedStarGem(cx, y, rx, ry, lift, scale, note, baseCol, lightCol, darkCol) {
    const sRx = rx * 1.24;
    const sRy = ry * 1.28;

    // 1. Star drop shadow on rosewood neck
    traceStarPath(ctx, cx, y + 4.5 * scale, sRx * 1.05, sRy * 1.06, 0.46);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fill();

    // 2. Chrome/Silver Metallic Base Star Rim with subtle electric aura.
    // A broad low-alpha outline replaces separate Canvas shadow raster passes
    // for every visible star, including multi-lane chords.
    ctx.save();
    traceStarPath(ctx, cx, y + 1.5 * scale, sRx, sRy, 0.46);
    const starAlpha = ctx.globalAlpha;
    ctx.strokeStyle = SP_CYAN;
    ctx.lineWidth = Math.max(2.4, 10 * scale);
    ctx.globalAlpha = starAlpha * 0.16;
    ctx.stroke();
    ctx.lineWidth = Math.max(1.8, 5.2 * scale);
    ctx.globalAlpha = starAlpha * 0.22;
    ctx.stroke();
    ctx.globalAlpha = starAlpha;
    ctx.fillStyle = '#252830';
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, 2.6 * scale);
    ctx.strokeStyle = '#e0f7ff';
    ctx.stroke();
    ctx.restore();

    // 3. Elevated 3D Colored Star Body
    const bodyGrad = ctx.createLinearGradient(cx - sRx, y - lift, cx + sRx, y + sRy);
    bodyGrad.addColorStop(0, lightCol);
    bodyGrad.addColorStop(0.5, baseCol);
    bodyGrad.addColorStop(1, darkCol);

    ctx.save();
    if (note.isTap) ctx.globalAlpha *= 0.80;
    traceStarPath(ctx, cx, y - lift * 0.45, sRx * 0.90, sRy * 0.90, 0.47);
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = Math.max(1.2, 2.2 * scale);
    ctx.strokeStyle = note.isTap ? SP_CYAN : '#ffffff';
    ctx.stroke();

    // 4. Top Crown of the 3D Star (HOPO glowing white star dome vs Strum black-ring star cap vs Tap translucent halo)
    const crownY = y - lift * 0.95;
    if (note.isTap) {
      traceStarPath(ctx, cx, crownY, sRx * 0.56, sRy * 0.56, 0.48);
      ctx.fillStyle = darkCol;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.6 * scale);
      ctx.strokeStyle = '#e6fcff';
      ctx.stroke();
    } else if (note.isHopo) {
      ctx.save();
      traceStarPath(ctx, cx, crownY - 1 * scale, sRx * 0.66, sRy * 0.66, 0.50);
      const crownAlpha = ctx.globalAlpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, 6 * scale);
      ctx.globalAlpha = crownAlpha * 0.22;
      ctx.stroke();
      ctx.globalAlpha = crownAlpha;
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    } else {
      // Strum Star: Recessed dark star ring + raised bright ivory inner star!
      traceStarPath(ctx, cx, crownY, sRx * 0.56, sRy * 0.56, 0.48);
      ctx.fillStyle = '#0d0c10';
      ctx.fill();

      traceStarPath(ctx, cx, crownY - 1.4 * scale, sRx * 0.36, sRy * 0.36, 0.50);
      ctx.fillStyle = '#fffdf5';
      ctx.fill();
    }
  }

  function drawExtrudedGem(geom, note, u, spActive, leftyFlip) {
    const hFade = horizonFade(u);
    if (hFade <= 0.01) return;
    const p = projectDepth(u, geom);
    ctx.save();
    ctx.globalAlpha = (note.missed ? 0.36 : 1.0) * hFade;

    // 1. Open Note Bar (with live electric filament across Star Power Open Notes!)
    if (note.isOpen) {
      const barHalfW = p.halfW * 0.87;
      const barH = Math.max(6, 16 * p.scale);
      const col = spActive || note.isStarPower ? SP_CYAN : OPEN_COLOR;

      roundRect(ctx, geom.centerX - barHalfW, p.y - barH * 0.3 + 4 * p.scale, barHalfW * 2, barH, barH * 0.45);
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fill();

      roundRect(ctx, geom.centerX - barHalfW, p.y - barH * 0.65, barHalfW * 2, barH, barH * 0.45);
      ctx.fillStyle = note.isTap ? '#11131a' : col;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.8 * p.scale);
      ctx.strokeStyle = (note.isHopo || note.isStarPower) ? '#fffef5' : '#e6c8ff';
      ctx.stroke();

      roundRect(ctx, geom.centerX - barHalfW * 0.84, p.y - barH * 0.38, barHalfW * 1.68, barH * 0.38, barH * 0.2);
      ctx.fillStyle = note.isTap ? col : '#ffffff';
      ctx.fill();

      if (note.isStarPower && !note.missed) {
        const arcPts = generateJaggedPath(
          geom.centerX - barHalfW * 0.82, p.y - barH * 0.2,
          geom.centerX + barHalfW * 0.82, p.y - barH * 0.2,
          7 * p.scale, 9, 0
        );
        drawElectricPolyline(arcPts, 0.9, 0.65 * p.scale, SP_CYAN);
      }

      ctx.restore();
      return;
    }

    // 2. Chord metallic tie bar
    if (note.lanes.length > 1) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const l of note.lanes) {
        const lx = laneCenterX(l, p.y, p.halfW, geom.centerX, leftyFlip);
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
      }
      ctx.beginPath();
      ctx.moveTo(minX, p.y + 1.5 * p.scale);
      ctx.lineTo(maxX, p.y + 1.5 * p.scale);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = Math.max(3, 8 * p.scale);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(minX, p.y - 1 * p.scale);
      ctx.lineTo(maxX, p.y - 1 * p.scale);
      ctx.strokeStyle = (spActive || note.isStarPower) ? SP_CYAN : '#d9cfbe';
      ctx.lineWidth = Math.max(2, 5.2 * p.scale);
      ctx.stroke();
    }

    // 3. Individual 3D Gems (Conical Pucks OR 3D 5-Pointed Star Gems!)
    const rx = p.halfW * 0.144;
    const ry = rx * 0.53;
    const lift = 8.5 * p.scale;

    for (const lane of note.lanes) {
      const cx = laneCenterX(lane, p.y, p.halfW, geom.centerX, leftyFlip);
      const baseCol = spActive ? SP_CYAN : LANE_COLORS[lane];
      const lightCol = spActive ? SP_CYAN_LIGHT : LANE_LIGHT[lane];
      const darkCol = spActive ? SP_CYAN_DARK : LANE_DARK[lane];

      if (note.isStarPower) {
        drawExtrudedStarGem(cx, p.y, rx, ry, lift, p.scale, note, baseCol, lightCol, darkCol);
        continue;
      }

      // Standard Round 3D Extruded Conical Gem
      ctx.beginPath();
      ctx.ellipse(cx, p.y + 4.2 * p.scale, rx * 1.06, ry * 1.08, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(cx, p.y + 1.2 * p.scale, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#262220';
      ctx.fill();
      ctx.lineWidth = Math.max(1.1, 2.2 * p.scale);
      ctx.strokeStyle = '#b8b0a2';
      ctx.stroke();

      if (note.isTap) {
        // Translucent Colored Glass Gem + Glowing Silver-Cyan Halo Cap (unmistakably lane-colored, not pitch-black!)
        ctx.save();
        ctx.globalAlpha *= 0.78;
        drawConeBody(ctx, cx, p.y, rx * 0.94, ry * 0.94, rx * 0.58, ry * 0.56, lift * 0.92, lightCol, darkCol);
        ctx.restore();

        ctx.beginPath();
        ctx.ellipse(cx, p.y, rx * 0.94, ry * 0.94, 0, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.6, 3.0 * p.scale);
        ctx.strokeStyle = lightCol;
        ctx.stroke();

        const tapTopY = p.y - lift * 0.92;
        ctx.save();
        ctx.shadowBlur = 9 * p.scale;
        ctx.shadowColor = '#d8fbff';
        ctx.beginPath();
        ctx.ellipse(cx, tapTopY, rx * 0.58, ry * 0.56, 0, 0, Math.PI * 2);
        ctx.fillStyle = baseCol;
        ctx.globalAlpha *= 0.55;
        ctx.fill();
        ctx.globalAlpha = (note.missed ? 0.36 : 1.0) * hFade;
        ctx.lineWidth = Math.max(1.8, 3.1 * p.scale);
        ctx.strokeStyle = '#eefcff';
        ctx.stroke();
        ctx.restore();
      } else if (note.isHopo) {
        drawConeBody(ctx, cx, p.y, rx * 0.94, ry * 0.94, rx * 0.66, ry * 0.64, lift * 1.05, lightCol, darkCol);
        const capY = p.y - lift * 1.05;
        ctx.save();
        ctx.shadowBlur = 11 * p.scale;
        ctx.shadowColor = '#fffdf0';
        ctx.beginPath();
        ctx.ellipse(cx, capY, rx * 0.68, ry * 0.66, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
      } else {
        drawConeBody(ctx, cx, p.y, rx * 0.94, ry * 0.94, rx * 0.56, ry * 0.54, lift, lightCol, darkCol);
        const topY = p.y - lift;
        ctx.beginPath();
        ctx.ellipse(cx, topY, rx * 0.56, ry * 0.54, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#0e0c0c';
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(cx, topY - 1.4 * p.scale, rx * 0.36, ry * 0.34, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#f5efe2';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function drawConeBody(c, cx, baseY, rx1, ry1, rx2, ry2, lift, lightCol, darkCol) {
    const topY = baseY - lift;
    const grad = c.createLinearGradient(cx - rx1, topY, cx + rx1, baseY);
    grad.addColorStop(0, lightCol);
    grad.addColorStop(0.45, lightCol);
    grad.addColorStop(1, darkCol);

    c.beginPath();
    c.ellipse(cx, baseY, rx1, ry1, 0, 0, Math.PI, false);
    c.ellipse(cx, topY, rx2, ry2, 0, Math.PI, Math.PI * 2, false);
    c.closePath();
    c.fillStyle = grad;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    c.stroke();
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

  /**
   * Layered additive plasma halo with the same cyan body / white-hot core.
   * Do not use Canvas shadowBlur on every fork: that can rasterize a large
   * temporary surface once for every fork, especially at DPR 2 and chords.
   */
  function strokeLightningPath(path) {
    if (path) ctx.stroke(path);
    else ctx.stroke();
  }

  function drawElectricPolyline(pts, alpha, widthScale, glowCol, cachedPath = null) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.shadowBlur = 0;

    const path = cachedPath || makeLightningPath(pts);
    if (!path) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    }
    // Soft plasma falloff from a cheap translucent outline stack.
    ctx.strokeStyle = glowCol;
    ctx.globalAlpha = alpha * 0.045;
    ctx.lineWidth = 11 * widthScale + 22;
    strokeLightningPath(path);
    ctx.globalAlpha = alpha * 0.09;
    ctx.lineWidth = 11 * widthScale + 10;
    strokeLightningPath(path);
    ctx.globalAlpha = alpha * 0.28;
    ctx.lineWidth = 11 * widthScale;
    strokeLightningPath(path);

    // Retain original narrow bright body and white filament.
    ctx.strokeStyle = '#8ef5ff';
    ctx.globalAlpha = alpha * 0.78;
    ctx.lineWidth = 4.4 * widthScale;
    strokeLightningPath(path);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = Math.min(1, alpha * 1.05);
    ctx.lineWidth = 1.7 * widthScale;
    strokeLightningPath(path);
    ctx.restore();
  }

  function updateAndDrawEffects(dt) {
    // 1. Socket shockwaves
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i];
      sw.life -= dt * 5.0;
      if (sw.life <= 0) {
        shockwaves.splice(i, 1);
        continue;
      }
      const expand = 1 + (1 - sw.life) * 0.55;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(sw.x, sw.y, sw.rx * expand, sw.ry * expand, 0, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = sw.life * 0.8;
      ctx.lineWidth = 2.8 * sw.life;
      ctx.stroke();
      ctx.restore();
    }

    // 2. Stylized Guitar Hero Flame Tongues & Sparks
    if (flames.length > 0 || sparks.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      for (let i = flames.length - 1; i >= 0; i--) {
        const fl = flames[i];
        fl.life -= dt * fl.decay;
        if (fl.life <= 0) {
          flames.splice(i, 1);
          continue;
        }
        const curH = fl.h * (0.45 + 0.55 * fl.life);
        const curW = fl.w * fl.life;
        const tipX = fl.x + fl.lean * (1 - fl.life);
        const tipY = fl.y - curH;

        ctx.beginPath();
        ctx.moveTo(fl.x - curW, fl.y);
        ctx.quadraticCurveTo(fl.x - curW * 0.8, fl.y - curH * 0.55, tipX, tipY);
        ctx.quadraticCurveTo(fl.x + curW * 0.8, fl.y - curH * 0.55, fl.x + curW, fl.y);
        ctx.closePath();
        ctx.fillStyle = fl.color;
        ctx.globalAlpha = fl.life * 0.78;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(fl.x - curW * 0.48, fl.y);
        ctx.quadraticCurveTo(fl.x - curW * 0.35, fl.y - curH * 0.4, tipX, fl.y - curH * 0.72);
        ctx.quadraticCurveTo(fl.x + curW * 0.35, fl.y - curH * 0.4, fl.x + curW * 0.48, fl.y);
        ctx.closePath();
        ctx.fillStyle = '#fff5c0';
        ctx.globalAlpha = fl.life * 0.9;
        ctx.fill();
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.life -= dt * sp.decay;
        if (sp.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * sp.life, 0, Math.PI * 2);
        ctx.fillStyle = sp.color;
        ctx.globalAlpha = Math.min(1, sp.life);
        ctx.fill();
      }

      ctx.restore();
    }

    // 3. Forked High-Voltage Lightning Bolts!
    for (let i = lightningBolts.length - 1; i >= 0; i--) {
      const bolt = lightningBolts[i];
      bolt.life -= dt * bolt.decay;
      if (bolt.life <= 0) {
        lightningBolts.splice(i, 1);
        continue;
      }
      bolt.flickerTimer -= dt;
      if (bolt.flickerTimer <= 0 && bolt.rebuild) {
        bolt.flickerTimer = 0.034;
        const fresh = bolt.rebuild();
        bolt.main = fresh.main;
        bolt.subForks = fresh.subForks;
        bolt.mainPath = fresh.mainPath;
        bolt.forkPaths = fresh.forkPaths;
      }

      drawElectricPolyline(bolt.main, bolt.life, bolt.widthScale, bolt.color, bolt.mainPath);
      for (let f = 0; f < bolt.subForks.length; f++) {
        drawElectricPolyline(bolt.subForks[f], bolt.life * 0.75, bolt.widthScale * 0.52,
          bolt.color, bolt.forkPaths[f]);
      }
    }

    // 4. Timing ms Popups
    for (let i = timingPopups.length - 1; i >= 0; i--) {
      const tp = timingPopups[i];
      tp.life -= dt * 2.1;
      if (tp.life <= 0) {
        timingPopups.splice(i, 1);
        continue;
      }
      tp.y -= 26 * dt;
      ctx.save();
      ctx.font = '700 13px "Oswald", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = tp.color;
      ctx.globalAlpha = tp.life;
      ctx.fillText(tp.text, tp.x, tp.y);
      ctx.restore();
    }
  }

  window.HighwayRenderer = {
    setHudStyle,
    init,
    resize,
    renderFrame,
    triggerHitEffect,
    triggerOverstrumEffect,
    triggerStarNoteArc,
    triggerStarPhraseLightning,
    triggerWhammyLightning,
    triggerStarPowerDeployLightning,
    clearEffects
  };
})();
