// Spaja izvorne fajlove u jedan samostalan index.html (bez spoljnih zavisnosti)
// i kopira ga u Android projekat. Pokretanje: node web/build.js
const fs = require('fs'), path = require('path');
const src = f => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const strip = js => js.replace(/^if \(typeof module.*$/gm, '');   // samo za Node testove
const app = ['services.js', 'board-view.js', 'mentor.js', 'app.js'].map(f => strip(src(f))).join('\n');
const html = src('template.html')
  .replace('/*STYLE*/', () => src('style.css'))
  .replace('<!--PIECES-->', () => src('pieces.svg'))
  .replace('/*CORE*/', () => strip(src('core.js')))
  .replace('/*APP*/', () => app);
const out = path.join(__dirname, 'dist', 'index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
const assets = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets');
fs.mkdirSync(assets, { recursive: true });
fs.copyFileSync(out, path.join(assets, 'index.html'));
// Stockfish (GPL v3) ide pored index.html, kao zasebni fajlovi
for (const f of ['stockfish.js', 'stockfish.wasm']) {
  const from = path.join(__dirname, 'vendor', 'stockfish', f);
  fs.copyFileSync(from, path.join(path.dirname(out), f));
  fs.copyFileSync(from, path.join(assets, f));
}
console.log('index.html:', (html.length / 1024).toFixed(1), 'KB');
