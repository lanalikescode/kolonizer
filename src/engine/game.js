// Core Catan rules engine. State is a plain JSON-serialisable object.
// All mutations go through applyAction(), which validates and throws on illegal moves.

import { GEO } from './geometry.js';
import {
  COST, DEV_COUNTS, HEX_RESOURCES, NUMBER_TOKENS, PORT_TYPES, BANK_START, PIECES,
  WIN_VP, KNIGHT, VP, ROADS, PLENTY, MONOPOLY, RES, DEV, DESERT,
} from './constants.js';
import { nextRandom, randInt, shuffle, randomSeed } from './rng.js';

// ---------------------------------------------------------------- setup

export function generateBoard(state) {
  const res = shuffle(state, HEX_RESOURCES.slice());
  let num;
  // Shuffle number tokens until no 6/8 are adjacent.
  for (let attempt = 0; attempt < 1000; attempt++) {
    const tokens = shuffle(state, NUMBER_TOKENS.slice());
    num = res.map(r => (r === DESERT ? 0 : tokens.pop()));
    let ok = true;
    for (let h = 0; h < GEO.H && ok; h++) {
      if (num[h] !== 6 && num[h] !== 8) continue;
      for (const n of GEO.hexNeighbors[h]) if (num[n] === 6 || num[n] === 8) { ok = false; break; }
    }
    if (ok) break;
  }
  const portTypes = shuffle(state, PORT_TYPES.slice());
  const ports = GEO.portEdges.map((edge, i) => ({ edge, type: portTypes[i] }));
  const vertexPort = new Array(GEO.V).fill(null);
  for (const p of ports) for (const v of GEO.edges[p.edge]) vertexPort[v] = p.type;
  return { res, num, ports, vertexPort };
}

/**
 * players: [{ name, bot: null | levelNumber }]
 */
export function newGame({ players, seed = randomSeed() }) {
  const n = players.length;
  if (n < 3 || n > 4) throw new Error('Catan needs 3 or 4 players');
  const state = { seed };
  state.board = generateBoard(state);
  state.n = n;
  state.players = players.map((p, i) => ({
    name: p.name,
    bot: p.bot ?? null,
    res: [0, 0, 0, 0, 0],
    dev: [0, 0, 0, 0, 0],      // playable / held dev cards
    newDev: [0, 0, 0, 0, 0],   // bought this turn
    knights: 0,
    roads: PIECES.roads,
    settlements: PIECES.settlements,
    cities: PIECES.cities,
    roadLength: 0,
  }));
  state.bOwner = new Array(GEO.V).fill(-1);
  state.bCity = new Array(GEO.V).fill(false);
  state.road = new Array(GEO.E).fill(-1);
  state.robber = state.board.res.indexOf(DESERT);
  state.bank = new Array(5).fill(BANK_START);
  const deck = [];
  DEV_COUNTS.forEach((c, card) => { for (let i = 0; i < c; i++) deck.push(card); });
  state.deck = shuffle(state, deck);
  state.setupOrder = [...Array(n).keys(), ...[...Array(n).keys()].reverse()];
  state.setupIdx = 0;
  state.cur = 0;
  state.phase = 'setupSettlement';
  state.lastSettlement = -1;
  state.dice = null;
  state.devPlayed = false;
  state.discards = new Array(n).fill(0);
  state.freeRoads = 0;
  state.resume = null;       // phase to return to after robber / road building
  state.longest = -1;
  state.army = -1;
  state.winner = -1;
  state.turn = 0;
  state.log = [];
  return state;
}

