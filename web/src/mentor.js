/*
 * mentor.js — ocena poteza i objašnjenja na srpskom.
 * Čiste funkcije: primaju poziciju (Core.Chess) i rezultat analize engine-a, vraćaju tekst.
 */
var Mentor = (function (Core) {
  'use strict';
  var P = Core.PAWN, N = Core.KNIGHT, B = Core.BISHOP, R = Core.ROOK, Q = Core.QUEEN, K = Core.KING;
  var NOM = ['', 'pešak', 'konj', 'lovac', 'top', 'dama', 'kralj'];
  var INS = ['', 'pešakom', 'konjem', 'lovcem', 'topom', 'damom', 'kraljem'];   // instrumental: "uzimaš konjem"
  var ACC = ['', 'pešaka', 'konja', 'lovca', 'topa', 'damu', 'kralja'];
  var VAL = [0, 1, 3, 3, 5, 9, 100];
  // Rod: samo je dama ženskog roda
  function fem(t) { return t === Q; }
  function adjN(stem, t) { return fem(t) ? stem + 'a' : stem; }          // napadnut / napadnuta
  function adjA(stem, t) { return fem(t) ? stem + 'u' : stem + 'og'; }   // napadnutog / napadnutu
  function tvojN(t) { return (fem(t) ? 'tvoja ' : 'tvoj ') + NOM[t]; }
  function tvojA(t) { return (fem(t) ? 'tvoju ' : 'tvog ') + ACC[t]; }
  function njega(t) { return fem(t) ? 'je' : 'ga'; }
  var MATE = Core.MATE;
  var sq = Core.sqName;

  // Kategorije ocena (kao na velikim šahovskim sajtovima)
  var CLASSES = {
    brilliant:  { label: 'Briljantan potez', sym: '!!', color: '#1baca6', good: true },
    best:       { label: 'Najbolji potez',   sym: '★',  color: '#7fa650', good: true },
    excellent:  { label: 'Odličan potez',    sym: '!',  color: '#5c9ad6', good: true },
    good:       { label: 'Dobar potez',      sym: '✓',  color: '#8fb35d', good: true },
    book:       { label: 'Teorija',          sym: '📖', color: '#a88b6a', good: true },
    inaccuracy: { label: 'Netačnost',        sym: '?!', color: '#e6b422', good: false },
    mistake:    { label: 'Greška',           sym: '?',  color: '#e07b28', good: false },
    blunder:    { label: 'Gruba greška',     sym: '??', color: '#d23c3c', good: false }
  };

  var PIECE_TIPS = {};
  PIECE_TIPS[P] = 'Pešak ide jedno polje napred (sa početnog polja može i dva), a uzima koso, jedno polje dijagonalno. Kad stigne do poslednjeg reda, pretvara se u damu ili drugu figuru.';
  PIECE_TIPS[N] = 'Konj (zvanično skakač) se kreće u obliku slova L: dva polja pravo pa jedno u stranu. Jedini može da preskače figure. Najjači je u centru — "konj na ivici je tužan".';
  PIECE_TIPS[B] = 'Lovac ide dijagonalno koliko god polja želi, dok ga nešto ne zaustavi. Uvek ostaje na poljima iste boje. Voli otvorene dijagonale.';
  PIECE_TIPS[R] = 'Top ide pravo — vodoravno ili uspravno — koliko god polja želi. Najjači je na otvorenim linijama (bez pešaka) i na sedmom redu.';
  PIECE_TIPS[Q] = 'Dama spaja topa i lovca: ide u svim pravcima koliko god želi. Najjača je figura, zato je ne izvodi prerano — lako je napadnu slabije figure.';
  PIECE_TIPS[K] = 'Kralj ide jedno polje u bilo kom pravcu i nikad ne sme da stane na napadnuto polje. Rokada ga sklanja na sigurno. U završnici postaje aktivna figura.';

  var GREETING = 'Zdravo! Ja sam tvoj mentor. Tri zlatna pravila otvaranja: ' +
    '1) zauzmi centar pešacima (e4, d4), 2) brzo razvij konje i lovce, 3) napravi rokadu. ' +
    'Pre svakog poteza pitaj se: šta protivnik preti i da li su mi sve figure zaštićene? Igraj bez pomoći — tako se najbrže uči!';

  // --------------------------------------------------------------- pomoćne
  function winPct(cp) { return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); }
  function isMateScore(s) { return Math.abs(s) > MATE - 500; }
  function mateIn(s) { return Math.ceil((MATE - Math.abs(s)) / 2); }
  function fmtScore(s) {
    if (isMateScore(s)) return (s > 0 ? '+M' : '-M') + mateIn(s);
    return (s >= 0 ? '+' : '') + (s / 100).toFixed(1);
  }
  function colorOf(p) { return p & 8; }

  /** Da li figura na `s` gubi materijal: napadnuta, a nebranjena ili napadnuta slabijom figurom. */
  function hangInfo(pos, s) {
    var p = pos.b[s], t = p & 7;
    if (!p || t === K) return null;
    var c = colorOf(p), att = pos.attackers(s, c ^ 8);
    if (!att.length) return null;
    var minAtt = 100;
    att.forEach(function (a) { minAtt = Math.min(minAtt, VAL[pos.b[a] & 7]); });
    var defended = pos.attackers(s, c).length > 0;
    if (!defended || minAtt < VAL[t]) return { sq: s, type: t, by: minAtt, defended: defended };
    return null;
  }

  function hangingPieces(pos, color) {
    var out = [], s;
    for (s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      if (pos.b[s] && colorOf(pos.b[s]) === color) { var h = hangInfo(pos, s); if (h) out.push(h); }
    }
    out.sort(function (a, b) { return VAL[b.type] - VAL[a.type]; });
    return out;
  }

  /** Protivničke figure vredne pažnje koje figura na `s` napada. */
  function targetsFrom(pos, s) {
    var p = pos.b[s], c = colorOf(p), myVal = VAL[p & 7], out = [];
    pos.attacksFrom(s).forEach(function (t) {
      var q = pos.b[t];
      if (!q || colorOf(q) === c) return;
      var tt = q & 7;
      if (tt === K || VAL[tt] > myVal || (tt !== P && !pos.attackers(t, c ^ 8).length)) out.push({ sq: t, type: tt });
    });
    return out;
  }

  /**
   * Potez prostim rečima, npr. "lovac sa d3 uzima pešaka na g4, uz šah".
   * Šahovski zapis (npr. Lxg4+) se dodaje u zagradi da bi igrač usput naučio i njega.
   */
  function moveWords(pos, m) {
    var from = m & 127, to = (m >> 7) & 127, fl = m >>> 17, t = pos.b[from] & 7, promo = (m >> 14) & 7, w;
    var san = pos.san(m), last = san.charAt(san.length - 1);
    if (fl & Core.FL_CASTLE) w = (to & 7) === 6 ? 'mala rokada' : 'velika rokada';
    else {
      var cap = (fl & Core.FL_EP) ? P : (pos.b[to] & 7);
      w = NOM[t] + ' sa ' + sq(from) + (cap ? ' uzima ' + ACC[cap] + ' na ' + sq(to) + ((fl & Core.FL_EP) ? ' (uzimanje u prolazu)' : '') : ' na ' + sq(to));
      if (promo) w += ' i postaje ' + NOM[promo];
    }
    if (last === '#') w += ' — šah-mat';
    else if (last === '+') w += ', uz šah';
    return { words: w, san: san, say: w + ' (' + san + ')' };
  }

  /**
   * Činjenice o potezu `m` u poziciji `pos` (pozicija se vraća nepromenjena).
   */
  function moveFeatures(pos, m) {
    var from = m & 127, to = (m >> 7) & 127, fl = m >>> 17, p = pos.b[from], t = p & 7, us = colorOf(p), them = us ^ 8;
    var mw = moveWords(pos, m);
    var f = { from: from, to: to, type: t, san: mw.san, words: mw.words, say: mw.say };
    f.capture = (fl & Core.FL_EP) ? P : (pos.b[to] & 7);
    f.captureFree = f.capture && !pos.attackers(to, them).length;
    f.castle = !!(fl & Core.FL_CASTLE);
    f.promo = (m >> 14) & 7;
    var ply = pos.stack.length;
    f.opening = ply < 20;
    var backRow = us ? 0 : 7;
    f.develop = f.opening && (t === N || t === B) && (from >> 4) === backRow && (to >> 4) !== backRow;
    var center = ['d4', 'e4', 'd5', 'e5'];
    f.center = t === P && center.indexOf(sq(to)) >= 0;
    f.earlyQueen = ply < 12 && t === Q && !f.capture;
    f.kingWalk = t === K && !f.castle && ply < 40 && hasQueens(pos);
    f.rim = t === N && ((to & 7) === 0 || (to & 7) === 7) && !f.capture;
    f.fPawn = ply < 16 && t === P && (from & 7) === 5 && (from >> 4) === (us ? 1 : 6);
    f.repeat = f.opening && !f.capture && t !== P && t !== K && movedBefore(pos, from);

    var hangBefore = hangingPieces(pos, us);
    pos.make(m);
    f.check = pos.inCheck();
    f.mate = f.check && pos.moves().length === 0;
    var hangAfter = hangingPieces(pos, us);
    f.selfHang = hangAfter.filter(function (h) { return h.sq === to; })[0] || null;
    f.targets = targetsFrom(pos, to);
    // ponuda razmene: figura je napadnuta, ali branjena (nije prosto ostavljena)
    var enemyAtt = weakestAttacker(pos, to, them);
    if (t !== P && t !== K && enemyAtt >= 0 && !f.selfHang && !f.capture) {
      var myDef = weakestAttacker(pos, to, us);
      if (myDef >= 0) f.offer = { by: myDef, byType: pos.b[myDef] & 7, enemyType: pos.b[enemyAtt] & 7 };
    }
    f.fork = f.targets.length >= 2 && !f.selfHang;
    f.saved = hangBefore.filter(function (h) {
      var nowSq = h.sq === from ? to : h.sq;
      return !hangAfter.some(function (a) { return a.sq === nowSq; });
    });
    f.ignored = hangAfter.filter(function (h) { return h.sq !== to && hangBefore.some(function (b) { return b.sq === h.sq; }); });
    // figure koje su postale ugrožene baš zbog ovog poteza (ne računajući pomerenu)
    f.exposed = hangAfter.filter(function (h) { return h.sq !== to && !hangBefore.some(function (b) { return b.sq === h.sq; }); });
    // ko napada ugrožene figure (najslabiji napadač), za strelicu na tabli
    hangAfter.forEach(function (h) { h.att = weakestAttacker(pos, h.sq, them); });
    var col = to & 7;
    f.rookOpen = t === R && !hasPawnOnFile(pos, col);
    f.passedPush = t === P && !f.center && isPassed(pos, to);
    pos.undo();
    return f;
  }

  function weakestAttacker(pos, s, color) {
    var best = -1;
    pos.attackers(s, color).forEach(function (a) { if (best < 0 || VAL[pos.b[a] & 7] < VAL[pos.b[best] & 7]) best = a; });
    return best;
  }

  /** Najslabija figura strane na potezu koja LEGALNO može da uzme na polju `s`. */
  function weakestLegalAttacker(pos, s) {
    var best = -1;
    pos.moves().forEach(function (mv) {
      if (((mv >> 7) & 127) !== s) return;
      var fr = mv & 127;
      if (best < 0 || VAL[pos.b[fr] & 7] < VAL[pos.b[best] & 7]) best = fr;
    });
    return best;
  }

  function hasQueens(pos) {
    for (var s = 0; s < 128; s++) { if (s & 0x88) { s += 7; continue; } if ((pos.b[s] & 7) === Q) return true; }
    return false;
  }
  function hasPawnOnFile(pos, col) {
    for (var r = 0; r < 8; r++) if ((pos.b[r * 16 + col] & 7) === P) return true;
    return false;
  }
  function isPassed(pos, s) {
    var c = colorOf(pos.b[s]), row = s >> 4, col = s & 7, r, ff;
    for (ff = col - 1; ff <= col + 1; ff++) {
      if (ff < 0 || ff > 7) continue;
      for (r = 0; r < 8; r++) {
        var q = pos.b[r * 16 + ff];
        if (q === (P | (c ^ 8)) && (c ? r > row : r < row)) return false;
      }
    }
    return true;
  }
  function movedBefore(pos, from) {
    for (var k = pos.stack.length - 2; k >= 0; k -= 2) if (((pos.stack[k].m >> 7) & 127) === from) return true;
    return false;
  }

  // ------------------------------------------------------------- rečenice
  function listTargets(ts) {
    var names = ts.map(function (x) { return ACC[x.type] + ' na ' + sq(x.sq); });
    return names.length > 1 ? names.slice(0, -1).join(', ') + ' i ' + names[names.length - 1] : names[0];
  }

  /** Pozitivni razlozi za potez (najvažniji prvi). */
  function positiveReasons(f) {
    var r = [];
    if (f.mate) return ['Šah-mat! Kralj nema gde da pobegne.'];
    if (f.promo) r.push('Pešak stiže do kraja table i postaje ' + NOM[f.promo] + '!');
    if (f.offer) {
      r.push('**Nudiš razmenu:** ako protivnik uzme ' + tvojA(f.type) + ', vraćaš mu ' + INS[f.offer.byType] + ' sa ' + sq(f.offer.by) +
        (VAL[f.offer.enemyType] > VAL[f.type] ? ' — on bi izgubio više nego ti.' : ' — razmena je ravnopravna.'));
    }
    if (f.capture && f.captureFree) r.push('Uzimaš ' + adjA('nebranjen', f.capture) + ' ' + ACC[f.capture] + ' — čist dobitak materijala.');
    else if (f.capture && VAL[f.capture] > VAL[f.type]) r.push('Uzimaš ' + ACC[f.capture] + ' figurom manje vrednosti — dobra razmena.');
    else if (f.capture) r.push('Razmena: uzimaš ' + ACC[f.capture] + '.');
    if (f.fork) r.push('Viljuška! Tvoj ' + NOM[f.type] + ' istovremeno napada ' + listTargets(f.targets) + ' — protivnik ne može sve da spasi.');
    else if (f.check) r.push('Daješ šah i protivnik mora da reaguje.');
    else if (f.targets.length === 1 && f.targets[0].type !== K) r.push('Napadaš ' + ACC[f.targets[0].type] + ' na ' + sq(f.targets[0].sq) + '.');
    if (f.saved.length && !f.capture) {
      var s0 = f.saved[0];
      r.push(s0.sq === f.from ? 'Sklanjaš ' + adjA('napadnut', s0.type) + ' ' + ACC[s0.type] + ' na sigurno.' : 'Štitiš ' + adjA('napadnut', s0.type) + ' ' + ACC[s0.type] + ' na ' + sq(s0.sq) + '.');
    }
    if (f.castle) r.push('Rokada: kralj je na sigurnom, a top ulazi u igru.');
    if (f.develop) r.push('Razvijaš ' + ACC[f.type] + ' — u otvaranju figure treba što pre dovesti u igru.');
    if (f.center) r.push('Pešak zauzima centar i daje prostor tvojim figurama.');
    if (f.rookOpen) r.push('Top na otvorenoj liniji je mnogo aktivniji.');
    if (f.passedPush) r.push('Guraš slobodnog pešaka — njega niko od pešaka ne može da zaustavi.');
    return r;
  }

  /** Kratka fraza za "Bolje je bilo X — ...". */
  function shortReason(f) {
    if (f.mate) return 'to je mat';
    if (f.capture && f.captureFree) return 'uzima ' + adjA('nebranjen', f.capture) + ' ' + ACC[f.capture];
    if (f.fork) return 'viljuška na ' + listTargets(f.targets);
    if (f.capture && VAL[f.capture] >= VAL[f.type]) return 'uzima ' + ACC[f.capture];
    if (f.saved.length) return f.saved[0].sq === f.from ? 'sklanja ' + adjA('napadnut', f.saved[0].type) + ' ' + ACC[f.saved[0].type] : 'štiti ' + ACC[f.saved[0].type] + ' na ' + sq(f.saved[0].sq);
    if (f.check) return 'daje šah sa jakim napadom';
    if (f.castle) return 'sklanja kralja rokadom';
    if (f.develop) return 'razvija ' + ACC[f.type];
    if (f.center) return 'zauzima centar';
    if (f.targets.length) return 'napada ' + ACC[f.targets[0].type];
    return '';
  }

  /** " — razlog" za predloženi potez; preskače razlog koji reči poteza već kažu (uzimanje). */
  function why(f) {
    var sr = shortReason(f);
    return sr && sr.indexOf('uzima ') !== 0 && sr !== 'to je mat' ? ' — ' + sr : '';
  }

  /** Napomene o principima (blage, i za dobre poteze). */
  function principleNotes(f) {
    var r = [];
    if (f.earlyQueen) r.push('Savet: rano izvođenje dame je rizično — protivnik je napada i usput razvija svoje figure.');
    if (f.kingWalk) r.push('Savet: dok su dame na tabli, kralja ne šetaj — izgubio si pravo na rokadu i kralj je izložen.');
    if (f.rim) r.push('Savet: konj na ivici kontroliše samo pola polja koja bi kontrolisao iz centra.');
    if (f.fPawn) r.push('Savet: pomeranje f-pešaka rano slabi zaštitu tvog kralja.');
    if (f.repeat && !f.saved.length) r.push('Savet: u otvaranju ne pomeraj istu figuru dva puta — razvij ostale.');
    return r;
  }

  // --------------------------------------------------------------- ocena
  /**
   * Ocena igračevog poteza.
   * @param pos  pozicija PRE poteza (sa istorijom)
   * @param m    odigrani potez (int)
   * @param a    rezultat Engine.analyze
   * @param book {name} ako je potez iz teorije
   */
  function review(pos, m, a, book) {
    var bestM = pos.findUci(a.best) || m;
    var f = moveFeatures(pos, m);
    var bf = bestM !== m ? moveFeatures(pos, bestM) : f;
    var best = a.bestScore, played = Math.min(a.playedScore, best);
    var loss = winPct(best) - winPct(played), cpLoss = best - played;
    var cls;

    if (book) cls = 'book';
    else if (bestM === m || cpLoss <= 8) cls = isSacrifice(f) && (best < 500 || isMateScore(best)) && !f.mate ? 'brilliant' : 'best';
    else if (loss < 2) cls = 'excellent';
    else if (loss < 5) cls = 'good';
    else if (loss < 10) cls = 'inaccuracy';
    else if (loss < 20) cls = 'mistake';
    else cls = 'blunder';
    // propušten mat nije sitnica
    if (isMateScore(best) && best > 0 && !isMateScore(played) && (cls === 'excellent' || cls === 'good' || cls === 'inaccuracy')) cls = played > 300 ? 'inaccuracy' : 'mistake';

    var lines = [], threat = null;
    var C = CLASSES[cls];
    if (cls === 'book') {
      lines.push('Ovo je poznata teorija' + (book.name ? ': ' + book.name + '.' : '.'));
      var pr = positiveReasons(f); if (pr.length) lines.push(pr[0]);
    } else if (C.good) {
      var sx = f.selfHang ? sacrificeLine(pos, m, a, f) : null;
      if (sx) lines.push(sx);
      else if (cls === 'brilliant') lines.push('Žrtvuješ ' + ACC[f.type] + ', ali to je najjači potez u poziciji!');
      var reasons = positiveReasons(f);
      if (reasons.length) lines = lines.concat(reasons.slice(0, 2));
      else if (cls === 'best') lines.push('Upravo ovo bih i ja odigrao — najjači potez u poziciji.');
      else lines.push('Solidan potez koji čuva dobru poziciju.');
      if (cls !== 'best' && cls !== 'brilliant' && bestM !== m) {
        lines.push('Još preciznije je bilo: ' + bf.say + why(bf) + '.');
      }
      if (!f.mate && !sx) lines = lines.concat(principleNotes(f).slice(0, 1));
    } else {
      var bad = badReasons(pos, m, f, bf, a);
      lines = lines.concat(bad.lines);
      threat = bad.threat;
    }
    return {
      cls: cls, label: C.label, sym: C.sym, color: C.color, good: C.good,
      san: f.san, words: f.words, text: lines.join(' '),
      best: a.best, bestSan: bf.san, bestSay: bf.say, showBest: bestM !== m && cls !== 'book' && cls !== 'best' && cls !== 'brilliant',
      evalAfter: played, loss: Math.max(0, loss), threat: threat
    };
  }

  /**
   * Objašnjenje žrtve iz Stockfish varijante: šta protivnik radi i kako ti nastavljaš.
   */
  function sacrificeLine(pos, m, a, f) {
    var pv = a.pvPlayed || [];
    if (!pv.length) return null;
    pos.make(m);
    var rm = pos.findUci(pv[0]), out = null;
    if (rm) {
      var rf = moveFeatures(pos, rm);
      if (rf.to !== f.to) {
        out = '**Protivnik ne sme da uzme ' + tvojA(f.type) + '** — najbolje mu je: ' + rf.say + '.';
      } else {
        pos.make(rm);
        var cm = pv[1] ? pos.findUci(pv[1]) : 0;
        if (cm) {
          var cf = moveFeatures(pos, cm), played = a.playedScore;
          out = '**Zašto je žrtva dobra:** ako protivnik uzme (' + rf.words + '), igraš ' + cf.say +
            (cf.mate ? '!' : isMateScore(played) && played > 0 ? ' i to vodi do mata.' : (why(cf) || (cf.check ? ' — jak napad na kralja' : '')) + '.');
        }
        pos.undo();
      }
    }
    pos.undo();
    return out;
  }

  function isSacrifice(f) {
    if (!f.selfHang || f.type === P) return false;
    return VAL[f.type] - VAL[f.capture || 0] >= 2;
  }

  function badReasons(pos, m, f, bf, a) {
    var r = [], best = a.bestScore, played = a.playedScore;
    var reply = null, rf = null;
    pos.make(m);
    if (a.pvPlayed && a.pvPlayed.length) {
      reply = pos.findUci(a.pvPlayed[0]);
      if (reply) rf = moveFeatures(pos, reply);
    }
    pos.undo();

    // Posledica: šta protivnik sada može (prvi potez njegove najbolje varijante)
    var threat = null, us = pos.b[f.from] & 8;
    if (f.offer) {
      r.push('**Ovo nije gubitak ' + (fem(f.type) ? 'dame' : ACC[f.type].replace(/a$/, 'a')) + ':** ako protivnik uzme, vraćaš mu ' +
        INS[f.offer.byType] + ' sa ' + sq(f.offer.by) + '. Ipak, ova razmena ti ovde ne odgovara.');
    }
    if (isMateScore(played) && played < 0) {
      r.push('Ovaj potez dozvoljava mat' + (mateIn(played) > 1 ? ' u ' + mateIn(played) + ' poteza' : '') + (rf ? '. Posledica: ' + rf.say + '.' : '.'));
      if (rf) threat = makeThreat(rf, [pos.kings[us ? 1 : 0]]);
    } else if (rf && rf.capture && (rf.captureFree || VAL[rf.capture] > VAL[rf.type])) {
      r.push('Posledica: ' + rf.say + '.');
      var cause = causeOfLoss(pos, f, rf.to);
      if (cause) r.push(cause);
      threat = makeThreat(rf, [rf.to]);
    } else if (rf && rf.fork) {
      r.push('Posledica — viljuška: ' + rf.say + '. Napada ' + listTargets(rf.targets) + '.');
      threat = makeThreat(rf, rf.targets.map(function (x) { return x.sq; }));
    } else if (rf && rf.check && played < best - 150) {
      r.push('Posledica: ' + rf.say + ' i tvoj kralj dolazi pod jak napad.');
      threat = makeThreat(rf, [pos.kings[us ? 1 : 0] === f.from ? f.to : pos.kings[us ? 1 : 0]]);
    } else if (f.exposed.length || f.ignored.length) {
      var hs = f.exposed[0] || f.ignored[0];
      r.push('Posledica: ' + tvojN(hs.type) + ' na ' + sq(hs.sq) + ' je ' + (fem(hs.type) ? 'ugrožena' : 'ugrožen') + ' — protivnik ' + njega(hs.type) + ' može uzeti.');
      var c2 = causeOfLoss(pos, f, hs.sq);
      if (c2) r.push(c2);
      if (hs.att >= 0) threat = { from: hs.att, to: hs.sq, danger: [hs.sq] };
    }

    // propuštena prilika
    if (isMateScore(best) && best > 0) r.push('Propustio si mat! ' + (mateIn(best) > 1 ? 'Potez ' + bf.say + ' vodi do mata u ' + mateIn(best) + ' poteza.' : 'Mat je bio: ' + bf.say + '.'));
    else if (bf.capture && (bf.captureFree || VAL[bf.capture] > VAL[bf.type])) r.push('Propustio si da uzmeš ' + ACC[bf.capture] + ': ' + bf.say + '.');
    else if (bf.fork) r.push('Propustio si viljušku: ' + bf.say + '.');
    else r.push('Bolje je bilo: ' + bf.say + why(bf) + '.');
    if (!r.length) r.push('Ovim potezom pozicija ti postaje lošija.');
    return { lines: r.concat(principleNotes(f).slice(0, 1)), threat: threat };
  }

  /** Strelica i ugrožena polja za prikaz posledice na tabli. */
  function makeThreat(rf, danger) {
    return { from: rf.from, to: rf.to, say: rf.say, danger: danger };
  }

  /**
   * Zašto je figura na `lostSq` izgubljena (pos = pozicija PRE tvog poteza).
   */
  function causeOfLoss(pos, f, lostSq) {
    var us = pos.b[f.from] & 8, lost = pos.b[lostSq];
    if (lostSq === f.to) return 'Figura koju si pomerio ostala je nedovoljno branjena.';
    if (!lost) return '';
    var lt = lost & 7, mover = tvojN(f.type), moverF = fem(f.type);
    if (f.ignored.some(function (h) { return h.sq === lostSq; })) {
      return cap1(tvojN(lt)) + ' na ' + sq(lostSq) + ' je već ' + (fem(lt) ? 'bila napadnuta' : 'bio napadnut') + ', a ti ' + njega(lt) + ' nisi zaštitio.';
    }
    if (pos.attackers(lostSq, us).indexOf(f.from) >= 0) {
      return cap1(mover) + ' je ' + (moverF ? 'branila ' : 'branio ') + ACC[lt] + ' na ' + sq(lostSq) + ' — kad si ' + njega(f.type) + ' pomerio, ' +
        NOM[lt] + ' je ' + (fem(lt) ? 'ostala bez zaštite.' : 'ostao bez zaštite.');
    }
    return 'Ovim potezom si otvorio protivniku put do ' + (fem(lt) ? 'tvoje dame' : 'tvog ' + ACC[lt]) + ' na ' + sq(lostSq) + '.';
  }

  function cap1(x) { return x.charAt(0).toUpperCase() + x.slice(1); }

  // ----------------------------------------------------- potez protivnika
  /**
   * Komentar na potez računara.
   * @param pos  pozicija PRE poteza protivnika
   * @param info rezultat Engine.play
   */
  function opponentComment(pos, m, info, book) {
    var f = moveFeatures(pos, m), lines = [];
    var head = 'Protivnik: ' + f.say + '.';
    if (book && book.name) head += ' (' + book.name + ')';
    lines.push(head);
    if (f.mate) return { text: 'Protivnik: ' + f.say + '. Pogledaj u pregledu partije gde je nastao problem.', check: true };
    if (f.fork) lines.push('Pazi, viljuška: napada ' + listTargets(f.targets) + '!');
    pos.make(m);
    var inCheck = pos.inCheck();
    if (f.capture) {
      // može li igrač da uzme nazad figuru koja je upravo uzela?
      var rec = weakestLegalAttacker(pos, f.to);
      if (rec >= 0) {
        var capT = pos.b[f.to] & 7, rt = pos.b[rec] & 7, guarded = pos.attackers(f.to, pos.turn ^ 8).length > 0;
        if (!guarded || VAL[capT] >= VAL[rt]) lines.push('**Možeš da uzmeš nazad:** ' + INS[rt] + ' sa ' + sq(rec) + ' uzimaš ' + ACC[capT] + ' na ' + sq(f.to) + '.');
      }
    }
    var hang = hangingPieces(pos, pos.turn).filter(function (h) { return h.type !== P || !h.defended; });
    pos.undo();
    if (inCheck) lines.push('Šah! Brani kralja: pomeri ga, prepreči liniju ili uzmi figuru koja daje šah.');
    else if (hang.length && !f.fork) lines.push('Pazi: ' + tvojN(hang[0].type) + ' na ' + sq(hang[0].sq) + ' je ' + adjN('napadnut', hang[0].type) + (hang[0].defended ? ' slabijom figurom.' : ' i nije ' + adjN('branjen', hang[0].type) + '.'));
    if (info && !info.book && info.best - info.score > 120) lines.push('Protivnik je pogrešio! Potraži kako to da iskoristiš.');
    if (lines.length === 1) {
      var pr = positiveReasons(f).filter(function (x) { return x.indexOf('Razvijaš') === 0 || x.indexOf('Pešak zauzima') === 0 || x.indexOf('Rokada') === 0; });
      if (pr.length) lines.push(pr[0].replace('Razvijaš', 'Razvija').replace('tvojim', 'njegovim'));
      else lines.push('Razmisli šta ovim potezom preti.');
    }
    return { text: lines.join(' '), check: inCheck };
  }

  // ----------------------------------------------------------------- pomoć
  /** Prva, idejna pomoć (bez otkrivanja poteza). */
  function hintIdea(pos, bestUci) {
    var m = pos.findUci(bestUci);
    if (!m) return 'Razmisli koja tvoja figura može da bude aktivnija.';
    var f = moveFeatures(pos, m);
    var piece = 'Obrati pažnju na svog ' + ACC[f.type] + ' na ' + sq(f.from) + '. ';
    if (f.mate) return piece + 'Postoji mat! Traži šah posle kog kralj nema izlaz.';
    if (f.saved.length && f.saved[0].sq === f.from) return piece + 'U opasnosti je — nađi ' + (fem(f.type) ? 'joj' : 'mu') + ' sigurno polje.';
    if (f.saved.length) return 'Jedna tvoja figura je napadnuta. Kako da je zaštitiš?';
    if (f.capture && (f.captureFree || VAL[f.capture] > VAL[f.type])) return piece + 'Neka protivnička figura nije dobro zaštićena.';
    if (f.fork) return piece + 'Može jednim potezom da napadne dve figure.';
    if (f.check) return piece + 'Razmisli o šahu.';
    if (f.castle) return 'Vreme je da skloniš kralja na sigurno.';
    if (f.develop) return piece + 'Još nije u igri — razvij ' + njega(f.type) + '.';
    if (f.center) return 'Razmisli kako da ojačaš centar pešacima.';
    return piece + 'Gde bi bila aktivnija?';
  }

  /** Pomoć sa konkretnim potezom: šta odigrati i zašto. */
  function hintText(pos, bestUci) {
    var m = pos.findUci(bestUci);
    if (!m) return '';
    var f = moveFeatures(pos, m);
    return 'Odigraj: ' + f.say + why(f) + '.';
  }

  // ------------------------------------------------------------------- mat
  /**
   * Ko učestvuje u matu (pos = matirana pozicija, na potezu je matirana strana):
   * checkers — daju šah; guards — čuvaju polja za bekstvo; blockers — kraljeve figure koje mu zatvaraju put.
   */
  function mateParticipants(pos) {
    var c = pos.turn, a = c ^ 8, K = pos.kings[c ? 1 : 0];
    var checkers = pos.attackers(K, a), guards = {}, blockers = [], escapes = [];
    var kp = pos.b[K];
    pos.b[K] = 0;   // bez kralja, da se vide i polja "iza" njega na liniji šaha
    [-17, -16, -15, -1, 1, 15, 16, 17].forEach(function (d) {
      var s = K + d;
      if (s & 0x88) return;
      var q = pos.b[s];
      if (q && (q & 8) === c) { blockers.push(s); return; }
      if (!q) escapes.push(s);   // × samo na prazna polja
      pos.attackers(s, a).forEach(function (gq) { (guards[gq] = guards[gq] || []).push(s); });
    });
    pos.b[K] = kp;
    return { king: K, checkers: checkers, guards: guards, blockers: blockers, escapes: escapes };
  }

  function mateText(pos) {
    var p = mateParticipants(pos), b = pos.b;
    var name = function (s) { return NOM[b[s] & 7] + ' na ' + sq(s); };
    var out = ['**Kako je nastao mat:** ' + p.checkers.map(name).join(' i ') + ' daje šah kralju na ' + sq(p.king) + '.'];
    var gk = Object.keys(p.guards).map(Number), escape = [], protect = [];
    gk.forEach(function (s) {
      var free = p.guards[s].filter(function (t) { return p.checkers.indexOf(t) < 0; });
      var prot = p.guards[s].filter(function (t) { return p.checkers.indexOf(t) >= 0; });
      if (free.length) escape.push(name(s) + ' (' + free.map(sq).join(', ') + ')');
      prot.forEach(function (t) {
        protect.push('Kralj ne može da uzme ' + ACC[b[t] & 7] + ' na ' + sq(t) + ' jer ' + (fem(b[t] & 7) ? 'je' : 'ga') + ' štiti ' + name(s) + '.');
      });
    });
    if (escape.length) out.push('Polja za bekstvo čuvaju: ' + escape.join('; ') + '.');
    out = out.concat(protect);
    if (p.blockers.length) out.push('Kralju put zatvaraju i njegove sopstvene figure: ' + p.blockers.map(name).join(', ') + '.');
    out.push('Šah nije moglo da se blokira niti da se uzme figura koja ga daje.');
    return out.join(' ');
  }

  // ------------------------------------------------------------- statistika
  function accuracyOf(loss) { return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669)); }

  function summary(reviews) {
    var counts = {}, sum = 0, n = 0;
    Object.keys(CLASSES).forEach(function (k) { counts[k] = 0; });
    reviews.forEach(function (r) { if (!r) return; counts[r.cls]++; sum += r.cls === 'book' ? 100 : accuracyOf(r.loss); n++; });
    return { counts: counts, accuracy: n ? Math.round(sum / n) : 0 };
  }

  return {
    CLASSES: CLASSES, PIECE_TIPS: PIECE_TIPS, GREETING: GREETING, NOM: NOM,
    review: review, opponentComment: opponentComment, hintIdea: hintIdea, hintText: hintText, summary: summary,
    fmtScore: fmtScore, moveWords: moveWords, mateParticipants: mateParticipants, mateText: mateText, winPct: winPct, moveFeatures: moveFeatures, hangingPieces: hangingPieces
  };
})(typeof Core !== 'undefined' ? Core : require('./core.js'));
if (typeof module !== 'undefined') module.exports = Mentor;
