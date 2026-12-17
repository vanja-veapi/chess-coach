const Core=require('../web/src/core.js');
const E=new Core.Engine();
function t(name,fen,fn){const p=new Core.Chess(fen);const s=Date.now();const r=fn(p);console.log(name,JSON.stringify(r),Date.now()-s+'ms');}
// hash consistency
let p=new Core.Chess(); for(let i=0;i<200;i++){const ms=p.moves(); if(!ms.length)break; p.make(ms[Math.floor(Math.random()*ms.length)]); const a=p.h1,b=p.h2; p.rehash(); if(a!==p.h1||b!==p.h2){console.log('HASH FAIL',p.fen());break;}} console.log('hash ok');
t('mat u 2', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', p=>E.analyze(p,'h5f7',800));
t('promasen mat', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', p=>E.analyze(p,'d2d3',800));
t('visi dama', 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 0 3', p=>E.analyze(p,'f3f5',800));
for(let L=0;L<4;L++) t('nivo '+L, 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', p=>E.play(p,L,['x']));
t('KR v K', '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', p=>E.play(p,3,['x']));
// samoigra kratka
p=new Core.Chess(); const hist=[]; let st;
for(let i=0;i<60 && !(st=p.status());i++){ const r=E.play(p,i%2?1:2,hist); const m=p.findUci(r.move); hist.push(r.move); p.make(m);} console.log('samoigra', hist.length, st, p.fen());
