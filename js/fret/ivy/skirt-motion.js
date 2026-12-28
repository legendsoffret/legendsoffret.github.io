
/* Private stage-only pinned pleated skirt secondary motion. Exact native shape gate.
   No topology, UV/material, underlying body or rest silhouette changes. */
(function(){'use strict';const T=THREE;let enabled=true;
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
function hash(p){let h=2166136261,b=new Uint8Array(p.array.buffer,p.array.byteOffset,p.array.byteLength);for(const n of b)h=Math.imul(h^n,16777619)>>>0;return h;}
function bind(a){const o=a.model.getObjectByName('SF_StageForgeOriginalPleatedSkaterSkirt'),p=o?.geometry?.attributes?.position,n=o?.geometry?.attributes?.normal,skin=a.model.getObjectByName('base001_10')?.geometry?.attributes?.position;
 if(!o?.isSkinnedMesh||p.count!==3025||!n||hash(p)!==0x72f8770e||skin?.count!==4220||hash(skin)!==0x93a0c6bc)return false;
 const base=p.array.slice(),normal=n.array.slice(),weights=new Float32Array(p.count),radial=new Float32Array(p.count*2),idx=o.skeleton.bones.indexOf(a.b.pelvis);if(idx<0)return false;
 // Every duplicate-position seam receives the identical analytic offset.
 for(let i=0;i<p.count;i++){const j=i*3,radX=base[j],radZ=base[j+2]-.045,len=Math.hypot(radX,radZ);const t=clamp((.947-base[j+1])/(.947-.835),0,1);weights[i]=t*t*(3-2*t);radial[i*2]=radX/Math.max(len,1e-8);radial[i*2+1]=radZ/Math.max(len,1e-8);}
 o.geometry.computeVertexNormals();const geometric=n.array.slice();n.array.set(normal);n.needsUpdate=true;
 return {o,base,normal,geometric,weights,radial,last:new T.Vector3(),now:new T.Vector3(),lastQ:new T.Quaternion(),nowQ:new T.Quaternion(),restQ:new T.Quaternion().setFromRotationMatrix(o.skeleton.boneInverses[idx].clone().invert()),vel:new T.Vector3(),prevVel:new T.Vector3(),lag:new T.Vector3(),lagV:new T.Vector3(),yaw:0,yawV:0,prevTime:null,first:true,active:false,stats:null};
}
function reset(f){f.lag.set(0,0,0);f.lagV.set(0,0,0);f.vel.set(0,0,0);f.prevVel.set(0,0,0);f.yaw=f.yawV=0;}
function restore(a){let f=a?.skirtMotion;if(!f)return;const p=f.o.geometry.attributes.position,n=f.o.geometry.attributes.normal;p.array.set(f.base);n.array.set(f.normal);p.needsUpdate=n.needsUpdate=true;reset(f);f.active=false;f.first=true;f.prevTime=null;f.stats=null;}
function update(a,r,dt){if(!enabled){if(a.skirtMotion?.active)restore(a);return;}if(a.skirtMotion===undefined)a.skirtMotion=bind(a);let f=a.skirtMotion;if(!f)return;
 const time=r.stagePoseTime;if(!f.first&&Number.isFinite(time)&&Number.isFinite(f.prevTime)&&Math.abs(time-f.prevTime)<1e-8)return;
 a.b.pelvis.getWorldPosition(f.now);a.b.pelvis.getWorldQuaternion(f.nowQ);const elapsed=Number.isFinite(time)&&Number.isFinite(f.prevTime)?time-f.prevTime:dt;const inv=f.nowQ.clone().invert(),worldToRest=f.restQ.clone().multiply(inv),rel=inv.clone().multiply(f.lastQ),delta=f.now.clone().sub(f.last),jump=f.first||elapsed<=0||elapsed>.18||delta.lengthSq()>.02||Math.abs(rel.w)<.88;
 f.last.copy(f.now);f.lastQ.copy(f.nowQ);f.prevTime=time;f.first=false;const hdt=clamp(elapsed||dt||.033,.001,.1);
 let target=new T.Vector3(),targetYaw=0;if(jump){reset(f);}else{let v=delta.multiplyScalar(1/hdt).applyQuaternion(worldToRest);v.y=0;f.vel.copy(v);let accel=v.clone().sub(f.prevVel).multiplyScalar(1/hdt);f.prevVel.copy(v);target.copy(v).multiplyScalar(-.028).addScaledVector(accel,-.0010);target.y=0;if(target.length()>.009)target.setLength(.009);let dir=rel.w<0?-1:1,axis=new T.Vector3(rel.x,rel.y,rel.z).multiplyScalar(dir*2/hdt).applyQuaternion(f.restQ);targetYaw=clamp(-axis.y*.003,-.003,.003);}
 // Critically damped-ish low-frequency response to real pelvis motion, not independent beat bobbing.
 const steps=Math.ceil(hdt*120),h=hdt/steps,omega=17,drag=2*.76*omega;for(let i=0;i<steps;i++){f.lagV.addScaledVector(target.clone().sub(f.lag),omega*omega*h).multiplyScalar(Math.exp(-drag*h));f.lag.addScaledVector(f.lagV,h);f.yawV+=(targetYaw-f.yaw)*omega*omega*h;f.yawV*=Math.exp(-drag*h);f.yaw+=f.yawV*h;}if(f.lag.length()>.010)f.lag.setLength(.010);f.yaw=clamp(f.yaw,-.003,.003);
 const p=f.o.geometry.attributes.position,n=f.o.geometry.attributes.normal,arr=p.array;let max=0,moved=0;for(let i=0;i<p.count;i++){const j=i*3,w=f.weights[i];if(w<=0)continue;const rx=f.radial[i*2],rz=f.radial[i*2+1],tx=-rz,tz=rx,rad=Math.max(0,f.lag.x*rx+f.lag.z*rz),tan=.28*(f.lag.x*tx+f.lag.z*tz)+f.yaw;let dx=w*(rx*rad+tx*tan),dz=w*(rz*rad+tz*tan),dy=w*.17*rad;const length=Math.hypot(dx,dy,dz);if(length>.0085){const s=.0085/length;dx*=s;dy*=s;dz*=s;}arr[j]=f.base[j]+dx;arr[j+1]=f.base[j+1]+dy;arr[j+2]=f.base[j+2]+dz;if(length>1e-6)moved++;max=Math.max(max,Math.hypot(dx,dy,dz));}
 p.needsUpdate=true;f.o.geometry.computeVertexNormals();const v=new T.Vector3();for(let i=0;i<p.count;i++){const j=i*3;if(!f.weights[i]){n.array.set(f.normal.subarray(j,j+3),j);continue;}v.set(f.normal[j]+n.array[j]-f.geometric[j],f.normal[j+1]+n.array[j+1]-f.geometric[j+1],f.normal[j+2]+n.array[j+2]-f.geometric[j+2]).normalize();v.toArray(n.array,j);}n.needsUpdate=true;f.active=true;f.stats={moved,maxMove:max,waistDrift:0,reset:jump,lag:f.lag.length(),yaw:f.yaw};
}
window.StageSkirtMotion={update,restore,setEnabled(v,a){enabled=!!v;if(!enabled&&a)restore(a);},getEnabled:()=>enabled};})();