// Fast clone for search. Shares the immutable board.
export function cloneState(s) {
  return {
    seed: s.seed, board: s.board, n: s.n,
    players: s.players.map(p => ({
      name: p.name, bot: p.bot, res: p.res.slice(), dev: p.dev.slice(), newDev: p.newDev.slice(),
      knights: p.knights, roads: p.roads, settlements: p.settlements, cities: p.cities,
      roadLength: p.roadLength,
    })),
    bOwner: s.bOwner.slice(), bCity: s.bCity.slice(), road: s.road.slice(),
    robber: s.robber, bank: s.bank.slice(), deck: s.deck.slice(),
    setupOrder: s.setupOrder, setupIdx: s.setupIdx, cur: s.cur, phase: s.phase,
    lastSettlement: s.lastSettlement, dice: s.dice, devPlayed: s.devPlayed,
    discards: s.discards.slice(), freeRoads: s.freeRoads, resume: s.resume,
    longest: s.longest, army: s.army, winner: s.winner, turn: s.turn,
    log: null, sim: true,
  };
}

// ---------------------------------------------------------------- helpers

export const sum = a => a[0] + a[1] + a[2] + a[3] + a[4];
export const canAfford = (res, cost) =>
  res[0] >= cost[0] && res[1] >= cost[1] && res[2] >= cost[2] && res[3] >= cost[3] && res[4] >= cost[4];

function pay(s, p, cost) {
  const r = s.players[p].res;
  for (let i = 0; i < 5; i++) { r[i] -= cost[i]; s.bank[i] += cost[i]; }
}

function log(s, msg) {
  if (s.log) s.log.push({ turn: s.turn, msg });
}

export function publicVP(s, p) {
  const pl = s.players[p];
  let vp = (PIECES.settlements - pl.settlements) + 2 * (PIECES.cities - pl.cities);
  if (s.longest === p) vp += 2;
  if (s.army === p) vp += 2;
  return vp;
}

export function totalVP(s, p) {
  const pl = s.players[p];
  return publicVP(s, p) + pl.dev[VP] + pl.newDev[VP];
}

export function portRates(s, p) {
  const rates = [4, 4, 4, 4, 4];
  const vp = s.board.vertexPort;
  for (let v = 0; v < GEO.V; v++) {
    if (s.bOwner[v] !== p || vp[v] === null) continue;
    if (vp[v] === 'any') { for (let i = 0; i < 5; i++) rates[i] = Math.min(rates[i], 3); }
    else rates[vp[v]] = 2;
  }
  return rates;
}

// ---------------------------------------------------------------- placement legality

export function settlementSpotFree(s, v) {
  if (s.bOwner[v] !== -1) return false;
  for (const n of GEO.vertexNeighbors[v]) if (s.bOwner[n] !== -1) return false;
  return true;
}

export function legalSettlements(s, p, setup = false) {
  const out = [];
  if (!setup && s.players[p].settlements <= 0) return out;
  for (let v = 0; v < GEO.V; v++) {
    if (!settlementSpotFree(s, v)) continue;
    if (!setup && !GEO.vertexEdges[v].some(e => s.road[e] === p)) continue;
    out.push(v);
  }
  return out;
}

export function legalCities(s, p) {
  const out = [];
  if (s.players[p].cities <= 0) return out;
  for (let v = 0; v < GEO.V; v++) if (s.bOwner[v] === p && !s.bCity[v]) out.push(v);
  return out;
}

function roadConnects(s, p, e) {
  for (const v of GEO.edges[e]) {
    if (s.bOwner[v] === p) return true;
    if (s.bOwner[v] !== -1) continue; // opponent building blocks continuation
    for (const e2 of GEO.vertexEdges[v]) if (e2 !== e && s.road[e2] === p) return true;
  }
  return false;
}

export function legalRoads(s, p) {
  const out = [];
  if (s.players[p].roads <= 0) return out;
  if (s.phase === 'setupRoad') {
    for (const e of GEO.vertexEdges[s.lastSettlement]) if (s.road[e] === -1) out.push(e);
    return out;
  }
  for (let e = 0; e < GEO.E; e++) if (s.road[e] === -1 && roadConnects(s, p, e)) out.push(e);
  return out;
}

