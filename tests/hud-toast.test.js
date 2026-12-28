'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');

let gameplay = fs.readFileSync(path.join(root, 'js/gameplay.js'), 'utf8');
// Test the private production handlers without exposing them in the game bundle.
gameplay = gameplay.replace('  window.Gameplay = {', '  window.ToastTest = { showCenterToast, clearCenterToast };\n  window.Gameplay = {');
const hidden = new Set(['hidden']);
const toast = {
  textContent: '',
  dataset: {},
  classList: { add: x => hidden.add(x), remove: x => hidden.delete(x) }
};
let found = true, timerNumber = 0, stops = 0;
const timers = new Map();
const window = { AudioEngine: { stopPlayback: () => { stops++; } } };
vm.runInNewContext(gameplay, {
  window,
  document: {
    getElementById: id => found && id === 'hud-center-toast' ? toast : null,
    body: { classList: { remove() {} } }
  },
  setTimeout: (callback, duration) => {
    const id = timerNumber++;
    timers.set(id, { callback, duration });
    return id;
  },
  clearTimeout: id => timers.delete(id),
  cancelAnimationFrame() {},
});
const { showCenterToast, clearCenterToast } = window.ToastTest;
const cases = [
  ['GET READY', 1200, 'ready'],
  ['STAR POWER READY!', 950, 'power'],
  ['100 NOTE STREAK!', 950, 'streak'],
  ['STAR POWER — 2X MULTIPLIER!', 1200, 'power'],
  ['FLAWLESS SOLO! 100% (+10,000)', 1600, 'solo'],
  ['KILLER SOLO! 90% (+1,000)', 1600, 'solo'],
  ['SOLO COMPLETE 75% (+500)', 1600, 'solo']
];
for (const [msg, duration, tone] of cases) {
  showCenterToast(msg, duration);
  assert.equal(toast.textContent, msg, 'all callout information remains present');
  assert.equal(toast.dataset.tone, tone);
  assert.equal(hidden.has('hidden'), false);
  assert.equal(timers.size, 1, 'overlapping milestones replace timer; no stale timeout');
  assert.equal([...timers.values()][0].duration, duration);
}
const pending = [...timers.values()][0];
pending.callback();
assert.equal(hidden.has('hidden'), true);
assert.equal(timers.size, 0);
showCenterToast('STAR POWER READY!', 900);
window.Gameplay.stopSession();
assert.equal(stops, 1);
assert.equal(hidden.has('hidden'), true, 'restarting / leaving a song clears old callout');
assert.equal(timers.size, 0);
found = false;
assert.doesNotThrow(() => showCenterToast('100 NOTE STREAK!', 950));
assert.doesNotThrow(clearCenterToast);

const css = fs.readFileSync(path.join(root, 'css/styles.css'), 'utf8');
const rule = css.match(/\.hud-center-toast\s*\{([^}]+)\}/)[1];
assert.ok(rule.includes('top: max(86px, calc(20% - 8px))'));
assert.ok(rule.includes('translate(-50%, -100%)'));
assert.ok(rule.includes('pointer-events: none'));
assert.ok(!/border:|box-shadow:|backdrop-filter:|rotate\(/.test(rule));
assert.ok(rule.includes('rgba(10, 8, 7, .23)'));
assert.ok(css.includes('@media (max-height: 620px), (max-width: 860px)'));
assert.ok(css.includes('#screen-game:has(#hud-solo-box:not(.hidden))'));
assert.ok(css.includes('right: var(--toast-rail-anchor)'));
assert.ok(css.includes('clamp(104px, 11vw, 155px)'));
const renderer = fs.readFileSync(path.join(root, 'js/renderer.js'), 'utf8');
assert.ok(renderer.includes('Math.max(96, height * (legacyHud ? .32 : .26))'));
for (const h of [621, 720, 768, 900, 1080, 1440, 2160]) {
  const toastBottom = Math.max(86, h * 0.20 - 8);
  const highwayTop = Math.max(96, h * 0.26);
  assert.ok(toastBottom < highwayTop, 'landscape desktop toast sits fully above highway');
}
// A conservative projected road width bound at the bottom of a wrapped
// side callout. Include normal laptop, small portrait and short landscape.
for (const [w,h,labelHeight] of [[1366,768,44],[1920,1080,44],[1280,540,44],[860,620,48],[390,844,90],[320,640,100],[800,430,90]]) {
  const y=Math.min(190,Math.max(108,h*.26))+labelHeight*.5;
  for (const [topRatio,strikeRatio,k] of [[.26,.88,3.05],[.32,.90,3.7]]) {
  const top=Math.max(96,h*topRatio), strike=strikeRatio*h;
  const scale=1-(1-1/(1+k))*Math.max(0,Math.min(1,(strike-y)/(strike-top)));
  const roadHalf=Math.min(282,Math.max(185,w*.232))*scale;
  const gutter=Math.min(155,Math.max(104,w*.11));
  assert.ok(gutter>roadHalf, `side label outside projected road at ${w}×${h}`);
}
}
console.log('HUD callouts: all seven messages, accents, durations, replacement, cleanup, no pointer capture, desktop horizon clearance and responsive fallback passed.');
