/* Original touring quartet. All dimensions in stage units, +Z faces the room.
   Two 512 maps, a 128px face and a single indexed, weighted skin per performer. */
(function () {
  'use strict';
  const T = window.THREE;
  if (!T) return;
  const PI = Math.PI;
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const clamp = x => Math.max(0, Math.min(1, x));
  const ink = '#150f1a', silver = '#ddd0b6', coal = '#211c28';

  function paint(draw, size=512) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    const fill = (color, x, y, w, h) => {
      c.fillStyle = color;
      c.fillRect(x, y, w, h);
    };
    const path = (color, d, width = 0) => {
      const p = new Path2D(d);
      if (width) {
        c.strokeStyle = color;
        c.lineWidth = width;
        c.stroke(p);
      } else {
        c.fillStyle = color;
        c.fill(p);
      }
    };
    const spot = (color, x, y, r, h = r) => {
      c.beginPath();
      c.ellipse(x, y, r, h, 0, 0, PI * 2);
      c.fillStyle = color;
      c.fill();
    };
    let seed = 41;
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    draw(c, fill, path, spot, rand);
    const tex = new T.CanvasTexture(canvas);
    tex.encoding = T.sRGBEncoding;
    tex.anisotropy = 4;
    return tex;
  }

  // Row and column in the painted atlas. Measurements are relative to a
  // 313px tile: eyes, nostrils, lips, followed by the skull and nose profile.
  const faces = [
    [103,205,263, .090,.140,.97,.031,.467], [107,207,262, .100,.146,.94,.024,.459],
    [ 87,199,258, .124,.151,1.05,.045,.434], [ 88,203,261, .105,.138,1.11,.040,.419],
    [ 98,205,263, .095,.141,.96,.027,.461], [101,205,261, .100,.148,.91,.023,.482],
    [ 85,180,244, .115,.142,1.01,.036,.451], [ 85,175,227, .127,.155,.97,.028,.444],
    [ 97,206,262, .097,.142,1.03,.030,.433], [ 96,201,260, .101,.146,.97,.026,.450],
    [ 76,184,235, .134,.163,1.03,.048,.444], [ 76,168,230, .113,.149,1.04,.029,.463],
    [ 96,205,260, .087,.136,1.02,.029,.450], [ 98,173,234, .096,.146,.95,.023,.479],
    [ 89,184,252, .117,.145,1.06,.044,.426], [ 83,175,245, .125,.155,1.01,.038,.449],
    [ 81,188,246, .114,.147,1.02,.042,.486]
  ];
  // Per portrait in atlas order: chin width, chin projection, cheek width
  // at the zygoma, cheek relief, jaw corner height and nostril spacing.
  const contours=[
    [.035,.132,.143,.011,.058,.18],[.042,.129,.148,.009,.061,.20],
    [.058,.144,.151,.012,.048,.21],[.043,.134,.142,.012,.055,.23],
    [.037,.128,.141,.007,.063,.17],[.039,.131,.147,.005,.064,.21],
    [.051,.141,.146,.009,.051,.19],[.064,.139,.158,.005,.046,.26],
    [.039,.133,.145,.010,.057,.19],[.044,.130,.150,.008,.062,.17],
    [.068,.146,.160,.012,.044,.23],[.050,.141,.150,.007,.054,.24],
    [.033,.130,.139,.009,.065,.19],[.046,.137,.146,.005,.056,.17],
    [.054,.139,.148,.011,.049,.21],[.061,.144,.154,.013,.046,.23],
    [.052,.137,.144,.006,.056,.195]
  ];
  const portraits=[];
  function portrait(id, skin) {
    // Defer image decoding until the stage is enabled. Reuse the same image
    // for line-up changes. Only the four active portraits live on the GPU.
    const guest=id===16, key=guest?1:0;
    let atlas=portraits[key];
    if (!atlas) {
      atlas = document.createElement('img');
      portraits[key]=atlas;
      atlas.src = guest ? 'assets/stage-guest.jpg' : 'assets/stage-faces.jpg';
    }
    const resolution=128;
    const texture=paint((c, fill)=>fill(skin,0,0,512,512),resolution);
    function upload() {
      const c=texture.image.getContext('2d');
      c.setTransform(resolution/512,0,0,resolution/512,0,0);
      c.imageSmoothingQuality='high';
      const size=guest?1:4, w=atlas.naturalWidth/size, h=atlas.naturalHeight/size;
      const sx=id%4*w, sy=guest?0:Math.floor(id/4)*h;
      const [eye,nose,lip]=faces[id];
      // Register each facial feature to a corresponding ring of the face.
      const src=[2,eye*.55,eye,nose,lip-4,lip+4,312];
      const dst=[82,152,214,309,379,391,481];
      c.drawImage(atlas,sx+2,sy+2,w-4,6,0,0,512,83);
      for(let j=1;j<dst.length;j++) {
        c.drawImage(atlas,sx+2,sy+src[j-1]*h/313,w-4,(src[j]-src[j-1])*h/313,
          0,dst[j-1],512,dst[j]-dst[j-1]+1);
      }
      c.drawImage(atlas,sx+2,sy+h-8,w-4,6,0,480,512,32);
      // Bake this once per portrait. Sample both cheeks so the transition
      // follows the cast member's skin tone, including under coloured lights.
      const photo=c.getImageData(0,0,resolution,resolution);
      const dstRGB=photo.data, srcRGB=dstRGB.slice();
      const tone=[1,3,5].map(i=>parseInt(skin.slice(i,i+2),16));
      const gain=tone.map((channel,k)=>{
        let sum=0;
        for(let y=64;y<78;y++) for(let x=31;x<45;x++)
          sum+=srcRGB[4*(y*resolution+x)+k]+srcRGB[4*(y*resolution+resolution-1-x)+k];
        return Math.max(.77,Math.min(1.23,.22+.78*channel/(sum/392 || 1)));
      });
      const smooth=t=>clamp(t)**2*(3-2*clamp(t));
      for(let y=0;y<resolution;y++) for(let x=0;x<resolution;x++){
        const u=Math.abs((x+.5)/resolution-.5), v=(y+.5)/resolution;
        // Feather a rounded contour, narrowing below the cheekbones. The
        // outer texels are pure skin even when mipmaps sample across the seam.
        const radius=Math.hypot(u/.49,(v-.51)/.48);
        const mask=1-smooth((radius-.68)/.29);
        const i=4*(y*resolution+x);
        for(let k=0;k<3;k++){
          let value=tone[k];
          if(mask>0){
            const p=i+k, row=4*resolution;
            const soft=(4*srcRGB[p]+srcRGB[p-4]+srcRGB[p+4]+srcRGB[p-row]+srcRGB[p+row])/8;
            // Keep the eye makeup and lip line, simplify fine skin detail.
            const detail=Math.min(Math.abs(v-.418),Math.abs(v-.748));
            const painted=(soft+(srcRGB[p]-soft)*.44*(1-smooth(detail/.08)))*gain[k];
            const stepped=Math.round(painted/8)*8;
            value+=mask*(.46*painted+.54*stepped-value);
          }
          if(id===11 && v>.79) {
            const blend=smooth((v-.79)/.14)*(1-smooth((Math.abs(u)-.32)/.16));
            value+=blend*([39,24,25][k]+5*Math.sin(154*u+v*4)-value);
          }
          dstRGB[i+k]=value;
        }
      }
      c.putImageData(photo,0,0);
      texture.needsUpdate=true;
    }
    if(atlas.naturalWidth) upload();
    else {
      atlas.addEventListener('load',upload,{once:true});
      texture.addEventListener('dispose',()=>atlas.removeEventListener('load',upload));
    }
    return texture;
  }

  // Fibre strokes run lengthwise along curved hair cards. The alpha-tested
  // tips break up their silhouette without transparent sorting artefacts.
  function hairTexture() {
    return paint((c,fill,path,spot,rand)=>{
      for(let i=0;i<900;i++) {
        const x=rand()*512, finish=392+rand()*120-70*Math.abs(x/256-1);
        const lum=Math.round(101+rand()*151);
        const line='M'+x+' 0 q'+(rand()-.5)*24+' 180 '+(rand()-.5)*14+' '+finish;
        path('rgb('+lum+','+lum+','+lum+')',line,1+rand()*8);
      }
      c.globalCompositeOperation='source-atop';
      const gloss=c.createLinearGradient(0,0,0,512);
      for(const [v,col] of [[0,'#0000009e'],[.18,'#00000012'],[.27,'#fff5ce80'],[.35,'#ffd9cf15'],[.54,'#04041836'],[.68,'#ffeede43'],[1,'#00000074']]) {
        gloss.addColorStop(v,col);
      }
      c.fillStyle=gloss;
      c.fillRect(0,0,512,512);
    });
  }

  // Top half = vest and shirt. Lower quadrants = sleeves, trousers, tartan, hide and hardware.
  function wardrobe(role, skin, goth, style, guest, heavy) {
    const lead = role==='lead', punk = role==='voice' && !goth;
    return paint((c, fill, path, spot, rand) => {
      fill(style==='metal'?'#17161d':style==='goth'?'#231429':lead?'#33415b':'#201c24',0,0,512,512);
      fill(punk && style==='punk'?'#998871':'#130e1b',198,0,116,256);
      path(skin,'M208 0 H304 Q258 91 208 0');
      path(ink,'M208 0 Q256 92 304 0',9);
      c.save();
      c.translate(257,104);
      c.rotate(-.11);
      const print = punk && style==='punk'?'#221424':'#d0b694';
      c.fillStyle=print;
      c.textAlign='center';
      c.font='900 29px Impact, Arial Black, sans-serif';
      c.fillText(({goth:'VEIL',metal:'IRON',punk:'RIOT',rock:'SAINTS'})[style],0,-16,102);
      path('#c72739','M-35 -7 L19 -7 L1 19 L32 15 L-22 75 L-7 35 L-39 39Z');
      path(print,'M-48 5 L-16 14 L-9 30 L-41 19 L-27 21 L-39 15Z M48 5 L16 14 L9 30 L41 19 L27 21 L39 15Z');
      c.restore();
      for (const side of [-1,1]) {
        c.save();
        c.translate(256,0);
        c.scale(side,1);
        path(ink,'M50 0 L104 0 L75 62 L103 58 L55 180 L64 256 H46 L41 108 Z');
        path(style==='goth'?'#543044':lead?'#465976':'#353039','M54 0 L95 0 L66 66 L93 60 L49 153 L45 98Z');
        path('#e6caaa','M51 0 L42 119 L49 256 M114 0 L123 256',2);
        for (let i=0;i<8;i++) {
          spot(ink,57,80+i*22,5);
          spot(silver,56,79+i*22,3);
        }
        path(ink,'M68 147 H117 V207 L90 219 L68 207Z');
        path('#cbab7f','M70 151 H114 L91 165 Z',2);
        fill(side>0?'#ab1c32':'#151320',82,93,42,36);
        path(silver,'M90 123 L101 98 L111 125 M94 114 H108',4);
        c.restore();
      }
      fill(punk?'#231d29':skin,0,256,256,256);
      fill('#282534',256,256,128,256);
      for (let i=0;i<17;i++) {
        const y=275+rand()*212;
        path('#0c08157a','M260 '+y+' l110 -15 l-42 11Z');
      }
      for (const y of [327,367,378]) {
        fill('#110e19',290,y,62,7);
        for(let i=0;i<9;i++) fill('#aba6a175',284+rand()*23,y+rand()*9,rand()*45,1);
      }
      if (goth) {
        fill('#b0a1a0',256,256,128,256);
        c.save();
        c.beginPath(); c.rect(0,256,384,256); c.clip();
        for(let i=-256;i<650;i+=14) path('#190f24','M'+i+' 256 l180 256 M'+i+' 256 l-180 256',3);
        c.restore();
      } else if (!punk) {
        for(const x of [64,182]) {
          c.save();
          c.translate(x,318);
          path('#211e32','M0 71 Q-39 46 -30 16 L-48 -31 Q-18 -9 -6 21 L0 -39 L9 20 Q12 -8 48 -31 L29 18 Q43 36 0 71');
          path('#9e2531','M0 60 L-19 18 L0 32 L20 18Z');
          path('#211e32','M-31 45 Q-3 84 26 70 Q-36 89 8 139 Q-64 91 -31 45');
          c.restore();
        }
        fill(ink,0,285,256,7);
        fill(ink,0,294,256,3);
      } else {
        for(let i=0;i<16;i++) fill('#56434d',rand()*256,rand()*235+260,rand()*88,3);
      }
      fill(({punk:'#b9264d',metal:'#353141',goth:'#61142f',rock:'#81162a'})[style],384,256,128,128);
      for(let i=0;i<128;i+=32) {
        for(const [d,w,col] of [[0,13,'#0c102699'],[17,3,'#151326'],[24,1,silver]]) {
          fill(col,384+i+d,256,w,128); fill(col,384,256+i+d,128,w);
        }
      }
      if(goth) {
        if(style==='goth') {
          fill('#0d0e18',0,0,512,256);
          path(skin,'M158 0 Q242 76 354 0');
          path('#473950','M200 25 L249 80 L308 21 L279 146 L255 184 L224 128Z');
          fill('#12121b',0,256,256,256);
          fill(skin,0,279,256,92);
          fill('#0c283d',0,396,256,87);
          fill('#1d5980',256,256,128,256);
          for(let x=265;x<384;x+=61) fill('#729ebe',x,256,2,256);
          fill(ink,256,336,128,17);
          fill(silver,316,338,12,12);
        } else if(style==='punk' && role==='lead') {
          fill('#461461',0,0,512,512);
          fill('#8e52aa',225,0,60,256);
          path('#f7d8cb','M171 0 L210 0 L256 159 L302 0 H341 L256 171Z');
          path(ink,'M244 21 L268 21 L258 39 L271 96 L255 118 L242 96 L252 39Z');
          fill('#6d2688',384,256,128,128);
          for(let y=256;y<512;y+=54) {
            fill('#78b429',256,y,128,27);
            fill('#406c13',256,y+27,128,27);
          }
          fill(skin,256,256,128,89);
          fill(skin,0,440,256,72);
        } else if(style==='metal') {
          fill(skin,0,256,256,256);
          fill('#464633',256,256,128,256);
          for(let i=0;i<89;i++) spot(i%2?'#20231b':'#6d6747',265+rand()*105,261+rand()*232,rand()*17,rand()*8);
          fill('#17121b',0,0,512,256);
          fill(skin,0,142,512,114);
          path(skin,'M163 0 L255 98 L348 0Z');
          path(silver,'M188 0 L255 124 L324 0',3);
          spot(silver,256,124,9);
          path(ink,'M212 208 Q249 169 297 208 L263 193 L255 218 L247 193Z');
        } else if(style==='punk') {
          fill('#1d1721',0,0,512,256);
          fill(skin,0,256,256,256);
          fill('#42111e',0,410,256,88);
          fill('#18141c',256,256,128,256);
          for(const x of [154,255,353]) fill('#bb1832',x,0,3,512);
          path(silver,'M197 0 L257 62 L304 0',4);
        }
      }
      // Cut-and-sew jerseys, mesh panels, utility pockets and metal eyelets.
      if(heavy || (!guest && punk && style==='punk')) {
        const trim=heavy?'#c23636':'#e5e0c3';
        fill(heavy?'#191823':'#7c142c',0,0,512,256);
        path(trim,'M156 0 L255 65 L356 0 M35 0 L132 40 L127 256 M477 0 L380 40 L385 256',10);
        path(skin,'M191 0 L255 47 L321 0');
        for(const y of [195,217]) fill(trim,0,y,512,10);
        c.textAlign='center';c.font='900 137px Impact, Arial Black, sans-serif';
        c.fillStyle=trim;c.fillText(heavy?'07':'13',259,181,160);
        c.fillStyle='#eee4cc';c.fillText(heavy?'07':'13',255,176,160);
        fill(heavy?'#191823':'#7c142c',0,256,256,113);
        for(const y of [335,351]) fill(trim,0,y,256,9);
        if(!heavy) fill(skin,0,369,256,100);
      } else if(!guest && !goth && style==='metal') {
        fill('#110e13',0,0,512,256);
        path(skin,'M165 0 Q251 111 345 0');
        path('#8f272b','M164 0 Q251 118 347 0 M112 0 L138 65 L112 132 M400 0 L374 65 L400 132',6);
        for(let i=0;i<15;i++) {
          const x=153+i*14,y=80+Math.abs(7-i)*4;
          path('#dacbb3','M'+x+' '+y+' l17 -24 -8 30 8 13 -13 -6 -11 39 5 -46Z');
        }
        path('#92252d','M218 136 L256 159 L294 136 L256 214Z');
        path(ink,'M238 156 L256 168 L274 156 L256 179Z');
      } else if(!guest && goth && style==='goth' && role==='voice') {
        fill('#45172e',0,0,512,256);
        // Sweetheart edge, curved panel seams and a recessed centre busk.
        const edge='M121 0 Q148 76 189 56 Q228 31 256 64 Q284 31 323 56 Q364 76 391 0';
        path(skin,edge+'Z');
        path('#ad5065',edge,3);
        for(const side of [-1,1]){
          c.save(); c.translate(256,0); c.scale(side,1);
          path('#240e21','M12 65 Q40 106 88 64 M48 47 Q64 74 50 106',4);
          path('#84334c','M16 65 Q40 99 84 64',2);
          c.restore();
        }
        for(const x of [165,207,242,270,304,347])fill('#150e1c',x,63,5,193);
        for(let y=72;y<=219;y+=21) {
          path('#e3c9b0','M238 '+y+' l36 21 M274 '+y+' l-36 21',2);
          for(const x of [238,274])spot(silver,x,y,4);
        }
        fill('#201927',256,256,128,256);
      }
      if(guest) {
        // Rolled field jacket, ivory tee and layered pendants.
        fill('#49483e',0,0,512,256);
        path('#e1dcd0','M186 0 H326 L302 100 L313 256 H188 L207 123Z');
        path(skin,'M188 0 Q255 120 326 0');
        path('#352632','M182 0 C238 19 188 38 257 48 L219 38 L231 50 M201 2 L237 31 L206 20');
        for(const s of [-1,1]) {
          c.save();c.translate(256,0);c.scale(s,1);
          path(ink,'M70 0 H106 L87 49 L108 56 L49 158Z');
          path('#78776a','M72 0 H101 L80 50 L99 56 L50 137Z');
          path('#29282c','M96 78 H152 V140 L125 151 L96 140Z');
          path('#67675b','M99 81 H149 V138 L125 148 L99 138Z');
          path('#393934','M96 78 H152 L125 104Z');
          spot(silver,124,94,3);
          path('#272625','M64 0 L48 123 L63 256',5);
          for(let y=144;y<250;y+=28)spot(silver,62,y,3);
          c.restore();
        }
        path('#4c4749','M196 0 Q257 152 316 0 M195 0 L256 118 L312 0',3);
        path(silver,'M196 0 Q257 149 316 0 M195 0 L256 115 L312 0',1.5);
        path(ink,'M248 114 L263 114 L256 134Z');
        fill(skin,0,256,256,256);
        fill('#48493f',0,256,256,107);
        fill('#67685e',0,343,256,17);
        for(const y of [313,340,355,362])fill('#303030',0,y,256,3);
        const black='#292432';
        // Right arm. Web, violet spider and fine curved thorns past the wrist.
        for(let j=0;j<9;j++){
          c.save();c.translate(64,395);c.rotate(j*2*PI/9);
          path(black,'M0 0 L0 35',1.35);
          for(const r of [9,17,25,33])path(black,'M0 '+r+' q'+r*.32+' -'+r*.26+' '+r*.643+' -'+r*.234,1);
          c.restore();
        }
        spot('#79366c',67,385,4,6);
        for(const x of [-1,1]) for(let j=0;j<4;j++)path('#79366c','M67 385 l'+x*8+' '+(j*5-9)+' l'+(x*5)+' '+(j*5-8),1.6);
        path(black,'M29 410 Q99 437 51 482 Q37 491 53 512 M80 414 C96 453 25 437 54 473 Q91 504 73 512 M31 447 Q38 490 109 453 M65 432 L79 487 L31 510',2);
        for(let i=0;i<12;i++){
          const x=47+Math.sin(i*1.1)*16,y=427+i*7;
          path(black,'M'+x+' '+y+' l10 -5 -5 5 7 3 -9 -1 -2 6Z');
        }
        // Left forearm. Pixel band, skull, shades, crescent and butterfly.
        for(const [i,row] of ['010000010','001111100','011111110','110111011','111111111','101111101','101000101','000101000'].entries())
          for(let j=0;j<row.length;j++)if(row[j]==='1')fill(black,171+5*j,366+i*3,5,3);
        path(black,'M169 414 Q155 404 166 398 Q177 389 183 405 L179 413 V419 H168Z',2);
        spot(black,169,406,3);spot(black,177,406,3);
        spot(black,196,438,21);spot(skin,196,438,19);
        path(black,'M176 431 H216 Q212 451 197 435 Q179 449 176 431 M184 444 Q198 459 208 444 Q194 451 184 444');
        spot(black,217,402,8);spot(skin,221,400,7);
        path(black,'M193 482 C167 472 169 454 192 473 C211 452 222 471 193 482 M192 473 Q188 501 201 508 M173 487 Q222 495 230 464',2);
        fill(skin,384,256,128,128);
        path(black,'M426 256 C410 336 498 304 449 376 M462 256 Q402 306 461 356 M491 262 L452 296 L465 294 L444 321 M417 285 L455 312',3);
        path('#464049','M437 304 L441 318 L456 318 L444 327 L449 342 L437 333 L424 342 L429 327 L417 318 L432 318Z');
      }
      if(guest || heavy || (!goth && role==='voice')) {
        fill('#201f26',256,256,128,256);
        for(let y=269;y<512;y+=27)path('#3e3b46','M270 '+y+' l65 6 -29 -5 45 -7 -62 5Z');
        for(const x of [276,350])fill('#746e6c',x,256,1,256);
        fill('#131219',289,309,62,54);
        fill('#393942',292,312,56,48);
        path('#191820','M289 313 H351 L320 336Z');
        spot(silver,320,327,3);
      }
      if(guest || heavy || (punk && style==='punk')) fill('#26232d',0,215,512,41);
      fill('#201c26',384,384,128,128);
      for (let i=0;i<19500;i++) fill(i%2?'#ffffff15':'#05040e1b',rand()*512,rand()*512,1+rand()*3,rand()*2);
      for(let x=390;x<512;x+=13) {
        spot('#090713',x,411,6); spot(silver,x,409,4); spot('#fff',x-1,407,2);
      }
      fill('#fff',474,474,38,38);
    });
  }

  // Each line-up shares the instrument sockets. Silhouettes, face paint, build,
  // hair cut, wardrobe and the tempo of the body language vary by performer.
  const casts = {
    goth: {
      lead:  ['fall', '#100e1c','#593579','#bd938b',1.03],
      bass:  ['silk', '#061424','#167eac','#cfaca1',.94],
      voice: ['crown','#130e1b','#8b1238','#965c43',.91],
      kit:   ['crop', '#171219','#8d737b','#c39178',.99]
    },
    punk: {
      lead:  ['tails','#260c4f','#7d32bc','#d69674',.90],
      bass:  ['bob', '#180c1e','#af0d32','#c18971',.98],
      voice: ['hawk', '#6e0a16','#e34311','#c68257',1],
      kit:   ['crop', '#1d1112','#643920','#7d4127',.94]
    },
    metal: {
      lead:  ['mane','#462b1a','#b6884c','#b57959',1.09],
      bass:  ['waves','#6d310f','#d58227','#c29886',.95],
      voice: ['bald','#170f14','#542622','#8d513c',1.12],
      kit:   ['mane','#281210','#701f1c','#be8364',.98]
    },
    rock: {
      lead:  ['crop','#341916','#874128','#b87857',1],
      bass:  ['veil','#110d1c','#a70a36','#d09f91',.95],
      voice: ['veil','#2d1915','#7c4924','#b47a5c',1],
      kit:   ['fall','#130f17','#563a42','#c49077',.99]
    }
  };

  function create(role, ramp, style='rock', guest=false) {
    const [cut,hair,streak,skin,build]=guest?['guest','#110f16','#322631','#cb8965',.97]:casts[style][role];
    const id=guest?16:({goth:[2,0,1,3],punk:[5,4,6,7],metal:[10,8,11,9],rock:[14,12,15,13]})[style][['lead','bass','voice','kit'].indexOf(role)];
    const goth=!guest && id%4<2, heavy=id===7, loose=guest || heavy || id===6 || id===10 || id===15;
    const punk=role==='voice', kit=role==='kit', lead=role==='lead';
    const root = new T.Group(), bones = [], p=[], uv=[], indices=[[],[],[]], colors=[], joints=[], weights=[];
    const bone = (name, parent, x,y,z) => {
      const b = new T.Bone();
      b.name = name;
      b.position.set(x,y,z);
      b.slot = bones.push(b)-1;
      b.rest = V(x,y,z).add(parent.rest || V());
      parent.add(b);
      return b;
    };
    const hips = bone('pelvis',root,0,0,0);
    const chest = bone('spine',hips,0,.1,0);
    const head = bone('head',chest,0,.482,.049);
    const jaw = bone('jaw',head,0,.108,.063);
    const fringe = bone('locks',head,0,.265,0);
    const cloth=[0,0,512,256], sleeve=[0,256,256,256], jeans=[256,256,128,256];
    const plaid=[384,256,128,128], stud=[384,392,128,34], hide=[385,430,84,78], white=[486,486,12,12];
    const face=[0,0,512,512];
    // Profile rows run from sole to crown [height, half width, depth, forward, sideways, blend].
    function loft(b, rows, col, tile=white, n=12, second=b, sculpt=null) {
      const color = new T.Color(col).convertSRGBToLinear();
      const triangles = indices[+(tile===face)];
      const h = rows[rows.length-1][0], span = h - rows[0][0];
      rows.forEach(([y,w,d,z=0,x=0,mix=0],j) => {
        for(let i=0;i<=n;i++) {
          const u = i/n, a = (u-.5)*2*PI;
          const v = { x:x+w*Math.sin(a), y, z:z+d*Math.cos(a), u, t:(h-y)/span, mix, light:1 };
          if (sculpt) sculpt(v,a,i,j);
          const k=p.length/3;
          p.push(b.rest.x+v.x,b.rest.y+v.y,b.rest.z+v.z);
          colors.push(color.r*v.light,color.g*v.light,color.b*v.light);
          uv.push((tile[0]+2+(tile[2]-4)*v.u)/512,1-(tile[1]+2+(tile[3]-4)*v.t)/512);
          joints.push(b.slot,(v.anchor || second).slot,0,0);
          weights.push(1-v.mix,v.mix,0,0);
          if(i && j) triangles.push(k-n-2,k-n-1,k,k-n-2,k,k-1);
        }
      });
    }
    const band = (b,y,w,d,h,t=stud,col='#ffffff') =>
      loft(b,[[y-h,w*.97,d*.97],[y-h*.87,w,d],[y+h*.87,w,d],[y+h,w*.97,d*.97]],col,t,20);
    const gem = (b,x,y,z,r,col) => loft(b,[[-1,0],[-.32,1],[.5,.9],[1,0]].map(([h,k])=>[y+r*h,k*r,k*r,z,x]),col,white,6);

    const [eyePx,nosePx,lipPx,jawWidth,temple,aspect,nose,spacing]=faces[id];
    const [chin,projection,cheekWidth,relief,corner,alar]=contours[id];
    // Use the pupil separation as a ruler for the other landmarks.
    // Preserve the eye line under the fringe and adjust the lower face.
    // Compress the landmarks about the middle of the face, independently
    // of the skull. Leave room for temples, forehead and chin.
    const inset=.86, eyeY=.178, halfEyes=temple*Math.sin(spacing)*inset;
    const unit=halfEyes/78;
    const noseY=eyeY-.067*.42*inset-(nosePx-eyePx)*unit*.58;
    const lipY=noseY-.037*.45*inset-(lipPx-nosePx)*unit*.55;
    const chinY=.008+(lipY-.089)*.55;
    const lipDepth=.139+(projection-.135)*.35;
    const rings=[
      [chinY+.006,chin*1.19,.070,projection-.088,0,1],
      [chinY+.021,chin*1.58,.096,projection-.100,0,1],
      [lipY-.026,jawWidth,.115,projection-.116,0,1],
      [lipY-.003,jawWidth+.005,.128,lipDepth-.128,0,1],
      [lipY+.003,jawWidth+.006,.129,lipDepth-.128],
      [(lipY+noseY)*.5,jawWidth+.013,.126,.008],
      [noseY,Math.max(jawWidth+.016,cheekWidth*.92),.131,.003],[(noseY+eyeY)*.5,cheekWidth,.136,0],
      [.162,temple,.137,-.004],[eyeY,temple*.985,.137,-.005],
      [.196,temple,.145,-.005],[.224,temple*.975,.147,-.008],
      [.279,temple*.901,.136,-.01],[.318,temple*.605,.097,-.015],[.34,.005,.006,-.016]
    ];
    loft(head,rings,'#ffffff',face,48,jaw,(v,a,i,j)=>{
      const abs=Math.abs(a);
      // A consistent horizontal scale through the facial features keeps
      // cheek contours and the painted corners of the mouth in register.
      const ratio=halfEyes/Math.max(rings[j][1],jawWidth);
      const width=Math.asin(Math.min(.56,ratio*(j<6?.9:1)));
      // Keep pupils and lips registered. Stretch only the outer cheeks
      // around the temples to the ear, rather than clamping mid-cheek.
      const noseBand=j===6 ? .16 : j===7 ? .08 : j===5 ? .05 : 0;
      const arc=abs/width*(1+noseBand*Math.exp(-abs*abs*5));
      const wrapped=arc<=1 ? arc : 1+1.12*(1-Math.exp(-(arc-1)*.74));
      v.u=clamp(.5+Math.sign(a)*wrapped*.25);
      v.t=[1,.939,.846,.761,.74,.693,.604,.545,.474,.418,.341,.23,.095,.03,0][j];
      if(j<6) {
        const side=clamp((abs-.26)/1.07);
        v.y+=side*side*(3-2*side)*[.010,.009,corner-rings[2][0],.006,.005,.002][j];
        // Broader chin below the lip, breaking toward the jaw at each side.
        v.x*=1+.09*Math.sin(abs*2)*clamp((3-j)/2);
      }
      if(j===3||j===4) {
        v.mix*=clamp((.55-abs)*6);
        v.y+=.004*(id%3-1)*Math.sin(4*a);
      }
      // The portraits already paint in the nose shadows. Keep the relief
      // subtle and compress the tallest profiles a little more.
      const tip=.006+nose*.47;
      const ridge=Math.exp(-a*a*(j>=6 && j<=9?31:21)), cheek=Math.exp(-Math.pow((abs-.56)*4,2));
      v.z+=ridge*([0,0,.002,.004,.004,.001,tip,tip*.68,tip*.39,.006,.007][j]||0);
      if(j===7) v.z+=cheek*relief;
      if(j===6) v.z-=cheek*relief*.42;
      if(j===9) v.z-=Math.exp(-Math.pow((abs-spacing*inset)*5,2))*.006;
      if(j===10) v.z+=cheek*.006;
      v.y*=cut!=='bald' && j>11 ? Math.min(aspect,1.005) : aspect;
      if(!goth) v.x*=guest?.94:.96;
      // Occlusion beneath the fringe, brow ridge, lower lip and chin.
      v.light=[.51,.74,.89,.84,.9,.93,.97,1,.97,.86,.96,.85,.58,.46,.4][j];
      const sideShade=clamp((abs-.72)/.83);
      v.light*=1-.15*sideShade*sideShade*(3-2*sideShade);
      if(j<3) v.mix*=clamp((2.26-abs)*.77);
      if(j===3) v.mix=Math.max(v.mix,.36*clamp((1.52-abs)*1.4));
      if(j===9) v.z-=.006*cheek;
      if(j===10) v.z+=.005*cheek;
      if(j===6) v.z+=.004*Math.exp(-Math.pow((abs-alar*.86*inset)*17,2));
    });
    // Continue the jaw under the chin to the throat. Match the first
    // facial ring's positions and skin weights along the entire seam.
    loft(head,[[chinY-.002,0,0,.026],[chinY,.92*chin,.053,projection-.082],
      rings[0]],skin,white,48,jaw,(v,a,i,j)=>{
      const abs=Math.abs(a), side=clamp((abs-.26)/1.07);
      v.y=(v.y+.010*side*side*(3-2*side)*(j/2))*aspect;
      v.x*=1+.09*Math.sin(abs*2);
      if(!goth) v.x*=guest?.94:.96;
      v.mix=clamp((2.26-abs)*.77);
      v.light=[.28,.39,.51][j];
    });
    // Tubular metalwork shares the skinned mesh and texture with the hardware.
    function wire(b,points,r,color=silver,closed=false) {
      const curve=new T.CatmullRomCurve3(points.map(q=>V(...q)),closed);
      const tube=new T.TubeGeometry(curve,points.length*3,r,6,closed);
      const tint=new T.Color(color).convertSRGBToLinear(), offset=p.length/3;
      const pos=tube.attributes.position;
      for(let j=0;j<pos.count;j++) {
        p.push(b.rest.x+pos.getX(j),b.rest.y+pos.getY(j),b.rest.z+pos.getZ(j));
        uv.push(.96,.04);
        colors.push(tint.r,tint.g,tint.b);
        joints.push(b.slot,b.slot,0,0);
        weights.push(1,0,0,0);
      }
      for(const index of tube.index.array) indices[0].push(index+offset);
      tube.dispose();
    }
    if(guest) {
      const chrome='#aeb5bf';
      for(const s of [-1,1]) {
        const rim=[[.014,.196,.153],[.028,.204,.155],[.097,.203,.142],
          [.126,.197,.128],[.124,.162,.13],[.107,.152,.138],[.037,.151,.156],[.018,.16,.157]];
        wire(head,rim.map(([x,y,z])=>[s*x,y,z]),.0028,chrome,true);
        wire(head,[[s*.122,.19,.13],[s*.145,.192,.088],[s*.153,.176,-.01]],.0033,chrome);
      }
      wire(head,[[-.017,.19,.155],[0,.196,.16],[.017,.19,.155]],.0032,chrome);
      // Wearer's right brow, screen left in a front view.
      for(const [x,y,z] of [[-.076,.221,.124],[-.080,.199,.124]]) {
        gem(head,x,y,z,.009,'#999baa');
        gem(head,x-.001,y+.002,z+.005,.006,'#ffffff');
      }
      wire(head,[[-.076,.221,.124],[-.078,.21,.115],[-.080,.199,.124]],.0026,chrome);
    }
    // Neck, collar, ears, piercings.
    const neck=heavy?.099:goth?.059:.074;
    loft(chest,[[.392,neck*1.95,.101],[.449,neck*1.42,.093],[.48,neck*1.11,neck+.012,.007],
      [.535,neck,neck+.005,.002,0,.55],[.61,neck,.076,.008,0,1]],skin,white,18,head,
      (v,a,i,j)=>{v.light=[.92,.86,.75,.49,.31][j];});

    if(goth || punk&&!guest) band(chest,.5,.078,.09,.019);
    if(!kit && cut!=='tails' && !guest) {
      // Flattened curb chain at the throat, with a pick pendant.
      for(let i=-9;i<=9;i++){
        const a=i/9;
        gem(chest,.101*a,.415+.059*Math.abs(a),.149-.066*a*a,.007,silver);
      }
      loft(chest,[[.366,.002,.003,.174],[.398,.022,.005,.162],[.416,.015,.006,.153]],silver,white,6);
    }
    for(const s of [-1,1]) {
      loft(head,[[.103,.01,.01,0,s*.14],[.149,.028,.026,0,s*.149],[.195,.021,.021,-.012,s*.146],[.199,.001,.005,0,s*.143]],skin,white,8);
      gem(head,s*.15,.114,.021,.013,silver);
      if(goth) gem(head,s*.15,.09,.021,.015,'#ea263a');
    }
    // Each lock has a centre spline, a curved cross section, narrow tips
    // and root-to-tip weights. Long locks rotate around the nape, the bangs
    // have a separate, shorter swing. Card backs are visible in profile.
    const hasBangs=guest || ['tails','bob','crop'].includes(cut);
    const nape=bone('nape',head,0,.196,-.042);
    function lock(points,width,color,angle,twist=0,moving=nape) {
      const curve=new T.CatmullRomCurve3(points.map(q=>V(...q)));
      const tint=new T.Color(color).convertSRGBToLinear();
      const steps=points.length*2;
      for(let j=0;j<=steps;j++) {
        const f=j/steps, center=curve.getPoint(f), angleAt=angle+f*twist;
        const w=width*(.62+.42*Math.sin(PI*Math.sqrt(f)))*(1-.83*clamp((f-.72)/.28));
        const fitted=hasBangs && moving===fringe && points[0][2]>-.03 && points[0][1]>.34;
        const swing=(cut==='silk'||cut==='crown') ? clamp((f-.37)/.63) : f;
        const mix=swing*swing*(3-2*swing)*(fitted?.28:1);
        for(let i=0;i<5;i++){
          const side=i*.5-1, arch=(1-side*side)*.31;
          const k=p.length/3;
          const localX=center.x+w*(side*Math.cos(angleAt)+arch*Math.sin(angleAt));
          let localZ=center.z+w*(arch*Math.cos(angleAt)-side*Math.sin(angleAt));
          if(fitted && center.y<.319) {
            // Fit to the curved forehead, preserving a small gap for glasses.
            const cap=Math.sqrt(Math.max(.12,1-(localX/(temple+.012))**2));
            const skinZ=(.151-.034*clamp((center.y-.265)/.052))*cap;
            const clearance=guest && center.y<.224 ? .014 : .004;
            localZ+=(skinZ+clearance+.007*arch-localZ)*.86*clamp((.319-center.y)/.047);
          }
          p.push(head.rest.x+localX,head.rest.y+center.y,head.rest.z+localZ);
          uv.push(.012+i*.244,1-f);
          const light=1.48-.56*Math.abs(side);
          colors.push(tint.r*light,tint.g*light,tint.b*light);
          joints.push(head.slot,moving.slot,0,0);
          weights.push(1-mix,mix,0,0);
          if(i&&j) indices[2].push(k-6,k-1,k,k-6,k,k-5);
        }
      }
    }
    const short=cut==='bob'||cut==='crop'||cut==='tails', curls=cut==='waves'||cut==='mane';
    if(cut==='bald') {
      // A cropped beard, following the lower jaw even during open vowels.
      loft(head,[[-.018,.046,.039,.084],[-.012,.076,.059,.079],
        [.007,.098,.077,.064],[.038,.112,.093,.047],[.072,.124,.106,.019],
        [.112,.130,.096,.003]],'#291a1c',white,48,jaw,(v,a,i,j)=>{
        const side=clamp(Math.abs(a)/1.52);
        v.y+=.043*side*side+.002*Math.cos(17*a);
        v.z-=.022*clamp((j-2)/2)*(1-side);
        v.mix=clamp((2.26-Math.abs(a))*.77)*clamp((5-j)/2);
        v.light=(.62+.23*Math.cos(19*a)+.14*Math.sin(29*a+j*.53))*(.7+.13*j);
      });
      band(head,.267,.16,.169,.035,plaid);
    } else {
      // A low hairline at the nape and a high arch over the brows.
      // Continuous fitted scalp below the moving locks. Front rises over
      // the brows and the back extends below the occipital bone.
      loft(head,[[.055,.15,.149,-.021],[.173,.168,.17,-.014],[.26,.162,.169,-.012],
        [.312,.140,.144,-.006],[.347,.096,.099,-.01],[.365,0,0,-.015]],hair,white,40,head,(v,a,i,j)=>{
        const brow=clamp((Math.cos(a)-.36)*1.95);
        const edge=(hasBangs ? .162 : kit ? .195 : .210)*brow;
        v.y+=edge*[1,.61,.29,.12,0,0][j];
        if(j<3){
          const inset=brow*(hasBangs ? [.014,.013,.012] : [.076,.020,.013])[j];
          v.z-=inset;
          v.x*=1-brow*.16;
        }
        v.y+=.002*clamp((v.y-.28)*13);
        v.light=.74+.13*Math.cos(21*a);
      });
      // Fill the part beneath the moving cards, down to each temple.
      if(cut==='crown'||cut==='silk'){
        loft(head,[[.254,.166,.155,-.004],[.287,.159,.154,-.006],
          [.331,.132,.125,-.006],[.36,.084,.085,-.009],[.37,0,0,-.01]],
          hair,white,48,head,(v,a,i,j)=>{
            const part=cut==='crown' ? -.39 : 0;
            v.y-=clamp(Math.abs(a-part)*.82)*[.112,.055,.021,0,0][j];
            v.light=.95+.26*Math.cos(24*a);
          });
      }
      if(cut==='hawk') {
        for(let i=0;i<14;i++){
          const f=i/13,z=.135-f*.295, y=.256+Math.sin(f*PI)*.084;
          const tip=y+.171+.045*Math.sin(i*9)-.04*f;
          lock([[0,y,z],[.005,y+.065,z],[.022,tip-.062,z-.039],[.04*Math.sin(i*6),tip,z-.108]],
            .045,i%3?hair:streak,.12,.43,fringe);
        }
      } else {
        const length=({silk:.699,bob:.318,veil:.498,tails:.286,fall:.545,waves:.518,
          guest:.365,mane:.646,crop:.269,crown:.444})[cut];
        for(let i=0;i<32;i++) {
          const s=i%2?1:-1, u=Math.floor(i/2)/15, a=s*(.87+2.31*u);
          const x=Math.sin(a), z=Math.cos(a), wave=Math.sin(i*43.1);
          const near=clamp(1-u*4);
          const end=.365-length+(short ? .036:.069)*wave+(cut==='veil'?-.125*x:0);
          const flick=short ? .041:cut==='silk' ? .015:.048;
          const radius=guest?.171+.014*wave:curls ? .204:.165;
          const reach=radius+near*.015;
          const fold=guest?.022*wave:curls ? .026*wave:.009*wave;
          const drop=short ? .206:.136;
          const front=guest?-.059:near*(cut==='silk'?-.105:.069);
          const path=[[s*.009,.36,.069*z-.024],[.095*x,.337,.11*z-.013],
            [.154*x,.273,.148*z-.006],[radius*x+fold,drop,.17*z],
            [reach*x-fold,drop+(end-drop)*.43,.178*z+front*.38+fold],
            [(reach+.014)*x+fold,drop+(end-drop)*.75,.196*z+front-.012],
            [(reach+flick)*x-fold,end,.21*z+front-.039]];
          if(cut==='silk') {
            path[4][2]-=.031;
            path[5][2]-=.068;
            path[6][2]-=.085;
          }
          lock(path,(curls ? .063:.05)+.009*wave,
            i%5===1||cut==='bob'&&i%3||cut==='silk'&&i%3?streak:hair,a*.89,wave*.4);
        }
        // Face framing layers. Use a side part, split curtain or blunt bangs.
        const bangs=cut==='tails'||cut==='bob'||cut==='crop';
        const split=cut==='silk'||cut==='waves'||cut==='mane'||cut==='fall';
        for(let i=-6;i<=6;i++){
          const s=i<0?-1:1, u=Math.abs(i/6), x=i*.021;
          if(guest) {
            const wave=Math.sin(i*7.77+.39), crown=.366+.016*wave-.029*u*u;
            const tip=i<=-2?.237+.009*wave:.207+.014*wave-.038*u*u;
            const drift=.016*wave+.013*s;
            lock([[x*.35,.348,-.013],[x*.74,crown,.069-u*.031],
              [x+drift,.32+.029*wave-.036*u,.125-u*.033],
              [x+drift*.55,.27+.018*wave-.024*u,.161-u*.033],
              [x+.01*wave,tip,.174-u*.063]],.031,i%4?hair:streak,x*3,.51*wave,fringe);
            if(i%2===0) {
              lock([[x*.34,.341,.015],[x*.77,crown+.015,.061],
                [x+drift,.337+.021*wave-.025*u,.116-u*.024],
                [x+.036*s,.285+.01*wave-.023*u,.16-u*.038],
                [x+.026*s,tip+.019,.181-u*.049]],.023,i%3?hair:streak,x*3,-.49*wave,fringe);
            }
          } else if(split && Math.abs(i)<3) {
            lock([[0,.35,.024],[s*.037,.337,.11],[s*.089,.299,.14],
              [s*.137,.243,.126],[s*.15,.097+.056*u,.127]],
              .022,i%2?hair:streak,s*.24,.06,fringe);
          } else if(bangs) {
            lock([[x*.35,.357,.026],[x*.81,.319,.117-u*.045],[x,.271,.158-u*.049],
              [x+.015,.208-.056*u*u+.014*Math.sin(i*5),.173-u*.056]],.028,
              (i+6)%3?streak:hair,x*3,-.17,fringe);
          } else if(split) {
            const h=.288-.046*u;
            const y=.049+.045*Math.sin(i*3.1)-(short?0:.05*u);
            lock([[s*.006,.356,.025+u*.039],[s*(.039+u*.031),.342,.116-u*.04],
              [s*(.102+.037*u),h,.143-u*.048],[s*(.15+.029*u),.187,.104-u*.065],
              [s*(.139+.051*u),y,.128-u*.074],[s*(.171+.058*u),y-.098,.105-u*.08]],
              .026+u*.012,i%4?hair:streak,s*.214,s*.31);
          } else {
            const q=(i+6)/12;
            lock([[-.064,.339,.014],[-.051+q*.087,.354,.09],
              [.031+q*.105,.282+.051*q,.158-q*.069],[.12+q*.044,.187+.102*q,.147-q*.074],
              [.143+q*.081,.016+.186*q,.148-q*.061]],.041,i%3?hair:streak,.13,.29,fringe);
          }
        }
        if(cut==='tails'||cut==='crown') for(const s of [-1,1]) {
          loft(head,[[.277,.06,.073,-.044,s*.079],[.314,.069,.069,-.041,s*.105],
            [.35,.05,.053,-.046,s*.14],[.383,.038,.045,-.061,s*.167],
            [.399,.018,.02,-.067,s*.184]],hair,white,16);
          gem(head,s*.146,.353,-.047,.052,cut==='tails'?'#d8a02c':silver);
          for(let i=0;i<9;i++){
            const a=i*PI*2/9, x=s*.252+.041*Math.sin(a), z=-.08+.041*Math.cos(a);
            lock([[s*.122,.329,-.039],[s*.18,.408,z],[x,.37,z-.01],
              [x+s*.031,.186,z-.024],[x-s*.014,.031,z+.043],
              [x+s*.042,-.126+.054*Math.sin(i*8),z+.069]],
              .046,i%4?hair:streak,a,.56,fringe);
          }
        }
      }
      if(kit) {
        // The inner rim follows the hair cap instead of leaving an open cylinder.
        loft(head,[[.228,.154,.156,-.009],[.231,.179,.182,-.006],
          [.248,.18,.183,-.006],[.285,.174,.179,-.006],[.295,.154,.158,-.006],
          [.296,.137,.138,-.006]],'#ffffff',plaid,32);
      }
    }

    const shoulder=heavy?.307:(goth ? .199:lead ? .249:.237)*build, waist=heavy?.31:goth ? .129*build : loose ? .183*build : .184*build;
    // Tailor the clothed silhouette separately for each outfit.
    const hipWidth=goth ? .216+.014*build+(id%3)*.003 : .191;
    const bustDepth=goth ? [.048,.043,.039,.046][id>>2] : 0;
    const torsoRows=[
      [-.1,.135,.11],[-.05,.192,.133],[.046,.191,.14],[.128,waist,.116,0,0,.68],
      [.215,waist+.015,.13,0,0,1],[.317,shoulder*.85,.155,.011,0,1],
      [.407,shoulder*.94,.166,.016,0,1],[.49,shoulder+.014,.127,0,0,1],
      [.524,shoulder-.034,.117,0,0,1],[.568,.083,.086,0,0,1]
    ];
    if(goth) torsoRows.splice(6,0,[.347,.177,.14,.008,0,1],[.378,.182,.145,.012,0,1]);
    loft(hips,torsoRows,'#ffffff',cloth,cut==='crown'?64:32,chest,(v,a,i,row)=>{
      const j=goth && row>5 ? Math.max(5,row-2) : row;
      if(heavy){
        v.x=[.192,.254,.273,.312,.329,.32,.307,.318,.288,.116][j]*Math.sin(a);
        v.z=[.14,.176,.19,.228,.255,.24,.209,.168,.141,.098][j]*Math.cos(a)+[0,0,.005,.033,.048,.051,.035,.01,0,0][j];
      } else if(goth) {
        const front=Math.max(0,Math.cos(a));
        v.x=[.169,hipWidth,hipWidth*.94,waist+.017,waist,.154*build,.165*build,
          .175*build,.183*build,shoulder,shoulder-.034,.073][row]*Math.sin(a);
        v.z=[.112,.158,.146,.114,.101,.121,.133,.141,.145,.122,.103,.08][row]*Math.cos(a)
          +[0,-.018,-.012,0,0,.005,.009,.012,.013,0,0,0][row];
        const fullness=[0,0,0,0,0,.08,.66,1,.76,0,0,0][row];
        const panel=.68+.32*Math.exp(-(((Math.abs(a)-.46)/.33)**2));
        if(cut==='crown') {
          // Fitted panels share the ribcage mesh. Shape each side about
          // its own seam, with a shallower bridge under the laces.
          const cup=Math.exp(-(((Math.abs(a)-.54)/.39)**2));
          const depth=[0,0,0,0,0,.005,.045,.075,.062,.007,0,0][row];
          v.z+=front*depth*(.13+.87*cup);
          v.x*=1+.056*fullness*front;
          v.light*=1-fullness*front*(1-cup)*.24;
        } else v.z+=front**2*panel*bustDepth*fullness;
        if(row===5) v.light*=1-.19*front;
        if(row===6) v.light*=1-.09*front;
      } else if(guest || id===6 || id===15){
        v.x*=1+.127*clamp((.51-v.y)*3);
        v.z*=1+.18*clamp((.51-v.y)*3);
      }
      if(!goth && !heavy && !loose){
        // Blend the waistband into the ribcage for fitted men's shirts.
        v.x*=[1,1,1,1.025,1.035,1,1,1,1,1][j];
        v.z*=[1,1,1,1.12,1.08,1,1,1,1,1][j];
      }
      if(!goth && (j===6||j===5)) v.z+=Math.max(0,Math.cos(a))*.012*Math.abs(Math.sin(a*3));
      if(j>=5 && j<=8) {
        const side=Math.abs(Math.sin(a));
        v.x*=1+side*[.06,.105,.065,.09][j-5];
        v.y+=side*side*[-.008,.003,.012,.008][j-5];
        v.light*=1-.28*side**6*clamp((.49-v.y)*9);
      }
      if(j===9) v.light=.64;
      if(j===9) v.y-=.038*clamp(1-Math.abs(a)*1.4);
      if(j<=2) {
        v.light=.44;
        if(guest || heavy || id===6) v.t=.87;
      }
    });
    if(goth) {
      loft(hips,[[-.008,hipWidth+.006,.173,-.007],[.001,hipWidth+.009,.175,-.007],
        [.049,hipWidth-.002,.162,-.006],[.073,hipWidth-.018,.147,-.008],
        [.075,hipWidth-.045,.126,-.009]],cut==='tails'?'#86c51e':'#ffffff',cut==='tails'?white:stud,32);
    } else {
      band(hips,.036,heavy?.282:loose?.231:.201,heavy?.207:loose?.17:.15,.044);
    }
    gem(hips,0,.035,heavy?.206:goth?.168:loose?.172:.149,.043,silver);
    if(!kit && cut!=='tails') {
      const w=goth?hipWidth:loose?.226:.196;
      for(let j=0;j<2;j++) {
        const points=[[-.05,.047,.165],[-w*.53,-.054-j*.036,.18],[-w,-.082-j*.044,.119],[-w*1.12,-.042-j*.042,.02],[-w,.049,-.04]];
        wire(hips,points,.0045,'#ada3a2');
        for(const [x,y,z] of points) gem(hips,x,y,z,.009,silver);
      }
    }
    const skirtStart=p.length/3;
    if(goth && (style==='rock'||cut==='tails'||cut==='crown')) loft(hips,[[-.235,.376,.338,.036],[-.181,.344,.298,.029],[-.036,.26,.192,.005],[.012,hipWidth,.151]],'#ffffff',plaid,48,hips,
      (v,a,i,j)=>{
        // Keep the front pleats tucked under the guitar at the hip.
        if(lead && v.z>0) v.z*=1-.48*clamp((.15-v.x)*5)*clamp(-v.y*9);
        if(i%2){v.z*=.96;v.x*=.95;v.light=.53;}
        if(!j)v.y+=.012*Math.sin(5*a);
      });

    const skirtEnd=p.length/3;

    const pluck=[];
    function limb(s, leg) {
      const base = leg?hips:chest, len=leg ? 0.46:goth ? 0.313:.349;
      const top=bone((leg?'hip':'shoulder')+s,base,s*(leg ? heavy?.136:goth?.115:.097:shoulder),leg?0:.366,0);
      const mid=bone((leg?'knee':'elbow')+s,top,0,-len,0);
      const end=bone((leg?'ankle':'wrist')+s,mid,0,-len,0);
      const scale=heavy?(leg?1.27:1.16):leg?(goth ? .92:1):(goth ? .715:punk ? .84:.89)*build;
      const profile=leg?[
        // Ankle, tapering shin, high rear calf, patella and upper thigh.
        [-.94,.049,.053],[-.825,.048,.052],[-.747,.055,.061,-.006],
        [-.662,.074,.086,-.018],[-.594,.081,.093,-.020],[-.542,.072,.076,-.009],
        [-.503,.062,.065,.001],[-.466,.069,.076,.010],[-.436,.071,.074,.011],
        [-.401,.066,.070,.005],[-.344,.076,.085,.007],[-.245,.091,.106,.009],
        [-.147,.107,.122,.003],[-.068,.112,.123],[0,.101,.101],[.052,.049,.048]
      ]:[
        [-2*len-.02,.041,.046],[-2*len+.046,.048,.049],[-1.45*len,.077,.075,.009],
        [-1.23*len,.082,.079],[-len,.067,.067,-.01],[-.81*len,.075,.076],
        [-.5*len,.093,.096,.012],[-.36*len,.085,.088],[-.072,.097,.097],
        [0,.094,.098],[.043,.08,.08],[.073,.053,.054],[.088,.009,.012]
      ];
      loft(top,profile,'#ffffff',leg?jeans:guest?[s<0?0:128,256,128,256]:sleeve,14,mid,(v,a,i,j)=>{
        v.mix=clamp((-v.y-len)/.14+.5);
        v.x*=scale; v.z*=scale;
        if(leg) {
          if(goth) v.x*=1+.11*clamp((.34+v.y)/.22);
          else if(!heavy) v.x*=1+.07*clamp((.36+v.y)/.25);
          const h=-v.y, front=Math.max(0,Math.cos(a));
          const knee=Math.exp(-(((h-len)/.047)**2));
          const calf=Math.exp(-(((h-.615)/.083)**2));
          // The inside calf sits lower. A flatter front plane catches the
          // stage light and separates the kneecap from the shin.
          v.x+=s*.007*(calf-knee);
          v.z+=front**5*(.011*knee+.005*calf);
          v.light*=1-.15*calf*(1-front)-.22*Math.exp(-(((h-.507)/.027)**2));
          v.mix=clamp(.5+(h-len)/(.115+.073*front));
          if(loose) {
            // Keep the seat generous, break the denim at the knee and cuff.
            const fullness=heavy?1.04:guest?1.13:1.09;
            const fold=[1.49,1.54,1.32,1.15,1.07,1.09,1.12,1.06,1.13,1.09,1.13,1.11,1.03,1,1,1][j];
            v.x*=fullness*fold;
            v.z*=fullness*fold;
            if(j===7||j===9)v.light*=.79;
          }
          if(cut==='waves' && h>.64){
            const hem=clamp((h-.64)/.28);
            v.x*=1+1.84*hem*hem;
            v.z*=1+1.49*hem*hem;
          }
          if((cut==='tails'||cut==='crown'||cut==='veil'&&goth) && h<.30) {
            const hidden=clamp((.30-h)/.17);
            v.z*=1-.39*hidden; v.x*=1-.27*hidden;
            v.light*=1-.68*hidden;
          }
        }
        if(!leg && (guest||heavy||id===6) && j>=5) {
          v.x*=1.055;v.z*=1.055;
          if(j===5)v.light=.53;
        }
        // Pin the sleeve top to the clavicle. Blend to full arm rotation
        // below the deltoid so a raised elbow cannot detach the shoulder.
        if(!leg && j>=7){
          const inner=clamp(.5-s*Math.sin(a)*.5);
          v.anchor=chest;
          v.mix=clamp([.025,.18,.49,.77,.94,1][j-7]+inner*.15);
          v.x-=s*[0,.002,.006,.02,.052,.095][j-7];
          v.light*=1-.34*inner*clamp((.055-v.y)*7);
        }
        if(!leg && j===4) {
          v.light=.78;
          v.x*=1.06;
          v.z*=1.09;
        }
        if(!leg && !punk && !guest) v.u=clamp(v.u+s*.10);
      });
      if(leg) {
        const shaft=goth?(cut==='tails' ? 0.144:style==='metal' ? 0.153:.364):.235;
        // Keep the sole planted, but bind the shaft and its straps to the shin.
        const boot=heavy?1.23:goth?.87:loose?1.08:1;
        const cuff=shaft<.16?.079:.099;
        loft(end,[[-.11,.001,.003,.065],[-.108,.104,.19,.07],[-.078,.104,.19,.07],
          [-.073,.099,.184,.07],[-.043,.098,.179,.069],[-.009,.087,.134,.036],
          [.031,.074,.091,.012],[.074,.070,.078],[shaft-.049,cuff*.94,cuff,-.009],
          [shaft-.009,cuff,cuff+.005,-.009],[shaft,cuff+.003,cuff+.008,-.009],
          [shaft+.004,cuff*.78,cuff*.81,-.009]],
          '#ffffff',hide,16,mid,(v,a,i,j)=>{
            v.mix=clamp((v.y+.02)/.105);
            v.x*=boot;
            if(j>5) v.z*=boot;
            if(j<3)v.light=.48;
          });
        band(mid,shaft-.026-len,(cuff+.005)*boot,(cuff+.017)*boot,.016,goth?hide:stud);
        band(mid,.074-len,.076*boot,.084*boot,.011,hide);
        if(cut==='silk') for(const h of [.165,.258]) band(mid,h-len,(.079+h*.09)*boot,(.087+h*.11)*boot,.018,white,'#8e98b5');

      } else {
        // Taper the cuff down to the wrist. Close its end around the hand.
        if(guest) {
          band(top,-.227,.113,.117,.027,white,'#68675c');
          if(s>0) {
            band(mid,-len+.036,.055,.057,.021,white,'#a5a9af');
            loft(mid,[[-len+.008,.026,.008,.055],[-len+.059,.026,.008,.055]],ink,white,8);
          }
        } else {
        loft(mid,[[-len+.014,.036,.035],[-len+.017,.056*scale,.057*scale],
          [-len+.044,.06*scale,.061*scale],[-len+.145,.081*scale,.083*scale],
          [-len+.159,.076*scale,.078*scale],[-len+.162,.058*scale,.062*scale]],'#ffffff',hide,14);
        for (const y of [.041,.134]) band(mid,-len+y,(.053+.244*y)*scale,(.055+.246*y)*scale,.014);
        }
        // Seal the distal edge of the sleeve around the pivot.
        loft(mid,[[-len-.029,0,0],[-len-.02,.041*scale,.046*scale],
          [-len+.004,.042*scale,.047*scale]],guest?skin:ink,white,14);
        // Closed joint centred on the pivot covers the sleeve even in full flexion.
        const radius=heavy?.046:goth?.032:.038;
        loft(mid,[-1,-.72,-.35,0,.35,.72,1].map(t=>{
          const r=radius*Math.sqrt(1-t*t);
          return [-len+t*radius,r,r];
        }),skin,white,14);
        if(kit) {
          // Palm heel continues forward from the forearm. The relaxed fingers
          // curl around the shaft on a separate pivot inside that palm.
          const grip=bone('grip'+s,end,0,-.061,0);
          loft(end,[[-.083,0,0],[-.064,.042,.038],[-.043,.044,.039],
            [-.017,.037,.036],[.008,.035,.034],[.026,0,0]],skin,white,14);
          loft(grip,[[-.056,0,0,.018],[-.043,.032,.024,.018],
            [-.022,.043,.031,.018],[.02,.043,.031,.018],[.044,.033,.026,.016],
            [.055,0,0,.012]],skin,white,14);
          for(let f=0;f<4;f++){
            const y=-.034+.023*f, r=f===3?.0105:.012;
            const pts=[[s*.024,y,.023],[s*.036,y,.002],[s*.029,y,-.017],
              [s*.004,y,-.024],[-s*.016,y,-.012]];
            wire(grip,pts,r,skin);
            gem(grip,...pts[4],r,skin);
          }
          wire(grip,[[-s*.021,.023,.02],[-s*.038,-.007,.006],
            [-s*.029,-.035,-.009],[-s*.013,-.045,-.012]],.016,skin);
          gem(grip,-s*.013,-.045,-.012,.016,skin);
          return {base,top,mid,end,len,s,grip};
        }
        const inked=guest && s<0;
        const fretting=s>0 && (lead || role==='bass');
        const closed=punk && s<0, looseHand=punk && s>0;
        const width=goth?.89:heavy?1.06:1;
        // Narrow wrist and metacarpals with a soft transition from the arm.
        loft(end,[[-.102,0,0],[-.097,.04,.019,.004],[-.077,.052,.028],[-.046,.043,.031],
          [-.013,.033,.031],[.011,.033,.032],[.033,.03,.029],[.037,0,0]],
          inked?'#ffffff':skin,inked?plaid:white,14,mid,(v,a,i,j)=>{
            v.x*=width;
            v.mix=[0,0,0,0,.07,.47,.92,1][j];
          });
        for(let f=0;f<4;f++){
          const x=(f-1.5)*.024*width;
          const length=[.053,.06,.053,.041][f];
          const knuckle=-.079+Math.abs(f-1)*.002;
          const bend=looseHand?.29:fretting?.67:closed?1.17:.83+.105*f;
          // Round each joint along the curved finger, including a closed tip.
          const pts=[[x*.88,-.062,.003],[x,knuckle,.009]];
          let y=knuckle,z=.009;
          for(const [part,angle] of [[.49,.34],[.51,1.34],[.43,1.94]]) {
            y-=length*part*Math.cos(angle*bend);
            z-=length*part*Math.sin(angle*bend);
            pts.push([x+(f-1.5)*(looseHand?.006:.001),y,z]);
          }
          const finger=role==='bass' && s<0 && f>=2;
          const joint=finger?bone(f===3?'index':'middle',end,x,knuckle,0):end;
          if(finger) {
            pluck.push(joint);
            for(const q of pts){q[0]-=x;q[1]-=knuckle;}
          }
          wire(joint,pts,(f===3?.009:.011)*width,skin);
          gem(joint,...pts[4],(f===3?.009:.011)*width,skin);
          if(guest && (f===1 || f===3)) loft(end,[[-.092,.014,.017,.007,x],[-.084,.014,.017,.008,x]],silver,white,8);
        }
        if(s>0 && (lead || role==='bass')) {
          // The thumb passes below the binding before curling behind the neck.
          loft(end,[[-.114,.016,.017,-.119,-.031],[-.065,.019,.021,-.121,-.047],
            [-.036,.022,.022,-.093,-.055],[-.027,.023,.03,-.034,-.047],[-.013,.018,.016,0,-.021]],skin,white,8);
        } else if(looseHand){
          wire(end,[[-.021,-.021,0],[-.042,-.052,-.007],[-.057,-.083,-.022]],.014,skin);
          gem(end,-.057,-.083,-.022,.014,skin);
        } else {
          loft(end,[[-.102,.015,.017,-.074,-s*.025],[-.078,.019,.019,-.051,-s*.045],
            [-.051,.022,.023,-.021,-s*.042],[-.016,.01,.012,0,-s*.024]],skin,white,8);
        }
      }
      return {base,top,mid,end,len,s,elbowWeb:guest && !leg && s<0};
    }
    const left=limb(1,false), right=limb(-1,false), legs=[limb(-1,true),limb(1,true)];
    // Blend the side pleats with the thigh on their own side of the body.
    // Keep the belt rigid so the skirt fans out on a wide step.
    for(let i=skirtStart;i<skirtEnd;i++){
      const side=p[i*3]>0?1:0;
      const weight=(lead && !side && p[i*3+2]>0?.28:.52)*clamp(-p[i*3+1]*6)*clamp(Math.abs(p[i*3])*6);
      joints[i*4+1]=legs[side].top.slot;
      weights[i*4]=1-weight;
      weights[i*4+1]=weight;
    }
    const geo=new T.BufferGeometry();
    for(const [name,data,size] of [['position',p,3],['uv',uv,2],['color',colors,3],['skinWeight',weights,4]]) {
      geo.setAttribute(name,new T.Float32BufferAttribute(data,size));
    }
    geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(joints,4));
    geo.setIndex(indices.flat());
    geo.addGroup(0,indices[0].length,0);
    geo.addGroup(indices[0].length,indices[1].length,1);
    geo.computeVertexNormals();
    geo.addGroup(indices[0].length+indices[1].length,indices[2].length,2);
    const expression={value:new T.Vector4(0,0,0,0)};
    const materials=[wardrobe(role,skin,goth,style,guest,heavy),portrait(id,skin),hairTexture()].map((map,index)=>{
      const mat=new T.MeshToonMaterial({map,vertexColors:true,skinning:true,gradientMap:ramp,side:T.DoubleSide});
      if(index===2) {
        mat.alphaTest=.39;
        mat.color.setRGB(1.34,1.34,1.34);
      }
      mat.customProgramCacheKey=()=>index===1?'portrait':'stage';
      mat.onBeforeCompile=shader=>{
        if(index===1) {
          shader.uniforms.expression=expression;
          shader.fragmentShader='uniform vec4 expression;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
            vec2 uvFace=vUv;
            float x=abs(vUv.x-.5);
            float y=((1.-vUv.y)*512.-2.)/508.;
            float eye=1.-smoothstep(.085,.186,abs(x-.25));
            float lid=eye*expression.x*(1.-smoothstep(.015,.095,abs(y-.418)));
            uvFace.y+=lid*(y<.418?.07:-.068);
            uvFace.y+=expression.y*eye*(1.-smoothstep(.02,.07,abs(y-.34)))*(.33-x)*.22;
            vec4 texelColor=mapTexelToLinear(texture2D(map,uvFace));
            texelColor.rgb*=1.-lid*(1.-smoothstep(.004,.016,abs(y-.418)))*.85;
            float gap=(y-.74)/.021;
            float shape=x/(.199-.075*expression.w);
            if(gap>0. && gap<1. && shape<1. && expression.z>.065) {
              float curve=shape*shape;
              float edge=.19*curve;
              vec3 inside=vec3(.024,.003,.009);
              if(gap<.21-.11*curve) inside=vec3(.58,.47,.35);
              if(gap>.72+.23*curve) inside=vec3(.28,.047,.061);
              texelColor.rgb=mix(texelColor.rgb,inside,
                smoothstep(edge,edge+.07,gap)*smoothstep(edge,edge+.07,1.-gap)*(1.-smoothstep(.83,1.,shape)));
            }
            diffuseColor*=texelColor;`);
        }
        shader.fragmentShader=shader.fragmentShader.replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
          'outgoingLight += mix(vec3(0.36,0.009,0.033),vec3(0.008,0.22,0.44),smoothstep(-0.2,0.2,normal.x))*pow(1.0-abs(normal.z),2.0); outgoingLight *= smoothstep(0.0,0.29,abs(normal.z))*0.9+0.10;\ngl_FragColor = vec4( outgoingLight, diffuseColor.a );');
      };
      return mat;
    });
    const mesh=new T.SkinnedMesh(geo,materials);
    mesh.name=role;
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new T.Skeleton(bones));
    if(goth) head.scale.set(.84,.898,.86);
    else if(heavy) head.scale.set(1.035,1,1.02);
    else head.scale.set(.89,.972,.933);
    mesh.frustumCulled=false;
    return {id,guest,pluck,expression,nape,root,hips,chest,head,jaw,fringe,left,right,legs,role,style,mesh,pick:0,lag:0,velocity:0};
  }

  const down=V(0,-1,0), dir=V(), bend=V(), upper=V(), lower=V(), target=V(), pole=V();
  const inv=new T.Quaternion(), frame=new T.Quaternion(), turn=new T.Quaternion(), euler=new T.Euler();
  const baseMatrix=new T.Matrix4(), hand=V();
  // Targets are expressed in the performer's stage frame. Preserve end rotation
  // independently of the elbow so the fingers travel with the fretboard.
  const planeNormal=V(), radial=V();
  function solve(chain, goal, px,py,pz, rotation, guard=null) {
    const {base,top,mid,end,len}=chain;
    base.updateMatrix();
    baseMatrix.copy(base.matrix);
    if(base.parent.isBone) baseMatrix.premultiply(base.parent.matrix);
    frame.setFromRotationMatrix(baseMatrix).invert();
    dir.copy(goal).applyMatrix4(baseMatrix.invert()).sub(top.position);
    const reach=dir.length();
    dir.normalize();
    bend.set(px,py,pz).applyQuaternion(frame);
    bend.addScaledVector(dir,-bend.dot(dir)).normalize();
    const half=reach*.5;
    const rise=Math.sqrt(Math.max(.00005,len*len-half*half));
    if(guard) {
      // Intersect the elbow circle with the half-space in front of the
      // guitar. Take the nearest legal bend, keeping the wrist fixed.
      planeNormal.set(0,0,1).applyQuaternion(guard.quaternion).applyQuaternion(frame);
      const center=.19-half*dir.dot(planeNormal);
      radial.copy(planeNormal).addScaledVector(dir,-dir.dot(planeNormal));
      const projectedRadius=rise*radial.length();
      if(projectedRadius>1e-6) {
        radial.normalize();
        const limit=Math.min(.998,(.126-center)/projectedRadius);
        const current=bend.dot(radial);
        if(current<limit) {
          bend.addScaledVector(radial,-current).setLength(Math.sqrt(1-limit*limit));
          bend.addScaledVector(radial,limit);
        }
      }
    }
    upper.copy(dir).multiplyScalar(half).addScaledVector(bend,rise);
    lower.copy(dir).multiplyScalar(half).addScaledVector(bend,-rise);
    mid.position.y=-upper.length();
    end.position.y=-lower.length();
    upper.normalize();
    if(chain.elbowWeb) {
      // The centre of the web is at U=.5 (+Z). Align that meridian with
      // the back of the elbow on both links, away from the flexion crease.
      const up=dir.copy(upper).negate();
      radial.crossVectors(upper,lower).normalize();
      planeNormal.crossVectors(radial,up);
      top.quaternion.setFromRotationMatrix(baseMatrix.makeBasis(radial,up,planeNormal));
    } else top.quaternion.setFromUnitVectors(down,upper);
    inv.copy(top.quaternion).invert();
    mid.quaternion.setFromUnitVectors(down,lower.normalize().applyQuaternion(inv));
    end.quaternion.copy(mid.quaternion).invert().multiply(inv).multiply(frame).multiply(rotation);
  }

  // Width, stagger, planted side, pelvis, lean, twist, shoulder slope,
  // neck angle, strap height and offbeat step. Each player owns a stance.
  const stances = {
    goth: {
      lead: [.35, .18, 1, .872, .19, -.19, -.12, -.98, .13, .07],
      bass: [.25,-.21,-1, .925, .03,  .28,  .13,-1.05, .09, .04]
    },
    punk: {
      lead: [.34,-.16,-1, .85, .13, .18, .16,-1.35, .137,.22],
      bass: [.31, .19, 1, .88, .22,-.13,-.09,-1.4, .045,.17]
    },
    metal: {
      lead: [.453, .095, 1, .787, .35, .08, .125,-1.17,.064,.035],
      bass: [.39,-.164,-1, .824, .18,-.21, -.16,-1.29,.076,.085]
    },
    rock: {
      lead: [.33,-.218,-1, .89, .089, .26,-.182,-1.06,.105,.14],
      bass: [.28, .18, 1, .90, .10, -.21, .19,-1.32,.084,.085]
    }
  };

  // The bassist anchors one foot, moves the other heel on the offbeat
  // and lets the bass neck trail the hips. The bass chart drives the nods.
  function bassPose(r,t,beat,dt,activity,tilt,accent,ring) {
    const [width,stagger,side,level,lean,yaw,slope,angle,strap]=stances[r.style].bass;
    const metal=r.style==='metal', punk=r.style==='punk';
    const phase=beat*PI+r.id*.81;
    const sway=Math.sin(phase*.5), response=Math.cos(phase*.5-.48);
    const drive=.18+.82*activity;
    const groove=(.5+.5*Math.sin(phase-.65))*drive;
    const bounce=Math.max(0,Math.sin(beat*2*PI-.7))*drive;
    r.attack=(r.attack||0)+(accent-(r.attack||0))*(1-Math.exp(-dt*22));
    const hit=r.attack;
    const low=metal?.066:punk?.052:.032;
    r.hips.position.set(side*.045+(punk?.119:.082)*sway*drive,
      level+.019-low*groove-.032*hit,-.046+.032*response);
    r.hips.rotation.set(.02,yaw*.61-.11*response,side*.08+.118*sway*drive);
    r.hips.updateMatrix();
    for(const leg of r.legs) {
      const s=leg.s, heel=s===side?bounce:0;
      target.set(s*width,.11+.036*heel,.034+s*stagger);
      turn.setFromEuler(euler.set(.24*heel,s*.26+yaw*.38,0));
      solve(leg,target,s*.49,.04,1,turn);
    }
    const bow=lean*.74+.085*groove+.115*hit-.128*ring;
    const twist=yaw*.58+.185*response*drive;
    r.chest.rotation.set(bow,twist,slope-.13*sway*drive);
    const glance=clamp(.24+.54*Math.sin(phase*.22)-.34*ring);
    r.head.rotation.set(-bow*.6+.22*glance+hit*(metal?.38:.23)-.104*ring,
      -.76*yaw+.37*glance-.205*response,-slope*.61+.124*response);
    r.velocity+=((hit*.27+.058*groove-r.lag)*87-13*r.velocity)*dt;
    r.lag+=r.velocity*dt;
    r.fringe.rotation.set(-r.lag*.51,0,-.074*sway);
    r.nape.rotation.set(-r.lag*.83,.143*sway,-.19*response);
    const axe=r.axe;
    axe.position.copy(r.hips.position);
    axe.position.x+=-.13-.041*response;
    axe.position.y+=strap+.017+.025*groove+.048*ring+.07*tilt;
    axe.position.z+=.212+.148*bow;
    axe.rotation.set(-.05,.05+twist*.42,angle+.015+.104*response+.111*ring+.54*tilt-.04*hit);
    axe.rotateY(-.207);
    axe.updateMatrix();
  }

  function guitarPose(r,t,beat,dt,activity,tilt,solo,accent,ring) {
    const metal=r.style==='metal', punk=r.style==='punk';
    const [width,stagger,side,level,lean,yaw,slope,angle,strap,step]=stances[r.style][r.role];
    const downbeat=beat*PI*2;
    const slow=beat*PI*.5+r.id*1.24;
    const weight=Math.sin(slow), sweep=Math.cos(slow*.5);
    const drive=.18+.82*activity;
    r.pickEase=1-Math.exp(-dt*57);
    const dip=(.5+.5*Math.cos(downbeat*(metal ? .5:1)-.37))*drive;
    const lunge=drive*clamp((side*weight-.18)*1.28);
    // Step in on one phrase, hold the new footprint, step out on the next.
    const bar=((beat+r.id*1.5)%16+16)%16;
    const walk=clamp(Math.min(bar-3.1,12.9-bar)/.88);
    const plant=walk*walk*(3-2*walk);
    const lift=Math.sin(plant*PI);
    const bend=metal ? .059:.035;
    const low=bend*dip+.044*lunge+.026*accent;
    const show=tilt+.55*solo+.48*ring;
    const x=side*.059+weight*.081*drive;
    const height=level-low+.023*show+.011*Math.sin(t*2.7);
    r.hips.position.set(x,height,-.032*drive+.043*plant);
    r.hips.rotation.set(.015,yaw*.67+.086*weight,side*.054+.067*weight);
    r.hips.updateMatrix();
    for(const leg of r.legs) {
      const s=leg.s, move=s===side?plant:0;
      const z=stagger*s+.02+move*step;
      target.set(s*(width+move*step*.33),.11+(s===side ? .102*lift:0),z);
      turn.setFromEuler(euler.set(0,s*(s===side ? .42:.19)+yaw*.55,0));
      solve(leg,target,s*(s<0 ? 1.08 : .53),.04,1,turn);
    }
    const bow=lean*.86+dip*(metal ? .19:.073)+.091*lunge-.19*show;
    const twist=yaw*.48+sweep*.14*drive-.15*solo;
    r.chest.rotation.set(bow,twist,slope+.065*weight-.086*solo);
    const look=clamp(.24+.54*Math.cos(slow*.5+.4)+.48*solo-.52*ring);
    const snap=Math.cos(downbeat*(metal ? .5:1)-.72)*drive;
    r.head.rotation.set(-bow*.77+.23*look-.16*show+snap*(metal ? .34:punk ? .16:.09),
      -yaw*.94+.38*look+.15*Math.sin(t*1.86)-.12*side,
      -slope*.74+.102*weight-.17*show);
    r.velocity+=((snap*(metal ? .39:.18)-r.lag)*87-11*r.velocity)*dt;
    r.lag+=r.velocity*dt;
    r.fringe.rotation.set(-r.lag*.51,0,.057*weight+.21*r.lag);
    r.nape.rotation.set(-r.lag*.76+.23*bow,.12*weight,.14*sweep+.31*r.lag);
    // Lock the instrument to the body before solving either arm.
    const axe=r.axe;
    axe.position.copy(r.hips.position);
    axe.position.x+=-.161+.113*tilt-.04*sweep+.045*solo;
    axe.position.y+=strap-.059+.065*tilt+.061*solo+.036*ring+.028*weight;
    axe.position.z+=.235+.183*bow+.009*tilt;
    axe.rotation.set(-.093+.123*bow,.052+twist*.64+.082*weight,
      angle+(.76*tilt+.255*solo+.134*ring)*(1-.19*tilt*solo)+.086*weight-.112*lunge+.048*accent);
    // Tip the top edge toward the chest so the picking forearm clears it.
    axe.rotateY(-.204-.115*tilt);
    axe.updateMatrix();
  }

  function pose(r,t,beat,dt,activity,tilt,kick,solo=0,accent=0,ring=0) {
    const blink=(t+r.id*.627)%(3.4+r.id%5*.41);
    r.expression.value.set(clamp(1-Math.abs(blink-.088)/.086),0,0,0);
    if(r.role==='bass') return bassPose(r,t,beat,dt,activity,tilt,accent,ring);
    if(r.axe) return guitarPose(r,t,beat,dt,activity,tilt,solo,accent,ring);
    const kit=r.role==='kit', punk=r.role==='voice', goth=r.role==='bass';
    const phase=beat*PI*2, swing=Math.sin(phase*.25+(goth?1.9:0));
    const groove=.28+.72*activity, nod=Math.cos(phase-.48)*groove*(r.style==='metal'?1.36:r.style==='goth' ? 0.62:1);
    const step=punk?1-activity:0;
    const height=kit ? 0.598:(goth ? 0.936:.905)-.028*nod-.035*tilt;
    r.hips.position.set((kit ? 0.016:.068)*swing*groove,height,-step*.31);
    r.hips.rotation.set(0,swing*.06,(goth ? 0.108:.038)*swing);
    r.hips.updateMatrix();
    r.chest.rotation.set((kit ? 0.12:punk ? 0.04+.19*activity:.11)+.046*nod-.15*tilt,
      -.09*swing+.055*Math.sin(t*1.6)+step*.31,-r.hips.rotation.z*.69-.06*tilt);
    r.head.rotation.set(-.089+nod*(kit ? 0.076:.117)-.17*tilt,
      Math.sin(t*1.7)*.18+(goth?-.16:.08),-.09*swing);
    r.velocity+=((nod*.21-r.lag)*95-12*r.velocity)*dt;
    r.lag+=r.velocity*dt;
    r.fringe.rotation.set(-r.lag*.51,0,.049*swing+.23*r.lag);
    r.nape.rotation.set(-r.lag*.68,0,.083*swing+.36*r.lag);
    for(const leg of r.legs) {
      const s=leg.s, stomp=kit&&s<0?kick:0;
      const travel=clamp(step*2-(s>0?1:0));
      target.set(s*(kit ? 0.233:goth ? 0.29:.37),.11+.074*Math.sin(PI*travel),
        kit ? 0.47:(s>0 ? 0.127:-.133)-.31*travel);
      turn.setFromEuler(euler.set(kit&&s<0?-.18+.2*stomp:0,s*.27,0));
      solve(leg,target,s*(kit ? 0.52:.32),kit ? 0.85:0,1,turn);
    }
  }

  function playStrings(r,fret,pulse,direction,tilt,beat) {
    const bass=r.role==='bass', axe=r.axe;
    // Limit the slide to the intersection of the neck and the arm's
    // reach sphere. A wide lunge should never pull the wrist off the arm.
    r.chest.updateMatrix();
    target.copy(r.left.top.position).applyMatrix4(r.chest.matrix).applyMatrix4(r.hips.matrix);
    target.applyMatrix4(baseMatrix.copy(axe.matrix).invert());
    const reach=1.88*r.left.len;
    const range=Math.sqrt(Math.max(0,reach*reach-(target.x-.098)**2-(target.z-.098)**2));
    const slide=.333+(1-fret)*Math.max(.0,Math.min(bass ? .51 : .462,target.y+range-.333));
    hand.set(.098,slide,.098).applyMatrix4(axe.matrix);
    const wristRoll=.42*fret-.15;
    turn.setFromEuler(euler.set(0,.1,-PI/2+wristRoll)).premultiply(axe.quaternion);
    solve(r.left,hand,.28+.44*(1-fret),-1,-.17,turn);
    if(bass) {
      // Alternating rest strokes over the neck pickup, with a planted thumb.
      const attack=pulse*(r.energy||0);
      for(let i=0;i<2;i++) {
        const finger=r.pluck[i];
        const stroke=i===(direction>0?1:0)?attack:0;
        finger.rotation.x=-.24+.74*stroke;
        finger.rotation.z=(i?-.095:.065)+.22*stroke;
      }
      hand.set(-.095+.009*attack,.042+.024*fret,.19).applyMatrix4(axe.matrix);
      turn.setFromEuler(euler.set(.09,.18,1.94+.045*attack)).premultiply(axe.quaternion);
      solve(r.right,hand,-1.47,-1.92,.74,turn,axe);
      // Roll in the instrument plane toward the projected forearm. Keep
      // the fingertips within one pickup width of the strings.
      const arm=r.right;
      arm.top.updateMatrix();
      target.copy(arm.mid.position).applyMatrix4(arm.top.matrix)
        .applyMatrix4(r.chest.matrix).applyMatrix4(r.hips.matrix);
      dir.subVectors(hand,target).applyQuaternion(inv.copy(axe.quaternion).invert());
      const angle=Math.atan2(dir.x,-dir.y);
      const roll=Math.max(1.47,Math.min(2.28,angle<0?angle+2*PI:angle));
      arm.end.quaternion.multiply(turn.setFromAxisAngle(radial.set(0,0,1),(roll-1.94)*.78));
    } else {
      const targetPick=direction*.041*(1-2*pulse);
      r.pick+=(targetPick-r.pick)*r.pickEase;
      const pick=r.pick;
      hand.set(-.107+pick,.016,.19).applyMatrix4(axe.matrix);
      turn.setFromEuler(euler.set(.08,.17,PI*.49+pick*3)).premultiply(axe.quaternion);
      pole.set(-1.36,-1.93+.09*direction*pulse,.75+.42*tilt);
      solve(r.right,hand,pole.x,pole.y,pole.z,turn,axe);
    }
    // Strap follows both shoulders and the instrument pins.
    const strap=r.strap.geometry.attributes.position;
    r.chest.updateMatrix();
    for(let i=0;i<5;i++){
      const side=i<2?-1:1;
      if(i===0||i===4) target.set(-.129,i===0?-.214:.245,-.027).applyMatrix4(axe.matrix);
      else target.set(i===2?0:side*.143,i===2 ? 0.35:.436,i===2?-.151:.088).applyMatrix4(r.chest.matrix).applyMatrix4(r.hips.matrix);
      for(let j=0;j<2;j++) strap.setXYZ(i*2+j,target.x+(j-.5)*.064,target.y,target.z);
    }
    strap.needsUpdate=true;
  }

  function sing(r,t,beat,active,open,pitch,round=0) {
    const strain=clamp((open-.63)*2.7)*clamp(pitch*1.6);
    const exp=r.expression.value;
    exp.set(Math.max(exp.x,.66*strain),strain,open,round);
    r.jaw.rotation.x=.36*open;
    r.jaw.position.y=.108-.015*open;
    r.head.rotation.x-=pitch*.17*active;
    const power=(1-active)*(.5+.5*Math.sin(beat*PI*.5));
    // The chrome grille follows a boom pivot, with the gripping hand immediately below.
    const grip=r.mic.grip;
    grip.set(-.018+.013*Math.sin(t*2),1.525+.019*Math.sin(beat*PI),.346-.027*active);
    r.mic.cap.position.copy(grip);
    r.mic.arm.position.copy(grip).add(r.mic.hinge).multiplyScalar(.5);
    dir.subVectors(grip,r.mic.hinge);
    r.mic.arm.scale.y=dir.length();
    r.mic.arm.quaternion.setFromUnitVectors(down,dir.normalize());
    hand.copy(grip).add(target.set(-.088,-.078,.057));
    turn.setFromEuler(euler.set(.08,-.13,1.58));
    solve(r.right,hand,-1,-1,0,turn);
    // The free hand hangs at thigh level, arcs forward before rising,
    // then follows the forearm instead of staying in a rigid fist.
    const lift=power*power*(3-2*power);
    hand.set(.336+.165*Math.sin(lift*PI)+.061*lift+.034*Math.sin(t*2),
      .818+1.007*lift+.036*active,.13+.27*Math.sin(lift*PI)+.087*active-.25*(1-active));
    turn.setFromEuler(euler.set(-.35-.48*Math.sin(lift*PI),.45,-.08+2.86*lift));
    solve(r.left,hand,.55,-.84,-.63,turn);
  }

  const shaft=V(), gripCenter=V(), palmAxis=V(), gripRotation=new T.Quaternion();
  function strike(chain,stick,point,lift) {
    const {s,base,top,len,grip}=chain;
    // Keep an open stance on near drums. The tip travels in an arc
    // around the fulcrum between index finger and thumb.
    const dx=point.x-s*.275, dz=Math.max(.10,point.z-.35);
    const pitch=Math.max(-.58,Math.min(.53,(point.y-.98)*2.1));
    shaft.set(dx,0,dz).normalize();
    gripCenter.copy(point).addScaledVector(shaft,-.323*Math.cos(pitch));
    gripCenter.y+=.012-.323*Math.sin(pitch)+lift*.079;
    shaft.multiplyScalar(Math.cos(pitch+lift*.98));
    shaft.y=Math.sin(pitch+lift*.98);
    stick.position.copy(gripCenter).addScaledVector(shaft,.323-.228);
    stick.quaternion.setFromUnitVectors(down,shaft);
    upper.set(shaft.z,0,-shaft.x).normalize();
    pole.crossVectors(shaft,upper);
    gripRotation.setFromRotationMatrix(baseMatrix.makeBasis(upper,dir.copy(shaft).negate(),pole));

    // Solve to the centre of the fist with an extended lower link.
    // Back up one palm length along that link for a neutral wrist.
    base.updateMatrix();
    target.copy(top.position).applyMatrix4(base.matrix).applyMatrix4(base.parent.matrix);
    dir.subVectors(gripCenter,target);
    const d=Math.max(.001,dir.length()), fore=len+.061;
    dir.normalize();
    bend.set(s*.58,-1,-.36);
    bend.addScaledVector(dir,-bend.dot(dir)).normalize();
    const along=(d*d+len*len-fore*fore)/(2*d);
    palmAxis.copy(dir).multiplyScalar(d-along)
      .addScaledVector(bend,-Math.sqrt(Math.max(0,len*len-along*along))).normalize();
    hand.copy(gripCenter).addScaledVector(palmAxis,-.061);
    turn.setFromUnitVectors(down,palmAxis);
    solve(chain,hand,s*.58,-1,-.36,turn);
    grip.quaternion.copy(turn).invert().multiply(gripRotation);
  }
  window.StageBand={create,pose,playStrings,sing,strike};
})();
