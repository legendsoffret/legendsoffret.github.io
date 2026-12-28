const fs = require('fs');
const path = require('path');

const root = __dirname;
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'styles.css'), 'utf8');

// Inline stylesheet
html = html.replace(
  '<link rel="stylesheet" href="css/styles.css" />',
  `<style>\n${css}\n</style>`
);

// Inline all defer scripts in exact load order
const scripts = [
  'js/audio.js',
  'js/chart-parser.js',
  'js/sng-loader.js',
  'js/controls.js',
  'js/vendor/three.min.js',
  'js/fret/stage-band.js',
  ...['gltf-loader','model-validation','hair-motion','wolfcut-motion','shorts-fit','shorts-fit-extra','wallet-chain','skirt-motion','wardrobe','wardrobe-pack','ivy-stage'].map(n=>'js/fret/ivy/'+n+'.js'),
  'js/fret/stage3d.js', 'js/fret/band-room.js',
  'js/renderer.js', 'js/fret/hud-style.js',
  'js/gameplay.js',
  'js/app.js'
];

for (const rel of scripts) {
  let code = fs.readFileSync(path.join(root, rel), 'utf8');
  if (rel === 'js/fret/stage-band.js') {
    for (const file of ['assets/stage-faces.jpg','assets/stage-guest.jpg']) {
      code = code.replace(file, 'data:image/jpeg;base64,' + fs.readFileSync(path.join(root,file)).toString('base64'));
    }
  }
  const tag = `<script defer src="${rel}"></script>`;
  // Use function replacer so '$&' or '$$' inside JS strings aren't interpreted as regex tokens
  html = html.replace(tag, () => `<script>\n${code}\n</script>`);
}

const outPath = path.join(root, 'legends-of-fret-standalone.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('Built standalone single-file HTML:', outPath, 'Size KB:', Math.round(Buffer.byteLength(html) / 1024));
