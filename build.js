// ModelSmith build step.
//
//   node build.js          rebuild both bundles and the offline file list
//
// 1. The Paint studio and the 3D builder are each one big closure, so they can't
//    be loaded as separate <script> files (their sections share private
//    variables). They are EDITED as fragments under src/ and joined here.
//    Fragments are concatenated byte-for-byte in filename order, so line breaks
//    inside a fragment matter. Never edit js/08-builder-3d.js or
//    js/10-paint-studio.js directly; the next build overwrites them.
// 2. sw.js needs the exact list of files to keep for offline use. It is worked
//    out from index.html, plus the few files that are loaded from code or CSS.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const at = (f) => path.join(__dirname, f);

const BUNDLES = {
  'js/08-builder-3d.js': 'src/builder-3d',
  'js/10-paint-studio.js': 'src/paint-studio'
};
for (const [out, dir] of Object.entries(BUNDLES)) {
  const files = fs.readdirSync(at(dir)).filter((f) => f.endsWith('.js')).sort();
  const text = files.map((f) => fs.readFileSync(at(dir + '/' + f), 'utf8')).join('');
  fs.writeFileSync(at(out), text);
  console.log(out + ' <- ' + files.length + ' files (' + text.length + ' chars)');
}

const LOADED_BY_CODE = ['js/vendor/manifold/manifold.js', 'js/vendor/manifold/manifold.wasm'];
const html = fs.readFileSync(at('index.html'), 'utf8');
const css = fs.readFileSync(at('css/styles.css'), 'utf8');
const local = (list) => list.map((m) => m[1]).filter((u) => !/^(https?:|data:|#)/.test(u));
const shell = [...new Set([
  'index.html',
  ...local([...html.matchAll(/<(?:script|link)[^>]*?\s(?:src|href)="([^"]+)"/g)]),
  ...local([...css.matchAll(/url\('([^']+)'\)/g)]).map((u) => 'css/' + u),
  ...JSON.parse(fs.readFileSync(at('manifest.json'), 'utf8')).icons.map((i) => i.src),
  ...LOADED_BY_CODE
])];
const hash = crypto.createHash('sha256');
for (const f of shell) {
  if (!fs.existsSync(at(f))) { console.error('MISSING: ' + f + ' is used by the app but does not exist.'); process.exit(1); }
  // Ignore line-ending differences between checkouts.
  hash.update(f).update(/\.(png|woff2|wasm)$/.test(f) ? fs.readFileSync(at(f)) : fs.readFileSync(at(f), 'utf8').replace(/\r\n/g, '\n'));
}
const version = JSON.parse(fs.readFileSync(at('manifest.json'), 'utf8')).version;
const block = "/* build:begin */\nconst CACHE_NAME = 'modelsmith-v" + version + '-' + hash.digest('hex').slice(0, 10) + "';\nconst APP_SHELL = [\n" +
  shell.map((f) => "  './" + f + "'").join(',\n') + '\n];\n/* build:end */';
const sw = fs.readFileSync(at('sw.js'), 'utf8');
fs.writeFileSync(at('sw.js'), sw.replace(/\/\* build:begin \*\/[\s\S]*?\/\* build:end \*\//, () => block));
console.log('sw.js <- ' + shell.length + ' offline files');
