/*
 * board-view.js — prikaz table (prezentaciona komponenta).
 * Ne zna ništa o pravilima ni o toku partije; samo crta ono što dobije i javlja dodire.
 */
function BoardView(root, onSquareTap) {
  this.root = root;
  this.flipped = false;
  this.cells = [];
  this.grid = document.createElement('div');
  this.grid.className = 'grid';
  this.overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  this.overlay.setAttribute('viewBox', '0 0 8 8');
  this.overlay.setAttribute('class', 'arrows');
  this.badge = document.createElement('div');
  this.badge.className = 'badge hidden';
  root.appendChild(this.grid); root.appendChild(this.overlay); root.appendChild(this.badge);

  for (var i = 0; i < 64; i++) {
    var c = document.createElement('div');
    this.grid.appendChild(c);
    this.cells.push(c);
  }
  var self = this;
  this.grid.addEventListener('click', function (e) {
    var cell = e.target.closest('[data-sq]');
    if (cell) onSquareTap(+cell.dataset.sq);
  });
}

/** Vektorska figura iz SVG sprajta (pieces.svg). color: 'w' ili 'b'. */
BoardView.piece = function (type, color, cls) {
  return '<svg class="pc ' + color + (cls ? ' ' + cls : '') + '" viewBox="0 0 45 45" aria-hidden="true"><use href="#p' + type + '"/></svg>';
};

/** Pozicija ćelije (0..63, gore-levo) za 0x88 polje. */
BoardView.prototype.cellIndex = function (sq) {
  var row = sq >> 4, col = sq & 7;
  return this.flipped ? (7 - row) * 8 + (7 - col) : row * 8 + col;
};

/**
 * @param state {board:Int8Array, selected, targets:[sq], last:{from,to}, check:sq, focus:sq, danger:[sq]}
 */
BoardView.prototype.render = function (state) {
  var b = state.board, targets = state.targets || [];
  for (var row = 0; row < 8; row++) {
    for (var col = 0; col < 8; col++) {
      var sq = row * 16 + col, cell = this.cells[this.cellIndex(sq)], p = b[sq];
      var cls = 'sq ' + (((row + col) & 1) ? 'dark' : 'light');
      if (state.last && (sq === state.last.from || sq === state.last.to)) cls += state.lastClass ? ' ' + state.lastClass : ' last';
      if (sq === state.selected) cls += ' sel';
      if (sq === state.check) cls += ' check';
      if (sq === state.focus) cls += ' focus';
      if (state.danger && state.danger.indexOf(sq) >= 0) cls += ' danger';
      if (targets.indexOf(sq) >= 0) cls += (p ? ' cap' : ' dot') + (state.risky && state.risky.indexOf(sq) >= 0 ? ' risky' : '');
      if (state.oppDots && state.oppDots.indexOf(sq) >= 0) cls += ' odot';
      if (state.oppHits && state.oppHits.indexOf(sq) >= 0) cls += ' ohit';
      if (sq === state.oppSel) cls += ' osel';
      var mt = state.mate;
      if (mt) {
        if (mt.checkers.indexOf(sq) >= 0) cls += ' mchk';
        else if (mt.guards[sq]) cls += ' mguard';
        if (mt.blockers.indexOf(sq) >= 0) cls += ' mblock';
        if (mt.escapes.indexOf(sq) >= 0) cls += ' mesc';
      }
      cell.className = cls;
      cell.dataset.sq = sq;
      var html = p ? BoardView.piece(p & 7, (p & 8) ? 'b' : 'w') : '';
      var showRank = this.flipped ? col === 7 : col === 0, showFile = this.flipped ? row === 0 : row === 7;
      if (showRank) html += '<i class="cr">' + (8 - row) + '</i>';
      if (showFile) html += '<i class="cf">' + 'abcdefgh'[col] + '</i>';
      cell.innerHTML = html;
    }
  }
};

BoardView.prototype._center = function (sq) {
  var i = this.cellIndex(sq);
  return { x: (i % 8) + 0.5, y: Math.floor(i / 8) + 0.5 };
};

/** Strelica (npr. pomoć ili najbolji potez). */
BoardView.prototype.arrow = function (from, to, color) {
  this.overlay.innerHTML = '';
  if (from == null) return;
  var a = this._center(from), b = this._center(to), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  var ux = dx / len, uy = dy / len, hx = b.x - ux * 0.38, hy = b.y - uy * 0.38;
  var px = -uy * 0.22, py = ux * 0.22;
  var ns = 'http://www.w3.org/2000/svg';
  var line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', a.x); line.setAttribute('y1', a.y); line.setAttribute('x2', hx); line.setAttribute('y2', hy);
  line.setAttribute('stroke', color); line.setAttribute('stroke-width', 0.17); line.setAttribute('stroke-linecap', 'round');
  var head = document.createElementNS(ns, 'polygon');
  head.setAttribute('points', [b.x - ux * 0.1, b.y - uy * 0.1, hx + px, hy + py, hx - px, hy - py].join(' '));
  head.setAttribute('fill', color);
  this.overlay.appendChild(line); this.overlay.appendChild(head);
  this.overlay.style.opacity = 0.85;
};

/** Figura na polju `to` animirano "klizi" sa polja `from` (posle render-a). */
BoardView.prototype.slide = function (from, to) {
  var fi = this.cellIndex(from), ti = this.cellIndex(to), cell = this.cells[ti], pc = cell.querySelector('.pc');
  if (!pc) return;
  var w = cell.offsetWidth, dx = ((fi % 8) - (ti % 8)) * w, dy = (Math.floor(fi / 8) - Math.floor(ti / 8)) * w;
  pc.style.transition = 'none';
  pc.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  pc.style.zIndex = 5;
  void pc.getBoundingClientRect();
  pc.style.transition = 'transform .55s cubic-bezier(.3,.7,.3,1)';
  pc.style.transform = '';
};

/** Oznaka ocene poteza u uglu polja (kao na velikim šahovskim sajtovima). */
BoardView.prototype.mark = function (sq, sym, color) {
  if (sq == null) { this.badge.className = 'badge hidden'; return; }
  var i = this.cellIndex(sq);
  this.badge.textContent = sym;
  this.badge.style.background = color;
  this.badge.style.left = ((i % 8) + 1) * 12.5 + '%';
  this.badge.style.top = Math.floor(i / 8) * 12.5 + '%';
  this.badge.className = 'badge';
};
