/* ==========================================================================
   LEGENDS OF FRET / SONG — PS2 Guitar Hero I/II Style 3D Live Band Stage
   & Smart Multi-Track Concert Camera Director (Three.js r128, zero download)

   Visual Direction (Authentic Harmonix PS2 Era):
   - 4-band warm cel-rock toon shading + bold #050304 BackSide ink outlines
   - Procedural grunge CanvasTextures: scuffed stage planks, Rat Cellar brick
     wall + torn gig flyers, Marshall 4x12 weave & brass heads, winged-star
     22" kick drum skin, creased leather/denim & radial par-can lens flares
   - Sculpted V-taper comic-rock band (Lead Guitar Flying-V, Punk Frontman w/
     chrome Shure-55 boom mic, Drummer on full 7-piece riser kit, Goth Bassist)
   - Hard-cut beat-synced Camera Director driven by real MIDI/chart tracks
     (PART DRUMS, PART VOCALS, PART GUITAR, PART BASS, VENUE) + FFT fallback
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'webhero_stage3d_v2';
  const CAM_MODES_AUTO = ['STAGE', 'GUITAR', 'VOCALS', 'DRUMS', 'BASS', 'DUO', 'ARENA'];
  const CAM_CYCLE_ORDER = ['AUTO', 'GUITAR', 'VOCALS', 'DRUMS', 'BASS', 'SOLO', 'STAGE', 'DUO', 'ARENA'];

  const bands = { goth:'Veilburn', punk:'Riot Static', metal:'Ironwake', rock:'Low Saints' };
  let lineup = 'rock';
  let prefs = { enabled: false, dimPct: 28, band: 'auto', guest: 'off', cast: {}, customName: 'Custom band', ivyOutfit:'retro' };
  const guestModes = ['off','random','voice','lead'];
  let guestRole = null;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (saved.band === 'custom' || Object.prototype.hasOwnProperty.call(bands, saved.band)) prefs.band = saved.band;
      if (window.IvyWardrobe?.isValid(saved.ivyOutfit)||['retro','micro','cargo'].includes(saved.ivyOutfit))prefs.ivyOutfit=saved.ivyOutfit;
      if (saved.cast && typeof saved.cast === 'object') for (const role of ['lead','bass','voice','kit']) if (Object.prototype.hasOwnProperty.call(bands,saved.cast[role]) || role==='lead'&&saved.cast[role]==='ivy') prefs.cast[role]=saved.cast[role];
      if (typeof saved.customName === 'string') prefs.customName=saved.customName.trim().slice(0,40)||'Custom band';
      if (guestModes.includes(saved.guest)) prefs.guest = saved.guest;
      if (typeof saved.enabled === 'boolean') prefs.enabled = saved.enabled;
      if (typeof saved.dimPct === 'number' && Number.isFinite(saved.dimPct)) {
        prefs.dimPct = Math.max(0, Math.min(75, Math.round(saved.dimPct)));
      }
    }
  } catch (_) {}

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  const selector = document.getElementById('stage-lineup');
  if (selector) {
    selector.value = prefs.band;
    selector.addEventListener('change', () => {
      prefs.band = selector.value;
      savePrefs();
      selectBand(songData.genre);
    });
  }

  const guests = document.querySelectorAll?.('[data-stage-guest]') || [];
  function castGuest() {
    guestRole = prefs.guest==='off' ? null : prefs.guest;
    if(guestRole==='random') {
      const roll = Math.random();
      guestRole = roll<.125 ? 'voice' : roll<.25 ? 'lead' : null;
    }
  }
  function setGuestMode(mode) {
    if(!guestModes.includes(mode) || prefs.guest===mode) return;
    prefs.guest=mode;
    for(const input of guests) input.value=mode;
    savePrefs();
    castGuest();
    selectBand(songData.genre);
  }
  for(const input of guests) {
    input.value=prefs.guest;
    input.addEventListener('change',()=>setGuestMode(input.value));
  }
  if(prefs.guest!=='random') castGuest();

  function byGenre(genre) {
    if (/goth|dark[ -]?wave|industrial|post[ -]?punk|coldwave|deathrock|dark ambient/i.test(genre)) return 'goth';
    if (/metal|thrash|deathcore|grindcore|djent|doom|blackened/i.test(genre)) return 'metal';
    if (/punk|emo\b|ska\b|hardcore|pop|riot grrrl|new wave/i.test(genre)) return 'punk';
    return 'rock';
  }

  function roleStyle(role) {const style=prefs.band==='custom' ? prefs.cast[role]||lineup : lineup; return style==='ivy'?'goth':style;}
  function ivySelected(){return typeof location!=='undefined'&&/^https?:$/.test(location.protocol)&&prefs.band==='custom'&&prefs.cast.lead==='ivy'&&guestRole!=='lead';}
  let ivyLoading=null,ivyError=null;
  function syncIvy() {
    const ivy=window.StageIvy;
    if(!ivy)return Promise.resolve(false);
    if(!ivySelected()){ivy.detach();return Promise.resolve(false);}
    const outfit=prefs.ivyOutfit;
    if(ivy.getStatus().ready&&ivy.getStatus().source===outfit)return Promise.resolve(true);
    if(ivyLoading?.key===outfit)return ivyLoading.promise;
    ivyError=null;
    const promise=ivy.loadBundled(outfit).catch(e=>{if(prefs.ivyOutfit===outfit)ivyError=e.message;console.warn('Ivy model:',e.message);return false;}).finally(()=>{if(ivyLoading?.key===outfit)ivyLoading=null;});
    ivyLoading={key:outfit,promise};return promise;
  }
  function bandName() { return prefs.band==='custom' ? prefs.customName : bands[lineup]; }
  function setCustomBand(name,cast,outfit='retro') {
    const next={};
    for (const role of ['lead','bass','voice','kit']) if (Object.prototype.hasOwnProperty.call(bands,cast?.[role]) || role==='lead'&&cast?.[role]==='ivy') next[role]=cast[role]; else return false;
    prefs.cast=next; prefs.ivyOutfit=(window.IvyWardrobe?.isValid(outfit)||['retro','micro','cargo'].includes(outfit))?outfit:'retro'; prefs.customName=String(name||'Custom band').trim().slice(0,40)||'Custom band'; prefs.band='custom';
    if(selector) selector.value='custom'; savePrefs(); selectBand(songData.genre); return true;
  }
  function selectBand(genre) {
    songData.genre=genre;
    lineup=prefs.band==='auto'||prefs.band==='custom'?byGenre(genre):prefs.band;
    if(selector) selector.title='3D BAND / '+bandName().toUpperCase();
    syncIvy();
    if(!initialized || !prefs.enabled) return;
    // Keep the stage, gear and light rig. Release the previous four skins.
    for(const r of [guitarist,bassist,vocalist,drummer]) {
      const guest = r.role===guestRole;
      const style=roleStyle(r.role);
      if(r.style===style && r.guest===guest) continue;
      if(r===guitarist)window.StageIvy?.detach();
      const next=StageBand.create(r.role,toonGradMap,style,guest);
      r.root.remove(r.hips,r.mesh);
      r.mesh.geometry.dispose();
      r.mesh.skeleton.dispose();
      for(const m of r.mesh.material) {
        m.map.dispose();
        m.dispose();
      }
      r.root.add(next.hips,next.mesh);
      Object.assign(r,next,{root:r.root});
    }
    drummer.sticks[0].arm=drummer.right;
    drummer.sticks[1].arm=drummer.left;
    setFinish();
  }

  // Offset double cutaway. Keep the existing strings, nut, pickup
  // planes, controls, neck and their playing coordinates.
  function offsetGuitar(axe){
    const custom=new THREE.Group();
    axe.add(custom);
    const carve=(points,z,d,bevel,paint)=>{
      const s=new THREE.Shape();s.moveTo(...points[0]);
      for(const row of points.slice(1))row.length===6?s.bezierCurveTo(...row):s.lineTo(...row);
      s.closePath();
      return part(custom,new THREE.ExtrudeGeometry(s,{depth:d,bevelEnabled:bevel>0,bevelSegments:3,
        bevelSize:bevel,bevelThickness:bevel,curveSegments:12}),paint,0,0,z);
    };
    const contour=[[-.038,.217],[-.125,.134,-.103,.297,-.165,.282],
      [-.235,.262,-.143,.095,-.183,.013],[-.21,-.058,-.29,-.084,-.254,-.224],
      [-.228,-.347,-.083,-.368,.075,-.326],[.219,-.288,.274,-.173,.202,-.058],
      [.153,.018,.105,.032,.17,.159],[.192,.21,.139,.223,.114,.176],
      [.092,.126,.056,.11,.038,.203]];
    const cream=metal(0xffe6bc),ox=metal(0x801623),nickel=metal(0xc8b7a3),ebony=metal(0x20161a);
    carve(contour,-.033,.059,.009,ox);
    carve(contour,.034,.003,.002,cream);
    const inset=points=>points.map(row=>row.map((v,k)=>v*.979-(k%2?.001:0)));
    carve(inset(contour),.038,.003,.002,ox);
    carve([[-.036,.143],[-.127,.106,-.13,.205,-.158,.213],
      [-.121,.122,-.158,.01,-.139,-.043],[-.106,-.136,-.034,-.149,.048,-.132],
      [.112,-.121,.194,-.193,.177,-.138],[.151,-.022,.056,-.004,.04,.143]],.044,.004,.001,ebony);
    const head=[[-.035,1.04],[.035,1.04],[.041,1.104,.068,1.142,.052,1.176],
      [.044,1.197,.02,1.192,.006,1.217],[-.009,1.24,-.042,1.228,-.052,1.207],
      [-.071,1.174,-.038,1.12,-.035,1.04]];
    carve(head,-.009,.026,.004,ox);
    carve([[-.016,1.193],[.006,1.189],[-.009,1.165],[.013,1.17],[-.019,1.132],[-.009,1.156],[-.025,1.151]],.022,.002,0,cream);
    function cap(x,y,z,r,h,mat){
      part(custom,new THREE.CylinderGeometry(r,r,h,14),mat,x,y,z).rotation.x=Math.PI/2;
    }
    for(const s of [-1,1]) for(let i=0;i<3;i++)cap(.032*s,1.077+i*.046,.022,.008,.009,nickel);
    for(const y of [-.04,.08]){
      part(custom,new THREE.BoxGeometry(.091,.018,.003),nickel,0,y,.077);
      for(let j=0;j<6;j++)cap((j-2.5)*.014,y,.08,.003,.002,ebony);
    }
    for(const [x,y] of [[-.121,.091],[-.127,-.037],[.012,-.122],[.151,-.115],[.058,.044]])cap(x,y,.05,.004,.004,nickel);
    part(custom,new THREE.BoxGeometry(.121,.014,.017),nickel,0,-.158,.055);
    for(let i=0;i<6;i++)cap((i-2.5)*.014,-.158,.065,.003,.004,ebony);
    return custom;
  }

  // Scale of 0.99 scene units, or 34 inches at the rig's reference height.
  function buildFour(axe){
    const g=new THREE.Group();axe.add(g);
    const nickel=metal(0xbdb7a1),black=metal(0x17141c), wine=metal(0x463c52),maple=metal(0xc59365);
    const plate=(shape,z,depth,bevel,finish)=>part(g,new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelSegments:3,bevelThickness:bevel,bevelSize:bevel,curveSegments:12}),finish,0,0,z);
    const body=new THREE.Shape();
    body.moveTo(-.04,.154);
    body.bezierCurveTo(-.132,.119,-.075,.288,-.148,.286);
    body.bezierCurveTo(-.211,.277,-.126,.04,-.16,-.002);
    body.bezierCurveTo(-.269,-.142,-.204,-.283,-.026,-.283);
    body.bezierCurveTo(.137,-.283,.26,-.179,.171,-.043);
    body.bezierCurveTo(.094,.069,.212,.118,.141,.171);
    body.bezierCurveTo(.113,.195,.091,.088,.038,.127);
    body.lineTo(-.04,.154);
    plate(body,-.035,.068,.011,wine);
    const pick=new THREE.Shape();
    pick.moveTo(-.035,.136);pick.bezierCurveTo(-.127,.106,-.112,.223,-.137,.246);
    pick.bezierCurveTo(-.148,.134,-.067,.02,-.096,-.085);
    pick.bezierCurveTo(.071,-.065,.145,-.143,.127,-.043);
    pick.bezierCurveTo(.091,.057,.118,.07,.124,.116);
    pick.quadraticCurveTo(.087,.071,.036,.106);pick.lineTo(-.035,.136);
    plate(pick,.044,.002,.001,black);
    const box=(w,l,h,m,x,y,z)=>part(g,new THREE.BoxGeometry(w,l,h),m,x,y,z);
    box(.071,.737,.035,maple,0,.501,.021);
    box(.074,.737,.01,black,0,.501,.043);
    box(.071,.009,.012,nickel,0,.87,.051);
    const head=new THREE.Shape();
    head.moveTo(-.031,.862);head.lineTo(-.047,1.076);
    head.bezierCurveTo(-.058,1.135,.038,1.128,.045,1.086);
    head.bezierCurveTo(.059,1.032,-.004,1.023,.031,.862);
    head.closePath();plate(head,.007,.026,.004,maple);
    const fret=n=>-.12+.99*Math.pow(2,-n/12);
    for(let i=1;i<=20;i++){
      const y=fret(i);
      box(.075,.003,.004,nickel,0,y,.049);
      if([3,5,7,9,12,15,17,19].includes(i))for(const x of i===12?[-.016,.016]:[0])part(g,new THREE.CircleGeometry(.006,10),nickel,x,(y+fret(i-1))*.5,.049);
    }
    box(.019,.059,.034,black,-.059,.098,.064);
    const wire=new THREE.MeshBasicMaterial({color:0xe9ded2});
    box(.095,.051,.014,nickel,0,-.128,.056);
    for(const y of [.041,-.044]){
      box(.121,.037,.021,black,0,y,.056);
      for(let j=0;j<8;j++)part(g,new THREE.CircleGeometry(.0029,8),nickel,(j-3.5)*.011,y,.067);
    }
    for(let j=0;j<4;j++){
      const x=(j-1.5)*.018,py=.919+.053*j;
      box(.013,.029,.012,nickel,x,-.122,.069);
      const string=part(g,new THREE.PlaneGeometry(.0036-j*.00052,.99),wire,x,.375,.066);
      string.rotation.x=-.0182;
      part(g,new THREE.CircleGeometry(.01,10),nickel,-.028,py,.038);
      box(.034,.009,.012,nickel,-.055,py,.021);box(.015,.028,.009,nickel,-.078,py,.021);
      const tail=part(g,new THREE.PlaneGeometry(.0026,Math.hypot(py-.87,x+.028)),wire,(x-.028)*.5,(py+.87)*.5,.049);
      tail.rotation.z=Math.atan2(x+.028,py-.87);
    }
    for(let j=0;j<3;j++)part(g,new THREE.CylinderGeometry(.013,.015,.022,12),nickel,.116+j*.016,-.143+j*.039,.058).rotation.x=1.57;
    return g;
  }
  function setFinish() {
    const color={goth:0x5a092a,metal:0x2d303a,punk:0xba0847,rock:0x8c1210}[lineup];
    const axe=guitarist.axe;
    axe.wings.visible=lineup==='metal'||lineup==='rock';
    axe.carved.visible=!axe.wings.visible;
    axe.guard.scale.x=axe.wings.visible?1:.72;
    axe.carved.scale.set(.93,.88,1);
    axe.children.find(child=>child.userData.headstock).material.color.setHex(color).convertSRGBToLinear();
    axe.guard.material.color.setHex(lineup==='goth'?0x261926:lineup==='punk'?0xffdfb8:0xe9dabc).convertSRGBToLinear();
    for(const body of [axe.wings,axe.carved]) body.material.color.setHex(color).convertSRGBToLinear();
    const special=guitarist.id===14;
    if(special&&!axe.offsetBuild)axe.offsetBuild=offsetGuitar(axe);
    if(axe.offsetBuild)axe.offsetBuild.visible=special;
    if(special)axe.wings.visible=axe.carved.visible=false;
    axe.guard.visible=!special;
    axe.children.find(child=>child.userData.headstock).visible=!special;
    const bass=bassist.axe;
    if(bassist.id===4&&!bass.custom)bass.custom=buildFour(bass);
    if(bass.custom)for(const child of bass.children)child.visible=(child===bass.custom)===(bassist.id===4);
    bassist.axe.children[0].material.color.setHex(lineup==='punk'?0x073839:0x15111b).convertSRGBToLinear();
  }

  let initialized = false;
  let stageVisible = false;
  let canvasEl = null;
  let dimEl = null;

  let renderer = null;
  let scene = null;
  let camera = null;
  let toonGradMap = null;

  // Dynamic lights & stage mood
  let keyLight = null;
  let rimLeftLight = null;
  let rimRightLight = null;
  let drumSpotLight = null;
  let stageAmbient = null;
  const parBeams = [];
  const parFlares = [];
  const ampSpeakerMeshes = [];

  // Pre-allocated pyro particle system (4 front wedge fountains)
  const PYRO_COUNT = 220;
  let pyroPoints = null;
  let pyroPosArr = null;
  let pyroVelArr = null;
  let pyroLifeArr = null;
  let pyroColorArr = null;
  let pyroOriginIdx = 0;

  // Crowd instanced meshes
  let crowdHeads = null;
  let crowdTorsos = null;
  let crowdArmsL = null;
  let crowdArmsR = null;
  let crowdBaseData = [];
  const dummyObj = { obj: null };

  // Band rigs
  let guitarist = null;
  let vocalist = null;
  let drummer = null;
  let bassist = null;

  // Active song data & chart cursors
  let songData = {
    gameMode: 'fret',
    activeInstrument: 'guitar',
    guitarNotes: [],
    bassNotes: [],
    drumHits: [],
    vocalNotes: [],
    lyrics: [],
    beatLines: [],
    venueCuts: [],
    solos: []
  };
  let drumCursor = 0;
  let guitarCursor = 0;
  let bassCursor = 0;
  let venueCursor = 0;
  let lastBeatIndex = -1;
  let lastSongTime = -999;

  // Animation states (exponential decays)
  const anim = {
    kickPulse: 0,

    guitarTilt: 0,

    vocalOpen: 0, vocalRound: 0,
    vocalPitchNorm: 0.5,
    vocalActiveSmooth: 0,
    spWasActive: false,
    sparkBudget: 0,
    crowdLift: .95,
    spStartedAt: -999,
    beatPhase: 0,
    bpmEst: 124,
    lastVocalActiveAt: -10,
    vocalSilentBeforeEnter: true,
    camOverride: 'AUTO',
    currentCam: 'STAGE',
    camCutTime: -10,
    camCutClock: 0,
    camSeed: 0,
    lastCamRotateIdx: 0,
    wasSinging: false
  };

  let tmpColor = null;

  // Authentic PS2 Concert Camera Presets (Hard-Cut Framing)
  const CAM_PRESETS = {
    STAGE: {
      pos: [-1.42,1.69,5.73],
      look: [0,1.12,-0.75],
      fov: 41,
      swayX: 0.16,
      swayY: 0.08,
      dollyZ: -0.35,
      label: 'FULL BAND'
    },
    GUITAR: {
      pos: [2.55,1.31,2.01],
      look: [2.405,1.32,-0.07],
      fov: 36,
      swayX: 0.10,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'GUITAR'
    },
    SOLO: {
      pos: [2.73,1.21,1.50],
      look: [2.47,1.43,-0.04],
      fov: 38,
      swayX: 0.07,
      swayY: 0.04,
      dollyZ: -0.12,
      label: 'SOLO'
    },
    VOCALS: {
      pos: [0.94,1.65,2.28],
      look: [0.38,1.67,0.66],
      fov: 36,
      swayX: 0.09,
      swayY: 0.05,
      dollyZ: -0.18,
      label: 'VOCALS'
    },
    DUO: {
      pos: [0.8,1.3,3.54],
      look: [1.11,1.42,0.09],
      fov: 36,
      swayX: 0.12,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'DUO'
    },
    DRUMS: {
      pos: [.07,2.77,-1.25],
      look: [.37,1.54,-2.73],
      fov: 41,
      swayX: 0.11,
      swayY: 0.06,
      dollyZ: -0.22,
      label: 'DRUMS'
    },
    BASS: {
      pos: [-2.16,1.36,2.09],
      look: [-1.655,1.33,-0.09],
      fov: 36,
      swayX: 0.10,
      swayY: 0.06,
      dollyZ: -0.20,
      label: 'BASS'
    },
    ARENA: {
      pos: [3.77,2.76,6.12],
      look: [0,1.21,-0.85],
      fov: 43,
      swayX: 0.18,
      swayY: 0.09,
      dollyZ: -0.30,
      label: 'ARENA'
    }
  };

  /* ==================== PROCEDURAL PS2 GRUNGE TEXTURES ==================== */

  function makeToonRamp() {
    // 4-band crisp Harmonix PS2 warm rock shading ramp (no blurry modern PBR mush)
    const data = new Uint8Array([
      48, 38, 44, 255,
      108, 92, 92, 255,
      188, 174, 162, 255,
      255, 246, 232, 255
    ]);
    const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  function makeCanvasTex(sizeW, sizeH, drawFn, repeatX = 1, repeatY = 1) {
    const c = document.createElement('canvas');
    c.width = sizeW;
    c.height = sizeH;
    const g = c.getContext('2d');
    drawFn(g, sizeW, sizeH);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (repeatX !== 1 || repeatY !== 1) tex.repeat.set(repeatX, repeatY);
    tex.needsUpdate = true;
    return tex;
  }

  function createStageWoodTexture() {
    return makeCanvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#1b120e';
      g.fillRect(0, 0, w, h);
      const planks = 8;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        const y = i * ph;
        const shade = 26 + ((i * 17) % 14);
        g.fillStyle = `rgb(${shade + 10}, ${shade}, ${shade - 8})`;
        g.fillRect(0, y + 2, w, ph - 3);
        // Wood grain streaks
        for (let s = 0; s < 16; s++) {
          g.fillStyle = s % 2 ? 'rgba(0,0,0,0.18)' : 'rgba(130,85,48,0.08)';
          g.fillRect(0, y + 4 + ((s * 9) % (ph - 8)), w, 1 + (s % 2));
        }
        // Plank seam & rusted nails
        g.fillStyle = '#090605';
        g.fillRect(0, y, w, 3);
        const jointX = ((i * 137) % 380) + 40;
        g.fillRect(jointX, y, 3, ph);
        g.fillStyle = '#40342e';
        g.fillRect(jointX - 9, y + 10, 4, 4);
        g.fillRect(jointX - 9, y + ph - 14, 4, 4);
        g.fillRect(jointX + 7, y + 10, 4, 4);
        g.fillRect(jointX + 7, y + ph - 14, 4, 4);
      }
      // Boot scuffs & beer/stage grime
      for (let i = 0; i < 65; i++) {
        g.fillStyle = `rgba(0,0,0,${0.08 + Math.random() * 0.16})`;
        g.beginPath();
        g.ellipse(Math.random() * w, Math.random() * h, 10 + Math.random() * 35, 3 + Math.random() * 10, Math.random() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      // Subtle yellow-aged gaffer tape X mark
      g.strokeStyle = 'rgba(198,176,120,0.35)';
      g.lineWidth = 7;
      g.beginPath();
      g.moveTo(220, 220); g.lineTo(292, 292);
      g.moveTo(292, 220); g.lineTo(220, 292);
      g.stroke();
    }, 3, 2);
  }

  function createBrickWallTexture() {
    return makeCanvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#140b0a';
      g.fillRect(0, 0, w, h);
      const rows = 14;
      const cols = 6;
      const bh = h / rows;
      const bw = w / cols;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (bw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * bw + off;
          const y = r * bh;
          const red = 48 + ((r * 31 + c * 17) & 31);
          const gr = 18 + ((r * 13 + c * 11) & 15);
          const bl = 16 + ((r * 7 + c * 23) & 15);
          g.fillStyle = `rgb(${red},${gr},${bl})`;
          g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
          g.fillStyle = 'rgba(0,0,0,0.22)';
          g.fillRect(x + 2, y + bh - 8, bw - 4, 6);
        }
      }
      // Soot vignette grime
      const grd = g.createLinearGradient(0, 0, 0, h);
      grd.addColorStop(0, 'rgba(0,0,0,0.68)');
      grd.addColorStop(0.5, 'rgba(0,0,0,0.12)');
      grd.addColorStop(1, 'rgba(0,0,0,0.72)');
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      // Torn rock gig flyers taped to the brick
      const drawFlyer = (fx, fy, fw, fh, rot, bg, accent, text) => {
        g.save();
        g.translate(fx, fy);
        g.rotate(rot);
        g.fillStyle = bg;
        g.fillRect(0, 0, fw, fh);
        g.strokeStyle = '#080606';
        g.lineWidth = 3;
        g.strokeRect(2, 2, fw - 4, fh - 4);
        g.fillStyle = accent;
        g.fillRect(6, 6, fw - 12, 14);
        g.fillStyle = '#0c0909';
        g.font = 'bold 13px Impact, sans-serif';
        g.fillText(text, 8, 36);
        g.fillRect(8, 44, fw - 16, 4);
        g.fillRect(8, 53, fw - 26, 3);
        g.restore();
      };
      drawFlyer(62, 180, 68, 86, -0.09, '#b8a582', '#8f1111', 'TONIGHT');
      drawFlyer(388, 165, 74, 92, 0.11, '#c4b89c', '#181414', 'LOUD!');
      drawFlyer(148, 305, 62, 78, 0.05, '#992020', '#e8dcc0', 'ENCORE');
      drawFlyer(320, 320, 66, 80, -0.06, '#a89674', '#161212', 'LIVE');
    }, 2, 1);
  }

  function createBannerTexture() {
    return makeCanvasTex(512, 256, (g, w, h) => {
      g.fillStyle = '#110c0b';
      g.fillRect(0, 0, w, h);
      // Distressed crimson diagonal slashes
      g.fillStyle = '#6c1010';
      g.beginPath();
      g.moveTo(0, 30); g.lineTo(w, 0); g.lineTo(w, 55); g.lineTo(0, 88);
      g.closePath();
      g.fill();
      g.beginPath();
      g.moveTo(0, h - 55); g.lineTo(w, h - 90); g.lineTo(w, h - 25); g.lineTo(0, h - 10);
      g.closePath();
      g.fill();
      // Gold distressed border
      g.strokeStyle = '#c49b46';
      g.lineWidth = 6;
      g.strokeRect(12, 12, w - 24, h - 24);
      // Central winged star emblem
      g.fillStyle = '#d8ab4e';
      g.beginPath();
      const cx = w * 0.5, cy = h * 0.44;
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI / 5) * i - Math.PI / 2;
        const r = i % 2 === 0 ? 52 : 22;
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.strokeStyle = '#090606';
      g.lineWidth = 4;
      g.stroke();
      // Stencil wordmark
      g.fillStyle = '#ece0c8';
      g.font = 'bold 46px Impact, Georgia, serif';
      g.textAlign = 'center';
      g.fillText('LEGENDS', cx, h - 38);
      // Grit scratches
      for (let i = 0; i < 180; i++) {
        g.fillStyle = `rgba(0,0,0,${0.12 + Math.random() * 0.25})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 14, 1 + Math.random() * 2);
      }
    });
  }

  function createMarshallCabTexture() {
    return makeCanvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#141110';
      g.fillRect(0, 0, w, h);
      // Woven basketweave grill
      g.strokeStyle = '#2c2520';
      g.lineWidth = 2;
      for (let y = 0; y < h; y += 6) {
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      for (let x = 0; x < w; x += 6) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
      }
      // 4x12 speaker cone shadows behind cloth
      const centers = [[70, 72], [186, 72], [70, 184], [186, 184]];
      for (const [cx, cy] of centers) {
        const rg = g.createRadialGradient(cx, cy, 8, cx, cy, 48);
        rg.addColorStop(0, 'rgba(0,0,0,0.72)');
        rg.addColorStop(0.5, 'rgba(0,0,0,0.34)');
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg;
        g.beginPath(); g.arc(cx, cy, 48, 0, Math.PI * 2); g.fill();
      }
      // Iconic gold piping frame
      g.strokeStyle = '#d4a644';
      g.lineWidth = 6;
      g.strokeRect(8, 8, w - 16, h - 16);
      // White script plaque
      g.fillStyle = '#ece0c8';
      g.font = 'italic bold 28px Georgia, serif';
      g.textAlign = 'center';
      g.shadowColor = '#000';
      g.shadowBlur = 4;
      g.fillText('M-STACK', w / 2, 136);
    });
  }

  function createMarshallHeadTexture() {
    return makeCanvasTex(256, 96, (g, w, h) => {
      g.fillStyle = '#120f0e';
      g.fillRect(0, 0, w, h);
      // Brushed brass faceplate
      const bg = g.createLinearGradient(0, 50, 0, 88);
      bg.addColorStop(0, '#e0b85c');
      bg.addColorStop(0.5, '#b88d32');
      bg.addColorStop(1, '#7a5a18');
      g.fillStyle = bg;
      g.fillRect(10, 52, w - 20, 34);
      g.strokeStyle = '#090706';
      g.lineWidth = 3;
      g.strokeRect(10, 52, w - 20, 34);
      // Knobs + glowing red jewel lamp
      for (let i = 0; i < 8; i++) {
        const kx = 26 + i * 24;
        g.fillStyle = '#121010';
        g.beginPath(); g.arc(kx, 69, 8, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#f2d98a';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(kx, 69); g.lineTo(kx + 4, 63); g.stroke();
      }
      g.fillStyle = '#ff2a1f';
      g.beginPath(); g.arc(226, 69, 7, 0, Math.PI * 2); g.fill();
      // Script badge on top tolex
      g.fillStyle = '#f0e5cc';
      g.font = 'italic bold 26px Georgia, serif';
      g.textAlign = 'center';
      g.fillText('OVERDRIVE', w / 2, 34);
    });
  }

  function createKickDrumSkinTexture() {
    return makeCanvasTex(256, 256, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 18, cx, cy, 128);
      rg.addColorStop(0, '#efe2c6');
      rg.addColorStop(0.75, '#cbb68e');
      rg.addColorStop(1, '#614d33');
      g.fillStyle = rg;
      g.beginPath(); g.arc(cx, cy, 126, 0, Math.PI * 2); g.fill();
      // Crimson outer ring
      g.strokeStyle = '#991515';
      g.lineWidth = 10;
      g.beginPath(); g.arc(cx, cy, 108, 0, Math.PI * 2); g.stroke();
      // Black ink ring
      g.strokeStyle = '#0a0808';
      g.lineWidth = 6;
      g.beginPath(); g.arc(cx, cy, 98, 0, Math.PI * 2); g.stroke();
      // 5-pointed star crest
      g.fillStyle = '#0d0909';
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const r = i % 2 === 0 ? 64 : 26;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.fillStyle = '#b51616';
      g.beginPath(); g.arc(cx, cy, 20, 0, Math.PI * 2); g.fill();
      // Mic port hole
      g.fillStyle = '#070505';
      g.beginPath(); g.arc(cx + 52, cy + 52, 22, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#d4a644';
      g.lineWidth = 3;
      g.stroke();
    });
  }

  function createFlareTexture() {
    return makeCanvasTex(128, 128, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 2, cx, cy, 62);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.22, 'rgba(255,235,195,0.75)');
      rg.addColorStop(0.55, 'rgba(255,150,70,0.22)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });
  }

  function createSparkTexture() {
    return makeCanvasTex(64, 64, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const rg = g.createRadialGradient(cx, cy, 1, cx, cy, 30);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.4, 'rgba(255,215,120,0.85)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    });
  }

  function toonMat(color, opts = {}) {
    return new THREE.MeshToonMaterial({
      color: new THREE.Color(color).convertSRGBToLinear(),
      gradientMap: toonGradMap,
      map: opts.map || null,
      emissive: opts.emissive || 0x000000,
      emissiveIntensity: opts.emissiveIntensity || 0
    });
  }

  function addInkOutline(mesh, scale = 1.042, color = 0x050304) {
    if (!mesh || !mesh.geometry) return null;
    const outline = new THREE.Mesh(
      mesh.geometry,
      new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
    );
    outline.scale.setScalar(scale);
    mesh.add(outline);
    return outline;
  }

  function makeOutlined(geom, mat, outlineScale = 1.04) {
    const m = new THREE.Mesh(geom, mat);
    if (outlineScale > 1) addInkOutline(m, outlineScale);
    return m;
  }

  /* ==================== SCULPTED ROCK INSTRUMENTS ==================== */

  function buildFlyingVGuitar(bodyColor, accentColor) {
    const root = new THREE.Group();

    // Beveled asymmetric V / Explorer body via ExtrudeGeometry
    const shape = new THREE.Shape();
    shape.moveTo(0.0, 0.24);
    shape.lineTo(0.16, 0.10);
    shape.lineTo(0.32, -0.34);
    shape.lineTo(0.16, -0.40);
    shape.lineTo(0.0, -0.09);
    shape.lineTo(-0.18, -0.46);
    shape.lineTo(-0.34, -0.36);
    shape.lineTo(-0.16, 0.10);
    shape.closePath();

    const bodyGeom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.014,
      bevelSegments: 2
    });
    bodyGeom.center();
    const body = makeOutlined(bodyGeom, toonMat(bodyColor), 1.045);
    root.add(body);
    root.wings=body;
    const carve=new THREE.Shape();
    carve.moveTo(-.044,.185);
    carve.bezierCurveTo(-.087,.151,-.11,.211,-.157,.205);
    carve.bezierCurveTo(-.213,.16,-.128,.074,-.134,.009);
    carve.bezierCurveTo(-.154,-.075,-.265,-.11,-.227,-.237);
    carve.bezierCurveTo(-.179,-.407,.176,-.397,.23,-.241);
    carve.bezierCurveTo(.271,-.124,.14,-.066,.15,.046);
    carve.bezierCurveTo(.157,.136,.229,.142,.159,.229);
    carve.bezierCurveTo(.114,.23,.123,.12,.038,.158);
    carve.closePath();
    root.carved=part(root,new THREE.ExtrudeGeometry(carve,{
      depth:.061,bevelThickness:.015,bevelSize:.013,bevelSegments:2,curveSegments:7
    }),metal(bodyColor),0,0,-.031);
    // Cream pickguard plate
    const guard = new THREE.Shape();
    guard.moveTo(-.084,.178);
    guard.lineTo(.103,.116);
    guard.lineTo(.207,-.187);
    guard.lineTo(.077,-.114);
    guard.lineTo(-.071,-.114);
    guard.lineTo(-.205,-.222);
    guard.closePath();
    const pgGeom = new THREE.ExtrudeGeometry(guard,{depth:.008,bevelEnabled:false});
    const pg = makeOutlined(pgGeom, toonMat(accentColor), 1.05);
    pg.position.set(0.0, 0.02, 0.044);
    root.add(pg);
    root.guard=pg;

    // Dual chrome humbucker pickups + bridge
    const chrome = metal(0x9e8d7a);
    for (const py of [-0.04, 0.08]) {
      const pu = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.042, 0.025), chrome);
      pu.position.set(0, py, 0.055);
      root.add(pu);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.024), chrome);
    bridge.position.set(0, -0.11, 0.055);
    root.add(bridge);

    // Long rosewood neck + frets + pointed rock headstock
    const neck = makeOutlined(new THREE.BoxGeometry(0.068, 0.86, 0.036), toonMat(0x281912), 1.04);
    neck.position.set(0, 0.62, 0.018);
    root.add(neck);

    const headShape = new THREE.Shape();
    headShape.moveTo(-0.038, 0);
    headShape.lineTo(0.038, 0);
    headShape.lineTo(0.082, 0.14);
    headShape.lineTo(-0.01, 0.24);
    headShape.lineTo(-0.068, 0.12);
    headShape.closePath();
    const headGeom = new THREE.ExtrudeGeometry(headShape, { depth: 0.028, bevelEnabled: false });
    const head = makeOutlined(headGeom, toonMat(bodyColor), 1.055);
    head.userData.headstock=true;
    head.position.set(0, 1.04, 0.006);
    root.add(head);

    return root;
  }

  function buildThunderbirdBass() {
    const root = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(-0.08, 0.26);
    shape.bezierCurveTo(.062,.252,.073,.102,.164,.203);
    shape.bezierCurveTo(.22,.136,.112,.028,.204,-.096);
    shape.bezierCurveTo(.326,-.33,.092,-.403,-.086,-.36);
    shape.bezierCurveTo(-.328,-.301,-.222,-.142,-.169,-.012);
    shape.bezierCurveTo(-.135,.083,-.292,.248,-.153,.341);
    shape.quadraticCurveTo(-.14,.258,-.08,.26);
    shape.closePath();

    const bodyGeom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.065,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.014,
      bevelSegments: 2
    });
    bodyGeom.center();
    root.add(makeOutlined(bodyGeom, toonMat(0x18171d), 1.045));

    const brassStripe = makeOutlined(new THREE.BoxGeometry(0.089, 0.527, 0.016), toonMat(0xc99c42), 1.04);
    brassStripe.position.set(0, 0.0, 0.044);
    root.add(brassStripe);

    const neck = makeOutlined(new THREE.BoxGeometry(0.062, 1.08, 0.036), toonMat(0x211410), 1.04);
    neck.position.set(0, 0.72, 0.018);
    root.add(neck);

    for(let i=0;i<4;i++) part(root,new THREE.CircleGeometry(.011,8),metal(),.023,1.24+i*.045,.032);
    const head = makeOutlined(new THREE.BoxGeometry(0.095, 0.22, 0.028), toonMat(0x18171d), 1.06);
    head.position.set(0.015, 1.32, 0.014);
    head.rotation.z = -0.12;
    root.add(head);

    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8b45c, metalness: 0.75, roughness: 0.28 });
    for (let i = 0; i < 4; i++) {
      const peg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.06, 6), chrome);
      peg.rotation.z = Math.PI / 2;
      peg.position.set(0.075, 1.24 + i * 0.045, 0.018);
      root.add(peg);
    }

    return root;
  }

  function buildMarshallDoubleStack(cabTex, headTex) {
    const g = new THREE.Group();
    const tolex = toonMat(0x161211);
    const cabMat = new THREE.MeshStandardMaterial({ map: cabTex, roughness: 0.85, metalness: 0.1 });
    const headMat = new THREE.MeshStandardMaterial({ map: headTex, roughness: 0.5, metalness: 0.35 });

    // Bottom 4x12 straight cabinet
    const bot = makeOutlined(new THREE.BoxGeometry(1.15, 1.02, 0.62), tolex, 1.025);
    bot.position.y = 0.51;
    g.add(bot);
    const botGrill = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.94), cabMat);
    botGrill.position.set(0, 0.51, 0.316);
    g.add(botGrill);
    ampSpeakerMeshes.push(botGrill);

    // Top 4x12 angled cabinet
    const top = makeOutlined(new THREE.BoxGeometry(1.15, 1.02, 0.56), tolex, 1.025);
    top.position.set(0, 1.54, -0.02);
    g.add(top);
    const topGrill = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.94), cabMat);
    topGrill.position.set(0, 1.54, 0.266);
    topGrill.rotation.x = -0.06;
    g.add(topGrill);
    ampSpeakerMeshes.push(topGrill);

    // Valve amp head
    const head = makeOutlined(new THREE.BoxGeometry(1.08, 0.44, 0.46), tolex, 1.03);
    head.position.set(0, 2.27, -0.04);
    g.add(head);
    const headFace = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.38), headMat);
    headFace.position.set(0, 2.27, 0.194);
    g.add(headFace);

    return g;
  }

  function part(parent,geometry,mat,x,y,z) {
    const m=new THREE.Mesh(geometry,mat);
    m.position.set(x,y,z);
    parent.add(m);
    return m;
  }

  function metal(color=0xe0d5c6) {
    return new THREE.MeshStandardMaterial({color:new THREE.Color(color).convertSRGBToLinear().multiplyScalar(.58),roughness:.38,metalness:.58});
  }

  function equipStrings(r, bass) {
    const axe=r.axe=bass?buildThunderbirdBass():buildFlyingVGuitar(0x9e0711,0xeee0bc);
    r.root.add(axe);
    const brass=metal(0xffcc78), chrome=metal(), black=toonMat(0x0b070a);
    if(bass) {
      // Chrome saddle blocks and the pitched, split bass pickup.
      for(let i=0;i<4;i++) part(axe,new THREE.BoxGeometry(.012,.036,.012),chrome,(i-1.5)*.021,-.131,.066);
      part(axe,new THREE.BoxGeometry(.072,.041,.018),black,-.038,.052,.059).rotation.z=.14;
    }
    const length=bass?1.22:1.04, count=bass?4:6;
    for(let i=0;i<20;i++) {
      const y=length-(length-.23)*(Math.pow(2,i/12)-1)/(Math.pow(2,19/12)-1);
      part(axe,new THREE.BoxGeometry(.074,.006,.007),chrome,0,y,.041);
      if([3,5,7,9,12,15,17].includes(i)) {
        part(axe,new THREE.CircleGeometry(.009,8),brass,0,y+.016,.044);
      }
    }
    if(bass) for(const y of [-.11,-.032,.094]) {
      part(axe,new THREE.BoxGeometry(.117,.044,.023),black,0,y,.056);
    }
    for(const y of [-.04,.08]) {
      part(axe,new THREE.BoxGeometry(.111,.016,.006),black,0,y,.068);
    }
    // Taut courses from bridge to nut, drawn as thin ribbons.
    const wire=new THREE.MeshBasicMaterial({color:0xeee1c6});
    for(let i=0;i<count;i++) {
      const x=(i/(count-1)-.5)*.052;
      const string=part(axe,new THREE.PlaneGeometry(bass ? 0.0038:.0025,length+.12),wire,x,(length-.12)*.5,.067);
      string.rotation.x=-.036/(length+.12);
      if(!bass) {
        const s=i%2?1:-1;
        const peg=part(axe,new THREE.CylinderGeometry(.013,.013,.047,7),chrome,s*.066,length+.044+.047*Math.floor(i/2),.019);
        peg.rotation.z=Math.PI/2;
      }
    }
    for(const y of [-.127,-.034]) {
      part(axe,new THREE.CylinderGeometry(.019,.022,.026,10),brass,.135,y,.067).rotation.x=1.57;
    }
    const geo=new THREE.PlaneGeometry(1,1,1,4);
    r.strap=part(r.root,geo,new THREE.MeshBasicMaterial({color:0x210f12,side:THREE.DoubleSide}),0,0,0);
    r.strap.frustumCulled=false;
  }

  function buildMic(r) {
    const chrome=metal(), dark=toonMat(0x0c0810), cap=new THREE.Group();
    r.root.add(cap);
    part(r.root,new THREE.CylinderGeometry(.149,.175,.038,18),dark,.19,.02,.57);
    part(r.root,new THREE.CylinderGeometry(.012,.017,1.21,10),chrome,.19,.62,.57);
    part(r.root,new THREE.CylinderGeometry(.033,.033,.075,10),dark,.19,1.21,.57);
    const arm=part(r.root,new THREE.CylinderGeometry(.013,.013,1,10),chrome,0,0,0);
    const shape=new THREE.Shape();
    shape.moveTo(-.053,-.048);
    shape.quadraticCurveTo(-.053,-.078,0,-.078);
    shape.quadraticCurveTo(.053,-.078,.053,-.048);
    shape.lineTo(.053,.048);
    shape.quadraticCurveTo(.053,.078,0,.078);
    shape.quadraticCurveTo(-.053,.078,-.053,.048);
    shape.closePath();
    part(cap,new THREE.ExtrudeGeometry(shape,{depth:.054,bevelSize:.009,bevelThickness:.012,bevelSegments:2}),chrome,0,0,-.027);
    for(let i=-4;i<=4;i++) part(cap,new THREE.BoxGeometry(.103,.008,.006),dark,0,i*.014,.039);
    part(cap,new THREE.BoxGeometry(.014,.138,.008),chrome,0,0,.044);
    part(cap,new THREE.CylinderGeometry(.018,.021,.12,10),chrome,0,-.114,0);
    cap.scale.set(.69,.7,.71);
    cap.rotation.x=-.24;
    r.mic={cap,arm,hinge:new THREE.Vector3(.19,1.21,.57),grip:new THREE.Vector3()};
  }

  // Local coordinates double as the stick contact map. Hardware never inherits
  // a membrane or cymbal's hit transform.
  function buildDrumKit(r,skin) {
    const root=r.root, chrome=metal(), bronze=metal(0xe4a439), dark=toonMat(0x0b090f);
    const shell=metal(0x8e0815), ivory=toonMat(0xdacdb9);
    const pieces=r.pieces={};
    const tube=(parent,rad,h,mat,x,y,z)=>part(parent,new THREE.CylinderGeometry(rad,rad,h,20),mat,x,y,z);
    tube(root,.209,.081,dark,0,.461,0);
    tube(root,.032,.43,chrome,0,.215,0);
    tube(root,.394,.477,shell,-.078,.409,.942).rotation.x=Math.PI/2;
    for(const z of [.70,1.18]) tube(root,.406,.032,chrome,-.078,.409,z).rotation.x=Math.PI/2;
    const kick=part(root,new THREE.CircleGeometry(.387,32),new THREE.MeshBasicMaterial({map:skin}),-.078,.409,1.2);
    const pedal=part(root,new THREE.BoxGeometry(.097,.021,.244),chrome,-.187,.044,.555);
    pieces.kick={mesh:kick,pedal,time:-99};
    function surface(name,x,y,z,rad,h,cymbal=false) {
      tube(root,.013,y,chrome,x,y*.5,z);
      tube(root,.101,.027,dark,x,.021,z);
      const m=new THREE.Group();
      root.add(m);
      m.position.set(x,y,z);
      if(cymbal) {
        part(m,new THREE.CylinderGeometry(.054,rad,.038,28),bronze,0,0,0);
        tube(m,.029,.054,dark,0,.027,0);
        if(name==='hat') tube(root,rad,.018,bronze,x,y-.041,z);
      } else {
        tube(root,rad,h,name==='snare'?chrome:shell,x,y-h/2-.012,z);
        for(const offset of [-h,-.019]) tube(root,rad+.009,.024,chrome,x,y+offset,z);
        for(let i=0;i<6;i++) tube(root,.011,h,chrome,x+Math.sin(i*1.047)*rad,y-h/2,z+Math.cos(i*1.047)*rad);
        tube(m,rad-.009,.012,ivory,0,0,0);
      }
      pieces[name]={mesh:m,cymbal,time:-99,point:new THREE.Vector3(x*.85,y,z+rad*(['hat','snare','floor'].includes(name)?.33:-.16))};
    }
    surface('snare',.15,.751,.596,.209,.144);
    surface('high',.163,1.012,.854,.176,.216);
    surface('mid',-.246,.99,.865,.201,.226);
    surface('floor',-.528,.689,.563,.243,.39);
    surface('hat',.564,.918,.586,.199,0,true);
    surface('ride',-.65,1.204,.709,.273,0,true);
    surface('crash',.731,1.25,.78,.245,0,true);
    const wood=toonMat(0xe9b775);
    r.sticks=[-1,1].map(s=>({
      mesh:part(root,new THREE.CylinderGeometry(.013,.007,.456,8),wood,0,0,0),
      arm:s<0?r.right:r.left, rest:s<0?'mid':'high', point:new THREE.Vector3()
    }));
  }

  function scoreDrums(hits) {
    const events=[];
    let prev=null;
    for(const hit of hits) {
      const name=(hit.tom?['kick','snare','high','mid','floor']:['kick','snare','hat','ride','crash'])[hit.lane];
      if(!name) continue;
      const e={t:hit.t,name,stick:name==='kick'?-1:['snare','high','hat','crash'].includes(name)?1:0};
      if(prev && e.t===prev.t && e.stick>=0 && e.stick===prev.stick) {
        const order=['ride','floor','mid','snare','high','hat','crash'];
        prev.stick=Number(order.indexOf(prev.name)>order.indexOf(name));
        e.stick=1-prev.stick;
      }
      if(e.stick>=0) prev=e;
      events.push(e);
    }
    return events;
  }

  function animateDrums(t,energy,drumBeat,dt) {
    const {pieces,sticks}=drummer;
    const hits=songData.drumHits;
    if(hits.length) {
      while(drumCursor<hits.length && hits[drumCursor].t<=t+.0001) {
        const e=hits[drumCursor++];
        pieces[e.name].time=e.t;
        if(e.stick>=0) sticks[e.stick].last=e;
      }
    } else {
      if(energy.kick>.45 && t-pieces.kick.time>.36) pieces.kick.time=t;
      if(energy.mid>.25 && t-pieces.snare.time>.42 && Math.abs(anim.beatPhase-.5)<.065) {
        pieces.snare.time=t;
        sticks[0].last={name:'snare',t};
      } else if(energy.high>.28 && t-pieces.hat.time>.22) {
        pieces.hat.time=t;
        sticks[1].last={name:'hat',t};
      }
    }
    for(const name in pieces) {
      const p=pieces[name], age=t-p.time;
      const impulse=age>=0 && age<.91?Math.exp(-age*14):0;
      if(name==='kick') {
        anim.kickPulse=impulse;
        p.mesh.position.z=1.2+.034*impulse;
        p.pedal.rotation.x=-.19+.23*impulse;
      } else if(p.cymbal) {
        p.mesh.rotation.x=.175*Math.cos(age*46)*Math.sqrt(impulse);
      } else p.mesh.position.y=p.point.y-.017*impulse;
    }
    // Solve the arms in this frame's seated pose, including immediately
    // after a cast swap or a seek.
    const rate=hits.length?countNotesInWindow(hits,t-.48,t+.08,'t')/.56:energy.kick*3+energy.mid*2+energy.high*2;
    const drumTarget=performanceIntensity(rate,anim.currentBpm||anim.bpmEst,Math.max(energy.kick,energy.mid,energy.high),rate>.3);
    drummer.energy=drumTarget+(Number.isFinite(drummer.energy)?drummer.energy-drumTarget:0)*Math.exp(-dt*5);
    StageBand.pose(drummer,t,drumBeat,dt,drummer.energy,0,anim.kickPulse);
    for(let i=0;i<2;i++) {
      const stick=sticks[i], prev=stick.last;
      let next=null;
      for(let j=drumCursor;j<hits.length && hits[j].t<t+.21;j++) {
        if(hits[j].stick===i) { next=hits[j]; break; }
      }
      const age=prev?t-prev.t:5;
      const wait=next?Math.max(0,next.t-t):1;
      const lift=Math.min(1,age/.08,wait/.115);
      const travel=next?1-Math.min(1,wait/Math.min(.2,age+wait)):0;
      stick.point.copy(pieces[prev?prev.name:stick.rest].point);
      const recover=Math.max(0,Math.min(1,(age-.12)/.32));
      stick.point.lerp(pieces[stick.rest].point,recover*recover*(3-2*recover));
      if(next) stick.point.lerp(pieces[next.name].point,travel*travel*(3-2*travel));
      StageBand.strike(stick.arm,stick.mesh,stick.point,Math.sin(lift*1.57)*(.43+.28*Math.exp(-age*7)));
    }
  }

  function buildStageScene() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060305);
    scene.fog = new THREE.FogExp2(0x03010a, 0.042);

    camera = new THREE.PerspectiveCamera(46, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 65);
    camera.position.set(0, 1.85, 6.45);
    camera.lookAt(0, 1.38, -0.75);

    toonGradMap = makeToonRamp();
    const woodTex = createStageWoodTexture();
    const brickTex = createBrickWallTexture();
    const bannerTex = createBannerTexture();
    const cabTex = createMarshallCabTexture();
    const headTex = createMarshallHeadTexture();
    const kickSkinTex = createKickDrumSkinTexture();
    const flareTex = createFlareTexture();
    const sparkTex = createSparkTexture();

    // 1. Lights (Warm PS2 tungsten amber + crimson left + cold rock cyan/blue right rim)
    stageAmbient = new THREE.AmbientLight(0x665881, 0.35);
    scene.add(stageAmbient);

    keyLight = new THREE.DirectionalLight(0xffcfac, .84);
    keyLight.position.set(1.5, 6.5, 5.5);
    scene.add(keyLight);

    rimLeftLight = new THREE.PointLight(0xff1239, 1.65, 12, 1.65);
    rimLeftLight.position.set(-4.6, 2.62, -1.35);
    scene.add(rimLeftLight);

    rimRightLight = new THREE.PointLight(0x15cfff, 1.6, 12, 1.65);
    rimRightLight.position.set(4.6, 2.62, -1.35);
    scene.add(rimRightLight);

    drumSpotLight = new THREE.PointLight(0xff9434, .82, 8, 1.6);
    drumSpotLight.position.set(0, 3.65, -3.58);
    scene.add(drumSpotLight);

    // 2. Scuffed Club Stage Floor & Steel Stage Lip
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(15, 7),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.72, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -1.32);
    scene.add(floor);

    const lip = makeOutlined(new THREE.BoxGeometry(15, 1.4, 0.4), toonMat(0x131010), 1.01);
    // Keep the steel edge just below the floor where the planes overlap.
    lip.position.set(0, -.711, 2.15);
    scene.add(lip);

    // 3. Dive-Bar Brick Back Wall & Distressed Winged-Star Backdrop Banner
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 7.5),
      new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.92, metalness: 0.05 })
    );
    backWall.position.set(0, 3.2, -4.65);
    scene.add(backWall);

    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 2.8),
      new THREE.MeshBasicMaterial({ map: bannerTex, color:0x584641 })
    );
    banner.position.set(0, 2.95, -4.52);
    scene.add(banner);

    // 4. Elevated Steel-Trimmed Drum Riser
    const riser = makeOutlined(new THREE.BoxGeometry(4.2, 0.48, 2.7), toonMat(0x1b1514), 1.018);
    riser.position.set(0, 0.24, -2.65);
    scene.add(riser);
    const riserTrim = new THREE.Mesh(
      new THREE.BoxGeometry(4.24, 0.047, .035),
      new THREE.MeshStandardMaterial({ color: 0xc99c42, metalness: 0.65, roughness: 0.35 })
    );
    riserTrim.position.set(0, 0.43, -1.29);
    scene.add(riserTrim);

    // 5. Flanking Angled Marshall 4x12 Double-Stack Walls
    const stackConfigs = [
      { x: -3.55, z: -2.25, ry: 0.36 },
      { x: -4.75, z: -1.45, ry: 0.56 },
      { x: 3.55, z: -2.25, ry: -0.36 },
      { x: 4.75, z: -1.45, ry: -0.56 }
    ];
    for (const cfg of stackConfigs) {
      const stk = buildMarshallDoubleStack(cabTex, headTex);
      stk.position.set(cfg.x, 0, cfg.z);
      stk.rotation.y = cfg.ry;
      scene.add(stk);
    }

    // 6. Four Front Wedge Monitors (Also Pyro Fountain Emitters!)
    const wedgeMat = toonMat(0x151314);
    for (const wx of [-2.8, -0.95, 0.95, 2.8]) {
      const wedge = makeOutlined(new THREE.BoxGeometry(0.95, 0.34, 0.52), wedgeMat, 1.03);
      wedge.position.set(wx, 0.14, 1.72);
      wedge.rotation.x = -0.38;
      scene.add(wedge);
    }

    // 7. Overhead Steel Lighting Truss + 7 Volumetric Par-Can Spotlights & Lens Flares
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x262426, metalness: 0.72, roughness: 0.4 });
    const trussBar = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.24, 0.24), trussMat);
    trussBar.position.set(0, 4.65, -1.65);
    scene.add(trussBar);
    for (const tx of [-5.2, 5.2]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.0, 0.24), trussMat);
      pillar.position.set(tx, 2.4, -1.65);
      scene.add(pillar);
    }

    const parCols = [0xd9381e, 0xff9e2c, 0xffe066, 0xff1239, 0x15cfff, 0xff9e2c, 0xc92434];
    parBeams.length = 0;
    parFlares.length = 0;
    for (let i = 0; i < 7; i++) {
      const px = (i - 3) * 1.48;
      const can = makeOutlined(new THREE.CylinderGeometry(0.11, 0.15, 0.26, 8), toonMat(0x111011), 1.04);
      can.position.set(px, 4.46, -1.55);
      can.rotation.x = 0.28;
      scene.add(can);

      const beamGeom = new THREE.ConeGeometry(1.18, 5.2, 16, 1, true);
      beamGeom.translate(0, -2.6, 0);
      const beamMat = new THREE.MeshBasicMaterial({
        color: parCols[i],
        transparent: true,
        opacity: 0.085,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      // Attenuate the shaft toward the floor and at grazing angles.
      beamMat.onBeforeCompile=shader=>{
        shader.vertexShader='varying float shaft;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nshaft = uv.y * abs(dot(normalMatrix*normal, normalize((modelViewMatrix*vec4(position,1.)).xyz)));');
        shader.fragmentShader='varying float shaft;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',
          'diffuseColor.a *= smoothstep(0.,.56,shaft);');
      };
      const beam = new THREE.Mesh(beamGeom, beamMat);
      beam.position.set(px, 4.42, -1.52);
      beam.rotation.x = 0.28;
      beam.userData = { baseHue: new THREE.Color(parCols[i]).getHSL({ h: 0, s: 0, l: 0 }).h, idx: i };
      scene.add(beam);
      parBeams.push(beam);

      const flare = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flareTex,
        color: parCols[i],
        transparent: true,
        opacity: 0.47,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      flare.position.set(px, 4.35, -1.35);
      flare.scale.set(0.95, 0.95, 1);
      scene.add(flare);
      parFlares.push(flare);
    }

    function performer(role,x,y,z,yaw) {
      const r=StageBand.create(role,toonGradMap,roleStyle(role),role===guestRole);
      r.root.position.set(x,y,z);
      r.root.rotation.y=yaw;
      scene.add(r.root);
      const pool=part(scene,new THREE.PlaneGeometry(1.95,1.05),new THREE.MeshBasicMaterial({
        map:flareTex,color:0x000000,transparent:true,opacity:.91,depthWrite:false
      }),x,y+.011,z);
      pool.rotation.x=-Math.PI/2;
      return r;
    }
    guitarist=performer('lead',2.03,0,-.23,-.21);
    bassist=performer('bass',-2.09,0,-.24,.24);
    vocalist=performer('voice',0,0,.49,0);
    drummer=performer('kit',0,.49,-3.22,0);
    equipStrings(guitarist,false);
    equipStrings(bassist,true);
    setFinish();
    buildMic(vocalist);
    buildDrumKit(drummer,kickSkinTex);

    // Low footlights pick out the backline and cast coloured pools on the boards.
    for(const s of [-1,1]) {
      const tint=s<0?0xff183c:0x15caff;
      for(let i=0;i<4;i++) {
        const lamp=new THREE.Sprite(new THREE.SpriteMaterial({map:flareTex,color:tint,
          transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));
        lamp.position.set(s*(1.88+i*.16),.86+i*.46,-2.23);
        lamp.scale.setScalar(.91);
        scene.add(lamp);
      }
      part(scene,new THREE.PlaneGeometry(5,3),new THREE.MeshBasicMaterial({
        map:flareTex,color:tint,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:.78
      }),s*2,.006,-.68).rotation.x=-Math.PI/2;
    }

    // 9. Dark Rim-Lit Foreground Crowd Silhouette Pit (InstancedMesh, low edge framing!)
    const crowdN = 42;
    const crowdMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(.003,.001,.004) });
    const horns = new THREE.Shape();
    const points=[[-.056,-.28],[-.037,.215],[-.073,.28],[-.064,.43],[-.04,.34],
      [.022,.32],[.062,.422],[.069,.26],[.037,.203],[.054,-.28]];
    points.forEach(([x,y],i)=>i?horns.lineTo(x,y):horns.moveTo(x,y));
    const armGeometry=new THREE.ExtrudeGeometry(horns,{depth:.07,bevelEnabled:false});
    crowdHeads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.18, 7, 6), crowdMat, crowdN);
    crowdTorsos = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.72, 0.26), crowdMat, crowdN);
    crowdArmsL = new THREE.InstancedMesh(armGeometry, crowdMat, crowdN);
    crowdArmsR = new THREE.InstancedMesh(armGeometry, crowdMat, crowdN);
    crowdBaseData = [];
    for (let i = 0; i < crowdN; i++) {
      const row = i % 2;
      const x = ((i / crowdN) - 0.5) * 10.6 + (Math.random() - 0.5) * 0.28;
      const z = 2.85 + row * 0.65 + (Math.random() - 0.5) * 0.25;
      const y = -0.39 - row * 0.16;
      const phase = Math.random() * Math.PI * 2;
      const raisesArm = Math.random() > 0.35;
      crowdBaseData.push({ x, y, z, phase, raisesArm, row });
    }
    scene.add(crowdHeads, crowdTorsos, crowdArmsL, crowdArmsR);

    // 10. Pre-Allocated Pyro Spark Fountain Pool (Star Power / Vocal Overdrive)
    pyroPosArr = new Float32Array(PYRO_COUNT * 3);
    pyroVelArr = new Float32Array(PYRO_COUNT * 3);
    pyroLifeArr = new Float32Array(PYRO_COUNT);
    pyroColorArr = new Float32Array(PYRO_COUNT * 3);
    for (let i = 0; i < PYRO_COUNT; i++) {
      pyroPosArr[i * 3 + 1] = -99;
      pyroLifeArr[i] = 0;
    }
    const pyroGeom = new THREE.BufferGeometry();
    pyroGeom.setAttribute('position', new THREE.BufferAttribute(pyroPosArr, 3));
    pyroGeom.setAttribute('color', new THREE.BufferAttribute(pyroColorArr, 3));
    const pyroMat = new THREE.PointsMaterial({
      map: sparkTex,
      size: 0.115,
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    pyroPoints = new THREE.Points(pyroGeom, pyroMat);
    pyroPoints.frustumCulled = false;
    scene.add(pyroPoints);
  }

  function ensureInitialized() {
    if (initialized) {
      selectBand(songData.genre);
      return true;
    }
    canvasEl = document.getElementById('stage-3d-canvas');
    dimEl = document.getElementById('stage-3d-dim');
    if (!canvasEl || typeof window.THREE === 'undefined') return false;

    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvasEl,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(stageResolution());
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;

      tmpColor = new THREE.Color();

      dummyObj.obj = new THREE.Object3D();

      buildStageScene();
      window.addEventListener('resize', handleResize);
      initialized = true;
      applyDimStyle();
      return true;
    } catch (err) {
      console.warn('Stage3D WebGL init skipped:', err.message);
      return false;
    }
  }

  // Keep the 3D layer slightly soft at high display resolutions. The
  // highway, pitch staff, lyrics and interface keep native resolution.
  function stageResolution() {
    return Math.min(window.devicePixelRatio || 1, 576/Math.max(1,window.innerHeight),1024/Math.max(1,window.innerWidth));
  }
  function handleResize() {
    if (!initialized || !renderer || !camera) return;
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(stageResolution());
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function applyDimStyle() {
    if (!dimEl) dimEl = document.getElementById('stage-3d-dim');
    if (dimEl) {
      dimEl.style.background = `rgba(4, 3, 4, ${(prefs.dimPct / 100).toFixed(2)})`;
    }
  }

  function syncDomVisibility() {
    if (!canvasEl) canvasEl = document.getElementById('stage-3d-canvas');
    if (!dimEl) dimEl = document.getElementById('stage-3d-dim');
    const show = Boolean(prefs.enabled && stageVisible && initialized);
    if (canvasEl) canvasEl.classList.toggle('hidden', !show);
    if (dimEl) dimEl.classList.toggle('hidden', !show);
    document.body.classList.toggle('stage-3d-active', show);
  }

  /* ==================== PUBLIC API & SONG DATA INGEST ==================== */

  function isEnabled() {
    return prefs.enabled;
  }

  function setEnabled(bool) {
    prefs.enabled = Boolean(bool);
    savePrefs();
    if (prefs.enabled && stageVisible) {
      ensureInitialized();
      handleResize();
    }
    syncDomVisibility();
  }

  function getDimPct() {
    return prefs.dimPct;
  }

  function setDimPct(pct) {
    prefs.dimPct = Math.max(0, Math.min(75, Math.round(Number(pct) || 0)));
    savePrefs();
    applyDimStyle();
  }

  function setStageVisible(visible) {
    stageVisible = Boolean(visible);
    if (stageVisible && prefs.enabled) {
      ensureInitialized();
      handleResize();
    }
    syncDomVisibility();
  }

  function setSongData({ parsedChart = null, gameMode = 'fret', activeInstrument = 'guitar', difficulty = null, genre = '' } = {}) {
    const pc = parsedChart || {};
    const tracks = pc.tracks || {};
    const pickTrack = (inst) => {
      const t = tracks[inst];
      if (!t) return [];
      if (inst===activeInstrument && t[difficulty]) return t[difficulty].notes;
      return (t.expert || t.hard || t.medium || t.easy)?.notes || [];
    };

    const gNotes = activeInstrument!=='rhythm' && pickTrack('guitar').length ? pickTrack('guitar') : pickTrack('rhythm');
    const bNotes = pickTrack('bass');
    const activeTrk = tracks[activeInstrument];
    const solos = (activeTrk?.[difficulty] || activeTrk?.expert || activeTrk?.hard || tracks.guitar?.expert)?.solos || [];
    const bandCues = pc.bandCues || { drums: [], venueCuts: [] };

    songData = {
      gameMode,
      activeInstrument,
      guitarNotes: gNotes,
      bassNotes: bNotes,
      drumHits: Array.isArray(bandCues.drums) ? scoreDrums(bandCues.drums) : [],
      vocalNotes: pc.vocals?.notes || [],
      lyrics: pc.lyrics || [],
      beatLines: pc.beatLines || [],
      venueCuts: Array.isArray(bandCues.venueCuts) ? bandCues.venueCuts : [],
      solos
    };

    castGuest();
    selectBand(genre || pc.metadata?.genre || 'Rock');
    drumCursor = 0;
    guitarCursor = 0;
    bassCursor = 0;
    venueCursor = 0;
    lastBeatIndex = -1;
    lastSongTime = -999;

    anim.camCutTime = -10;
    anim.currentCam = gameMode === 'vocals' ? 'VOCALS' : 'STAGE';
    anim.lastVocalActiveAt = -10;
    anim.vocalSilentBeforeEnter = true;
    anim.spWasActive = false;
    anim.sparkBudget = 0;

    // Estimate average BPM from beatLines if available
    if (songData.beatLines.length >= 4) {
      const b0 = songData.beatLines[1];
      const b1 = songData.beatLines[3];
      const dtBeat = (b1.time - b0.time) * 0.5;
      if (dtBeat > 0.25 && dtBeat < 1.2) anim.bpmEst = 60 / dtBeat;
    } else {
      anim.bpmEst = 124;
    }
  }

  function getCurrentCameraLabel() {
    return (CAM_PRESETS[anim.currentCam] || CAM_PRESETS.STAGE).label;
  }

  function forceNextCut() {
    anim.lastCamRotateIdx = (anim.lastCamRotateIdx + 1) % CAM_MODES_AUTO.length;
    anim.currentCam = CAM_MODES_AUTO[anim.lastCamRotateIdx];
    anim.camCutTime = lastSongTime;
    anim.camSeed += 1.37;
    return getCurrentCameraLabel();
  }

  function cycleCameraOverride() {
    const idx = CAM_CYCLE_ORDER.indexOf(anim.camOverride);
    anim.camOverride = CAM_CYCLE_ORDER[(idx + 1) % CAM_CYCLE_ORDER.length];
    if (anim.camOverride !== 'AUTO') {
      anim.currentCam = anim.camOverride;
      anim.camCutTime = lastSongTime;
    }
    return anim.camOverride;
  }

  function getCameraOverride() {
    return anim.camOverride;
  }

  /* ==================== SMART MULTI-TRACK CAMERA DIRECTOR ==================== */

  function countNotesInWindow(arr, startSec, endSec, timeKey = 'time') {
    if (!arr || !arr.length) return 0;
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid][timeKey] < startSec) lo = mid + 1;
      else hi = mid - 1;
    }
    let cnt = 0;
    for (let i = lo; i < arr.length && arr[i][timeKey] <= endSec; i++) cnt++;
    return cnt;
  }

  // Rate is notes/hits per second. Tempo is the chart's current beat span,
  // not its average BPM. The audio envelope is an additional cue only.
  function performanceIntensity(rate,bpm,signal,playing,solo=false) {
    const unit=v=>Math.max(0,Math.min(1,Number.isFinite(v)?v:0));
    if(!playing&&!solo)return 0;
    const density=unit((rate-.65)/7.0),tempo=unit((bpm-80)/130);
    return Math.max(solo?.86:0,unit(.24+.46*density+.16*tempo+.14*unit(signal)));
  }

  // Map chart syllables to five approximate mouth shapes. No phonetic
  // data is required. With only a microphone, its envelope drives the jaw.
  const vowels={a:[.97,.05],e:[.62,0],i:[.38,0],o:[.82,.77],u:[.48,1]};
  function articulation(t) {
    const notes=songData.vocalNotes.length?songData.vocalNotes:songData.lyrics;
    let lo=0, hi=notes.length;
    while(lo<hi) {
      const m=(lo+hi)>>1;
      if((notes[m].startTime??notes[m].time)<=t+.025) lo=m+1;
      else hi=m;
    }
    const note=notes[lo-1];
    if(!note || t>note.endTime) return null;
    let token=note;
    for(const word of note.tokens||[]) {
      if(word.time>t+.025) break;
      token=word;
    }
    const vowel=String(token.lyric||token.text||'').toLowerCase().match(/[aeiou]/);
    return vowel?vowels[vowel[0]]:null;
  }

  function isVocalsActiveAt(t, liveVocalRms) {
    if (liveVocalRms > 0.035) return true;
    const vn = songData.vocalNotes;
    if (vn.length) {
      let lo = 0, hi = vn.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (vn[mid].endTime < t - 0.15) lo = mid + 1;
        else hi = mid - 1;
      }
      if (lo < vn.length && vn[lo].startTime <= t + 0.14 && vn[lo].endTime >= t - 0.15) {
        return true;
      }
    }
    const ly = songData.lyrics;
    if (!vn.length && ly.length) {
      for (let i = 0; i < ly.length; i++) {
        const p = ly[i];
        if (p.time > t + 0.14) break;
        if (p.endTime >= t - 0.12) return true;
      }
    }
    return false;
  }

  function mapVenueTargetToCam(target) {
    switch (target) {
      case 'drums': return 'DRUMS';
      case 'vocals': return 'VOCALS';
      case 'bass': return 'BASS';
      case 'guitar_closeup': return 'SOLO';
      case 'guitar': return 'GUITAR';
      default: return 'STAGE';
    }
  }

  function updateCameraDirector(t, dt, { spActive, soloActive, audioEnergy, liveVocalRms, isDownbeat }) {
    anim.camCutClock += dt;

    if (anim.camOverride !== 'AUTO') {
      anim.currentCam = anim.camOverride;
      return;
    }

    const winStart = t - 0.12;
    const winEnd = t + 1.35;
    const winLen = winEnd - winStart;

    const gCount = countNotesInWindow(songData.guitarNotes, winStart, winEnd, 'time');
    const bCount = countNotesInWindow(songData.bassNotes, winStart, winEnd, 'time');
    const dCount = countNotesInWindow(songData.drumHits, winStart, winEnd, 't');
    const gNps = gCount / winLen;
    const dNps = dCount / winLen;
    const vocalNow = isVocalsActiveAt(t, liveVocalRms);
    const drumsPlaying = dCount > 0 || (!songData.drumHits.length && (audioEnergy.kick > 0.30 || audioEnergy.mid > 0.28));
    const bassPlaying = bCount > 0 || (!songData.bassNotes.length && audioEnergy.bass > 0.35);

    const vocalJustEntered = vocalNow && anim.vocalSilentBeforeEnter;
    if (vocalNow) {
      anim.lastVocalActiveAt = t;
      anim.vocalSilentBeforeEnter = false;
    } else if (t - anim.lastVocalActiveAt > 2.4) {
      anim.vocalSilentBeforeEnter = true;
    }

    const holdSec = t - anim.camCutTime;
    const spJustTriggered = spActive && (t - anim.spStartedAt < 1.6);

    // Check explicit VENUE track camera cut
    let venueTarget = null;
    while (venueCursor < songData.venueCuts.length && songData.venueCuts[venueCursor].t <= t + 0.08) {
      if (t - songData.venueCuts[venueCursor].t <= 0.25) {
        venueTarget = songData.venueCuts[venueCursor].target;
      }
      venueCursor++;
    }

    let nextCam = null;
    const beatCut=isDownbeat || anim.beatPhase<.08 || holdSec>=4.5;
    if(spJustTriggered && holdSec>=1.15 && anim.camCutTime<anim.spStartedAt) nextCam='ARENA';
    else if(venueTarget && holdSec>=1.15) nextCam=mapVenueTargetToCam(venueTarget);
    else if(holdSec>=1.15 && beatCut) {
      if(soloActive) nextCam=anim.currentCam==='SOLO'?'GUITAR':'SOLO';
      else if(vocalNow && (vocalJustEntered || !anim.wasSinging)) nextCam='VOCALS';
      else if(dNps>=4.6 && !vocalNow && gNps<4 && holdSec<2.4) nextCam='DRUMS';
      else if(holdSec>=2.2 || !vocalNow && anim.currentCam==='VOCALS') {
        const pool=[];
        if(vocalNow) pool.push('VOCALS');
        if(gCount) pool.push(gNps>=5.6?'SOLO':'GUITAR');
        if(drumsPlaying) pool.push('DRUMS');
        if(vocalNow && gCount) pool.push('DUO');
        if(bassPlaying) pool.push('BASS');
        if(pool.length>1 || !pool.length || holdSec>5) pool.push('STAGE','ARENA');
        anim.lastCamRotateIdx%=pool.length;
        nextCam=pool[anim.lastCamRotateIdx++];
        if(nextCam===anim.currentCam && pool.length>1) nextCam=pool[anim.lastCamRotateIdx++%pool.length];
      }
      anim.wasSinging=vocalNow;
    }

    if (nextCam && nextCam !== anim.currentCam) {
      anim.currentCam = nextCam;
      anim.camCutTime = t;
      anim.camSeed += 1.91;
    }
  }

  /* ==================== PYRO SPARK FOUNTAIN UPDATER ==================== */

  function updatePyro(dt, spActive) {
    if (!pyroPoints) return;
    const emitters = [-2.8, -0.95, 0.95, 2.8];
    if (spActive) {
      // Emit by elapsed time so a high refresh rate cannot flood the lens.
      anim.sparkBudget+=dt*72;
      const count=Math.floor(anim.sparkBudget);
      anim.sparkBudget-=count;
      let spawned = 0;
      for (let i = 0; i < PYRO_COUNT && spawned < count; i++) {
        if (pyroLifeArr[i] <= 0) {
          const ex = emitters[pyroOriginIdx % emitters.length];
          pyroOriginIdx++;
          pyroPosArr[i * 3] = ex + (Math.random() - 0.5) * 0.25;
          pyroPosArr[i * 3 + 1] = 0.25;
          pyroPosArr[i * 3 + 2] = 1.68 + (Math.random() - 0.5) * 0.14;
          pyroVelArr[i * 3] = (Math.random() - 0.5) * 0.95;
          pyroVelArr[i * 3 + 1] = 3.8 + Math.random() * 2.8;
          pyroVelArr[i * 3 + 2] = -0.35 + (Math.random() - 0.5) * 0.65;
          pyroLifeArr[i] = 0.75 + Math.random() * 0.55;
          const cyan = i % 3 === 0;
          pyroColorArr[i * 3] = cyan ? 0.3 : 1.0;
          pyroColorArr[i * 3 + 1] = cyan ? 0.92 : 0.85;
          pyroColorArr[i * 3 + 2] = cyan ? 1.0 : 0.32;
          spawned++;
        }
      }
    }

    for (let i = 0; i < PYRO_COUNT; i++) {
      if (pyroLifeArr[i] > 0) {
        pyroLifeArr[i] -= dt;
        pyroVelArr[i * 3 + 1] -= 6.8 * dt;
        pyroPosArr[i * 3] += pyroVelArr[i * 3] * dt;
        pyroPosArr[i * 3 + 1] += pyroVelArr[i * 3 + 1] * dt;
        pyroPosArr[i * 3 + 2] += pyroVelArr[i * 3 + 2] * dt;
        if (pyroLifeArr[i] <= 0 || pyroPosArr[i * 3 + 1] < -0.5) {
          pyroLifeArr[i] = 0;
          pyroPosArr[i * 3 + 1] = -99;
        }
      }
    }
    pyroPoints.geometry.attributes.position.needsUpdate = true;
    pyroPoints.geometry.attributes.color.needsUpdate = true;
  }

  /* ==================== MAIN PER-FRAME 3D RENDER LOOP ==================== */

  function renderFrame({
    songTime = 0,
    dt = 0.016,
    spActive = false,
    soloActive = false,
    rockMeter = 0.6,
    heldFrets = null,
    liveVocalRms = 0,
    liveVocalPitch = 0
  } = {}) {
    if (!prefs.enabled || !stageVisible) return;
    if (!initialized && !ensureInitialized()) return;

    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // Rebuild contacts and cue cursors on restarts, practice jumps and seeks.
    if (songTime < lastSongTime - .03 || songTime-lastSongTime>.55) {
      for (const piece in drummer.pieces) drummer.pieces[piece].time=-99;
      for (const stick of drummer.sticks) stick.last=null;
      anim.vocalActiveSmooth=0;
      anim.spWasActive=false;
      anim.wasSinging=false;
      anim.vocalOpen=anim.vocalRound=0;
      anim.guitarTilt=0;
      guitarist.slide=bassist.slide=null;
      for(const player of [guitarist,bassist]) {
        player.pick=player.energy=player.solo=player.ring=player.lag=player.velocity=0;
      }
      drumCursor = 0;
      guitarCursor = 0;
      bassCursor = 0;
      venueCursor = 0;
      lastBeatIndex = -1;
      anim.camCutTime = songTime - 3;
      anim.vocalSilentBeforeEnter=true;
      anim.lastCamRotateIdx=0;
    }
    lastSongTime = songTime;

    const energy = window.AudioEngine?.getStageAudioEnergy
      ? window.AudioEngine.getStageAudioEnergy()
      : { kick: 0, bass: 0, mid: 0, high: 0, rms: 0 };

    // Star Power deploy detection
    if (spActive && !anim.spWasActive) {
      anim.spStartedAt = songTime;
      anim.sparkBudget = 0;
    }
    anim.spWasActive = Boolean(spActive);


    // Beat clock (from real beatLines if present, else BPM estimate)
    let isDownbeat = false;anim.currentBpm=anim.bpmEst;
    const bl = songData.beatLines;
    if (bl.length >= 2) {
      while (lastBeatIndex + 1 < bl.length && bl[lastBeatIndex + 1].time <= songTime) {
        lastBeatIndex++;
        if (bl[lastBeatIndex].isMeasure) isDownbeat = true;
      }
      const curBeat = bl[Math.max(0, lastBeatIndex)];
      const nxtBeat = bl[Math.min(bl.length - 1, lastBeatIndex + 1)];
      const span = Math.max(0.2, nxtBeat.time - curBeat.time);
      if(nxtBeat.time>curBeat.time)anim.currentBpm=Math.max(40,Math.min(280,60/span));
      anim.beatPhase = Math.max(0, Math.min(1, (songTime - curBeat.time) / span));
    } else {
      const beatSec = 60 / anim.bpmEst;
      const prevIdx = Math.floor((songTime - safeDt) / beatSec);
      const curIdx = Math.floor(songTime / beatSec);
      if (curIdx > prevIdx && curIdx % 4 === 0) isDownbeat = true;
      anim.beatPhase = ((songTime / beatSec) % 1 + 1) % 1;
    }

    const decay=(v,speed)=>v*Math.exp(-safeDt*speed);
    const ease=(v,target,speed)=>target+decay(v-target,speed);
    const beat=bl.length>=2 && lastBeatIndex>=0 && lastBeatIndex<bl.length-1
      ? lastBeatIndex+anim.beatPhase : songTime*anim.bpmEst/60;
    if(!soloActive && songData.solos.length) {
      soloActive=songData.solos.some(s=>s.startTime<=songTime && songTime<s.endTime);
    }
    anim.guitarTilt=ease(anim.guitarTilt,spActive?1:0,5.7);
    function strings(r,notes,isBass) {
      let i=isBass?bassCursor:guitarCursor;
      while(i<notes.length && notes[i].time<=songTime+.012) i++;
      if(isBass) bassCursor=i;
      else guitarCursor=i;
      const note=notes[i-1];
      const age=note?songTime-note.time:Infinity;
      const held=heldFrets && (songData.activeInstrument==='bass')===isBass;
      const signal=isBass?energy.bass:energy.mid;
      const playing=notes.length?age<(note?.durationSec||0)+.34:signal>.32;
      let lane=note?.lanes?.[0]??2;
      if(held) for(let j=0;j<5;j++) if(heldFrets[j]) lane=j;
      const fret=lane>=0 && lane<=4?lane/4:0;
      // The visible fretting wrist has a bounded travel speed. Chart
      // judgement is untouched; the hand approaches distant frets over
      // several frames instead of jumping 9cm in a single frame.
      const prior=r.slide??fret,next=ease(prior,fret,21);
      const maxSlide=(3.6+1.1*(r.solo||0))*safeDt;
      r.slide=prior+Math.max(-maxSlide,Math.min(maxSlide,next-prior));
      const rate=notes.length?countNotesInWindow(notes,songTime-.54,songTime+.08)/.62:signal*6;
      const intensity=performanceIntensity(rate,anim.currentBpm,signal,playing,soloActive&&!isBass);
      r.energy=ease(r.energy||0,intensity,7);
      const pulse=notes.length?Math.exp(-Math.max(0,age)*(13+Math.min(1,rate/8)*13)):playing?1-(beat*2-Math.floor(beat*2)):.5;
      const direction=(notes.length?i:Math.floor(beat*2))%2?1:-1;
      const tilt=anim.guitarTilt*(isBass ? 0.51:1);
      r.solo=ease(r.solo||0,soloActive&&!isBass?1:0,5);
      const sustain=note && note.durationSec>.45 && age>.1 && age<note.durationSec;
      r.ring=ease(r.ring||0,sustain?1:0,6);
      const accent=notes.length ? pulse*(note?.isChord?1:.52) : pulse*r.energy;
      r.ivyPose=!isBass&&ivySelected()&&!ivyError&&window.StageIvy?.getStatus().source===prefs.ivyOutfit;
      StageBand.pose(r,songTime,beat,safeDt,r.energy,tilt,0,r.solo,accent,r.ring);
      StageBand.playStrings(r,r.slide,pulse,direction,tilt,beat);
      if(!isBass && window.StageIvy){if(ivySelected()&&!ivyError&&window.StageIvy.getStatus().source===prefs.ivyOutfit){r.stagePoseBeat=beat;r.stagePoseTime=songTime;try{window.StageIvy.update(r,safeDt)}catch(e){ivyError=e.message;window.StageIvy.detach();console.warn('Ivy pose:',e.message);}}else window.StageIvy.detach();}
    }
    strings(guitarist,songData.guitarNotes,false);
    strings(bassist,songData.bassNotes,true);
    const vocalNow=isVocalsActiveAt(songTime,liveVocalRms);
    const shape=vocalNow && articulation(songTime);
    const mouth=liveVocalRms>.035?Math.min(1,liveVocalRms*6.2):
      shape ? shape[0] : vocalNow ? .51+.29*Math.sin(songTime*14.5):0;
    anim.vocalRound=ease(anim.vocalRound,shape?shape[1]:0,22);
    anim.vocalOpen=ease(anim.vocalOpen,mouth,22);
    anim.vocalPitchNorm=ease(anim.vocalPitchNorm,liveVocalPitch>36?
      Math.max(0,Math.min(1,(liveVocalPitch-48)/28)):.5+.25*Math.sin(songTime*2.4),9);
    anim.vocalActiveSmooth=ease(anim.vocalActiveSmooth,vocalNow?1:0,6);
    StageBand.pose(vocalist,songTime,beat,safeDt,anim.vocalActiveSmooth,0,0);
    animateDrums(songTime,energy,beat,safeDt);
    StageBand.sing(vocalist,songTime,beat,anim.vocalActiveSmooth,anim.vocalOpen,anim.vocalPitchNorm,anim.vocalRound);


    // Speaker grills subtly pump with the kick drum!
    const cabPump = 1 + anim.kickPulse * 0.022;
    for (let i = 0; i < ampSpeakerMeshes.length; i++) {
      ampSpeakerMeshes[i].scale.set(cabPump, cabPump, 1);
    }

    // --- 9. Update Foreground Crowd Silhouette Pit ---
    if (crowdHeads && dummyObj.obj) {
      const d = dummyObj.obj;
      const hype = spActive ? 1.85 : (rockMeter > 0.72 ? 1.35 : 0.95);
      anim.crowdLift=ease(anim.crowdLift,hype,4);
      for (let i = 0; i < crowdBaseData.length; i++) {
        const c = crowdBaseData[i];
        const jump = Math.abs(Math.sin(songTime * 4.12 + c.phase)) * 0.12 * anim.crowdLift;
        d.position.set(c.x, c.y + jump, c.z);
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        crowdTorsos.setMatrixAt(i, d.matrix);

        d.position.set(c.x, c.y + 0.52 + jump, c.z);
        d.updateMatrix();
        crowdHeads.setMatrixAt(i, d.matrix);

        const armRaise = c.raisesArm ? (spActive ? 0.55 : 0.34 + 0.12 * Math.sin(songTime * 5 + c.phase)) : -0.15;
        d.position.set(c.x - 0.28, c.y + 0.42 + jump + armRaise * 0.5, c.z);
        d.rotation.set(0, 0, 0.25);
        d.updateMatrix();
        crowdArmsL.setMatrixAt(i, d.matrix);

        d.position.set(c.x + 0.28, c.y + 0.42 + jump + (c.raisesArm ? armRaise * 0.45 : -0.1), c.z);
        d.rotation.set(0, 0, -0.25);
        d.updateMatrix();
        crowdArmsR.setMatrixAt(i, d.matrix);
      }
      crowdHeads.instanceMatrix.needsUpdate = true;
      crowdTorsos.instanceMatrix.needsUpdate = true;
      crowdArmsL.instanceMatrix.needsUpdate = true;
      crowdArmsR.instanceMatrix.needsUpdate = true;
    }

    // --- 10. Dynamic Stage Lighting, Volumetric Beams & Pyro ---
    const isLowRock = rockMeter < 0.28 && !spActive;
    // Ease the whole lighting rig. Keep motion phase continuous on deployment.
    const blend=1-Math.exp(-safeDt*4);
    for (let i = 0; i < parBeams.length; i++) {
      const b = parBeams[i];
      const f = parFlares[i];
      b.rotation.z = Math.sin(songTime * .72 + i * 0.95) * 0.42;
      b.rotation.x = -0.24 + Math.sin(songTime * 0.55 + i * 1.1) * 0.14;
      if (spActive) {
        tmpColor.setHSL(0.52 + 0.04 * Math.sin(songTime * 6 + i), 0.92, 0.62);
      } else if (isLowRock) {
        tmpColor.setRGB(0.88, 0.12, 0.10);
      } else {
        const hue = ((lineup==='goth'?(i%2 ? 0.74:.96):b.userData.baseHue) + 0.018 * Math.sin(songTime*.85)) % 1;
        tmpColor.setHSL(hue, 0.85, 0.55);
      }
      b.material.color.lerp(tmpColor,blend);
      f.material.color.copy(b.material.color);
      b.material.opacity=ease(b.material.opacity,(spActive?.105:.073)+anim.kickPulse*.009,4);
      f.material.opacity=ease(f.material.opacity,(spActive?.6:.47)+anim.kickPulse*.04,4);
    }
    keyLight.color.lerp(tmpColor.setHex(spActive?0xc8f6ff:isLowRock?0xff906e:0xffcfac),blend);
    keyLight.intensity=ease(keyLight.intensity,(spActive?.98:isLowRock?.91:.84)+anim.kickPulse*.024,4);
    rimLeftLight.color.lerp(tmpColor.setHex(spActive?0x28e0ff:isLowRock?0xd41414:lineup==='goth'?0xbd0845:0xff0127),blend);
    rimRightLight.color.lerp(tmpColor.setHex(spActive?0x52c8ff:isLowRock?0x9e1212:lineup==='goth'?0x6424ff:0x05acff),blend);
    scene.fog.color.lerp(tmpColor.setHex(spActive?0x061622:isLowRock?0x160303:0x030109),blend);

    updatePyro(safeDt, spActive);

    // --- 11. Smart Concert Camera Director (Hard-Cuts + Subtle Handheld Sway) ---
    updateCameraDirector(songTime, safeDt, {
      spActive,
      soloActive,
      audioEnergy: energy,
      liveVocalRms,
      isDownbeat
    });

    const preset = CAM_PRESETS[anim.currentCam] || CAM_PRESETS.STAGE;
    const shotAge = Math.max(0, songTime - anim.camCutTime);
    const driftT = Math.min(1, shotAge / 4.2);
    const swX = Math.sin(anim.camCutClock * 1.1 + anim.camSeed) * preset.swayX;
    const swY = Math.cos(anim.camCutClock * 0.85 + anim.camSeed) * preset.swayY;

    camera.position.set(
      preset.pos[0] + swX,
      preset.pos[1] + swY,
      preset.pos[2] + preset.dollyZ * driftT
    );
    camera.fov = 2*Math.atan(Math.tan(preset.fov*Math.PI/360)*Math.max(1,
      (['STAGE','ARENA','DUO'].includes(anim.currentCam)?1.54:1.04)/camera.aspect))*180/Math.PI;
    camera.updateProjectionMatrix();
    const focus=anim.currentCam==='BASS'?bassist:
      (anim.currentCam==='SOLO'||anim.currentCam==='GUITAR'?guitarist:null);
    const followX=focus?focus.hips.position.x*.67-focus.chest.rotation.z*.31:0;
    const followY=focus?(focus.hips.position.y-.895)*.82:0;
    camera.lookAt(preset.look[0]+swX*.25+followX,preset.look[1]+followY,preset.look[2]);

    renderer.render(scene, camera);
  }

  window.Stage3D = {
    isEnabled,
    setEnabled,
    getDimPct,
    setDimPct,
    setStageVisible,
    setSongData,
    renderFrame,
    getCurrentCameraLabel,
    forceNextCut,
    cycleCameraOverride,
    getCameraOverride,
    setGuestMode,
    getGuestRole: () => guestRole,
    performanceIntensity, getBandName: bandName,
    setCustomBand,
    getCustomBand: () => ({name:prefs.customName,cast:{...prefs.cast},active:prefs.band==='custom',ivyOutfit:prefs.ivyOutfit}),
    loadIvy:syncIvy, getIvyError:()=>ivyError
  };
})();
