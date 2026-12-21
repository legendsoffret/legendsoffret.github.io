/* ==========================================================================
   WEB HERO — Clone Hero Remappable Controls (Keyboard + Gamepad/Guitar API)
   Supports primary/alt keyboard keys, USB/Bluetooth Guitar controllers,
   presets, live input tester, and Guitar Strum vs Gamepad Auto-Strum modes.
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'webhero_controls_v3';

  const ACTIONS = [
    { id: 'fret0', label: 'Green Fret', color: '#22ff44', lane: 0 },
    { id: 'fret1', label: 'Red Fret', color: '#ff2e34', lane: 1 },
    { id: 'fret2', label: 'Yellow Fret', color: '#ffe21f', lane: 2 },
    { id: 'fret3', label: 'Blue Fret', color: '#1e96ff', lane: 3 },
    { id: 'fret4', label: 'Orange Fret', color: '#ff8c12', lane: 4 },
    { id: 'strumUp', label: 'Strum Up', color: '#ffc837' },
    { id: 'strumDown', label: 'Strum Down', color: '#ffc837' },
    { id: 'starPower', label: 'Star Power / Tilt', color: '#00f0ff' },
    { id: 'whammy', label: 'Whammy Bar', color: '#bd34fe' },
    { id: 'pause', label: 'Pause / Menu', color: '#9aa3bc' }
  ];

  const PRESETS = {
    gh3_standard: {
      fret0: { kb1: 'KeyA', kb2: 'Digit1', pad: { type: 'btn', index: 0 } },
      fret1: { kb1: 'KeyS', kb2: 'Digit2', pad: { type: 'btn', index: 1 } },
      fret2: { kb1: 'KeyD', kb2: 'Digit3', pad: { type: 'btn', index: 3 } },
      fret3: { kb1: 'KeyF', kb2: 'Digit4', pad: { type: 'btn', index: 2 } },
      fret4: { kb1: 'KeyG', kb2: 'Digit5', pad: { type: 'btn', index: 4 } },
      strumDown: { kb1: 'Enter', kb2: 'ArrowDown', pad: { type: 'btn', index: 13 } },
      strumUp: { kb1: 'ShiftRight', kb2: 'ArrowUp', pad: { type: 'btn', index: 12 } },
      starPower: { kb1: 'Space', kb2: 'AltRight', pad: { type: 'btn', index: 8 } },
      whammy: { kb1: 'ShiftLeft', kb2: 'Slash', pad: { type: 'axis', index: 2, dir: 1 } },
      pause: { kb1: 'Escape', kb2: null, pad: { type: 'btn', index: 9 } }
    },
    ch_twohand: {
      fret0: { kb1: 'KeyA', kb2: 'Digit1', pad: { type: 'btn', index: 0 } },
      fret1: { kb1: 'KeyS', kb2: 'Digit2', pad: { type: 'btn', index: 1 } },
      fret2: { kb1: 'KeyJ', kb2: 'Digit3', pad: { type: 'btn', index: 3 } },
      fret3: { kb1: 'KeyK', kb2: 'Digit4', pad: { type: 'btn', index: 2 } },
      fret4: { kb1: 'KeyL', kb2: 'Digit5', pad: { type: 'btn', index: 4 } },
      strumUp: { kb1: 'ArrowUp', kb2: 'Semicolon', pad: { type: 'btn', index: 12 } },
      strumDown: { kb1: 'ArrowDown', kb2: 'Enter', pad: { type: 'btn', index: 13 } },
      starPower: { kb1: 'Space', kb2: 'KeyH', pad: { type: 'btn', index: 8 } },
      whammy: { kb1: 'ShiftLeft', kb2: 'ShiftRight', pad: { type: 'axis', index: 2, dir: 1 } },
      pause: { kb1: 'Escape', kb2: null, pad: { type: 'btn', index: 9 } }
    },
    number_row: {
      fret0: { kb1: 'Digit1', kb2: 'KeyA', pad: { type: 'btn', index: 0 } },
      fret1: { kb1: 'Digit2', kb2: 'KeyS', pad: { type: 'btn', index: 1 } },
      fret2: { kb1: 'Digit3', kb2: 'KeyD', pad: { type: 'btn', index: 3 } },
      fret3: { kb1: 'Digit4', kb2: 'KeyF', pad: { type: 'btn', index: 2 } },
      fret4: { kb1: 'Digit5', kb2: 'KeyG', pad: { type: 'btn', index: 4 } },
      strumUp: { kb1: 'ShiftRight', kb2: 'ArrowUp', pad: { type: 'btn', index: 12 } },
      strumDown: { kb1: 'Enter', kb2: 'ArrowDown', pad: { type: 'btn', index: 13 } },
      starPower: { kb1: 'Space', kb2: 'Backslash', pad: { type: 'btn', index: 8 } },
      whammy: { kb1: 'Slash', kb2: 'ShiftLeft', pad: { type: 'axis', index: 2, dir: 1 } },
      pause: { kb1: 'Escape', kb2: null, pad: { type: 'btn', index: 9 } }
    },
    f_keys: {
      fret0: { kb1: 'F1', kb2: 'Digit1', pad: { type: 'btn', index: 0 } },
      fret1: { kb1: 'F2', kb2: 'Digit2', pad: { type: 'btn', index: 1 } },
      fret2: { kb1: 'F3', kb2: 'Digit3', pad: { type: 'btn', index: 3 } },
      fret3: { kb1: 'F4', kb2: 'Digit4', pad: { type: 'btn', index: 2 } },
      fret4: { kb1: 'F5', kb2: 'Digit5', pad: { type: 'btn', index: 4 } },
      strumUp: { kb1: 'Enter', kb2: 'ArrowUp', pad: { type: 'btn', index: 12 } },
      strumDown: { kb1: 'ShiftRight', kb2: 'ArrowDown', pad: { type: 'btn', index: 13 } },
      starPower: { kb1: 'Space', kb2: 'AltRight', pad: { type: 'btn', index: 8 } },
      whammy: { kb1: 'ControlRight', kb2: 'Slash', pad: { type: 'axis', index: 2, dir: 1 } },
      pause: { kb1: 'Escape', kb2: null, pad: { type: 'btn', index: 9 } }
    },
    bottom_row: {
      fret0: { kb1: 'KeyZ', kb2: null, pad: { type: 'btn', index: 0 } },
      fret1: { kb1: 'KeyX', kb2: null, pad: { type: 'btn', index: 1 } },
      fret2: { kb1: 'KeyC', kb2: null, pad: { type: 'btn', index: 3 } },
      fret3: { kb1: 'KeyV', kb2: null, pad: { type: 'btn', index: 2 } },
      fret4: { kb1: 'KeyB', kb2: null, pad: { type: 'btn', index: 4 } },
      strumUp: { kb1: 'ArrowUp', kb2: 'ShiftRight', pad: { type: 'btn', index: 12 } },
      strumDown: { kb1: 'ArrowDown', kb2: 'Enter', pad: { type: 'btn', index: 13 } },
      starPower: { kb1: 'Space', kb2: null, pad: { type: 'btn', index: 8 } },
      whammy: { kb1: 'ShiftLeft', kb2: 'Slash', pad: { type: 'axis', index: 2, dir: 1 } },
      pause: { kb1: 'Escape', kb2: null, pad: { type: 'btn', index: 9 } }
    }
  };

  function cloneBindings(src) {
    return JSON.parse(JSON.stringify(src));
  }

  let bindings = cloneBindings(PRESETS.gh3_standard);
  let gamepadMode = false; // false = Guitar Strum Mode, true = Gamepad / Auto-Strum Mode

  // Live Input State
  const kbDownCodes = new Set();
  const padActionDown = {};
  const combinedActionDown = {};
  const fretHeld = [false, false, false, false, false];
  let heldFretsMask = 0;
  let whammyAmount = 0;
  let connectedPadName = '';

  // Event Subscribers
  const listeners = {
    fretDown: [],
    fretUp: [],
    strum: [],
    starPower: [],
    pause: [],
    bindingsChanged: []
  };

  // Key Capture Modal state
  let captureTarget = null; // { actionId, slot: 'kb1'|'kb2'|'pad', baselineAxes: [] }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.bindings) {
        for (const act of ACTIONS) {
          if (parsed.bindings[act.id]) {
            bindings[act.id] = {
              kb1: parsed.bindings[act.id].kb1 ?? null,
              kb2: parsed.bindings[act.id].kb2 ?? null,
              pad: parsed.bindings[act.id].pad ?? null
            };
          }
        }
      }
      // Always boot into authentic Guitar Hero STRUM mode by default so strumming is required!
      gamepadMode = false;
    } catch (_) {
      // Use defaults
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ bindings }));
    } catch (_) {}
    emit('bindingsChanged');
  }

  function emit(type, ...args) {
    for (const fn of listeners[type] || []) {
      fn(...args);
    }
  }

  function on(type, fn) {
    if (listeners[type]) listeners[type].push(fn);
  }

  /**
   * Pretty-print KeyboardEvent.code
   */
  function formatKeyCode(code) {
    if (!code) return '— Unbound —';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
    const map = {
      ArrowUp: 'UP',
      ArrowDown: 'DOWN',
      ArrowLeft: 'LEFT',
      ArrowRight: 'RIGHT',
      Space: 'Space',
      ShiftLeft: 'L-Shift',
      ShiftRight: 'R-Shift',
      ControlLeft: 'L-Ctrl',
      ControlRight: 'R-Ctrl',
      AltLeft: 'L-Alt',
      AltRight: 'R-Alt',
      Enter: 'Enter',
      Backspace: 'Backspace',
      BracketLeft: '[',
      BracketRight: ']',
      Backslash: '\\',
      Slash: '/',
      Semicolon: ';',
      Quote: "'",
      Comma: ',',
      Period: '.',
      Escape: 'ESC'
    };
    return map[code] || code;
  }

  function formatPadBinding(pad) {
    if (!pad) return '— Unbound —';
    if (pad.type === 'btn') {
      const names = {
        0: 'Btn 0 (Green / A)',
        1: 'Btn 1 (Red / B)',
        2: 'Btn 2 (Blue / X)',
        3: 'Btn 3 (Yellow / Y)',
        4: 'Btn 4 (Orange / LB)',
        5: 'Btn 5 (RB)',
        6: 'Btn 6 (LT)',
        7: 'Btn 7 (RT)',
        8: 'Btn 8 (Select / Tilt)',
        9: 'Btn 9 (Start)',
        12: 'D-Pad Up',
        13: 'D-Pad Down',
        14: 'D-Pad Left',
        15: 'D-Pad Right'
      };
      return names[pad.index] || `Button ${pad.index}`;
    }
    if (pad.type === 'axis') {
      return `Axis ${pad.index} (${pad.dir > 0 ? '+' : '-'})`;
    }
    return 'Controller';
  }

  function isTypingInInput(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' && (target.type === 'text' || target.type === 'search');
  }

  function findActionsForKeyCode(code) {
    const matched = [];
    for (const act of ACTIONS) {
      const b = bindings[act.id];
      if (b.kb1 === code || b.kb2 === code) matched.push(act.id);
    }
    return matched;
  }

  function isKeyboardHoldingAction(actionId) {
    const b = bindings[actionId];
    return (b.kb1 && kbDownCodes.has(b.kb1)) || (b.kb2 && kbDownCodes.has(b.kb2));
  }

  function updateActionState(actionId, nowDown) {
    const wasDown = Boolean(combinedActionDown[actionId]);
    if (wasDown === nowDown) return;
    combinedActionDown[actionId] = nowDown;

    const actDef = ACTIONS.find((a) => a.id === actionId);
    if (!actDef) return;

    if (actDef.lane !== undefined) {
      const lane = actDef.lane;
      fretHeld[lane] = nowDown;
      if (nowDown) heldFretsMask |= (1 << lane);
      else heldFretsMask &= ~(1 << lane);

      if (nowDown) emit('fretDown', lane, heldFretsMask);
      else emit('fretUp', lane, heldFretsMask);
    } else if (actionId === 'strumUp' && nowDown) {
      emit('strum', 'up', heldFretsMask);
    } else if (actionId === 'strumDown' && nowDown) {
      emit('strum', 'down', heldFretsMask);
    } else if (actionId === 'starPower' && nowDown) {
      emit('starPower');
    } else if (actionId === 'pause' && nowDown) {
      emit('pause');
    }

    refreshLiveTesterDOM();
  }

  function handleKeyDown(e) {
    // Handle interactive rebind capture first
    if (captureTarget) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        cancelCapture();
        return;
      }
      if (e.code === 'Backspace' && captureTarget.slot !== 'pad') {
        bindings[captureTarget.actionId][captureTarget.slot] = null;
        finishCapture();
        return;
      }
      if (captureTarget.slot === 'kb1' || captureTarget.slot === 'kb2') {
        // Remove duplicate key across other actions to avoid accidental double triggers
        for (const act of ACTIONS) {
          if (bindings[act.id].kb1 === e.code) bindings[act.id].kb1 = null;
          if (bindings[act.id].kb2 === e.code) bindings[act.id].kb2 = null;
        }
        bindings[captureTarget.actionId][captureTarget.slot] = e.code;
        finishCapture();
      }
      return;
    }

    if (isTypingInInput(e.target)) return;

    const matchedActions = findActionsForKeyCode(e.code);

    // Quick shortcut F1 opens Controls modal when not bound to a fret during active play
    if (e.code === 'F1' && matchedActions.length === 0) {
      e.preventDefault();
      const btn = document.getElementById('btn-open-controls');
      if (btn && !document.getElementById('screen-game').classList.contains('active')) {
        btn.click();
        return;
      }
    }

    if (matchedActions.length > 0) {
      e.preventDefault();
    }

    if (e.repeat) return;
    const wasAlreadyHoldingAction = {};
    for (const actId of matchedActions) {
      wasAlreadyHoldingAction[actId] = Boolean(combinedActionDown[actId]);
    }
    kbDownCodes.add(e.code);

    for (const actId of matchedActions) {
      const down = Boolean(isKeyboardHoldingAction(actId) || padActionDown[actId]);
      // If two keys are bound to Strum (e.g. Enter + ArrowDown) and overlap during fast alternate tapping, always fire Strum!
      if (down && wasAlreadyHoldingAction[actId] && (actId === 'strumDown' || actId === 'strumUp')) {
        emit('strum', actId === 'strumUp' ? 'up' : 'down', heldFretsMask);
        refreshLiveTesterDOM();
      } else {
        updateActionState(actId, down);
      }
    }
  }

  function handleKeyUp(e) {
    if (!kbDownCodes.has(e.code)) return;
    kbDownCodes.delete(e.code);

    const matchedActions = findActionsForKeyCode(e.code);
    for (const actId of matchedActions) {
      const down = Boolean(isKeyboardHoldingAction(actId) || padActionDown[actId]);
      updateActionState(actId, down);
    }
  }

  /**
   * Poll Web Gamepad API every animation frame (supports USB/Bluetooth Guitar controllers)
   */
  function pollGamepads(timeSec = performance.now() / 1000) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let activePad = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        activePad = pads[i];
        break;
      }
    }

    if (activePad) {
      if (connectedPadName !== activePad.id) {
        connectedPadName = activePad.id;
        updateGamepadBadgeDOM();
      }
    } else if (connectedPadName !== '') {
      connectedPadName = '';
      updateGamepadBadgeDOM();
    }

    // If waiting for controller binding capture
    if (captureTarget && captureTarget.slot === 'pad' && activePad) {
      for (let b = 0; b < activePad.buttons.length; b++) {
        if (activePad.buttons[b].pressed && !captureTarget.baselineButtons[b]) {
          bindings[captureTarget.actionId].pad = { type: 'btn', index: b };
          finishCapture();
          return;
        }
      }
      for (let a = 0; a < activePad.axes.length; a++) {
        const base = captureTarget.baselineAxes[a] || 0;
        const delta = activePad.axes[a] - base;
        if (Math.abs(delta) > 0.55) {
          bindings[captureTarget.actionId].pad = {
            type: 'axis',
            index: a,
            dir: activePad.axes[a] >= base ? 1 : -1
          };
          finishCapture();
          return;
        }
      }
    }

    // Evaluate all controller bindings
    let analogWhammy = 0;

    for (const act of ACTIONS) {
      const pBind = bindings[act.id].pad;
      let isPadPressed = false;

      if (activePad && pBind) {
        if (pBind.type === 'btn' && activePad.buttons[pBind.index]) {
          isPadPressed = activePad.buttons[pBind.index].pressed || activePad.buttons[pBind.index].value > 0.5;
          if (act.id === 'whammy' && isPadPressed) {
            analogWhammy = Math.max(analogWhammy, activePad.buttons[pBind.index].value || 1);
          }
        } else if (pBind.type === 'axis' && activePad.axes[pBind.index] !== undefined) {
          const val = activePad.axes[pBind.index];
          if (act.id === 'whammy') {
            // Guitar whammy axes often rest at -1.0 and push to +1.0, or rest at 0.0
            const norm = val < -0.2 ? (val + 1) * 0.5 : Math.abs(val);
            analogWhammy = Math.max(analogWhammy, Math.min(1, Math.max(0, norm)));
            isPadPressed = analogWhammy > 0.15;
          } else {
            isPadPressed = pBind.dir > 0 ? val > 0.55 : val < -0.55;
          }
        }
      }

      padActionDown[act.id] = isPadPressed;
      const combined = Boolean(isKeyboardHoldingAction(act.id) || isPadPressed);
      updateActionState(act.id, combined);
    }

    // Compute smooth whammy amount (keyboard digital key auto-oscillates vibrato wave!)
    if (isKeyboardHoldingAction('whammy')) {
      whammyAmount = 0.65 + 0.35 * Math.sin(timeSec * 22);
    } else {
      whammyAmount = analogWhammy;
    }

    const whammyEl = document.getElementById('tind-whammy');
    if (whammyEl && !document.getElementById('modal-controls').classList.contains('hidden')) {
      whammyEl.style.width = `${Math.round(whammyAmount * 100)}%`;
    }
  }

  function releaseAllHeld() {
    kbDownCodes.clear();
    for (const act of ACTIONS) {
      padActionDown[act.id] = false;
      combinedActionDown[act.id] = false;
    }
    for (let i = 0; i < 5; i++) fretHeld[i] = false;
    heldFretsMask = 0;
    whammyAmount = 0;
  }

  /* ==================== UI RENDERING FOR CONTROLS MODAL ==================== */

  function startCapture(actionId, slot) {
    const act = ACTIONS.find((a) => a.id === actionId);
    if (!act) return;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const activePad = Array.from(pads || []).find((p) => p && p.connected);
    const baselineAxes = activePad ? [...activePad.axes] : [];
    const baselineButtons = activePad ? activePad.buttons.map((b) => b.pressed) : [];

    captureTarget = { actionId, slot, baselineAxes, baselineButtons };

    const overlay = document.getElementById('bind-capture-overlay');
    const title = document.getElementById('bind-capture-title');
    const hint = document.getElementById('bind-capture-hint');
    if (overlay && title && hint) {
      const slotName = slot === 'pad' ? 'CONTROLLER BUTTON / AXIS' : 'KEYBOARD KEY';
      title.textContent = `Press ${slotName} for ${act.label.toUpperCase()}...`;
      hint.innerHTML = slot === 'pad'
        ? 'Press a button/strum/whammy on your Guitar or Gamepad, or <kbd>ESC</kbd> to cancel'
        : 'Press any key to bind, <kbd>Backspace</kbd> to clear, or <kbd>ESC</kbd> to cancel';
      overlay.classList.remove('hidden');
    }
  }

  function finishCapture() {
    captureTarget = null;
    const overlay = document.getElementById('bind-capture-overlay');
    if (overlay) overlay.classList.add('hidden');
    save();
    renderBindingsTable();
    renderKeyLegends();
  }

  function cancelCapture() {
    captureTarget = null;
    const overlay = document.getElementById('bind-capture-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function applyPreset(presetKey) {
    if (!PRESETS[presetKey]) return;
    bindings = cloneBindings(PRESETS[presetKey]);
    save();
    renderBindingsTable();
    renderKeyLegends();
  }

  function renderBindingsTable() {
    const tbody = document.getElementById('bindings-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    for (const act of ACTIONS) {
      const b = bindings[act.id];
      const tr = document.createElement('tr');

      const tdName = document.createElement('td');
      tdName.innerHTML = `<div class="action-name-cell">
        <span class="key-dot" style="background:${act.color}; box-shadow:0 0 8px ${act.color}"></span>
        <span>${act.label}</span>
      </div>`;

      const makeSlotCell = (slot, text, isEmpty) => {
        const td = document.createElement('td');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bind-slot-btn' + (isEmpty ? ' empty' : '');
        btn.textContent = text;
        btn.addEventListener('click', () => startCapture(act.id, slot));
        td.appendChild(btn);
        return td;
      };

      const tdKb1 = makeSlotCell('kb1', formatKeyCode(b.kb1), !b.kb1);
      const tdKb2 = makeSlotCell('kb2', formatKeyCode(b.kb2), !b.kb2);
      const tdPad = makeSlotCell('pad', formatPadBinding(b.pad), !b.pad);

      const tdClear = document.createElement('td');
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.className = 'gh-small-btn';
      clrBtn.textContent = 'X';
      clrBtn.title = 'Clear secondary & controller bindings for this row';
      clrBtn.addEventListener('click', () => {
        bindings[act.id].kb2 = null;
        bindings[act.id].pad = null;
        save();
        renderBindingsTable();
        renderKeyLegends();
      });
      tdClear.appendChild(clrBtn);

      tr.append(tdName, tdKb1, tdKb2, tdPad, tdClear);
      tbody.appendChild(tr);
    }
  }

  function renderKeyLegends() {
    const fretColors = ['#26e639', '#e82525', '#f5d316', '#1c84f2', '#f27916'];
    const fretKeys = [0, 1, 2, 3, 4].map((i) => formatKeyCode(bindings[`fret${i}`].kb1 || bindings[`fret${i}`].kb2));
    const sDn = formatKeyCode(bindings.strumDown.kb1 || bindings.strumDown.kb2);
    const sUp = formatKeyCode(bindings.strumUp.kb1 || bindings.strumUp.kb2);
    const sp = formatKeyCode(bindings.starPower.kb1 || bindings.starPower.kb2);
    const wh = formatKeyCode(bindings.whammy.kb1 || bindings.whammy.kb2);

    const chipsHtml = fretKeys
      .map((k, idx) => `<span class="key-chip"><span class="key-dot" style="background:${fretColors[idx]}"></span><kbd>${k}</kbd></span>`)
      .join('') +
      (gamepadMode
        ? `<span class="key-chip">AUTO-STRUM: <strong>ON</strong></span>`
        : `<span class="key-chip">STRUM: <kbd>${sDn}</kbd> / <kbd>${sUp}</kbd></span>`) +
      `<span class="key-chip">STAR: <kbd>${sp}</kbd></span>` +
      `<span class="key-chip">WHAMMY: <kbd>${wh}</kbd></span>`;

    const homeStrip = document.getElementById('home-key-strip');
    if (homeStrip) homeStrip.innerHTML = chipsHtml;

    const hudLegend = document.getElementById('hud-key-legend');
    if (hudLegend) hudLegend.innerHTML = chipsHtml;

    const modeLbl = document.getElementById('lbl-control-mode');
    if (modeLbl) modeLbl.textContent = gamepadMode ? 'AUTO-STRUM' : 'STRUM';

    const modeLed = document.getElementById('mode-led');
    if (modeLed) modeLed.classList.toggle('on', gamepadMode);

    const chk1 = document.getElementById('chk-gamepad-mode');
    if (chk1) chk1.checked = gamepadMode;
    const chk2 = document.getElementById('modal-chk-gamepad-mode');
    if (chk2) chk2.checked = gamepadMode;
  }

  function refreshLiveTesterDOM() {
    const modal = document.getElementById('modal-controls');
    if (!modal || modal.classList.contains('hidden')) return;
    for (let i = 0; i < 5; i++) {
      const el = document.getElementById(`tfret-${i}`);
      if (el) el.classList.toggle('active', fretHeld[i]);
    }
    for (const id of ['strumUp', 'strumDown', 'starPower']) {
      const el = document.getElementById(`tind-${id}`);
      if (el) el.classList.toggle('active', Boolean(combinedActionDown[id]));
    }
  }

  function updateGamepadBadgeDOM() {
    const lbl = document.getElementById('gamepad-status-label');
    if (!lbl) return;
    lbl.textContent = connectedPadName
      ? `CONNECTED: ${connectedPadName.toUpperCase()}`
      : 'NO GUITAR CONTROLLER DETECTED — PRESS A BUTTON TO WAKE';
  }

  function setGamepadMode(enabled) {
    gamepadMode = Boolean(enabled);
    save();
    renderKeyLegends();
  }

  function init() {
    loadSaved();
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releaseAllHeld);
    window.addEventListener('gamepadconnected', () => pollGamepads());
    window.addEventListener('gamepaddisconnected', () => pollGamepads());

    renderBindingsTable();
    renderKeyLegends();
  }

  window.Controls = {
    init,
    on,
    pollGamepads,
    releaseAllHeld,
    applyPreset,
    renderBindingsTable,
    renderKeyLegends,
    setGamepadMode,
    isGamepadMode: () => gamepadMode,
    getHeldMask: () => heldFretsMask,
    getFretHeld: () => fretHeld,
    getWhammy: () => whammyAmount,
    getBindings: () => bindings,
    formatKeyCode
  };
})();
