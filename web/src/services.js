/*
 * services.js — infrastruktura: trajno čuvanje i šahovski engine.
 *
 * Sve implementacije engine-a imaju isti interfejs:
 *   request({type:'play',    startFen, moves, level})        -> {move, score, best, book?}
 *   request({type:'analyze', startFen, moves, played?, timeMs}) -> {best, bestScore, playedScore, pvBest, pvPlayed, depth}
 * Ocene su u stotinkama pešaka iz ugla strane na potezu; mat je ±(Core.MATE - broj polupoteza).
 */

/** Siguran omotač oko localStorage (u nekim okruženjima nije dostupan). */
var Store = {
  get: function (key, fallback) {
    try { var v = localStorage.getItem('sah.' + key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  },
  set: function (key, value) {
    try { localStorage.setItem('sah.' + key, JSON.stringify(value)); } catch (e) { /* nema trajnog čuvanja */ }
  }
};

// ======================================================================= Stockfish
/**
 * Stockfish 19 (WASM, jedna nit) koji govori UCI protokolom kroz Web Worker.
 * Fajlove učitavamo iz glavne niti pa pravimo blob URL-ove — tako radi isto
 * u pregledaču i u Android WebView-u (gde fajlove servira aplikacija).
 */
function StockfishEngine(worker) {
  this.name = 'Stockfish 19';
  this.worker = worker;
  this.listener = null;
  this.queue = Promise.resolve();
  var self = this;
  worker.onmessage = function (e) { if (self.listener) self.listener(String(e.data)); };
}

// Snaga po nivou: Skill Level (0–20) i vreme razmišljanja
StockfishEngine.LEVELS = [
  { skill: 0,  ms: 80 },     // Amater
  { skill: 6,  ms: 250 },    // Rekreativac
  { skill: 13, ms: 800 },    // Ekspert
  { skill: 20, ms: 2000 }    // Velemajstor
];

StockfishEngine.load = function (jsUrl, wasmUrl) {
  if (typeof WebAssembly !== 'object') return Promise.reject(new Error('Nema WebAssembly podrške'));
  function get(url, kind) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r[kind](); });
  }
  return Promise.all([get(jsUrl, 'text'), get(wasmUrl, 'arrayBuffer')]).then(function (files) {
    var wasm = URL.createObjectURL(new Blob([files[1]], { type: 'application/wasm' }));
    var js = URL.createObjectURL(new Blob([files[0]], { type: 'application/javascript' }));
    // Stockfish.js čita adresu .wasm fajla iz hash dela adrese workera
    var engine = new StockfishEngine(new Worker(js + '#' + encodeURIComponent(wasm)));
    return engine._handshake().then(function () { return engine; });
  });
};

StockfishEngine.prototype._send = function (cmd) { this.worker.postMessage(cmd); };

/** Šalje komande i čeka liniju koja zadovoljava `done`; skuplja sve linije. */
StockfishEngine.prototype._until = function (cmds, done, timeoutMs) {
  var self = this;
  return new Promise(function (resolve, reject) {
    var lines = [];
    var timer = setTimeout(function () { self.listener = null; reject(new Error('Stockfish ne odgovara')); }, timeoutMs || 20000);
    self.listener = function (line) {
      lines.push(line);
      if (done(line)) { clearTimeout(timer); self.listener = null; resolve(lines); }
    };
    cmds.forEach(function (c) { self._send(c); });
  });
};

StockfishEngine.prototype._handshake = function () {
  var self = this;
  return this._until(['uci'], function (l) { return l === 'uciok'; }, 15000).then(function () {
    return self._until(['setoption name Hash value 16', 'isready'], function (l) { return l === 'readyok'; });
  });
};

/** Jedna pretraga. Vraća {move, score, pv, depth} iz ugla strane na potezu. */
StockfishEngine.prototype._go = function (req, extraMoves, ms, skill) {
  var moves = req.moves.concat(extraMoves || []);
  var pos = req.startFen === Core.START_FEN || !req.startFen ? 'position startpos' : 'position fen ' + req.startFen;
  if (moves.length) pos += ' moves ' + moves.join(' ');
  return this._until([
    'setoption name Skill Level value ' + skill,
    pos,
    'go movetime ' + Math.round(ms)
  ], function (l) { return l.indexOf('bestmove') === 0; }, ms + 20000).then(StockfishEngine.parse);
};

StockfishEngine.parse = function (lines) {
  var res = { move: null, score: 0, pv: [], depth: 0 };
  lines.forEach(function (l) {
    if (l.indexOf('info ') === 0 && l.indexOf(' score ') > 0 && l.indexOf('bound') < 0) {
      var t = l.split(' '), i = t.indexOf('score');
      if (i < 0) return;
      var v = +t[i + 2];
      res.score = t[i + 1] === 'mate' ? (v > 0 ? Core.MATE - (2 * v - 1) : -Core.MATE + 2 * -v) : v;
      res.depth = +t[t.indexOf('depth') + 1];
      if (t.indexOf('pv') > 0) res.pv = t.slice(t.indexOf('pv') + 1);
    } else if (l.indexOf('bestmove') === 0) {
      var bm = l.split(' ')[1];
      res.move = bm && bm !== '(none)' ? bm : null;
    }
  });
  return res;
};

