// Static position evaluation, measured in "victory-point equivalents".
import { GEO } from '../engine/geometry.js';
import { COST, PIPS, DESERT, KNIGHT, VP, ROADS, PLENTY, MONOPOLY, WIN_VP } from '../engine/constants.js';
import { publicVP, totalVP, portRates, settlementSpotFree, sum } from '../engine/game.js';

export const BASE_WEIGHT = [1.0, 1.0, 0.8, 1.05, 0.95];
const DEV_VALUE = [0.35, 0, 0.5, 0.6, 0.6];
const UNKNOWN_DEV = 0.55; // value of an opponent's hidden dev card (includes VP chance)

/** Expected cards per roll for each resource, per player. */
export function production(s) {
  const prod = Array.from({ length: s.n }, () => [0, 0, 0, 0, 0]);
  for (let v = 0; v < GEO.V; v++) {
    const o = s.bOwner[v];
    if (o === -1) continue;
    const m = s.bCity[v] ? 2 : 1;
    for (const h of GEO.vertexHexes[v]) {
      const r = s.board.res[h];
      if (r === DESERT) continue;
      const pips = PIPS[s.board.num[h]] * (h === s.robber ? 0.3 : 1);
      prod[o][r] += (pips / 36) * m;
    }
  }
  return prod;
}

/** Raw pip value of a vertex for a player with given current production. */
export function vertexScore(s, v, prodOfP, rates) {
  let score = 0;
  const seen = [0, 0, 0, 0, 0];
  for (const h of GEO.vertexHexes[v]) {
    const r = s.board.res[h];
    if (r === DESERT) continue;
    const pips = PIPS[s.board.num[h]] * (h === s.robber ? 0.5 : 1);
    // Scarcity: resources we barely produce are worth more.
    const scarce = prodOfP ? (prodOfP[r] < 0.05 ? 1.3 : prodOfP[r] < 0.15 ? 1.1 : 1) : 1;
    score += pips * BASE_WEIGHT[r] * scarce;
    seen[r] = 1;
  }
  score += sum(seen) * 0.6;
  const port = s.board.vertexPort[v];
  if (port !== null) {
    if (port === 'any') score += (rates && rates[0] <= 3) ? 0.2 : 1.0;
    else {
      const p = prodOfP ? prodOfP[port] : 0;
      score += (rates && rates[port] === 2) ? 0.1 : 0.5 + p * 12;
    }
  }
  return score;
}

/** Remaining-game multiplier: how many VP a card-per-roll of production is worth. */
function prodMultiplier(maxVP) {
  const rollsLeft = Math.max(6, (WIN_VP - maxVP) * 6);
  return rollsLeft / 5;
}

/**
 * Reachable settlement spots for p: returns best value at road distance 0, 1 and 2.
 * Distance 0 means buildable right now (spot adjacent to own road).
 */
function expansion(s, p, prodOfP, rates) {
  const dist = new Int8Array(GEO.V).fill(-1);
  const queue = [];
  for (let v = 0; v < GEO.V; v++) {
    let on = s.bOwner[v] === p;
    if (!on && s.bOwner[v] === -1) for (const e of GEO.vertexEdges[v]) if (s.road[e] === p) { on = true; break; }
    if (on) { dist[v] = 0; queue.push(v); }
  }
  const best = [0, 0, 0];
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi];
    const d = dist[v];
    if (s.bOwner[v] === -1 && settlementSpotFree(s, v)) {
      const sc = vertexScore(s, v, prodOfP, rates);
      if (sc > best[d]) best[d] = sc;
    }
    if (d >= 2) continue;
    if (s.bOwner[v] !== -1 && s.bOwner[v] !== p) continue; // blocked
    for (const e of GEO.vertexEdges[v]) {
      if (s.road[e] !== -1) continue;
      const [a, b] = GEO.edges[e];
      const u = a === v ? b : a;
      if (dist[u] !== -1) continue;
      dist[u] = d + 1;
      queue.push(u);
    }
  }
  return best;
}

/** How close a hand is to paying for a cost, allowing port/bank trades of excess. */
function missingFor(res, cost, rates) {
  let missing = 0, tradeable = 0;
  for (let i = 0; i < 5; i++) {
    const d = res[i] - cost[i];
    if (d < 0) missing -= d;
    else tradeable += Math.floor(d / rates[i]);
  }
  return Math.max(0, missing - tradeable);
}

/**
 * Value of player p's position. `full` = we may look at hidden info (our own hand).
 */