export function robberVictims(s, hex, p) {
  const out = [];
  for (const v of GEO.hexVertices[hex]) {
    const o = s.bOwner[v];
    if (o !== -1 && o !== p && !out.includes(o) && sum(s.players[o].res) > 0) out.push(o);
  }
  return out;
}

// ---------------------------------------------------------------- longest road

function longestFrom(s, p, v, visited, fromEdge) {
  let best = 0;
  if (fromEdge !== -1 && s.bOwner[v] !== -1 && s.bOwner[v] !== p) return 0;
  for (const e of GEO.vertexEdges[v]) {
    if (e === fromEdge || visited[e] || s.road[e] !== p) continue;
    visited[e] = 1;
    const [a, b] = GEO.edges[e];
    const len = 1 + longestFrom(s, p, a === v ? b : a, visited, e);
    visited[e] = 0;
    if (len > best) best = len;
  }
  return best;
}

export function roadLength(s, p) {
  const visited = new Uint8Array(GEO.E);
  let best = 0;
  for (let v = 0; v < GEO.V; v++) {
    let touches = false;
    for (const e of GEO.vertexEdges[v]) if (s.road[e] === p) { touches = true; break; }
    if (!touches) continue;
    const l = longestFrom(s, p, v, visited, -1);
    if (l > best) best = l;
  }
  return best;
}

function updateLongestRoad(s) {
  for (let p = 0; p < s.n; p++) s.players[p].roadLength = roadLength(s, p);
  const lens = s.players.map(pl => pl.roadLength);
  const h = s.longest;
  const max = Math.max(...lens);
  if (h >= 0 && lens[h] >= 5 && lens[h] >= max) return;
  const prev = h;
  if (max < 5) s.longest = -1;
  else {
    const cands = lens.map((l, i) => (l === max ? i : -1)).filter(i => i >= 0);
    s.longest = cands.length === 1 ? cands[0] : -1;
  }
  if (s.longest !== prev) {
    log(s, s.longest >= 0 ? `${s.players[s.longest].name} takes Longest Road (${max})` : 'Longest Road is unclaimed');
  }
}

// ---------------------------------------------------------------- production

function produce(s, roll) {
  const gains = Array.from({ length: s.n }, () => [0, 0, 0, 0, 0]);
  for (let h = 0; h < GEO.H; h++) {
    if (s.board.num[h] !== roll || h === s.robber) continue;
    const r = s.board.res[h];
    for (const v of GEO.hexVertices[h]) {
      const o = s.bOwner[v];
      if (o !== -1) gains[o][r] += s.bCity[v] ? 2 : 1;
    }
  }
  for (let r = 0; r < 5; r++) {
    let total = 0, takers = 0, who = -1;
    for (let p = 0; p < s.n; p++) if (gains[p][r] > 0) { total += gains[p][r]; takers++; who = p; }
    if (total === 0) continue;
    if (total <= s.bank[r]) {
      for (let p = 0; p < s.n; p++) { s.players[p].res[r] += gains[p][r]; }
      s.bank[r] -= total;
    } else if (takers === 1) {
      const amt = s.bank[r];
      s.players[who].res[r] += amt; s.bank[r] = 0;
      gains[who][r] = amt;
      if (amt === 0) gains[who][r] = 0;
    } else {
      for (let p = 0; p < s.n; p++) gains[p][r] = 0;
      log(s, `Bank is short of ${RES[r]} — nobody receives it`);
    }
  }
  if (s.log) {
    for (let p = 0; p < s.n; p++) {
      const g = gains[p];
      if (sum(g) === 0) continue;
      log(s, `${s.players[p].name} gets ${fmtRes(g)}`);
    }
  }
  return gains;
}

