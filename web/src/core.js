/*
 * core.js — pravila šaha (0x88 tabla) i šahovski engine.
 * Ne zavisi od DOM-a, pa radi i u glavnoj niti i u Web Workeru.
 * Izvozi globalni objekat `Core`.
 */
var Core = (function () {
  'use strict';

  // ---------------------------------------------------------------- konstante
  var PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  var WHITE = 0, BLACK = 8;
  var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  var N_DIRS = [-33, -31, -18, -14, 14, 18, 31, 33];
  var B_DIRS = [-17, -15, 15, 17];
  var R_DIRS = [-16, -1, 1, 16];
  var K_DIRS = [-17, -16, -15, -1, 1, 15, 16, 17];
  var FL_EP = 1, FL_CASTLE = 2, FL_DOUBLE = 4;
  var VALUE = [0, 100, 320, 330, 500, 900, 20000];
  var MATE = 30000, INF = 32000;

  // Polja: sq = red*16 + kolona, red 0 = 8. red table (gore).
  function sqName(sq) { return 'abcdefgh'[sq & 7] + (8 - (sq >> 4)); }
  function sqFromName(n) { return (8 - (+n[1])) * 16 + 'abcdefgh'.indexOf(n[0]); }

  // Potez kao ceo broj: from | to<<7 | promo<<14 | flags<<17
  function mkMove(from, to, promo, fl) { return from | (to << 7) | (promo << 14) | (fl << 17); }
  function mFrom(m) { return m & 127; }
  function mTo(m) { return (m >> 7) & 127; }
  function mPromo(m) { return (m >> 14) & 7; }
  function mFlags(m) { return m >>> 17; }

  // ---------------------------------------------------------------- zobrist
  var seed = 0x2545F491;
  function rnd() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; }
  var Z1 = new Int32Array(16 * 128), Z2 = new Int32Array(16 * 128);
  var ZC1 = new Int32Array(16), ZC2 = new Int32Array(16);
  var ZE1 = new Int32Array(128), ZE2 = new Int32Array(128);
  var i;
  for (i = 0; i < Z1.length; i++) { Z1[i] = rnd(); Z2[i] = rnd(); }
  for (i = 0; i < 16; i++) { ZC1[i] = rnd(); ZC2[i] = rnd(); }
  for (i = 0; i < 128; i++) { ZE1[i] = rnd(); ZE2[i] = rnd(); }
  var ZT1 = rnd(), ZT2 = rnd();

  var CASTLE_MASK = new Int8Array(128).fill(15);
  CASTLE_MASK[0x74] = 12; CASTLE_MASK[0x77] = 14; CASTLE_MASK[0x70] = 13;
  CASTLE_MASK[0x04] = 3; CASTLE_MASK[0x07] = 11; CASTLE_MASK[0x00] = 7;

  // =================================================================== Chess
  function Chess(fen) { this.b = new Int8Array(128); this.load(fen || START_FEN); }

  Chess.prototype.load = function (fen) {
    var parts = fen.trim().split(/\s+/), b = this.b, row = 0, col = 0, k, c;
    b.fill(0); this.kings = [0, 0];
    for (k = 0; k < parts[0].length; k++) {
      c = parts[0][k];
      if (c === '/') { row++; col = 0; }
      else if (c >= '1' && c <= '8') col += +c;
      else {
        var lower = c.toLowerCase(), t = '.pnbrqk'.indexOf(lower), color = c === lower ? BLACK : WHITE;
        b[row * 16 + col] = t | color;
        if (t === KING) this.kings[color ? 1 : 0] = row * 16 + col;
        col++;
      }
    }
    this.turn = parts[1] === 'b' ? BLACK : WHITE;
    var cs = parts[2] || '-';
    this.castle = (cs.indexOf('K') >= 0 ? 1 : 0) | (cs.indexOf('Q') >= 0 ? 2 : 0) |
                  (cs.indexOf('k') >= 0 ? 4 : 0) | (cs.indexOf('q') >= 0 ? 8 : 0);
    this.ep = parts[3] && parts[3] !== '-' ? sqFromName(parts[3]) : -1;
    this.half = +(parts[4] || 0);
    this.full = +(parts[5] || 1);
    this.stack = []; this.hist = [];
    this.rehash();
  };

  Chess.prototype.rehash = function () {
    var h1 = 0, h2 = 0, sq, p;
    for (sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      p = this.b[sq];
      if (p) { h1 ^= Z1[p * 128 + sq]; h2 ^= Z2[p * 128 + sq]; }
    }
    h1 ^= ZC1[this.castle]; h2 ^= ZC2[this.castle];
    if (this.ep >= 0) { h1 ^= ZE1[this.ep]; h2 ^= ZE2[this.ep]; }
    if (this.turn) { h1 ^= ZT1; h2 ^= ZT2; }
    this.h1 = h1; this.h2 = h2;
  };

  Chess.prototype.fen = function () {
    var s = '', row, col, empty, p;
    for (row = 0; row < 8; row++) {
      empty = 0;
      for (col = 0; col < 8; col++) {
        p = this.b[row * 16 + col];
        if (!p) { empty++; continue; }
        if (empty) { s += empty; empty = 0; }
        var ch = '.pnbrqk'[p & 7];
        s += (p & 8) ? ch : ch.toUpperCase();
      }
      if (empty) s += empty;
      if (row < 7) s += '/';
    }
    var cs = (this.castle & 1 ? 'K' : '') + (this.castle & 2 ? 'Q' : '') + (this.castle & 4 ? 'k' : '') + (this.castle & 8 ? 'q' : '');
    return s + ' ' + (this.turn ? 'b' : 'w') + ' ' + (cs || '-') + ' ' + (this.ep >= 0 ? sqName(this.ep) : '-') + ' ' + this.half + ' ' + this.full;
  };

  Chess.prototype.attacked = function (sq, by) {
    var b = this.b, k, t, q, d;
    if (by === WHITE) {
      t = sq + 15; if (!(t & 0x88) && b[t] === PAWN) return true;
      t = sq + 17; if (!(t & 0x88) && b[t] === PAWN) return true;
    } else {
      t = sq - 15; if (!(t & 0x88) && b[t] === (PAWN | BLACK)) return true;
      t = sq - 17; if (!(t & 0x88) && b[t] === (PAWN | BLACK)) return true;
    }
    for (k = 0; k < 8; k++) {
      t = sq + N_DIRS[k]; if (!(t & 0x88) && b[t] === (KNIGHT | by)) return true;
      t = sq + K_DIRS[k]; if (!(t & 0x88) && b[t] === (KING | by)) return true;
    }
    for (k = 0; k < 4; k++) {
      d = B_DIRS[k]; t = sq + d;
      while (!(t & 0x88)) { q = b[t]; if (q) { if (q === (BISHOP | by) || q === (QUEEN | by)) return true; break; } t += d; }
      d = R_DIRS[k]; t = sq + d;
      while (!(t & 0x88)) { q = b[t]; if (q) { if (q === (ROOK | by) || q === (QUEEN | by)) return true; break; } t += d; }
    }
    return false;
  };

  /** Sva polja sa figurama boje `by` koje napadaju polje `sq`. */
  Chess.prototype.attackers = function (sq, by) {
    var b = this.b, out = [], k, t, q, d;
    var pd = by === WHITE ? [15, 17] : [-15, -17];
    for (k = 0; k < 2; k++) { t = sq + pd[k]; if (!(t & 0x88) && b[t] === (PAWN | by)) out.push(t); }
    for (k = 0; k < 8; k++) {
      t = sq + N_DIRS[k]; if (!(t & 0x88) && b[t] === (KNIGHT | by)) out.push(t);
      t = sq + K_DIRS[k]; if (!(t & 0x88) && b[t] === (KING | by)) out.push(t);
    }
    for (k = 0; k < 4; k++) {
      d = B_DIRS[k]; t = sq + d;
      while (!(t & 0x88)) { q = b[t]; if (q) { if (q === (BISHOP | by) || q === (QUEEN | by)) out.push(t); break; } t += d; }
      d = R_DIRS[k]; t = sq + d;
      while (!(t & 0x88)) { q = b[t]; if (q) { if (q === (ROOK | by) || q === (QUEEN | by)) out.push(t); break; } t += d; }
    }
    return out;
  };

  /** Polja koja figura na `sq` napada (pešak: samo dijagonale). */
  Chess.prototype.attacksFrom = function (sq) {
    var b = this.b, p = b[sq], t = p & 7, out = [], k, to, d, dirs;
    if (!p) return out;
    if (t === PAWN) {
      var f = (p & 8) ? 16 : -16;
      [f - 1, f + 1].forEach(function (c) { if (!((sq + c) & 0x88)) out.push(sq + c); });
      return out;
    }
    dirs = t === KNIGHT ? N_DIRS : t === BISHOP ? B_DIRS : t === ROOK ? R_DIRS : K_DIRS;
    var slide = t === BISHOP || t === ROOK || t === QUEEN;
    for (k = 0; k < dirs.length; k++) {
      d = dirs[k]; to = sq + d;
      while (!(to & 0x88)) { out.push(to); if (b[to] || !slide) break; to += d; }
    }
    return out;
  };

  Chess.prototype.inCheck = function () { return this.attacked(this.kings[this.turn ? 1 : 0], this.turn ^ 8); };

  Chess.prototype.pseudo = function (capOnly) {
    var b = this.b, us = this.turn, them = us ^ 8, out = [], from, p, t, to, d, k, q, dirs, slide;
    for (from = 0; from < 128; from++) {
      if (from & 0x88) { from += 7; continue; }
      p = b[from];
      if (!p || (p & 8) !== us) continue;
      t = p & 7;
      if (t === PAWN) {
        var dir = us ? 16 : -16, startRow = us ? 1 : 6, promoRow = us ? 7 : 0;
        to = from + dir;
        if (!b[to]) {
          if ((to >> 4) === promoRow) {
            out.push(mkMove(from, to, QUEEN, 0), mkMove(from, to, KNIGHT, 0), mkMove(from, to, ROOK, 0), mkMove(from, to, BISHOP, 0));
          } else if (!capOnly) {
            out.push(mkMove(from, to, 0, 0));
            if ((from >> 4) === startRow && !b[to + dir]) out.push(mkMove(from, to + dir, 0, FL_DOUBLE));
          }
        }
        for (k = -1; k <= 1; k += 2) {
          to = from + dir + k;
          if (to & 0x88) continue;
          q = b[to];
          if (q && (q & 8) === them) {
            if ((to >> 4) === promoRow) out.push(mkMove(from, to, QUEEN, 0), mkMove(from, to, KNIGHT, 0), mkMove(from, to, ROOK, 0), mkMove(from, to, BISHOP, 0));
            else out.push(mkMove(from, to, 0, 0));
          } else if (to === this.ep) out.push(mkMove(from, to, 0, FL_EP));
        }
        continue;
      }
      dirs = t === KNIGHT ? N_DIRS : t === BISHOP ? B_DIRS : t === ROOK ? R_DIRS : K_DIRS;
      slide = t === BISHOP || t === ROOK || t === QUEEN;
      for (k = 0; k < dirs.length; k++) {
        d = dirs[k]; to = from + d;
        while (!(to & 0x88)) {
          q = b[to];
          if (q) { if ((q & 8) === them) out.push(mkMove(from, to, 0, 0)); break; }
          if (!capOnly) out.push(mkMove(from, to, 0, 0));
          if (!slide) break;
          to += d;
        }
      }
      if (t === KING && !capOnly) {
        if (us === WHITE && from === 0x74) {
          if ((this.castle & 1) && !b[0x75] && !b[0x76] && b[0x77] === ROOK && !this.attacked(0x74, them) && !this.attacked(0x75, them) && !this.attacked(0x76, them)) out.push(mkMove(0x74, 0x76, 0, FL_CASTLE));
          if ((this.castle & 2) && !b[0x73] && !b[0x72] && !b[0x71] && b[0x70] === ROOK && !this.attacked(0x74, them) && !this.attacked(0x73, them) && !this.attacked(0x72, them)) out.push(mkMove(0x74, 0x72, 0, FL_CASTLE));
        } else if (us === BLACK && from === 0x04) {
          if ((this.castle & 4) && !b[0x05] && !b[0x06] && b[0x07] === (ROOK | BLACK) && !this.attacked(0x04, them) && !this.attacked(0x05, them) && !this.attacked(0x06, them)) out.push(mkMove(0x04, 0x06, 0, FL_CASTLE));
          if ((this.castle & 8) && !b[0x03] && !b[0x02] && !b[0x01] && b[0x00] === (ROOK | BLACK) && !this.attacked(0x04, them) && !this.attacked(0x03, them) && !this.attacked(0x02, them)) out.push(mkMove(0x04, 0x02, 0, FL_CASTLE));
        }
      }
    }
    return out;
  };

  Chess.prototype.make = function (m) {
    var b = this.b, from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = m >>> 17;
    var us = this.turn, p = b[from], cap = b[to], h1 = this.h1, h2 = this.h2;
    var u = { m: m, cap: cap, castle: this.castle, ep: this.ep, half: this.half, h1: h1, h2: h2 };
    this.stack.push(u); this.hist.push(h1);
    if (this.ep >= 0) { h1 ^= ZE1[this.ep]; h2 ^= ZE2[this.ep]; }
    h1 ^= ZC1[this.castle]; h2 ^= ZC2[this.castle];
    h1 ^= Z1[p * 128 + from]; h2 ^= Z2[p * 128 + from];
    if (cap) { h1 ^= Z1[cap * 128 + to]; h2 ^= Z2[cap * 128 + to]; }
    var np = promo ? (promo | us) : p;
    b[to] = np; b[from] = 0;
    h1 ^= Z1[np * 128 + to]; h2 ^= Z2[np * 128 + to];
    if (fl & FL_EP) {
      var cs = to + (us ? -16 : 16);
      cap = b[cs]; u.cap = cap; b[cs] = 0;
      h1 ^= Z1[cap * 128 + cs]; h2 ^= Z2[cap * 128 + cs];
    } else if (fl & FL_CASTLE) {
      var rf, rt;
      if (to === 0x76) { rf = 0x77; rt = 0x75; } else if (to === 0x72) { rf = 0x70; rt = 0x73; }
      else if (to === 0x06) { rf = 0x07; rt = 0x05; } else { rf = 0x00; rt = 0x03; }
      var r = b[rf]; b[rt] = r; b[rf] = 0;
      h1 ^= Z1[r * 128 + rf] ^ Z1[r * 128 + rt]; h2 ^= Z2[r * 128 + rf] ^ Z2[r * 128 + rt];
    }
    if ((p & 7) === KING) this.kings[us ? 1 : 0] = to;
    this.castle &= CASTLE_MASK[from] & CASTLE_MASK[to];
    h1 ^= ZC1[this.castle]; h2 ^= ZC2[this.castle];
    this.ep = (fl & FL_DOUBLE) ? (from + to) >> 1 : -1;
    if (this.ep >= 0) { h1 ^= ZE1[this.ep]; h2 ^= ZE2[this.ep]; }
    this.half = ((p & 7) === PAWN || cap) ? 0 : this.half + 1;
    if (us === BLACK) this.full++;
    this.turn ^= 8; h1 ^= ZT1; h2 ^= ZT2;
    this.h1 = h1; this.h2 = h2;
  };

  Chess.prototype.undo = function () {
    var u = this.stack.pop(); this.hist.pop();
    var b = this.b, m = u.m, from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = m >>> 17;
    this.turn ^= 8;
    var us = this.turn, p = promo ? (PAWN | us) : b[to];
    b[from] = p;
    if (fl & FL_EP) { b[to] = 0; b[to + (us ? -16 : 16)] = u.cap; } else b[to] = u.cap;
    if (fl & FL_CASTLE) {
      if (to === 0x76) { b[0x77] = b[0x75]; b[0x75] = 0; } else if (to === 0x72) { b[0x70] = b[0x73]; b[0x73] = 0; }
      else if (to === 0x06) { b[0x07] = b[0x05]; b[0x05] = 0; } else { b[0x00] = b[0x03]; b[0x03] = 0; }
    }
    if ((p & 7) === KING) this.kings[us ? 1 : 0] = from;
    this.castle = u.castle; this.ep = u.ep; this.half = u.half; this.h1 = u.h1; this.h2 = u.h2;
    if (us === BLACK) this.full--;
    return m;
  };

  Chess.prototype.makeNull = function () {
    this.stack.push({ m: 0, ep: this.ep, half: this.half, h1: this.h1, h2: this.h2 });
    this.hist.push(this.h1);
    if (this.ep >= 0) { this.h1 ^= ZE1[this.ep]; this.h2 ^= ZE2[this.ep]; }
    this.ep = -1; this.half++; this.turn ^= 8; this.h1 ^= ZT1; this.h2 ^= ZT2;
  };
  Chess.prototype.undoNull = function () {
    var u = this.stack.pop(); this.hist.pop();
    this.turn ^= 8; this.ep = u.ep; this.half = u.half; this.h1 = u.h1; this.h2 = u.h2;
  };

  Chess.prototype.isLegal = function (m) {
    var us = this.turn; this.make(m);
    var ok = !this.attacked(this.kings[us ? 1 : 0], this.turn);
    this.undo(); return ok;
  };

  Chess.prototype.moves = function () {
    var ps = this.pseudo(false), out = [], k;
    for (k = 0; k < ps.length; k++) if (this.isLegal(ps[k])) out.push(ps[k]);
    return out;
  };

  Chess.prototype.uci = function (m) {
    return sqName(m & 127) + sqName((m >> 7) & 127) + (mPromo(m) ? '.pnbrqk'[mPromo(m)] : '');
  };
  Chess.prototype.findUci = function (u) {
    var ms = this.moves(), k;
    for (k = 0; k < ms.length; k++) if (this.uci(ms[k]) === u) return ms[k];
    return 0;
  };

  /** Broj ponavljanja trenutne pozicije u istoriji (bez trenutne). */
  Chess.prototype.repetitions = function () {
    var n = 0, k, lim = Math.max(0, this.hist.length - this.half);
    for (k = this.hist.length - 2; k >= lim; k -= 2) if (this.hist[k] === this.h1) n++;
    return n;
  };

  Chess.prototype.insufficient = function () {
    var b = this.b, sq, p, minors = 0;
    for (sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      p = b[sq] & 7;
      if (!p || p === KING) continue;
      if (p === PAWN || p === ROOK || p === QUEEN) return false;
      if (++minors > 1) return false;
    }
    return true;
  };

  Chess.prototype.hasPieces = function (color) {
    var b = this.b, sq, p;
    for (sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      p = b[sq];
      if (p && (p & 8) === color && (p & 7) > PAWN && (p & 7) < KING) return true;
    }
    return false;
  };

  /** Stanje partije: null dok traje, inače {result:'1-0'|'0-1'|'1/2', reason}. */
  Chess.prototype.status = function () {
    if (this.moves().length === 0) {
      if (this.inCheck()) return { result: this.turn ? '1-0' : '0-1', reason: 'mat' };
      return { result: '1/2', reason: 'pat' };
    }
    if (this.half >= 100) return { result: '1/2', reason: 'pravilo 50 poteza' };
    if (this.repetitions() >= 2) return { result: '1/2', reason: 'trostruko ponavljanje' };
    if (this.insufficient()) return { result: '1/2', reason: 'nedovoljno materijala' };
    return null;
  };

  // Notacija na srpskom: K kralj, D dama, T top, L lovac, S skakač (konj)
  var SR_LETTER = ['', '', 'S', 'L', 'T', 'D', 'K'];
  Chess.prototype.san = function (m) {
    var from = m & 127, to = (m >> 7) & 127, fl = m >>> 17, p = this.b[from], t = p & 7, s;
    if (fl & FL_CASTLE) s = (to & 7) === 6 ? 'O-O' : 'O-O-O';
    else {
      var cap = this.b[to] || (fl & FL_EP);
      if (t === PAWN) {
        s = cap ? 'abcdefgh'[from & 7] + 'x' : '';
        s += sqName(to);
        if (mPromo(m)) s += '=' + SR_LETTER[mPromo(m)];
      } else {
        s = SR_LETTER[t];
        var ms = this.moves(), k, sameFile = false, sameRank = false, amb = false;
        for (k = 0; k < ms.length; k++) {
          var o = ms[k], of = o & 127;
          if (of !== from && ((o >> 7) & 127) === to && (this.b[of] & 7) === t) {
            amb = true;
            if ((of & 7) === (from & 7)) sameFile = true;
            if ((of >> 4) === (from >> 4)) sameRank = true;
          }
        }
        if (amb) s += !sameFile ? 'abcdefgh'[from & 7] : !sameRank ? (8 - (from >> 4)) : sqName(from);
        if (cap) s += 'x';
        s += sqName(to);
      }
    }
    this.make(m);
    if (this.inCheck()) s += this.moves().length ? '+' : '#';
    this.undo();
    return s;
  };

  // =================================================================== ocena
  var PST = {};
  PST[PAWN] = [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5,
    0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0];
  PST[KNIGHT] = [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
    -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50];
  PST[BISHOP] = [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
    -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20];
  PST[ROOK] = [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
    -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0];
  PST[QUEEN] = [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
    0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20];
  var KING_MG = [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20];
  var KING_EG = [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30,
    -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50];
  var PASSED_MG = [0, 5, 10, 20, 35, 60, 0], PASSED_EG = [0, 10, 20, 40, 70, 120, 0];
  var PHASE = [0, 0, 1, 1, 2, 4, 0];

  var wCnt = new Int8Array(8), bCnt = new Int8Array(8), bMin = new Int8Array(8), wMax = new Int8Array(8);

  /** Statička ocena u stotinkama pešaka, iz ugla strane koja je na potezu. */
  function evaluate(pos) {
    var b = pos.b, sq, p, t, c, row, col, idx, f, ff;
    var mg0 = 0, mg1 = 0, eg0 = 0, eg1 = 0, phase = 0, bish0 = 0, bish1 = 0, mat0 = 0, mat1 = 0;
    wCnt.fill(0); bCnt.fill(0); bMin.fill(8); wMax.fill(-1);
    for (sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      p = b[sq];
      if ((p & 7) !== PAWN) continue;
      row = sq >> 4; col = sq & 7;
      if (p & 8) { bCnt[col]++; if (row < bMin[col]) bMin[col] = row; }
      else { wCnt[col]++; if (row > wMax[col]) wMax[col] = row; }
    }
    for (sq = 0; sq < 128; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      p = b[sq]; if (!p) continue;
      t = p & 7; c = p & 8; row = sq >> 4; col = sq & 7;
      idx = c ? (7 - row) * 8 + col : row * 8 + col;
      var mg = 0, eg = 0;
      phase += PHASE[t];
      if (t === PAWN) {
        mg = 100 + PST[PAWN][idx]; eg = 110 + (PST[PAWN][idx] >> 1);
        var rr = c ? row - 1 : 6 - row, passed = true, isolated = true;
        for (ff = col - 1; ff <= col + 1; ff++) {
          if (ff < 0 || ff > 7) continue;
          if (c ? wMax[ff] > row : bMin[ff] < row) passed = false;
          if (ff !== col && (c ? bCnt[ff] : wCnt[ff])) isolated = false;
        }
        if (passed) { mg += PASSED_MG[rr]; eg += PASSED_EG[rr]; }
        if (isolated) { mg -= 10; eg -= 15; }
        if ((c ? bCnt[col] : wCnt[col]) > 1) { mg -= 10; eg -= 18; }
      } else if (t === KING) {
        mg = KING_MG[idx]; eg = KING_EG[idx];
        // štit od pešaka ispred rokiranog kralja
        if ((c ? row === 0 : row === 7) && (col <= 2 || col >= 5)) {
          var dir = c ? 16 : -16;
          for (f = -1; f <= 1; f++) {
            var s1 = sq + dir + f, s2 = sq + 2 * dir + f;
            if (!(s1 & 0x88) && b[s1] === (PAWN | c)) mg += 12;
            else if (!(s2 & 0x88) && b[s2] === (PAWN | c)) mg += 6;
          }
        }
      } else {
        mg = VALUE[t] + PST[t][idx]; eg = VALUE[t] + PST[t][idx];
        if (t === BISHOP) { if (c) bish1++; else bish0++; }
        if (t === ROOK) {
          var own = c ? bCnt[col] : wCnt[col], opp = c ? wCnt[col] : bCnt[col];
          if (!own && !opp) { mg += 20; eg += 10; } else if (!own) { mg += 10; eg += 5; }
        }
        if (c) mat1 += VALUE[t]; else mat0 += VALUE[t];
      }
      if (c) { mg1 += mg; eg1 += eg; } else { mg0 += mg; eg0 += eg; }
    }
    if (bish0 >= 2) { mg0 += 30; eg0 += 50; }
    if (bish1 >= 2) { mg1 += 30; eg1 += 50; }
    if (phase > 24) phase = 24;
    var score = (((mg0 - mg1) * phase + (eg0 - eg1) * (24 - phase)) / 24) | 0;
    // završnica: potisni protivničkog kralja ka ivici
    if (phase <= 6 && Math.abs(mat0 - mat1) >= 300) {
      var winW = mat0 > mat1, lk = pos.kings[winW ? 1 : 0], wk = pos.kings[winW ? 0 : 1];
      var lr = lk >> 4, lc = lk & 7;
      var centerDist = Math.max(3 - lr, lr - 4) + Math.max(3 - lc, lc - 4);
      var kd = Math.abs(lr - (wk >> 4)) + Math.abs(lc - (wk & 7));
      var mop = centerDist * 10 + (14 - kd) * 4;
      score += winW ? mop : -mop;
    }
    score += pos.turn ? -10 : 10; // tempo
    return pos.turn ? -score : score;
  }

  // ============================================================ knjiga otvaranja
  var BOOK = [
    ['e2e4', 'Kraljev pešak'],
    ['e2e4 e7e5', 'Otvorena partija'],
    ['e2e4 e7e5 g1f3 b8c6 f1c4', 'Italijanska partija'],
    ['e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3', 'Đuoko pjanisimo'],
    ['e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3 f8e7', 'Odbrana dva konja'],
    ['e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7', 'Španska partija'],
    ['e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4', 'Škotska partija'],
    ['e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4', 'Petrovljeva odbrana'],
    ['e2e4 e7e5 b1c3 g8f6', 'Bečka partija'],
    ['e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6', 'Sicilijanska odbrana, Najdorf'],
    ['e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3', 'Sicilijanska odbrana'],
    ['e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4', 'Sicilijanska odbrana'],
    ['e2e4 e7e6 d2d4 d7d5 b1c3 g8f6', 'Francuska odbrana'],
    ['e2e4 e7e6 d2d4 d7d5 e4e5 c7c5', 'Francuska odbrana, varijanta napredovanja'],
    ['e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5', 'Karo-Kan odbrana'],
    ['e2e4 d7d5 e4d5 d8d5 b1c3 d5a5', 'Skandinavska odbrana'],
    ['e2e4 d7d6 d2d4 g8f6 b1c3 g7g6', 'Pirceva odbrana'],
    ['d2d4', 'Damin pešak'],
    ['d2d4 d7d5 c2c4 e7e6 b1c3 g8f6', 'Odbijeni damin gambit'],
    ['d2d4 d7d5 c2c4 c7c6 g1f3 g8f6', 'Slovenska odbrana'],
    ['d2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3', 'Primljeni damin gambit'],
    ['d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3', 'Londonski sistem'],
    ['d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6', 'Kraljeva indijska odbrana'],
    ['d2d4 g8f6 c2c4 e7e6 b1c3 f8b4', 'Nimcovičeva indijska odbrana'],
    ['d2d4 g8f6 c2c4 e7e6 g1f3 b7b6', 'Damina indijska odbrana'],
    ['d2d4 g8f6 c2c4 c7c5 d4d5 b7b5', 'Volški gambit'],
    ['c2c4 e7e5 b1c3 g8f6 g1f3 b8c6', 'Engleska partija'],
    ['c2c4 g8f6 b1c3 e7e6', 'Engleska partija'],
    ['g1f3 d7d5 g2g3 g8f6 f1g2', 'Retijeva partija']
  ];

  function isPrefix(a, b) { // a je prefiks niza b
    if (a.length > b.length) return false;
    for (var k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
    return true;
  }

  /** {name, next:[uci]} za niz poteza, ili null kada je partija izašla iz knjige. */
  function bookInfo(moves) {
    var next = [], name = null, nameLen = 0, inBook = false, k;
    for (k = 0; k < BOOK.length; k++) {
      var lm = BOOK[k][0].split(' ');
      if (isPrefix(moves, lm)) {
        inBook = true;
        if (lm.length > moves.length && next.indexOf(lm[moves.length]) < 0) next.push(lm[moves.length]);
      }
      if (isPrefix(lm, moves) && lm.length > nameLen) { name = BOOK[k][1]; nameLen = lm.length; }
    }
    // ako sve linije kojima partija ide nose isto ime, to je već prepoznatljivo otvaranje
    var ahead = [];
    for (k = 0; k < BOOK.length; k++) {
      if (moves.length >= 2 && isPrefix(moves, BOOK[k][0].split(' ')) && ahead.indexOf(BOOK[k][1]) < 0) ahead.push(BOOK[k][1]);
    }
    if (ahead.length === 1) name = ahead[0];
    return inBook ? { name: name, next: next } : null;
  }

  // =================================================================== Engine
  var LEVELS = [
    { id: 0, name: 'Amater',      depth: 2,  noise: 220, blunder: 0.15, book: false },
    { id: 1, name: 'Rekreativac', depth: 3,  noise: 50,  blunder: 0.03, book: true },
    { id: 2, name: 'Ekspert',     depth: 7,  time: 1300, book: true },
    { id: 3, name: 'Velemajstor', depth: 40, time: 3500, book: true }
  ];

  function Engine() {
    this.size = 1 << 18; this.mask = this.size - 1;
    this.ttKey = new Int32Array(this.size); this.ttMove = new Int32Array(this.size);
    this.ttScore = new Int32Array(this.size); this.ttDepth = new Int8Array(this.size); this.ttFlag = new Int8Array(this.size);
    this.hist = new Int32Array(16 * 128);
    this.killers = new Int32Array(256);
    this.rootMoves = null;
  }

  Engine.prototype.ttStore = function (pos, depth, flag, score, move, ply) {
    var i = pos.h1 & this.mask;
    if (score > MATE - 500) score += ply; else if (score < -MATE + 500) score -= ply;
    this.ttKey[i] = pos.h2; this.ttDepth[i] = depth; this.ttFlag[i] = flag; this.ttScore[i] = score; this.ttMove[i] = move;
  };

  Engine.prototype.orderScores = function (pos, moves, ttMove, ply) {
    var b = pos.b, sc = new Int32Array(moves.length), k, m, to, v;
    for (k = 0; k < moves.length; k++) {
      m = moves[k]; to = (m >> 7) & 127; v = b[to];
      if (m === ttMove) sc[k] = 2000000;
      else if (v || (m >>> 17) & FL_EP) sc[k] = 1000000 + VALUE[(v & 7) || PAWN] * 10 - (b[m & 127] & 7);
      else if (((m >> 14) & 7) === QUEEN) sc[k] = 900000;
      else if (m === this.killers[ply * 2]) sc[k] = 800000;
      else if (m === this.killers[ply * 2 + 1]) sc[k] = 790000;
      else sc[k] = this.hist[b[m & 127] * 128 + to];
    }
    return sc;
  };

  function pickNext(moves, sc, k) {
    var best = k, j;
    for (j = k + 1; j < moves.length; j++) if (sc[j] > sc[best]) best = j;
    if (best !== k) {
      var tm = moves[k]; moves[k] = moves[best]; moves[best] = tm;
      var ts = sc[k]; sc[k] = sc[best]; sc[best] = ts;
    }
    return moves[k];
  }

  Engine.prototype.qsearch = function (pos, alpha, beta, ply) {
    if ((++this.nodes & 2047) === 0 && Date.now() > this.deadline) this.stop = true;
    if (this.stop) return 0;
    var stand = evaluate(pos);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (ply > 64) return stand;
    var moves = pos.pseudo(true), sc = this.orderScores(pos, moves, 0, ply), us = pos.turn, k, m, s;
    for (k = 0; k < moves.length; k++) {
      m = pickNext(moves, sc, k);
      var victim = pos.b[(m >> 7) & 127] & 7;
      if (!((m >> 14) & 7) && stand + VALUE[victim || PAWN] + 200 < alpha) continue;
      pos.make(m);
      if (pos.attacked(pos.kings[us ? 1 : 0], pos.turn)) { pos.undo(); continue; }
      s = -this.qsearch(pos, -beta, -alpha, ply + 1);
      pos.undo();
      if (this.stop) return 0;
      if (s > alpha) { if (s >= beta) return s; alpha = s; }
    }
    return alpha;
  };

  Engine.prototype.search = function (pos, depth, alpha, beta, ply, allowNull) {
    if ((++this.nodes & 2047) === 0 && Date.now() > this.deadline) this.stop = true;
    if (this.stop) return 0;
    var inCheck = pos.inCheck();
    if (ply > 0) {
      if (pos.half >= 100 || pos.repetitions() > 0 || pos.insufficient()) return 0;
      if (alpha < -MATE + ply) alpha = -MATE + ply;
      if (beta > MATE - ply - 1) beta = MATE - ply - 1;
      if (alpha >= beta) return alpha;
    }
    if (inCheck && ply < 60) depth++;
    if (depth <= 0) return this.qsearch(pos, alpha, beta, ply);

    var idx = pos.h1 & this.mask, ttMove = 0;
    if (this.ttKey[idx] === pos.h2) {
      ttMove = this.ttMove[idx];
      if (ply > 0 && this.ttDepth[idx] >= depth) {
        var ts = this.ttScore[idx], f = this.ttFlag[idx];
        if (ts > MATE - 500) ts -= ply; else if (ts < -MATE + 500) ts += ply;
        if (f === 1 || (f === 2 && ts >= beta) || (f === 3 && ts <= alpha)) return ts;
      }
    }
    var isPv = beta - alpha > 1;
    if (allowNull && !isPv && !inCheck && depth >= 3 && ply > 0 && pos.hasPieces(pos.turn) && evaluate(pos) >= beta) {
      pos.makeNull();
      var ns = -this.search(pos, depth - 3, -beta, -beta + 1, ply + 1, false);
      pos.undoNull();
      if (this.stop) return 0;
      if (ns >= beta && ns < MATE - 500) return beta;
    }

    var moves = pos.pseudo(false);
    if (ply === 0 && this.rootMoves) moves = moves.filter(function (m) { return this.rootMoves.indexOf(m) >= 0; }, this);
    var sc = this.orderScores(pos, moves, ttMove, ply);
    var best = -INF, bestMove = 0, legal = 0, origAlpha = alpha, us = pos.turn, k, m, s;
    for (k = 0; k < moves.length; k++) {
      m = pickNext(moves, sc, k);
      var isCap = pos.b[(m >> 7) & 127] || ((m >>> 17) & FL_EP), isPromo = (m >> 14) & 7;
      pos.make(m);
      if (pos.attacked(pos.kings[us ? 1 : 0], pos.turn)) { pos.undo(); continue; }
      legal++;
      if (legal === 1) s = -this.search(pos, depth - 1, -beta, -alpha, ply + 1, true);
      else {
        var red = 0;
        if (depth >= 3 && legal > 4 && !isCap && !isPromo && !inCheck && !pos.inCheck()) red = legal > 12 ? 2 : 1;
        s = -this.search(pos, depth - 1 - red, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && !this.stop) s = -this.search(pos, depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.undo();
      if (this.stop) return 0;
      if (s > best) {
        best = s; bestMove = m;
        if (ply === 0) { this.rootBest = m; this.rootScore = s; }
        if (s > alpha) {
          alpha = s;
          if (s >= beta) {
            if (!isCap) {
              if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
              this.hist[pos.b[m & 127] * 128 + ((m >> 7) & 127)] += depth * depth;
            }
            break;
          }
        }
      }
    }
    if (!legal) return inCheck ? -MATE + ply : 0;
    this.ttStore(pos, depth, best >= beta ? 2 : best > origAlpha ? 1 : 3, best, bestMove, ply);
    return best;
  };

  /** Iterativno produbljivanje. Vraća {move, score, depth}. */
  Engine.prototype.think = function (pos, maxDepth, timeMs) {
    var start = Date.now(), d, s, k, res = { move: 0, score: 0, depth: 0 };
    this.nodes = 0; this.stop = false; this.deadline = start + (timeMs || 1e9);
    this.killers.fill(0);
    for (k = 0; k < this.hist.length; k++) this.hist[k] >>= 2;
    for (d = 1; d <= maxDepth; d++) {
      this.rootBest = 0;
      s = this.search(pos, d, -INF, INF, 0, false);
      if (this.stop) break;
      res = { move: this.rootBest, score: s, depth: d };
      if (Math.abs(s) > MATE - 200 && d >= MATE - Math.abs(s) + 1) break;
      if (timeMs && Date.now() - start > timeMs * 0.45) break;
    }
    if (!res.move) { var ms = pos.moves(); res.move = ms[0] || 0; }
    return res;
  };

  /** Glavna varijanta iz transpozicione tabele (niz uci poteza). */
  Engine.prototype.pv = function (pos, maxLen) {
    var out = [], made = 0;
    while (out.length < (maxLen || 6)) {
      var idx = pos.h1 & this.mask;
      if (this.ttKey[idx] !== pos.h2 || !this.ttMove[idx]) break;
      var m = this.ttMove[idx], ms = pos.moves();
      if (ms.indexOf(m) < 0) break;
      out.push(pos.uci(m)); pos.make(m); made++;
    }
    while (made--) pos.undo();
    return out;
  };

  /** Tačna ocena svakog legalnog poteza na zadatoj dubini (za slabije nivoe). */
  Engine.prototype.scoreAll = function (pos, depth) {
    var ms = pos.moves(), out = [], k;
    this.stop = false; this.deadline = Date.now() + 1e9; this.nodes = 0;
    for (k = 0; k < ms.length; k++) {
      pos.make(ms[k]);
      out.push({ m: ms[k], s: -this.search(pos, depth - 1, -INF, INF, 1, true) });
      pos.undo();
    }
    out.sort(function (a, b) { return b.s - a.s; });
    return out;
  };

  /** Potez računara za dati nivo. */
  Engine.prototype.play = function (pos, levelId, history) {
    var L = LEVELS[levelId] || LEVELS[1];
    if (L.book && history.length < 12) {
      var bi = bookInfo(history);
      if (bi && bi.next.length) {
        var bu = bi.next[Math.floor(Math.random() * bi.next.length)], bm = pos.findUci(bu);
        if (bm) return { move: bu, score: 0, best: 0, book: true };
      }
    }
    if (L.noise) {
      var all = this.scoreAll(pos, L.depth), pick = all[0];
      if (Math.random() < L.blunder) {
        var ok = all.filter(function (x) { return x.s > -MATE + 500; });
        pick = ok[Math.floor(Math.random() * ok.length)] || all[0];
      } else {
        var bestNoisy = -Infinity;
        all.forEach(function (x) {
          var v = x.s + (Math.random() * 2 - 1) * L.noise;
          if (x.s > MATE - 500) v += 5000; // mat uvek vidi
          if (v > bestNoisy) { bestNoisy = v; pick = x; }
        });
      }
      return { move: pos.uci(pick.m), score: pick.s, best: all[0].s };
    }
    var r = this.think(pos, L.depth, L.time);
    return { move: pos.uci(r.move), score: r.score, best: r.score, depth: r.depth };
  };

  /** Analiza za mentora: najbolji potez i ocena odigranog poteza. */
  Engine.prototype.analyze = function (pos, playedUci, timeMs) {
    var r = this.think(pos, 12, timeMs || 800);
    var out = { best: pos.uci(r.move), bestScore: r.score, depth: r.depth, pvBest: this.pv(pos, 6) };
    if (playedUci) {
      var pm = pos.findUci(playedUci);
      if (pm === r.move) { out.playedScore = r.score; out.pvPlayed = out.pvBest.slice(1); }
      else {
        this.stop = false; this.deadline = Date.now() + (timeMs || 800) * 3; this.rootMoves = [pm];
        var s = this.search(pos, Math.max(1, r.depth), -INF, INF, 0, false);
        this.rootMoves = null;
        if (this.stop) { // rezervna, plića provera
          this.stop = false; this.deadline = Date.now() + 1e9; this.rootMoves = [pm];
          s = this.search(pos, 2, -INF, INF, 0, false); this.rootMoves = null;
        }
        out.playedScore = Math.min(s, r.score);
        pos.make(pm); out.pvPlayed = this.pv(pos, 5); pos.undo();
      }
    }
    return out;
  };

  /** Ulazna tačka za Worker i za rezervni rad u glavnoj niti. */
  function handle(engine, req) {
    var pos = new Chess(req.startFen || START_FEN), k;
    for (k = 0; k < req.moves.length; k++) pos.make(pos.findUci(req.moves[k]));
    if (req.type === 'play') return engine.play(pos, req.level, req.moves);
    if (req.type === 'analyze') return engine.analyze(pos, req.played, req.timeMs);
    throw new Error('Nepoznat zahtev: ' + req.type);
  }

  return {
    PAWN: PAWN, KNIGHT: KNIGHT, BISHOP: BISHOP, ROOK: ROOK, QUEEN: QUEEN, KING: KING,
    WHITE: WHITE, BLACK: BLACK, START_FEN: START_FEN, VALUE: VALUE, MATE: MATE, LEVELS: LEVELS,
    FL_EP: FL_EP, FL_CASTLE: FL_CASTLE,
    sqName: sqName, sqFromName: sqFromName, mFrom: mFrom, mTo: mTo, mPromo: mPromo, mFlags: mFlags,
    Chess: Chess, Engine: Engine, evaluate: evaluate, bookInfo: bookInfo, handle: handle
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
