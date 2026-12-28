const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const THREE={...require('../js/vendor/three.min.js')};
const rigs={},prefs=new Map(),drawing=new Proxy({},{get:()=>()=>({addColorStop(){}})});
const el={removeEventListener(){},addEventListener(){},classList:{toggle(){}},style:{},getContext:()=>drawing};
THREE.WebGLRenderer=class{setPixelRatio(){}setSize(){}render(scene){scene.updateMatrixWorld(true)}};
const page=vm.createContext({THREE,console,TextDecoder,Path2D:class{},innerWidth:1280,innerHeight:720,addEventListener(){},document:{createElement:()=>el,getElementById:()=>el,body:el},localStorage:{setItem:(k,v)=>prefs.set(k,v),getItem:k=>prefs.get(k)}});
page.window=page;for(const f of ['chart-parser','fret/stage-band','fret/stage3d'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),page);
const create=page.StageBand.create;page.StageBand.create=(...x)=>(rigs[x[0]]=create(...x));
const stage=page.Stage3D;stage.setCustomBand('QA',{lead:'rock',bass:'punk',voice:'goth',kit:'metal'});stage.setEnabled(true);stage.setStageVisible(true);
const notes=Array.from({length:180},(_,i)=>({time:i*.095,lanes:[(i*7)%5],durationSec:.07,isChord:false}));
stage.setSongData({activeInstrument:'bass',difficulty:'expert',parsedChart:{tracks:{bass:{expert:{notes}},guitar:{expert:{notes}}},beatLines:Array.from({length:50},(_,i)=>({time:i*.32,isMeasure:i%4===0}))}});
const max={};let prev={};
for(let i=0;i<960;i++){
 stage.renderFrame({songTime:i/60,dt:1/60});
 const r=rigs.bass;for(const [name,b] of Object.entries({left:r.left.end,right:r.right.end,leftElbow:r.left.mid,rightElbow:r.right.mid})){
  const p=b.getWorldPosition(new THREE.Vector3()),q=b.getWorldQuaternion(new THREE.Quaternion());
  if(prev[name]){const d=p.distanceTo(prev[name].p),a=q.angleTo(prev[name].q);if(!max[name])max[name]={move:0,turn:0};if(d>max[name].move){max[name].move=d;max[name].frame=i}if(a>max[name].turn){max[name].turn=a;max[name].turnFrame=i}}
  prev[name]={p,q};
 }
}
assert(max.left.move<.045,'fretting wrist must not teleport');
assert(max.leftElbow.turn<.30,'elbow must not flip on a fast chart');
assert(max.right.move<.02,'picking wrist must remain continuous');
console.log('PASS 960 actual Mara pose frames',JSON.stringify(max));
for(const style of ['rock','punk','goth','metal']){
 stage.setCustomBand('Voice '+style,{lead:'rock',bass:'punk',voice:style,kit:'metal'});
 stage.setSongData({gameMode:'vocals'});
 stage.renderFrame({songTime:.1,liveVocalRms:.0,dt:.016});
 const r=rigs.voice,closed=r.jaw.rotation.x;
 for(let i=1;i<=75;i++)stage.renderFrame({songTime:.1+i/60,liveVocalRms:.25,liveVocalPitch:61,dt:1/60});
 assert(r.jaw.rotation.x>closed+.12,'voice jaw moves '+style);
 assert(r.expression.value.z>.5,'voice mouth shape responds '+style);
 console.log('PASS vocal articulation '+style+' '+r.jaw.rotation.x.toFixed(3));
}