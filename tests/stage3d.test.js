// Run with node tests/stage3d.test.js. Use the actual Three.js scene graph and
// chart parser. Only the GPU, canvas drawing and browser storage are stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const THREE = { ...require('../js/vendor/three.min.js') };
const rigs = {};
const prefs = new Map();
const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
const el = { removeEventListener() {}, addEventListener() {}, classList: { toggle() {} }, style: {}, getContext: () => drawing };
let renders = 0;
THREE.WebGLRenderer = class {
  setPixelRatio() {}
  setSize() {}
  render(stage) {
    stage.updateMatrixWorld(true);
    renders++;
  }
};
const page = vm.createContext({
  THREE, console, TextDecoder, Path2D: class {}, innerWidth: 1280, innerHeight: 720,
  addEventListener() {},
  document: { createElement: () => el, getElementById: () => el, body: el },
  localStorage: { setItem: (key,v) => prefs.set(key,v), getItem: key => prefs.get(key) }
});
page.window = page;
function load(name) {
  const file = path.join(__dirname, '../js', name + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), page, { filename: file });
}
load('chart-parser');
load('stage-band');
load('stage3d');
const create = page.StageBand.create;
page.StageBand.create = (...args) => (rigs[args[0]] = create(...args));
const stage = page.Stage3D;
stage.setStageVisible(true);
stage.renderFrame();
assert.equal(renders, 0);
assert.equal(stage.isEnabled(), false);
stage.setEnabled(true);
assert.equal(JSON.parse(prefs.get('webhero_stage3d_v2')).enabled, true);
assert.equal(Object.keys(rigs).length, 4);
for (const rig of Object.values(rigs)) {
  const mesh = rig.root.getObjectByName(rig.role);
  assert(mesh.isSkinnedMesh && mesh.skeleton.bones.length >= 16);
  const weights = mesh.geometry.attributes.skinWeight;
  for (let i=0; i<weights.count; i++) {
    assert(Math.abs(weights.getX(i) + weights.getY(i) - 1) < 1e-5);
  }
}

// Minimal type 0 MIDI. Yellow, blue and green are each played both ways.
const seq = [0,255,3,10,...Buffer.from('PART DRUMS')];
for (const [i,n] of [96,97,98,99,100,98,99,100].entries()) {
  const tom = i >= 5;
  if (tom) seq.push(0,144,n+12,100);
  seq.push(0,144,n,100,96,128,n,0);
  if (tom) seq.push(0,128,n+12,0);
}
seq.push(0,255,47,0);
const bytes = Uint8Array.from([...Buffer.from('MThd'),0,0,0,6,0,0,0,1,0,96,
  ...Buffer.from('MTrk'),0,0,0,seq.length,...seq]);
