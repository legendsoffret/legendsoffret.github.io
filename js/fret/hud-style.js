(function(){
const control=document.getElementById('opt-hud-style');if(!control)return;
let style='modern';try{if(localStorage.getItem('fret_hud_style_v1')==='legacy')style='legacy'}catch(_){}
function apply(v){style=v==='legacy'?'legacy':'modern';control.value=style;document.body.classList.toggle('fret-legacy',style==='legacy');try{localStorage.setItem('fret_hud_style_v1',style)}catch(_){};window.HighwayRenderer?.setHudStyle(style);}
control.addEventListener('change',()=>apply(control.value));apply(style);
})();