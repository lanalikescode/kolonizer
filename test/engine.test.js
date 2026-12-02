import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GEO } from '../src/engine/geometry.js';
import {
  newGame, applyAction, legalSettlements, legalRoads, roadLength, totalVP, portRates, sum, _produce, _updateLongestRoad,
} from '../src/engine/game.js';
import { KNIGHT, VP, PIPS } from '../src/engine/constants.js';
import { autoStep } from '../src/ai/driver.js';

const players = n => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, bot: 3 }));

function setupGame(seed = 1) {
  const s = newGame({ players: players(4), seed });
  // Place setup pieces greedily by first legal option.
  while (s.phase.startsWith('setup')) {
    if (s.phase === 'setupSettlement') applyAction(s, { type: 'settlement', v: legalSettlements(s, s.cur, true)[0] });
    else applyAction(s, { type: 'road', e: legalRoads(s, s.cur)[0] });
  }
  return s;
}

function setRes(s, p, arr) {
  for (let r = 0; r < 5; r++) { s.bank[r] += s.players[p].res[r] - arr[r]; s.players[p].res[r] = arr[r]; }
}

// Simple path of `len` edges through distinct vertices starting at v0.
function findPath(v0, len) {
  const walk = (v, seen, path) => {
    if (path.length === len) return path;
    for (const e of GEO.vertexEdges[v]) {
      const [a, b] = GEO.edges[e];
      const u = a === v ? b : a;
      if (seen.has(u)) continue;
      seen.add(u);
      const r = walk(u, seen, [...path, e]);
      if (r) return r;
      seen.delete(u);
    }
    return null;
  };
  return walk(v0, new Set([v0]), []);
}

function conserved(s) {
  for (let r = 0; r < 5; r++) {
    const total = s.bank[r] + s.players.reduce((a, p) => a + p.res[r], 0);
    if (total !== 19) return false;
  }
  return true;
}

test('board topology', () => {
  assert.equal(GEO.H, 19);
  assert.equal(GEO.V, 54);
  assert.equal(GEO.E, 72);
  assert.equal(GEO.coastal.length, 30);
  assert.equal(new Set(GEO.portEdges).size, 9);
});

test('board has correct tiles and no adjacent 6/8', () => {
  for (let seed = 1; seed < 30; seed++) {
    const s = newGame({ players: players(4), seed });
    const counts = {};
    s.board.res.forEach(r => (counts[r] = (counts[r] || 0) + 1));
    assert.deepEqual(counts, { '-1': 1, 0: 4, 1: 3, 2: 4, 3: 4, 4: 3 });
    assert.equal(s.board.num.filter(n => n).length, 18);
    for (let h = 0; h < 19; h++) {
      if (s.board.num[h] !== 6 && s.board.num[h] !== 8) continue;
      for (const n of GEO.hexNeighbors[h]) assert.ok(s.board.num[n] !== 6 && s.board.num[n] !== 8);
    }
    assert.equal(s.board.res[s.robber], -1);
    assert.equal(s.deck.length, 25);
  }
});

test('setup snake order, distance rule and starting resources', () => {
  const s = newGame({ players: players(4), seed: 7 });
  const order = [];
  while (s.phase.startsWith('setup')) {
    if (s.phase === 'setupSettlement') {
      order.push(s.cur);
      const v = legalSettlements(s, s.cur, true)[0];
      applyAction(s, { type: 'settlement', v });
      for (const n of GEO.vertexNeighbors[v]) assert.throws(() => {
        const t = structuredClone(s); t.phase = 'setupSettlement'; applyAction(t, { type: 'settlement', v: n });
      });
    } else applyAction(s, { type: 'road', e: legalRoads(s, s.cur)[0] });
  }
  assert.deepEqual(order, [0, 1, 2, 3, 3, 2, 1, 0]);
  assert.equal(s.phase, 'roll');
  assert.equal(s.cur, 0);
  assert.ok(conserved(s));
  // Each player received resources only for the second settlement (<= 3 cards).
  for (const p of s.players) assert.ok(sum(p.res) <= 3);
});

test('production and bank shortage', () => {
  const s = setupGame(3);
  const hex = s.board.num.findIndex((n, h) => n === 6 && h !== s.robber);
  const v = GEO.hexVertices[hex].find(x => s.bOwner[x] === -1);
  s.bOwner[v] = 0; s.bCity[v] = true;
  const r = s.board.res[hex];
  const before = s.players[0].res[r];
  _produce(s, 6);
  assert.ok(s.players[0].res[r] >= before + 2);
  assert.ok(conserved(s));
  // Shortage with two takers: nobody gets it.
  const t = setupGame(3);
  const verts = GEO.hexVertices[hex];
  t.bOwner.fill(-1);
  t.bOwner[verts[0]] = 0; t.bOwner[verts[3]] = 1;
  const give = t.bank[r] - 1; t.bank[r] = 1; t.players[2].res[r] += give;
  _produce(t, 6);
  assert.equal(t.bank[r], 1);
});

