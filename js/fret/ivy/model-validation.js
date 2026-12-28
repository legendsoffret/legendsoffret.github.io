
/* StageForge -> Legends of Fret private, local-only GLB validation.
   Never passes unvalidated external asset URLs to GLTFLoader. */
(function(){
'use strict';
const ROOT='Root', parent={pelvis:ROOT,spine_01:'pelvis',spine_02:'spine_01',spine_03:'spine_02',neck_01:'spine_03',head:'neck_01'};
for(const s of ['l','r']){
 parent['clavicle_'+s]='spine_03';parent['upperarm_'+s]='clavicle_'+s;parent['lowerarm_'+s]='upperarm_'+s;parent['hand_'+s]='lowerarm_'+s;
 for(const f of ['index','middle','ring','pinky','thumb'])for(let i=1;i<=3;i++)parent[f+'_0'+i+'_'+s]=i===1?'hand_'+s:f+'_0'+(i-1)+'_'+s;
 parent['thigh_'+s]='pelvis';parent['calf_'+s]='thigh_'+s;parent['foot_'+s]='calf_'+s;parent['ball_'+s]='foot_'+s;
}
const joints=[ROOT,...Object.keys(parent)], required=new Set(joints), MAX_BYTES=128*1024*1024;
const err=msg=>{throw new Error(msg);};
const finite=v=>Array.isArray(v)&&v.every(Number.isFinite);
function verifyGLB(bytes){
 if(!(bytes instanceof ArrayBuffer)) err('Expected a local GLB file.');
 if(bytes.byteLength<20||bytes.byteLength>MAX_BYTES)err('GLB must be between 20 bytes and 128 MiB.');
 const v=new DataView(bytes);
 if(v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==bytes.byteLength)err('Invalid glTF 2.0 binary (.glb) header.');
 let off=12,json=null,bin=0;
 while(off<bytes.byteLength){
  if(off+8>bytes.byteLength)err('Truncated GLB chunk.');
  const size=v.getUint32(off,true), type=v.getUint32(off+4,true);off+=8;
  if(size%4||off+size>bytes.byteLength)err('Invalid GLB chunk length.');
  if(type===0x4e4f534a){
   if(json||off!==20||size>16*1024*1024)err('Invalid GLB JSON chunk.');
   try{json=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,off,size)).replace(/\0+$/,''));}catch(_){err('GLB contains invalid JSON.');}
  }else if(type===0x004e4942){if(bin)err('More than one binary GLB chunk.');bin=size;}
  else err('Unsupported GLB chunk type.');
  off+=size;
 }
 if(!json||json.asset?.version!=='2.0')err('This preview supports glTF 2.0 GLB exports only.');
 if(json.extensionsRequired?.length)err('Compressed/extension-dependent GLB not supported. Export StageForge as regular embedded GLB.');
 // No remote URL, file URL or relative external buffer/image: never request
 // resources beyond the selected file. Embedded data URLs are self-contained.
 const localURI=u=>typeof u==='string'&&u.startsWith('data:');
 for(const b of json.buffers||[])if(b.uri!==undefined&&!localURI(b.uri))err('External buffer URL rejected. Export an embedded GLB.');
 for(const im of json.images||[])if(im.uri!==undefined&&!localURI(im.uri))err('External image URL rejected. Export an embedded GLB.');
 // The standard exporter packs every texture as binary bufferView. Reject
 // unrecognized extensions which could carry additional resource URLs.
 const safeExt=new Set(['KHR_materials_unlit','KHR_texture_transform','KHR_materials_pbrSpecularGlossiness','KHR_materials_clearcoat','KHR_materials_transmission','KHR_materials_ior','KHR_materials_specular','KHR_materials_sheen','KHR_materials_emissive_strength']);
 for(const e of json.extensionsUsed||[]) if(!safeExt.has(e))err('Unsupported GLB extension: '+e);
 if(!Array.isArray(json.nodes)||!Array.isArray(json.skins)||!json.skins.length||!Array.isArray(json.meshes)||json.nodes.length>2000||json.meshes.length>500)err('Missing compatible skinned character or model too complex.');
 const names=new Map(), parents=new Map();
 for(let i=0;i<json.nodes.length;i++){
  const n=json.nodes[i];
  if(required.has(n.name)){if(names.has(n.name))err('Rig contains duplicate joint: '+n.name);names.set(n.name,i);}
  for(const c of n.children||[]){if(!Number.isInteger(c)||c<0||c>=json.nodes.length||parents.has(c))err('Invalid GLB node hierarchy.');parents.set(c,i);}
  if(n.matrix&&!finite(n.matrix)||n.translation&&!finite(n.translation)||n.rotation&&!finite(n.rotation)||n.scale&&!finite(n.scale))err('GLB contains invalid node transform.');
 }
 for(const j of joints)if(!names.has(j))err('Incompatible StageForge rig: missing '+j+'. Expected the 53 original joint names.');
 for(const [j,p] of Object.entries(parent))if(parents.get(names.get(j))!==names.get(p))err('Incompatible StageForge rig hierarchy at '+j+'.');
 for(const s of json.skins){
  if(!Array.isArray(s.joints)||s.joints.length!==53||new Set(s.joints).size!==53||s.joints.some(i=>!required.has(json.nodes[i]?.name)))err('Incompatible rig: every skin must use the exact StageForge 53 joints.');
 }
 let skinned=0,verts=0;
 for(const n of json.nodes){
  if(n.mesh===undefined)continue;
  const mesh=json.meshes[n.mesh];if(!mesh||!Array.isArray(mesh.primitives))err('Malformed GLB mesh.');
  if(n.skin!==undefined){
   if(!json.skins[n.skin])err('Invalid skin reference.');skinned++;
   for(const p of mesh.primitives){
    if(p.mode!==undefined&&p.mode!==4)err('Only triangle skinned meshes are supported.');
    const a=p.attributes||{};if(a.POSITION===undefined||a.JOINTS_0===undefined||a.WEIGHTS_0===undefined)err('Skinned mesh is missing skin attributes.');
    const count=json.accessors?.[a.POSITION]?.count;if(!Number.isInteger(count)||count<=0)err('Invalid skinned position accessor.');verts+=count;
   }
  }else err('Non-skinned mesh nodes not supported: export the rigged StageForge character only.');
 }
 if(!skinned||verts>800000)err('Character geometry missing or above the private preview limit (800k skinned vertices).');
 for(const a of json.accessors||[])if(!Number.isInteger(a.count)||a.count<1||a.count>3000000)err('Invalid or excessively large accessor.');
 for(const bv of json.bufferViews||[]){const offset=bv.byteOffset||0;if(!Number.isInteger(offset)||offset<0||!Number.isInteger(bv.byteLength)||bv.byteLength<0)err('Invalid buffer view.');}
 return {joints:53,skinnedMeshes:skinned,vertices:verts};
}
function verifyScene(scene){
 const bones=new Map();let skinned=0;
 scene.updateMatrixWorld(true);
 scene.traverse(o=>{
  if(o.isBone&&required.has(o.name)){if(bones.has(o.name))err('Loaded rig duplicates '+o.name);bones.set(o.name,o);}
  if(o.isSkinnedMesh){
   skinned++;
   const b=o.skeleton?.bones||[];
   if(b.length!==53||new Set(b.map(x=>x.name)).size!==53||b.some(x=>!required.has(x.name)))err('Loaded skin is not compatible with StageForge.');
  }
 });
 if(!skinned||bones.size!==53)err('Loaded rig is missing required StageForge bones.');
 const T=window.THREE,p=n=>bones.get(n).getWorldPosition(new T.Vector3());
 for(const [j,b] of bones){
  if(!b.position.toArray().every(Number.isFinite)||!b.quaternion.toArray().every(Number.isFinite)||!b.scale.toArray().every(Number.isFinite))err('Invalid bone transform: '+j);
  if(b.scale.toArray().some(x=>Math.abs(x-1)>.05))err('Non-unit bone scales are unsupported. Export baked StageForge proportions.');
 }
 const hips=p('pelvis'),head=p('head');
 if(head.y<hips.y+.15||head.y>hips.y+1.5||hips.y<.2||hips.y>2.2)err('Rig proportions/orientation are outside expected StageForge Y-up scale.');
 for(const s of ['l','r']){
  if(p('foot_'+s).y>hips.y-.12)err('Rig foot is not below pelvis.');
  for(const a of [['upperarm','lowerarm'],['lowerarm','hand'],['thigh','calf'],['calf','foot']]){
   const len=p(a[0]+'_'+s).distanceTo(p(a[1]+'_'+s));if(len<.025||len>1.3)err('Unsupported limb length at '+a[0]+'_'+s+'.');
  }
 }
 return {bones:bones.size,skinnedMeshes:skinned};
}
// Three r128 samples base/normal/ORM through uv0; newest native StageForge
// materials consistently use UV1 on a few authored garments. For those only,
// swap the attribute references and map slot indices; BIN is byte-for-byte unchanged.
function normalizeLegacyUV(bytes){
 const v=new DataView(bytes),n=v.getUint32(12,true),j=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,n)).replace(/\0+$/,''));
 let count=0;function refs(o,out=[]){for(const [k,x] of Object.entries(o||{})){if(x&&typeof x==='object'){if(k.endsWith('Texture')&&Number.isInteger(x.index))out.push([k,x]);else refs(x,out);}}return out;}
 for(const [mi,m] of (j.materials||[]).entries()){
  const maps=refs(m);if(!maps.length)continue;
  const sets=new Set(maps.filter(([k])=>k!=='occlusionTexture').map(([,x])=>x.texCoord??0));
  if(!sets.has(1))continue;
  if(sets.size!==1||maps.some(([k,x])=>k==='occlusionTexture'||x.extensions?.KHR_texture_transform?.texCoord!==undefined))err('Mixed UV channels need a compatible StageForge export for this private renderer.');
  for(const mesh of j.meshes||[])for(const p of mesh.primitives||[])if(p.material===mi){
   const a=p.attributes;if(a.TEXCOORD_0===undefined||a.TEXCOORD_1===undefined)err('Missing UV channel for StageForge garment.');
   [a.TEXCOORD_0,a.TEXCOORD_1]=[a.TEXCOORD_1,a.TEXCOORD_0];count++;
  }
  for(const [,x] of maps)x.texCoord=0;
 }
 if(!count)return {bytes,uvRemaps:0};
 const enc=new TextEncoder().encode(JSON.stringify(j)),pad=(4-enc.length%4)%4,bin=new Uint8Array(bytes,20+n),out=new Uint8Array(20+enc.length+pad+bin.length),dv=new DataView(out.buffer);
 dv.setUint32(0,0x46546c67,true);dv.setUint32(4,2,true);dv.setUint32(8,out.length,true);dv.setUint32(12,enc.length+pad,true);dv.setUint32(16,0x4e4f534a,true);
 out.set(enc,20);out.fill(32,20+enc.length,20+enc.length+pad);out.set(bin,20+enc.length+pad);
 return {bytes:out.buffer,uvRemaps:count};
}
window.StageForgeImport={validateGLB:verifyGLB,validateScene:verifyScene,normalizeLegacyUV,expectedJoints:joints.slice(),MAX_BYTES};
})();


