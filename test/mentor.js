const Core=require('../web/src/core.js'); const Mentor=require('../web/src/mentor.js');
const E=new Core.Engine();
function rv(fen,u,hist){const p=new Core.Chess(fen); const a=E.analyze(p,u,700); const m=p.findUci(u); const r=Mentor.review(p,m,a,null); console.log(`[${r.label}] ${r.san} (best ${r.bestSan}, ${Mentor.fmtScore(a.bestScore)}→${Mentor.fmtScore(a.playedScore)})\n   ${r.text}`); if(p.fen()!==fen)console.log('POS CHANGED!');}
rv('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4','h5f7');
rv('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4','d2d3');
rv('rnbqkbnr/ppp2ppp/8/3pp3/4P3/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 0 3','f3f5');
rv('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3','f1c4');
rv('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3','h2h4');
rv('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3','f3h4');
rv('r3k2r/ppp2ppp/2n5/3q4/8/2N5/PPP2PPP/R1BQK2R w KQkq - 0 1','c3d5');
rv('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4','e1g1');
rv('4k3/8/8/3q4/8/8/3N4/4K3 w - - 0 1','d2c4');
rv('2r3k1/5ppp/8/8/8/8/5PPP/1R4K1 w - - 0 1','b1b8');
rv('6k1/5ppp/8/8/8/2n5/5PPP/1R4K1 b - - 0 1','c3e2');
// opponent comment + hint
const p=new Core.Chess('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3');
console.log(Mentor.opponentComment(p,p.findUci('d8g5'),{score:-100,best:0}).text);
console.log(Mentor.hintIdea(new Core.Chess('rnbqkbnr/ppp2ppp/8/3pp3/4P3/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 0 3'),'e4d5'));
