
/* Private stage-only wallet chain sway. J4 fitted model stays unchanged.
   Two original metal chains share the belt attachment rings; no skin/jeans edits.
   Small beat-lagged movement with distance constraints, fixed attachment region,
   and rigid whole-link transforms. No claim of full cloth/chain collision dynamics. */
(function(){
'use strict';
const T=THREE;
const models=new WeakMap();
function init(a){
 const chains=[];
 for(let n=0;n<2;n++){
  const o=a.model.getObjectByName('SF_StageForgeRetroWalletChain'+n);if(!o?.isSkinnedMesh)return null;
  const g=o.geometry,p=g.attributes.position,normal=g.attributes.normal,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
  if(p.count%50!==0||!si||!sw||!normal)return null;
  const pelvis=o.skeleton.bones.findIndex(b=>b.name==='pelvis');
  if(pelvis<0)return null;
  for(let i=0;i<p.count;i++)if(si.array[i*4]!==pelvis||Math.abs(sw.array[i*4]-1)>1e-6)return null;
  // J4 specifically removed two duplicated anchor links from the longer strand.
  if(n===1&&g.index.count!==5100*3)return null;
  const count=p.count/50,centers=[],directions=[],radials=[],weights=[],lengths=[];
  const base=p.array.slice(),baseN=normal.array.slice();
  for(let k=0;k<count;k++){
   let c=new T.Vector3();for(let i=k*50;i<(k+1)*50;i++)c.add(new T.Vector3().fromBufferAttribute(p,i));
   centers.push(c.multiplyScalar(1/50));const u=k/(count-1);weights.push(T.MathUtils.smoothstep(u,.12,.28)*(1-T.MathUtils.smoothstep(u,.72,.88)));
  }
  for(let k=0;k<count;k++){
   directions.push(centers[Math.min(k+1,count-1)].clone().sub(centers[Math.max(k-1,0)]).normalize());const c=centers[k];radials.push(new T.Vector3(c.x,0,c.z-.025).normalize());if(k)lengths.push(c.distanceTo(centers[k-1]));
  }
  chains.push({o,p,normal,base,baseN,centers,directions,radials,weights,lengths,positions:centers.map(c=>c.clone()),index:n});
 }
 const state={chains,stats:null};models.set(a,state);return state;
}
function update(a,r){
 let s=models.get(a);if(s===undefined){s=init(a);models.set(a,s);}if(!s)return;
 const beat=Number.isFinite(r.stagePoseBeat)?r.stagePoseBeat:0;
 const time=Number.isFinite(r.stagePoseTime)?r.stagePoseTime:0;
 const energy=T.MathUtils.clamp(r.energy||0,0,1);
 let peak=0,maxSpacing=0,anchorError=0;
 const delta=new T.Vector3(),v=new T.Vector3(),norm=new T.Vector3(),q=new T.Quaternion(),tang=new T.Vector3();
 for(const c of s.chains){
  const n=c.centers.length;
  // Positive outward clearance and a gentle trailing vertical bounce.
  // Distinct phase reflects differing chain lengths, not random jitter.
  const phase=beat*Math.PI*.5-(c.index?.95:.63);
  const amplitude=(.0011+.0017*energy)*(.5+.5*Math.sin(phase));
  const vertical=.00065*Math.sin(phase-.85)*(0.4+energy*.6);
  for(let k=0;k<n;k++){
   const w=c.weights[k];c.positions[k].copy(c.centers[k]).addScaledVector(c.radials[k],amplitude*w);c.positions[k].y+=vertical*w;
  }
  // Iterative distance constraint, fixed first/last attachment region.
  // Uses deterministic song time; repeated seek does not accumulate drift.
  for(let it=0;it<10;it++){
   const start=it%2? n-2:0,finish=it%2?-1:n-1,step=it%2?-1:1;
   for(let k=start;k!==finish;k+=step){
    const l=k+1,u=c.weights[k],w=c.weights[l];if(u+w<1e-8)continue;
    delta.copy(c.positions[l]).sub(c.positions[k]);const len=delta.length();if(len<1e-9)continue;
    delta.multiplyScalar((len-c.lengths[k])/len);
    c.positions[k].addScaledVector(delta,u/(u+w));c.positions[l].addScaledVector(delta,-w/(u+w));
   }
  }
  for(let k=0;k<n;k++){
   const center=c.positions[k],baseCenter=c.centers[k];
   peak=Math.max(peak,center.distanceTo(baseCenter));if(!c.weights[k])anchorError=Math.max(anchorError,center.distanceTo(baseCenter));
   if(k)maxSpacing=Math.max(maxSpacing,Math.abs(center.distanceTo(c.positions[k-1])-c.lengths[k-1]));
   if(c.weights[k]===0&&c.weights[Math.max(k-1,0)]===0&&c.weights[Math.min(k+1,n-1)]===0){
    for(let i=k*50;i<(k+1)*50;i++){c.p.setXYZ(i,c.base[3*i],c.base[3*i+1],c.base[3*i+2]);c.normal.setXYZ(i,c.baseN[3*i],c.baseN[3*i+1],c.baseN[3*i+2]);}continue;
   }
   tang.copy(c.positions[Math.min(k+1,n-1)]).sub(c.positions[Math.max(k-1,0)]).normalize();q.setFromUnitVectors(c.directions[k],tang);
   for(let i=k*50;i<(k+1)*50;i++){
    v.fromArray(c.base,3*i).sub(baseCenter).applyQuaternion(q).add(center);norm.fromArray(c.baseN,3*i).applyQuaternion(q);
    c.p.setXYZ(i,v.x,v.y,v.z);c.normal.setXYZ(i,norm.x,norm.y,norm.z);
   }
  }
  c.p.needsUpdate=true;c.normal.needsUpdate=true;
 }
 s.stats={time,peak,maxSpacing,anchorError}; 
}
function restore(a){const s=models.get(a);if(!s)return;for(const c of s.chains){c.p.array.set(c.base);c.normal.array.set(c.baseN);c.p.needsUpdate=true;c.normal.needsUpdate=true;}models.delete(a);}
window.StageWalletChain={update,restore,inspect:a=>models.get(a)?.stats||null};
})();

