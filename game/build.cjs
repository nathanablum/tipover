const fs = require('fs');
const path = require('path');
const dir = __dirname;
const deps = path.join(dir, 'node_modules');
const source = path.join(dir, 'src', 'tipover.tsx');
const release = process.argv.slice(2).includes('--release');
if (require.main === module) {
  const unknown = process.argv.slice(2).filter(arg => arg !== '--release');
  if (unknown.length) throw new Error('Unknown argument: ' + unknown.join(' ') + '. Usage: node build.cjs [--release]');
}
const esbuild = require(deps + '/esbuild');
const theme = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'theme.json'), 'utf8'));

function get(dotted) {
  return dotted.split('.').reduce((o, k) => o == null ? undefined : o[k], theme);
}
async function build(options = {}) {
  let src = fs.readFileSync(options.source || source, 'utf8');
  // The game source takes its React hooks from "grok/canvas", which the plugin below replaces.
  if (!/from\s+["']grok\/canvas["']/.test(src)) throw new Error('Build guard: expected the game source, which imports from "grok/canvas"');
  // Inline fixed theme colors directly; keep the original game logic unchanged.
  src = src.replace(/\btheme\.([A-Za-z]+\.[A-Za-z]+)/g, (all, key) => {
    const v = get(key);
    if (typeof v !== 'string') throw new Error('Unknown theme value: ' + key);
    return JSON.stringify(v);
  });
  // Switch the leaderboard to the live API. Stop the build if the switch is missing or duplicated:
  // without it the published game would quietly keep scores on each device only.
  const standalone = /function lbIsStandalone\(\): boolean \{\s*return false;\s*\}/g;
  const switches = (src.match(standalone) || []).length;
  if (switches !== 1) throw new Error('Build guard: expected exactly one "function lbIsStandalone(): boolean { return false; }" in the game source, found ' + switches + '. The published game needs it to use the live leaderboard.');
  src = src.replace(standalone, 'function lbIsStandalone(): boolean {\n  return true;\n}');
  const result = await esbuild.build({
    stdin: { contents: 'import App from "tipover-app";\nimport {createRoot} from "react-dom/client";\nimport React from "react";\ncreateRoot(document.getElementById("root")).render(React.createElement(App));', resolveDir: dir, loader: 'tsx' },
    bundle: true, write: false, format: 'iife', platform: 'browser', target: ['safari15', 'es2020'],
    minify: true, legalComments: 'eof', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    nodePaths: [deps],
    plugins: [{ name: 'tipover', setup(b) {
      b.onResolve({filter: /^tipover-app$/}, () => ({path:'app', namespace:'tipover'}));
      b.onResolve({filter: /^grok\/canvas$/}, () => ({path:'canvas', namespace:'tipover'}));
      b.onLoad({filter: /^app$/, namespace:'tipover'}, () => ({contents:src, loader:'tsx', resolveDir:dir}));
      b.onLoad({filter: /^canvas$/, namespace:'tipover'}, () => ({contents:'export {useEffect,useRef,useState} from "react";\nconst THEME=' + JSON.stringify(theme) + ';\nexport function useGrokTheme(){return THEME;}', loader:'js', resolveDir:dir}));
    }}]
  });
  const js = result.outputFiles[0].text;
  const hash = require('crypto').createHash('sha256').update(js).digest('hex').slice(0,10);
  const html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">\n' +
    '<meta name="theme-color" content="' + theme.bg.base + '">\n' +
    '<meta name="color-scheme" content="light">\n' +
    '<meta name="mobile-web-app-capable" content="yes">\n' +
    '<meta name="apple-mobile-web-app-capable" content="yes">\n' +
    '<meta name="apple-mobile-web-app-title" content="Tipover">\n' +
    '<meta name="description" content="Tipover: prototype puzzle game by Game Studio.">\n' +
    '<title>Tipover</title>\n<link rel="icon" href="data:,">\n<style>\n' +
    'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;touch-action:none;}\n' +
    'body{position:fixed;inset:0;box-sizing:border-box;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:' + theme.bg.base + ';color:' + theme.text.primary + ';color-scheme:light;font-family:' + theme.font.family + ';font-size:13px;line-height:1.385;-webkit-text-size-adjust:100%;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;}\n' +
    '#root{width:100%;height:100%;max-width:480px;margin:0 auto;}\n' +
    '#root>*{height:100%!important;}\n' +
    '#root,#root *{touch-action:none;}\n' +
    '#root [role="dialog"][aria-label="Settings"]>div,#root [role="dialog"][aria-label="Settings"]>div *{touch-action:pan-y;}\n' +
    '#root [role="dialog"][aria-label="Settings"]>div{overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}\n' +
    '#root input[type="range"]{touch-action:none;}\n' +
    ':where(strong,b){font-weight:600;}\n' +
    'h1,h2,h3,p{margin-top:0;}\n' +
    'button{-webkit-appearance:none;appearance:none;}\n' +
    '</style>\n</head>\n<body>\n<div id="root"></div>\n' +
    '<script>document.addEventListener("touchmove",function(e){var t=e.target;if(t&&t.closest&&t.closest("input[type=range],[role=dialog][aria-label=Settings]"))return;if(e.cancelable)e.preventDefault();},{passive:false});document.addEventListener("gesturestart",function(e){e.preventDefault();});</script>\n' +
    '<noscript>Tipover needs JavaScript to play.</noscript>\n' +
    '<script src="./app.js?v=' + hash + '" defer><\/script>\n</body>\n</html>\n';
  return {js, html};
}
module.exports = {build};
if (require.main === module) build().then(({js,html}) => {
  const site=path.join(dir,'dist');
  fs.mkdirSync(site,{recursive:true});
  fs.writeFileSync(path.join(site,'app.js'),js);
  fs.writeFileSync(path.join(site,'index.html'),html);
  fs.writeFileSync(path.join(site,'.nojekyll'),'');
  const licenses = ['react','react-dom','scheduler'].map(n => n + '\n' + fs.readFileSync(path.join(deps,n,'LICENSE'),'utf8')).join('\n');
  fs.writeFileSync(path.join(site,'LICENSE-react.txt'),licenses);
  console.log('Built ' + source + ' -> ' + site + ' (' + Buffer.byteLength(js) + ' bytes JS)');
  if (release) {
    const root=path.resolve(dir,'..');
    for (const f of ['index.html','app.js']) fs.copyFileSync(path.join(site,f),path.join(root,f));
    console.log('Copied index.html and app.js -> ' + root);
  }
}).catch(e=>{console.error(e);process.exit(1);});
