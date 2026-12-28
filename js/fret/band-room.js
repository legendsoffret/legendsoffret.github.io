(function(){
  'use strict';
  const byId=id=>document.getElementById(id);
  const openButton=byId('btn-band-room');
  if(!openButton||!window.THREE||!window.StageBand||!window.Stage3D) return;
  const T=window.THREE, modal=byId('band-room'), host=byId('band-room-view'), slots=byId('band-room-roles');
  const styles={rock:'Low Saints',punk:'Riot Static',goth:'Veilburn',metal:'Ironwake'};
  const roles={lead:'Lead guitar',bass:'Bass guitar',voice:'Vocals',kit:'Drums'};
  const displayName=(style,role)=>style==='ivy'?'Ivy / Afterglow':style==='rock'&&role==='lead'?'Reeve':style==='punk'&&role==='bass'?'Mara':styles[style]+' / '+roles[role];
  let selected='lead', renderer, scene, camera, rig, frame=0, angle=.13, elevation=.08, dist=3.0, focus=1.0, prev=0, drag, observer, ruler;
  const selects={}, ivyOutfit=byId('ivy-outfit'), ivyRow=byId('ivy-outfit-row'), ivyAvailable=!!window.StageIvy&&/^https?:$/.test(location.protocol);
  let ivyPreview=null, previewId=0;
  const wardrobe=window.IvyWardrobe, garmentFields={top:byId("ivy-top"),bottom:byId("ivy-bottom"),shoes:byId("ivy-shoes")};
  if(wardrobe){const original=ivyOutfit.value;ivyOutfit.replaceChildren(...wardrobe.rows.map(r=>new Option(r.key,r.key)));ivyOutfit.value=wardrobe.isValid(original)?original:wardrobe.rows[0].key;}
  function syncGarments(note=""){
    if(!wardrobe)return;
    const current=wardrobe.row(ivyOutfit.value);
    for(const [field,select] of Object.entries(garmentFields)){
      if(!select)continue;const options=wardrobe.choices(current.key,field);
      select.replaceChildren(...options.map(x=>new Option(x.label,x.id)));select.value=current[field];select.disabled=options.length<2;
    }
    const fit=byId("ivy-outfit-fit");if(fit)fit.textContent=note||"Compatible fits only. More footwear and layers will follow after validation.";
  }
  for(const [field,select] of Object.entries(garmentFields))select?.addEventListener("change",()=>{
    const previous=wardrobe.row(ivyOutfit.value),next=wardrobe.choose(previous.key,field,select.value);
    ivyOutfit.value=next.key;syncGarments(field==="shoes"||previous.shoes===next.shoes?"":"Footwear adjusted to the verified fit.");show("lead");
  });
  let saved=Stage3D.getCustomBand();
  for(const [role,label] of Object.entries(roles)){
    const row=document.createElement('div');row.className='band-room-slot';
    const id='band-room-'+role, lab=document.createElement('label');lab.htmlFor=id;lab.textContent=label.toUpperCase();
    const inspect=document.createElement('button');inspect.type='button';inspect.className='gh-small-btn';inspect.textContent='VIEW';inspect.addEventListener('click',()=>show(role));
    const select=document.createElement('select');select.id=id;select.className='gh-select';
    for(const style of Object.keys(styles)) select.add(new Option(displayName(style,role),style));
    if(role==='lead'&&ivyAvailable)select.add(new Option('Ivy / Afterglow','ivy'));select.value=saved.cast[role]==='ivy'&&!ivyAvailable?'rock':saved.cast[role]||'rock';select.addEventListener('change',()=>show(role));
    selects[role]=select;row.append(lab,inspect,select);slots.append(row);
  }
  byId('band-room-name').value=saved.name;ivyOutfit.value=saved.ivyOutfit||'retro';syncGarments();
  byId('band-room-preset').addEventListener('change',e=>{for(const r in selects)selects[r].value=e.target.value;show(selected);});
  function disposeRig(){if(ivyPreview){StageIvy.disposePreview(ivyPreview);ivyPreview=null;}if(!rig)return;scene.remove(rig.root);rig.mesh.geometry.dispose();rig.mesh.skeleton.dispose();for(const m of rig.mesh.material){m.map?.dispose();m.dispose();}rig=null;}
  function resize(){if(!renderer||!host.clientWidth||!host.clientHeight)return;renderer.setSize(host.clientWidth,host.clientHeight,false);camera.aspect=host.clientWidth/host.clientHeight;camera.updateProjectionMatrix();}
  function reset(){angle=.13;elevation=.07;dist=3.0;focus=1.0;}
  async function show(role){selected=role;const style=selects[role].value, id=++previewId;
    ivyRow.hidden=selects.lead.value!=='ivy'; if(ivyRow.hidden)ivyRow.style.display='none';else ivyRow.style.removeProperty('display');
    byId('band-room-character').textContent=displayName(style,role);
    if(!scene)return;disposeRig();
    if(style==='ivy'){
      byId('band-room-status').textContent='Loading Ivy outfit...';
      try{
        const result=await StageIvy.preview(ivyOutfit.value);
        if(id!==previewId||!scene){StageIvy.disposePreview(result.scene);return;}
        ivyPreview=result.scene;
        const bounds=new T.Box3().setFromObject(ivyPreview), size=bounds.getSize(new T.Vector3()), center=bounds.getCenter(new T.Vector3());
        if(!Number.isFinite(size.y)||size.y<=.01)throw Error('Invalid character bounds');
        const scale=1.83/size.y;ivyPreview.scale.setScalar(scale);ivyPreview.position.set(-center.x*scale,0,-center.z*scale);
        ivyPreview.updateMatrixWorld(true);
        // Use the actual opaque footwear sole rather than hidden body
        // masks or hair bounds; the platform top is exactly y=0.
        const sole=new T.Box3();
        ivyPreview.traverse(o=>{if(o.isMesh&&/boot|shoe|heel|footwear/i.test(o.name)){o.geometry.computeBoundingBox();sole.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));}});
        ivyPreview.position.y=sole.isEmpty()?-bounds.min.y*scale:-sole.min.y;
        ivyPreview.traverse(o=>{if(o.isSkinnedMesh){o.frustumCulled=false;o.castShadow=true;}});scene.add(ivyPreview);
        byId('band-room-status').textContent='Ivy ready. Rotate or choose another outfit.';
      }catch(error){if(id===previewId){disposeRig();byId('band-room-status').textContent='Ivy preview failed: '+error.message;}}
      return;
    }
    rig=StageBand.create(role,ruler,style,false);rig.mesh.castShadow=true;scene.add(rig.root);
  }
  ivyOutfit.addEventListener('change',()=>show('lead'));
  function tick(now){if(!renderer)return;frame=requestAnimationFrame(tick);
    const dt=Math.min(.05,Math.max(0,(now-prev)/1000||.016));prev=now;
    if(rig)StageBand.inspect(rig,now/1000,dt);
    camera.position.set(Math.sin(angle)*Math.cos(elevation)*dist,focus+Math.sin(elevation)*dist,Math.cos(angle)*Math.cos(elevation)*dist);camera.lookAt(0,focus,0);
    renderer.render(scene,camera);
  }
  function start(){
    modal.classList.remove('hidden');openButton.setAttribute('aria-expanded','true');
    saved=Stage3D.getCustomBand();byId('band-room-name').value=saved.name;ivyOutfit.value=saved.ivyOutfit||'retro';syncGarments();
    for(const r in selects)selects[r].value=saved.cast[r]==='ivy'&&!ivyAvailable?'rock':saved.cast[r]||'rock';
    try{
      renderer=new T.WebGLRenderer({antialias:true,alpha:false});renderer.outputEncoding=T.sRGBEncoding;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.92;renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.setPixelRatio(Math.min(1.7,devicePixelRatio||1));host.replaceChildren(renderer.domElement);
      scene=new T.Scene();scene.background=new T.Color('#24212a');camera=new T.PerspectiveCamera(42,1,.05,30);
      scene.add(new T.HemisphereLight(0xfff0de,0x6a677f,1.05));const key=new T.DirectionalLight(0xffe6d0,1.5);key.position.set(2,4,4);key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.camera.left=key.shadow.camera.bottom=-2;key.shadow.camera.right=key.shadow.camera.top=2;key.shadow.normalBias=.018;key.shadow.bias=-.0002;scene.add(key);
      const rim=new T.DirectionalLight(0x9fbaff,.72);rim.position.set(-2,3,-4);scene.add(rim);
      const platform=new T.Mesh(new T.CylinderGeometry(.68,.74,.08,64),new T.MeshStandardMaterial({color:0x38323b,roughness:.8}));platform.position.y=-.04;platform.receiveShadow=true;scene.add(platform);
      ruler=new T.DataTexture(new Uint8Array([75,155,220,255]),4,1,T.LuminanceFormat);ruler.minFilter=ruler.magFilter=T.NearestFilter;ruler.needsUpdate=true;
      reset();show(selected);observer=new ResizeObserver(resize);observer.observe(host);resize();prev=performance.now();frame=requestAnimationFrame(tick);host.focus();
    }catch(error){byId('band-room-status').textContent='3D preview unavailable: '+error.message+' — lineup selection still works.';if(renderer)renderer.dispose();renderer=null;}
  }
  function close(){++previewId;cancelAnimationFrame(frame);observer?.disconnect();if(renderer){disposeRig();scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material&&!Array.isArray(o.material))o.material.dispose();});ruler.dispose();renderer.dispose();renderer.forceContextLoss();}renderer=scene=camera=null;host.replaceChildren();modal.classList.add('hidden');openButton.setAttribute('aria-expanded','false');openButton.focus();}
  host.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY};host.setPointerCapture(e.pointerId)});
  host.addEventListener('pointermove',e=>{if(!drag)return;angle-=(e.clientX-drag.x)*.012;elevation=Math.max(-.32,Math.min(.6,elevation+(e.clientY-drag.y)*.007));drag={x:e.clientX,y:e.clientY}});
  host.addEventListener('pointerup',()=>drag=null);host.addEventListener('pointercancel',()=>drag=null);
  host.addEventListener('wheel',e=>{e.preventDefault();dist=Math.max(.56,Math.min(5,dist*Math.exp(e.deltaY*.001)))},{passive:false});
  host.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){angle+=e.key==='ArrowLeft'?.15:-.15;e.preventDefault();}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!modal.classList.contains('hidden')){e.stopImmediatePropagation();close();}},true);
  byId('band-room-reset').addEventListener('click',reset);byId('band-room-face').addEventListener('click',()=>{focus=1.62;dist=.83;angle=0;elevation=.03;});byId('band-room-body').addEventListener('click',reset);
  byId('band-room-save').addEventListener('click',()=>{const cast=Object.fromEntries(Object.entries(selects).map(([role,select])=>[role,select.value]));if(Stage3D.setCustomBand(byId('band-room-name').value,cast,ivyOutfit.value)){byId('band-room-status').textContent='Lineup saved. Your next 3D stage uses these performers (guest override still applies).';} });
  openButton.addEventListener('click',start);byId('band-room-close').addEventListener('click',close);
})();