const cues = page.ChartParser.parseMidiBytes(bytes).bandCues;
assert.equal(cues.drums.length, 8);
const names = ['kick','snare','hat','ride','crash','high','mid','floor'];
const { pieces, sticks } = rigs.kit;
function checkTip(name,stick) {
  const tip = new THREE.Vector3(0,-.228,0).applyMatrix4(stick.mesh.matrix);
  assert(tip.distanceTo(pieces[name].point) < .016, name + ' tip missed');
}
for (const [i,name] of names.entries()) {
  stage.setSongData({parsedChart:{bandCues:{drums:[{...cues.drums[i], t:1}]}}});
  stage.renderFrame({songTime:.68});
  const idle = sticks.map(s => s.mesh.matrix.clone());
  stage.renderFrame({songTime:1});
  assert.deepEqual(Object.keys(pieces).filter(k => pieces[k].time===1), [name]);
  const moving = sticks.filter((s,j) => !s.mesh.matrix.equals(idle[j]));
  assert.equal(moving.length,name==='kick'?0:1);
  if (moving.length) checkTip(name,moving[0]);
  if (name==='snare') assert.equal(moving[0].arm,rigs.kit.left);
  assert.equal(pieces.kick.pedal.rotation.x>0, name==='kick');
}
const drums = [1,0,4].map(lane => ({lane,t:1}));
stage.setSongData({parsedChart:{bandCues:{drums}}});
stage.renderFrame({songTime:1});
checkTip('snare',sticks[0]);
checkTip('crash',sticks[1]);
stage.renderFrame({songTime:.1});
assert(Object.values(pieces).every(p => p.time<0));
const notes = lane => ({notes:[{time:0,lanes:[lane]}]});
stage.setSongData({activeInstrument:'bass', difficulty:'easy',parsedChart:{tracks:{
  guitar:{expert:notes(1)},bass:{easy:notes(2),expert:notes(3)}
}}});
stage.renderFrame({songTime:0});
assert.equal(rigs.bass.slide,.5);
const initial = rigs.lead.axe.rotation.z;
for (let i=1;i<=60;i++) stage.renderFrame({
  songTime:i/60,heldFrets:[false,false,false,false,true],liveVocalRms:.2,spActive:true
});
assert.equal(rigs.lead.slide,.25);
assert(rigs.bass.slide>.99 && rigs.lead.axe.rotation.z>initial+.65);
assert(rigs.voice.jaw.rotation.x>.3);
for (const role of ['lead','bass']) {
  const r = rigs[role];
  const wrist = r.left.end.getWorldPosition(new THREE.Vector3());
  r.axe.worldToLocal(wrist);
  assert(Math.abs(wrist.x-.098)<.001 && Math.abs(wrist.z-.098)<.001);
}
const cameras = new Set(Array.from({length:9}, () => stage.cycleCameraOverride()));
assert.equal(cameras.size,9);
// Check the actual skinned vertices in guitar space throughout alternate
// strokes, neck slides and a Star Power raise, including every cast.
function checkHands(r) {
  const mesh = r.mesh;
  mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
  const local = r.axe.matrix.clone().invert();
  const pos = new THREE.Vector3();
  const ids = mesh.geometry.attributes.skinIndex;
  let front = Infinity, thumb = Infinity, fingers = 0;
  for(let i=0;i<ids.count;i++) {
    const id = ids.getX(i);
    if(id!==r.left.end.slot && id!==r.right.end.slot) continue;
    mesh.boneTransform(i,pos).applyMatrix4(local);
    if(id===r.right.end.slot) front=Math.min(front,pos.z);
    else if(Math.abs(pos.x)<.034) {
      thumb=Math.min(thumb,pos.z);
      fingers=Math.max(fingers,pos.z);
    }
  }
  assert(front >= .074 && front < .117, 'pick clearance '+front);
  assert(thumb < 0 && fingers > .056, 'grip '+thumb+' / '+fingers);
}
const original = {...rigs};
const run = Array.from({length:16},(_,i)=>({time:i*.12,lanes:[i%2?0:4]}));
for(const [genre,band] of [['Post-Punk','Veilburn'],['Gothic Metal','Veilburn'],['Pop Punk','Riot Static'],['Death Metal','Ironwake'],['Indie Rock','Low Saints']]) {
  const track={expert:{notes:run}};
  stage.setSongData({genre,gameMode:'vocals',parsedChart:{tracks:{guitar:track,bass:track}}});
  for(let frame=0;frame<60;frame++) {
    stage.renderFrame({songTime:frame/30,dt:1/30,spActive:frame>=25});
    checkHands(original.lead);
    checkHands(original.bass);
  }
  assert.equal(stage.getBandName(),band);
}
assert.equal(stage.getGuestRole(), null);
for (const mode of ['lead','voice','off']) {
  stage.setGuestMode(mode);
  for(const genre of ['Punk','Metal','Goth','Rock']){
    stage.setSongData({genre,parsedChart:{tracks:{guitar:{expert:{notes:run}}}}});
    for(let i=0;i<32;i++) {
      stage.renderFrame({songTime:i/16,dt:1/16,soloActive:true,spActive:i>15});
      checkHands(original.lead);
      if(mode!=='off') {
        const {top,mid,end,elbowWeb}=original[mode].right;
        assert(elbowWeb);
        const point=b=>b.getWorldPosition(new THREE.Vector3());
        const outside=point(mid).sub(point(top).lerp(point(end),.5)).normalize();
        for(const link of [top,mid]){
          const web=new THREE.Vector3(0,0,1).transformDirection(link.matrixWorld);
          assert(web.dot(outside)>0,'web facing elbow crease '+mode+' '+i);
        }
      }
    }
    for(const role of ['lead','voice','bass','kit']) assert.equal(original[role].guest,role===mode);
  }
}
// Check wrist reach throughout drum transitions, including the first
// frame after replacing a rig. Check fitted bones and syllable articulation.
for(const genre of ['Punk','Metal','Rock','Goth']) {
  const pattern=cues.drums.map((hit,i)=>({...hit,t:i*.21}));
  stage.setSongData({genre,parsedChart:{bandCues:{drums:pattern},
    vocals:{notes:[{startTime:0,endTime:.5,lyric:'oo'},{startTime:.5,endTime:1,lyric:'ee'}]}}});
  for(let i=0;i<100;i++){
    stage.renderFrame({songTime:i/60,dt:1/60});
    const kit=original.kit;
    for(const arm of [kit.left,kit.right]){
      const stick=kit.sticks.find(k=>k.arm===arm).mesh;
      const at=b=>b.getWorldPosition(new THREE.Vector3());
      const center=at(arm.grip), wrist=at(arm.end);
      const shaft=new THREE.Vector3(0,.095,0).applyMatrix4(stick.matrixWorld);
      assert(center.distanceTo(shaft)<.0001,'stick drift '+genre+' '+i);
      assert(center.sub(wrist).angleTo(wrist.sub(at(arm.mid)))<.03,'bent wrist '+genre+' '+i);
      assert(Math.abs(arm.mid.position.y+arm.len)<.001, 'drum reach '+genre+' '+i);
    }
    const expression=original.voice.expression.value;
    if(i===20) assert(expression.w>.7 && expression.z>.7);
    if(i===50) assert(expression.w<.1 && expression.z<.7);
  }
}
// The same chart should not drive identical poses or a single repeated pluck.
const shared={expert:{notes:[0,.24,.48,.72].map(time=>({time,lanes:[2]}))}};
stage.setSongData({parsedChart:{tracks:{guitar:shared,bass:shared}}});
const alternating=[];
for(let i=0;i<38;i++){
  stage.renderFrame({songTime:i*.02,dt:.02});
  const bass=original.bass, lead=original.lead;
  if(i===12 || i===24) alternating.push(bass.pluck[0].rotation.x-bass.pluck[1].rotation.x);
  assert.notEqual(bass.chest.rotation.x,lead.chest.rotation.x);
  assert.equal(lead.pluck.length,0);

}
assert(alternating[0]*alternating[1]<0);
stage.setGuestMode('random');
for(const [roll,role] of [[.11,'voice'],[.17,'lead'],[.26,null]]) {
  vm.runInContext('Math.random=()=>'+roll,page);
  stage.setSongData({genre:'Punk'});
  assert.equal(stage.getGuestRole(),role);
  stage.setEnabled(false);
  stage.setEnabled(true);
  assert.equal(stage.getGuestRole(),role);
}
stage.setGuestMode('voice');
stage.setEnabled(false);
load('stage3d');
assert.equal(page.Stage3D.getGuestRole(),'voice');
assert.equal(page.Stage3D.isEnabled(), false);
console.log('Stage rigs, MIDI contacts, chords, rewind, preferences, cameras, mic and strings passed');
