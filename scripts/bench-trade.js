import { newGame } from '../src/engine/game.js';
import { autoStep, nextBotOffer } from '../src/ai/driver.js';
import * as driver from '../src/ai/driver.js';
const level = +process.argv[2] || 7;
const s = newGame({ players: [1,2,3,4].map(i => ({ name: 'P'+i, bot: level })), seed: 5 });
const ctx = {}; const t = [];
let steps = 0;
while (s.phase !== 'over' && steps++ < 3000) {
  if (s.phase === 'main') { const c = { turn: -1 }; const a = performance.now(); nextBotOffer(s, c); t.push(performance.now() - a); }
  autoStep(s, ctx);
}
t.sort((a,b)=>a-b);
console.log(`L${level} offer search avg ${(t.reduce((a,b)=>a+b,0)/t.length).toFixed(0)}ms p90 ${t[Math.floor(t.length*.9)].toFixed(0)} max ${t.at(-1).toFixed(0)}`);
