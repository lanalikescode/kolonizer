import { newGame, applyAction } from '../src/engine/game.js';
import { autoStep } from '../src/ai/driver.js';
import { decide } from '../src/ai/bot.js';
const level = +process.argv[2] || 7;
const s = newGame({ players: [1,2,3,4].map(i => ({ name: 'P'+i, bot: level })), seed: 99 });
const ctx = {};
const times = [];
let steps = 0;
while (s.phase !== 'over' && steps++ < 3000) {
  const isMain = s.phase === 'main';
  const t = performance.now();
  autoStep(s, ctx);
  if (isMain) times.push(performance.now() - t);
}
times.sort((a,b)=>a-b);
const avg = times.reduce((a,b)=>a+b,0)/times.length;
console.log(`L${level} turns ${s.turn} mainSteps ${times.length} avg ${avg.toFixed(1)}ms p90 ${times[Math.floor(times.length*0.9)].toFixed(0)}ms max ${times.at(-1).toFixed(0)}ms`);