/** Zahtevi se izvršavaju jedan po jedan (engine ima jedno stanje). */
StockfishEngine.prototype.request = function (req) {
  var self = this;
  var run = function () { return req.type === 'play' ? self._play(req) : self._analyze(req); };
  var p = this.queue.then(run, run);
  this.queue = p.catch(function () {});
  return p;
};

StockfishEngine.prototype._analyze = function (req) {
  var self = this, ms = req.timeMs || 700;
  return this._go(req, [], ms, 20).then(function (best) {
    var out = { best: best.move, bestScore: best.score, depth: best.depth, pvBest: best.pv };
    if (!req.played) return out;
    if (req.played === best.move) {
      out.playedScore = best.score; out.pvPlayed = best.pv.slice(1);
      return out;
    }
    return self._go(req, [req.played], ms * 0.7, 20).then(function (after) {
      out.playedScore = Math.min(-after.score, best.score);
      out.pvPlayed = after.move ? [after.move].concat(after.pv.slice(1)) : [];
      return out;
    });
  });
};

StockfishEngine.prototype._play = function (req) {
  var self = this, L = StockfishEngine.LEVELS[req.level] || StockfishEngine.LEVELS[1];
  var book = bookMove(req);
  if (book) return Promise.resolve(book);
  if (L.skill >= 20) {
    return this._go(req, [], L.ms, 20).then(function (r) { return { move: r.move, score: r.score, best: r.score }; });
  }
  // Slabiji nivo: prvo pun pogled (da mentor zna kad protivnik pogreši), pa potez oslabljenom snagom
  return this._go(req, [], 250, 20).then(function (full) {
    return self._go(req, [], L.ms, L.skill).then(function (weak) {
      if (weak.move === full.move) return { move: weak.move, score: full.score, best: full.score };
      return self._go(req, [weak.move], 200, 20).then(function (after) {
        return { move: weak.move, score: -after.score, best: full.score };
      });
    });
  });
};

/** Nasumičan potez iz knjige otvaranja (raznovrsnost u prvim potezima). */
function bookMove(req) {
  if (req.level < 1 || req.moves.length >= 12) return null;
  var bi = Core.bookInfo(req.moves);
  if (!bi || !bi.next.length) return null;
  return { move: bi.next[Math.floor(Math.random() * bi.next.length)], score: 0, best: 0, book: true };
}

// =================================================================== rezervni engine
/**
 * Ugrađeni engine (core.js) u Web Workeru — koristi se samo ako Stockfish
 * ne može da se pokrene (npr. vrlo star WebView bez WebAssembly podrške).
 */
function BuiltinEngine(coreSource) {
  this.name = 'ugrađeni engine';
  this.pending = {};
  this.nextId = 1;
  this.worker = null;
  try {
    var src = coreSource + '\nvar engine = new Core.Engine();\n' +
      'onmessage = function (e) { var d = e.data, r; try { r = Core.handle(engine, d); } catch (err) { r = { error: String(err) }; } r.id = d.id; postMessage(r); };';
    this.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'application/javascript' })));
    var self = this;
    this.worker.onmessage = function (e) { self._resolve(e.data); };
  } catch (e) { this.worker = null; }
  if (!this.worker) this.local = new Core.Engine();
}

BuiltinEngine.prototype._resolve = function (data) {
  var p = this.pending[data.id];
  if (!p) return;
  delete this.pending[data.id];
  if (data.error) p.reject(new Error(data.error)); else p.resolve(data);
};

BuiltinEngine.prototype.request = function (req) {
  var self = this;
  req.id = this.nextId++;
  return new Promise(function (resolve, reject) {
    self.pending[req.id] = { resolve: resolve, reject: reject };
    if (self.worker) { self.worker.postMessage(req); return; }
    setTimeout(function () {
      var r;
      try { r = Core.handle(self.local, req); } catch (err) { r = { error: String(err) }; }
      r.id = req.id; self._resolve(r);
    }, 30);
  });
};

// ======================================================================= fabrika
/**
 * Engine koji aplikacija koristi: Stockfish kad god je moguće, inače ugrađeni.
 * Zahtevi poslati pre nego što se Stockfish učita čekaju u redu.
 */
function EngineService(coreSource) {
  var self = this;
  this.name = 'Stockfish 19 (učitava se…)';
  this.ready = StockfishEngine.load('stockfish.js', 'stockfish.wasm')
    .catch(function (err) {
      if (window.console) console.warn('Stockfish nije dostupan, koristim ugrađeni engine:', err);
      return new BuiltinEngine(coreSource);
    })
    .then(function (engine) { self.name = engine.name; return engine; });
}

EngineService.prototype.request = function (req) {
  return this.ready.then(function (engine) { return engine.request(req); });
};
