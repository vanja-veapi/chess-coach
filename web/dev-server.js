// Razvojni server bez zavisnosti: pravi index.html, prati izmene u web/src
// i automatski osvežava pregledač. Pokretanje: npm run dev
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PORT = +process.env.PORT || 5173;
const ROOT = path.join(__dirname, 'dist');
const SRC = path.join(__dirname, 'src');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.wasm': 'application/wasm' };
const clients = new Set();

function build() {
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'build.js')], { stdio: 'inherit' });
    return true;
  } catch (e) {
    console.error('Build nije uspeo — ispravi grešku i sačuvaj ponovo.');
    return false;
  }
}

// Skripta za automatsko osvežavanje, ubacuje se samo u razvoju
const RELOAD = '<script>new EventSource("/__reload").onmessage=function(){location.reload()}</script>';

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  const file = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end('Nije pronađeno'); return; }
  const ext = path.extname(file);
  let body = fs.readFileSync(file);
  if (ext === '.html') body = body.toString().replace('</body>', RELOAD + '</body>');
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(body);
});

let timer = null;
fs.watch(SRC, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (build()) clients.forEach((c) => c.write('data: reload\n\n'));
  }, 150);
});

build();
server.listen(PORT, () => {
  console.log(`\nŠah sa mentorom: http://localhost:${PORT}`);
  console.log('Pratim izmene u web/src — pregledač se sam osvežava. Ctrl+C za kraj.\n');
});