test('rolling a 7: discards then robber steal', () => {
  const s = setupGame(4);
  setRes(s, 1, [3, 3, 2, 0, 0]); // 8 cards
  applyAction(s, { type: 'roll', forced: [3, 4] });
  assert.equal(s.phase, 'discard');
  assert.equal(s.discards[1], 4);
  assert.throws(() => applyAction(s, { type: 'discard', p: 1, cards: [1, 0, 0, 0, 0] }));
  applyAction(s, { type: 'discard', p: 1, cards: [2, 2, 0, 0, 0] });
  // Others may also need to discard
  for (let p = 0; p < 4; p++) if (s.discards[p]) {
    const cards = [0, 0, 0, 0, 0]; let n = s.discards[p];
    for (let r = 0; r < 5 && n; r++) { const k = Math.min(n, s.players[p].res[r]); cards[r] = k; n -= k; }
    applyAction(s, { type: 'discard', p, cards });
  }
  assert.equal(s.phase, 'robber');
  assert.throws(() => applyAction(s, { type: 'robber', hex: s.robber, victim: -1 }));
  const hex = GEO.vertexHexes[s.bOwner.indexOf(1)][0];
  const before = sum(s.players[1].res);
  applyAction(s, { type: 'robber', hex, victim: 1 });
  assert.equal(sum(s.players[1].res), before - 1);
  assert.equal(s.phase, 'main');
  assert.ok(conserved(s));
});

test('development cards: no play on purchase turn, one per turn, VP counts', () => {
  const s = setupGame(5);
  applyAction(s, { type: 'roll', forced: [1, 1] });
  setRes(s, 0, [0, 0, 2, 2, 2]);
  s.deck = [KNIGHT, KNIGHT, VP];
  applyAction(s, { type: 'buyDev' });
  const p = s.players[0];
  const card = p.newDev.findIndex(c => c > 0);
  if (card === KNIGHT) assert.throws(() => applyAction(s, { type: 'knight' }));
  p.dev[KNIGHT] = 2;
  applyAction(s, { type: 'knight' });
  assert.equal(s.phase, 'robber');
  applyAction(s, { type: 'robber', hex: (s.robber + 1) % 19, victim: [0, 1, 2, 3].find(o => o && GEO.hexVertices[(s.robber + 1) % 19].some(v => s.bOwner[v] === o && sum(s.players[o].res))) ?? -1 });
  assert.throws(() => applyAction(s, { type: 'knight' }), /one development card/);
  const vp = totalVP(s, 0);
  p.dev[VP] += 1;
  assert.equal(totalVP(s, 0), vp + 1);
});

test('largest army and longest road awards', () => {
  const s = setupGame(6);
  s.players[0].knights = 2; s.players[0].dev[KNIGHT] = 1;
  applyAction(s, { type: 'knight' });
  assert.equal(s.army, 0);
  // Longest road: build a 5-chain for player 1 manually.
  const t = newGame({ players: players(4), seed: 2 });
  t.phase = 'main'; t.cur = 1;
  const path = findPath(0, 6);
  t.bOwner[0] = 1;
  t.players[1].res = [5, 5, 0, 0, 0];
  for (const e of path.slice(0, 5)) applyAction(t, { type: 'road', e });
  assert.equal(roadLength(t, 1), 5);
  assert.equal(t.longest, 1);
  // Opponent settlement in the middle breaks it.
  const [a, b] = GEO.edges[path[2]];
  const mid = GEO.edges[path[1]].includes(a) ? a : b;
  t.bOwner[mid] = 2;
  _updateLongestRoad(t);
  assert.ok(roadLength(t, 1) < 5);
  assert.equal(t.longest, -1);
});

test('port rates', () => {
  const s = newGame({ players: players(4), seed: 9 });
  const port = s.board.ports.find(p => p.type !== 'any');
  s.bOwner[GEO.edges[port.edge][0]] = 0;
  assert.equal(portRates(s, 0)[port.type], 2);
  const any = s.board.ports.find(p => p.type === 'any');
  s.bOwner[GEO.edges[any.edge][0]] = 1;
  assert.deepEqual(portRates(s, 1), [3, 3, 3, 3, 3]);
});

test('full bot games finish with consistent state', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const s = newGame({ players: [1, 2, 3, 4].map(l => ({ name: 'L' + l, bot: l })), seed });
    const ctx = {};
    let steps = 0;
    while (autoStep(s, ctx)) {
      assert.ok(conserved(s), 'resources conserved');
      assert.ok(++steps < 6000, 'game terminates');
    }
    assert.equal(s.phase, 'over');
    assert.ok(totalVP(s, s.winner) >= 10);
    for (const p of s.players) {
      assert.ok(p.roads >= 0 && p.settlements >= 0 && p.cities >= 0);
      assert.ok(p.res.every(x => x >= 0));
    }
  }
});
