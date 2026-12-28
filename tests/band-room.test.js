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
for(const [role,style] of [['lead','rock'],['bass','punk']]){
 const rig=create(role,null,style,false),geo=rig.mesh.geometry, group=geo.groups[2];
 const ids=[...new Set(geo.index.array.subarray(group.start,group.start+group.count))],p=geo.attributes.position,uv=geo.attributes.uv,col=geo.attributes.color;
 const z=Math.max(...ids.map(i=>p.getZ(i)));
 const face=ids.filter(i=>p.getZ(i)>z-.00015);
 assert(face.length>3);
 for(const i of face){assert(Math.abs(uv.getX(i)-.706)<.08);assert(Math.abs(uv.getY(i)-.703)<.08);assert(Math.abs(col.getX(i)-1)<1e-5);}
 page.StageBand.inspect(rig,0,.016);rig.root.updateMatrixWorld(true);
 const feet=rig.legs.map(l=>l.end.getWorldPosition(new THREE.Vector3()));
 assert(Math.abs(feet[0].x-feet[1].x)<.55,'inspection stance is not a wide stage lunge');
}page.StageBand.create=(...args)=>(latest[args[0]]=create(...args));
const stage=page.Stage3D;
const calm=stage.performanceIntensity(1,85,.2,true),fast=stage.performanceIntensity(9,190,.7,true);
assert(calm<.4&&fast>.8&&fast>calm);
assert.equal(stage.performanceIntensity(0,120,0,false),0);
assert(stage.performanceIntensity(1,85,.2,true,true)>=.86); 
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
