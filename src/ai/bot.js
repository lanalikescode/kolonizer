// Bot decision making. Main-phase moves use a depth-limited search over the
// bot's own action sequences, with expectimax over future dice rolls at the
// leaves (see levels.js for how depth maps to strength).
import { GEO } from '../engine/geometry.js';
import { COST, PIPS, KNIGHT, ROADS, PLENTY, MONOPOLY, ROLL_PROB, DESERT } from '../engine/constants.js';
import {
  cloneState, applyAction, canAfford, legalCities, legalSettlements, legalRoads, robberVictims,
  publicVP, portRates, settlementSpotFree, sum, _produce,
} from '../engine/game.js';
import { evaluate, production, vertexScore, playerValue, BASE_WEIGHT } from './evaluate.js';
import { levelConfig } from './levels.js';

let rand = Math.random;
export function setBotRandom(fn) { rand = fn; }
function gauss() {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const WIN = 1000;

// ------------------------------------------------------------ entry point

/** Decide the next action for bot p (who must currently act). */
export function decide(s, p) {
  const cfg = levelConfig(s.players[p].bot);
  switch (s.phase) {
    case 'setupSettlement': return { type: 'settlement', v: chooseSetupSettlement(s, p, cfg) };
    case 'setupRoad': return { type: 'road', e: chooseSetupRoad(s, p, cfg) };
    case 'roll': return chooseRollPhase(s, p, cfg);
    case 'discard': return { type: 'discard', p, cards: chooseDiscard(s, p, cfg) };
    case 'robber': return chooseRobber(s, p, cfg);
    case 'roadBuilding': return { type: 'road', e: chooseFreeRoad(s, p, cfg) };
    case 'main': return chooseMainAction(s, p, cfg);
    default: throw new Error('Bot cannot act in phase ' + s.phase);
  }
}

// ------------------------------------------------------------ setup

function freeSpots(s) {
  const out = [];
  for (let v = 0; v < GEO.V; v++) if (settlementSpotFree(s, v)) out.push(v);
  return out;
}

function bestSpot(s, prodOfP, exclude = -1) {
  let best = -1, bs = -Infinity;
  for (const v of freeSpots(s)) {
    if (v === exclude) continue;
    const sc = vertexScore(s, v, prodOfP, null);
    if (sc > bs) { bs = sc; best = v; }
  }
  return [best, bs];
}

function prodAfter(s, p, v) {
  const prod = production(s)[p].slice();
  for (const h of GEO.vertexHexes[v]) {
    const r = s.board.res[h];
    if (r !== DESERT) prod[r] += PIPS[s.board.num[h]] / 36;
  }
  return prod;
}

export function chooseSetupSettlement(s, p, cfg) {
  const prod = production(s)[p];
  const spots = freeSpots(s);
  const scored = spots.map(v => ({ v, sc: vertexScore(s, v, prod, null) })).sort((a, b) => b.sc - a.sc);
  const firstRound = s.setupIdx < s.n;
  if (cfg.setup === 0 || !firstRound) {
    return pickNoisy(scored, cfg, x => x.sc).v;
  }
  // Look ahead to our second settlement.
  const myFirst = s.setupIdx, mySecond = s.setupOrder.length - 1 - s.setupIdx;
  const top = scored.slice(0, 8);
  for (const cand of top) {
    const c = cloneState(s);
    c.bOwner[cand.v] = p;
    if (cfg.setup >= 2) {
      // Predict rivals greedily taking the best spots before our second pick.
      for (let i = myFirst + 1; i < mySecond; i++) {
        const o = c.setupOrder[i];
        const [v] = bestSpot(c, production(c)[o]);
        if (v >= 0) c.bOwner[v] = o;
      }
    }
    const [, second] = bestSpot(c, prodAfter(s, p, cand.v));
    cand.total = cand.sc + 0.85 * second;
  }
  return pickNoisy(top, cfg, x => x.total).v;
}

export function chooseSetupRoad(s, p, cfg) {
  const prod = production(s)[p];
  const options = legalRoads(s, p).map(e => {
    const [a, b] = GEO.edges[e];
    const u = a === s.lastSettlement ? b : a;
    let sc = 0;
    for (const w of GEO.vertexNeighbors[u]) {
      if (w === s.lastSettlement || !settlementSpotFree(s, w)) continue;
      sc = Math.max(sc, vertexScore(s, w, prod, null));
      // Second ring, discounted.
      for (const x of GEO.vertexNeighbors[w]) {
        if (x !== u && settlementSpotFree(s, x)) sc = Math.max(sc, 0.6 * vertexScore(s, x, prod, null));
      }
    }
    return { e, sc };
  });
  return pickNoisy(options, cfg, x => x.sc).e;
}

function pickNoisy(list, cfg, f) {
  if (cfg.blunder && rand() < cfg.blunder) return list[Math.floor(rand() * list.length)];
  let best = list[0], bs = -Infinity;
  for (const x of list) {
    const v = f(x) * (1 + cfg.noise * 0.25 * gauss());
    if (v > bs) { bs = v; best = x; }
  }
  return best;
}

// ------------------------------------------------------------ robber / discard

export function chooseRobber(s, p, cfg) {
  let best = null, bs = -Infinity;
  for (let h = 0; h < GEO.H; h++) {
    if (h === s.robber) continue;
    let score = 0;
    const pips = s.board.res[h] === DESERT ? 0 : PIPS[s.board.num[h]];
    for (const v of GEO.hexVertices[h]) {
      const o = s.bOwner[v];
      if (o === -1) continue;
      const m = s.bCity[v] ? 2 : 1;
      if (o === p) score -= pips * m * 2.5;
      else score += pips * m * (1 + (cfg.oppWeight ? publicVP(s, o) / 4 : 0));
    }
    let victim = -1, vb = -Infinity;
    for (const o of robberVictims(s, h, p)) {
      const vs = publicVP(s, o) * 0.6 + sum(s.players[o].res) * 0.3;
      if (vs > vb) { vb = vs; victim = o; }
    }
    if (victim >= 0) score += 3 + vb * 0.3;
    score += cfg.noise * 3 * gauss();
    if (score > bs) { bs = score; best = { type: 'robber', hex: h, victim }; }
  }
  return best;
}

export function chooseDiscard(s, p, cfg) {
  const n = s.discards[p];
  const c = cloneState(s);
  const cards = [0, 0, 0, 0, 0];
  const res = c.players[p].res;
  for (let k = 0; k < n; k++) {
    let br = -1, bv = -Infinity;
    for (let r = 0; r < 5; r++) {
      if (res[r] <= 0) continue;
      res[r]--;
      const v = evaluate(c, p, 0) + cfg.noise * 0.1 * gauss();
      res[r]++;
      if (v > bv) { bv = v; br = r; }
    }
    res[br]--; cards[br]++;
  }
  return cards;
}

export function chooseFreeRoad(s, p, cfg) {
  let best = -1, bv = -Infinity;
  for (const e of legalRoads(s, p)) {
    const c = cloneState(s);
    c.road[e] = p; c.players[p].roads--;
    const v = evaluate(c, p, cfg.oppWeight) + cfg.noise * 0.2 * gauss();
    if (v > bv) { bv = v; best = e; }
  }
  return best;
}

// ------------------------------------------------------------ roll phase

export function chooseRollPhase(s, p, cfg) {
  const pl = s.players[p];
  if (!s.devPlayed && pl.dev[KNIGHT] > 0 && cfg.level >= 2) {
    let blocked = 0;
    for (const v of GEO.hexVertices[s.robber]) {
      if (s.bOwner[v] === p) blocked += PIPS[s.board.num[s.robber]] * (s.bCity[v] ? 2 : 1);
    }
    const armyTarget = s.army >= 0 ? s.players[s.army].knights + 1 : 3;
    if (blocked >= 3 || (s.army !== p && pl.knights + 1 >= armyTarget)) return { type: 'knight' };
  }
  return { type: 'roll' };
}

// ------------------------------------------------------------ main phase search

function candidates(s, p, cheap) {
  const pl = s.players[p];
  const res = pl.res;
  const acts = [{ type: 'endTurn' }];
  if (canAfford(res, COST.city)) for (const v of legalCities(s, p)) acts.push({ type: 'city', v });
  if (canAfford(res, COST.settlement)) for (const v of legalSettlements(s, p)) acts.push({ type: 'settlement', v });
  if (canAfford(res, COST.road) && pl.roads > 0) for (const e of legalRoads(s, p)) acts.push({ type: 'road', e });
  if (canAfford(res, COST.dev) && s.deck.length) acts.push({ type: 'buyDev' });
  if (!s.devPlayed) {
    if (pl.dev[KNIGHT]) acts.push({ type: 'knight' });
    if (pl.dev[ROADS] && pl.roads > 0) acts.push({ type: 'roadBuilding' });
    if (pl.dev[PLENTY]) acts.push({ type: 'plenty', r: bestPlenty(s, p) });
    if (pl.dev[MONOPOLY]) acts.push({ type: 'monopoly', r: bestMonopoly(s, p) });
  }
  const rates = portRates(s, p);
  for (let g = 0; g < 5; g++) {
    if (res[g] < rates[g]) continue;
    for (let t = 0; t < 5; t++) {
      if (t === g || s.bank[t] <= 0) continue;
      if (cheap) {
        // Only trades that unlock a build.
        const after = res.slice(); after[g] -= rates[g]; after[t]++;
        const unlocks = ['city', 'settlement', 'dev', 'road'].some(k => canAfford(after, COST[k]) && !canAfford(res, COST[k]));
        if (!unlocks) continue;
      }
      acts.push({ type: 'bank', give: g, get: t });
    }
  }
  return acts;
}

function bestPlenty(s, p) {
  let best = [0, 0], bv = -Infinity;
  const c = cloneState(s);
  const res = c.players[p].res;
  for (let a = 0; a < 5; a++) for (let b = a; b < 5; b++) {
    if (s.bank[a] <= 0 || s.bank[b] <= (a === b ? 1 : 0)) continue;
    res[a]++; res[b]++;
    const v = evaluate(c, p, 0);
    res[a]--; res[b]--;
    if (v > bv) { bv = v; best = [a, b]; }
  }
  return best;
}

function bestMonopoly(s, p) {
  let best = 0, bv = -1;
  for (let r = 0; r < 5; r++) {
    let t = 0;
    for (let o = 0; o < s.n; o++) if (o !== p) t += s.players[o].res[r];
    const v = t * BASE_WEIGHT[r];
    if (v > bv) { bv = v; best = r; }
  }
  return best;
}

const FAST = { noise: 0, oppWeight: 0.5, level: 5 };

/** Apply an action in simulation and auto-resolve follow-up sub-phases greedily. */
function simulate(s, a, p) {
  const c = cloneState(s);
  applyAction(c, a);
  let guard = 0;
  while (c.winner < 0 && c.cur === p && guard++ < 4) {
    if (c.phase === 'robber') applyAction(c, chooseRobber(c, p, FAST));
    else if (c.phase === 'roadBuilding') {
      const e = chooseFreeRoad(c, p, FAST);
      if (e < 0) { c.phase = c.resume; c.freeRoads = 0; } else applyAction(c, { type: 'road', e });
    } else break;
  }
  return c;
}

function expand(s, p, cfg, beam, cheap) {
  const kids = [];
  for (const a of candidates(s, p, cheap)) {
    const c = simulate(s, a, p);
    kids.push({ a, s: c, v: evaluate(c, p, cfg.oppWeight) });
  }
  kids.sort((x, y) => y.v - x.v);
  if (beam && kids.length > beam) {
    const top = kids.slice(0, beam);
    if (!top.some(k => k.a.type === 'endTurn')) top.push(kids.find(k => k.a.type === 'endTurn'));
    return top;
  }
  return kids;
}

/** Leaf value: expectimax over our next roll(s) when cfg.ahead > 0. */
const TIMEOUT = { timeout: true };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function leaf(s, p, cfg, ahead, ctx) {
  if (ctx && ctx.deadline && now() > ctx.deadline) throw TIMEOUT;
  if (s.winner === p) return WIN;
  if (s.winner >= 0) return -WIN;
  if (ahead <= 0) return evaluate(s, p, cfg.oppWeight);
  const key = ctx && stateKey(s, p, ahead);
  if (key && ctx.cache.has(key)) return ctx.cache.get(key);
  let total = 0;
  for (let roll = 2; roll <= 12; roll++) {
    const c = cloneState(s);
    const pl = c.players[p];
    for (let i = 0; i < 5; i++) { pl.dev[i] += pl.newDev[i]; pl.newDev[i] = 0; }
    c.cur = p; c.devPlayed = false; c.phase = 'main'; c.winner = -1;
    if (roll === 7) {
      for (let o = 0; o < c.n; o++) {
        const r = c.players[o].res, n = sum(r);
        if (n > 7) dropHalf(r, Math.floor(n / 2));
      }
    } else _produce(c, roll);
    total += ROLL_PROB[roll] * greedyTurn(c, p, cfg, ahead - 1, ctx);
  }
  if (key) ctx.cache.set(key, total);
  return total;
}

function dropHalf(r, n) {
  while (n-- > 0) {
    let m = 0;
    for (let i = 1; i < 5; i++) if (r[i] > r[m]) m = i;
    r[m]--;
  }
}

function greedyTurn(s, p, cfg, ahead, ctx) {
  let c = s;
  for (let step = 0; step < 3 && c.winner < 0; step++) {
    const kids = expand(c, p, cfg, 0, true);
    const best = kids[0];
    if (best.a.type === 'endTurn') break;
    c = best.s;
  }
  return leaf(c, p, cfg, ahead, ctx);
}

function stateKey(s, p, ahead) {
  let k = ahead + '|' + s.players[p].res.join('') + '|' + s.robber + '|';
  for (let v = 0; v < GEO.V; v++) k += s.bOwner[v] + 1 + (s.bCity[v] ? 5 : 0);
  for (let e = 0; e < GEO.E; e++) k += s.road[e] + 1;
  k += '|' + s.players[p].dev.join('') + s.players[p].newDev.join('') + s.longest + s.army + s.deck.length;
  return k;
}

function search(s, p, depth, cfg, ctx) {
  if (s.winner === p) return WIN + depth;
  if (s.winner >= 0) return -WIN;
  if (s.phase !== 'main' || s.cur !== p || depth <= 0) return leaf(s, p, cfg, cfg.ahead, ctx);
  let best = -Infinity;
  for (const k of expand(s, p, cfg, cfg.beam, false)) {
    const v = k.a.type === 'endTurn' ? leaf(k.s, p, cfg, cfg.ahead, ctx) : search(k.s, p, depth - 1, cfg, ctx);
    if (v > best) best = v;
  }
  return best;
}

/**
 * Iterative deepening: search depth 1, 2, ... cfg.depth, keeping the result of
 * the deepest search that finished inside the time budget.
 */
export function chooseMainAction(s, p, cfg, stats) {
  const ctx = { cache: new Map(), deadline: 0 };
  const kids = expand(s, p, cfg, cfg.beam * 2, false);
  if (cfg.blunder && rand() < cfg.blunder) return kids[Math.floor(rand() * kids.length)].a;
  const noise = kids.map(() => cfg.noise * gauss());
  let best = kids[0];
  const start = now();
  let reached = 0;
  // Baseline pass (depth 1, no dice lookahead) always completes; deeper passes are timed.
  const passes = [{ depth: 1, ahead: 0 }];
  for (let d = 1; d <= cfg.depth; d++) if (d > 1 || cfg.ahead > 0) passes.push({ depth: d, ahead: cfg.ahead });
  for (const [i, pass] of passes.entries()) {
    const pcfg = pass.ahead === cfg.ahead ? cfg : { ...cfg, ahead: pass.ahead };
    ctx.deadline = i === 0 ? 0 : start + (cfg.timeMs || 1500);
    try {
      let bv = -Infinity, b = best;
      kids.forEach((k, j) => {
        const v = (k.a.type === 'endTurn' ? leaf(k.s, p, pcfg, pcfg.ahead, ctx) : search(k.s, p, pass.depth - 1, pcfg, ctx)) + noise[j];
        if (v > bv) { bv = v; b = k; }
      });
      best = b;
      reached = pass.depth + 2 * pass.ahead;
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break;
    }
  }
  if (stats) { stats.depth = reached; stats.ms = now() - start; }
  return best.a;
}

// ------------------------------------------------------------ trading

/** Value of the position after playing out this turn (shallow). */
function turnValue(s, p, cfg) {
  const lite = { ...cfg, depth: Math.min(2, cfg.depth), ahead: 0, beam: 4 };
  return search(s, p, lite.depth, lite, null);
}

/**
 * Find a domestic trade to offer. Returns {give, get} or null.
 * `tried` is a Set of offer keys already proposed this turn.
 */
export function proposeTrade(s, p, tried) {
  const cfg = levelConfig(s.players[p].bot);
  if (!cfg.trade.propose || tried.size >= cfg.trade.propose) return null;
  const res = s.players[p].res;
  const base = turnValue(s, p, cfg);
  let best = null, bg = 0.2 + Math.max(0, cfg.trade.margin);
  for (let g = 0; g < 5; g++) {
    if (res[g] < 1) continue;
    for (let t = 0; t < 5; t++) {
      if (t === g) continue;
      let available = false;
      for (let o = 0; o < s.n; o++) if (o !== p && s.players[o].res[t] > 0) available = true;
      if (!available) continue;
      for (const n of [1, 2]) {
        if (res[g] < n) continue;
        const give = [0, 0, 0, 0, 0], get = [0, 0, 0, 0, 0];
        give[g] = n; get[t] = 1;
        const key = give.join('') + '>' + get.join('');
        if (tried.has(key)) continue;
        const c = cloneState(s);
        const r = c.players[p].res;
        r[g] -= n; r[t] += 1;
        // Prefer 1:1; 2:1 must beat it clearly.
        const gain = turnValue(c, p, cfg) - base - (n - 1) * 0.15;
        if (gain > bg) { bg = gain; best = { give, get, key }; }
      }
    }
  }
  return best;
}

/**
 * Should `me` accept a trade where `proposer` gives `give` and receives `get`?
 */
export function respondTrade(s, me, proposer, give, get) {
  const cfg = levelConfig(s.players[me].bot);
  if (!canAfford(s.players[me].res, get)) return false;
  if (cfg.trade.guard && publicVP(s, proposer) >= 8) return false;
  const c = cloneState(s);
  for (let i = 0; i < 5; i++) {
    c.players[me].res[i] += give[i] - get[i];
    c.players[proposer].res[i] += get[i] - give[i];
  }
  const prod0 = production(s);
  let maxVP = 0;
  for (let o = 0; o < s.n; o++) maxVP = Math.max(maxVP, publicVP(s, o));
  const mine = playerValue(c, me, prod0, maxVP, true) - playerValue(s, me, prod0, maxVP, true);
  const theirs = playerValue(c, proposer, prod0, maxVP, false) - playerValue(s, proposer, prod0, maxVP, false);
  const score = mine - cfg.oppWeight * 0.6 * Math.max(0, theirs) + cfg.noise * 0.15 * gauss();
  return score > cfg.trade.margin;
}