export function fmtRes(arr) {
  return arr.map((c, i) => (c ? `${c} ${RES[i]}` : null)).filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- turn flow

function checkWin(s) {
  if (s.winner >= 0) return;
  if (totalVP(s, s.cur) >= WIN_VP) {
    s.winner = s.cur;
    s.phase = 'over';
    log(s, `${s.players[s.cur].name} wins with ${totalVP(s, s.cur)} points!`);
  }
}

function startTurn(s) {
  s.dice = null;
  s.devPlayed = false;
  s.phase = 'roll';
  s.turn++;
  checkWin(s);
}

function stealRandom(s, thief, victim) {
  const r = s.players[victim].res;
  const total = sum(r);
  if (!total) return -1;
  let k = randInt(s, total);
  for (let i = 0; i < 5; i++) {
    if (k < r[i]) {
      r[i]--; s.players[thief].res[i]++;
      return i;
    }
    k -= r[i];
  }
  return -1;
}

/** Who must act now. Returns array of player indices. */
export function actors(s) {
  if (s.phase === 'over') return [];
  if (s.phase === 'discard') {
    const out = [];
    for (let p = 0; p < s.n; p++) if (s.discards[p] > 0) out.push(p);
    return out;
  }
  return [s.cur];
}

function err(msg) { throw new Error(msg); }

export function rollDice(s, forced) {
  const a = forced ? forced[0] : 1 + randInt(s, 6);
  const b = forced ? forced[1] : 1 + randInt(s, 6);
  s.dice = [a, b];
  const total = a + b;
  log(s, `${s.players[s.cur].name} rolled ${total}`);
  if (total === 7) {
    let any = false;
    for (let p = 0; p < s.n; p++) {
      const c = sum(s.players[p].res);
      s.discards[p] = c > 7 ? Math.floor(c / 2) : 0;
      if (s.discards[p]) any = true;
    }
    s.resume = 'main';
    s.phase = any ? 'discard' : 'robber';
  } else {
    produce(s, total);
    s.phase = 'main';
  }
}

/**
 * Apply an action. Action shapes:
 *  {type:'settlement', v} {type:'city', v} {type:'road', e}
 *  {type:'roll'} {type:'endTurn'} {type:'buyDev'}
 *  {type:'discard', p, cards:[5]}
 *  {type:'robber', hex, victim}
 *  {type:'knight'} {type:'roadBuilding'} {type:'plenty', r:[a,b]} {type:'monopoly', r}
 *  {type:'bank', give, get}
 *  {type:'trade', to, give:[5], get:[5]}   (domestic, already agreed)
 */
export function applyAction(s, a) {
  if (s.phase === 'over') err('Game is over');
  const p = a.type === 'discard' ? a.p : s.cur;
  const pl = s.players[p];
  switch (a.type) {
    case 'settlement': {
      if (s.phase === 'setupSettlement') {
        if (!settlementSpotFree(s, a.v)) err('Illegal settlement');
        s.bOwner[a.v] = p; pl.settlements--;
        s.lastSettlement = a.v;
        if (s.setupIdx >= s.n) {
          const g = [0, 0, 0, 0, 0];
          for (const h of GEO.vertexHexes[a.v]) {
            const r = s.board.res[h];
            if (r !== DESERT && s.bank[r] > 0) { g[r]++; s.bank[r]--; pl.res[r]++; }
          }
          log(s, `${pl.name} places a settlement and gets ${fmtRes(g) || 'nothing'}`);
        } else log(s, `${pl.name} places a settlement`);
        s.phase = 'setupRoad';
        updateLongestRoad(s);
        return;
      }
      if (s.phase !== 'main') err('Not now');
      if (!canAfford(pl.res, COST.settlement)) err('Cannot afford settlement');
      if (!legalSettlements(s, p).includes(a.v)) err('Illegal settlement');
      pay(s, p, COST.settlement);
      s.bOwner[a.v] = p; pl.settlements--;
      log(s, `${pl.name} builds a settlement`);
      updateLongestRoad(s);
      checkWin(s);
      return;
    }
    case 'city': {
      if (s.phase !== 'main') err('Not now');
      if (!canAfford(pl.res, COST.city)) err('Cannot afford city');
      if (s.bOwner[a.v] !== p || s.bCity[a.v] || pl.cities <= 0) err('Illegal city');
      pay(s, p, COST.city);
      s.bCity[a.v] = true; pl.cities--; pl.settlements++;
      log(s, `${pl.name} builds a city`);
      checkWin(s);
      return;
    }
    case 'road': {
      if (!legalRoads(s, p).includes(a.e)) err('Illegal road');
      if (s.phase === 'setupRoad') {
        s.road[a.e] = p; pl.roads--;
        updateLongestRoad(s);
        s.setupIdx++;
        if (s.setupIdx >= s.setupOrder.length) {
          s.cur = 0; s.phase = 'roll'; s.turn = 1;
          log(s, 'Setup complete');
        } else {
          s.cur = s.setupOrder[s.setupIdx];
          s.phase = 'setupSettlement';
        }
        return;
      }
      if (s.phase === 'roadBuilding') {
        s.road[a.e] = p; pl.roads--; s.freeRoads--;
        log(s, `${pl.name} builds a free road`);
        updateLongestRoad(s);
        if (s.freeRoads <= 0 || legalRoads(s, p).length === 0) { s.freeRoads = 0; s.phase = s.resume; }
        checkWin(s);
        return;
      }
      if (s.phase !== 'main') err('Not now');
      if (!canAfford(pl.res, COST.road)) err('Cannot afford road');
      pay(s, p, COST.road);
      s.road[a.e] = p; pl.roads--;
      log(s, `${pl.name} builds a road`);
      updateLongestRoad(s);
      checkWin(s);
      return;
    }
    case 'roll': {
      if (s.phase !== 'roll') err('Not now');
      rollDice(s, a.forced);
      return;
    }
    case 'discard': {
      if (s.phase !== 'discard' || s.discards[p] <= 0) err('No discard needed');
      if (sum(a.cards) !== s.discards[p]) err(`Must discard exactly ${s.discards[p]}`);
      for (let i = 0; i < 5; i++) if (a.cards[i] < 0 || a.cards[i] > pl.res[i]) err('Invalid discard');
      for (let i = 0; i < 5; i++) { pl.res[i] -= a.cards[i]; s.bank[i] += a.cards[i]; }
      s.discards[p] = 0;
      log(s, `${pl.name} discards ${sum(a.cards)} cards`);
      if (s.discards.every(d => d === 0)) s.phase = 'robber';
      return;
    }
    case 'robber': {
      if (s.phase !== 'robber') err('Not now');
      if (a.hex === s.robber || a.hex < 0 || a.hex >= GEO.H) err('Robber must move to a new hex');
      s.robber = a.hex;
      const victims = robberVictims(s, a.hex, p);
      let msg = `${pl.name} moves the robber`;
      if (victims.length) {
        if (!victims.includes(a.victim)) err('Choose a valid player to steal from');
        const r = stealRandom(s, p, a.victim);
        msg += ` and steals from ${s.players[a.victim].name}`;
        s.lastSteal = { thief: p, victim: a.victim, r };
      }
      log(s, msg);
      s.phase = s.resume || 'main';
      s.resume = null;
      return;
    }
    case 'endTurn': {
      if (s.phase !== 'main') err('Not now');
      for (let i = 0; i < 5; i++) { pl.dev[i] += pl.newDev[i]; pl.newDev[i] = 0; }
      s.cur = (s.cur + 1) % s.n;
      startTurn(s);
      return;
    }
    case 'buyDev': {
      if (s.phase !== 'main') err('Not now');
      if (!s.deck.length) err('No development cards left');
      if (!canAfford(pl.res, COST.dev)) err('Cannot afford development card');
      pay(s, p, COST.dev);
      // Draw a random remaining card (deck order is irrelevant; keeps search honest).
      const idx = randInt(s, s.deck.length);
      const card = s.deck[idx];
      s.deck[idx] = s.deck[s.deck.length - 1]; s.deck.pop();
      pl.newDev[card]++;
      log(s, `${pl.name} buys a development card`);
      checkWin(s);
      return;
    }
    case 'knight': case 'roadBuilding': case 'plenty': case 'monopoly': {
      const card = { knight: KNIGHT, roadBuilding: ROADS, plenty: PLENTY, monopoly: MONOPOLY }[a.type];
      if (s.phase !== 'main' && s.phase !== 'roll') err('Not now');
      if (s.devPlayed) err('Only one development card per turn');
      if (pl.dev[card] <= 0) err('You do not have a playable card of that type');
      pl.dev[card]--; s.devPlayed = true;
      log(s, `${pl.name} plays ${DEV[card]}`);
      if (card === KNIGHT) {
        pl.knights++;
        if (pl.knights >= 3 && (s.army === -1 || pl.knights > s.players[s.army].knights) && s.army !== p) {
          s.army = p;
          log(s, `${pl.name} takes Largest Army`);
        }
        s.resume = s.phase;
        s.phase = 'robber';
      } else if (card === ROADS) {
        s.freeRoads = Math.min(2, pl.roads);
        if (s.freeRoads > 0 && legalRoads(s, p).length > 0) { s.resume = s.phase; s.phase = 'roadBuilding'; }
        else s.freeRoads = 0;
      } else if (card === PLENTY) {
        const got = [0, 0, 0, 0, 0];
        for (const r of a.r) if (s.bank[r] > 0) { s.bank[r]--; pl.res[r]++; got[r]++; }
        log(s, `${pl.name} takes ${fmtRes(got) || 'nothing'}`);
      } else if (card === MONOPOLY) {
        let total = 0;
        for (let o = 0; o < s.n; o++) {
          if (o === p) continue;
          total += s.players[o].res[a.r];
          s.players[o].res[a.r] = 0;
        }
        pl.res[a.r] += total;
        log(s, `${pl.name} takes ${total} ${RES[a.r]}`);
      }
      checkWin(s);
      return;
    }
    case 'bank': {
      if (s.phase !== 'main') err('Not now');
      const rate = portRates(s, p)[a.give];
      if (a.give === a.get) err('Pick a different resource');
      if (pl.res[a.give] < rate) err(`Need ${rate} ${RES[a.give]}`);
      if (s.bank[a.get] <= 0) err('Bank is out of that resource');
      pl.res[a.give] -= rate; s.bank[a.give] += rate;
      pl.res[a.get]++; s.bank[a.get]--;
      log(s, `${pl.name} trades ${rate} ${RES[a.give]} for 1 ${RES[a.get]} with the bank`);
      return;
    }
    case 'trade': {
      if (s.phase !== 'main') err('Not now');
      const o = s.players[a.to];
      if (!o || a.to === p) err('Invalid trade partner');
      if (!isValidOffer(a.give, a.get)) err('Invalid trade');
      if (!canAfford(pl.res, a.give)) err('You lack those cards');
      if (!canAfford(o.res, a.get)) err(`${o.name} lacks those cards`);
      for (let i = 0; i < 5; i++) {
        pl.res[i] += a.get[i] - a.give[i];
        o.res[i] += a.give[i] - a.get[i];
      }
      log(s, `${pl.name} trades ${fmtRes(a.give)} to ${o.name} for ${fmtRes(a.get)}`);
      return;
    }
    default:
      err('Unknown action ' + a.type);
  }
}

export function isValidOffer(give, get) {
  if (sum(give) === 0 || sum(get) === 0) return false;
  for (let i = 0; i < 5; i++) {
    if (give[i] < 0 || get[i] < 0) return false;
    if (give[i] > 0 && get[i] > 0) return false;
  }
  return true;
}

// Expose for tests / AI
export { produce as _produce, updateLongestRoad as _updateLongestRoad };
