const assert = require('node:assert/strict');
const fs = require('node:fs'), path=require('node:path'),vm=require('node:vm');
const THREE={...require('../js/vendor/three.min.js')};
const prefs=new Map(), latest={}, draw=new Proxy({}, {get:()=>()=>({addColorStop(){}})});
const el={removeEventListener(){},addEventListener(){},classList:{toggle(){}},style:{},getContext:()=>draw};
THREE.WebGLRenderer=class{setPixelRatio(){} setSize(){} render(stage){stage.updateMatrixWorld(true)}};
const page=vm.createContext({THREE,console,TextDecoder,Path2D:class{},innerWidth:1280,innerHeight:720,addEventListener(){},document:{createElement:()=>el,getElementById:()=>el,body:el},localStorage:{setItem:(k,v)=>prefs.set(k,v),getItem:k=>prefs.get(k)}});
page.window=page;
function load(n){vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',n+'.js'),'utf8'),page);}
load('chart-parser');load('fret/stage-band');load('fret/stage3d');
const create=page.StageBand.create;
for(const style of ['rock','punk','goth','metal'])for(const role of ['lead','bass','voice','kit']){
 const rig=create(role,null,style,false);page.StageBand.inspect(rig,Math.PI,.016);rig.root.updateMatrixWorld(true);
 assert(rig.mesh.isSkinnedMesh); for(const b of rig.mesh.skeleton.bones)assert(b.matrixWorld.elements.every(Number.isFinite));
}
page.StageBand.create=(...args)=>(latest[args[0]]=create(...args));
const stage=page.Stage3D; 
assert(stage.setCustomBand('Mixed lineup',{lead:'rock',bass:'punk',voice:'goth',kit:'metal'}));
stage.setEnabled(true);stage.setStageVisible(true);stage.setSongData({genre:'Rock'});
stage.renderFrame({songTime:.15,dt:.016});
assert.equal(stage.getBandName(),'Mixed lineup');
assert.deepEqual(Object.values(latest).map(r=>r.style),['rock','punk','goth','metal']);
assert(!stage.setCustomBand('Bad',{lead:'missing',bass:'punk',voice:'goth',kit:'metal'}));
assert.equal(stage.getBandName(),'Mixed lineup');
assert.equal(latest.lead.id,14);assert.equal(latest.bass.id,4);
stage.setCustomBand('Second',{lead:'metal',bass:'goth',voice:'rock',kit:'punk'});stage.renderFrame({songTime:.3,dt:.016});
assert.equal(stage.getBandName(),'Second');assert.deepEqual(Object.values(latest).map(r=>r.style),['metal','goth','rock','punk']);
stage.setEnabled(false);load('fret/stage3d');assert.equal(page.Stage3D.getCustomBand().name,'Second');assert.equal(page.Stage3D.getCustomBand().cast.kit,'punk');
console.log('PASS 16 real inspection rigs, mixed stage lineup, validation, hot swap and persistence');
