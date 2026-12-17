/*
 * app.js — tok partije (kontroler) i paneli interfejsa.
 * Zavisi od: Core (pravila/engine), Mentor (objašnjenja), Store/EngineClient (servisi), BoardView (tabla).
 */
(function () {
  'use strict';

  var HELP_LIMIT = 3;        // broj pomoći i vraćanja po partiji
  var ANALYSIS_MS = 700;     // koliko mentor analizira svaki tvoj potez
  var MIN_REPLY_MS = 450;    // da protivnik ne odgovara "nestvarno" brzo

  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // ================================================================ modal
  var Modal = {
    show: function (html, bind) {
      $('#sheet').innerHTML = html;
      $('#modal').classList.remove('hidden');
      if (bind) bind($('#sheet'));
    },
    hide: function () { $('#modal').classList.add('hidden'); },
    confirm: function (title, text, okLabel, cancelLabel) {
      return new Promise(function (resolve) {
        Modal.show('<h2>' + title + '</h2><p>' + text + '</p>' +
          '<button class="btn sec" data-a="no">' + cancelLabel + '</button>' +
          '<button class="btn warn" data-a="yes">' + okLabel + '</button>', function (el) {
          el.querySelectorAll('[data-a]').forEach(function (b) {
            b.onclick = function () { Modal.hide(); resolve(b.dataset.a === 'yes'); };
          });
        });
      });
    }
  };
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal' && !Modal.locked) Modal.hide(); });

  // ============================================================== stanje
  var settings = Store.get('settings', { showMoves: true, showEval: true, pieceTips: true, waitForMe: true });
  if (settings.waitForMe === undefined) settings.waitForMe = true;   // starija sačuvana podešavanja
  var tipsSeen = Store.get('tips', {});
  var stats = Store.get('stats', { games: 0, wins: 0, draws: 0, losses: 0, cleanWins: 0, accSum: 0, levels: [0, 0, 0, 0] });

  var engine = new EngineService(document.getElementById('core-src').textContent);
  var board = new BoardView($('#board'), onTap);

  var g = null;          // sačuvana partija (serijalizuje se)
  var pos = null;        // živa pozicija
  var busy = false, token = 0;
  var waiting = false;   // protivnik čeka da pritisneš "Nastavi"
  var sel = null;        // izabrano polje
  var oppSel = null;
  var listCls = null;    // kategorija poteza iz koje je otvoren pregled (dugme "Nazad na listu")     // izabrana protivnička figura (prikaz gde može da ide)
  var view = null;       // null = živa pozicija, inače broj odigranih poteza koji se prikazuje
  var bestAt = null;     // indeks poteza za koji se prikazuje bolji potez
  var previewStep = 0;   // 0 = pozicija pre poteza sa strelicom, 1 = bolji potez odigran
  var previewTimer = null;
  var hint = { ply: -1, stage: 0, best: null };
  var live = { review: null, text: Mentor.GREETING, opp: '', head: null, thinking: '' };

  function playerBit() { return g.color === 'w' ? Core.WHITE : Core.BLACK; }
  function isPlayerTurn() { return pos.turn === playerBit(); }
  function save() { Store.set('game', g); }

  function replay(n) {
    var p = new Core.Chess(g.startFen);
    for (var i = 0; i < n; i++) p.make(p.findUci(g.moves[i]));
    return p;
  }

  // ========================================================== nova partija
  function newGame(opts) {
    token++;
    var color = opts.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : opts.color;
    g = { startFen: Core.START_FEN, color: color, level: opts.level, strict: !!opts.strict,
          moves: [], sans: [], notes: [], evals: [], hints: 0, undos: 0, result: null };
    pos = new Core.Chess(g.startFen);
    busy = false; waiting = false; listCls = null; sel = null; view = null; stopPreview(); hint = { ply: -1, stage: 0, best: null };
    board.flipped = color === 'b';
    live = { review: null, head: null, text: Mentor.GREETING, opp: '', thinking: '' };
    Store.set('lastOpts', opts);
    save(); render();
    if (!isPlayerTurn()) engineTurn(token);
  }

  function resume(saved) {
    g = saved; pos = replay(g.moves.length);
    board.flipped = g.color === 'b';
    var last = g.notes.length - 1;
    while (last >= 0 && !(g.notes[last] && g.notes[last].review)) last--;
    live = { review: last >= 0 ? g.notes[last].review : null, text: '', opp: '', thinking: '' };
    if (last < 0) live.text = Mentor.GREETING;
    var lastNote = g.notes[g.notes.length - 1];
    if (lastNote && lastNote.opp) live.opp = lastNote.opp;
    render();
    if (!g.result && !isPlayerTurn()) opponentNext(token);
  }

  // ============================================================ tok igre
  function onTap(sq) {
    if (view !== null) { stopPreview(); view = null; render(); return; }
    var p = pos.b[sq], myTurn = !busy && !g.result && isPlayerTurn();
    if (myTurn && sel !== null) {
      var cands = pos.moves().filter(function (m) { return Core.mFrom(m) === sel && Core.mTo(m) === sq; });
      if (cands.length > 1) { choosePromotion(cands); return; }
      if (cands.length === 1) { playerMove(cands[0]); return; }
    }
    // protivnička figura: pokaži gde može da ide i šta napada (radi i dok protivnik čeka)
    if (p && (p & 8) !== playerBit()) { sel = null; oppSel = oppSel === sq ? null : sq; render(); return; }
    oppSel = null;
    if (!myTurn) { render(); return; }
    if (p && (p & 8) === playerBit() && sel !== sq) {
      sel = sq;
      var t = p & 7;
      if (settings.pieceTips && !tipsSeen[t]) {
        tipsSeen[t] = 1; Store.set('tips', tipsSeen);
        live.head = { label: 'Kako se kreće: ' + Mentor.NOM[t], sym: 'i', color: '#5c9ad6' };
        live.text = Mentor.PIECE_TIPS[t]; live.review = null; live.opp = '';
      }
    } else sel = null;
    render();
  }

  function choosePromotion(cands) {
    var c = g.color === 'w' ? 'w' : 'b';
    var html = '<h2>Pešak postaje…</h2><div class="promo">';
    [Core.QUEEN, Core.ROOK, Core.BISHOP, Core.KNIGHT].forEach(function (t) {
      html += '<button data-t="' + t + '">' + BoardView.piece(t, c) + '</button>';
    });
    Modal.show(html + '</div>', function (el) {
      el.querySelectorAll('[data-t]').forEach(function (b) {
        b.onclick = function () {
          Modal.hide();
          playerMove(cands.filter(function (m) { return Core.mPromo(m) === +b.dataset.t; })[0]);
        };
      });
    });
  }

  async function playerMove(m) {
    var tok = token, uci = pos.uci(m), san = pos.san(m), before = g.moves.slice();
    var book = Core.bookInfo(before.concat([uci]));
    pos.make(m);
    g.moves.push(uci); g.sans.push(san); g.notes.push(null); g.evals.push(g.evals.length ? g.evals[g.evals.length - 1] : 0);
    sel = null; oppSel = null; busy = true;
    live.thinking = 'Mentor analizira tvoj potez'; live.opp = '';
    render(); save();

    var a;
    try { a = await engine.request({ type: 'analyze', startFen: g.startFen, moves: before, played: uci, timeMs: ANALYSIS_MS }); }
    catch (e) { a = null; }
    if (tok !== token) return;
    var ply = g.moves.length - 1;
    if (a) {
      pos.undo();
      var review = Mentor.review(pos, m, a, book ? { name: book.name } : null);
      pos.make(m);
      g.notes[ply] = { review: review };
      g.evals[ply] = review.evalAfter;
      live.review = review; live.head = null; live.text = '';
      showToast(review);
    }
    live.thinking = '';
    var st = pos.status();
    if (st) { finish(st); return; }
    save(); render();
    await opponentNext(tok);
  }

  /**
   * Prelaz na potez protivnika. Podrazumevano čeka da pročitaš mentora i pritisneš
   * "Nastavi"; bez toga (podešavanje) daje bar nekoliko sekundi za čitanje.
   */
  async function opponentNext(tok) {
    if (settings.waitForMe) { busy = false; waiting = true; render(); return; }
    var n = g.notes[g.moves.length - 1], bad = n && n.review && !n.review.good;
    await sleep(bad ? 3500 : 1800);
    if (tok !== token) return;
    await engineTurn(tok);
  }

  function onContinue() {
    if (!waiting || busy) return;
    waiting = false;
    if (view !== null) { stopPreview(); view = null; }
    engineTurn(token);
  }

  async function engineTurn(tok) {
    busy = true; live.thinking = 'Protivnik razmišlja'; render();
    var t0 = Date.now(), r;
    try { r = await engine.request({ type: 'play', startFen: g.startFen, moves: g.moves.slice(), level: g.level }); }
    catch (e) { r = { move: pos.uci(pos.moves()[0]), score: 0, best: 0 }; }
    if (Date.now() - t0 < MIN_REPLY_MS) await sleep(MIN_REPLY_MS - (Date.now() - t0));
    if (tok !== token) return;
    var m = pos.findUci(r.move);
    var book = Core.bookInfo(g.moves.concat([r.move]));
    var c = Mentor.opponentComment(pos, m, r, book);
    var san = pos.san(m);
    pos.make(m);
    var prevEval = g.evals.length ? g.evals[g.evals.length - 1] : 0;
    g.moves.push(r.move); g.sans.push(san); g.notes.push({ opp: c.text });
    g.evals.push(r.book ? prevEval : -r.score);
    live.opp = c.text; live.thinking = '';
    busy = false;
    var st = pos.status();
    if (st) { finish(st); render(); board.slide(Core.mFrom(m), Core.mTo(m)); return; }
    save(); render();
    if (view === null) board.slide(Core.mFrom(m), Core.mTo(m));
  }

  function outcome(result) {
    if (result === '1/2') return 'draw';
    return (result === '1-0') === (g.color === 'w') ? 'win' : 'loss';
  }

  function finish(st) {
    g.result = st; busy = false; sel = null;
    if (st.reason === 'mat') live.opp = ((live.opp || '') + ' ' + Mentor.mateText(pos)).trim();
    var o = outcome(st.result), sum = Mentor.summary(g.notes.map(function (n) { return n && n.review; }));
    stats.games++;
    if (o === 'win') { stats.wins++; stats.levels[g.level]++; if (!g.hints && !g.undos) stats.cleanWins++; }
    else if (o === 'draw') stats.draws++; else stats.losses++;
    stats.accSum += sum.accuracy;
    Store.set('stats', stats);
    save(); render();
    setTimeout(showGameOver, 900);
  }

  // =============================================== pomoć i vraćanje poteza
  function helpBlocked() {
    if (g.strict) { say('Igraš u strogom režimu — bez pomoći. Veruj sebi!'); return true; }
    return busy || view !== null || !!g.result;
  }

  /** Pomoć: odmah pokazuje koju figuru i gde da odigraš (strelica), uz objašnjenje. */
  async function onHint() {
    if (helpBlocked() || !isPlayerTurn()) return;
    var ply = g.moves.length;
    if (hint.ply === ply) { showHint(); return; }   // već prikazano za ovu poziciju, ne naplaćuje se ponovo
    if (g.hints >= HELP_LIMIT) { say('Iskoristio si sve pomoći u ovoj partiji. Sada je na tebi — razmisli mirno, imaš vremena.'); return; }
    var tok = token; busy = true; live.thinking = 'Mentor traži najbolji potez'; render();
    var a = await engine.request({ type: 'analyze', startFen: g.startFen, moves: g.moves.slice(), timeMs: ANALYSIS_MS * 1.5 });
    busy = false; live.thinking = '';
    if (tok !== token) return;
    g.hints++;
    hint = { ply: ply, stage: 2, best: a.best };
    save(); showHint();
  }

  function showHint() {
    var left = HELP_LIMIT - g.hints;
    sel = Core.sqFromName(hint.best.slice(0, 2));   // figura je već izabrana — samo dodirni polje na koje pokazuje strelica
    say(Mentor.hintText(pos, hint.best) + ' Dodirni polje na koje pokazuje strelica. ' +
      (left ? 'Preostalo pomoći: ' + left + '.' : 'Ovo je bila poslednja pomoć u ovoj partiji.'),
      { label: 'Pomoć', sym: '💡', color: '#c79a2b' });
  }

  async function onUndo() {
    if (helpBlocked()) return;
    var mine = g.moves.length - (g.color === 'b' ? 1 : 0);
    if (mine <= 0) return;
    if (g.undos >= HELP_LIMIT) { say('Iskoristio si sva vraćanja poteza. Greške su deo učenja — nastavi i probaj da se izvučeš!'); return; }
    g.undos++;
    if (isPlayerTurn() && g.moves.length) popMove();     // potez protivnika
    popMove();                                            // tvoj potez
    waiting = false;
    hint = { ply: -1, stage: 0, best: null };
    var left = HELP_LIMIT - g.undos;
    live = { review: null, head: { label: 'Potez vraćen', sym: '↶', color: '#777' },
      text: 'Razmisli ponovo — šta protivnik preti i koje su ti figure nebranjene? ' +
        (left ? 'Preostalo vraćanja u ovoj partiji: ' + left + '.' : 'Ovo je bilo poslednje vraćanje u ovoj partiji.'), opp: '', thinking: '' };
    save(); render();
  }

  function popMove() { pos.undo(); g.moves.pop(); g.sans.pop(); g.notes.pop(); g.evals.pop(); }

  async function onResign() {
    if (g.result || busy) return;
    var ok = await Modal.confirm('Predaješ partiju?', 'Ponekad je bolje boriti se do kraja — i jači igrači greše.', 'Predajem', 'Igram dalje');
    if (ok) finish({ result: g.color === 'w' ? '0-1' : '1-0', reason: 'predaja' });
  }

  function say(text, head) {
    live.review = null; live.opp = ''; live.text = text;
    live.head = head || { label: 'Mentor', sym: '🎓', color: '#555' };
    render();
  }

  // ============================================================ pregled
  function setView(v) {
    stopPreview();
    if (v !== null && (v >= g.moves.length)) v = null;
    if (v !== null && v < 0) v = 0;
    view = v; sel = null; render();
  }

  /**
   * Pregled boljeg poteza kao animacija koja se ponavlja:
   * pozicija pre tvog poteza sa zelenom strelicom, pa figura klizi na bolje polje.
   */
  function showBest(idx) {
    stopPreview();
    view = idx; bestAt = idx; sel = null; previewStep = 0; render();
    var br = g.notes[idx].review.best;
    var step = function () {
      previewStep = 1 - previewStep;
      render();
      if (previewStep === 1) board.slide(Core.sqFromName(br.slice(0, 2)), Core.sqFromName(br.slice(2, 4)));
      previewTimer = setTimeout(step, previewStep === 1 ? 2200 : 1200);
    };
    previewTimer = setTimeout(step, 1200);
  }

  function stopPreview() {
    clearTimeout(previewTimer); previewTimer = null; bestAt = null; previewStep = 0;
  }

  // ============================================================ prikaz
  function render() {
    var shown = view === null ? pos : replay(view);
    var bestMove = null;
    if (bestAt !== null && previewStep === 1) {
      var bu = g.notes[bestAt].review.best;
      shown.make(shown.findUci(bu));
      bestMove = { from: Core.sqFromName(bu.slice(0, 2)), to: Core.sqFromName(bu.slice(2, 4)) };
    }
    var nShown = view === null ? g.moves.length : view;
    var lastIdx = nShown - 1;
    var state = { board: shown.b, selected: sel, targets: [], last: bestMove, lastClass: bestMove ? 'better' : '', check: null, focus: null };
    if (lastIdx >= 0 && bestAt === null) {
      var lu = g.moves[lastIdx];
      state.last = { from: Core.sqFromName(lu.slice(0, 2)), to: Core.sqFromName(lu.slice(2, 4)) };
    }
    if (shown.inCheck()) state.check = shown.kings[shown.turn ? 1 : 0];
    if (view === null && sel !== null && settings.showMoves) {
      var mine = pos.moves().filter(function (m) { return Core.mFrom(m) === sel; });
      state.targets = mine.map(Core.mTo);
      state.risky = riskySquares(mine);
    }
    if (view === null && hint.ply === g.moves.length && hint.stage >= 1 && hint.best) state.focus = Core.sqFromName(hint.best.slice(0, 2));
    if (oppSel !== null && (view !== null || !pos.b[oppSel] || (pos.b[oppSel] & 8) === playerBit())) oppSel = null;
    var reach = oppSel !== null ? opponentReach(oppSel) : null;
    if (reach) { state.oppDots = reach.dots; state.oppHits = reach.hits; state.oppSel = oppSel; }
    var cons = bestAt === null && !reach ? consequenceAt(lastIdx, state.last) : null;
    // mat: označi sve figure koje u njemu učestvuju
    var mated = bestAt === null && state.check !== null && shown.moves().length === 0;
    if (mated) state.mate = Mentor.mateParticipants(shown);
    if (cons) state.danger = cons.threat.danger;
    board.render(state);

    // strelice i oznake
    var note = null;
    if (bestAt !== null && g.notes[bestAt] && g.notes[bestAt].review) {
      var br = g.notes[bestAt].review.best;
      if (previewStep === 0) board.arrow(Core.sqFromName(br.slice(0, 2)), Core.sqFromName(br.slice(2, 4)), '#3d9a3d');
      else board.arrow(null);
      board.mark(null);
      note = g.notes[bestAt];
    } else {
      if (view === null && hint.ply === g.moves.length && hint.stage === 2) board.arrow(Core.sqFromName(hint.best.slice(0, 2)), Core.sqFromName(hint.best.slice(2, 4)), '#e0a526');
      else if (cons && cons.arrow) board.arrow(cons.threat.from, cons.threat.to, '#e03b3b');
      else board.arrow(null);
      var ln = lastIdx >= 0 ? g.notes[lastIdx] : null;
      if (ln && ln.review) board.mark(state.last.to, ln.review.sym, ln.review.color); else board.mark(null);
      note = view !== null ? ln : null;
    }

    renderMentor(note, view !== null);
    renderMoves(lastIdx);
    renderEval(lastIdx);

    var banner = $('#reviewBanner');
    if (bestAt !== null) {
      var rv = g.notes[bestAt].review;
      banner.textContent = (previewStep === 0 ? 'Ovde si mogao da igraš bolje… ' : 'Bolje: ' + (rv.bestSay || rv.bestSan)) + ' — dodirni tablu za povratak';
      banner.classList.remove('hidden');
    }
    else if (mated && !reach) {
      banner.textContent = 'Mat! Crveno: daje šah · narandžasto: čuva polja za bekstvo · plavo: zatvara kralja · ×: kralj ne može tu';
      banner.classList.remove('hidden');
    }
    else if (reach) {
      var ot = pos.b[oppSel] & 7;
      banner.textContent = 'Protivnički ' + Mentor.NOM[ot] + ' (' + Core.sqName(oppSel) + '): crvene tačke — gde može da ide' +
        (ot === Core.PAWN ? ' (pravo ide, koso uzima)' : '') +
        (reach.hits.length ? ' · napada: ' + reach.hits.map(function (s) { return Mentor.NOM[pos.b[s] & 7] + ' ' + Core.sqName(s); }).join(', ') : '');
      banner.classList.remove('hidden');
    }
    else if (state.risky && state.risky.length) {
      banner.textContent = 'Narandžasti krug: na tom polju protivnik može da ti pojede figuru';
      banner.classList.remove('hidden');
    }
    else if (cons && cons.arrow) { banner.textContent = 'Crveno: posledica tvog poteza' + (view !== null ? ' — dodirni tablu za povratak' : ''); banner.classList.remove('hidden'); }
    else if (view !== null) { banner.textContent = 'Pregled: potez ' + view + ' od ' + g.moves.length + ' — dodirni tablu za povratak'; banner.classList.remove('hidden'); }
    else banner.classList.add('hidden');

    var cont = $('#btnContinue');
    cont.classList.toggle('hidden', !(waiting && !busy && !g.result));
    cont.textContent = view === null ? 'Nastavi ▶  protivnik je na potezu' : 'Nastavi ▶  nazad u igru';
    $('#btnLevel').textContent = Core.LEVELS[g.level].name + (g.strict ? ' · strogo' : '');
    $('#hintLeft').textContent = g.strict ? '' : HELP_LIMIT - g.hints;
    $('#undoLeft').textContent = g.strict ? '' : HELP_LIMIT - g.undos;
    $('#btnHint').disabled = g.strict || !!g.result;
    $('#btnUndo').disabled = g.strict || !!g.result;
    $('#btnResign').disabled = !!g.result;
  }

  /** Tekst mentora: escape, pa **ovako** postaje podebljano. */
  function rich(t) {
    return esc(t || '').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  }

  function headHtml(h) {
    return '<span class="sym" style="background:' + h.color + '">' + esc(h.sym) + '</span>' + esc(h.label);
  }

  /**
   * Polja na koja izabrana figura može da ode, a gde bi je protivnik mogao uzeti sledećim potezom.
   * Proverava se posle samog poteza, jer pomeranje figure može da otvori liniju.
   */
  function riskySquares(moves) {
    var out = [];
    moves.forEach(function (m) {
      pos.make(m);
      if (pos.attacked(Core.mTo(m), pos.turn)) out.push(Core.mTo(m));
      pos.undo();
    });
    return out;
  }

  /**
   * Gde protivnička figura može da ide (kao da je on na potezu) i koje tvoje figure napada.
   */
  function opponentReach(sq) {
    var f = pos.fen().split(' '), p = pos.b[sq];
    f[1] = (p & 8) ? 'b' : 'w'; f[3] = '-';
    var p2 = new Core.Chess(f.join(' '));
    var moves = p2.pseudo(false).filter(function (m) { return Core.mFrom(m) === sq && p2.isLegal(m); }).map(Core.mTo);
    var attacks = pos.attacksFrom(sq);
    var hits = attacks.filter(function (s) { return pos.b[s] && (pos.b[s] & 8) === playerBit(); });
    var dots = moves.filter(function (s) { return hits.indexOf(s) < 0; });
    if ((p & 7) === Core.PAWN) attacks.forEach(function (s) { if (!pos.b[s] && dots.indexOf(s) < 0) dots.push(s); });
    return { dots: dots, hits: hits };
  }

  /**
   * Posledica lošeg poteza za prikaz na tabli:
   * - odmah posle tvog poteza: crvena strelica (šta protivnik može) i ugrožena polja;
   * - ako je protivnik baš to odigrao: crveno polje gde je uzeo.
   */
  function consequenceAt(idx, last) {
    var n = idx >= 0 ? g.notes[idx] : null;
    if (n && n.review && n.review.threat) return { threat: n.review.threat, arrow: true };
    var p = idx >= 1 ? g.notes[idx - 1] : null;
    if (p && p.review && p.review.threat && last && last.from === p.review.threat.from && last.to === p.review.threat.to) {
      return { threat: p.review.threat, arrow: false };
    }
    return null;
  }

  /** Koji potez se ocenjuje, prostim rečima (stare sačuvane partije imaju samo zapis). */
  function moveTag(r) {
    return '<span class="mword">' + esc(r.words || r.san) + '</span>';
  }

  function renderMentor(note, reviewing) {
    var head = $('#mentorHead'), text = $('#mentorText'), opp = $('#mentorOpp'), btn = $('#btnShowBest'), cbtn = $('#btnShowCons'), lbtn = $('#btnBackList');
    btn.classList.add('hidden'); cbtn.classList.add('hidden');
    lbtn.classList.toggle('hidden', !(reviewing && listCls));
    lbtn.onclick = function () { showMoveList(listCls); };
    var r = null;
    if (reviewing) {
      if (note && note.review) { r = note.review; head.innerHTML = headHtml(r) + moveTag(r); text.innerHTML = rich(r.text); opp.textContent = ''; }
      else if (note && note.opp) { head.innerHTML = ''; text.innerHTML = rich(note.opp); opp.textContent = ''; }
      else { head.innerHTML = ''; text.textContent = view === 0 ? 'Početna pozicija.' : ''; opp.textContent = ''; }
      if (r && r.showBest && bestAt === null) { btn.classList.remove('hidden'); btn.onclick = function () { showBest(g.notes.indexOf(note)); }; }
      if (r && r.threat && bestAt !== null) { cbtn.classList.remove('hidden'); cbtn.onclick = function () { setView(g.notes.indexOf(note) + 1); }; }
      return;
    }
    r = live.review;
    if (r) { head.innerHTML = headHtml(r) + moveTag(r); text.innerHTML = rich(r.text); }
    else { head.innerHTML = live.head ? headHtml(live.head) : ''; text.innerHTML = rich(live.text); }
    if (live.thinking) opp.innerHTML = '<span class="thinking">' + esc(live.thinking) + '</span>';
    else opp.innerHTML = rich(live.opp);
    if (r && r.threat) {
      cbtn.classList.remove('hidden');
      cbtn.onclick = function () { for (var i = g.notes.length - 1; i >= 0; i--) if (g.notes[i] && g.notes[i].review === r) return setView(i + 1); };
    }
    if (r && r.showBest) {
      btn.classList.remove('hidden');
      btn.onclick = function () { for (var i = g.notes.length - 1; i >= 0; i--) if (g.notes[i] && g.notes[i].review === r) return showBest(i); };
    }
  }

  function renderMoves(cur) {
    var el = $('#moves'), html = '';
    for (var i = 0; i < g.sans.length; i++) {
      var n = g.notes[i], s = n && n.review ? '<span class="s" style="color:' + n.review.color + '">' + esc(n.review.sym) + '</span>' : '';
      html += '<button class="mv' + (i === cur ? ' cur' : '') + '" data-i="' + i + '">' + (i % 2 === 0 ? '<span class="n">' + (i / 2 + 1) + '.</span>' : '') + esc(g.sans[i]) + s + '</button>';
    }
    if (g.result) html += '<span class="mv"><b>' + g.result.result.replace('1/2', '½-½') + '</b></span>';
    el.innerHTML = html;
    var c = el.querySelector('.cur');
    if (c) el.scrollLeft = c.offsetLeft - el.clientWidth / 2;
  }

  function renderEval(idx) {
    var bar = $('#evalbar');
    bar.classList.toggle('off', !settings.showEval);
    var s = idx >= 0 ? g.evals[idx] || 0 : 0;
    var pct = Mentor.winPct(s);
    // traka je iz ugla igrača: svetli deo = tvoja prednost
    bar.querySelector('.fill').style.width = pct + '%';
    bar.querySelector('.lbl').textContent = Mentor.fmtScore(s);
  }

  var toastTimer = null;
  function showToast(r) {
    var t = $('#toast');
    t.className = 'toast hidden';
    void t.offsetWidth;
    t.textContent = r.label + (r.sym.length <= 2 && r.sym !== '✓' && r.sym !== '★' ? ' ' + r.sym : '');
    t.style.background = r.color;
    t.className = 'toast';
    if (r.cls === 'blunder' && navigator.vibrate) navigator.vibrate(120);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast hidden'; }, 1700);
  }

  // ============================================================== ekrani
  function showNewGame() {
    var o = Store.get('lastOpts', { level: 0, color: 'w', strict: false });
    var levels = [['Amater', 'pravi greške, za početak'], ['Rekreativac', 'igra solidno'], ['Ekspert', 'jak klupski igrač'], ['Velemajstor', 'najjači nivo']];
    function draw() {
      var h = '<h2>Nova partija</h2><div class="lbl2">Protivnik</div><div class="opts">';
      levels.forEach(function (l, i) { h += '<button class="opt' + (o.level === i ? ' on' : '') + '" data-l="' + i + '"><b>' + l[0] + '</b><span>' + l[1] + '</span></button>'; });
      h += '</div><div class="lbl2">Igraš sa</div><div class="opts three">';
      [['w', 'Belim', BoardView.piece(Core.KING, 'w', 'ico')], ['b', 'Crnim', BoardView.piece(Core.KING, 'b', 'ico')], ['r', 'Nasumično', '🎲']].forEach(function (c) {
        h += '<button class="opt' + (o.color === c[0] ? ' on' : '') + '" data-c="' + c[0] + '"><b>' + c[2] + '︎</b><span>' + c[1] + '</span></button>';
      });
      h += '</div><label class="toggle"><span>Strogi režim<small>Bez pomoći i vraćanja poteza — pravi test znanja</small></span><input type="checkbox" id="optStrict"' + (o.strict ? ' checked' : '') + '></label>' +
        '<button class="btn" id="go">Počni partiju</button>';
      if (g && !g.result && g.moves.length) h += '<button class="btn sec" id="cancel">Nastavi trenutnu partiju</button>';
      Modal.show(h, function (el) {
        el.querySelectorAll('[data-l]').forEach(function (b) { b.onclick = function () { o.level = +b.dataset.l; draw(); }; });
        el.querySelectorAll('[data-c]').forEach(function (b) { b.onclick = function () { o.color = b.dataset.c; draw(); }; });
        el.querySelector('#optStrict').onchange = function (e) { o.strict = e.target.checked; };
        el.querySelector('#go').onclick = function () { Modal.hide(); newGame(o); };
        var c = el.querySelector('#cancel'); if (c) c.onclick = Modal.hide;
      });
    }
    draw();
  }

  /** Ekran kraja partije; kategorije ocena su dugmad koja vode na listu tih poteza. */
  function showGameOver() {
    var st = g.result, o = outcome(st.result), sum = Mentor.summary(g.notes.map(function (n) { return n && n.review; }));
    var title = o === 'win' ? 'Pobeda! 🎉' : o === 'draw' ? 'Remi' : 'Poraz';
    var reason = { 'mat': 'šah-matom', 'pat': '— pat', 'predaja': 'predajom', 'pravilo 50 poteza': '— pravilo 50 poteza', 'trostruko ponavljanje': '— trostruko ponavljanje', 'nedovoljno materijala': '— nedovoljno materijala' }[st.reason] || st.reason;
    var h = '<h2>' + title + ' <span style="font-size:14px;color:#aaa">' + reason + '</span></h2>' +
      '<div class="lbl2">Tvoja tačnost</div><div class="big">' + sum.accuracy + '%</div>' +
      '<p style="font-size:13px;color:#9a9692">Dodirni kategoriju da vidiš te poteze.</p><div class="counts">';
    Object.keys(Mentor.CLASSES).forEach(function (k) {
      var C = Mentor.CLASSES[k], n = sum.counts[k];
      h += '<button class="cnt" data-k="' + k + '"' + (n ? '' : ' disabled') + '><span class="sym" style="background:' + C.color + '">' + C.sym + '</span>' + C.label + '<b>' + n + (n ? ' ›' : '') + '</b></button>';
    });
    h += '</div>';
    if (st.reason === 'mat') h += '<p style="font-size:13px">Na tabli su označene figure koje su učestvovale u matu, a mentor je opisao kako je nastao.</p>';
    var helped = g.hints + g.undos;
    if (o === 'win' && !helped) h += '<div class="medal">🏅 Pobeda bez ikakve pomoći!</div>';
    else if (helped) h += '<p>Koristio si pomoć ' + g.hints + '× i vraćanje ' + g.undos + '×. Sledeći put probaj potpuno sam — tako najbrže napreduješ. 💪</p>';
    else h += '<p>Odigrao si bez pomoći — svaka čast. Pregledaj partiju i pogledaj gde si pogrešio.</p>';
    h += '<button class="btn sec" id="rev">Pregledaj partiju</button><button class="btn" id="again">Nova partija</button>';
    Modal.show(h, function (el) {
      el.querySelectorAll('[data-k]').forEach(function (b) { b.onclick = function () { showMoveList(b.dataset.k); }; });
      el.querySelector('#rev').onclick = function () { Modal.hide(); listCls = null; setView(0); };
      el.querySelector('#again').onclick = showNewGame;
    });
  }

  /** Lista tvojih poteza jedne kategorije; dodir na potez vodi na tu poziciju na tabli. */
  function showMoveList(k) {
    var C = Mentor.CLASSES[k], items = [];
    g.notes.forEach(function (n, i) { if (n && n.review && n.review.cls === k) items.push(i); });
    var h = '<h2><span class="sym big-sym" style="background:' + C.color + '">' + esc(C.sym) + '</span> ' + C.label + ' (' + items.length + ')</h2><div class="mlist">';
    items.forEach(function (i) {
      var r = g.notes[i].review, first = (r.text || '').replace(/\*\*/g, '').split(/(?<=[.!])\s/)[0];
      h += '<button class="mitem" data-i="' + i + '"><span class="mnum">Potez ' + (Math.floor(i / 2) + 1) + '</span>' +
        '<b>' + esc(r.words || r.san) + '</b> <span class="msan">(' + esc(r.san) + ')</span><small>' + esc(first) + '</small></button>';
    });
    h += '</div>' + (g.result ? '<button class="btn sec" id="back">← Nazad na rezultat</button>' : '<button class="btn sec" id="back">Zatvori</button>');
    Modal.show(h, function (el) {
      el.querySelectorAll('[data-i]').forEach(function (b) {
        b.onclick = function () { listCls = k; Modal.hide(); setView(+b.dataset.i + 1); };
      });
      el.querySelector('#back').onclick = function () { if (g.result) showGameOver(); else Modal.hide(); };
    });
  }


  function showMenu() {
    Modal.show('<h2>Meni</h2><div class="menu">' +
      '<button data-a="new">' + BoardView.piece(Core.PAWN, 'w', 'ico') + ' Nova partija</button>' +
      '<button data-a="learn">📘 Kako se kreću figure</button>' +
      '<button data-a="stats">📊 Statistika</button>' +
      '<button data-a="set">⚙️ Podešavanja</button>' +
      '<button data-a="about">ℹ️ O aplikaciji</button>' +
      (g.result ? '<button data-a="result">🏁 Rezultat partije</button>' : '') + '</div>', function (el) {
      el.querySelectorAll('[data-a]').forEach(function (b) {
        b.onclick = function () { ({ new: showNewGame, learn: showLearn, stats: showStats, set: showSettings, about: showAbout, result: showGameOver })[b.dataset.a](); };
      });
    });
  }

  function showLearn() {
    var h = '<h2>Kako se kreću figure</h2>';
    [Core.KING, Core.QUEEN, Core.ROOK, Core.BISHOP, Core.KNIGHT, Core.PAWN].forEach(function (t) {
      h += '<p>' + BoardView.piece(t, 'w', 'ico big') + ' <b>' + Mentor.NOM[t][0].toUpperCase() + Mentor.NOM[t].slice(1) + '</b> — ' + Mentor.PIECE_TIPS[t] + '</p>';
    });
    h += '<h2 style="margin-top:18px">Kako se čita zapis poteza</h2>' +
      '<p>U listi poteza ispod table potezi su zapisani kratko, kao u šahovskim knjigama. Mentor uvek piše i rečima, a zapis stavlja u zagradu.</p>' +
      '<p><b>Polja:</b> kolone su slova a–h (s leva na desno), redovi brojevi 1–8. Polje <b>g4</b> je kolona g, red 4.</p>' +
      '<p><b>Figure:</b> K = kralj, D = dama, T = top, L = lovac, S = konj (zvanično „skakač”, otuda slovo S). Pešak nema slovo — piše se samo polje (npr. <b>e4</b>).</p>' +
      '<p><b>x</b> = uzima. <b>Lxg4</b> znači: lovac uzima figuru na g4. <b>exd5</b>: pešak sa kolone e uzima na d5.</p>' +
      '<p><b>+</b> = šah, <b>#</b> = šah-mat, <b>O-O</b> = mala rokada, <b>O-O-O</b> = velika rokada, <b>=D</b> = pešak postaje dama.</p>' +
      '<p>Ako dve iste figure mogu na isto polje, dodaje se odakle kreće: <b>Sbd2</b> = konj sa kolone b ide na d2.</p>';
    h += '<p><b>Cilj igre:</b> matirati protivničkog kralja — napasti ga tako da nema odbranu.</p>' +
      '<p><b>Vrednost figura:</b> pešak 1, konj 3, lovac 3, top 5, dama 9. Ne menjaj jaču figuru za slabiju bez razloga.</p>' +
      '<button class="btn" id="ok">Razumem</button>';
    Modal.show(h, function (el) { el.querySelector('#ok').onclick = Modal.hide; });
  }

  function showStats() {
    var avg = stats.games ? Math.round(stats.accSum / stats.games) : 0;
    var rows = [['Odigrano partija', stats.games], ['Pobede', stats.wins], ['Remiji', stats.draws], ['Porazi', stats.losses],
      ['Pobede bez pomoći 🏅', stats.cleanWins], ['Prosečna tačnost', avg + '%']];
    Core.LEVELS.forEach(function (L, i) { rows.push(['Pobede — ' + L.name, stats.levels[i]]); });
    Modal.show('<h2>Statistika</h2>' + rows.map(function (r) { return '<div class="stat"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') +
      '<button class="btn" id="ok">Zatvori</button>', function (el) { el.querySelector('#ok').onclick = Modal.hide; });
  }

  function showAbout() {
    Modal.show('<h2>O aplikaciji</h2>' +
      '<p>Šah sa mentorom je besplatna aplikacija za učenje šaha. Radi bez interneta i bez reklama.</p>' +
      '<p>Šahovski engine: <b>' + esc(engine.name) + '</b>. Igra protiv tebe i analizira tvoje poteze za mentora.</p>' +
      '<p>Stockfish je slobodan softver pod licencom GNU GPL v3 (stockfishchess.org, github.com/nmrugg/stockfish.js). ' +
      'I ova aplikacija se zato deli pod GPL v3, sa izvornim kodom.</p>' +
      '<button class="btn" id="ok">Zatvori</button>', function (el) { el.querySelector('#ok').onclick = Modal.hide; });
  }

  function showSettings() {
    var items = [['waitForMe', 'Protivnik čeka na „Nastavi”', 'Posle tvog poteza imaš vremena da pročitaš mentora; protivnik igra tek kad pritisneš Nastavi'],
      ['showMoves', 'Prikaži moguće poteze', 'Sive tačke: gde izabrana figura može da ode. Narandžasti krug: tu bi ti je protivnik mogao pojesti'],
      ['showEval', 'Traka ocene pozicije', 'Koliko stojiš bolje ili lošije, po mentoru'],
      ['pieceTips', 'Saveti o kretanju figura', 'Mentor objasni figuru kad je prvi put dodirneš']];
    var h = '<h2>Podešavanja</h2>';
    items.forEach(function (it) {
      h += '<label class="toggle"><span>' + it[1] + '<small>' + it[2] + '</small></span><input type="checkbox" data-k="' + it[0] + '"' + (settings[it[0]] ? ' checked' : '') + '></label>';
    });
    h += '<button class="btn sec" id="resetTips">Ponovo prikaži savete o figurama</button><button class="btn" id="ok">Gotovo</button>';
    Modal.show(h, function (el) {
      el.querySelectorAll('[data-k]').forEach(function (c) { c.onchange = function () {
        settings[c.dataset.k] = c.checked; Store.set('settings', settings);
        if (c.dataset.k === 'waitForMe' && !c.checked && waiting) { Modal.hide(); onContinue(); }
        render();
      }; });
      el.querySelector('#resetTips').onclick = function () { tipsSeen = {}; Store.set('tips', tipsSeen); this.textContent = 'Saveti će se ponovo prikazati ✓'; };
      el.querySelector('#ok').onclick = Modal.hide;
    });
  }

  // ============================================================ povezivanje
  $('#btnMenu').onclick = showMenu;
  $('#btnLevel').onclick = showNewGame;
  $('#btnHint').onclick = onHint;
  $('#btnUndo').onclick = onUndo;
  $('#btnResign').onclick = onResign;
  $('#btnContinue').onclick = onContinue;
  $('#btnFirst').onclick = function () { setView(0); };
  $('#btnPrev').onclick = function () { setView((view === null ? g.moves.length : view) - 1); };
  $('#btnNext').onclick = function () { if (view !== null) setView(view + 1); };
  $('#btnLast').onclick = function () { setView(null); };
  $('#moves').addEventListener('click', function (e) {
    var b = e.target.closest('[data-i]');
    if (b) setView(+b.dataset.i + 1);
  });

  var saved = Store.get('game', null);
  if (saved && !saved.result && saved.moves) resume(saved);
  else { newGame(Store.get('lastOpts', { level: 0, color: 'w', strict: false })); showNewGame(); }
})();
