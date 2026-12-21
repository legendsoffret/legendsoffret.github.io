/* ==========================================================================
   LEGENDS OF FRET — Physical 3D Guitar Hero III Highway & Extruded Gem Renderer
   Features:
   - Extruded 3D conical pucks with chrome base rims, directional highlights,
     recessed black strum rings, luminous ivory HOPO domes & dark-core Taps
   - Chunky brushed-gunmetal/chrome strikeline fret sockets with physical pistons
   - Rosewood neck with pearl inlays, steel fretwires & horizon stage-fog veil
   - Stylized upward flame tongues on hit + physical highway shudder on overstrum!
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
  const SP_CYAN_DARK = '#084e66';

  const PERSP_K = 2.65;
  const S_HORIZON = 1 / (1 + PERSP_K);

  let canvas = null;
  let ctx = null;
  let dpr = 1;
  let width = 1280;
  let height = 720;

  const flames = [];
  const sparks = [];
  const shockwaves = [];
  const timingPopups = [];
  const pistonBounce = [0, 0, 0, 0, 0];
  let shudderTimer = 0;
  let currentLefty = false;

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
    const yTop = Math.max(96, height * 0.20);
    const yStrike = height * 0.845;
    const halfWStrike = Math.min(282, Math.max(185, width * 0.232));
    return { centerX, yTop, yStrike, halfWStrike };
  }

  /**
   * Spawn Guitar Hero stylized upward flame tongues + hot embers
   */
  function triggerHitEffect(lanes, isStarPowerActive, timingOffsetMs, showTimingPopup) {
    const geom = getHighwayGeometry();
    const isOpen = lanes.length === 1 && lanes[0] === 7;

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
          color: col,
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

  /**
   * Physical overstrum feedback: brief fretboard shudder + dull string-clank sparks
   */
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
    shudderTimer = 0;
  }

  function renderFrame(state, dt) {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (shudderTimer > 0) {
      shudderTimer = Math.max(0, shudderTimer - dt);
    }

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
      scrollOffset
    } = state;

    currentLefty = Boolean(leftyFlip);
    const geom = getHighwayGeometry();

    // 1. 3D Rosewood Neck & Tarnished Brass Binding Rails
    drawFretboard(geom, songTime, visibleSec, spActive, soloActive, scrollOffset);

    // 2. Brushed Steel Fretwires (Measure & Beat lines)
    drawBeatLines(geom, beatLines, songTime, visibleSec, spActive);

    // 3. Collect visible notes
    const visibleNotes = [];
    for (let i = firstDrawIdx; i < notes.length; i++) {
      const n = notes[i];
      const uHead = (n.time - songTime) / visibleSec;
      if (uHead > 1.03) break;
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

    // 6. Extruded 3D Gems Back-to-Front
    for (let i = visibleNotes.length - 1; i >= 0; i--) {
      const { note, uHead } = visibleNotes[i];
      if (note.hit || uHead < -0.15) continue;
      drawExtrudedGem(geom, note, uHead, spActive, currentLefty);
    }

    // 7. Horizon Fog Veil so notes emerge organically from stage darkness
    drawHorizonVeil(geom);

    // 8. Hit Flames, Sparks & Popups
    updateAndDrawEffects(dt);
  }

  function drawFretboard(geom, songTime, visibleSec, spActive, soloActive, scrollOffset) {
    const pTop = projectDepth(1.0, geom);
    const pBot = projectDepth(-0.14, geom);

    ctx.save();

    // Heavy wooden neck drop shadow on stage
    ctx.shadowBlur = spActive ? 32 : 24;
    ctx.shadowColor = spActive ? 'rgba(56, 232, 255, 0.55)' : 'rgba(0, 0, 0, 0.95)';

    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.closePath();

    const boardGrad = ctx.createLinearGradient(0, pTop.y, 0, pBot.y);
    if (spActive) {
      boardGrad.addColorStop(0, 'rgba(6, 20, 28, 0.92)');
      boardGrad.addColorStop(0.5, 'rgba(10, 30, 44, 0.96)');
      boardGrad.addColorStop(1, 'rgba(6, 16, 24, 0.99)');
    } else {
      boardGrad.addColorStop(0, '#1a110c');
      boardGrad.addColorStop(0.45, '#241610');
      boardGrad.addColorStop(1, '#120b08');
    }
    ctx.fillStyle = boardGrad;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.save();
    ctx.clip();

    // Subtle longitudinal wood-grain streaks & wound guitar strings
    const sideVignette = ctx.createLinearGradient(geom.centerX - pBot.halfW, 0, geom.centerX + pBot.halfW, 0);
    sideVignette.addColorStop(0, 'rgba(0,0,0,0.45)');
    sideVignette.addColorStop(0.14, 'rgba(0,0,0,0)');
    sideVignette.addColorStop(0.86, 'rgba(0,0,0,0)');
    sideVignette.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = sideVignette;
    ctx.fillRect(geom.centerX - pBot.halfW, pTop.y, pBot.halfW * 2, pBot.y - pTop.y);

    // Scrolling rosewood fret spaces & aged mother-of-pearl oval inlays
    const bandStep = 0.16;
    const rawIdxBase = Math.floor((scrollOffset || songTime) / (visibleSec * bandStep));
    const phase = (((scrollOffset || songTime) / visibleSec) % bandStep + bandStep) % bandStep;
    let stepCounter = 0;
    for (let u = 1.0 - phase; u > -0.14; u -= bandStep) {
      const p1 = projectDepth(u, geom);
      const p2 = projectDepth(u - bandStep * 0.5, geom);
      ctx.fillStyle = spActive ? 'rgba(56, 232, 255, 0.03)' : 'rgba(210, 150, 85, 0.022)';
      ctx.fillRect(geom.centerX - p2.halfW, p1.y, p2.halfW * 2, p2.y - p1.y);

      const fretNum = Math.abs(rawIdxBase - stepCounter);
      const midY = (p1.y + p2.y) * 0.5;
      const midScale = (p1.scale + p2.scale) * 0.5;
      ctx.fillStyle = 'rgba(232, 218, 190, 0.14)';
      if (fretNum % 4 === 0) {
        ctx.beginPath();
        ctx.ellipse(geom.centerX - p1.halfW * 0.39, midY, 10 * midScale, 4.2 * midScale, 0, 0, Math.PI * 2);
        ctx.ellipse(geom.centerX + p1.halfW * 0.39, midY, 10 * midScale, 4.2 * midScale, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (fretNum % 2 === 1) {
        ctx.beginPath();
        ctx.ellipse(geom.centerX, midY, 11 * midScale, 4.6 * midScale, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      stepCounter++;
    }

    // 4 subtle lane dividers + 5 steel guitar strings down lane centers
    for (let div = 1; div <= 4; div++) {
      const norm = -0.975 + div * 0.39;
      ctx.beginPath();
      ctx.moveTo(geom.centerX + norm * pTop.halfW, pTop.y);
      ctx.lineTo(geom.centerX + norm * pBot.halfW, pBot.y);
      ctx.strokeStyle = 'rgba(255, 235, 200, 0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (let lane = 0; lane < 5; lane++) {
      const topX = laneCenterX(lane, pTop.y, pTop.halfW, geom.centerX, false);
      const botX = laneCenterX(lane, pBot.y, pBot.halfW, geom.centerX, false);
      ctx.beginPath();
      ctx.moveTo(topX, pTop.y);
      ctx.lineTo(botX, pBot.y);
      ctx.strokeStyle = spActive ? 'rgba(130, 240, 255, 0.16)' : 'rgba(215, 200, 180, 0.13)';
      // Low E/A strings slightly thicker than high B/e strings!
      const gaugeIdx = currentLefty ? (4 - lane) : lane;
      ctx.lineWidth = 2.1 - gaugeIdx * 0.25;
      ctx.stroke();
    }

    ctx.restore();

    // Outer Wood/Brass Neck Binding Rails (3D double-bevel edge)
    ctx.strokeStyle = '#050404';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.moveTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.stroke();

    const railColor = spActive ? SP_CYAN : (soloActive ? '#f2c96b' : '#c99b42');
    ctx.strokeStyle = railColor;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX - pBot.halfW, pBot.y);
    ctx.moveTo(geom.centerX + pTop.halfW, pTop.y);
    ctx.lineTo(geom.centerX + pBot.halfW, pBot.y);
    ctx.stroke();

    ctx.restore();
  }

  function drawHorizonVeil(geom) {
    const pTop = projectDepth(1.0, geom);
    const pMid = projectDepth(0.76, geom);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(geom.centerX - pTop.halfW - 4, pTop.y - 2);
    ctx.lineTo(geom.centerX + pTop.halfW + 4, pTop.y - 2);
    ctx.lineTo(geom.centerX + pMid.halfW + 4, pMid.y);
    ctx.lineTo(geom.centerX - pMid.halfW - 4, pMid.y);
    ctx.closePath();
    ctx.clip();
    const grad = ctx.createLinearGradient(0, pTop.y, 0, pMid.y);
    grad.addColorStop(0, 'rgba(18, 12, 10, 0.85)');
    grad.addColorStop(1, 'rgba(18, 12, 10, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(geom.centerX - pMid.halfW - 6, pTop.y - 2, (pMid.halfW + 6) * 2, pMid.y - pTop.y + 4);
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
      const p = projectDepth(u, geom);

      // Steel fretwire shadow + metallic highlight
      ctx.beginPath();
      ctx.moveTo(geom.centerX - p.halfW + 3, p.y + 1.2 * p.scale);
      ctx.lineTo(geom.centerX + p.halfW - 3, p.y + 1.2 * p.scale);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = Math.max(1, (bl.isMeasure ? 3.4 : 1.8) * p.scale);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(geom.centerX - p.halfW + 3, p.y);
      ctx.lineTo(geom.centerX + p.halfW - 3, p.y);
      if (bl.isMeasure) {
        ctx.strokeStyle = spActive ? 'rgba(150, 245, 255, 0.55)' : 'rgba(222, 204, 172, 0.44)';
        ctx.lineWidth = Math.max(1.3, 3.0 * p.scale);
      } else {
        ctx.strokeStyle = 'rgba(195, 180, 155, 0.17)';
        ctx.lineWidth = Math.max(0.9, 1.5 * p.scale);
      }
      ctx.stroke();
    }
  }

  function drawSustainTail(geom, note, uHead, uTail, songTime, whammy, spActive, leftyFlip) {
    const uStart = note.hit ? Math.max(0, uHead) : Math.max(-0.14, uHead);
    const uEnd = Math.min(1.0, uTail);
    if (uEnd <= uStart + 0.004) return;

    const isHeldActive = Boolean(note.sustainActive && !note.sustainDropped);
    const isDropped = Boolean(note.sustainDropped || note.missed);
    const vibrate = isHeldActive && whammy > 0.05 ? whammy : 0;
    const steps = vibrate > 0 ? 14 : 6;

    if (note.isOpen) {
      const col = isDropped
        ? 'rgba(90, 85, 85, 0.30)'
        : (spActive || note.isStarPower ? 'rgba(56, 232, 255, 0.52)' : 'rgba(168, 40, 230, 0.50)');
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
      const baseCol = spActive ? SP_CYAN : LANE_COLORS[lane];
      const leftPts = [];
      const rightPts = [];

      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const u = uStart + (uEnd - uStart) * frac;
        const p = projectDepth(u, geom);
        let cx = laneCenterX(lane, p.y, p.halfW, geom.centerX, leftyFlip);

        if (vibrate > 0) {
          cx += Math.sin(frac * 13 - songTime * 32) * vibrate * 15 * p.scale;
        }

        const ribbonHalfW = (isHeldActive ? 0.082 : 0.062) * p.halfW;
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
        ctx.globalAlpha = isHeldActive ? 0.9 : 0.42;
        ctx.lineWidth = isHeldActive ? 3.0 : 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * Chunky 3D Brushed-Chrome Strikeline Fret Receivers (GH3 Physical Socket Style)
   */
  function drawStrikelineSockets(geom, heldFrets, spActive, leftyFlip, dt) {
    ctx.save();

    // Recessed metal crossbar connecting the 5 sockets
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

      // 1. Cast shadow under socket
      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike + 5, rx * 1.08 * bScale, ry * 1.12 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fill();

      // 2. Brushed Gunmetal/Chrome Outer Bezel Housing
      const bezelGrad = ctx.createLinearGradient(cx, geom.yStrike - ry, cx, geom.yStrike + ry);
      bezelGrad.addColorStop(0, '#cfc8bc');
      bezelGrad.addColorStop(0.5, '#59524a');
      bezelGrad.addColorStop(1, '#1c1816');

      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike + 1.5, rx * 1.04 * bScale, ry * 1.06 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = bezelGrad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#090807';
      ctx.stroke();

      // 3. Colored Fret Ring inside Bezel
      ctx.beginPath();
      ctx.ellipse(cx, geom.yStrike, rx * 0.88 * bScale, ry * 0.88 * bScale, 0, 0, Math.PI * 2);
      ctx.fillStyle = isHeld ? col : darkCol;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = col;
      ctx.stroke();

      // 4. Inner Socket Well / Raised Lit Piston Cap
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

        // Subtle metallic center reflection inside idle socket
        ctx.beginPath();
        ctx.ellipse(cx, geom.yStrike + 1, rx * 0.34, ry * 0.30, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 245, 230, 0.08)';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /**
   * True 3D Extruded Conical Guitar Hero Note Gems
   */
  function drawExtrudedGem(geom, note, u, spActive, leftyFlip) {
    const p = projectDepth(u, geom);
    ctx.save();
    if (note.missed) ctx.globalAlpha = 0.36;

    // 1. Open Note (3D bevelled metallic purple/brass bar spanning neck)
    if (note.isOpen) {
      const barHalfW = p.halfW * 0.87;
      const barH = Math.max(6, 16 * p.scale);
      const col = spActive || note.isStarPower ? SP_CYAN : OPEN_COLOR;

      // Contact shadow
      roundRect(ctx, geom.centerX - barHalfW, p.y - barH * 0.3 + 4 * p.scale, barHalfW * 2, barH, barH * 0.45);
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fill();

      // Main 3D bar
      roundRect(ctx, geom.centerX - barHalfW, p.y - barH * 0.65, barHalfW * 2, barH, barH * 0.45);
      ctx.fillStyle = note.isTap ? '#11131a' : col;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2.8 * p.scale);
      ctx.strokeStyle = (note.isHopo || note.isStarPower) ? '#fffef5' : '#e6c8ff';
      ctx.stroke();

      // Top ridge highlight
      roundRect(ctx, geom.centerX - barHalfW * 0.84, p.y - barH * 0.38, barHalfW * 1.68, barH * 0.38, barH * 0.2);
      ctx.fillStyle = note.isTap ? col : '#ffffff';
      ctx.fill();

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

    // 3. Individual 3D Conical Gems (extruded vertically above p.y!)
    const rx = p.halfW * 0.144;
    const ry = rx * 0.53;
    const lift = 8.5 * p.scale; // Vertical 3D height of the cone crown above the fretboard!

    for (const lane of note.lanes) {
      const cx = laneCenterX(lane, p.y, p.halfW, geom.centerX, leftyFlip);
      const baseCol = spActive ? SP_CYAN : LANE_COLORS[lane];
      const lightCol = spActive ? '#c4f9ff' : LANE_LIGHT[lane];
      const darkCol = spActive ? SP_CYAN_DARK : LANE_DARK[lane];

      if (note.isStarPower) {
        drawStarBase(ctx, cx, p.y + 1 * p.scale, rx * 1.36, ry * 1.42, spActive ? '#ffffff' : baseCol);
      }

      // A. Drop shadow on wood fretboard
      ctx.beginPath();
      ctx.ellipse(cx, p.y + 4.2 * p.scale, rx * 1.06, ry * 1.08, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fill();

      // B. Brushed Steel / Chrome Base Ring sitting on fretboard
      ctx.beginPath();
      ctx.ellipse(cx, p.y + 1.2 * p.scale, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#262220';
      ctx.fill();
      ctx.lineWidth = Math.max(1.1, 2.2 * p.scale);
      ctx.strokeStyle = '#b8b0a2';
      ctx.stroke();

      if (note.isTap) {
        // TAP NOTE: Dark obsidian 3D cone + bright neon rim + dark center core
        drawConeBody(ctx, cx, p.y, rx * 0.92, ry * 0.92, rx * 0.54, ry * 0.52, lift * 0.85, '#171b24', '#080a0f');
        ctx.beginPath();
        ctx.ellipse(cx, p.y, rx * 0.93, ry * 0.93, 0, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.8, 3.6 * p.scale);
        ctx.strokeStyle = baseCol;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(cx, p.y - lift * 0.85, rx * 0.54, ry * 0.52, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#07090d';
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, 2.2 * p.scale);
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      } else if (note.isHopo) {
        // HOPO NOTE: Colored 3D cone skirt + oversized luminous ivory dome crown!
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

        // Subtle 3D specular highlight on white dome
        ctx.beginPath();
        ctx.ellipse(cx - rx * 0.14, capY - ry * 0.14, rx * 0.30, ry * 0.24, -0.25, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      } else {
        // STANDARD STRUM NOTE: 3D colored conical frustum + black recessed ring + raised ivory button cap!
        drawConeBody(ctx, cx, p.y, rx * 0.94, ry * 0.94, rx * 0.56, ry * 0.54, lift, lightCol, darkCol);

        const topY = p.y - lift;
        // Black separator ring on top of cone
        ctx.beginPath();
        ctx.ellipse(cx, topY, rx * 0.56, ry * 0.54, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#0e0c0c';
        ctx.fill();

        // Raised ivory center cap
        ctx.beginPath();
        ctx.ellipse(cx, topY - 1.4 * p.scale, rx * 0.36, ry * 0.34, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#f5efe2';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /**
   * Draw an extruded 3D conical frustum connecting bottom ellipse (cx, baseY, rx1, ry1)
   * to elevated top ellipse (cx, baseY - lift, rx2, ry2) with directional side-lighting
   */
  function drawConeBody(c, cx, baseY, rx1, ry1, rx2, ry2, lift, lightCol, darkCol) {
    const topY = baseY - lift;
    const grad = c.createLinearGradient(cx - rx1, topY, cx + rx1, baseY);
    grad.addColorStop(0, lightCol);
    grad.addColorStop(0.45, lightCol);
    grad.addColorStop(1, darkCol);

    c.beginPath();
    // Bottom front arc (0 -> PI)
    c.ellipse(cx, baseY, rx1, ry1, 0, 0, Math.PI, false);
    // Slanted left wall up to top ellipse left edge, then top back arc (PI -> 2*PI)
    c.ellipse(cx, topY, rx2, ry2, 0, Math.PI, Math.PI * 2, false);
    c.closePath();
    c.fillStyle = grad;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    c.stroke();
  }

  function drawStarBase(c, cx, cy, rx, ry, color) {
    c.save();
    c.beginPath();
    const spikes = 5;
    for (let i = 0; i < spikes * 2; i++) {
      const rFactor = i % 2 === 0 ? 1.0 : 0.46;
      const angle = (i * Math.PI) / spikes - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx * rFactor;
      const y = cy + Math.sin(angle) * ry * rFactor;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
    c.fillStyle = color;
    c.fill();
    c.strokeStyle = '#fff9e6';
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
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

  function updateAndDrawEffects(dt) {
    // Socket shockwaves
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

    // Stylized Pointed Upward Guitar Hero Flame Tongues!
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

        // Outer colored flame tongue
        ctx.beginPath();
        ctx.moveTo(fl.x - curW, fl.y);
        ctx.quadraticCurveTo(fl.x - curW * 0.8, fl.y - curH * 0.55, tipX, tipY);
        ctx.quadraticCurveTo(fl.x + curW * 0.8, fl.y - curH * 0.55, fl.x + curW, fl.y);
        ctx.closePath();
        ctx.fillStyle = fl.color;
        ctx.globalAlpha = fl.life * 0.78;
        ctx.fill();

        // Inner white-gold core flame tongue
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
    init,
    resize,
    renderFrame,
    triggerHitEffect,
    triggerOverstrumEffect,
    clearEffects
  };
})();