export function playerValue(s, p, prod, maxVP, full) {
  const pl = s.players[p];
  let value;
  if (full) value = totalVP(s, p);
  else value = publicVP(s, p) + (sum(pl.dev) + sum(pl.newDev)) * UNKNOWN_DEV;
  if (full) {
    for (let i = 0; i < 5; i++) if (i !== VP) value += (pl.dev[i] + pl.newDev[i]) * DEV_VALUE[i];
  }

  const rates = portRates(s, p);
  const mult = prodMultiplier(maxVP);
  const pr = prod[p];
  // Production value, with diminishing returns per resource and port synergy.
  let pv = 0, kinds = 0;
  for (let r = 0; r < 5; r++) {
    const x = pr[r];
    if (x > 0.01) kinds++;
    const portBoost = rates[r] === 2 ? 1.35 : rates[r] === 3 ? 1.1 : 1;
    pv += BASE_WEIGHT[r] * portBoost * (x < 0.5 ? x : 0.5 + (x - 0.5) * 0.7);
  }
  pv *= 1 + 0.06 * kinds;
  value += pv * mult;

  // Expansion potential (only matters while we have settlements to place).
  if (pl.settlements > 0) {
    const ex = expansion(s, p, pr, rates);
    const toVP = sc => (1 + sc * mult / 36 * 0.6);
    value += 0.35 * (ex[0] ? toVP(ex[0]) : 0) + 0.18 * (ex[1] ? toVP(ex[1]) : 0) + 0.08 * (ex[2] ? toVP(ex[2]) : 0);
  } else if (pl.cities > 0) {
    value += 0.1; // cities still possible
  }

  // Hand: raw card value plus progress toward builds.
  const res = pl.res;
  const cards = sum(res);
  value += cards * 0.12;
  let bestProgress = 0;
  const cityOk = pl.cities > 0 && pl.settlements < 5;
  const targets = [
    [COST.city, cityOk ? 1.0 + 2 * pr.reduce((a, b) => a + b, 0) / Math.max(1, 5 - pl.settlements) * mult * 0.3 : 0],
    [COST.settlement, pl.settlements > 0 ? 1.4 : 0],
    [COST.dev, s.deck.length ? 0.7 : 0],
    [COST.road, pl.roads > 0 ? 0.3 : 0],
  ];
  for (const [cost, tv] of targets) {
    if (!tv) continue;
    const m = missingFor(res, cost, rates);
    const prog = tv * Math.pow(0.4, m);
    if (prog > bestProgress) bestProgress = prog;
  }
  value += bestProgress * 0.45;
  if (cards > 7) value -= 0.12 * Math.floor(cards / 2) + 0.1;

  // Longest road / largest army races.
  if (s.longest !== p && pl.roads < 15) {
    const target = s.longest >= 0 ? s.players[s.longest].roadLength + 1 : 5;
    const need = target - pl.roadLength;
    if (need <= 1) value += 0.6; else if (need === 2) value += 0.3; else if (need === 3) value += 0.1;
  }
  if (s.army !== p) {
    const target = s.army >= 0 ? s.players[s.army].knights + 1 : 3;
    const have = pl.knights + (full ? pl.dev[KNIGHT] + pl.newDev[KNIGHT] : 0);
    const need = target - have;
    if (need <= 0) value += 1.2; else if (need === 1) value += 0.4; else if (need === 2) value += 0.12;
  }
  return value;
}

/**
 * Evaluation from player `me`'s perspective. oppWeight in [0,1] says how much
 * opponents' progress counts against us.
 */
export function evaluate(s, me, oppWeight = 0.5) {
  if (s.winner === me) return 1000;
  if (s.winner >= 0) return -1000;
  const prod = production(s);
  let maxVP = 0;
  for (let p = 0; p < s.n; p++) maxVP = Math.max(maxVP, publicVP(s, p));
  const mine = playerValue(s, me, prod, maxVP, true);
  if (!oppWeight) return mine;
  let best = -Infinity, total = 0;
  for (let p = 0; p < s.n; p++) {
    if (p === me) continue;
    const v = playerValue(s, p, prod, maxVP, false);
    // Leaders close to winning are extra dangerous.
    const danger = publicVP(s, p) >= 8 ? 1.5 : 1;
    total += v * danger;
    if (v * danger > best) best = v * danger;
  }
  const avg = total / (s.n - 1);
  return mine - oppWeight * (0.6 * best + 0.4 * avg);
}
