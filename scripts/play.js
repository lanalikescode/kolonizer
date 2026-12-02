// Quick headless game: node scripts/play.js [levels...] e.g. node scripts/play.js 1 3 5 7
import { newGame, totalVP } from '../src/engine/game.js';
import { autoStep } from '../src/ai/driver.js';
const levels = process.argv.slice(2).map(Number);
const lv = levels.length ? levels : [3, 3, 3, 3];
const s = newGame({ players: lv.map((l, i) => ({ name: `P${i}(L${l})`, bot: l })), seed: 12345 });
const ctx = {};
const t0 = Date.now();
let steps = 0;
while (autoStep(s, ctx)) { if (++steps > 5000) { console.log('too many steps'); break; } }
console.log(s.log.slice(-15).map(l => l.msg).join('\n'));
console.log('turns', s.turn, 'steps', steps, 'ms', Date.now() - t0);
console.log(s.players.map((p, i) => `${p.name}: ${totalVP(s, i)}`).join('  '));
